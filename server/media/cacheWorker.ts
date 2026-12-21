import fs from 'node:fs';
import path from 'node:path';
import type { AppDatabase, EpisodeRow, SeriesRow } from '../db/database.js';
import { getTodayDateString } from '../db/database.js';
import { BaiduNetdiskProvider } from '../providers/baiduNetdiskProvider.js';
import { resolveLocalFilePath } from '../providers/localFolderProvider.js';
import type { ServerLogger } from '../logger.js';
import { normalizeMediaFile } from './ffmpegProcessor.js';

export interface CacheQueueSnapshot {
  runningEpisodeId: number | null;
  queuedEpisodeIds: number[];
  totalCacheBytes: number;
  videoCacheBytes: number;
  audioCacheBytes: number;
  maxCacheBytes: number;
}

export class MediaCacheWorker {
  private readonly db: AppDatabase;
  private readonly baidu: BaiduNetdiskProvider;
  private readonly logger?: ServerLogger;
  public readonly cacheDir: string;
  private queue: number[] = [];
  private activeEpisodeId: number | null = null;
  private processing = false;
  private stopped = false;

  constructor(db: AppDatabase, baidu: BaiduNetdiskProvider, cacheDir?: string, logger?: ServerLogger) {
    this.db = db;
    this.baidu = baidu;
    this.logger = logger;
    this.cacheDir = path.resolve(cacheDir ?? process.env.CACHE_DIR ?? path.resolve(process.cwd(), 'data/cache'));
    fs.mkdirSync(this.cacheDir, { recursive: true });
  }

  public stop(): void {
    this.stopped = true;
    this.queue.length = 0;
  }

  public enqueue(episodeId: number, highPriority = false): void {
    if (this.stopped) return;
    const ep = this.db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow | undefined;
    if (!ep) return;
    if (ep.cache_status === 'ready' && ep.cached_video_path && fs.existsSync(ep.cached_video_path)) {
      return;
    }
    if (this.activeEpisodeId === episodeId) return;

    const existingIdx = this.queue.indexOf(episodeId);
    if (existingIdx !== -1) {
      if (highPriority && existingIdx > 0) {
        this.queue.splice(existingIdx, 1);
        this.queue.unshift(episodeId);
      }
      return;
    }

    if (highPriority) {
      this.queue.unshift(episodeId);
    } else {
      this.queue.push(episodeId);
    }

    this.db.db.prepare(`UPDATE episodes SET cache_status = 'queued', cache_error = NULL WHERE id = ? AND cache_status != 'processing'`).run(episodeId);
    void this.processNext();
  }

  public enqueueSeries(seriesId: number, highPriority = false): number {
    const eps = this.db.db.prepare('SELECT id FROM episodes WHERE series_id = ? ORDER BY episode_num ASC').all(seriesId) as Array<{ id: number }>;
    for (const row of eps) {
      this.enqueue(row.id, highPriority);
    }
    return eps.length;
  }

  public getStatus(): CacheQueueSnapshot {
    let totalCacheBytes = 0;
    let videoCacheBytes = 0;
    let audioCacheBytes = 0;

    if (fs.existsSync(this.cacheDir)) {
      for (const name of fs.readdirSync(this.cacheDir)) {
        const full = path.join(this.cacheDir, name);
        try {
          const stat = fs.statSync(full);
          if (!stat.isFile()) continue;
          totalCacheBytes += stat.size;
          if (name.endsWith('.mp4')) videoCacheBytes += stat.size;
          if (name.endsWith('.m4a')) audioCacheBytes += stat.size;
        } catch {
          // ignore transient tmp files
        }
      }
    }

    const maxGb = Number(this.db.getSetting('cache_max_gb', '20')) || 20;
    return {
      runningEpisodeId: this.activeEpisodeId,
      queuedEpisodeIds: [...this.queue],
      totalCacheBytes,
      videoCacheBytes,
      audioCacheBytes,
      maxCacheBytes: Math.round(maxGb * 1024 * 1024 * 1024)
    };
  }

  private async processNext(): Promise<void> {
    if (this.processing || this.stopped) return;
    const nextId = this.queue.shift();
    if (nextId === undefined) return;

    this.processing = true;
    this.activeEpisodeId = nextId;
    try {
      await this.cacheEpisodeNow(nextId);
    } catch (err) {
      if (!this.stopped) {
        this.logger?.error('CacheWorker', `Episode #${nextId} cache/transcode failed`, err);
        try {
          const msg = err instanceof Error ? err.message : String(err);
          this.db.db.prepare(`UPDATE episodes SET cache_status = 'failed', cache_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(msg.slice(0, 500), nextId);
        } catch {
          // database already closed during shutdown
        }
      }
    } finally {
      this.activeEpisodeId = null;
      this.processing = false;
      if (this.queue.length > 0 && !this.stopped) {
        setImmediate(() => void this.processNext());
      }
    }
  }

  public async cacheEpisodeNow(episodeId: number): Promise<void> {
    const ep = this.db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow | undefined;
    if (!ep) return;
    const series = this.db.db.prepare('SELECT * FROM series WHERE id = ?').get(ep.series_id) as unknown as SeriesRow | undefined;

    this.db.db.prepare(`UPDATE episodes SET cache_status = 'processing', cache_error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(episodeId);

    const tmpDir = path.join(this.cacheDir, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });

    let sourceVideoPath: string;
    let tempDownloadedVideo: string | null = null;
    let sourceSubPath: string | null = null;
    let tempDownloadedSub: string | null = null;

    if (ep.storage_mode === 'local') {
      const localRoot = this.db.getSetting('local_media_root');
      sourceVideoPath = resolveLocalFilePath(localRoot, ep.file_path);
      if (ep.subtitle_source_path) {
        const candidateSub = resolveLocalFilePath(localRoot, ep.subtitle_source_path);
        if (fs.existsSync(candidateSub)) {
          sourceSubPath = candidateSub;
        }
      }
    } else {
      if (!ep.fs_id) {
        throw new Error('百度网盘文件缺少 fs_id，请先重新同步目录');
      }
      tempDownloadedVideo = path.join(tmpDir, `dl_${episodeId}${ep.file_ext || '.mp4'}`);
      await this.baidu.downloadFileToDisk(ep.fs_id, tempDownloadedVideo);
      sourceVideoPath = tempDownloadedVideo;

      if (ep.subtitle_source_path && ep.subtitle_source_path.startsWith('fsid:')) {
        const subFsId = ep.subtitle_source_path.slice('fsid:'.length).split('|')[0];
        const subExt = ep.subtitle_source_path.split('|')[1] || '.srt';
        tempDownloadedSub = path.join(tmpDir, `dl_sub_${episodeId}${subExt}`);
        try {
          await this.baidu.downloadFileToDisk(subFsId, tempDownloadedSub);
          sourceSubPath = tempDownloadedSub;
        } catch {
          sourceSubPath = null;
        }
      }
    }

    try {
      const result = await normalizeMediaFile(sourceVideoPath, this.cacheDir, episodeId, {
        preferredAudioTrack: series?.preferred_audio_track ?? null,
        externalSubtitlePath: sourceSubPath
      });

      this.db.db.prepare(`
        UPDATE episodes
        SET cache_status = 'ready',
            cache_error = NULL,
            duration_sec = CASE WHEN ? > 0 THEN ? ELSE duration_sec END,
            cached_video_path = ?,
            cached_audio_path = ?,
            cached_thumb_path = COALESCE(?, cached_thumb_path),
            cached_vtt_path = COALESCE(?, cached_vtt_path),
            audio_tracks_json = ?,
            last_accessed_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        result.durationSec,
        result.durationSec,
        result.videoPath,
        result.audioPath,
        result.thumbPath,
        result.vttPath,
        JSON.stringify(result.audioTracks),
        episodeId
      );

      // Update series cover if missing
      if (result.thumbPath && series && !series.cover_path) {
        this.db.db.prepare('UPDATE series SET cover_path = ? WHERE id = ?').run(result.thumbPath, series.id);
      }

      this.enforceCacheQuota();
    } finally {
      if (tempDownloadedVideo && fs.existsSync(tempDownloadedVideo)) {
        fs.rmSync(tempDownloadedVideo, { force: true });
      }
      if (tempDownloadedSub && fs.existsSync(tempDownloadedSub)) {
        fs.rmSync(tempDownloadedSub, { force: true });
      }
    }
  }

  public enforceCacheQuota(overrideMaxBytes?: number): { deletedEpisodeIds: number[]; freedBytes: number } {
    const maxGb = Number(this.db.getSetting('cache_max_gb', '20')) || 20;
    const maxBytes = overrideMaxBytes ?? Math.round(maxGb * 1024 * 1024 * 1024);

    const today = getTodayDateString();
    const protectedRows = this.db.db
      .prepare('SELECT episode_id FROM daily_tasks WHERE task_date = ?')
      .all(today) as Array<{ episode_id: number }>;
    const protectedIds = new Set(protectedRows.map((r) => r.episode_id));

    const cachedRows = this.db.db
      .prepare(`
        SELECT id, cached_video_path, watch_count, last_accessed_at, updated_at
        FROM episodes
        WHERE cached_video_path IS NOT NULL
        ORDER BY watch_count DESC, COALESCE(last_accessed_at, updated_at) ASC
      `)
      .all() as Array<{ id: number; cached_video_path: string; watch_count: number; last_accessed_at: string | null; updated_at: string }>;

    let currentVideoBytes = 0;
    const entries: Array<{ id: number; filePath: string; size: number }> = [];
    for (const row of cachedRows) {
      if (fs.existsSync(row.cached_video_path)) {
        const size = fs.statSync(row.cached_video_path).size;
        currentVideoBytes += size;
        entries.push({ id: row.id, filePath: row.cached_video_path, size });
      }
    }

    const deletedEpisodeIds: number[] = [];
    let freedBytes = 0;

    if (currentVideoBytes <= maxBytes) {
      return { deletedEpisodeIds, freedBytes };
    }

    for (const item of entries) {
      if (currentVideoBytes <= maxBytes) break;
      if (protectedIds.has(item.id)) continue;

      try {
        fs.rmSync(item.filePath, { force: true });
        currentVideoBytes -= item.size;
        freedBytes += item.size;
        deletedEpisodeIds.push(item.id);
        // Preserve .m4a audio & .vtt subtitles for Ear-Training Radio!
        this.db.db.prepare(`
          UPDATE episodes
          SET cached_video_path = NULL,
              cache_status = CASE WHEN cached_audio_path IS NOT NULL THEN 'audio_only_cached' ELSE 'none' END,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(item.id);
      } catch {
        // ignore deletion failure
      }
    }

    return { deletedEpisodeIds, freedBytes };
  }

  private isInsideCacheDir(filePath: string): boolean {
    const resolved = path.resolve(filePath);
    const cacheRoot = path.resolve(this.cacheDir);
    return resolved.toLowerCase().startsWith((cacheRoot + path.sep).toLowerCase());
  }

  public clearEpisodeCache(episodeId: number): { deletedFiles: number; freedBytes: number } {
    if (this.activeEpisodeId === episodeId) {
      throw new Error('该剧集正在转码缓存中，请稍后再删除缓存');
    }

    const qIdx = this.queue.indexOf(episodeId);
    if (qIdx !== -1) {
      this.queue.splice(qIdx, 1);
    }

    const ep = this.db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow | undefined;
    if (!ep) {
      throw new Error('剧集不存在');
    }

    let deletedFiles = 0;
    let freedBytes = 0;
    for (const filePath of [ep.cached_video_path, ep.cached_audio_path, ep.cached_thumb_path]) {
      if (filePath && this.isInsideCacheDir(filePath) && fs.existsSync(filePath)) {
        try {
          const size = fs.statSync(filePath).size;
          fs.rmSync(filePath, { force: true });
          deletedFiles++;
          freedBytes += size;
        } catch {
          // ignore deletion failure
        }
      }
    }

    if (ep.cached_thumb_path) {
      this.db.db
        .prepare('UPDATE series SET cover_path = NULL WHERE id = ? AND cover_path = ?')
        .run(ep.series_id, ep.cached_thumb_path);
    }

    this.db.db.prepare(`
      UPDATE episodes
      SET cache_status = 'none',
          cache_error = NULL,
          cached_video_path = NULL,
          cached_audio_path = NULL,
          cached_thumb_path = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(episodeId);

    return { deletedFiles, freedBytes };
  }

  public clearEpisodeSubtitle(episodeId: number): { deleted: boolean } {
    const ep = this.db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow | undefined;
    if (!ep) {
      throw new Error('剧集不存在');
    }

    let deleted = false;
    if (ep.cached_vtt_path && this.isInsideCacheDir(ep.cached_vtt_path) && fs.existsSync(ep.cached_vtt_path)) {
      fs.rmSync(ep.cached_vtt_path, { force: true });
      deleted = true;
    }

    this.db.db.prepare(`
      UPDATE episodes
      SET cached_vtt_path = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(episodeId);

    return { deleted };
  }

  public purgeEpisodeFiles(episodeId: number, filePaths: Array<string | null | undefined>): void {
    const qIdx = this.queue.indexOf(episodeId);
    if (qIdx !== -1) {
      this.queue.splice(qIdx, 1);
    }

    if (this.activeEpisodeId === episodeId) {
      return;
    }

    for (const filePath of filePaths) {
      if (filePath && this.isInsideCacheDir(filePath) && fs.existsSync(filePath)) {
        try {
          fs.rmSync(filePath, { force: true });
        } catch {
          // ignore deletion failure during sync cleanup
        }
      }
    }
  }
}
