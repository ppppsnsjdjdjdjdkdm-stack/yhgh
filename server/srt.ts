// SRT parser, Arabic encoding checker, validator (with exact line numbers),
// and code-based word timing calculator for «سبورة».

export interface WordTiming {
  index: number; // 0-based within segment
  text: string;
  start: number;
  end: number;
  manual?: boolean;
}

export interface SrtSegment {
  id: string;
  index: number; // 1-based display index
  lineNumber: number; // 1-based line number in original SRT
  start: number; // seconds
  end: number; // seconds
  text: string;
  words: WordTiming[];
}

export interface SrtIssue {
  lineNumber: number;
  segmentIndex?: number;
  kind: 'encoding' | 'format' | 'time_order' | 'overlap' | 'exceeds_audio' | 'empty_text';
  severity: 'error' | 'warn';
  message: string;
}

export interface SrtParseResult {
  segments: SrtSegment[];
  issues: SrtIssue[];
  encodingOk: boolean;
  detectedEncoding: 'utf-8' | 'windows-1256' | 'unknown';
}

const TIME_RE = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/;

function toSeconds(h: string, m: string, s: string, ms: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// Strict formula requested by user:
// duration(word) = duration(segment) * (len(word) / sum(len(all words)))
export function computeWordTimings(text: string, start: number, end: number): WordTiming[] {
  const tokens = text
    .replace(/\r?\n/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];
  const duration = Math.max(0.05, end - start);
  // Count visible letters/digits (ignore pure punctuation when possible, min weight 1).
  const lengths = tokens.map((w) => {
    const clean = w.replace(/[^\p{L}\p{N}]/gu, '');
    return Math.max(1, clean.length || w.length);
  });
  const totalLen = lengths.reduce((a, b) => a + b, 0);

  const words: WordTiming[] = [];
  let cursor = start;
  for (let i = 0; i < tokens.length; i++) {
    const share = (lengths[i] / totalLen) * duration;
    const wEnd = i === tokens.length - 1 ? end : Math.min(end, cursor + share);
    words.push({
      index: i,
      text: tokens[i],
      start: round3(cursor),
      end: round3(Math.max(cursor + 0.01, wEnd)),
    });
    cursor = wEnd;
  }
  return words;
}

// Detect broken Arabic encoding (mojibake or UTF-8 replacement character).
export function decodeSrtBuffer(buf: Buffer): { text: string; encodingOk: boolean; detectedEncoding: 'utf-8' | 'windows-1256' | 'unknown' } {
  // Strip UTF-8 BOM if present
  const hasUtf8Bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(hasUtf8Bom ? buf.subarray(3) : buf);
  const replacementCount = (utf8Text.match(/\uFFFD/g) || []).length;

  if (replacementCount === 0) {
    // Check classic Arabic mojibake (UTF-8 Arabic bytes misinterpreted as Latin-1: Ø§Ù„...)
    const mojibakeHits = (utf8Text.match(/[ØÙ][\x80-\xBF£¥§©«®°±²³µ¶¹»¼½¾¿]/g) || []).length;
    if (mojibakeHits >= 3) {
      return { text: utf8Text, encodingOk: false, detectedEncoding: 'unknown' };
    }
    return { text: utf8Text, encodingOk: true, detectedEncoding: 'utf-8' };
  }

  // Try decoding as windows-1256 for Arabic legacy SRT files
  try {
    const w1256 = new TextDecoder('windows-1256', { fatal: false }).decode(buf);
    if ((w1256.match(/[\u0600-\u06FF]/g) || []).length > 0) {
      return { text: w1256, encodingOk: true, detectedEncoding: 'windows-1256' };
    }
  } catch {
    // runtime may lack windows-1256
  }

  return { text: utf8Text, encodingOk: false, detectedEncoding: 'unknown' };
}

export function validateSegments(segments: SrtSegment[], audioDurationSec?: number | null): SrtIssue[] {
  const issues: SrtIssue[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg.text.trim()) {
      issues.push({
        lineNumber: seg.lineNumber,
        segmentIndex: seg.index,
        kind: 'empty_text',
        severity: 'error',
        message: `السطر ${seg.lineNumber}: نص المقطع رقم ${seg.index} فارغ.`,
      });
    }
    if (seg.text.includes('\uFFFD')) {
      issues.push({
        lineNumber: seg.lineNumber,
        segmentIndex: seg.index,
        kind: 'encoding',
        severity: 'error',
        message: `السطر ${seg.lineNumber}: توجد حروف عربية تالفة بسبب ترميز الملف.`,
      });
    }
    if (!Number.isFinite(seg.start) || !Number.isFinite(seg.end) || seg.end <= seg.start) {
      issues.push({
        lineNumber: seg.lineNumber,
        segmentIndex: seg.index,
        kind: 'time_order',
        severity: 'error',
        message: `السطر ${seg.lineNumber}: وقت النهاية (${seg.end.toFixed(2)}ث) قبل أو يساوي البداية (${seg.start.toFixed(2)}ث).`,
      });
    }
    if (i > 0 && seg.start < segments[i - 1].end - 0.005) {
      issues.push({
        lineNumber: seg.lineNumber,
        segmentIndex: seg.index,
        kind: 'overlap',
        severity: 'warn',
        message: `السطر ${seg.lineNumber}: المقطع رقم ${seg.index} متداخل زمنياً مع المقطع ${segments[i - 1].index} (${seg.start.toFixed(2)}ث < ${segments[i - 1].end.toFixed(2)}ث).`,
      });
    }
    if (audioDurationSec && audioDurationSec > 0 && seg.end > audioDurationSec + 0.15) {
      issues.push({
        lineNumber: seg.lineNumber,
        segmentIndex: seg.index,
        kind: 'exceeds_audio',
        severity: 'warn',
        message: `السطر ${seg.lineNumber}: توقيت المقطع ${seg.index} (${seg.end.toFixed(2)}ث) أطول من مدة الصوت (${audioDurationSec.toFixed(2)}ث).`,
      });
    }
  }
  return issues;
}

export function parseSrtText(rawText: string, audioDurationSec?: number | null, encodingOk = true, detectedEncoding: 'utf-8' | 'windows-1256' | 'unknown' = 'utf-8'): SrtParseResult {
  const issues: SrtIssue[] = [];
  if (!encodingOk) {
    issues.push({
      lineNumber: 1,
      kind: 'encoding',
      severity: 'error',
      message: 'السطر 1: ترميز الملف العربي غير سليم (يفضّل حفظ ملف SRT بترميز UTF-8).',
    });
  }

  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const segments: SrtSegment[] = [];

  let i = 0;
  while (i < lines.length) {
    // Skip blank lines
    while (i < lines.length && !lines[i].trim()) i++;
    if (i >= lines.length) break;

    let blockStartLine = i + 1;
    let timeLine = lines[i].trim();

    // Optional numeric cue index line
    if (/^\d+$/.test(timeLine) && i + 1 < lines.length) {
      i++;
      blockStartLine = i + 1;
      timeLine = lines[i].trim();
    }

    const match = timeLine.match(TIME_RE);
    if (!match) {
      issues.push({
        lineNumber: blockStartLine,
        kind: 'format',
        severity: 'error',
        message: `السطر ${blockStartLine}: صيغة التوقيت غير صحيحة («${timeLine.slice(0, 40)}»).`,
      });
      // Advance until next blank line
      while (i < lines.length && lines[i].trim()) i++;
      continue;
    }

    const start = toSeconds(match[1], match[2], match[3], match[4]);
    const end = toSeconds(match[5], match[6], match[7], match[8]);
    i++;

    const textLines: string[] = [];
    while (i < lines.length && lines[i].trim()) {
      textLines.push(lines[i].trim());
      i++;
    }
    const text = textLines.join(' ').trim();
    const index = segments.length + 1;
    segments.push({
      id: `seg-${index}`,
      index,
      lineNumber: blockStartLine,
      start: round3(start),
      end: round3(end),
      text,
      words: computeWordTimings(text, start, end),
    });
  }

  if (segments.length === 0 && rawText.trim().length > 0) {
    issues.push({
      lineNumber: 1,
      kind: 'format',
      severity: 'error',
      message: 'السطر 1: لم يتم العثور على أي مقاطع SRT صالحة في الملف.',
    });
  }

  issues.push(...validateSegments(segments, audioDurationSec));

  return { segments, issues, encodingOk, detectedEncoding };
}

export function formatSrtTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const p = (v: number, n = 2) => String(v).padStart(n, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(ms, 3)}`;
}

export function serializeSegmentsToSrt(segments: SrtSegment[]): string {
  return segments
    .map((seg, idx) => `${idx + 1}\n${formatSrtTime(seg.start)} --> ${formatSrtTime(seg.end)}\n${seg.text.trim()}\n`)
    .join('\n');
}
