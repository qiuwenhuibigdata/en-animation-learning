import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppContext } from '../server/app.js';

describe('Quest lock, eye-care screen-time & parent PIN API flow', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-api-'));
  let ctx: AppContext;
  let ep1Id: number;
  let ep2Id: number;

  beforeAll(() => {
    const mediaRoot = path.join(tmpDir, 'local-netdisk');
    const l1Dir = path.join(mediaRoot, 'Level 1', 'Alpha');
    const l2Dir = path.join(mediaRoot, 'Level 2', 'Beta');
    fs.mkdirSync(l1Dir, { recursive: true });
    fs.mkdirSync(l2Dir, { recursive: true });

    // Create tiny dummy mp4/m4a files for HTTP Range streaming tests
    fs.writeFileSync(path.join(l1Dir, '01 First.mp4'), Buffer.alloc(1024, 0x41));
    fs.writeFileSync(path.join(l2Dir, '01 Second.mp4'), Buffer.alloc(1024, 0x42));

    ctx = createApp({
      dbPath: path.join(tmpDir, 'api.sqlite'),
      cacheDir: path.join(tmpDir, 'cache')
    });
    ctx.db.setSetting('local_media_root', mediaRoot);
    ctx.db.setSetting('require_family_password', '0');
    ctx.db.setSetting('daily_screen_limit_min', '1'); // 60 seconds limit for test
  });

  afterAll(() => {
    ctx.cacheWorker.stop();
    ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces strict quest lock -> unlocks library after quest -> enforces screen limit while keeping audio open', async () => {
    // 1. Parent API requires 6-digit PIN authentication
    const unauthParent = await request(ctx.app).get('/api/parent/dashboard');
    expect(unauthParent.status).toBe(403);

    const agent = request.agent(ctx.app);
    const badPin = await agent.post('/api/auth/parent-login').send({ pin: '000000' });
    expect(badPin.status).toBe(401);

    const goodPin = await agent.post('/api/auth/parent-login').send({ pin: '886699' });
    expect(goodPin.status).toBe(200);

    // 2. Sync local library via parent endpoint
    const syncRes = await agent.post('/api/parent/storage/sync').send({ mode: 'local' });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.result.episodeCount).toBe(2);

    // 3. Check kid home: 1 auto-generated quest (Level 1 Ep 1), free library locked!
    const homeBefore = await agent.get('/api/kid/home');
    expect(homeBefore.status).toBe(200);
    expect(homeBefore.body.quests).toHaveLength(1);
    expect(homeBefore.body.screenTime.isFreeLibraryUnlocked).toBe(false);

    ep1Id = homeBefore.body.quests[0].episode_id;
    const allEps = ctx.db.db.prepare('SELECT id FROM episodes ORDER BY id ASC').all() as Array<{ id: number }>;
    ep2Id = allEps.find((e) => e.id !== ep1Id)!.id;

    // 4. Non-quest episode video playback MUST be blocked (403 QUESTS_REQUIRED) while quest episode is allowed
    const blockedFree = await agent.get(`/api/media/video/${ep2Id}`);
    expect(blockedFree.status).toBe(403);
    expect(blockedFree.body.code).toBe('QUESTS_REQUIRED');

    const allowedQuest = await agent.get(`/api/media/video/${ep1Id}`).set('Range', 'bytes=0-15');
    expect(allowedQuest.status).toBe(206);

    // 5. Complete quest 1 via /api/kid/progress -> unlocks free library AND adds ep1 to Ear Radio pool!
    const completeRes = await agent.post('/api/kid/progress').send({
      episodeId: ep1Id,
      mode: 'video',
      deltaSec: 20,
      positionSec: 10,
      durationSec: 10,
      completed: true
    });
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.questCompletedNow).toBe(true);
    expect(completeRes.body.libraryJustUnlocked).toBe(true);
    expect(completeRes.body.screenTime.isFreeLibraryUnlocked).toBe(true);

    // Now ep2 video is unlocked!
    const unlockedFree = await agent.get(`/api/media/video/${ep2Id}`).set('Range', 'bytes=0-15');
    expect(unlockedFree.status).toBe(206);

    // Ep1 is now inside Ear Radio!
    const radioRes = await agent.get('/api/kid/radio');
    expect(radioRes.status).toBe(200);
    expect(radioRes.body.episodes.some((e: { id: number }) => e.id === ep1Id)).toBe(true);

    // 6. Exhaust daily 1-minute (60s) screen time (already used 20s -> add 20s + 20s)
    await agent.post('/api/kid/progress').send({ episodeId: ep2Id, mode: 'video', deltaSec: 25, positionSec: 25 });
    const exhaustRes = await agent.post('/api/kid/progress').send({ episodeId: ep2Id, mode: 'video', deltaSec: 25, positionSec: 50 });
    expect(exhaustRes.body.shouldSwitchToAudioOnly).toBe(true);
    expect(exhaustRes.body.screenTime.isScreenLocked).toBe(true);

    // Video stream is now blocked (SCREEN_TIME_EXHAUSTED), while Audio-Only stream STILL works!
    const blockedVideoAfterLimit = await agent.get(`/api/media/video/${ep1Id}`);
    expect(blockedVideoAfterLimit.status).toBe(403);
    expect(blockedVideoAfterLimit.body.code).toBe('SCREEN_TIME_EXHAUSTED');

    const allowedAudioAfterLimit = await agent.get(`/api/media/audio/${ep1Id}`).set('Range', 'bytes=0-15');
    expect(allowedAudioAfterLimit.status).toBe(206);
  });

  it('deletes episode cache, cached subtitle, and AI study pack independently from parent endpoints', async () => {
    const agent = request.agent(ctx.app);
    await agent.post('/api/auth/parent-login').send({ pin: '886699' });

    const targetEpId = ep2Id;
    const videoFile = path.join(ctx.cacheWorker.cacheDir, `ep_${targetEpId}.mp4`);
    const audioFile = path.join(ctx.cacheWorker.cacheDir, `ep_${targetEpId}.m4a`);
    const thumbFile = path.join(ctx.cacheWorker.cacheDir, `ep_${targetEpId}.jpg`);
    const vttFile = path.join(ctx.cacheWorker.cacheDir, `ep_${targetEpId}.vtt`);

    fs.writeFileSync(videoFile, Buffer.alloc(128, 0x21));
    fs.writeFileSync(audioFile, Buffer.alloc(64, 0x22));
    fs.writeFileSync(thumbFile, Buffer.alloc(32, 0x23));
    fs.writeFileSync(vttFile, 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello Bluey!\n', 'utf8');

    ctx.db.db.prepare(`
      UPDATE episodes
      SET cache_status = 'ready',
          cached_video_path = ?,
          cached_audio_path = ?,
          cached_thumb_path = ?,
          cached_vtt_path = ?
      WHERE id = ?
    `).run(videoFile, audioFile, thumbFile, vttFile, targetEpId);

    ctx.db.db.prepare(`
      INSERT INTO episode_ai_packs (
        episode_id, model_name, summary_en, summary_zh,
        key_words_json, key_phrases_json, quiz_questions_json
      )
      VALUES (?, 'glm-5.4', 'Summary', '摘要', '[{"word":"hello"}]', '[]', '[]')
    `).run(targetEpId);

    const dashBefore = await agent.get('/api/parent/dashboard');
    expect(dashBefore.status).toBe(200);
    const epBefore = dashBefore.body.episodes.find((e: { id: number }) => e.id === targetEpId);
    expect(epBefore.hasCachedCache).toBe(true);
    expect(epBefore.hasCachedSubtitle).toBe(true);
    expect(epBefore.hasAiPack).toBe(true);

    // 1. Delete cache -> removes mp4/m4a/jpg, preserves vtt & AI pack
    const delCache = await agent.delete(`/api/parent/episodes/${targetEpId}/cache`);
    expect(delCache.status).toBe(200);
    expect(delCache.body.deletedFiles).toBe(3);
    expect(delCache.body.freedBytes).toBe(128 + 64 + 32);
    expect(fs.existsSync(videoFile)).toBe(false);
    expect(fs.existsSync(audioFile)).toBe(false);
    expect(fs.existsSync(thumbFile)).toBe(false);
    expect(fs.existsSync(vttFile)).toBe(true);

    const dashAfterCache = await agent.get('/api/parent/dashboard');
    const epAfterCache = dashAfterCache.body.episodes.find((e: { id: number }) => e.id === targetEpId);
    expect(epAfterCache.cache_status).toBe('none');
    expect(epAfterCache.hasCachedCache).toBe(false);
    expect(epAfterCache.hasCachedSubtitle).toBe(true);
    expect(epAfterCache.hasAiPack).toBe(true);

    // 2. Delete subtitle -> removes vtt file and clears cached_vtt_path
    const delSub = await agent.delete(`/api/parent/episodes/${targetEpId}/subtitle`);
    expect(delSub.status).toBe(200);
    expect(delSub.body.deleted).toBe(true);
    expect(fs.existsSync(vttFile)).toBe(false);

    // 3. Delete AI study pack -> removes episode_ai_packs row
    const delPack = await agent.delete(`/api/parent/episodes/${targetEpId}/ai-pack`);
    expect(delPack.status).toBe(200);

    const dashAfterAll = await agent.get('/api/parent/dashboard');
    const epAfterAll = dashAfterAll.body.episodes.find((e: { id: number }) => e.id === targetEpId);
    expect(epAfterAll.hasCachedCache).toBe(false);
    expect(epAfterAll.hasCachedSubtitle).toBe(false);
    expect(epAfterAll.hasAiPack).toBe(false);
  });

  it('prunes deleted series, episodes, and cached files when re-syncing library', async () => {
    const agent = request.agent(ctx.app);
    await agent.post('/api/auth/parent-login').send({ pin: '886699' });

    // Prepare cached files for ep2Id before deleting its source folder
    const videoFile = path.join(ctx.cacheWorker.cacheDir, `ep_${ep2Id}.mp4`);
    const vttFile = path.join(ctx.cacheWorker.cacheDir, `ep_${ep2Id}.vtt`);
    fs.writeFileSync(videoFile, Buffer.alloc(64, 0x31));
    fs.writeFileSync(vttFile, 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nSecond\n', 'utf8');
    ctx.db.db.prepare(`
      UPDATE episodes
      SET cache_status = 'ready', cached_video_path = ?, cached_vtt_path = ?
      WHERE id = ?
    `).run(videoFile, vttFile, ep2Id);

    // Delete Level 2/Beta from storage root and re-sync
    const mediaRoot = ctx.db.getSetting('local_media_root');
    fs.rmSync(path.join(mediaRoot, 'Level 2', 'Beta'), { recursive: true, force: true });

    const syncRes = await agent.post('/api/parent/storage/sync').send({ mode: 'local' });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.result.seriesCount).toBe(1);
    expect(syncRes.body.result.episodeCount).toBe(1);
    expect(syncRes.body.result.removedSeriesCount).toBe(1);
    expect(syncRes.body.result.removedEpisodeCount).toBe(1);

    expect(fs.existsSync(videoFile)).toBe(false);
    expect(fs.existsSync(vttFile)).toBe(false);

    const dashAfterSync = await agent.get('/api/parent/dashboard');
    expect(dashAfterSync.status).toBe(200);
    expect(dashAfterSync.body.series).toHaveLength(1);
    expect(dashAfterSync.body.series[0].title).toBe('Alpha');
    expect(dashAfterSync.body.episodes).toHaveLength(1);
    expect(dashAfterSync.body.episodes[0].id).toBe(ep1Id);
  });

  it('records 300s lock-screen audio deltas without 30s truncation and applies mode-specific caps', async () => {
    const agent = request.agent(ctx.app);
    await agent.post('/api/auth/parent-login').send({ pin: '886699' });

    const beforeStats = ctx.quests.getInputStats();

    // 300s background/lock-screen audio session should be recorded in full
    const res300 = await agent.post('/api/kid/progress').send({
      episodeId: ep1Id,
      mode: 'audio',
      deltaSec: 300,
      positionSec: 300,
      durationSec: 360
    });
    expect(res300.status).toBe(200);

    // Oversized audio delta (2000s) is clamped to 600s
    const res2000 = await agent.post('/api/kid/progress').send({
      episodeId: ep1Id,
      mode: 'audio',
      deltaSec: 2000,
      positionSec: 310,
      durationSec: 360
    });
    expect(res2000.status).toBe(200);

    // Oversized video delta (500s) is clamped to 120s
    const res500 = await agent.post('/api/kid/progress').send({
      episodeId: ep1Id,
      mode: 'video',
      deltaSec: 500,
      positionSec: 120,
      durationSec: 360
    });
    expect(res500.status).toBe(200);

    const afterStats = ctx.quests.getInputStats();
    expect(afterStats.totalAudioSec - beforeStats.totalAudioSec).toBe(300 + 600);
    expect(afterStats.totalWatchSec - beforeStats.totalWatchSec).toBe(120);
  });
});
