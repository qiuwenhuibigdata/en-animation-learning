import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AppDatabase, EpisodeRow } from '../db/database.js';
import type { MediaCacheWorker } from './cacheWorker.js';
import { getFfmpegPath } from './ffmpegBin.js';
import { probeMedia } from './ffmpegProcessor.js';
import { convertSubtitleTextToVtt } from './subtitleUtils.js';

const execFileAsync = promisify(execFile);

export interface SpeechSegment {
  startSec: number;
  endSec: number;
}

export interface SilenceInterval {
  start: number;
  end: number;
}

export type AsrProtocol = 'whisper_multipart' | 'openai_chat_audio' | 'dashscope_native_multimodal';

export interface SpeechCue {
  startSec: number;
  endSec: number;
  text: string;
}

export function resolveAsrProtocol(baseUrl: string, model: string): AsrProtocol {
  const trimmedUrl = baseUrl.trim().replace(/\/+$/, '');
  if (/\/audio\/transcriptions$/i.test(trimmedUrl)) {
    return 'whisper_multipart';
  }
  if (/\/services\/aigc\/multimodal-generation\/generation$/i.test(trimmedUrl)) {
    return 'dashscope_native_multimodal';
  }
  if (/aliyuncs\.com|dashscope|compatible-mode/i.test(trimmedUrl) || /qwen.*(asr|audio)/i.test(model)) {
    if (/qwen-audio/i.test(model)) {
      return 'dashscope_native_multimodal';
    }
    return 'openai_chat_audio';
  }
  return 'whisper_multipart';
}

export function shouldUseChatAudioProtocol(baseUrl: string, model: string): boolean {
  return resolveAsrProtocol(baseUrl, model) !== 'whisper_multipart';
}

export function pcm16ToWavBuffer(
  pcmBuf: Buffer,
  sampleRate = 16000,
  channels = 1,
  bitsPerSample = 16
): Buffer {
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

export function deriveDashScopeNativeUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/services\/aigc\/multimodal-generation\/generation$/i.test(trimmed)) {
    return trimmed;
  }
  const origin = new URL(trimmed).origin;
  return `${origin}/api/v1/services/aigc/multimodal-generation/generation`;
}

interface DashScopeWord {
  begin_time?: number;
  end_time?: number;
  text?: string;
  punctuation?: string;
}

interface DashScopeNativePayload {
  sentence?: {
    begin_time?: number;
    end_time?: number;
    text?: string;
    words?: DashScopeWord[];
  };
  text?: string;
  output?: {
    choices?: Array<{
      message?: {
        content?: string | Array<{ text?: string }>;
      };
    }>;
  };
}

function clampCueTimes(chunkStartSec: number, chunkEndSec: number, beginMs: number, endMs: number): { startSec: number; endSec: number } {
  const startSec = Number((chunkStartSec + Math.max(0, beginMs) / 1000).toFixed(3));
  const rawEnd = chunkStartSec + Math.max(0, endMs) / 1000;
  const endSec = Number(Math.min(chunkEndSec, Math.max(startSec + 0.3, rawEnd)).toFixed(3));
  return { startSec, endSec: Math.max(startSec + 0.3, endSec) };
}

export function extractCuesFromDashScopeNative(
  chunkStartSec: number,
  chunkEndSec: number,
  payload: unknown
): SpeechCue[] {
  const data = (payload && typeof payload === 'object' ? payload : {}) as DashScopeNativePayload;
  const words = data.sentence?.words;

  if (Array.isArray(words) && words.length > 0) {
    const cues: SpeechCue[] = [];
    let bufferText = '';
    let cueBeginMs: number | null = null;
    let cueEndMs: number | null = null;
    let prevEndMs: number | null = null;

    const flush = () => {
      const clean = bufferText.replace(/\s+/g, ' ').trim();
      if (clean && cueBeginMs !== null && cueEndMs !== null) {
        const { startSec, endSec } = clampCueTimes(chunkStartSec, chunkEndSec, cueBeginMs, cueEndMs);
        cues.push({ startSec, endSec, text: clean });
      }
      bufferText = '';
      cueBeginMs = null;
      cueEndMs = null;
    };

    for (const w of words) {
      const wBegin: number = Number.isFinite(w.begin_time) ? Number(w.begin_time) : (prevEndMs ?? 0);
      const wEnd: number = Number.isFinite(w.end_time) ? Number(w.end_time) : wBegin + 250;
      const wText = typeof w.text === 'string' ? w.text : '';
      const wPunct = typeof w.punctuation === 'string' ? w.punctuation : '';

      if (prevEndMs !== null && wBegin - prevEndMs > 700 && bufferText.trim()) {
        flush();
      }

      if (cueBeginMs === null) {
        cueBeginMs = wBegin;
      }
      cueEndMs = wEnd;
      prevEndMs = wEnd;
      bufferText += wText + wPunct;

      const trimmedLen = bufferText.replace(/\s+/g, ' ').trim().length;
      if (/[.!?。！？]/.test(wPunct) || (trimmedLen >= 85 && (/[,;，；]/.test(wPunct) || /^\s/.test(wText)))) {
        flush();
      }
    }

    flush();
    if (cues.length > 0) {
      return cues;
    }
  }

  const sentenceText = data.sentence?.text?.replace(/\s+/g, ' ').trim();
  if (sentenceText) {
    if (Number.isFinite(data.sentence?.begin_time) && Number.isFinite(data.sentence?.end_time)) {
      const { startSec, endSec } = clampCueTimes(
        chunkStartSec,
        chunkEndSec,
        Number(data.sentence!.begin_time),
        Number(data.sentence!.end_time)
      );
      return [{ startSec, endSec, text: sentenceText }];
    }
    return [{ startSec: chunkStartSec, endSec: chunkEndSec, text: sentenceText }];
  }

  const topText = typeof data.text === 'string' ? data.text.replace(/\s+/g, ' ').trim() : '';
  if (topText) {
    return [{ startSec: chunkStartSec, endSec: chunkEndSec, text: topText }];
  }

  const choiceContent = data.output?.choices?.[0]?.message?.content;
  let choiceText = '';
  if (typeof choiceContent === 'string') {
    choiceText = choiceContent;
  } else if (Array.isArray(choiceContent)) {
    choiceText = choiceContent.map((p) => p?.text || '').join('');
  }
  const cleanChoice = choiceText.replace(/\s+/g, ' ').trim();
  if (cleanChoice) {
    return [{ startSec: chunkStartSec, endSec: chunkEndSec, text: cleanChoice }];
  }

  return [];
}

export function buildSpeechSegments(
  durationSec: number,
  silences: SilenceInterval[],
  options: { minSegSec?: number; maxSegSec?: number } = {}
): SpeechSegment[] {
  const minSegSec = options.minSegSec ?? 2.0;
  const maxSegSec = options.maxSegSec ?? 10.0;

  if (!Number.isFinite(durationSec) || durationSec <= 0.35) {
    return durationSec > 0 ? [{ startSec: 0, endSec: Math.max(0.4, Number(durationSec.toFixed(3))) }] : [];
  }

  const sortedSilences = [...silences]
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .sort((a, b) => a.start - b.start);

  const rawActive: SpeechSegment[] = [];
  let cursor = 0;

  for (const s of sortedSilences) {
    const start = Math.max(cursor, 0);
    const end = Math.min(durationSec, s.start);
    if (end - start >= 0.35) {
      rawActive.push({ startSec: start, endSec: end });
    }
    cursor = Math.max(cursor, Math.min(durationSec, s.end));
  }

  if (durationSec - cursor >= 0.35) {
    rawActive.push({ startSec: cursor, endSec: durationSec });
  }

  if (rawActive.length === 0) {
    rawActive.push({ startSec: 0, endSec: durationSec });
  }

  // Merge tiny neighboring speech windows up to maxSegSec
  const merged: SpeechSegment[] = [];
  for (const seg of rawActive) {
    const prev = merged[merged.length - 1];
    if (prev && (prev.endSec - prev.startSec < minSegSec || seg.endSec - seg.startSec < minSegSec) && seg.endSec - prev.startSec <= maxSegSec) {
      prev.endSec = seg.endSec;
    } else {
      merged.push({ ...seg });
    }
  }

  // Split any overly long segment into <= maxSegSec chunks
  const finalSegs: SpeechSegment[] = [];
  for (const seg of merged) {
    const len = seg.endSec - seg.startSec;
    if (len < 0.35) continue;
    if (len <= maxSegSec) {
      finalSegs.push({
        startSec: Number(seg.startSec.toFixed(3)),
        endSec: Number(seg.endSec.toFixed(3))
      });
    } else {
      const parts = Math.ceil(len / maxSegSec);
      const step = len / parts;
      for (let i = 0; i < parts; i++) {
        const s = seg.startSec + i * step;
        const e = i === parts - 1 ? seg.endSec : seg.startSec + (i + 1) * step;
        if (e - s >= 0.35) {
          finalSegs.push({
            startSec: Number(s.toFixed(3)),
            endSec: Number(e.toFixed(3))
          });
        }
      }
    }
  }

  return finalSegs;
}

export function parseSseTextContent(sseBody: string): string {
  const pieces: string[] = [];
  for (const rawLine of sseBody.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload) as {
        choices?: Array<{
          delta?: { content?: string | Array<{ text?: string }> };
          message?: { content?: string | Array<{ text?: string }> };
        }>;
      };
      const choice = parsed.choices?.[0];
      const content = choice?.delta?.content ?? choice?.message?.content;
      if (typeof content === 'string') {
        pieces.push(content);
      } else if (Array.isArray(content)) {
        for (const part of content) {
          if (typeof part?.text === 'string') pieces.push(part.text);
        }
      }
    } catch {
      // ignore non-JSON SSE keepalive lines
    }
  }
  return pieces.join('').trim();
}

function formatVttTimestamp(sec: number): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatVttFromSegments(cues: Array<{ startSec: number; endSec: number; text: string }>): string {
  const expanded: Array<{ startSec: number; endSec: number; text: string }> = [];

  for (const cue of cues) {
    const clean = cue.text.replace(/\s+/g, ' ').trim();
    if (!clean) continue;

    if (clean.length > 110) {
      const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [clean];
      if (sentences.length >= 2) {
        const totalChars = sentences.reduce((acc, s) => acc + s.length, 0) || 1;
        let cur = cue.startSec;
        const totalDur = Math.max(0.5, cue.endSec - cue.startSec);
        for (let i = 0; i < sentences.length; i++) {
          const share = sentences[i].length / totalChars;
          const next = i === sentences.length - 1 ? cue.endSec : cur + totalDur * share;
          expanded.push({ startSec: cur, endSec: next, text: sentences[i] });
          cur = next;
        }
        continue;
      }
    }

    expanded.push({ startSec: cue.startSec, endSec: cue.endSec, text: clean });
  }

  const lines: string[] = ['WEBVTT', ''];
  for (const item of expanded) {
    lines.push(`${formatVttTimestamp(item.startSec)} --> ${formatVttTimestamp(item.endSec)}`);
    lines.push(item.text);
    lines.push('');
  }
  return lines.join('\n');
}

export class WhisperSubtitleService {
  private readonly db: AppDatabase;
  private readonly cacheWorker: MediaCacheWorker;

  constructor(db: AppDatabase, cacheWorker: MediaCacheWorker) {
    this.db = db;
    this.cacheWorker = cacheWorker;
  }

  public async detectAudioSilences(audioPath: string): Promise<{ durationSec: number; silences: SilenceInterval[] }> {
    const probe = await probeMedia(audioPath);
    let durationSec = probe.durationSec;

    let stderr = '';
    try {
      const res = await execFileAsync(getFfmpegPath(), [
        '-i', audioPath,
        '-af', 'silencedetect=noise=-32dB:d=0.45',
        '-f', 'null',
        '-'
      ], { maxBuffer: 10 * 1024 * 1024 });
      stderr = res.stderr || '';
    } catch (err) {
      const execErr = err as { stderr?: string };
      stderr = execErr.stderr || '';
    }

    const silences: SilenceInterval[] = [];
    let currentStart: number | null = null;
    for (const line of stderr.split(/\r?\n/)) {
      const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
      if (startMatch) {
        currentStart = Number(startMatch[1]);
        continue;
      }
      const endMatch = line.match(/silence_end:\s*([0-9.]+)/);
      if (endMatch) {
        const endVal = Number(endMatch[1]);
        if (currentStart !== null && endVal > currentStart) {
          silences.push({ start: currentStart, end: endVal });
        }
        currentStart = null;
      }
    }

    if (currentStart !== null && durationSec > currentStart) {
      silences.push({ start: currentStart, end: durationSec });
    }

    if (durationSec <= 0) {
      const durMatch = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
      if (durMatch) {
        durationSec = Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3]);
      }
    }

    return { durationSec, silences };
  }

  public async extractWavSegmentBase64(audioPath: string, startSec: number, endSec: number): Promise<string> {
    const dur = Math.max(0.4, endSec - startSec);
    const { stdout } = await execFileAsync(getFfmpegPath(), [
      '-y',
      '-ss', startSec.toFixed(3),
      '-t', dur.toFixed(3),
      '-i', audioPath,
      '-vn',
      '-ar', '16000',
      '-ac', '1',
      '-f', 's16le',
      'pipe:1'
    ], { encoding: 'buffer', maxBuffer: 15 * 1024 * 1024 });

    return pcm16ToWavBuffer(stdout, 16000, 1, 16).toString('base64');
  }

  private formatAsrHttpError(status: number, endpoint: string, bodyText: string, model: string): Error {
    const streamingHint = /-streaming/i.test(model)
      ? '（提示：-streaming 模型在部分百炼空间仅支持 WebSocket 流式协议，若持续报错请尝试改用非流式模型名如 qwen-audio-3.1-asr-flash 或 qwen3-asr-flash）'
      : '';
    return new Error(`AI 字幕接口请求失败 (HTTP ${status} · ${endpoint}): ${bodyText.slice(0, 220)}${streamingHint}`);
  }

  private async requestChatAudio(
    endpoint: string,
    apiKey: string,
    model: string,
    wavBase64: string,
    stream: boolean
  ): Promise<{ ok: boolean; status: number; text: string; contentType: string }> {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        stream,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'input_audio',
                input_audio: {
                  data: `data:audio/wav;base64,${wavBase64}`
                }
              }
            ]
          }
        ],
        asr_options: {
          language: 'en',
          enable_itn: true
        }
      })
    });

    const text = await resp.text();
    return {
      ok: resp.ok,
      status: resp.status,
      text,
      contentType: resp.headers.get('content-type') || ''
    };
  }

  private async requestChatAudioWithRetry(
    endpoint: string,
    apiKey: string,
    model: string,
    wavBase64: string
  ): Promise<{ ok: boolean; status: number; text: string; contentType: string }> {
    const preferStream = /streaming/i.test(model);
    let res = await this.requestChatAudio(endpoint, apiKey, model, wavBase64, preferStream);

    // Retry once flipping stream flag if endpoint enforces streaming/non-streaming mode
    if (!res.ok && /stream/i.test(res.text)) {
      res = await this.requestChatAudio(endpoint, apiKey, model, wavBase64, !preferStream);
    }
    return res;
  }

  private parseChatAudioText(res: { text: string; contentType: string }): string {
    if (res.contentType.includes('text/event-stream') || res.text.trimStart().startsWith('data:')) {
      return parseSseTextContent(res.text);
    }

    try {
      const parsed = JSON.parse(res.text) as {
        choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      };
      const content = parsed.choices?.[0]?.message?.content;
      if (typeof content === 'string') return content.trim();
      if (Array.isArray(content)) {
        return content.map((p) => p?.text || '').join('').trim();
      }
      return '';
    } catch {
      return res.text.trim();
    }
  }

  public async transcribeChunkViaChatCompletions(
    endpoint: string,
    apiKey: string,
    model: string,
    wavBase64: string
  ): Promise<string> {
    const res = await this.requestChatAudioWithRetry(endpoint, apiKey, model, wavBase64);
    if (!res.ok) {
      throw this.formatAsrHttpError(res.status, endpoint, res.text, model);
    }
    return this.parseChatAudioText(res);
  }

  private async requestDashScopeNativeAudio(
    endpoint: string,
    apiKey: string,
    model: string,
    wavBase64: string
  ): Promise<{ ok: boolean; status: number; text: string }> {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        input: {
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'input_audio',
                  input_audio: {
                    data: `data:audio/wav;base64,${wavBase64}`,
                    format: 'wav'
                  }
                }
              ]
            }
          ]
        },
        parameters: {
          format: 'wav',
          asr_options: {
            language: 'en',
            enable_itn: true
          }
        }
      })
    });

    return {
      ok: resp.ok,
      status: resp.status,
      text: await resp.text()
    };
  }

  private parseDashScopeNativeResponse(text: string, seg: SpeechSegment): SpeechCue[] {
    try {
      const parsed = JSON.parse(text) as unknown;
      return extractCuesFromDashScopeNative(seg.startSec, seg.endSec, parsed);
    } catch {
      const clean = text.trim();
      return clean ? [{ startSec: seg.startSec, endSec: seg.endSec, text: clean }] : [];
    }
  }

  private async transcribeChunk(
    protocol: Exclude<AsrProtocol, 'whisper_multipart'>,
    baseUrl: string,
    apiKey: string,
    model: string,
    wavBase64: string,
    seg: SpeechSegment
  ): Promise<SpeechCue[]> {
    const chatEndpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
    const nativeEndpoint = deriveDashScopeNativeUrl(baseUrl);

    if (protocol === 'dashscope_native_multimodal') {
      const nativeRes = await this.requestDashScopeNativeAudio(nativeEndpoint, apiKey, model, wavBase64);
      if (nativeRes.ok) {
        return this.parseDashScopeNativeResponse(nativeRes.text, seg);
      }
      if (nativeRes.status === 400 && /ASR_RESPONSE_HAVE_NO_WORDS/i.test(nativeRes.text)) {
        return [];
      }
      if ((nativeRes.status === 400 || nativeRes.status === 404) && /url error|error-url|NotFound/i.test(nativeRes.text)) {
        const fallbackText = await this.transcribeChunkViaChatCompletions(chatEndpoint, apiKey, model, wavBase64);
        return fallbackText.trim() ? [{ startSec: seg.startSec, endSec: seg.endSec, text: fallbackText }] : [];
      }
      throw this.formatAsrHttpError(nativeRes.status, nativeEndpoint, nativeRes.text, model);
    }

    const chatRes = await this.requestChatAudioWithRetry(chatEndpoint, apiKey, model, wavBase64);
    if (chatRes.ok) {
      const text = this.parseChatAudioText(chatRes);
      return text.trim() ? [{ startSec: seg.startSec, endSec: seg.endSec, text }] : [];
    }

    if (chatRes.status === 400 && /url error|error-url/i.test(chatRes.text)) {
      const fallbackRes = await this.requestDashScopeNativeAudio(nativeEndpoint, apiKey, model, wavBase64);
      if (fallbackRes.ok) {
        return this.parseDashScopeNativeResponse(fallbackRes.text, seg);
      }
      if (fallbackRes.status === 400 && /ASR_RESPONSE_HAVE_NO_WORDS/i.test(fallbackRes.text)) {
        return [];
      }
      throw this.formatAsrHttpError(fallbackRes.status, nativeEndpoint, fallbackRes.text, model);
    }

    throw this.formatAsrHttpError(chatRes.status, chatEndpoint, chatRes.text, model);
  }

  public async generateEnglishSubtitle(episodeId: number): Promise<{ vttPath: string; cueCount: number }> {
    const baseUrl = this.db.getSetting('whisper_api_base_url').trim().replace(/\/+$/, '');
    const apiKey = this.db.getSetting('whisper_api_key').trim();
    const model = this.db.getSetting('whisper_model', 'whisper-large-v3').trim() || 'whisper-large-v3';

    if (!baseUrl || !apiKey) {
      throw new Error('请先在家长后台「护眼规则与 AI 设置」中配置语音识别 API Base URL 和 API Key');
    }

    let ep = this.db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow | undefined;
    if (!ep) {
      throw new Error('剧集不存在');
    }

    // Ensure normalized .m4a audio exists first
    if (!ep.cached_audio_path || !fs.existsSync(ep.cached_audio_path)) {
      await this.cacheWorker.cacheEpisodeNow(episodeId);
      ep = this.db.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as unknown as EpisodeRow | undefined;
    }

    if (!ep?.cached_audio_path || !fs.existsSync(ep.cached_audio_path)) {
      throw new Error('未能提取该集音频文件，无法调用 AI 生成字幕');
    }

    let cleanVtt: string;
    const protocol = resolveAsrProtocol(baseUrl, model);

    if (protocol !== 'whisper_multipart') {
      const { durationSec, silences } = await this.detectAudioSilences(ep.cached_audio_path);
      const segments = buildSpeechSegments(durationSec, silences);

      const results: SpeechCue[][] = new Array(segments.length);
      let cursorIdx = 0;
      const concurrency = Math.min(3, Math.max(1, segments.length));

      const worker = async () => {
        while (cursorIdx < segments.length) {
          const idx = cursorIdx++;
          const seg = segments[idx];
          const wavB64 = await this.extractWavSegmentBase64(ep!.cached_audio_path!, seg.startSec, seg.endSec);
          results[idx] = await this.transcribeChunk(protocol, baseUrl, apiKey, model, wavB64, seg);
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      const flatCues = results.flat().filter((r) => r && r.text.trim().length > 0);
      cleanVtt = formatVttFromSegments(flatCues);
    } else {
      const audioBytes = fs.readFileSync(ep.cached_audio_path);
      const form = new FormData();
      form.append('file', new Blob([audioBytes], { type: 'audio/mp4' }), `ep_${episodeId}.m4a`);
      form.append('model', model);
      form.append('language', 'en');
      form.append('response_format', 'vtt');

      const endpoint = baseUrl.endsWith('/audio/transcriptions') ? baseUrl : `${baseUrl}/audio/transcriptions`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`
        },
        body: form
      });

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`AI 字幕接口请求失败 (HTTP ${resp.status} · ${endpoint}): ${errText.slice(0, 200)}`);
      }

      const rawVtt = await resp.text();
      cleanVtt = convertSubtitleTextToVtt(rawVtt, '.vtt');
    }

    const cueCount = (cleanVtt.match(/-->/g) || []).length;
    if (cueCount === 0) {
      throw new Error('未从音频中识别出有效英文台词，请检查视频音轨或 ASR 模型配置');
    }

    const vttPath = path.join(this.cacheWorker.cacheDir, `ep_${episodeId}.vtt`);
    fs.writeFileSync(vttPath, cleanVtt, 'utf8');

    this.db.db.prepare('UPDATE episodes SET cached_vtt_path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(vttPath, episodeId);

    return { vttPath, cueCount };
  }
}
