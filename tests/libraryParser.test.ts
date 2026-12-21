import { describe, expect, it } from 'vitest';
import { extractLevelFromFolderName, parseMediaEntries } from '../server/providers/libraryParser.js';
import { convertSubtitleTextToVtt, parseVttCues } from '../server/media/subtitleUtils.js';

describe('libraryParser', () => {
  it('detects levels from common folder names', () => {
    expect(extractLevelFromFolderName('Level 1')).toBe(1);
    expect(extractLevelFromFolderName('L2 - 进阶')).toBe(2);
    expect(extractLevelFromFolderName('level_3')).toBe(3);
    expect(extractLevelFromFolderName('第4级')).toBe(4);
    expect(extractLevelFromFolderName('Peppa Pig')).toBeNull();
  });

  it('maps Netdisk folder hierarchy into levels, episodes, subtitles and covers', () => {
    const parsed = parseMediaEntries('/英语动画', [
      { path: '/英语动画/Level 2/Peppa Pig S01/poster.jpg', sizeBytes: 12000 },
      { path: '/英语动画/Level 2/Peppa Pig S01/S01E02 Mr Dinosaur.mkv', sizeBytes: 50_000_000, fsId: '202' },
      { path: '/英语动画/Level 2/Peppa Pig S01/S01E01 Muddy Puddles.mkv', sizeBytes: 48_000_000, fsId: '201' },
      { path: '/英语动画/Level 2/Peppa Pig S01/S01E01 Muddy Puddles.srt', sizeBytes: 4200, fsId: '2011' },
      { path: '/英语动画/Level 1/Super Simple Songs/01 Twinkle Star.mp4', sizeBytes: 25_000_000, fsId: '101' },
      { path: '/英语动画/Level 1/Super Simple Songs/01 Twinkle Star.en.ass', sizeBytes: 3100, fsId: '1011' }
    ]);

    expect(parsed).toHaveLength(2);
    expect(parsed[0].level).toBe(1);
    expect(parsed[0].title).toBe('Super Simple Songs');
    expect(parsed[0].episodes[0].subtitleSourcePath).toBe('/英语动画/Level 1/Super Simple Songs/01 Twinkle Star.en.ass');

    expect(parsed[1].level).toBe(2);
    expect(parsed[1].title).toBe('Peppa Pig S01');
    expect(parsed[1].coverPath).toBe('/英语动画/Level 2/Peppa Pig S01/poster.jpg');
    expect(parsed[1].episodes.map((e) => e.episodeNum)).toEqual([1, 2]);
    expect(parsed[1].episodes[0].title).toBe('Muddy Puddles');
    expect(parsed[1].episodes[0].subtitleSourcePath).toBe('/英语动画/Level 2/Peppa Pig S01/S01E01 Muddy Puddles.srt');
    expect(parsed[1].episodes[1].subtitleSourcePath).toBeNull();
  });

  it('converts SRT and ASS subtitles to WebVTT and parses timestamped cues', () => {
    const srt = `1
00:00:01,200 --> 00:00:03,800
<i>Hello, sunshine!</i>

2
00:00:04,000 --> 00:00:06,500
Let's jump in muddy puddles!
`;
    const vtt = convertSubtitleTextToVtt(srt, '.srt');
    const cues = parseVttCues(vtt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ index: 0, startSec: 1.2, endSec: 3.8, text: 'Hello, sunshine!' });
    expect(cues[1].text).toBe("Let's jump in muddy puddles!");

    const ass = `[Events]
Dialogue: 0,0:00:02.50,0:00:05.00,Default,,0,0,0,,{\\an8}Look at the rainbow!\\NSo bright!`;
    const assVtt = convertSubtitleTextToVtt(ass, '.ass');
    const assCues = parseVttCues(assVtt);
    expect(assCues).toHaveLength(1);
    expect(assCues[0].startSec).toBe(2.5);
    expect(assCues[0].text).toBe('Look at the rainbow! So bright!');
  });
});
