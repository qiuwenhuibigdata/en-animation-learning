import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { getFfmpegPath, getFfprobePath } from './ffmpegBin.js';
import { convertSubtitleTextToVtt } from './subtitleUtils.js';

const execFileAsync = promisify(execFile);

export interface AudioTrackInfo {
  streamIndex: number;
  audioOrder: number;
  codec: string;
  language: string;
  title: string;
}

export interface SubtitleTrackInfo {
  streamIndex: number;
  subtitleOrder: number;
  codec: string;
  language: string;
  title: string;
}

export interface ProbeResult {
  durationSec: number;
  videoCodec: string | null;
  audioTracks: AudioTrackInfo[];
  subtitleTracks: SubtitleTrackInfo[];
}

export interface NormalizeResult {
  videoPath: string;
  audioPath: string;
  thumbPath: string | null;
  vttPath: string | null;
  durationSec: number;
  selectedAudioOrder: number;
  audioTracks: AudioTrackInfo[];
}

const TEXT_SUBTITLE_CODECS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

export async function probeMedia(filePath: string): Promise<ProbeResult> {
  const ffprobe = getFfprobePath();
  const { stdout } = await execFileAsync(ffprobe, [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath
  ], { maxBuffer: 10 * 1024 * 1024 });

  const data = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      index: number;
      codec_type?: string;
      codec_name?: string;
      tags?: Record<string, string>;
    }>;
  };

  const durationSec = Number(data.format?.duration ?? 0) || 0;
  let videoCodec: string | null = null;
  const audioTracks: AudioTrackInfo[] = [];
  const subtitleTracks: SubtitleTrackInfo[] = [];

  for (const s of data.streams ?? []) {
    const tags = s.tags ?? {};
    const lang = (tags.language || tags.LANGUAGE || '').toLowerCase();
    const title = tags.title || tags.TITLE || '';
    if (s.codec_type === 'video' && !videoCodec) {
      videoCodec = (s.codec_name || '').toLowerCase();
    } else if (s.codec_type === 'audio') {
      audioTracks.push({
        streamIndex: s.index,
        audioOrder: audioTracks.length,
        codec: (s.codec_name || '').toLowerCase(),
        language: lang,
        title
      });
    } else if (s.codec_type === 'subtitle') {
      subtitleTracks.push({
        streamIndex: s.index,
        subtitleOrder: subtitleTracks.length,
        codec: (s.codec_name || '').toLowerCase(),
        language: lang,
        title
      });
    }
  }

  return { durationSec, videoCodec, audioTracks, subtitleTracks };
}

export function pickEnglishAudioTrack(audioTracks: AudioTrackInfo[], preferredAudioOrder?: number | null): AudioTrackInfo | null {
  if (audioTracks.length === 0) return null;

  if (preferredAudioOrder !== undefined && preferredAudioOrder !== null) {
    const exact = audioTracks.find((t) => t.audioOrder === preferredAudioOrder);
    if (exact) return exact;
  }

  const isEnglish = (t: AudioTrackInfo) =>
    ['eng', 'en', 'en-us', 'en-gb', 'english'].includes(t.language) ||
    /\b(eng|english)\b|英/i.test(t.title);

  const isChinese = (t: AudioTrackInfo) =>
    ['chi', 'zho', 'zh', 'cmn', 'yue', 'chinese'].includes(t.language) ||
    /mandarin|chinese|cantonese|国语|中文|普通话|粤语|中配/i.test(t.title);

  const engMatch = audioTracks.find((t) => isEnglish(t) && !isChinese(t));
  if (engMatch) return engMatch;

  const nonChinese = audioTracks.find((t) => !isChinese(t));
  if (nonChinese) return nonChinese;

  return audioTracks[0];
}

function pickEnglishSubtitleTrack(subtitleTracks: SubtitleTrackInfo[]): SubtitleTrackInfo | null {
  const textTracks = subtitleTracks.filter((s) => TEXT_SUBTITLE_CODECS.has(s.codec));
  if (textTracks.length === 0) return null;

  const eng = textTracks.find(
    (t) => ['eng', 'en', 'en-us', 'en-gb', 'english'].includes(t.language) || /\b(eng|english)\b|英/i.test(t.title)
  );
  return eng ?? textTracks[0];
}

export async function normalizeMediaFile(
  inputPath: string,
  outDir: string,
  episodeId: number,
  options: {
    preferredAudioTrack?: number | null;
    externalSubtitlePath?: string | null;
  } = {}
): Promise<NormalizeResult> {
  fs.mkdirSync(outDir, { recursive: true });
  const ffmpeg = getFfmpegPath();
  const probe = await probeMedia(inputPath);
  const chosenAudio = pickEnglishAudioTrack(probe.audioTracks, options.preferredAudioTrack);
  const audioOrder = chosenAudio ? chosenAudio.audioOrder : 0;

  const videoPath = path.join(outDir, `ep_${episodeId}.mp4`);
  const audioPath = path.join(outDir, `ep_${episodeId}.m4a`);
  const thumbPath = path.join(outDir, `ep_${episodeId}.jpg`);
  const vttPath = path.join(outDir, `ep_${episodeId}.vtt`);

  const tmpVideo = `${videoPath}.tmp.mp4`;
  const tmpAudio = `${audioPath}.tmp.m4a`;

  // 1. Remux or lightly transcode into iPad-compatible faststart MP4 with English audio track only
  const canCopyVideo = probe.videoCodec === 'h264';
  const videoArgs: string[] = [
    '-y',
    '-i', inputPath,
    '-map', '0:v:0'
  ];
  if (chosenAudio) {
    videoArgs.push('-map', `0:a:${audioOrder}`);
  }
  if (canCopyVideo) {
    videoArgs.push('-c:v', 'copy');
  } else {
    videoArgs.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
  }
  if (chosenAudio) {
    videoArgs.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
  } else {
    videoArgs.push('-an');
  }
  videoArgs.push('-sn', '-movflags', '+faststart', tmpVideo);

  await execFileAsync(ffmpeg, videoArgs, { maxBuffer: 20 * 1024 * 1024 });
  fs.renameSync(tmpVideo, videoPath);

  // 2. Extract lightweight M4A audio-only file for Ear-Training Radio & Audio-Only mode
  if (chosenAudio) {
    await execFileAsync(ffmpeg, [
      '-y',
      '-i', inputPath,
      '-vn',
      '-map', `0:a:${audioOrder}`,
      '-c:a', 'aac',
      '-b:a', '96k',
      '-ac', '2',
      '-movflags', '+faststart',
      tmpAudio
    ], { maxBuffer: 10 * 1024 * 1024 });
    fs.renameSync(tmpAudio, audioPath);
  }

  // 3. Extract thumbnail frame
  let finalThumbPath: string | null = null;
  try {
    const seekSec = probe.durationSec > 4 ? Math.min(10, Math.max(1, Math.floor(probe.durationSec * 0.25))) : 0;
    await execFileAsync(ffmpeg, [
      '-y',
      '-ss', String(seekSec),
      '-i', videoPath,
      '-frames:v', '1',
      '-q:v', '3',
      '-vf', 'scale=640:-2',
      thumbPath
    ]);
    if (fs.existsSync(thumbPath) && fs.statSync(thumbPath).size > 0) {
      finalThumbPath = thumbPath;
    }
  } catch {
    finalThumbPath = null;
  }

  // 4. Extract or convert subtitles to WebVTT
  let finalVttPath: string | null = null;
  if (options.externalSubtitlePath && fs.existsSync(options.externalSubtitlePath)) {
    const ext = path.extname(options.externalSubtitlePath);
    const rawText = fs.readFileSync(options.externalSubtitlePath, 'utf8');
    const vtt = convertSubtitleTextToVtt(rawText, ext);
    fs.writeFileSync(vttPath, vtt, 'utf8');
    finalVttPath = vttPath;
  } else {
    const embeddedSub = pickEnglishSubtitleTrack(probe.subtitleTracks);
    if (embeddedSub) {
      try {
        await execFileAsync(ffmpeg, [
          '-y',
          '-i', inputPath,
          '-map', `0:s:${embeddedSub.subtitleOrder}`,
          '-f', 'webvtt',
          vttPath
        ]);
        if (fs.existsSync(vttPath) && fs.statSync(vttPath).size > 10) {
          finalVttPath = vttPath;
        }
      } catch {
        finalVttPath = null;
      }
    }
  }

  return {
    videoPath,
    audioPath: chosenAudio ? audioPath : videoPath,
    thumbPath: finalThumbPath,
    vttPath: finalVttPath,
    durationSec: probe.durationSec,
    selectedAudioOrder: audioOrder,
    audioTracks: probe.audioTracks
  };
}
