import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readConfig, type VideoDefaults } from './config.ts';
import type { GeneratedScene } from './generator.ts';
import { appendLog, readLogs, sanitizeSecrets } from './logger.ts';
import {
  APP_VERSION,
  DEMO_OUTPUT_DIR,
  PROJECTS_DIR,
  assertInsideDir,
  ensureAppDirs,
} from './paths.ts';
import {
  computeWordTimings,
  decodeSrtBuffer,
  parseSrtText,
  serializeSegmentsToSrt,
  validateSegments,
  type SrtIssue,
  type SrtSegment,
} from './srt.ts';
import type { EnvironmentReport } from './tools.ts';

export type ProjectStage = 'inputs' | 'animate' | 'export';

export interface ProjectAudioMeta {
  fileName: string;
  storedFile: string;
  mime: string;
  sizeBytes: number;
  durationSec: number | null;
}

export interface ProjectSrtMeta {
  fileName: string | null;
  rawText: string;
  encodingOk: boolean;
  detectedEncoding: 'utf-8' | 'windows-1256' | 'unknown';
  segments: SrtSegment[];
  issues: SrtIssue[];
}

export interface ProjectRecord {
  id: string;
  name: string;
  kind: 'standard' | 'demo';
  stage: ProjectStage;
  segmentCount: number;
  durationSec: number;
  videoReady: boolean;
  outputFileName: string | null;
  hasThumbnail: boolean;
  defaults: VideoDefaults;
  audio: ProjectAudioMeta | null;
  srt: ProjectSrtMeta;
  script: string;
  scenes: GeneratedScene[];
  undoStack: GeneratedScene[][];
  createdAt: string;
  updatedAt: string;
}

const DEMO_PROJECT_ID = 'demo-project';
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;
const EMPTY_SRT: ProjectSrtMeta = {
  fileName: null,
  rawText: '',
  encodingOk: true,
  detectedEncoding: 'utf-8',
  segments: [],
  issues: [],
};

export function getProjectDir(id: string): string {
  if (!SAFE_ID_RE.test(id)) throw new Error('معرّف المشروع غير صالح.');
  return assertInsideDir(path.join(PROJECTS_DIR, id), PROJECTS_DIR);
}

function projectFile(id: string): string {
  return path.join(getProjectDir(id), 'project.json');
}

function thumbnailFile(id: string): string {
  return path.join(getProjectDir(id), 'thumbnail.png');
}

function writeProjectAtomically(record: Omit<ProjectRecord, 'hasThumbnail'>): ProjectRecord {
  const dir = getProjectDir(record.id);
  fs.mkdirSync(dir, { recursive: true });
  const fp = projectFile(record.id);
  const tmp = `${fp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
  fs.renameSync(tmp, fp);
  return { ...record, hasThumbnail: fs.existsSync(thumbnailFile(record.id)) };
}

function readProjectRecord(id: string): ProjectRecord | null {
  try {
    const fp = projectFile(id);
    if (!fs.existsSync(fp)) return null;
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as Partial<ProjectRecord> & { id: string; name: string };
    if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;

    let videoReady = false;
    let outputFileName = raw.outputFileName || null;
    if (outputFileName) {
      const candidate =
        raw.kind === 'demo'
          ? path.join(DEMO_OUTPUT_DIR, path.basename(outputFileName))
          : path.join(getProjectDir(id), 'output', path.basename(outputFileName));
      if (fs.existsSync(candidate)) videoReady = true;
      else outputFileName = null;
    }

    const srt = raw.srt ? { ...EMPTY_SRT, ...raw.srt } : { ...EMPTY_SRT };
    const audio = raw.audio || null;
    const durationSec =
      audio?.durationSec ||
      (srt.segments.length > 0 ? srt.segments[srt.segments.length - 1].end : raw.durationSec || 0);

    return {
      id: raw.id,
      name: raw.name,
      kind: raw.kind === 'demo' ? 'demo' : 'standard',
      stage: raw.stage || 'inputs',
      segmentCount: srt.segments.length > 0 ? srt.segments.length : raw.segmentCount || 0,
      durationSec,
      videoReady,
      outputFileName,
      hasThumbnail: fs.existsSync(thumbnailFile(id)),
      defaults: raw.defaults || readConfig().defaults,
      audio,
      srt,
      script: typeof raw.script === 'string' ? raw.script : '',
      scenes: Array.isArray(raw.scenes) ? raw.scenes : [],
      undoStack: Array.isArray(raw.undoStack) ? raw.undoStack : [],
      createdAt: raw.createdAt || new Date().toISOString(),
      updatedAt: raw.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function getProject(id: string): ProjectRecord | null {
  ensureAppDirs();
  return readProjectRecord(id);
}

export function listProjects(): ProjectRecord[] {
  ensureAppDirs();
  syncDemoProjectOutputs();
  const entries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
  const list: ProjectRecord[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SAFE_ID_RE.test(entry.name)) continue;
    const rec = readProjectRecord(entry.name);
    if (rec) list.push(rec);
  }
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function createProject(rawName: string): ProjectRecord {
  const name = rawName.trim().slice(0, 80);
  if (!name) throw new Error('اكتب اسماً للمشروع.');
  const cfg = readConfig();
  const now = new Date().toISOString();
  const id = `proj-${crypto.randomBytes(5).toString('hex')}`;
  const dir = getProjectDir(id);
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'output'), { recursive: true });

  const record = writeProjectAtomically({
    id,
    name,
    kind: 'standard',
    stage: 'inputs',
    segmentCount: 0,
    durationSec: 0,
    videoReady: false,
    outputFileName: null,
    defaults: { ...cfg.defaults },
    audio: null,
    srt: { ...EMPTY_SRT },
    script: '',
    scenes: [],
    undoStack: [],
    createdAt: now,
    updatedAt: now,
  });
  appendLog('info', 'المشاريع', `تم إنشاء مشروع جديد: «${name}».`);
  return record;
}

export function ensureDemoProject(): ProjectRecord {
  ensureAppDirs();
  const existing = readProjectRecord(DEMO_PROJECT_ID);
  if (existing) {
    syncDemoProjectOutputs();
    return readProjectRecord(DEMO_PROJECT_ID) || existing;
  }
  const cfg = readConfig();
  const now = new Date().toISOString();
  writeProjectAtomically({
    id: DEMO_PROJECT_ID,
    name: 'مشروع تجريبي — إيجاد نصف المساحة',
    kind: 'demo',
    stage: 'export',
    segmentCount: 3,
    durationSec: 9.8,
    videoReady: false,
    outputFileName: null,
    defaults: { ...cfg.defaults },
    audio: null,
    srt: { ...EMPTY_SRT },
    script: 'ارسم مستطيلاً. القطر يقسمه إلى مثلثين متساويين. إذن مساحة كل مثلث تساوي نصف مساحة المستطيل.',
    scenes: [],
    undoStack: [],
    createdAt: now,
    updatedAt: now,
  });
  syncDemoProjectOutputs();
  appendLog('info', 'المشاريع', 'تم فتح/إنشاء المشروع التجريبي المبني بالقوالب.');
  return readProjectRecord(DEMO_PROJECT_ID)!;
}

function syncDemoProjectOutputs(): void {
  const fp = projectFile(DEMO_PROJECT_ID);
  if (!fs.existsSync(fp)) return;
  try {
    const raw = readProjectRecord(DEMO_PROJECT_ID);
    if (!raw) return;
    const mp4s = fs
      .readdirSync(DEMO_OUTPUT_DIR)
      .filter((f) => f.toLowerCase().endsWith('.mp4'))
      .map((name) => ({ name, mtime: fs.statSync(path.join(DEMO_OUTPUT_DIR, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    const latest = mp4s[0]?.name || null;
    if (raw.outputFileName !== latest || raw.videoReady !== Boolean(latest)) {
      const { hasThumbnail: _h, ...rest } = raw;
      writeProjectAtomically({
        ...rest,
        outputFileName: latest,
        videoReady: Boolean(latest),
        updatedAt: new Date().toISOString(),
      });
    }
  } catch {
    // ignore sync error
  }
}

export function saveProjectThumbnail(id: string, pngBuffer: Buffer): void {
  if (!readProjectRecord(id)) return;
  fs.writeFileSync(thumbnailFile(id), pngBuffer);
}

export async function extractThumbnailFromMp4(ffmpegPath: string, mp4Path: string, projectId: string): Promise<boolean> {
  if (!readProjectRecord(projectId) || !fs.existsSync(mp4Path)) return false;
  const out = thumbnailFile(projectId);
  return new Promise<boolean>((resolve) => {
    const args = ['-nostdin', '-y', '-v', 'error', '-ss', '5.0', '-i', mp4Path, '-frames:v', '1', '-vf', 'scale=640:-2', out];
    const child = spawn(ffmpegPath, args, { shell: false, windowsHide: true });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0 && fs.existsSync(out)));
  });
}

export function markDemoProjectRendered(fileName: string, durationSec: number): void {
  const existing = ensureDemoProject();
  const { hasThumbnail: _h, ...rest } = existing;
  writeProjectAtomically({
    ...rest,
    stage: 'export',
    segmentCount: 3,
    durationSec,
    videoReady: true,
    outputFileName: path.basename(fileName),
    updatedAt: new Date().toISOString(),
  });
}

function updateProject(id: string, updater: (curr: ProjectRecord) => Omit<ProjectRecord, 'hasThumbnail'>): ProjectRecord {
  const existing = readProjectRecord(id);
  if (!existing) throw new Error('المشروع غير موجود.');
  return writeProjectAtomically(updater(existing));
}

export function renameProject(id: string, rawName: string): ProjectRecord {
  const name = rawName.trim().slice(0, 80);
  if (!name) throw new Error('اكتب اسماً صحيحاً للمشروع.');
  const updated = updateProject(id, ({ hasThumbnail: _h, ...rest }) => ({
    ...rest,
    name,
    updatedAt: new Date().toISOString(),
  }));
  appendLog('info', 'المشاريع', `إعادة تسمية المشروع إلى «${name}».`);
  return updated;
}

export function setProjectStage(id: string, stage: ProjectStage): ProjectRecord {
  return updateProject(id, ({ hasThumbnail: _h, ...rest }) => ({
    ...rest,
    stage,
    updatedAt: new Date().toISOString(),
  }));
}

export function saveProjectScript(id: string, script: string): ProjectRecord {
  return updateProject(id, ({ hasThumbnail: _h, ...rest }) => ({
    ...rest,
    script: script.slice(0, 100_000),
    updatedAt: new Date().toISOString(),
  }));
}

export function saveProjectAudio(
  id: string,
  fileName: string,
  buffer: Buffer,
  mime: string,
  durationSec: number | null
): ProjectRecord {
  const existing = readProjectRecord(id);
  if (!existing) throw new Error('المشروع غير موجود.');
  const rawExt = path.extname(fileName).toLowerCase();
  const allowed = new Set(['.mp3', '.wav', '.m4a']);
  const ext = allowed.has(rawExt) ? rawExt : null;
  if (!ext) throw new Error('صيغة الصوت غير مدعومة. المسموح: mp3 أو wav أو m4a.');
  if (buffer.length === 0) throw new Error('ملف الصوت فارغ.');

  const mediaDir = path.join(getProjectDir(id), 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const storedFile = `audio${ext}`;
  const fp = assertInsideDir(path.join(mediaDir, storedFile), mediaDir);
  fs.writeFileSync(fp, buffer);

  // Re-validate SRT against the real audio duration immediately!
  const issues = validateSegments(existing.srt.segments, durationSec);
  const { hasThumbnail: _h, ...rest } = existing;
  const updated = writeProjectAtomically({
    ...rest,
    audio: {
      fileName: path.basename(fileName).slice(0, 120),
      storedFile,
      mime: mime || (ext === '.mp3' ? 'audio/mpeg' : ext === '.m4a' ? 'audio/mp4' : 'audio/wav'),
      sizeBytes: buffer.length,
      durationSec,
    },
    durationSec: durationSec || existing.durationSec,
    srt: { ...existing.srt, issues },
    updatedAt: new Date().toISOString(),
  });
  appendLog('info', 'المدخلات', `تم رفع ملف صوت «${fileName}» (${durationSec ? durationSec.toFixed(2) + 'ث' : 'المدة غير محددة'}).`);
  return updated;
}

export function getProjectAudioFilePath(id: string): { filePath: string; mime: string } | null {
  const existing = readProjectRecord(id);
  if (!existing?.audio) return null;
  const mediaDir = path.join(getProjectDir(id), 'media');
  const fp = assertInsideDir(path.join(mediaDir, path.basename(existing.audio.storedFile)), mediaDir);
  if (!fs.existsSync(fp)) return null;
  return { filePath: fp, mime: existing.audio.mime };
}

export function saveProjectSrtUpload(id: string, fileName: string, buffer: Buffer): ProjectRecord {
  const existing = readProjectRecord(id);
  if (!existing) throw new Error('المشروع غير موجود.');
  const decoded = decodeSrtBuffer(buffer);
  const parsed = parseSrtText(decoded.text, existing.audio?.durationSec, decoded.encodingOk, decoded.detectedEncoding);

  const { hasThumbnail: _h, ...rest } = existing;
  const updated = writeProjectAtomically({
    ...rest,
    segmentCount: parsed.segments.length,
    durationSec: existing.audio?.durationSec || (parsed.segments.length > 0 ? parsed.segments[parsed.segments.length - 1].end : 0),
    srt: {
      fileName: path.basename(fileName).slice(0, 120),
      rawText: decoded.text,
      encodingOk: parsed.encodingOk,
      detectedEncoding: parsed.detectedEncoding,
      segments: parsed.segments,
      issues: parsed.issues,
    },
    updatedAt: new Date().toISOString(),
  });
  appendLog('info', 'المدخلات', `تم استيراد ملف SRT «${fileName}» (${parsed.segments.length} مقطع، ${parsed.issues.length} ملاحظة).`);
  return updated;
}

export function saveProjectSegments(id: string, segmentsInput: SrtSegment[]): ProjectRecord {
  const existing = readProjectRecord(id);
  if (!existing) throw new Error('المشروع غير موجود.');

  const normalized: SrtSegment[] = segmentsInput.map((seg, i) => {
    const start = Number.isFinite(Number(seg.start)) ? Number(seg.start) : 0;
    const end = Number.isFinite(Number(seg.end)) ? Number(seg.end) : start + 1;
    const text = String(seg.text || '').trim();
    const hasManualWords = Array.isArray(seg.words) && seg.words.some((w) => w.manual) && seg.words.length === text.split(/\s+/).filter(Boolean).length;
    return {
      id: seg.id || `seg-${i + 1}`,
      index: i + 1,
      lineNumber: seg.lineNumber || i * 4 + 1,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      text,
      words: hasManualWords ? seg.words : computeWordTimings(text, start, end),
    };
  });

  const issues = validateSegments(normalized, existing.audio?.durationSec);
  const { hasThumbnail: _h, ...rest } = existing;
  return writeProjectAtomically({
    ...rest,
    segmentCount: normalized.length,
    durationSec: existing.audio?.durationSec || (normalized.length > 0 ? normalized[normalized.length - 1].end : 0),
    srt: {
      ...existing.srt,
      rawText: serializeSegmentsToSrt(normalized),
      segments: normalized,
      issues,
    },
    updatedAt: new Date().toISOString(),
  });
}

export function saveProjectScenes(id: string, nextScenes: GeneratedScene[], pushUndo = true): ProjectRecord {
  return updateProject(id, ({ hasThumbnail: _h, ...rest }) => {
    const nextUndo = pushUndo && rest.scenes.length > 0
      ? [...rest.undoStack.slice(-9), rest.scenes]
      : rest.undoStack;
    return {
      ...rest,
      scenes: nextScenes,
      undoStack: nextUndo,
      stage: nextScenes.length > 0 ? 'animate' : rest.stage,
      updatedAt: new Date().toISOString(),
    };
  });
}

export function undoProjectScenes(id: string): ProjectRecord {
  const existing = readProjectRecord(id);
  if (!existing) throw new Error('المشروع غير موجود.');
  if (existing.undoStack.length === 0) {
    throw new Error('لا توجد تعديلات سابقة للتراجع عنها.');
  }
  const previous = existing.undoStack[existing.undoStack.length - 1];
  const { hasThumbnail: _h, ...rest } = existing;
  const updated = writeProjectAtomically({
    ...rest,
    scenes: previous,
    undoStack: rest.undoStack.slice(0, -1),
    updatedAt: new Date().toISOString(),
  });
  appendLog('info', 'التحريك', `تم التراجع عن آخر تعديل في مشروع «${existing.name}».`);
  return updated;
}

export function duplicateProject(id: string): ProjectRecord {
  const existing = readProjectRecord(id);
  if (!existing) throw new Error('المشروع غير موجود.');
  const newId = `proj-${crypto.randomBytes(5).toString('hex')}`;
  fs.cpSync(getProjectDir(id), getProjectDir(newId), { recursive: true });
  const now = new Date().toISOString();
  const copyName = `${existing.name} (نسخة)`.slice(0, 80);
  const { hasThumbnail: _h, ...rest } = existing;
  const created = writeProjectAtomically({
    ...rest,
    id: newId,
    name: copyName,
    videoReady: existing.kind === 'demo' ? existing.videoReady : false,
    outputFileName: existing.kind === 'demo' ? existing.outputFileName : null,
    createdAt: now,
    updatedAt: now,
  });
  appendLog('info', 'المشاريع', `تم نسخ المشروع «${existing.name}» إلى «${copyName}».`);
  return created;
}

export function deleteProject(id: string): void {
  const existing = readProjectRecord(id);
  if (!existing) throw new Error('المشروع غير موجود.');
  fs.rmSync(getProjectDir(id), { recursive: true, force: true });
  appendLog('info', 'المشاريع', `تم حذف المشروع «${existing.name}».`);
}

export function getProjectThumbnailPath(id: string): string | null {
  const fp = thumbnailFile(id);
  return fs.existsSync(fp) ? fp : null;
}

export async function probeUploadedAudioDuration(ffprobePath: string, filePath: string): Promise<number | null> {
  return new Promise((resolve) => {
    const args = ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration:format=duration', '-of', 'json', filePath];
    let stdout = '';
    const child = spawn(ffprobePath, args, { shell: false, windowsHide: true });
    child.stdout?.on('data', (c: Buffer) => (stdout += c.toString('utf8')));
    child.on('error', () => resolve(null));
    child.on('close', (code) => {
      if (code !== 0) return resolve(null);
      try {
        const parsed = JSON.parse(stdout) as { streams?: Array<{ duration?: string }>; format?: { duration?: string } };
        const raw = parsed.streams?.[0]?.duration || parsed.format?.duration;
        const num = Number(raw);
        resolve(Number.isFinite(num) && num > 0 ? Math.round(num * 1000) / 1000 : null);
      } catch {
        resolve(null);
      }
    });
  });
}

export function buildProblemReport(env: EnvironmentReport): string {
  const recentErrors = readLogs(80)
    .filter((e) => e.level === 'error' || e.level === 'warn')
    .slice(0, 15);

  const lines = [
    `تقرير مشكلة — سبورة v${APP_VERSION}`,
    `التاريخ: ${new Date().toISOString()}`,
    `النظام: ${env.platform} (Windows: ${env.isWindows ? 'نعم' : 'لا'})`,
    '',
    'الأدوات المحلية:',
    `- Node: ${env.tools.node.ok ? `${env.tools.node.version} | ${env.tools.node.path}` : `غير جاهز (${env.tools.node.error || 'غير موجود'})`}`,
    `- Python: ${env.tools.python.ok ? `${env.tools.python.version} | ${env.tools.python.path}` : `غير جاهز (${env.tools.python.error || 'غير موجود'})`}`,
    `- FFmpeg: ${env.tools.ffmpeg.ok ? `${env.tools.ffmpeg.version} | ${env.tools.ffmpeg.path}` : `غير جاهز (${env.tools.ffmpeg.error || 'غير موجود'})`}`,
    `- FFprobe: ${env.tools.ffprobe.ok ? `${env.tools.ffprobe.version} | ${env.tools.ffprobe.path}` : `غير جاهز (${env.tools.ffprobe.error || 'غير موجود'})`}`,
    `- Pillow: ${env.pythonCaps.pillowVersion || 'غير مثبّت'} | libraqm: ${env.pythonCaps.hasRaqm ? 'نعم' : 'لا'} | reshaper+bidi: ${env.pythonCaps.hasArabicReshaper && env.pythonCaps.hasPythonBidi ? 'نعم' : 'لا'}`,
    `- خط Tajawal-Bold.ttf: ${env.tajawalFont.ok ? `موجود (${env.tajawalFont.sizeBytes} بايت)` : 'غير موجود'}`,
    `- محرك render.py: ${env.renderScriptExists ? 'موجود' : 'غير موجود'}`,
    '',
    'آخر الأخطاء والتحذيرات (بدون أي مفاتيح):',
    ...(recentErrors.length > 0
      ? recentErrors.map((e) => `[${e.ts}] [${e.level}] ${e.scope}: ${sanitizeSecrets(e.message)}`)
      : ['لا توجد أخطاء مسجلة حالياً.']),
  ];

  return sanitizeSecrets(lines.join('\n'));
}
