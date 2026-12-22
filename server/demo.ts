import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { appendLog } from './logger.ts';
import {
  DEMO_AUDIO_PATH,
  DEMO_DIR,
  DEMO_OUTPUT_DIR,
  DEMO_PREVIEW_DIR,
  RENDER_SCRIPT,
  TAJAWAL_FONT_PATH,
  ensureAppDirs,
} from './paths.ts';
import {
  extractThumbnailFromMp4,
  markDemoProjectRendered,
  saveProjectThumbnail,
} from './projects.ts';
import {
  buildDemoBoard,
  type AspectRatio,
  type FpsPreset,
  type ResolutionPreset,
  type SafetyReport,
  type SceneMeta,
} from './templates.ts';
import { inspectEnvironment } from './tools.ts';

// Generate a real, clean, offline 9.8s mono 16-bit PCM WAV file with gentle speech-cadence cues
// aligned to the 3 Arabic narration beats and quiet pauses between them.
export function ensureDemoAudio(): string {
  ensureAppDirs();
  if (fs.existsSync(DEMO_AUDIO_PATH) && fs.statSync(DEMO_AUDIO_PATH).size > 44) {
    return DEMO_AUDIO_PATH;
  }

  const sampleRate = 24000;
  const durationSec = 9.8;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  // WAV header
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  // Gentle warm harmonic pulses matching the 3 beats:
  const cues: Array<{ start: number; end: number; baseFreq: number }> = [
    { start: 0.15, end: 0.85, baseFreq: 220 },
    { start: 1.20, end: 2.35, baseFreq: 247 },
    { start: 2.95, end: 3.80, baseFreq: 262 },
    { start: 4.20, end: 5.95, baseFreq: 294 },
    { start: 6.60, end: 7.20, baseFreq: 330 },
    { start: 7.45, end: 9.45, baseFreq: 262 },
  ];

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;
    for (const cue of cues) {
      if (t >= cue.start && t <= cue.end) {
        const local = t - cue.start;
        const len = cue.end - cue.start;
        const env = Math.min(1, local / 0.08) * Math.min(1, (len - local) / 0.12);
        // Subtle syllable-like modulation so it sounds calm and rhythmic, never harsh.
        const mod = 0.65 + 0.35 * Math.sin(2 * Math.PI * 3.4 * local);
        const tone =
          0.65 * Math.sin(2 * Math.PI * cue.baseFreq * t) +
          0.25 * Math.sin(2 * Math.PI * (cue.baseFreq * 1.5) * t) +
          0.1 * Math.sin(2 * Math.PI * (cue.baseFreq * 2) * t);
        sample += tone * env * mod * 0.18;
      }
    }
    const clamped = Math.max(-1, Math.min(1, sample));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  fs.writeFileSync(DEMO_AUDIO_PATH, buffer);
  return DEMO_AUDIO_PATH;
}

export interface DemoBoardPayload {
  boardPath: string;
  scene: SceneMeta;
  safety: SafetyReport;
  width: number;
  height: number;
  fps: FpsPreset;
}

export function writeDemoBoard(aspect: AspectRatio, resolution: ResolutionPreset, fps: FpsPreset): DemoBoardPayload {
  ensureAppDirs();
  ensureDemoAudio();
  const { board, scene, safety } = buildDemoBoard(aspect, resolution, fps);
  const boardPath = path.join(DEMO_DIR, `demo-board-${aspect.replace(':', 'x')}-${resolution}-${fps}.json`);
  fs.writeFileSync(boardPath, JSON.stringify(board, null, 2), 'utf8');
  return {
    boardPath,
    scene,
    safety,
    width: board.width,
    height: board.height,
    fps,
  };
}

export async function renderFrameFromEngine(options: {
  aspect: AspectRatio;
  resolution: ResolutionPreset;
  fps: FpsPreset;
  time: number;
  fullRes: boolean;
}): Promise<{ pngBuffer: Buffer; width: number; height: number; fullRes: boolean; scale: number; renderMs: number }> {
  const env = await inspectEnvironment();
  if (!env.tools.python.ok || !env.tools.python.path) {
    throw new Error('لم يتم العثور على Python. افحص الأدوات أو حدد مساره يدوياً.');
  }
  if (!env.pythonCaps.ok) {
    throw new Error(env.pythonCaps.error || 'مكتبات Python المطلوبة غير جاهزة.');
  }
  if (!env.tajawalFont.ok) {
    throw new Error('ملف الخط Tajawal-Bold.ttf غير موجود في whiteboard-animation/scripts/fonts/. ضعه ثم أعد المحاولة.');
  }

  const { boardPath, width, height } = writeDemoBoard(options.aspect, options.resolution, options.fps);
  // Fast low-res preview directly from render.py (~640px max side), or full resolution on demand.
  const maxDim = Math.max(width, height);
  const scale = options.fullRes ? 1.0 : Math.min(1.0, Math.max(0.25, 640 / maxDim));
  const clampedTime = Math.max(0, Math.min(9.8, Number.isFinite(options.time) ? options.time : 0));
  const outPng = path.join(
    DEMO_PREVIEW_DIR,
    `preview-${options.aspect.replace(':', 'x')}-${options.resolution}-${options.fullRes ? 'full' : 'low'}-${clampedTime.toFixed(2)}.png`
  );

  const args = [
    RENDER_SCRIPT,
    'frame',
    boardPath,
    '--time',
    clampedTime.toFixed(3),
    '--scale',
    scale.toFixed(4),
    '--overwrite',
    '--font',
    TAJAWAL_FONT_PATH,
    '--output',
    outPng,
  ];

  const started = Date.now();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(env.tools.python.path!, args, {
      shell: false,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => reject(new Error(`تعذّر تشغيل render.py: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `توقف render.py برمز خطأ ${code}`));
    });
  });

  const pngBuffer = fs.readFileSync(outPng);
  // Save real rendered frame as demo project thumbnail when previewing near mid-scene or if missing.
  if (clampedTime >= 4.0) {
    saveProjectThumbnail('demo-project', pngBuffer);
  }
  return {
    pngBuffer,
    width: Math.max(2, Math.round(width * scale) & ~1),
    height: Math.max(2, Math.round(height * scale) & ~1),
    fullRes: options.fullRes,
    scale,
    renderMs: Date.now() - started,
  };
}

export interface FfprobeVerification {
  ok: boolean;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
  videoDuration: number;
  audioDuration: number;
  expectedDuration: number;
  durationDiffSec: number;
  error?: string;
}

export async function verifyMp4WithFfprobe(
  ffprobePath: string,
  mp4Path: string,
  expectedWidth: number,
  expectedHeight: number,
  expectedDuration: number
): Promise<FfprobeVerification> {
  const args = [
    '-v', 'error',
    '-show_entries', 'stream=codec_type,width,height,duration:format=duration',
    '-of', 'json',
    mp4Path,
  ];
  const output = await new Promise<string>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(ffprobePath, args, { shell: false, windowsHide: true });
    child.stdout?.on('data', (c: Buffer) => (stdout += c.toString('utf8')));
    child.stderr?.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
    child.on('error', (err) => reject(new Error(`تعذّر تشغيل FFprobe: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.trim() || `فشل فحص FFprobe برمز ${code}`));
    });
  });

  const parsed = JSON.parse(output) as {
    streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string }>;
    format?: { duration?: string };
  };
  const streams = parsed.streams || [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const aStream = streams.find((s) => s.codec_type === 'audio');
  const formatDur = Number(parsed.format?.duration || 0);
  const videoDuration = Number(vStream?.duration || formatDur || 0);
  const audioDuration = Number(aStream?.duration || formatDur || 0);
  const durationDiffSec = Math.abs(videoDuration - expectedDuration);

  const hasVideo = Boolean(vStream);
  const hasAudio = Boolean(aStream);
  const dimsMatch = vStream?.width === expectedWidth && vStream?.height === expectedHeight;
  const durOk = durationDiffSec <= 0.6;

  let error: string | undefined;
  if (!hasVideo) error = 'الفيديو الناتج لا يحتوي على مسار صورة.';
  else if (!hasAudio) error = 'الفيديو الناتج لا يحتوي على مسار صوت.';
  else if (!dimsMatch) error = `أبعاد الفيديو (${vStream?.width}×${vStream?.height}) لا تطابق المطلوب (${expectedWidth}×${expectedHeight}).`;
  else if (!durOk) error = `مدة الفيديو (${videoDuration.toFixed(2)}ث) لا تطابق المدة المتوقعة (${expectedDuration.toFixed(2)}ث).`;

  return {
    ok: !error,
    hasVideo,
    hasAudio,
    width: vStream?.width || 0,
    height: vStream?.height || 0,
    videoDuration,
    audioDuration,
    expectedDuration,
    durationDiffSec,
    error,
  };
}

let activeRenderProcess: ChildProcess | null = null;
let activeRenderCancelled = false;

export function cancelActiveDemoRender(): boolean {
  if (!activeRenderProcess) return false;
  activeRenderCancelled = true;
  try {
    activeRenderProcess.kill('SIGTERM');
  } catch {
    try {
      activeRenderProcess.kill();
    } catch {
      // ignore
    }
  }
  return true;
}

export interface RenderProgressEvent {
  type: 'start' | 'progress' | 'verifying' | 'done' | 'cancelled' | 'error';
  frame?: number;
  total?: number;
  etaSec?: number | null;
  outputPath?: string;
  fileName?: string;
  fileSizeBytes?: number;
  verification?: FfprobeVerification;
  message?: string;
}

export async function runDemoRender(
  options: { aspect: AspectRatio; resolution: ResolutionPreset; fps: FpsPreset },
  onEvent: (ev: RenderProgressEvent) => void
): Promise<void> {
  if (activeRenderProcess) {
    onEvent({ type: 'error', message: 'يوجد تصدير جارٍ بالفعل. ألغِه أولاً أو انتظر انتهاءه.' });
    return;
  }

  const env = await inspectEnvironment();
  if (!env.allReadyForRender) {
    onEvent({
      type: 'error',
      message: env.summaryIssues[0] || 'الأدوات المطلوبة غير جاهزة بعد. راجع تبويب فحص الأدوات.',
    });
    return;
  }

  const { boardPath, width, height, fps } = writeDemoBoard(options.aspect, options.resolution, options.fps);
  const audioPath = ensureDemoAudio();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `sabboura-demo-${options.aspect.replace(':', 'x')}-${options.resolution}-${fps}fps-${stamp}.mp4`;
  const outputPath = path.join(DEMO_OUTPUT_DIR, fileName);

  const args = [
    RENDER_SCRIPT,
    'render',
    boardPath,
    '--voiceover',
    audioPath,
    '--ffmpeg',
    env.tools.ffmpeg.path!,
    '--ffprobe',
    env.tools.ffprobe.path!,
    '--font',
    TAJAWAL_FONT_PATH,
    '--progress-json',
    '--output',
    outputPath,
  ];

  activeRenderCancelled = false;
  const startedAt = Date.now();
  appendLog('info', 'التصدير', `بدء تصدير المشروع التجريبي (${options.aspect} · ${options.resolution} · ${options.fps}fps).`);
  onEvent({ type: 'start', message: 'بدأ التصدير الفعلي باستخدام render.py وFFmpeg.' });

  await new Promise<void>((resolve) => {
    const child = spawn(env.tools.python.path!, args, {
      shell: false,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    activeRenderProcess = child;

    let stdoutBuf = '';
    let stderrBuf = '';

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as { event: string; frame?: number; total?: number; message?: string };
          if (msg.event === 'progress' && msg.frame && msg.total) {
            const elapsedSec = (Date.now() - startedAt) / 1000;
            const rate = msg.frame / Math.max(elapsedSec, 0.01);
            const remaining = Math.max(0, msg.total - msg.frame);
            const etaSec = rate > 0 ? Math.round(remaining / rate) : null;
            onEvent({ type: 'progress', frame: msg.frame, total: msg.total, etaSec });
          } else if (msg.event === 'cancelled') {
            onEvent({ type: 'cancelled', message: msg.message || 'تم إلغاء التصدير.' });
          }
        } catch {
          // ignore non-JSON diagnostic lines
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      activeRenderProcess = null;
      const msg = `تعذّر تشغيل render.py: ${err.message}`;
      appendLog('error', 'التصدير', msg);
      onEvent({ type: 'error', message: msg });
      resolve();
    });

    child.on('close', async (code) => {
      activeRenderProcess = null;
      if (activeRenderCancelled || code === 130) {
        try {
          if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
        } catch {
          // ignore
        }
        appendLog('warn', 'التصدير', 'تم إلغاء تصدير الفيديو التجريبي وتنظيف الملفات المؤقتة.');
        onEvent({ type: 'cancelled', message: 'تم إلغاء التصدير وتنظيف الملفات المؤقتة.' });
        resolve();
        return;
      }
      if (code !== 0 || !fs.existsSync(outputPath)) {
        const msg = stderrBuf.trim() || `فشل التصدير (رمز الخروج ${code}).`;
        appendLog('error', 'التصدير', msg);
        onEvent({ type: 'error', message: msg });
        resolve();
        return;
      }

      onEvent({ type: 'verifying', message: 'جارٍ فحص الفيديو الناتج عبر FFprobe...' });
      try {
        const verification = await verifyMp4WithFfprobe(env.tools.ffprobe.path!, outputPath, width, height, 10.2);
        if (!verification.ok) {
          const msg = verification.error || 'فشل فحص FFprobe للفيديو الناتج.';
          appendLog('error', 'FFprobe', msg);
          onEvent({ type: 'error', message: msg, verification });
          resolve();
          return;
        }
        // Extract real thumbnail from the verified MP4 and mark demo project video as ready.
        await extractThumbnailFromMp4(env.tools.ffmpeg.path!, outputPath, 'demo-project');
        markDemoProjectRendered(fileName, verification.videoDuration);
        const stat = fs.statSync(outputPath);
        appendLog(
          'info',
          'التصدير',
          `اكتمل تصدير الفيديو التجريبي بنجاح (${verification.width}×${verification.height}، ${verification.videoDuration.toFixed(2)}ث).`
        );
        onEvent({
          type: 'done',
          outputPath,
          fileName,
          fileSizeBytes: stat.size,
          verification,
          message: 'تم الانتهاء والتحقق من الفيديو والصوت عبر FFprobe.',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'فشل التحقق عبر FFprobe.';
        appendLog('error', 'FFprobe', msg);
        onEvent({ type: 'error', message: msg });
      }
      resolve();
    });
  });
}

export function openDemoOutputFolder(fileName?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('فتح المجلد تلقائياً متاح على نظام Windows عند التشغيل عبر run.bat.'));
      return;
    }
    const target = fileName ? path.join(DEMO_OUTPUT_DIR, path.basename(fileName)) : DEMO_OUTPUT_DIR;
    const args = fileName && fs.existsSync(target) ? ['/select,', target] : [DEMO_OUTPUT_DIR];
    const child = spawn('explorer.exe', args, { shell: false, detached: true, stdio: 'ignore' });
    child.unref();
    resolve();
  });
}
