import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { getFfmpegPath } from './ffmpegBin.js';

const execFileAsync = promisify(execFile);

async function createSampleMp4(destPath: string, color: string, freqHz: number, durationSec: number): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  await execFileAsync(getFfmpegPath(), [
    '-y',
    '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:d=${durationSec}:r=24`,
    '-f', 'lavfi', '-i', `sine=frequency=${freqHz}:duration=${durationSec}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    '-movflags', '+faststart',
    destPath
  ]);
}

async function createDualAudioMkv(destPath: string, durationSec: number): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  await execFileAsync(getFfmpegPath(), [
    '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=640x360:duration=${durationSec}:rate=24`,
    '-f', 'lavfi', '-i', `sine=frequency=330:duration=${durationSec}`,
    '-f', 'lavfi', '-i', `sine=frequency=660:duration=${durationSec}`,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-map', '2:a:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    '-metadata:s:a:0', 'language=chi',
    '-metadata:s:a:0', 'title=Mandarin Dub',
    '-metadata:s:a:1', 'language=eng',
    '-metadata:s:a:1', 'title=English Original',
    destPath
  ]);
}

export async function seedDemoMediaIfEmpty(localMediaRoot: string): Promise<boolean> {
  const absRoot = path.resolve(localMediaRoot);
  fs.mkdirSync(absRoot, { recursive: true });

  const existing = fs.readdirSync(absRoot).filter((name) => !name.startsWith('.'));
  if (existing.length > 0) {
    return false;
  }

  // Level 1: Morning Songs (2 MP4 episodes + external SRT subtitles)
  const l1Dir = path.join(absRoot, 'Level 1', 'Morning Songs');
  await createSampleMp4(path.join(l1Dir, '01 Hello Sunshine.mp4'), '0x38bdf8', 523, 10);
  fs.writeFileSync(
    path.join(l1Dir, '01 Hello Sunshine.srt'),
    `1
00:00:00,500 --> 00:00:03,200
Good morning, sunshine! Are you ready to explore today?

2
00:00:03,500 --> 00:00:06,500
Look outside the window. The birds are singing happily!

3
00:00:06,800 --> 00:00:09,600
Let's put on our sneakers and start a brand new adventure!
`,
    'utf8'
  );

  await createSampleMp4(path.join(l1Dir, '02 Rainbow Colors.mp4'), '0xf59e0b', 587, 10);
  fs.writeFileSync(
    path.join(l1Dir, '02 Rainbow Colors.srt'),
    `1
00:00:00,500 --> 00:00:03,400
After the rain stops, a bright rainbow appears in the sky.

2
00:00:03,700 --> 00:00:06,800
Can you count all seven colors from red to violet?

3
00:00:07,000 --> 00:00:09,700
Red, orange, yellow, green, blue, indigo, and violet!
`,
    'utf8'
  );

  // Level 2: Space Puppies (Dual-Audio MKV -> proves auto English track selection + MKV remux)
  const l2Dir = path.join(absRoot, 'Level 2', 'Space Puppies');
  await createDualAudioMkv(path.join(l2Dir, 'S01E01 Rocket Launch.mkv'), 12);
  fs.writeFileSync(
    path.join(l2Dir, 'S01E01 Rocket Launch.srt'),
    `1
00:00:00,500 --> 00:00:03,800
Captain Max checks the control panel inside the silver rocket.

2
00:00:04,000 --> 00:00:07,500
Three, two, one, blast off! We are flying past the glowing moon!

3
00:00:07,800 --> 00:00:11,500
Remember to listen closely and repeat the mission words with me!
`,
    'utf8'
  );

  // Level 3: Ocean Mysteries (No subtitle file -> demonstrates -5s / AB loop fallback & AI Subtitle option)
  const l3Dir = path.join(absRoot, 'Level 3', 'Ocean Mysteries');
  await createSampleMp4(path.join(l3Dir, '01 Coral Reef Secret.mp4'), '0x0d9488', 440, 10);

  return true;
}
