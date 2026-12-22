import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve workspace root reliably in both tsx dev mode and bundled dist-server/server.js.
const thisDir = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT =
  path.basename(thisDir) === 'dist-server' || path.basename(thisDir) === 'server'
    ? path.resolve(thisDir, '..')
    : thisDir;

export const SKILL_DIR = path.join(APP_ROOT, 'whiteboard-animation');
export const RENDER_SCRIPT = path.join(SKILL_DIR, 'scripts', 'render.py');
export const FONTS_DIR = path.join(SKILL_DIR, 'scripts', 'fonts');
export const TAJAWAL_FONT_PATH = path.join(FONTS_DIR, 'Tajawal-Bold.ttf');
export const GLYPHS_PATH = path.join(SKILL_DIR, 'scripts', 'glyphs.json');
export const DIAGONAL_EXAMPLE_PATH = path.join(SKILL_DIR, 'examples', 'diagonal.json');
export const REQUIREMENTS_PATH = path.join(APP_ROOT, 'requirements.txt');

// App-local portable tools & isolated Python venv so auto-install never breaks user system globals.
export const TOOLS_DIR = path.join(APP_ROOT, 'tools');
export const PORTABLE_FFMPEG_DIR = path.join(TOOLS_DIR, 'ffmpeg');
export const VENV_DIR = path.join(APP_ROOT, '.venv');
export const VENV_PYTHON_PATH =
  process.platform === 'win32'
    ? path.join(VENV_DIR, 'Scripts', 'python.exe')
    : path.join(VENV_DIR, 'bin', 'python');

export const APP_VERSION = '0.1.0';

export const DATA_DIR = path.join(APP_ROOT, 'data');
export const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
export const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
export const LOGS_DIR = path.join(DATA_DIR, 'logs');
export const ACTIVITY_LOG_PATH = path.join(LOGS_DIR, 'activity.log');
export const DEMO_DIR = path.join(DATA_DIR, 'demo');
export const DEMO_AUDIO_PATH = path.join(DEMO_DIR, 'demo-voiceover.wav');
export const DEMO_PREVIEW_DIR = path.join(DEMO_DIR, 'previews');
export const DEMO_OUTPUT_DIR = path.join(DEMO_DIR, 'output');

export function ensureAppDirs(): void {
  for (const dir of [DATA_DIR, PROJECTS_DIR, LOGS_DIR, DEMO_DIR, DEMO_PREVIEW_DIR, DEMO_OUTPUT_DIR, FONTS_DIR, TOOLS_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function assertInsideDir(targetPath: string, baseDir: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('المسار المطلوب خارج المجلد المسموح به.');
  }
  return resolvedTarget;
}

export function normalizeExecutablePath(raw: string): string {
  const trimmed = raw.trim().replace(/^"+|"+$/g, '');
  if (!trimmed) {
    throw new Error('المسار فارغ.');
  }
  if (trimmed.includes('\0')) {
    throw new Error('المسار يحتوي على محارف غير صالحة.');
  }
  return path.resolve(trimmed);
}
