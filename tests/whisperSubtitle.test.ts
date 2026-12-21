import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppDatabase } from '../server/db/database.js';
import { MediaCacheWorker } from '../server/media/cacheWorker.js';
import { getFfmpegPath } from '../server/media/ffmpegBin.js';
import { parseVttCues } from '../server/media/subtitleUtils.js';
import {
  buildSpeechSegments,
  deriveDashScopeNativeUrl,
  extractCuesFromDashScopeNative,
  parseSseTextContent,
  pcm16ToWavBuffer,
  resolveAsrProtocol,
  shouldUseChatAudioProtocol,
  WhisperSubtitleService
} from '../server/media/whisperSubtitleService.js';
import { BaiduNetdiskProvider } from '../server/providers/baiduNetdiskProvider.js';

const execFileAsync = promisify(execFile);

async function createSampleTwoSegmentAudio(audioPath: string): Promise<void> {
  // Generate a 5.8-second m4a with 2.5s tone + 0.8s silence gap + 2.5s tone
  await execFileAsync(getFfmpegPath(), [
    '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=520:duration=2.5',
    '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono:d=0.8',
    '-f', 'lavfi', '-i', 'sine=frequency=660:duration=2.5',
    '-filter_complex', '[0:a][1:a][2:a]concat=n=3:v=0:a=1[out]',
    '-map', '[out]',
    '-c:a', 'aac', '-b:a', '64k',
    audioPath
  ]);
}

describe('WhisperSubtitleService Aliyun protocols & standard Whisper', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const d of tempDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('detects protocol accurately from baseUrl and model name', () => {
    expect(
      resolveAsrProtocol('https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', 'qwen-audio-3.1-asr-flash')
    ).toBe('dashscope_native_multimodal');
    expect(
      resolveAsrProtocol('https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', 'qwen3-asr-flash')
    ).toBe('openai_chat_audio');
    expect(
      resolveAsrProtocol('https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation', 'qwen3-asr-flash')
    ).toBe('dashscope_native_multimodal');
    expect(
      resolveAsrProtocol('https://api.groq.com/openai/v1', 'whisper-large-v3')
    ).toBe('whisper_multipart');

    expect(
      shouldUseChatAudioProtocol('https://example.com/v1', 'qwen-audio-3.1-asr-flash-streaming')
    ).toBe(true);
    expect(
      shouldUseChatAudioProtocol('https://api.groq.com/openai/v1', 'whisper-large-v3')
    ).toBe(false);
    expect(
      deriveDashScopeNativeUrl('https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/compatible-mode/v1')
    ).toBe('https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation');
  });

  it('writes standard 44-byte RIFF/WAVE headers for PCM buffers', () => {
    const pcm = Buffer.alloc(640);
    const wav = pcm16ToWavBuffer(pcm);
    expect(wav.length).toBe(44 + pcm.length);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + pcm.length);
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.subarray(36, 40).toString('ascii')).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(pcm.length);
  });

  it('builds bounded speech segments from silence intervals and parses SSE responses', () => {
    const segments = buildSpeechSegments(24, [
      { start: 2.5, end: 3.4 },
      { start: 18.0, end: 19.0 }
    ], { minSegSec: 2, maxSegSec: 8 });

    expect(segments.length).toBeGreaterThanOrEqual(3);
    for (const seg of segments) {
      expect(seg.endSec - seg.startSec).toBeLessThanOrEqual(8.05);
      expect(seg.endSec - seg.startSec).toBeGreaterThanOrEqual(0.35);
    }

    const sse = [
      'data: {"choices":[{"delta":{"content":"Good morning, "}}]}',
      'data: {"choices":[{"delta":{"content":"Bluey!"}}]}',
      'data: [DONE]'
    ].join('\n');
    expect(parseSseTextContent(sse)).toBe('Good morning, Bluey!');
  });

  it('extracts word-aligned cues from DashScope native multimodal response', () => {
    const cues = extractCuesFromDashScopeNative(10, 20, {
      sentence: {
        words: [
          { begin_time: 500, end_time: 900, text: 'She', punctuation: '' },
          { begin_time: 900, end_time: 1400, text: ' came', punctuation: '.' },
          { begin_time: 2600, end_time: 2900, text: ' Hey', punctuation: ',' },
          { begin_time: 2900, end_time: 3400, text: ' Bluey', punctuation: '!' }
        ]
      }
    });
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ startSec: 10.5, endSec: 11.4, text: 'She came.' });
    expect(cues[1]).toEqual({ startSec: 12.6, endSec: 13.4, text: 'Hey, Bluey!' });
  });

  it('segments real audio via FFmpeg and generates VTT using Aliyun /chat/completions input_audio', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-asr-'));
    tempDirs.push(tmpDir);

    const cacheDir = path.join(tmpDir, 'cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const audioPath = path.join(cacheDir, 'ep_1.m4a');
    await createSampleTwoSegmentAudio(audioPath);

    const db = new AppDatabase(path.join(tmpDir, 'asr.sqlite'));
    db.setSetting('whisper_api_base_url', 'https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');
    db.setSetting('whisper_api_key', 'sk-aliyun-test');
    db.setSetting('whisper_model', 'qwen3-asr-flash');

    db.db.prepare(`INSERT INTO series (id, title, level, storage_mode, dir_path, episode_count) VALUES (1, 'Bluey', 2, 'local', '/Level 2/Bluey', 1)`).run();
    db.db.prepare(`
      INSERT INTO episodes (id, series_id, episode_num, title, storage_mode, file_path, file_ext, cached_audio_path)
      VALUES (1, 1, 1, 'Keepy Uppy', 'local', '/Level 2/Bluey/01.mp4', '.mp4', ?)
    `).run(audioPath);

    const baidu = new BaiduNetdiskProvider(db);
    const cacheWorker = new MediaCacheWorker(db, baidu, cacheDir);
    const service = new WhisperSubtitleService(db, cacheWorker);

    const calledEndpoints: string[] = [];
    const sampleLine = ["Good morning everyone!", "Let's play Keepy Uppy together!"];
    let callIdx = 0;

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      calledEndpoints.push(String(input));
      const body = JSON.parse(String(init?.body || '{}')) as {
        model?: string;
        messages?: Array<{ content?: Array<{ type?: string; input_audio?: { data?: string } }> }>;
      };
      expect(body.model).toBe('qwen3-asr-flash');
      expect(body.messages?.[0]?.content?.[0]?.type).toBe('input_audio');
      const dataUrl = body.messages?.[0]?.content?.[0]?.input_audio?.data || '';
      expect(dataUrl.startsWith('data:audio/wav;base64,')).toBe(true);
      const wavBuf = Buffer.from(dataUrl.slice('data:audio/wav;base64,'.length), 'base64');
      expect(wavBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(wavBuf.readUInt32LE(4)).toBe(wavBuf.length - 8);

      const text = sampleLine[callIdx++ % sampleLine.length];
      return new Response(JSON.stringify({
        choices: [{ message: { content: text } }]
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }));

    try {
      const result = await service.generateEnglishSubtitle(1);
      expect(calledEndpoints.length).toBeGreaterThanOrEqual(2);
      for (const url of calledEndpoints) {
        expect(url).toBe('https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions');
      }

      expect(result.cueCount).toBeGreaterThanOrEqual(2);
      expect(fs.existsSync(result.vttPath)).toBe(true);
      const cues = parseVttCues(fs.readFileSync(result.vttPath, 'utf8'));
      expect(cues[0].text).toBe('Good morning everyone!');
      expect(cues[1].startSec).toBeGreaterThan(2.5);

      const epRow = db.db.prepare('SELECT cached_vtt_path FROM episodes WHERE id = 1').get() as { cached_vtt_path: string };
      expect(epRow.cached_vtt_path).toBe(result.vttPath);
    } finally {
      cacheWorker.stop();
      db.close();
    }
  }, 30000);

  it('routes qwen-audio-3.1-asr-flash to DashScope native multimodal endpoint, skips silent chunks, and aligns words', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-asr-native-'));
    tempDirs.push(tmpDir);

    const cacheDir = path.join(tmpDir, 'cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const audioPath = path.join(cacheDir, 'ep_1.m4a');
    await createSampleTwoSegmentAudio(audioPath);

    const db = new AppDatabase(path.join(tmpDir, 'asr.sqlite'));
    db.setSetting('whisper_api_base_url', 'https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');
    db.setSetting('whisper_api_key', 'sk-aliyun-test');
    db.setSetting('whisper_model', 'qwen-audio-3.1-asr-flash');

    db.db.prepare(`INSERT INTO series (id, title, level, storage_mode, dir_path, episode_count) VALUES (1, 'Bluey', 2, 'local', '/Level 2/Bluey', 1)`).run();
    db.db.prepare(`
      INSERT INTO episodes (id, series_id, episode_num, title, storage_mode, file_path, file_ext, cached_audio_path)
      VALUES (1, 1, 1, 'Markets', 'local', '/Level 2/Bluey/01.mp4', '.mp4', ?)
    `).run(audioPath);

    const baidu = new BaiduNetdiskProvider(db);
    const cacheWorker = new MediaCacheWorker(db, baidu, cacheDir);
    const service = new WhisperSubtitleService(db, cacheWorker);

    const calledEndpoints: string[] = [];
    let callIdx = 0;

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      calledEndpoints.push(String(input));
      const body = JSON.parse(String(init?.body || '{}')) as {
        model?: string;
        input?: { messages?: Array<{ content?: Array<{ type?: string; input_audio?: { data?: string; format?: string } }> }> };
        parameters?: { format?: string };
      };
      expect(body.model).toBe('qwen-audio-3.1-asr-flash');
      expect(body.input?.messages?.[0]?.content?.[0]?.type).toBe('input_audio');
      expect(body.input?.messages?.[0]?.content?.[0]?.input_audio?.format).toBe('wav');
      expect(body.parameters?.format).toBe('wav');

      const idx = callIdx++;
      if (idx === 0) {
        return new Response(JSON.stringify({
          request_id: 'req-music-0',
          code: 'CLIENT_ERROR',
          message: 'ASR_RESPONSE_HAVE_NO_WORDS'
        }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      return new Response(JSON.stringify({
        sentence: {
          words: [
            { begin_time: 200, end_time: 700, text: 'Two', punctuation: '' },
            { begin_time: 700, end_time: 1200, text: ' fairy', punctuation: '' },
            { begin_time: 1200, end_time: 1700, text: ' cakes', punctuation: '.' },
            { begin_time: 1850, end_time: 2100, text: ' Nice', punctuation: '' },
            { begin_time: 2100, end_time: 2450, text: ' one', punctuation: '!' }
          ]
        }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }));

    try {
      const result = await service.generateEnglishSubtitle(1);
      expect(calledEndpoints.length).toBeGreaterThanOrEqual(2);
      for (const url of calledEndpoints) {
        expect(url).toBe('https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation');
      }

      expect(result.cueCount).toBe(2);
      const cues = parseVttCues(fs.readFileSync(result.vttPath, 'utf8'));
      expect(cues).toHaveLength(2);
      expect(cues[0].text).toBe('Two fairy cakes.');
      expect(cues[1].text).toBe('Nice one!');
      expect(cues[0].startSec).toBeGreaterThan(2.5);
      expect(cues[1].startSec).toBeGreaterThan(cues[0].endSec);
    } finally {
      cacheWorker.stop();
      db.close();
    }
  }, 30000);

  it('auto-falls back to DashScope native multimodal when /chat/completions returns HTTP 400 url error', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-asr-fallback-'));
    tempDirs.push(tmpDir);

    const cacheDir = path.join(tmpDir, 'cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const audioPath = path.join(cacheDir, 'ep_1.m4a');
    await createSampleTwoSegmentAudio(audioPath);

    const db = new AppDatabase(path.join(tmpDir, 'asr.sqlite'));
    db.setSetting('whisper_api_base_url', 'https://ws-ppte9hgy82q6cmbc.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');
    db.setSetting('whisper_api_key', 'sk-aliyun-test');
    db.setSetting('whisper_model', 'qwen-custom-asr');

    db.db.prepare(`INSERT INTO series (id, title, level, storage_mode, dir_path, episode_count) VALUES (1, 'Bluey', 2, 'local', '/Level 2/Bluey', 1)`).run();
    db.db.prepare(`
      INSERT INTO episodes (id, series_id, episode_num, title, storage_mode, file_path, file_ext, cached_audio_path)
      VALUES (1, 1, 1, 'Fallback', 'local', '/Level 2/Bluey/01.mp4', '.mp4', ?)
    `).run(audioPath);

    const baidu = new BaiduNetdiskProvider(db);
    const cacheWorker = new MediaCacheWorker(db, baidu, cacheDir);
    const service = new WhisperSubtitleService(db, cacheWorker);

    const calledEndpoints: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      calledEndpoints.push(url);

      if (url.endsWith('/chat/completions')) {
        return new Response(JSON.stringify({
          error: {
            message: 'url error, please check url! For details, see: https://help.aliyun.com/zh/model-studio/error-code#error-url',
            type: 'invalid_request_error'
          }
        }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      return new Response(JSON.stringify({
        sentence: {
          begin_time: 100,
          end_time: 1800,
          text: 'Hooray!'
        }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }));

    try {
      const result = await service.generateEnglishSubtitle(1);
      expect(calledEndpoints.some((u) => u.endsWith('/chat/completions'))).toBe(true);
      expect(calledEndpoints.some((u) => u.endsWith('/api/v1/services/aigc/multimodal-generation/generation'))).toBe(true);
      expect(result.cueCount).toBeGreaterThanOrEqual(2);
      const cues = parseVttCues(fs.readFileSync(result.vttPath, 'utf8'));
      expect(cues[0].text).toBe('Hooray!');
    } finally {
      cacheWorker.stop();
      db.close();
    }
  }, 30000);
});
