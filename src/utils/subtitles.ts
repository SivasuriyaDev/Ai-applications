import type { SubtitleCue } from '../types/media';

/**
 * Parses SRT or WebVTT timestamp strings like "00:01:23,450" or "01:23.450" into milliseconds.
 */
export function parseTimestampToMs(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length < 2 || parts.length > 3) {
    return NaN;
  }

  let hours = 0;
  let minutes = 0;
  let seconds = 0;

  if (parts.length === 3) {
    hours = Number(parts[0]);
    minutes = Number(parts[1]);
    seconds = Number(parts[2]);
  } else {
    minutes = Number(parts[0]);
    seconds = Number(parts[1]);
  }

  if ([hours, minutes, seconds].some((n) => Number.isNaN(n) || n < 0)) {
    return NaN;
  }

  return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000);
}

function parseAssSubtitles(normalized: string): SubtitleCue[] {
  const lines = normalized.split('\n');
  const cues: SubtitleCue[] = [];
  let nextId = 1;
  let startIndex = 1;
  let endIndex = 2;
  let textIndex = 9;
  let fieldCount = 10;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('Format:')) {
      const fields = line
        .slice('Format:'.length)
        .split(',')
        .map((f) => f.trim().toLowerCase());
      const sIdx = fields.indexOf('start');
      const eIdx = fields.indexOf('end');
      const tIdx = fields.indexOf('text');
      if (sIdx !== -1 && eIdx !== -1 && tIdx !== -1) {
        startIndex = sIdx;
        endIndex = eIdx;
        textIndex = tIdx;
        fieldCount = fields.length;
      }
      continue;
    }

    if (!line.startsWith('Dialogue:')) continue;
    const payload = line.slice('Dialogue:'.length).trimStart();
    const parts = payload.split(',');
    if (parts.length <= Math.max(startIndex, endIndex, textIndex)) continue;

    const startMs = parseTimestampToMs(parts[startIndex] ?? '');
    const endMs = parseTimestampToMs(parts[endIndex] ?? '');
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) continue;

    const rawText =
      textIndex === fieldCount - 1
        ? parts.slice(textIndex).join(',')
        : (parts[textIndex] ?? '');

    const cleanText = rawText
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' ')
      .trim();

    if (!cleanText) continue;

    cues.push({
      id: nextId++,
      startMs,
      endMs,
      text: cleanText,
    });
  }

  return cues.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Parses .srt, .vtt, or .ass/.ssa text into normalized SubtitleCue entries sorted by start time.
 */
export function parseSubtitles(content: string): SubtitleCue[] {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  if (normalized.includes('Dialogue:') && (normalized.includes('[Events]') || normalized.includes('[Script Info]'))) {
    const assCues = parseAssSubtitles(normalized);
    if (assCues.length > 0) return assCues;
  }

  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  let nextId = 1;

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;

    const timingLineIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingLineIndex === -1) continue;

    const timingLine = lines[timingLineIndex];
    const [rawStart, rawEndWithSettings] = timingLine.split('-->');
    if (!rawStart || !rawEndWithSettings) continue;

    const rawEnd = rawEndWithSettings.trim().split(/\s+/)[0];
    const startMs = parseTimestampToMs(rawStart);
    const endMs = parseTimestampToMs(rawEnd);

    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      continue;
    }

    const textLines = lines.slice(timingLineIndex + 1);
    if (textLines.length === 0) continue;

    const cleanText = textLines
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim();

    if (!cleanText) continue;

    cues.push({
      id: nextId++,
      startMs,
      endMs,
      text: cleanText,
    });
  }

  return cues.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Finds the active subtitle cue at a given playback timestamp with optional sync offset.
 * Positive offsetMs delays subtitles (shows later); negative offsetMs advances subtitles.
 */
export function findActiveCue(
  cues: SubtitleCue[],
  currentTimeMs: number,
  offsetMs = 0
): SubtitleCue | null {
  if (cues.length === 0) return null;
  const effectiveTimeMs = currentTimeMs - offsetMs;

  // Binary search for the rightmost cue with startMs <= effectiveTimeMs
  let lo = 0;
  let hi = cues.length - 1;
  let candidate = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].startMs <= effectiveTimeMs) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (candidate !== -1) {
    // Check candidate and a small backward window for overlapping cues (earliest matching cue wins)
    const windowStart = Math.max(0, candidate - 12);
    for (let i = windowStart; i <= candidate; i++) {
      const cue = cues[i];
      if (effectiveTimeMs >= cue.startMs && effectiveTimeMs <= cue.endMs) {
        return cue;
      }
    }
  }

  return null;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimeDelta(deltaSec: number): string {
  const sign = deltaSec >= 0 ? '+' : '-';
  return `${sign}${formatDuration(Math.abs(Math.round(deltaSec)))}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
