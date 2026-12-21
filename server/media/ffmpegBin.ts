import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);

let cachedFfmpeg: string | null = null;
let cachedFfprobe: string | null = null;

export function getFfmpegPath(): string {
  if (cachedFfmpeg) return cachedFfmpeg;

  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    cachedFfmpeg = process.env.FFMPEG_PATH;
    return cachedFfmpeg;
  }

  try {
    const pkgPath = require('ffmpeg-static') as string | null;
    if (pkgPath && fs.existsSync(pkgPath)) {
      cachedFfmpeg = pkgPath;
      return cachedFfmpeg;
    }
  } catch {
    // fallback to system binary
  }

  cachedFfmpeg = 'ffmpeg';
  return cachedFfmpeg;
}

export function getFfprobePath(): string {
  if (cachedFfprobe) return cachedFfprobe;

  if (process.env.FFPROBE_PATH && fs.existsSync(process.env.FFPROBE_PATH)) {
    cachedFfprobe = process.env.FFPROBE_PATH;
    return cachedFfprobe;
  }

  try {
    const mod = require('ffprobe-static') as { path?: string };
    if (mod?.path && fs.existsSync(mod.path)) {
      cachedFfprobe = mod.path;
      return cachedFfprobe;
    }
  } catch {
    // fallback to system binary
  }

  cachedFfprobe = 'ffprobe';
  return cachedFfprobe;
}
