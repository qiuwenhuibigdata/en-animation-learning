import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { AppDatabase } from '../server/db/database.js';
import {
  DEFAULT_TTS_RATE,
  DEFAULT_TTS_VOICE,
  EdgeTtsService,
  FALLBACK_TTS_VOICE
} from '../server/media/edgeTtsService.js';

describe('EdgeTtsService & /api/kid/tts endpoint', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('synthesizes MP3 once, serves normalized disk cache on repeat calls, and deduplicates concurrent requests', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-tts-'));
    tempDirs.push(tmpDir);

    const db = new AppDatabase(path.join(tmpDir, 'tts.sqlite'));
    const cacheDir = path.join(tmpDir, 'cache');

    let synthCalls = 0;
    const service = new EdgeTtsService(db, cacheDir, async (text, voice, rate, outputPath) => {
      synthCalls++;
      expect(text).toBe('Keepy Uppy!');
      expect(voice).toBe(DEFAULT_TTS_VOICE);
      expect(rate).toBe(DEFAULT_TTS_RATE);
      await new Promise((r) => setTimeout(r, 20));
      fs.writeFileSync(outputPath, Buffer.alloc(512, 0x49));
    });

    const [r1, r2] = await Promise.all([
      service.getOrSynthesizeMp3('  Keepy   Uppy!  '),
      service.getOrSynthesizeMp3('Keepy Uppy!')
    ]);
    expect(synthCalls).toBe(1);
    expect(r1.filePath).toBe(r2.filePath);
    expect(fs.existsSync(r1.filePath)).toBe(true);

    const r3 = await service.getOrSynthesizeMp3('Keepy Uppy!');
    expect(r3.cacheHit).toBe(true);
    expect(r3.filePath).toBe(r1.filePath);
    expect(synthCalls).toBe(1);

    db.close();
  });

  it('falls back to JennyNeural automatically when primary voice synthesis fails', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-tts-fb-'));
    tempDirs.push(tmpDir);

    const db = new AppDatabase(path.join(tmpDir, 'tts.sqlite'));
    const cacheDir = path.join(tmpDir, 'cache');

    const attemptedVoices: string[] = [];
    const service = new EdgeTtsService(db, cacheDir, async (_text, voice, _rate, outputPath) => {
      attemptedVoices.push(voice);
      if (voice === DEFAULT_TTS_VOICE) {
        throw new Error('Primary voice unavailable');
      }
      fs.writeFileSync(outputPath, Buffer.alloc(256, 0x55));
    });

    const res = await service.getOrSynthesizeMp3('explore the garden');
    expect(attemptedVoices).toEqual([DEFAULT_TTS_VOICE, FALLBACK_TTS_VOICE]);
    expect(res.cacheHit).toBe(false);
    expect(fs.existsSync(res.filePath)).toBe(true);

    db.close();
  });

  it('serves /api/kid/tts with 400 validation, audio/mpeg headers, and 206 Range support for iPad Safari', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-tts-api-'));
    tempDirs.push(tmpDir);

    const ctx = createApp({
      dbPath: path.join(tmpDir, 'api.sqlite'),
      cacheDir: path.join(tmpDir, 'cache')
    });

    const agent = request.agent(ctx.app);

    const emptyRes = await agent.get('/api/kid/tts?text=%20%20');
    expect(emptyRes.status).toBe(400);

    const sampleText = 'put on your sneakers';
    const voice = ctx.db.getSetting('tts_voice', DEFAULT_TTS_VOICE);
    const rate = ctx.db.getSetting('tts_rate', DEFAULT_TTS_RATE);
    const hash = crypto.createHash('sha256').update(`${voice}|${rate}|${sampleText}`).digest('hex');
    const cachedMp3 = path.join(ctx.edgeTts.ttsDir, `${hash}.mp3`);
    const fakeMp3 = Buffer.concat([Buffer.from('ID3\x04\x00\x00'), Buffer.alloc(512, 0xaa)]);
    fs.writeFileSync(cachedMp3, fakeMp3);

    const fullRes = await agent.get(`/api/kid/tts?text=${encodeURIComponent(sampleText)}`);
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers['content-type']).toMatch(/audio\/mpeg/);
    expect(fullRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(fullRes.body.length).toBe(fakeMp3.length);

    const rangeRes = await agent
      .get(`/api/kid/tts?text=${encodeURIComponent(sampleText)}`)
      .set('Range', 'bytes=0-3');
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers['content-range']).toMatch(/^bytes 0-3\//);
    expect(Buffer.from(rangeRes.body).toString('utf8')).toBe('ID3\x04');

    ctx.cacheWorker.stop();
    ctx.db.close();
  });
});
