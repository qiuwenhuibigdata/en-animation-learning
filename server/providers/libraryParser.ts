import path from 'node:path';

export interface RawMediaFile {
  path: string;
  sizeBytes: number;
  fsId?: string;
}

export interface ParsedEpisode {
  episodeNum: number;
  title: string;
  filePath: string;
  fsId: string | null;
  fileExt: string;
  sizeBytes: number;
  subtitleSourcePath: string | null;
}

export interface ParsedSeries {
  title: string;
  level: number;
  dirPath: string;
  coverPath: string | null;
  episodes: ParsedEpisode[];
}

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.m4v']);
const SUBTITLE_EXTS = new Set(['.vtt', '.srt', '.ass']);
const SUBTITLE_PRIORITY: Record<string, number> = { '.vtt': 3, '.srt': 2, '.ass': 1 };
const COVER_NAMES = new Set(['poster.jpg', 'poster.jpeg', 'poster.png', 'cover.jpg', 'cover.jpeg', 'cover.png', 'folder.jpg', 'folder.png']);

export function normalizePosixPath(input: string): string {
  const replaced = input.replace(/\\/g, '/').replace(/\/+/g, '/');
  return replaced.length > 1 && replaced.endsWith('/') ? replaced.slice(0, -1) : replaced;
}

export function extractLevelFromFolderName(folderName: string): number | null {
  const patterns = [
    /^level[\s_-]*([1-5])\b/i,
    /^l[\s_-]*([1-5])(?:\b|[^a-z0-9]|$)/i,
    /^第\s*([1-5])\s*[级阶层]/,
    /^([1-5])\s*[级阶]/
  ];
  for (const regex of patterns) {
    const m = folderName.trim().match(regex);
    if (m) {
      return Math.min(5, Math.max(1, Number(m[1])));
    }
  }
  return null;
}

export function extractEpisodeInfo(fileName: string, fallbackIndex: number): { episodeNum: number; title: string } {
  const ext = path.posix.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length).trim();

  let episodeNum = fallbackIndex;
  const sxe = base.match(/s\d{1,2}\s*e(\d{1,3})/i);
  const epMatch = base.match(/\bep(?:isode)?[\s._-]*(\d{1,3})\b/i);
  const leadingNum = base.match(/^(\d{1,3})(?:[\s._-]+|$)/);
  const anyNum = base.match(/(\d{1,3})/);

  if (sxe) {
    episodeNum = Number(sxe[1]);
  } else if (epMatch) {
    episodeNum = Number(epMatch[1]);
  } else if (leadingNum) {
    episodeNum = Number(leadingNum[1]);
  } else if (anyNum) {
    episodeNum = Number(anyNum[1]);
  }

  const cleaned = base
    .replace(/^s\d{1,2}\s*e\d{1,3}[\s._-]*/i, '')
    .replace(/^ep(?:isode)?[\s._-]*\d{1,3}[\s._-]*/i, '')
    .replace(/^\d{1,3}[\s._-]+/, '')
    .replace(/[._]+/g, ' ')
    .trim();

  const title = cleaned.length > 0 ? cleaned : base;
  return { episodeNum, title };
}

export function parseMediaEntries(rootPath: string, entries: RawMediaFile[]): ParsedSeries[] {
  const normalizedRoot = normalizePosixPath(rootPath);
  const folderMap = new Map<string, {
    level: number;
    title: string;
    dirPath: string;
    videos: RawMediaFile[];
    subtitles: Map<string, { path: string; ext: string }>;
    coverPath: string | null;
  }>();

  for (const raw of entries) {
    const normPath = normalizePosixPath(raw.path);
    let rel = normPath;
    if (normalizedRoot && normalizedRoot !== '/' && normPath.toLowerCase().startsWith(normalizedRoot.toLowerCase() + '/')) {
      rel = normPath.slice(normalizedRoot.length + 1);
    } else if (normPath.startsWith('/')) {
      rel = normPath.slice(1);
    }

    const parts = rel.split('/').filter(Boolean);
    if (parts.length === 0) continue;

    const fileName = parts[parts.length - 1];
    const ext = path.posix.extname(fileName).toLowerCase();
    const dirSegments = parts.slice(0, -1);

    let level = 1;
    let seriesTitle = 'My English Cartoons';
    if (dirSegments.length >= 2) {
      const detectedLevel = extractLevelFromFolderName(dirSegments[0]);
      if (detectedLevel !== null) {
        level = detectedLevel;
        seriesTitle = dirSegments[1];
      } else {
        seriesTitle = dirSegments[dirSegments.length - 1];
      }
    } else if (dirSegments.length === 1) {
      const detectedLevel = extractLevelFromFolderName(dirSegments[0]);
      if (detectedLevel !== null) {
        level = detectedLevel;
        seriesTitle = `Level ${detectedLevel} Collection`;
      } else {
        seriesTitle = dirSegments[0];
      }
    }

    const dirPath = normalizePosixPath(path.posix.dirname(normPath));
    if (!folderMap.has(dirPath)) {
      folderMap.set(dirPath, {
        level,
        title: seriesTitle,
        dirPath,
        videos: [],
        subtitles: new Map(),
        coverPath: null
      });
    }
    const bucket = folderMap.get(dirPath)!;

    if (VIDEO_EXTS.has(ext)) {
      bucket.videos.push({ ...raw, path: normPath });
    } else if (SUBTITLE_EXTS.has(ext)) {
      const stem = fileName.slice(0, fileName.length - ext.length).toLowerCase();
      // Also strip optional language suffix like .en or .eng
      const normalizedStem = stem.replace(/\.(en|eng|english)$/i, '');
      const existing = bucket.subtitles.get(normalizedStem);
      if (!existing || (SUBTITLE_PRIORITY[ext] ?? 0) > (SUBTITLE_PRIORITY[existing.ext] ?? 0)) {
        bucket.subtitles.set(normalizedStem, { path: normPath, ext });
      }
    } else if (COVER_NAMES.has(fileName.toLowerCase())) {
      if (!bucket.coverPath) {
        bucket.coverPath = normPath;
      }
    }
  }

  const parsedSeries: ParsedSeries[] = [];
  for (const bucket of folderMap.values()) {
    if (bucket.videos.length === 0) continue;

    bucket.videos.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));

    const episodes: ParsedEpisode[] = bucket.videos.map((v, idx) => {
      const fileName = path.posix.basename(v.path);
      const ext = path.posix.extname(fileName).toLowerCase();
      const stem = fileName.slice(0, fileName.length - ext.length).toLowerCase();
      const subMatch = bucket.subtitles.get(stem);
      const { episodeNum, title } = extractEpisodeInfo(fileName, idx + 1);
      return {
        episodeNum,
        title,
        filePath: v.path,
        fsId: v.fsId ?? null,
        fileExt: ext,
        sizeBytes: v.sizeBytes,
        subtitleSourcePath: subMatch ? subMatch.path : null
      };
    });

    episodes.sort((a, b) => a.episodeNum - b.episodeNum || a.filePath.localeCompare(b.filePath, undefined, { numeric: true }));

    parsedSeries.push({
      title: bucket.title,
      level: bucket.level,
      dirPath: bucket.dirPath,
      coverPath: bucket.coverPath,
      episodes
    });
  }

  parsedSeries.sort((a, b) => a.level - b.level || a.title.localeCompare(b.title));
  return parsedSeries;
}
