import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import type { Request, Response } from 'express';
import type { AppDatabase, EpisodeRow } from '../db/database.js';
import { BaiduNetdiskProvider, BAIDU_USER_AGENT } from '../providers/baiduNetdiskProvider.js';
import { resolveLocalFilePath } from '../providers/localFolderProvider.js';
import { getFfmpegPath } from './ffmpegBin.js';
import type { MediaCacheWorker } from './cacheWorker.js';

export function serveFileWithRange(req: Request, res: Response, filePath: string, contentType: string): void {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: '媒体文件不存在' });
    return;
  }
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'private, max-age=3600');

  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
    if (start >= total || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.status(200);
    res.setHeader('Content-Length', String(total));
    fs.createReadStream(filePath).pipe(res);
  }
}

export class MediaStreamProxy {
  private readonly db: AppDatabase;
  private readonly baidu: BaiduNetdiskProvider;
  private readonly cacheWorker: MediaCacheWorker;

  constructor(db: AppDatabase, baidu: BaiduNetdiskProvider, cacheWorker: MediaCacheWorker) {
    this.db = db;
    this.baidu = baidu;
    this.cacheWorker = cacheWorker;
  }

  public async streamVideo(req: Request, res: Response, ep: EpisodeRow): Promise<void> {
    this.db.db.prepare('UPDATE episodes SET last_accessed_at = CURRENT_TIMESTAMP WHERE id = ?').run(ep.id);

    // Tier 1: Serve normalized local cache (.mp4) with instant HTTP Range
    if (ep.cached_video_path && fs.existsSync(ep.cached_video_path)) {
      serveFileWithRange(req, res, ep.cached_video_path, 'video/mp4');
      return;
    }

    // Trigger background normalization/caching for future instant replays
    this.cacheWorker.enqueue(ep.id, true);

    // Tier 2A: Local folder mode
    if (ep.storage_mode === 'local') {
      const localRoot = this.db.getSetting('local_media_root');
      const localPath = resolveLocalFilePath(localRoot, ep.file_path);
      if (!fs.existsSync(localPath)) {
        res.status(404).json({ error: '本地视频文件已移动或删除' });
        return;
      }
      if (ep.file_ext === '.mp4' || ep.file_ext === '.m4v' || ep.file_ext === '.mov') {
        serveFileWithRange(req, res, localPath, 'video/mp4');
        return;
      }
      // Live FFmpeg remux for MKV/AVI before cache finishes
      this.pipeLiveRemuxedMp4(res, localPath);
      return;
    }

    // Tier 2B: Baidu Netdisk live Range proxy (for SVIP)
    if (!ep.fs_id) {
      res.status(404).json({ error: '网盘文件缺少 fs_id' });
      return;
    }
    const resp = await this.baidu.fetchDownloadResponse(ep.fs_id, req.headers.range);
    if (!resp.ok && resp.status !== 206) {
      res.status(resp.status).json({ error: `百度网盘流代理失败 (HTTP ${resp.status})` });
      return;
    }
    res.status(resp.status);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    const contentLength = resp.headers.get('content-length');
    const contentRange = resp.headers.get('content-range');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (resp.body) {
      Readable.fromWeb(resp.body as unknown as import('node:stream/web').ReadableStream).pipe(res);
    } else {
      res.end();
    }
  }

  public async streamAudio(req: Request, res: Response, ep: EpisodeRow): Promise<void> {
    this.db.db.prepare('UPDATE episodes SET last_accessed_at = CURRENT_TIMESTAMP WHERE id = ?').run(ep.id);

    // Tier 1: Serve extracted lightweight .m4a
    if (ep.cached_audio_path && fs.existsSync(ep.cached_audio_path)) {
      serveFileWithRange(req, res, ep.cached_audio_path, 'audio/mp4');
      return;
    }

    // Fallback to cached video or local mp4 as audio-playable container, and enqueue extraction
    if (ep.cached_video_path && fs.existsSync(ep.cached_video_path)) {
      serveFileWithRange(req, res, ep.cached_video_path, 'video/mp4');
      return;
    }

    this.cacheWorker.enqueue(ep.id, true);

    if (ep.storage_mode === 'local') {
      const localRoot = this.db.getSetting('local_media_root');
      const localPath = resolveLocalFilePath(localRoot, ep.file_path);
      if (fs.existsSync(localPath)) {
        if (ep.file_ext === '.mp4' || ep.file_ext === '.m4v') {
          serveFileWithRange(req, res, localPath, 'audio/mp4');
          return;
        }
        this.pipeLiveAudioStream(res, localPath);
        return;
      }
    }

    // Baidu uncached fallback
    if (ep.fs_id) {
      await this.streamVideo(req, res, ep);
      return;
    }

    res.status(404).json({ error: '音频尚未就绪，正在后台极速提取中' });
  }

  public async serveThumbnail(res: Response, ep: EpisodeRow): Promise<void> {
    if (ep.cached_thumb_path && fs.existsSync(ep.cached_thumb_path)) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      fs.createReadStream(ep.cached_thumb_path).pipe(res);
      return;
    }

    if (ep.thumb_url && ep.thumb_url.startsWith('http')) {
      try {
        const resp = await fetch(ep.thumb_url, { headers: { 'User-Agent': BAIDU_USER_AGENT } });
        if (resp.ok && resp.body) {
          res.setHeader('Content-Type', resp.headers.get('content-type') || 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=3600');
          Readable.fromWeb(resp.body as unknown as import('node:stream/web').ReadableStream).pipe(res);
          return;
        }
      } catch {
        // fall through to SVG poster
      }
    }

    this.sendFallbackPosterSvg(res, ep.title, `EP ${ep.episode_num}`);
  }

  public sendFallbackPosterSvg(res: Response, title: string, badge: string): void {
    const safeTitle = title.replace(/[<>&"']/g, '').slice(0, 26);
    const safeBadge = badge.replace(/[<>&"']/g, '').slice(0, 14);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#76C4FA"/>
          <stop offset="55%" stop-color="#4A9BE8"/>
          <stop offset="100%" stop-color="#F5923E"/>
        </linearGradient>
      </defs>
      <rect width="640" height="360" fill="url(#sky)"/>
      <circle cx="540" cy="68" r="54" fill="rgba(255,255,255,0.22)"/>
      <circle cx="580" cy="82" r="38" fill="rgba(255,255,255,0.18)"/>
      <circle cx="96" cy="305" r="95" fill="rgba(255,245,228,0.16)"/>
      <rect x="38" y="36" rx="16" width="132" height="34" fill="#FFF6DB"/>
      <text x="104" y="59" text-anchor="middle" font-family="system-ui, sans-serif" font-size="16" font-weight="800" fill="#9A5B00">${safeBadge}</text>
      <text x="40" y="206" font-family="system-ui, sans-serif" font-size="34" font-weight="900" fill="#FFFFFF">${safeTitle}</text>
      <text x="40" y="252" font-family="system-ui, sans-serif" font-size="18" font-weight="700" fill="#FFF5E4">Heeler House · KidEnglish Cinema</text>
    </svg>`;
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  }

  private pipeLiveRemuxedMp4(res: Response, inputPath: string): void {
    res.setHeader('Content-Type', 'video/mp4');
    const proc = spawn(getFfmpegPath(), [
      '-i', inputPath,
      '-map', '0:v:0',
      '-map', '0:a:0?',
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', 'frag_keyframe+empty_moov',
      '-f', 'mp4',
      'pipe:1'
    ]);
    proc.stdout.pipe(res);
    res.on('close', () => proc.kill('SIGKILL'));
  }

  private pipeLiveAudioStream(res: Response, inputPath: string): void {
    res.setHeader('Content-Type', 'audio/mp4');
    const proc = spawn(getFfmpegPath(), [
      '-i', inputPath,
      '-vn',
      '-map', '0:a:0',
      '-c:a', 'aac',
      '-b:a', '96k',
      '-movflags', 'frag_keyframe+empty_moov',
      '-f', 'mp4',
      'pipe:1'
    ]);
    proc.stdout.pipe(res);
    res.on('close', () => proc.kill('SIGKILL'));
  }
}
