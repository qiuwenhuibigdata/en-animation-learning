import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { AppDatabase } from '../server/db/database.js';
import { MediaCacheWorker } from '../server/media/cacheWorker.js';
import { getFfmpegPath } from '../server/media/ffmpegBin.js';
import { normalizeMediaFile, pickEnglishAudioTrack, probeMedia } from '../server/media/ffmpegProcessor.js';
import { BaiduNetdiskProvider } from '../server/providers/baiduNetdiskProvider.js';

const execFileAsync = promisify(execFile);

describe('FFmpeg dual-audio normalization & LRU quota', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-ffmpeg-'));

  afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('probes dual-audio MKV, picks English over Mandarin, outputs mp4/m4a/vtt/jpg, and enforces LRU quota preserving audio', async () => {
    const mkvPath = path.join(tmpRoot, 'dual_audio.mkv');
    const srtPath = path.join(tmpRoot, 'dual_audio.srt');
    const outDir = path.join(tmpRoot, 'cache');

    // Generate 3-second dual-audio MKV (Track 0: chi, Track 1: eng)
    await execFileAsync(getFfmpegPath(), [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=3:r=24',
      '-f', 'lavfi', '-i', 'sine=frequency=300:duration=3',
      '-f', 'lavfi', '-i', 'sine=frequency=700:duration=3',
      '-map', '0:v:0', '-map', '1:a:0', '-map', '2:a:0',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-metadata:s:a:0', 'language=chi',
      '-metadata:s:a:0', 'title=Mandarin',
      '-metadata:s:a:1', 'language=eng',
      '-metadata:s:a:1', 'title=English',
      mkvPath
    ]);

    fs.writeFileSync(
      srtPath,
      `1\n00:00:00,200 --> 00:00:02,500\nBlast off into space!\n`,
      'utf8'
    );

    const probed = await probeMedia(mkvPath);
    expect(probed.audioTracks).toHaveLength(2);
    const chosen = pickEnglishAudioTrack(probed.audioTracks);
    expect(chosen?.audioOrder).toBe(1);
    expect(chosen?.language).toBe('eng');

    const normalized = await normalizeMediaFile(mkvPath, outDir, 99, {
      externalSubtitlePath: srtPath
    });

    expect(normalized.selectedAudioOrder).toBe(1);
    expect(fs.existsSync(normalized.videoPath)).toBe(true);
    expect(fs.existsSync(normalized.audioPath)).toBe(true);
    expect(normalized.vttPath && fs.existsSync(normalized.vttPath)).toBe(true);
    expect(normalized.thumbPath && fs.existsSync(normalized.thumbPath)).toBe(true);

    // Verify LRU quota deletes .mp4 while keeping .m4a and .vtt
    const db = new AppDatabase(path.join(tmpRoot, 'test.sqlite'));
    const baidu = new BaiduNetdiskProvider(db);
    const worker = new MediaCacheWorker(db, baidu, outDir);

    db.db.prepare(`INSERT INTO series (id, title, level, storage_mode, dir_path, episode_count) VALUES (1, 'Space', 2, 'local', '/Level 2/Space', 1)`).run();
    db.db.prepare(`
      INSERT INTO episodes (
        id, series_id, episode_num, title, storage_mode, file_path, file_ext,
        cache_status, cached_video_path, cached_audio_path, cached_vtt_path, watch_count
      ) VALUES (99, 1, 1, 'Rocket', 'local', '/Level 2/Space/01.mkv', '.mkv', 'ready', ?, ?, ?, 2)
    `).run(normalized.videoPath, normalized.audioPath, normalized.vttPath);

    const quotaRes = worker.enforceCacheQuota(100); // tiny 100-byte cap forces eviction
    expect(quotaRes.deletedEpisodeIds).toContain(99);
    expect(fs.existsSync(normalized.videoPath)).toBe(false);
    expect(fs.existsSync(normalized.audioPath)).toBe(true);
    expect(fs.existsSync(normalized.vttPath!)).toBe(true);
    db.close();
  }, 30000);
});
