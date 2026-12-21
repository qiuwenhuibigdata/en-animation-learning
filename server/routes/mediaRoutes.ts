import fs from 'node:fs';
import { Router } from 'express';
import type { AppDatabase, EpisodeRow, SeriesRow } from '../db/database.js';
import type { MediaStreamProxy } from '../media/streamProxy.js';
import { convertSubtitleTextToVtt } from '../media/subtitleUtils.js';
import { resolveLocalFilePath } from '../providers/localFolderProvider.js';
import type { QuestService } from '../services/questService.js';

export function createMediaRoutes(
  db: AppDatabase,
  quests: QuestService,
  streamProxy: MediaStreamProxy
): Router {
  const router = Router();

  router.get('/video/:id', async (req, res) => {
    const ep = db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(Number(req.params.id)) as unknown as EpisodeRow | undefined;
    if (!ep) {
      res.status(404).json({ error: '剧集不存在' });
      return;
    }
    const perm = quests.checkPlaybackPermission(ep, 'video');
    if (!perm.allowed) {
      res.status(403).json({ error: perm.reason, code: perm.code });
      return;
    }
    try {
      await streamProxy.streamVideo(req, res, ep);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({ error: err instanceof Error ? err.message : '视频流加载失败' });
      }
    }
  });

  router.get('/audio/:id', async (req, res) => {
    const ep = db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(Number(req.params.id)) as unknown as EpisodeRow | undefined;
    if (!ep) {
      res.status(404).json({ error: '剧集不存在' });
      return;
    }
    const perm = quests.checkPlaybackPermission(ep, 'audio');
    if (!perm.allowed) {
      res.status(403).json({ error: perm.reason, code: perm.code });
      return;
    }
    try {
      await streamProxy.streamAudio(req, res, ep);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({ error: err instanceof Error ? err.message : '音频流加载失败' });
      }
    }
  });

  router.get('/subtitles/:id', (req, res) => {
    const ep = db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(Number(req.params.id)) as unknown as EpisodeRow | undefined;
    if (!ep) {
      res.status(404).send('');
      return;
    }

    if (ep.cached_vtt_path && fs.existsSync(ep.cached_vtt_path)) {
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      fs.createReadStream(ep.cached_vtt_path).pipe(res);
      return;
    }

    if (ep.storage_mode === 'local' && ep.subtitle_source_path) {
      try {
        const localRoot = db.getSetting('local_media_root');
        const subPath = resolveLocalFilePath(localRoot, ep.subtitle_source_path);
        if (fs.existsSync(subPath)) {
          const ext = subPath.slice(subPath.lastIndexOf('.'));
          const vtt = convertSubtitleTextToVtt(fs.readFileSync(subPath, 'utf8'), ext);
          res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
          res.send(vtt);
          return;
        }
      } catch {
        // fall through
      }
    }

    res.status(404).send('');
  });

  router.get('/thumb/:id', async (req, res) => {
    const ep = db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(Number(req.params.id)) as unknown as EpisodeRow | undefined;
    if (!ep) {
      res.status(404).end();
      return;
    }
    await streamProxy.serveThumbnail(res, ep);
  });

  router.get('/series-cover/:id', async (req, res) => {
    const series = db.db.prepare('SELECT * FROM series WHERE id = ?').get(Number(req.params.id)) as unknown as SeriesRow | undefined;
    if (!series) {
      res.status(404).end();
      return;
    }

    if (series.cover_path && fs.existsSync(series.cover_path)) {
      const lower = series.cover_path.toLowerCase();
      res.setHeader('Content-Type', lower.endsWith('.png') ? 'image/png' : 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      fs.createReadStream(series.cover_path).pipe(res);
      return;
    }

    const firstEp = db.db.prepare('SELECT * FROM episodes WHERE series_id = ? ORDER BY episode_num ASC LIMIT 1').get(series.id) as unknown as EpisodeRow | undefined;
    if (firstEp && (firstEp.cached_thumb_path || firstEp.thumb_url)) {
      await streamProxy.serveThumbnail(res, firstEp);
      return;
    }

    streamProxy.sendFallbackPosterSvg(res, series.title, `LEVEL ${series.level}`);
  });

  return router;
}
