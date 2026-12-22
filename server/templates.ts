// Template layout compiler & 5% safe-margin verifier for «سبورة».
// Uses the exact fixed palette from whiteboard-animation/scripts/render.py.
// Keeps `scene.type = "whiteboard"` ready for future 3D / HyperFrames / Remotion / SFX extensions.

export type AspectRatio = '16:9' | '9:16' | '1:1';
export type ResolutionPreset = '720p' | '1080p';
export type FpsPreset = 24 | 30;
export type ColorRole = 'ink' | 'blue' | 'accent' | 'wash' | 'warm';
export type TemplateKind = 'title_diagram_result' | 'steps_rtl' | 'comparison' | 'center_idea';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoardEvent {
  type: 'stroke' | 'fill' | 'label' | 'image';
  from: number;
  to: number;
  color?: ColorRole;
  eraseAt?: number;
  width?: number;
  paths?: Array<Array<[number, number]>>;
  points?: Array<[number, number]>;
  text?: string;
  at?: [number, number];
  height?: number;
  align?: 'right' | 'center' | 'left';
  direction?: 'rtl' | 'ltr';
  src?: string;
}

export interface BoardSpec {
  width: number;
  height: number;
  fps: FpsPreset;
  endHold: number;
  marker: boolean;
  camera: Array<[number, number, number, number]>;
  events: BoardEvent[];
}

export interface SceneMeta {
  id: string;
  type: 'whiteboard'; // Future-ready: '3d_remotion' | '3d_hyperframes'
  template: TemplateKind;
  title: string;
  aspect: AspectRatio;
  duration: number;
  beats: Array<{
    index: number;
    label: string;
    text: string;
    start: number;
    end: number;
  }>;
}

export interface SafetyIssue {
  eventIndex: number;
  eventType: string;
  kind: 'outside_safe_margin' | 'zoom_clip' | 'font_too_small' | 'draw_too_fast';
  message: string;
}

export interface SafetyReport {
  ok: boolean;
  safeMarginRatio: number;
  safeRect: Rect;
  issues: SafetyIssue[];
}

export function getOutputDimensions(aspect: AspectRatio, resolution: ResolutionPreset): { width: number; height: number } {
  const base = resolution === '1080p' ? 1080 : 720;
  if (aspect === '16:9') {
    const h = base;
    const w = Math.round((h * 16) / 9);
    return { width: w % 2 === 0 ? w : w + 1, height: h };
  }
  if (aspect === '9:16') {
    const w = base;
    const h = Math.round((w * 16) / 9);
    return { width: w, height: h % 2 === 0 ? h : h + 1 };
  }
  return { width: base, height: base };
}

export function getSafeRect(width: number, height: number, marginRatio = 0.05): Rect {
  const mx = width * marginRatio;
  const my = height * marginRatio;
  return {
    x: mx,
    y: my,
    w: width - mx * 2,
    h: height - my * 2,
  };
}

export interface TemplateSlots {
  safe: Rect;
  title?: Rect;
  diagram?: Rect;
  result?: Rect;
  caption?: Rect;
  steps?: Rect[];
  compareRight?: Rect;
  compareLeft?: Rect;
  center?: Rect;
}

// Compute responsive slot rectangles strictly inside the 5% safe area for every template & aspect ratio.
export function getTemplateSlots(template: TemplateKind, aspect: AspectRatio, width: number, height: number): TemplateSlots {
  const safe = getSafeRect(width, height, 0.05);
  const gap = Math.min(safe.w, safe.h) * 0.04;

  if (template === 'title_diagram_result') {
    if (aspect === '16:9') {
      const titleH = safe.h * 0.14;
      const captionH = safe.h * 0.13;
      const bodyY = safe.y + titleH + gap * 0.7;
      const bodyH = safe.h - titleH - captionH - gap * 1.4;
      const resultW = safe.w * 0.28;
      const diagramW = safe.w - resultW - gap * 1.2;
      return {
        safe,
        title: { x: safe.x, y: safe.y, w: safe.w, h: titleH },
        diagram: { x: safe.x + resultW + gap * 1.2, y: bodyY, w: diagramW, h: bodyH },
        result: { x: safe.x, y: bodyY, w: resultW, h: bodyH },
        caption: { x: safe.x, y: safe.y + safe.h - captionH, w: safe.w, h: captionH },
      };
    }
    if (aspect === '9:16') {
      const titleH = safe.h * 0.11;
      const diagramH = safe.h * 0.46;
      const resultH = safe.h * 0.21;
      const captionH = safe.h - titleH - diagramH - resultH - gap * 2.4;
      const y1 = safe.y + titleH + gap * 0.8;
      const y2 = y1 + diagramH + gap * 0.8;
      const y3 = y2 + resultH + gap * 0.8;
      return {
        safe,
        title: { x: safe.x, y: safe.y, w: safe.w, h: titleH },
        diagram: { x: safe.x, y: y1, w: safe.w, h: diagramH },
        result: { x: safe.x, y: y2, w: safe.w, h: resultH },
        caption: { x: safe.x, y: y3, w: safe.w, h: captionH },
      };
    }
    // 1:1
    const titleH = safe.h * 0.13;
    const diagramH = safe.h * 0.50;
    const resultH = safe.h * 0.18;
    const captionH = safe.h - titleH - diagramH - resultH - gap * 2.1;
    const y1 = safe.y + titleH + gap * 0.7;
    const y2 = y1 + diagramH + gap * 0.7;
    const y3 = y2 + resultH + gap * 0.7;
    return {
      safe,
      title: { x: safe.x, y: safe.y, w: safe.w, h: titleH },
      diagram: { x: safe.x, y: y1, w: safe.w, h: diagramH },
      result: { x: safe.x, y: y2, w: safe.w, h: resultH },
      caption: { x: safe.x, y: y3, w: safe.w, h: captionH },
    };
  }

  if (template === 'steps_rtl') {
    const titleH = safe.h * 0.14;
    const bodyY = safe.y + titleH + gap;
    const bodyH = safe.h - titleH - gap;
    if (aspect === '9:16') {
      const stepH = (bodyH - gap * 2) / 3;
      return {
        safe,
        title: { x: safe.x, y: safe.y, w: safe.w, h: titleH },
        steps: [0, 1, 2].map((i) => ({ x: safe.x, y: bodyY + i * (stepH + gap), w: safe.w, h: stepH })),
      };
    }
    const stepW = (safe.w - gap * 2) / 3;
    // RTL order: index 0 is rightmost, index 2 is leftmost
    return {
      safe,
      title: { x: safe.x, y: safe.y, w: safe.w, h: titleH },
      steps: [2, 1, 0].map((col) => ({ x: safe.x + col * (stepW + gap), y: bodyY, w: stepW, h: bodyH })),
    };
  }

  if (template === 'comparison') {
    const titleH = safe.h * 0.14;
    const bodyY = safe.y + titleH + gap;
    const bodyH = safe.h - titleH - gap;
    if (aspect === '9:16') {
      const halfH = (bodyH - gap) / 2;
      return {
        safe,
        title: { x: safe.x, y: safe.y, w: safe.w, h: titleH },
        compareRight: { x: safe.x, y: bodyY, w: safe.w, h: halfH },
        compareLeft: { x: safe.x, y: bodyY + halfH + gap, w: safe.w, h: halfH },
      };
    }
    const halfW = (safe.w - gap) / 2;
    return {
      safe,
      title: { x: safe.x, y: safe.y, w: safe.w, h: titleH },
      compareRight: { x: safe.x + halfW + gap, y: bodyY, w: halfW, h: bodyH },
      compareLeft: { x: safe.x, y: bodyY, w: halfW, h: bodyH },
    };
  }

  // center_idea
  return {
    safe,
    center: {
      x: safe.x + safe.w * 0.08,
      y: safe.y + safe.h * 0.14,
      w: safe.w * 0.84,
      h: safe.h * 0.72,
    },
  };
}

function estimateLabelWidth(text: string, height: number): number {
  const lines = text.split('\n');
  const maxChars = Math.max(...lines.map((l) => l.length), 1);
  // Conservative Arabic/Latin width multiplier for Tajawal-Bold so margin checks never under-estimate.
  return maxChars * height * 0.56;
}

export function checkBoardSafety(board: BoardSpec, marginRatio = 0.05): SafetyReport {
  const safeRect = getSafeRect(board.width, board.height, marginRatio);
  const issues: SafetyIssue[] = [];
  const minReadableFont = Math.max(18, Math.min(board.width, board.height) * 0.024);

  const projectPoint = (x: number, y: number, cx: number, cy: number, zoom: number) => ({
    px: board.width / 2 + (x - cx) * zoom,
    py: board.height / 2 + (y - cy) * zoom,
  });

  const isInside = (px: number, py: number, eps = 2) =>
    px >= safeRect.x - eps &&
    px <= safeRect.x + safeRect.w + eps &&
    py >= safeRect.y - eps &&
    py <= safeRect.y + safeRect.h + eps;

  // Always check base frame (zoom=1) AND every camera keyframe where event is visible.
  board.events.forEach((ev, idx) => {
    const dur = ev.to - ev.from;
    if (dur < 0.12) {
      issues.push({
        eventIndex: idx,
        eventType: ev.type,
        kind: 'draw_too_fast',
        message: `العنصر رقم ${idx + 1} مدة رسمه سريعة جداً (${dur.toFixed(2)}ث).`,
      });
    }

    const activeFrames = board.camera.filter(([t]) => t >= ev.from - 0.5 && t <= (ev.eraseAt ?? Number.POSITIVE_INFINITY));
    const checkViews = [
      [0, board.width / 2, board.height / 2, 1] as [number, number, number, number],
      ...activeFrames,
    ];

    if (ev.type === 'label' && ev.text && ev.at && ev.height) {
      if (ev.height < minReadableFont) {
        issues.push({
          eventIndex: idx,
          eventType: ev.type,
          kind: 'font_too_small',
          message: `حجم الخط للعنصر «${ev.text}» أصغر من الحد المقروء.`,
        });
      }
      const wEst = estimateLabelWidth(ev.text, ev.height);
      const lineCount = ev.text.split('\n').length;
      const hEst = ev.height * (lineCount * 1.25);
      const align = ev.align ?? (ev.direction === 'ltr' ? 'left' : 'right');
      const left = align === 'right' ? ev.at[0] - wEst : align === 'center' ? ev.at[0] - wEst / 2 : ev.at[0];
      const top = ev.at[1];
      const corners: Array<[number, number]> = [
        [left, top],
        [left + wEst, top],
        [left, top + hEst],
        [left + wEst, top + hEst],
      ];

      const outBase = corners.some(([x, y]) => !isInside(x, y, 4));
      if (outBase) {
        issues.push({
          eventIndex: idx,
          eventType: ev.type,
          kind: 'outside_safe_margin',
          message: `النص «${ev.text}» يتجاوز هامش الأمان 5%.`,
        });
      } else {
        const outZoom = checkViews.slice(1).some(([, cx, cy, z]) =>
          corners.some(([x, y]) => {
            const p = projectPoint(x, y, cx, cy, z);
            return !isInside(p.px, p.py, 4);
          })
        );
        if (outZoom) {
          issues.push({
            eventIndex: idx,
            eventType: ev.type,
            kind: 'zoom_clip',
            message: `النص «${ev.text}» يخرج عن هامش الأمان 5% أثناء حركة الكاميرا.`,
          });
        }
      }
    }

    const pts: Array<[number, number]> = [];
    if (ev.type === 'fill' && ev.points) pts.push(...ev.points);
    if (ev.type === 'stroke' && ev.paths) {
      for (const line of ev.paths) pts.push(...line);
    }
    if (pts.length > 0) {
      const outBase = pts.some(([x, y]) => !isInside(x, y, 2));
      if (outBase) {
        issues.push({
          eventIndex: idx,
          eventType: ev.type,
          kind: 'outside_safe_margin',
          message: `الشكل في العنصر رقم ${idx + 1} يتجاوز هامش الأمان 5%.`,
        });
      } else {
        const outZoom = checkViews.slice(1).some(([, cx, cy, z]) =>
          pts.some(([x, y]) => {
            const p = projectPoint(x, y, cx, cy, z);
            return !isInside(p.px, p.py, 2);
          })
        );
        if (outZoom) {
          issues.push({
            eventIndex: idx,
            eventType: ev.type,
            kind: 'zoom_clip',
            message: `الشكل في العنصر رقم ${idx + 1} يخرج عن هامش الأمان 5% أثناء حركة الكاميرا.`,
          });
        }
      }
    }
  });

  return {
    ok: issues.length === 0,
    safeMarginRatio: marginRatio,
    safeRect,
    issues,
  };
}

// Build the template-driven demo project (NOT hardcoded diagonal.json coordinates!)
// Adapts cleanly across 16:9, 9:16, and 1:1 with verified 5% safe margins and RTL reading order.
export function buildDemoBoard(
  aspect: AspectRatio,
  resolution: ResolutionPreset,
  fps: FpsPreset
): { board: BoardSpec; scene: SceneMeta; safety: SafetyReport } {
  const { width, height } = getOutputDimensions(aspect, resolution);
  const slots = getTemplateSlots('title_diagram_result', aspect, width, height);
  const titleSlot = slots.title!;
  const diagSlot = slots.diagram!;
  const resSlot = slots.result!;
  const capSlot = slots.caption!;

  // Stroke scale proportional to shorter dimension so marker weight matches across 720p/1080p & aspects.
  const unit = Math.min(width, height) / 1080;
  const thick = Math.max(4, Math.round(9 * unit));
  const medium = Math.max(3, Math.round(7 * unit));

  // Rectangle inside diagram slot with generous inner padding for labels below/beside it.
  const rectPadX = diagSlot.w * 0.08;
  const rectPadTop = diagSlot.h * 0.08;
  const rectPadBottom = diagSlot.h * 0.22;
  const rx = diagSlot.x + rectPadX;
  const ry = diagSlot.y + rectPadTop;
  const rw = diagSlot.w - rectPadX * 2;
  const rh = diagSlot.h - rectPadTop - rectPadBottom;

  // Keep rectangle nicely proportioned across tall/wide/square viewports.
  const maxRectW = rh * 1.85;
  const finalRW = Math.min(rw, maxRectW);
  const finalRX = rx + (rw - finalRW) / 2;
  const finalRY = ry;
  const finalRH = rh;

  const pTR: [number, number] = [Math.round(finalRX + finalRW), Math.round(finalRY)];
  const pTL: [number, number] = [Math.round(finalRX), Math.round(finalRY)];
  const pBL: [number, number] = [Math.round(finalRX), Math.round(finalRY + finalRH)];
  const pBR: [number, number] = [Math.round(finalRX + finalRW), Math.round(finalRY + finalRH)];

  const titleHeight = Math.round(Math.min(titleSlot.h * 0.62, width * 0.085));
  const titleText = 'إيجاد نصف المساحة';
  const titleEstW = Math.min(titleSlot.w * 0.94, estimateLabelWidth(titleText, titleHeight) * 1.02);
  const titleAnchorX = Math.round(titleSlot.x + titleSlot.w);
  const titleAnchorY = Math.round(titleSlot.y + titleSlot.h * 0.08);
  const underlineY = Math.round(titleAnchorY + titleHeight * 1.28);

  const labelTriH = Math.round(Math.min(finalRH * 0.24, 82 * unit));
  const triA: [number, number] = [Math.round(finalRX + finalRW * 0.71), Math.round(finalRY + finalRH * 0.27)];
  const triB: [number, number] = [Math.round(finalRX + finalRW * 0.29), Math.round(finalRY + finalRH * 0.56)];

  const diagCaptionH = Math.round(Math.min(rectPadBottom * 0.68, 54 * unit));
  const diagCaptionAt: [number, number] = [
    Math.round(finalRX + finalRW / 2),
    Math.round(finalRY + finalRH + rectPadBottom * 0.22),
  ];

  // Connector arrow between diagram slot and result slot adapted to orientation (RTL horizontal on 16:9, vertical downward on 9:16 & 1:1).
  let arrowPaths: Array<Array<[number, number]>>;
  if (aspect === '16:9') {
    const startX = Math.round(finalRX - 18 * unit);
    const endX = Math.round(resSlot.x + resSlot.w + 18 * unit);
    const midY = Math.round(resSlot.y + resSlot.h * 0.50);
    const head = Math.round(20 * unit);
    arrowPaths = [
      [[startX, midY], [endX, midY]],
      [[endX + head, midY - head], [endX, midY], [endX + head, midY + head]],
    ];
  } else {
    const midX = Math.round(width / 2);
    const startY = Math.round(diagSlot.y + diagSlot.h + 4 * unit);
    const endY = Math.round(resSlot.y - 6 * unit);
    const head = Math.round(18 * unit);
    arrowPaths = [
      [[midX, startY], [midX, endY]],
      [[midX - head, endY - head], [midX, endY], [midX + head, endY - head]],
    ];
  }

  // Result slot highlight + 1/2 + Arabic subtitle (vertically centered inside card!)
  const bigNumH = Math.round(Math.min(resSlot.h * 0.42, resSlot.w * 0.42, 140 * unit));
  const resSubH = Math.round(Math.min(resSlot.h * 0.22, 58 * unit));
  const resCenterX = Math.round(resSlot.x + resSlot.w / 2);
  const contentH = bigNumH * 1.12 + resSubH * 1.15;
  const resBoxTop = aspect === '16:9' ? Math.round(resSlot.y + resSlot.h * 0.22) : Math.round(resSlot.y + resSlot.h * 0.05);
  const resBoxBottom = aspect === '16:9' ? Math.round(resSlot.y + resSlot.h * 0.78) : Math.round(resSlot.y + resSlot.h * 0.95);
  const resNumY = Math.round(resBoxTop + (resBoxBottom - resBoxTop - contentH) / 2);
  const resSubY = Math.round(resNumY + bigNumH * 1.12);

  // Subtle wash box inside result slot
  const boxPadX = resSlot.w * 0.08;
  const rBox: Array<[number, number]> = [
    [Math.round(resSlot.x + boxPadX), resBoxTop],
    [Math.round(resSlot.x + resSlot.w - boxPadX), resBoxTop],
    [Math.round(resSlot.x + resSlot.w - boxPadX), resBoxBottom],
    [Math.round(resSlot.x + boxPadX), resBoxBottom],
  ];

  // Bottom caption summarizing the mathematical rule
  const captionH = Math.round(Math.min(capSlot.h * 0.56, width * 0.044, 50 * unit));
  const captionAt: [number, number] = [
    Math.round(capSlot.x + capSlot.w / 2),
    Math.round(capSlot.y + (capSlot.h - captionH * 1.2) / 2),
  ];

  const events: BoardEvent[] = [
    // Fills are placed BEFORE outlines so marker ink stays sharp on top.
    { type: 'fill', from: 3.85, to: 4.45, color: 'wash', points: [pTR, pTL, pBR] },
    { type: 'fill', from: 4.45, to: 5.05, color: 'warm', points: [pBR, pTL, pBL] },
    { type: 'fill', from: 7.20, to: 7.55, color: 'warm', points: rBox },

    // Beat 1 (0.0 – 2.6s): Title + underline + rectangle
    { type: 'label', from: 0.15, to: 0.85, at: [titleAnchorX, titleAnchorY], height: titleHeight, align: 'right', direction: 'rtl', color: 'ink', text: titleText },
    {
      type: 'stroke',
      from: 0.85,
      to: 1.15,
      color: 'blue',
      width: medium,
      paths: [[[titleAnchorX, underlineY], [Math.round(titleAnchorX - titleEstW * 0.6), underlineY + 3 * unit], [Math.round(titleAnchorX - titleEstW), underlineY - 2 * unit]]],
    },
    { type: 'stroke', from: 1.20, to: 2.35, color: 'ink', width: thick, paths: [[pTR, pTL, pBL, pBR, pTR]] },

    // Beat 2 (2.9 – 6.2s): Diagonal split + labeled equal triangles
    { type: 'stroke', from: 2.95, to: 3.80, color: 'accent', width: thick, paths: [[pBR, pTL]] },
    { type: 'label', from: 4.20, to: 4.55, at: triA, height: labelTriH, align: 'center', direction: 'rtl', color: 'blue', text: 'أ' },
    { type: 'label', from: 4.88, to: 5.20, at: triB, height: labelTriH, align: 'center', direction: 'rtl', color: 'accent', text: 'ب' },
    { type: 'label', from: 5.25, to: 5.95, at: diagCaptionAt, height: diagCaptionH, align: 'center', direction: 'rtl', color: 'ink', text: 'مثلثان متساويان' },

    // Beat 3 (6.6 – 9.4s): Arrow + result 1/2 + conclusion
    { type: 'stroke', from: 6.60, to: 7.15, color: 'blue', width: medium, paths: arrowPaths },
    { type: 'label', from: 7.45, to: 8.20, at: [resCenterX, resNumY], height: bigNumH, align: 'center', direction: 'ltr', color: 'accent', text: '1/2' },
    { type: 'label', from: 8.25, to: 8.80, at: [resCenterX, resSubY], height: resSubH, align: 'center', direction: 'rtl', color: 'ink', text: 'المساحة' },
    { type: 'label', from: 8.85, to: 9.45, at: captionAt, height: captionH, align: 'center', direction: 'rtl', color: 'blue', text: 'مساحة كل مثلث تساوي نصف المستطيل' },
  ];

  // Keep camera strictly inside safe bounds (zoom = 1 guarantees zero clipping across all 3 aspect ratios!).
  const camera: Array<[number, number, number, number]> = [[0, width / 2, height / 2, 1]];

  const board: BoardSpec = {
    width,
    height,
    fps,
    endHold: 0.4,
    marker: true,
    camera,
    events,
  };

  const scene: SceneMeta = {
    id: 'demo-diagonal-template',
    type: 'whiteboard',
    template: 'title_diagram_result',
    title: 'إيجاد نصف المساحة (مشروع تجريبي بالقالب)',
    aspect,
    duration: 9.8,
    beats: [
      { index: 1, label: 'الرسم', text: 'ارسم مستطيلاً.', start: 0.15, end: 2.35 },
      { index: 2, label: 'القطر', text: 'القطر يقسمه إلى مثلثين متساويين.', start: 2.95, end: 5.95 },
      { index: 3, label: 'النتيجة', text: 'إذن مساحة كل مثلث تساوي نصف مساحة المستطيل.', start: 6.60, end: 9.45 },
    ],
  };

  const safety = checkBoardSafety(board, 0.05);
  return { board, scene, safety };
}
