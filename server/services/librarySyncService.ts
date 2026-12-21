import path from 'node:path';
import type { AppDatabase } from '../db/database.js';
import type { MediaCacheWorker } from '../media/cacheWorker.js';
import type { BaiduNetdiskProvider } from '../providers/baiduNetdiskProvider.js';
import { scanLocalDirectory } from '../providers/localFolderProvider.js';
import type { ParsedSeries } from '../providers/libraryParser.js';

export interface SyncResult {
  storageMode: string;
  seriesCount: number;
  episodeCount: number;
  removedSeriesCount: number;
  removedEpisodeCount: number;
  syncedAt: string;
}

export class LibrarySyncService {
  private readonly db: AppDatabase;
  private readonly baidu: BaiduNetdiskProvider;
  private readonly cacheWorker?: MediaCacheWorker;

  constructor(db: AppDatabase, baidu: BaiduNetdiskProvider, cacheWorker?: MediaCacheWorker) {
    this.db = db;
    this.baidu = baidu;
    this.cacheWorker = cacheWorker;
  }

  public async syncLibrary(overrideMode?: 'local' | 'baidu'): Promise<SyncResult> {
    const mode = overrideMode ?? (this.db.getSetting('storage_mode', 'local') as 'local' | 'baidu');
    let parsed: ParsedSeries[] = [];
    let fsIdByPath = new Map<string, string>();
    const metaByFsId = new Map<string, { thumbUrl?: string }>();

    if (mode === 'baidu') {
      const rootPath = this.db.getSetting('baidu_root_path', '/英语动画');
      const res = await this.baidu.listAllLibrarySeries(rootPath);
      parsed = res.series;
      fsIdByPath = res.fsIdByPath;
      for (const [fsId, thumbUrl] of res.thumbByFsId.entries()) {
        metaByFsId.set(fsId, { thumbUrl });
      }
    } else {
      const localRoot = this.db.getSetting('local_media_root');
      parsed = scanLocalDirectory(localRoot);
    }

    // Fetch cloud thumbnails via filemetas only for Baidu episodes that did not include thumbs in list response
    if (mode === 'baidu') {
      const missingThumbFsIds: string[] = [];
      for (const s of parsed) {
        for (const ep of s.episodes) {
          if (ep.fsId && !metaByFsId.has(ep.fsId)) {
            missingThumbFsIds.push(ep.fsId);
          }
        }
      }
      if (missingThumbFsIds.length > 0) {
        try {
          const metas = await this.baidu.fetchFileMetas(missingThumbFsIds);
          for (const [fsId, meta] of metas.entries()) {
            const thumb = meta.thumbs?.url3 || meta.thumbs?.url2 || meta.thumbs?.url1;
            if (thumb) {
              metaByFsId.set(fsId, { thumbUrl: thumb });
            }
          }
        } catch {
          // non-fatal if thumbnails fail
        }
      }
    }

    let episodeCount = 0;
    const upsertSeries = this.db.db.prepare(`
      INSERT INTO series (title, level, storage_mode, dir_path, cover_path, episode_count, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(dir_path) DO UPDATE SET
        title = excluded.title,
        storage_mode = excluded.storage_mode,
        cover_path = COALESCE(series.cover_path, excluded.cover_path),
        episode_count = excluded.episode_count,
        updated_at = CURRENT_TIMESTAMP
    `);

    const upsertEpisode = this.db.db.prepare(`
      INSERT INTO episodes (
        series_id, episode_num, title, storage_mode, file_path, fs_id, file_ext,
        size_bytes, thumb_url, subtitle_source_path, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(file_path) DO UPDATE SET
        series_id = excluded.series_id,
        episode_num = excluded.episode_num,
        title = excluded.title,
        storage_mode = excluded.storage_mode,
        fs_id = COALESCE(excluded.fs_id, episodes.fs_id),
        size_bytes = excluded.size_bytes,
        thumb_url = COALESCE(excluded.thumb_url, episodes.thumb_url),
        subtitle_source_path = excluded.subtitle_source_path,
        updated_at = CURRENT_TIMESTAMP
    `);

    const activeSeriesDirPaths = new Set<string>();
    const activeEpisodeFilePaths = new Set<string>();

    for (const s of parsed) {
      activeSeriesDirPaths.add(s.dirPath);
      let resolvedCover: string | null = s.coverPath;
      if (mode === 'local' && s.coverPath) {
        const localRoot = this.db.getSetting('local_media_root');
        resolvedCover = path.resolve(localRoot, s.coverPath.replace(/^[/\\]+/, ''));
      }

      upsertSeries.run(s.title, s.level, mode, s.dirPath, resolvedCover, s.episodes.length);
      const seriesRow = this.db.db.prepare('SELECT id FROM series WHERE dir_path = ?').get(s.dirPath) as { id: number };

      for (const ep of s.episodes) {
        episodeCount++;
        activeEpisodeFilePaths.add(ep.filePath);
        let subRef = ep.subtitleSourcePath;
        if (mode === 'baidu' && ep.subtitleSourcePath) {
          const subFsId = fsIdByPath.get(ep.subtitleSourcePath);
          const subExt = path.posix.extname(ep.subtitleSourcePath) || '.srt';
          subRef = subFsId ? `fsid:${subFsId}|${subExt}` : null;
        }
        const thumbUrl = ep.fsId ? (metaByFsId.get(ep.fsId)?.thumbUrl ?? null) : null;
        upsertEpisode.run(
          seriesRow.id,
          ep.episodeNum,
          ep.title,
          mode,
          ep.filePath,
          ep.fsId,
          ep.fileExt,
          ep.sizeBytes,
          thumbUrl,
          subRef
        );
      }
    }

    // Prune episodes & series deleted from Baidu Netdisk or local storage
    let removedEpisodeCount = 0;
    const existingEpisodes = this.db.db.prepare(`
      SELECT id, file_path, cached_video_path, cached_audio_path, cached_thumb_path, cached_vtt_path
      FROM episodes
      WHERE storage_mode = ?
    `).all(mode) as unknown as Array<{
      id: number;
      file_path: string;
      cached_video_path: string | null;
      cached_audio_path: string | null;
      cached_thumb_path: string | null;
      cached_vtt_path: string | null;
    }>;

    const deleteEpisodeStmt = this.db.db.prepare('DELETE FROM episodes WHERE id = ?');
    for (const row of existingEpisodes) {
      if (!activeEpisodeFilePaths.has(row.file_path)) {
        this.cacheWorker?.purgeEpisodeFiles(row.id, [
          row.cached_video_path,
          row.cached_audio_path,
          row.cached_thumb_path,
          row.cached_vtt_path
        ]);
        deleteEpisodeStmt.run(row.id);
        removedEpisodeCount++;
      }
    }

    let removedSeriesCount = 0;
    const existingSeries = this.db.db.prepare(`
      SELECT id, dir_path
      FROM series
      WHERE storage_mode = ?
    `).all(mode) as unknown as Array<{ id: number; dir_path: string }>;

    const fallbackSeriesId = this.db.getSetting('immersion_fallback_series_id', '');
    const deleteSeriesStmt = this.db.db.prepare('DELETE FROM series WHERE id = ?');
    for (const row of existingSeries) {
      if (!activeSeriesDirPaths.has(row.dir_path)) {
        deleteSeriesStmt.run(row.id);
        if (fallbackSeriesId === String(row.id)) {
          this.db.setSetting('immersion_fallback_series_id', '');
        }
        removedSeriesCount++;
      }
    }

    return {
      storageMode: mode,
      seriesCount: parsed.length,
      episodeCount,
      removedSeriesCount,
      removedEpisodeCount,
      syncedAt: new Date().toISOString()
    };
  }
}
