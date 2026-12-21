import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EdgeTTS } from 'node-edge-tts';
import type { AppDatabase } from '../db/database.js';

export const DEFAULT_TTS_VOICE = 'en-US-AvaMultilingualNeural';
export const FALLBACK_TTS_VOICE = 'en-US-JennyNeural';
export const DEFAULT_TTS_RATE = 'default';
export const MAX_TTS_TEXT_LENGTH = 400;

export type TtsSynthesizeToFileFn = (
  text: string,
  voice: string,
  rate: string,
  outputPath: string
) => Promise<void>;

async function defaultSynthesizeToFile(
  text: string,
  voice: string,
  rate: string,
  outputPath: string
): Promise<void> {
  const langMatch = voice.match(/^([a-z]{2}-[A-Z]{2})-/);
  const lang = langMatch ? langMatch[1] : 'en-US';
  const trimmedRate = rate.trim();
  const normalizedRate =
    !trimmedRate || trimmedRate === '+0%' || trimmedRate === '0%' ? 'default' : trimmedRate;

  const tts = new EdgeTTS({
    voice,
    lang,
    outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
    rate: normalizedRate,
    pitch: 'default',
    volume: 'default',
    timeout: 10000
  });

  await tts.ttsPromise(text, outputPath);
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 128) {
    throw new Error('Edge TTS returned empty audio');
  }
}

export class EdgeTtsService {
  private readonly db: AppDatabase;
  public readonly ttsDir: string;
  private readonly synthesizeToFileFn: TtsSynthesizeToFileFn;
  private readonly inFlight = new Map<string, Promise<string>>();

  constructor(
    db: AppDatabase,
    cacheDir: string,
    synthesizeToFileFn: TtsSynthesizeToFileFn = defaultSynthesizeToFile
  ) {
    this.db = db;
    this.ttsDir = path.join(cacheDir, 'tts');
    this.synthesizeToFileFn = synthesizeToFileFn;
    fs.mkdirSync(this.ttsDir, { recursive: true });
  }

  public normalizeText(raw: string): string {
    return raw.trim().replace(/\s+/g, ' ');
  }

  public async getOrSynthesizeMp3(rawText: string): Promise<{ filePath: string; cacheHit: boolean }> {
    const text = this.normalizeText(rawText);
    if (!text) {
      throw new Error('缺少朗读文本');
    }
    if (text.length > MAX_TTS_TEXT_LENGTH) {
      throw new Error(`朗读文本过长（最多 ${MAX_TTS_TEXT_LENGTH} 字符）`);
    }

    const voice = this.db.getSetting('tts_voice', DEFAULT_TTS_VOICE).trim() || DEFAULT_TTS_VOICE;
    const rate = this.db.getSetting('tts_rate', DEFAULT_TTS_RATE).trim() || DEFAULT_TTS_RATE;
    const hash = crypto.createHash('sha256').update(`${voice}|${rate}|${text}`).digest('hex');
    const filePath = path.join(this.ttsDir, `${hash}.mp3`);

    if (fs.existsSync(filePath) && fs.statSync(filePath).size >= 128) {
      return { filePath, cacheHit: true };
    }

    let pending = this.inFlight.get(hash);
    if (!pending) {
      pending = (async () => {
        fs.mkdirSync(this.ttsDir, { recursive: true });
        const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
        const cleanupTmp = () => {
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch {
            // ignore cleanup error
          }
        };

        try {
          try {
            await this.synthesizeToFileFn(text, voice, rate, tmpPath);
          } catch (primaryErr) {
            cleanupTmp();
            if (voice !== FALLBACK_TTS_VOICE) {
              await this.synthesizeToFileFn(text, FALLBACK_TTS_VOICE, rate, tmpPath);
            } else {
              throw primaryErr;
            }
          }
          fs.renameSync(tmpPath, filePath);
          return filePath;
        } catch (err) {
          cleanupTmp();
          throw err;
        } finally {
          this.inFlight.delete(hash);
        }
      })();
      this.inFlight.set(hash, pending);
    }

    const resolvedPath = await pending;
    return { filePath: resolvedPath, cacheHit: false };
  }
}
