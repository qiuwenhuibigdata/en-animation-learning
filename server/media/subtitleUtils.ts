export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

function parseTimestamp(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':').map(Number);
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return 0;
}

function formatVttTimestamp(sec: number): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function srtToVtt(srtText: string): string {
  const normalized = srtText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const out: string[] = ['WEBVTT', ''];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    let timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const timeLine = lines[timeLineIdx].replace(/,/g, '.');
    const textLines = lines
      .slice(timeLineIdx + 1)
      .map((l) => l.replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, '').trim())
      .filter(Boolean);
    if (textLines.length === 0) continue;
    out.push(timeLine);
    out.push(textLines.join('\n'));
    out.push('');
  }

  return out.join('\n');
}

export function assToVtt(assText: string): string {
  const normalized = assText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const out: string[] = ['WEBVTT', ''];

  for (const line of lines) {
    if (!line.startsWith('Dialogue:')) continue;
    const payload = line.slice('Dialogue:'.length).trim();
    const parts = payload.split(',');
    if (parts.length < 10) continue;
    const startSec = parseTimestamp(parts[1]);
    const endSec = parseTimestamp(parts[2]);
    const textRaw = parts.slice(9).join(',');
    const cleanText = textRaw
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/gi, '\n')
      .replace(/\\h/gi, ' ')
      .trim();
    if (!cleanText) continue;
    out.push(`${formatVttTimestamp(startSec)} --> ${formatVttTimestamp(endSec)}`);
    out.push(cleanText);
    out.push('');
  }

  return out.join('\n');
}

export function convertSubtitleTextToVtt(content: string, ext: string): string {
  const lower = ext.toLowerCase();
  if (lower === '.vtt') {
    const clean = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    return clean.startsWith('WEBVTT') ? clean : `WEBVTT\n\n${clean}`;
  }
  if (lower === '.ass' || lower === '.ssa') {
    return assToVtt(content);
  }
  return srtToVtt(content);
}

export function parseVttCues(vttContent: string): SubtitleCue[] {
  const normalized = vttContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;

    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;

    const [startRaw, endAndSettings] = lines[timeIdx].split('-->');
    if (!startRaw || !endAndSettings) continue;
    const endRaw = endAndSettings.trim().split(/\s+/)[0];
    const startSec = parseTimestamp(startRaw);
    const endSec = parseTimestamp(endRaw);
    const text = lines
      .slice(timeIdx + 1)
      .map((l) => l.replace(/<[^>]+>/g, '').trim())
      .filter(Boolean)
      .join(' ');

    if (!text) continue;
    cues.push({
      index: cues.length,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      text
    });
  }

  return cues;
}
