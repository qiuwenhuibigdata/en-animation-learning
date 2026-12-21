import fs from 'node:fs';
import path from 'node:path';
import { normalizePosixPath, parseMediaEntries, type ParsedSeries, type RawMediaFile } from './libraryParser.js';

export function scanLocalDirectory(rootDir: string): ParsedSeries[] {
  const absRoot = path.resolve(rootDir);
  if (!fs.existsSync(absRoot)) {
    fs.mkdirSync(absRoot, { recursive: true });
    return [];
  }

  const files: RawMediaFile[] = [];

  function walk(currentDir: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const stat = fs.statSync(fullPath);
        const rel = normalizePosixPath(path.relative(absRoot, fullPath));
        files.push({
          path: `/${rel}`,
          sizeBytes: stat.size
        });
      }
    }
  }

  walk(absRoot);
  return parseMediaEntries('/', files);
}

export function resolveLocalFilePath(rootDir: string, storedPath: string): string {
  const absRoot = path.resolve(rootDir);
  const rel = storedPath.replace(/^[/\\]+/, '');
  const resolved = path.resolve(absRoot, rel);
  if (!resolved.startsWith(absRoot)) {
    throw new Error('Invalid local media path traversal');
  }
  return resolved;
}
