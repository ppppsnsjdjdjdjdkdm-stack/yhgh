import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getLibraryAssetFile } from './library.ts';
import { appendLog } from './logger.ts';
import { DEMO_PREVIEW_DIR, RENDER_SCRIPT, TAJAWAL_FONT_PATH, ensureAppDirs } from './paths.ts';
import { generateWithProvider, getActiveProviderOrThrow } from './providers.ts';
import type { SrtSegment } from './srt.ts';
import {
  checkBoardSafety,
  getOutputDimensions,
  getTemplateSlots,
  type AspectRatio,
  type BoardEvent,
  type BoardSpec,
  type ColorRole,
  type FpsPreset,
  type Rect,
  type ResolutionPreset,
  type TemplateKind,
} from './templates.ts';
import { inspectEnvironment } from './tools.ts';
import { getVaultPublicState } from './vault.ts';

export type ElementKind = 'text' | 'line' | 'arrow' | 'shape' | 'icon' | 'image' | 'fill' | 'erase';
export type BasicShape = 'circle' | 'rect' | 'check' | 'cross' | 'arrow_straight' | 'arrow_curved';

export interface SceneElement {
  id: string;
  kind: ElementKind;
  slot: string;
  colorRole: ColorRole;
  startSegment: number; // 1-based SRT segment index
  startWord: number; // 0-based word index inside that segment
  text?: string;
  shape?: BasicShape;
  iconName?: string;
  assetId?: string;
  startSec: number;
  endSec: number;
  overrideStartSec?: number;
}

export interface GeneratedScene {
  id: string;
  index: number; // 1-based
  type: 'whiteboard'; // Future-ready: '3d_remotion' | '3d_hyperframes'
  template: TemplateKind;
  title: string;
  segmentIndices: number[]; // 1-based
  startSec: number;
  endSec: number;
  elements: SceneElement[];
  reviewIssues: string[];
  aiReviewNote?: string;
  attempts: number;
}

const VALID_TEMPLATES = new Set<TemplateKind>(['title_diagram_result', 'steps_rtl', 'comparison', 'center_idea']);
const VALID_KINDS = new Set<ElementKind>(['text', 'line', 'arrow', 'shape', 'icon', 'image', 'fill', 'erase']);
const VALID_COLORS = new Set<ColorRole>(['ink', 'blue', 'accent', 'wash', 'warm']);
const VALID_SHAPES = new Set<BasicShape>(['circle', 'rect', 'check', 'cross', 'arrow_straight', 'arrow_curved']);

export const ALLOWED_SLOTS: Record<TemplateKind, string[]> = {
  title_diagram_result: ['title', 'diagram', 'result', 'caption'],
  steps_rtl: ['title', 'step1', 'step2', 'step3'],
  comparison: ['title', 'compareRight', 'compareLeft'],
  center_idea: ['center'],
};

// Curated vector icon polylines (normalized 0..100 coordinates) so render.py draws them hand-by-hand!
export const ICON_POLYLINES: Record<string, Array<Array<[number, number]>>> = {
  lightbulb: [
    [[50, 12], [32, 20], [24, 38], [32, 56], [38, 66], [62, 66], [68, 56], [76, 38], [68, 20], [50, 12]],
    [[39, 75], [61, 75]],
    [[42, 84], [58, 84]],
    [[50, 32], [50, 52]],
  ],
  target: [
    [[50, 12], [24, 24], [12, 50], [24, 76], [50, 88], [76, 76], [88, 50], [76, 24], [50, 12]],
    [[50, 28], [34, 36], [28, 50], [34, 64], [50, 72], [66, 64], [72, 50], [66, 36], [50, 28]],
    [[50, 46], [46, 50], [50, 54], [54, 50], [50, 46]],
  ],
  book: [
    [[50, 24], [18, 18], [18, 76], [50, 82], [50, 24]],
    [[50, 24], [82, 18], [82, 76], [50, 82]],
  ],
  clock: [
    [[50, 12], [24, 24], [12, 50], [24, 76], [50, 88], [76, 76], [88, 50], [76, 24], [50, 12]],
    [[50, 26], [50, 50], [68, 60]],
  ],
  zap: [
    [[56, 10], [24, 54], [48, 54], [42, 90], [76, 44], [52, 44], [56, 10]],
  ],
  shield: [
    [[50, 10], [82, 24], [78, 56], [50, 88], [22, 56], [18, 24], [50, 10]],
    [[36, 50], [46, 60], [66, 38]],
  ],
  chart: [
    [[16, 18], [16, 82], [86, 82]],
    [[30, 82], [30, 54]],
    [[50, 82], [50, 34]],
    [[70, 82], [70, 22]],
  ],
  star: [
    [[50, 12], [61, 38], [88, 40], [68, 58], [74, 86], [50, 72], [26, 86], [32, 58], [12, 40], [39, 38], [50, 12]],
  ],
  users: [
    [[36, 20], [28, 28], [32, 40], [42, 40], [46, 28], [36, 20]],
    [[18, 78], [22, 58], [38, 52], [52, 58], [56, 78]],
    [[66, 26], [60, 34], [64, 42], [72, 42], [76, 34], [66, 26]],
    [[58, 56], [70, 52], [82, 60], [84, 78]],
  ],
  compass: [
    [[50, 12], [24, 24], [12, 50], [24, 76], [50, 88], [76, 76], [88, 50], [76, 24], [50, 12]],
    [[64, 34], [44, 44], [36, 66], [56, 56], [64, 34]],
  ],
  'check-circle': [
    [[50, 12], [24, 24], [12, 50], [24, 76], [50, 88], [76, 76], [88, 50], [76, 24], [50, 12]],
    [[34, 52], [46, 64], [68, 38]],
  ],
  globe: [
    [[50, 12], [24, 24], [12, 50], [24, 76], [50, 88], [76, 76], [88, 50], [76, 24], [50, 12]],
    [[14, 50], [86, 50]],
    [[50, 12], [36, 32], [36, 68], [50, 88]],
    [[50, 12], [64, 32], [64, 68], [50, 88]],
  ],
  layers: [
    [[50, 14], [16, 32], [50, 50], [84, 32], [50, 14]],
    [[16, 50], [50, 68], [84, 50]],
    [[16, 68], [50, 86], [84, 68]],
  ],
  'trending-up': [
    [[14, 74], [38, 50], [54, 62], [84, 28]],
    [[66, 28], [84, 28], [84, 46]],
  ],
};

// Group SRT segments into clean scenes (~1–3 segments or ~8–18s per scene).
export function groupSegmentsIntoScenes(segments: SrtSegment[]): SrtSegment[][] {
  if (segments.length === 0) return [];
  const groups: SrtSegment[][] = [];
  let bucket: SrtSegment[] = [];
  let start = segments[0].start;

  for (const seg of segments) {
    if (bucket.length > 0 && (bucket.length >= 3 || seg.end - start > 15)) {
      groups.push(bucket);
      bucket = [];
      start = seg.start;
    }
    bucket.push(seg);
  }
  if (bucket.length > 0) groups.push(bucket);
  return groups;
}

function resolveWordStartSec(segments: SrtSegment[], segIndex1: number, wordIdx0: number): number {
  const seg = segments.find((s) => s.index === segIndex1) || segments[0];
  if (!seg) return 0;
  const word = seg.words[Math.max(0, Math.min(seg.words.length - 1, wordIdx0))];
  return word ? word.start : seg.start;
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) {
    throw new Error('لم يُرجع الموديل كائن JSON صالح.');
  }
  return JSON.parse(candidate.slice(first, last + 1));
}

function validateAndNormalizeScene(
  raw: unknown,
  sceneIndex: number,
  sceneSegments: SrtSegment[],
  allSegments: SrtSegment[],
  attempts: number
): GeneratedScene {
  if (!raw || typeof raw !== 'object') {
    throw new Error('الرد ليس كائن JSON.');
  }
  const obj = raw as Record<string, unknown>;
  const template = obj.template as TemplateKind;
  if (!VALID_TEMPLATES.has(template)) {
    throw new Error(`قالب غير مدعوم: ${String(obj.template)}`);
  }
  const allowedSlots = ALLOWED_SLOTS[template];
  const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 60) : `مشهد ${sceneIndex}`;
  if (!Array.isArray(obj.elements) || obj.elements.length === 0) {
    throw new Error('قائمة elements فارغة أو غير صالحة.');
  }

  const sceneStart = sceneSegments[0].start;
  const sceneEnd = sceneSegments[sceneSegments.length - 1].end;
  const validSegNums = new Set(sceneSegments.map((s) => s.index));

  const elements: SceneElement[] = [];
  for (let i = 0; i < Math.min(obj.elements.length, 8); i++) {
    const el = obj.elements[i] as Record<string, unknown>;
    const kind = el.kind as ElementKind;
    const slot = String(el.slot || allowedSlots[0]);
    const colorRole = el.colorRole as ColorRole;
    if (!VALID_KINDS.has(kind)) throw new Error(`elements[${i}].kind غير صالح: ${String(el.kind)}`);
    if (!allowedSlots.includes(slot)) throw new Error(`elements[${i}].slot غير متاح للقالب ${template}: ${slot}`);
    if (!VALID_COLORS.has(colorRole)) throw new Error(`elements[${i}].colorRole غير صالح: ${String(el.colorRole)}`);

    const rawSeg = Number(el.startSegment);
    const startSegment = validSegNums.has(rawSeg) ? rawSeg : sceneSegments[0].index;
    const startWord = Math.max(0, Math.floor(Number(el.startWord) || 0));

    const segObj = allSegments.find((s) => s.index === startSegment) || sceneSegments[0];
    const startSec = Math.max(0, resolveWordStartSec(allSegments, startSegment, startWord) - sceneStart);
    const rawDuration = kind === 'text' ? Math.max(0.55, Math.min(2.2, String(el.text || '').length * 0.055)) : kind === 'fill' ? 0.55 : 0.9;
    const sceneLen = Math.max(1.0, sceneEnd - sceneStart);
    const endSec = Math.min(sceneLen, Math.max(startSec + 0.35, startSec + rawDuration));

    const normalized: SceneElement = {
      id: `el-${sceneIndex}-${i}-${crypto.randomBytes(2).toString('hex')}`,
      kind,
      slot,
      colorRole,
      startSegment,
      startWord: Math.min(startWord, Math.max(0, segObj.words.length - 1)),
      startSec: Math.round(startSec * 100) / 100,
      endSec: Math.round(endSec * 100) / 100,
    };

    if (kind === 'text') {
      const txt = typeof el.text === 'string' ? el.text.trim() : '';
      if (!txt) throw new Error(`elements[${i}] من نوع text يحتاج نصاً غير فارغ.`);
      normalized.text = txt.slice(0, 72);
    } else if (kind === 'shape') {
      const sh = String(el.shape || 'rect') as BasicShape;
      normalized.shape = VALID_SHAPES.has(sh) ? sh : 'rect';
    } else if (kind === 'icon') {
      normalized.iconName = typeof el.iconName === 'string' && el.iconName.trim() ? el.iconName.trim().toLowerCase() : 'lightbulb';
    } else if (kind === 'image') {
      normalized.assetId = typeof el.assetId === 'string' ? el.assetId.trim() : undefined;
    } else if (kind === 'arrow') {
      normalized.shape = el.shape === 'arrow_curved' ? 'arrow_curved' : 'arrow_straight';
    }

    elements.push(normalized);
  }

  return {
    id: `scene-${sceneIndex}-${crypto.randomBytes(3).toString('hex')}`,
    index: sceneIndex,
    type: 'whiteboard',
    template,
    title,
    segmentIndices: sceneSegments.map((s) => s.index),
    startSec: sceneStart,
    endSec: sceneEnd,
    elements,
    reviewIssues: [],
    attempts,
  };
}

function getSlotRect(template: TemplateKind, slotName: string, aspect: AspectRatio, width: number, height: number): Rect {
  const slots = getTemplateSlots(template, aspect, width, height);
  if (slotName === 'title' && slots.title) return slots.title;
  if (slotName === 'diagram' && slots.diagram) return slots.diagram;
  if (slotName === 'result' && slots.result) return slots.result;
  if (slotName === 'caption' && slots.caption) return slots.caption;
  if (slotName === 'step1' && slots.steps?.[0]) return slots.steps[0];
  if (slotName === 'step2' && slots.steps?.[1]) return slots.steps[1];
  if (slotName === 'step3' && slots.steps?.[2]) return slots.steps[2];
  if (slotName === 'compareRight' && slots.compareRight) return slots.compareRight;
  if (slotName === 'compareLeft' && slots.compareLeft) return slots.compareLeft;
  if (slotName === 'center' && slots.center) return slots.center;
  return slots.safe;
}

function buildShapePaths(shape: BasicShape, rect: Rect, pad: number): Array<Array<[number, number]>> {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const r = Math.max(20, Math.min(rect.w - pad * 2, rect.h - pad * 2) * 0.42);

  if (shape === 'circle') {
    const pts: Array<[number, number]> = [];
    for (let a = 0; a <= 28; a++) {
      const theta = (a / 28) * Math.PI * 2;
      pts.push([Math.round(cx + Math.cos(theta) * r), Math.round(cy + Math.sin(theta) * r)]);
    }
    return [pts];
  }
  if (shape === 'check') {
    return [[
      [Math.round(cx - r * 0.6), Math.round(cy + r * 0.05)],
      [Math.round(cx - r * 0.15), Math.round(cy + r * 0.5)],
      [Math.round(cx + r * 0.65), Math.round(cy - r * 0.45)],
    ]];
  }
  if (shape === 'cross') {
    return [
      [[Math.round(cx - r * 0.55), Math.round(cy - r * 0.55)], [Math.round(cx + r * 0.55), Math.round(cy + r * 0.55)]],
      [[Math.round(cx + r * 0.55), Math.round(cy - r * 0.55)], [Math.round(cx - r * 0.55), Math.round(cy + r * 0.55)]],
    ];
  }
  if (shape === 'arrow_straight' || shape === 'arrow_curved') {
    const startX = Math.round(rect.x + rect.w - pad);
    const endX = Math.round(rect.x + pad);
    const midY = Math.round(cy);
    const head = Math.round(Math.min(24, rect.h * 0.25));
    const line: Array<[number, number]> =
      shape === 'arrow_curved'
        ? [[startX, midY], [Math.round(cx), Math.round(midY - r * 0.45)], [endX, midY]]
        : [[startX, midY], [endX, midY]];
    return [line, [[endX + head, midY - head], [endX, midY], [endX + head, midY + head]]];
  }
  // rect
  const x0 = Math.round(cx - r * 1.15);
  const y0 = Math.round(cy - r * 0.75);
  const x1 = Math.round(cx + r * 1.15);
  const y1 = Math.round(cy + r * 0.75);
  return [[[x1, y0], [x0, y0], [x0, y1], [x1, y1], [x1, y0]]];
}

function scaleNormalizedPolylines(paths: Array<Array<[number, number]>>, rect: Rect): Array<Array<[number, number]>> {
  const size = Math.min(rect.w, rect.h) * 0.56;
  const ox = rect.x + (rect.w - size) / 2;
  const oy = rect.y + (rect.h - size) / 2;
  return paths.map((line) => line.map(([px, py]) => [Math.round(ox + (px / 100) * size), Math.round(oy + (py / 100) * size)]));
}

function wrapArabicTwoLines(text: string, maxCharsPerLine: number): string {
  const clean = text.trim();
  if (clean.length <= maxCharsPerLine) return clean;
  const words = clean.split(/\s+/);
  let line1 = '';
  let idx = 0;
  while (idx < words.length && (line1 + ' ' + words[idx]).trim().length <= maxCharsPerLine) {
    line1 = (line1 + ' ' + words[idx]).trim();
    idx++;
  }
  const line2 = words.slice(idx).join(' ').trim();
  return line2 ? `${line1}\n${line2}` : clean;
}

// Compile a single scene into a real render.py board.json + run code-based review checks!
export function compileSceneToBoard(
  scene: GeneratedScene,
  aspect: AspectRatio,
  resolution: ResolutionPreset,
  fps: FpsPreset
): { board: BoardSpec; issues: string[] } {
  const { width, height } = getOutputDimensions(aspect, resolution);
  const unit = Math.min(width, height) / 1080;
  const events: BoardEvent[] = [];
  const issues: string[] = [];
  const slotTextStack = new Map<string, number>();

  const fills: BoardEvent[] = [];
  const others: BoardEvent[] = [];

  for (const el of scene.elements) {
    const start = Math.max(0.05, el.overrideStartSec ?? el.startSec);
    const end = Math.max(start + 0.35, el.endSec);
    const rect = getSlotRect(scene.template, el.slot, aspect, width, height);
    const pad = Math.min(rect.w, rect.h) * 0.08;

    if (end - start < 0.28) {
      issues.push(`العنصر (${el.text || el.kind}) في خانة ${el.slot} مدة رسمه أسرع من اللازم.`);
    }

    if (el.kind === 'fill') {
      fills.push({
        type: 'fill',
        from: start,
        to: end,
        color: el.colorRole,
        points: [
          [Math.round(rect.x + pad * 0.5), Math.round(rect.y + pad * 0.5)],
          [Math.round(rect.x + rect.w - pad * 0.5), Math.round(rect.y + pad * 0.5)],
          [Math.round(rect.x + rect.w - pad * 0.5), Math.round(rect.y + rect.h - pad * 0.5)],
          [Math.round(rect.x + pad * 0.5), Math.round(rect.y + rect.h - pad * 0.5)],
        ],
      });
    } else if (el.kind === 'text' && el.text) {
      const stackIdx = slotTextStack.get(el.slot) || 0;
      slotTextStack.set(el.slot, stackIdx + 1);
      const isTitle = el.slot === 'title';
      let fontH = Math.round(Math.min(isTitle ? 72 * unit : 46 * unit, rect.h * (isTitle ? 0.58 : 0.32)));
      const maxChars = Math.max(12, Math.floor(rect.w / (fontH * 0.56)));
      let text = el.text;
      if (text.length > maxChars) {
        text = wrapArabicTwoLines(text, maxChars);
        fontH = Math.max(Math.round(24 * unit), Math.round(fontH * 0.82));
      }
      const yOffset = stackIdx * (fontH * 1.45);
      const align = el.slot === 'title' ? 'right' : 'center';
      const at: [number, number] = [
        align === 'right' ? Math.round(rect.x + rect.w - pad) : Math.round(rect.x + rect.w / 2),
        Math.round(Math.min(rect.y + rect.h - fontH * 1.2, rect.y + pad + yOffset)),
      ];
      others.push({
        type: 'label',
        from: start,
        to: end,
        color: el.colorRole,
        at,
        height: fontH,
        align,
        direction: 'rtl',
        text,
      });
    } else if (el.kind === 'shape' || el.kind === 'arrow' || el.kind === 'line') {
      const shape = el.kind === 'arrow' ? el.shape || 'arrow_straight' : el.kind === 'line' ? 'arrow_straight' : el.shape || 'rect';
      const paths: Array<Array<[number, number]>> = el.kind === 'line'
        ? [[[Math.round(rect.x + rect.w - pad), Math.round(rect.y + rect.h * 0.82)], [Math.round(rect.x + pad), Math.round(rect.y + rect.h * 0.82)]]]
        : buildShapePaths(shape, rect, pad);
      others.push({
        type: 'stroke',
        from: start,
        to: end,
        color: el.colorRole,
        width: Math.max(3, Math.round(7 * unit)),
        paths,
      });
    } else if (el.kind === 'icon') {
      const iconKey = (el.iconName || 'lightbulb').toLowerCase();
      const iconPaths = ICON_POLYLINES[iconKey];
      if (!iconPaths) {
        issues.push(`الأيقونة «${iconKey}» غير موجودة في المكتبة المحلية — استُبدلت بدائرة بسيطة.`);
        others.push({
          type: 'stroke',
          from: start,
          to: end,
          color: el.colorRole,
          width: Math.max(3, Math.round(6 * unit)),
          paths: buildShapePaths('circle', rect, pad),
        });
      } else {
        others.push({
          type: 'stroke',
          from: start,
          to: end,
          color: el.colorRole,
          width: Math.max(3, Math.round(6 * unit)),
          paths: scaleNormalizedPolylines(iconPaths, rect),
        });
      }
    } else if (el.kind === 'image' && el.assetId) {
      const asset = getLibraryAssetFile(el.assetId);
      if (!asset) {
        issues.push(`الصورة المرجعية غير موجودة في المكتبة (${el.assetId}).`);
      } else if (asset.asset.ext !== 'svg') {
        others.push({
          type: 'image',
          from: start,
          to: end,
          src: asset.filePath,
          at: [Math.round(rect.x + pad), Math.round(rect.y + pad)],
          width: Math.round(rect.w - pad * 2),
          height: Math.round(rect.h - pad * 2),
          direction: 'rtl',
        });
      }
    }
  }

  events.push(...fills, ...others);
  if (events.length === 0) {
    events.push({
      type: 'label',
      from: 0.1,
      to: 0.9,
      color: 'ink',
      at: [Math.round(width / 2), Math.round(height / 2 - 30 * unit)],
      height: Math.round(54 * unit),
      align: 'center',
      direction: 'rtl',
      text: scene.title,
    });
  }

  const board: BoardSpec = {
    width,
    height,
    fps,
    endHold: 0.4,
    marker: true,
    camera: [[0, width / 2, height / 2, 1]],
    events,
  };

  const safety = checkBoardSafety(board, 0.05);
  for (const s of safety.issues) {
    issues.push(s.message);
  }

  return { board, issues };
}

function buildScenePrompt(sceneIndex: number, sceneSegments: SrtSegment[], refineRequest?: string, previousScene?: GeneratedScene, previousIssues?: string[]): string {
  const segLines = sceneSegments.map((s) => {
    const words = s.words.map((w) => `[${w.index}:${w.text}]`).join(' ');
    return `- المقطع ${s.index}: "${s.text}" | الكلمات: ${words}`;
  });

  const base = [
    'أنت مخرج سبورة بيضاء عربية محترف. أعد كائن JSON فقط بدون أي شرح خارج JSON.',
    'ممنوع كتابة أي ثوانٍ. استخدم فقط رقم المقطع (startSegment) ورقم الكلمة (startWord).',
    'القوالب المسموحة:',
    '- "title_diagram_result": خاناتها ["title", "diagram", "result", "caption"]',
    '- "steps_rtl": خاناتها ["title", "step1", "step2", "step3"]',
    '- "comparison": خاناتها ["title", "compareRight", "compareLeft"]',
    '- "center_idea": خاناتها ["center"]',
    'الأنواع المسموحة (kind): "text", "line", "arrow", "shape", "icon", "fill".',
    'الأشكال (shape): "circle", "rect", "check", "cross", "arrow_straight", "arrow_curved".',
    `الأيقونات المتاحة (iconName): ${Object.keys(ICON_POLYLINES).join(', ')}.`,
    'الوظائف اللونية فقط (colorRole): "ink", "blue", "accent", "wash", "warm".',
    'اجعل عدد العناصر بين 3 و6 عناصر فقط لتجنب الزحمة، واختر نصوصاً عربية قصيرة جداً.',
    'الشكل المطلوب:',
    '{"template":"title_diagram_result","title":"عنوان قصير","elements":[{"kind":"text","slot":"title","colorRole":"ink","startSegment":1,"startWord":0,"text":"..."}]}',
    '',
    `بيانات المشهد رقم ${sceneIndex}:`,
    ...segLines,
  ];

  if (refineRequest && previousScene) {
    base.push('', `المشهد الحالي: ${JSON.stringify({ template: previousScene.template, title: previousScene.title, elements: previousScene.elements.map(({ kind, slot, colorRole, startSegment, startWord, text, shape, iconName }) => ({ kind, slot, colorRole, startSegment, startWord, text, shape, iconName })) })}`);
    base.push(`طلب التعديل من المستخدم: ${refineRequest}`);
  }
  if (previousIssues && previousIssues.length > 0) {
    base.push('', `أصلح المشاكل التالية في هذه المحاولة: ${previousIssues.join(' | ')}`);
  }

  return base.join('\n');
}

export async function generateSingleScene(options: {
  sceneIndex: number;
  sceneSegments: SrtSegment[];
  allSegments: SrtSegment[];
  aspect: AspectRatio;
  resolution: ResolutionPreset;
  fps: FpsPreset;
  refineRequest?: string;
  previousScene?: GeneratedScene;
  signal?: AbortSignal;
}): Promise<GeneratedScene> {
  const activeProvider = getActiveProviderOrThrow();
  const vault = getVaultPublicState();
  const supportsVision = Boolean(vault.providers[activeProvider].supportsVision);

  let lastIssues: string[] = [];
  let bestScene: GeneratedScene | null = null;
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const prompt = buildScenePrompt(
      options.sceneIndex,
      options.sceneSegments,
      options.refineRequest,
      options.previousScene,
      lastIssues
    );

    const rawText = await generateWithProvider({
      provider: activeProvider,
      prompt,
      systemPrompt: 'أرجع JSON صالح فقط يطابق المخطط المطلوب بدون أي نص إضافي.',
      jsonMode: activeProvider === 'google',
      maxTokens: 1600,
      signal: options.signal,
    });

    try {
      const parsed = extractJsonObject(rawText);
      const scene = validateAndNormalizeScene(
        parsed,
        options.sceneIndex,
        options.sceneSegments,
        options.allSegments,
        attempt
      );
      const compiled = compileSceneToBoard(scene, options.aspect, options.resolution, options.fps);
      scene.reviewIssues = [...compiled.issues];

      // Optional AI visual review when provider supports vision AND render.py is ready locally!
      if (supportsVision && attempt === 1) {
        try {
          const env = await inspectEnvironment();
          if (env.allReadyForRender) {
            const midTime = Math.max(0.5, (scene.endSec - scene.startSec) * 0.72);
            const png = await renderCompiledSceneFrame(compiled.board, midTime, false);
            const reviewText = await generateWithProvider({
              provider: activeProvider,
              prompt: 'راجع وضوح وزحمة مشهد السبورة البيضاء هذا. أعد جملة عربية واحدة تبدأ بـ «سليم:» أو «ملاحظة:».',
              imageBase64Png: png.toString('base64'),
              maxTokens: 120,
              signal: options.signal,
            });
            scene.aiReviewNote = reviewText.trim().slice(0, 200);
            if (scene.aiReviewNote.startsWith('ملاحظة')) {
              scene.reviewIssues.push(scene.aiReviewNote);
            }
          }
        } catch {
          // vision review is best-effort only, never blocks generation
        }
      }

      bestScene = scene;
      if (scene.reviewIssues.length === 0) {
        return scene;
      }
      lastIssues = scene.reviewIssues;
    } catch (err) {
      lastIssues = [err instanceof Error ? err.message : 'رد غير مطابق للمخطط المطلوب.'];
      if (attempt === maxAttempts && !bestScene) {
        throw new Error(`فشل توليد المشهد ${options.sceneIndex} بعد محاولتين: ${lastIssues.join(' — ')}`);
      }
    }
  }

  return bestScene!;
}

export async function renderCompiledSceneFrame(
  board: BoardSpec,
  timeSec: number,
  fullRes: boolean
): Promise<Buffer> {
  ensureAppDirs();
  const env = await inspectEnvironment();
  if (!env.tools.python.ok || !env.tools.python.path) {
    throw new Error('لم يتم العثور على Python. افحص الأدوات من الإعدادات.');
  }
  if (!env.pythonCaps.ok) {
    throw new Error(env.pythonCaps.error || 'مكتبات Python المطلوبة غير جاهزة.');
  }
  if (!env.tajawalFont.ok) {
    throw new Error('ملف الخط Tajawal-Bold.ttf غير موجود في whiteboard-animation/scripts/fonts/.');
  }

  const maxDim = Math.max(board.width, board.height);
  const scale = fullRes ? 1.0 : Math.min(1.0, Math.max(0.25, 640 / maxDim));
  const id = crypto.randomBytes(4).toString('hex');
  const tmpBoard = path.join(DEMO_PREVIEW_DIR, `scene-board-${id}.json`);
  const tmpPng = path.join(DEMO_PREVIEW_DIR, `scene-frame-${id}.png`);
  fs.writeFileSync(tmpBoard, JSON.stringify(board), 'utf8');

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        env.tools.python.path!,
        [
          RENDER_SCRIPT,
          'frame',
          tmpBoard,
          '--time',
          Math.max(0, timeSec).toFixed(3),
          '--scale',
          scale.toFixed(4),
          '--overwrite',
          '--font',
          TAJAWAL_FONT_PATH,
          '--output',
          tmpPng,
        ],
        {
          shell: false,
          windowsHide: true,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
        }
      );
      let stderr = '';
      child.stderr?.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
      child.on('error', (err) => reject(new Error(`تعذّر تشغيل render.py: ${err.message}`)));
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `فشل render.py برمز ${code}`));
      });
    });
    return fs.readFileSync(tmpPng);
  } finally {
    try {
      if (fs.existsSync(tmpBoard)) fs.unlinkSync(tmpBoard);
      if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng);
    } catch {
      // ignore temp cleanup
    }
  }
}

export async function generateAllScenesStream(options: {
  segments: SrtSegment[];
  existingScenes: GeneratedScene[];
  aspect: AspectRatio;
  resolution: ResolutionPreset;
  fps: FpsPreset;
  signal: AbortSignal;
  onScene: (scene: GeneratedScene, index: number, total: number) => void;
}): Promise<GeneratedScene[]> {
  const groups = groupSegmentsIntoScenes(options.segments);
  const results: GeneratedScene[] = [];
  for (let i = 0; i < groups.length; i++) {
    if (options.signal.aborted) break;
    const sceneIdx = i + 1;
    // Resume support: reuse already completed scene for the same segment range if present!
    const segIds = groups[i].map((s) => s.index).join(',');
    const existing = options.existingScenes.find((sc) => sc.segmentIndices.join(',') === segIds);
    if (existing) {
      const normalizedExisting = { ...existing, index: sceneIdx };
      results.push(normalizedExisting);
      options.onScene(normalizedExisting, sceneIdx, groups.length);
      continue;
    }

    const generated = await generateSingleScene({
      sceneIndex: sceneIdx,
      sceneSegments: groups[i],
      allSegments: options.segments,
      aspect: options.aspect,
      resolution: options.resolution,
      fps: options.fps,
      signal: options.signal,
    });
    results.push(generated);
    options.onScene(generated, sceneIdx, groups.length);
    appendLog('info', 'التوليد', `تم توليد المشهد ${sceneIdx} من ${groups.length} (${generated.template}).`);
  }
  return results;
}
