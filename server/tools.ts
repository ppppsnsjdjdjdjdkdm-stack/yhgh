import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readConfig, type ToolKey } from './config.ts';
import {
  PORTABLE_FFMPEG_DIR,
  RENDER_SCRIPT,
  TAJAWAL_FONT_PATH,
  TOOLS_DIR,
  VENV_PYTHON_PATH,
} from './paths.ts';

export interface ToolCheckResult {
  key: ToolKey;
  label: string;
  ok: boolean;
  path: string | null;
  version: string | null;
  source: 'manual' | 'auto' | 'missing';
  error?: string;
  hint?: string;
}

export interface PythonCaps {
  ok: boolean;
  pillowVersion: string | null;
  hasRaqm: boolean;
  hasArabicReshaper: boolean;
  hasPythonBidi: boolean;
  arabicShapingReady: boolean;
  error?: string;
  hint?: string;
}

export interface FontCheckResult {
  ok: boolean;
  path: string;
  sizeBytes: number;
  error?: string;
  hint?: string;
}

export interface EnvironmentReport {
  platform: string;
  isWindows: boolean;
  checkedAt: string;
  renderScriptExists: boolean;
  renderScriptPath: string;
  tools: Record<ToolKey, ToolCheckResult>;
  pythonCaps: PythonCaps;
  tajawalFont: FontCheckResult;
  allReadyForRender: boolean;
  summaryIssues: string[];
}

interface ExecResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

function runDirect(executable: string, args: string[], timeoutMs = 8000): Promise<ExecResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result: ExecResult) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    try {
      const child = spawn(executable, args, {
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
        },
      });

      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // ignore
        }
        finish({ ok: false, code: null, stdout, stderr, error: 'انتهت مهلة تنفيذ الأمر.' });
      }, timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        finish({ ok: false, code: null, stdout, stderr, error: err.message });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        finish({ ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() });
      });
    } catch (err) {
      finish({
        ok: false,
        code: null,
        stdout: '',
        stderr: '',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

function splitPathEnv(): string[] {
  const raw = process.env.PATH || process.env.Path || '';
  return raw
    .split(path.delimiter)
    .map((p) => p.trim().replace(/^"+|"+$/g, ''))
    .filter(Boolean);
}

function findInPath(names: string[]): string[] {
  const dirs = splitPathEnv();
  const found: string[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      if (!seen.has(full) && fs.existsSync(full)) {
        try {
          if (fs.statSync(full).isFile()) {
            seen.add(full);
            found.push(full);
          }
        } catch {
          // ignore inaccessible entries
        }
      }
    }
  }
  return found;
}

function expandWildcardSubdirs(baseDir: string, maxSubdirLevels: number, targetFiles: string[]): string[] {
  const results: string[] = [];
  if (!baseDir || !fs.existsSync(baseDir)) return results;

  const visit = (dir: string, depth: number) => {
    for (const file of targetFiles) {
      const candidate = path.join(dir, file);
      if (fs.existsSync(candidate)) {
        try {
          if (fs.statSync(candidate).isFile()) results.push(candidate);
        } catch {
          // ignore
        }
      }
    }
    if (depth <= 0) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        visit(path.join(dir, entry.name), depth - 1);
      }
    }
  };

  visit(baseDir, maxSubdirLevels);
  return results;
}

// Resolve Windows Python launcher (`py -3`) to its real python.exe path so spawn works cleanly.
async function resolvePyLauncher(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const res = await runDirect('py', ['-3', '-c', 'import sys; print(sys.executable)'], 5000);
  if (res.ok && res.stdout) {
    const exe = res.stdout.split(/\r?\n/)[0]?.trim();
    if (exe && fs.existsSync(exe)) return [exe];
  }
  return [];
}

async function getCommonCandidates(key: ToolKey): Promise<string[]> {
  const isWin = process.platform === 'win32';
  const candidates: string[] = [];
  const localApp = process.env.LOCALAPPDATA || '';
  const appData = process.env.APPDATA || '';
  const userProfile = process.env.USERPROFILE || '';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  if (key === 'node') {
    candidates.push(process.execPath);
    if (isWin) {
      candidates.push(...findInPath(['node.exe', 'node.cmd']));
      candidates.push(
        path.join(programFiles, 'nodejs', 'node.exe'),
        path.join(programFilesX86, 'nodejs', 'node.exe'),
        'C:\\ProgramData\\chocolatey\\bin\\node.exe'
      );
      if (localApp) {
        candidates.push(path.join(localApp, 'Programs', 'nodejs', 'node.exe'));
        candidates.push(...expandWildcardSubdirs(path.join(localApp, 'Microsoft', 'WinGet', 'Packages'), 2, ['node.exe']));
      }
      if (appData) candidates.push(...expandWildcardSubdirs(path.join(appData, 'nvm'), 1, ['node.exe']));
      if (userProfile) candidates.push(...expandWildcardSubdirs(path.join(userProfile, 'scoop', 'apps'), 2, ['node.exe']));
    } else {
      candidates.push(...findInPath(['node']));
    }
  } else if (key === 'python') {
    // 1. Always prefer the app's own isolated virtualenv (.venv) if present!
    candidates.push(VENV_PYTHON_PATH);
    candidates.push(...expandWildcardSubdirs(path.join(TOOLS_DIR, 'python'), 2, [isWin ? 'python.exe' : 'python3']));

    if (isWin) {
      // 2. Ask Windows py launcher for the real installed interpreter path.
      candidates.push(...(await resolvePyLauncher()));
      // 3. Common PATH & install directories (skip fake WindowsApps Store stub!)
      candidates.push(
        ...findInPath(['python.exe', 'python3.exe']).filter(
          (p) => !p.toLowerCase().includes('\\microsoft\\windowsapps\\')
        )
      );
      if (localApp) {
        candidates.push(...expandWildcardSubdirs(path.join(localApp, 'Programs', 'Python'), 1, ['python.exe']));
        candidates.push(...expandWildcardSubdirs(path.join(localApp, 'Microsoft', 'WinGet', 'Packages'), 3, ['python.exe']));
      }
      if (userProfile) {
        candidates.push(
          path.join(userProfile, 'anaconda3', 'python.exe'),
          path.join(userProfile, 'miniconda3', 'python.exe'),
          ...expandWildcardSubdirs(path.join(userProfile, 'scoop', 'apps', 'python'), 2, ['python.exe'])
        );
      }
      for (const ver of ['313', '312', '311', '310', '39']) {
        candidates.push(`C:\\Python${ver}\\python.exe`);
        candidates.push(path.join(programFiles, `Python${ver}`, 'python.exe'));
      }
    } else {
      candidates.push(...findInPath(['python3', 'python']));
    }
  } else if (key === 'ffmpeg' || key === 'ffprobe') {
    const exe = isWin ? `${key}.exe` : key;
    // 1. Always check app-local portable tools/ffmpeg folder first!
    candidates.push(...expandWildcardSubdirs(PORTABLE_FFMPEG_DIR, 3, [exe]));
    candidates.push(...findInPath([exe]));
    if (isWin) {
      candidates.push(
        `C:\\ffmpeg\\bin\\${exe}`,
        `C:\\tools\\ffmpeg\\bin\\${exe}`,
        path.join(programFiles, 'ffmpeg', 'bin', exe),
        path.join(programFiles, 'FFmpeg', 'bin', exe),
        path.join(programFilesX86, 'ffmpeg', 'bin', exe),
        path.join('C:\\ProgramData\\chocolatey\\bin', exe)
      );
      if (userProfile) {
        candidates.push(path.join(userProfile, 'scoop', 'shims', exe));
        candidates.push(...expandWildcardSubdirs(path.join(userProfile, 'scoop', 'apps', 'ffmpeg'), 3, [exe]));
      }
      if (localApp) {
        candidates.push(...expandWildcardSubdirs(path.join(localApp, 'Microsoft', 'WinGet', 'Packages'), 4, [exe]));
        candidates.push(...expandWildcardSubdirs(path.join(localApp, 'ffmpeg'), 2, [exe]));
      }
    }
  }

  // Deduplicate preserving priority order
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    if (!item) continue;
    const norm = path.normalize(item);
    if (!seen.has(norm) && fs.existsSync(norm)) {
      seen.add(norm);
      unique.push(norm);
    }
  }
  return unique;
}

function parseFirstLine(output: string): string {
  const first = output.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  return first.trim().slice(0, 120);
}

const TOOL_LABELS: Record<ToolKey, string> = {
  node: 'Node.js',
  python: 'Python',
  ffmpeg: 'FFmpeg',
  ffprobe: 'FFprobe',
};

const TOOL_ARGS: Record<ToolKey, string[]> = {
  node: ['--version'],
  python: ['-c', 'import sys; print("Python " + sys.version.split()[0])'],
  ffmpeg: ['-version'],
  ffprobe: ['-version'],
};

const TOOL_HINTS: Record<ToolKey, string> = {
  node: 'يمكنك تشغيل run.bat أو تثبيت Node.js LTS تلقائياً.',
  python: 'اضغط «تثبيت تلقائي» لتجهيز Python 3.12 تلقائياً أو شغّل run.bat.',
  ffmpeg: 'اضغط «تثبيت تلقائي» لتحميل FFmpeg وFFprobe محلياً داخل الأداة تلقائياً.',
  ffprobe: 'يُثبّت تلقائياً بجانب FFmpeg عند الضغط على «تثبيت تلقائي».',
};

export async function probeSingleExecutable(key: ToolKey, exePath: string): Promise<{ ok: boolean; version: string | null; error?: string }> {
  if (!fs.existsSync(exePath)) {
    return { ok: false, version: null, error: 'الملف غير موجود في هذا المسار.' };
  }
  try {
    if (!fs.statSync(exePath).isFile()) {
      return { ok: false, version: null, error: 'المسار يشير إلى مجلد وليس ملف تشغيل.' };
    }
  } catch (err) {
    return { ok: false, version: null, error: err instanceof Error ? err.message : String(err) };
  }

  const res = await runDirect(exePath, TOOL_ARGS[key]);
  const combined = res.stdout || res.stderr;
  if (!res.ok) {
    return {
      ok: false,
      version: null,
      error: res.error || parseFirstLine(combined) || `خرج البرنامج برمز ${res.code}`,
    };
  }
  return {
    ok: true,
    version: parseFirstLine(combined) || 'يعمل بنجاح',
  };
}

export async function checkPythonCaps(pythonPath: string | null): Promise<PythonCaps> {
  if (!pythonPath) {
    return {
      ok: false,
      pillowVersion: null,
      hasRaqm: false,
      hasArabicReshaper: false,
      hasPythonBidi: false,
      arabicShapingReady: false,
      error: 'لم يتم العثور على Python بعد.',
      hint: 'اضغط «تثبيت تلقائي» لتجهيز Python ومكتباته تلقائياً.',
    };
  }

  const script = [
    'import json',
    'out = {"pillow": None, "raqm": False, "reshaper": False, "bidi": False}',
    'try:',
    '    import PIL',
    '    from PIL import features',
    '    out["pillow"] = PIL.__version__',
    '    out["raqm"] = bool(features.check("raqm"))',
    'except Exception as e:',
    '    out["pillow_error"] = str(e)',
    'try:',
    '    import arabic_reshaper',
    '    out["reshaper"] = True',
    'except Exception:',
    '    pass',
    'try:',
    '    import bidi.algorithm',
    '    out["bidi"] = True',
    'except Exception:',
    '    pass',
    'print(json.dumps(out))',
  ].join('\n');

  const res = await runDirect(pythonPath, ['-c', script]);
  if (!res.ok || !res.stdout) {
    return {
      ok: false,
      pillowVersion: null,
      hasRaqm: false,
      hasArabicReshaper: false,
      hasPythonBidi: false,
      arabicShapingReady: false,
      error: res.error || res.stderr || 'تعذّر فحص مكتبات Python.',
      hint: 'اضغط «تثبيت تلقائي» لإعادة تجهيز بيئة Python.',
    };
  }

  try {
    const parsed = JSON.parse(res.stdout) as {
      pillow: string | null;
      raqm: boolean;
      reshaper: boolean;
      bidi: boolean;
    };
    const arabicShapingReady = Boolean(parsed.raqm || (parsed.reshaper && parsed.bidi));
    const ok = Boolean(parsed.pillow && arabicShapingReady);
    let error: string | undefined;
    let hint: string | undefined;
    if (!parsed.pillow) {
      error = 'مكتبة Pillow غير مثبّتة في بيئة Python الحالية.';
      hint = 'اضغط «تثبيت تلقائي» لتثبيت Pillow وarabic-reshaper وpython-bidi داخل الأداة.';
    } else if (!arabicShapingReady) {
      error = 'Pillow لا يحتوي على libraqm، ومكتبتا arabic-reshaper وpython-bidi غير مكتملتين.';
      hint = 'اضغط «تثبيت تلقائي» لإكمال المكتبات العربية تلقائياً.';
    }
    return {
      ok,
      pillowVersion: parsed.pillow,
      hasRaqm: parsed.raqm,
      hasArabicReshaper: parsed.reshaper,
      hasPythonBidi: parsed.bidi,
      arabicShapingReady,
      error,
      hint,
    };
  } catch {
    return {
      ok: false,
      pillowVersion: null,
      hasRaqm: false,
      hasArabicReshaper: false,
      hasPythonBidi: false,
      arabicShapingReady: false,
      error: 'استجابة غير متوقعة أثناء فحص مكتبات Python.',
      hint: 'جرّب «تثبيت تلقائي» أو إعادة الفحص.',
    };
  }
}

export function checkTajawalFont(): FontCheckResult {
  if (!fs.existsSync(TAJAWAL_FONT_PATH)) {
    return {
      ok: false,
      path: TAJAWAL_FONT_PATH,
      sizeBytes: 0,
      error: 'ملف الخط Tajawal-Bold.ttf غير موجود بعد.',
      hint: 'اضغط «تثبيت تلقائي» لتحميل خط Tajawal-Bold.ttf الرسمي مباشرة داخل الأداة.',
    };
  }
  try {
    const stat = fs.statSync(TAJAWAL_FONT_PATH);
    if (!stat.isFile() || stat.size < 10_000) {
      return {
        ok: false,
        path: TAJAWAL_FONT_PATH,
        sizeBytes: stat.size,
        error: 'ملف Tajawal-Bold.ttf موجود لكنه يبدو فارغاً أو تالفاً.',
        hint: 'اضغط «تثبيت تلقائي» لإعادة تحميل ملف الخط الأصلي.',
      };
    }
    return {
      ok: true,
      path: TAJAWAL_FONT_PATH,
      sizeBytes: stat.size,
    };
  } catch (err) {
    return {
      ok: false,
      path: TAJAWAL_FONT_PATH,
      sizeBytes: 0,
      error: err instanceof Error ? err.message : String(err),
      hint: 'تحقق من صلاحيات قراءة ملف الخط.',
    };
  }
}

async function detectTool(key: ToolKey, manualPath?: string): Promise<ToolCheckResult> {
  const label = TOOL_LABELS[key];
  if (manualPath) {
    const probe = await probeSingleExecutable(key, manualPath);
    if (probe.ok) {
      return { key, label, ok: true, path: manualPath, version: probe.version, source: 'manual' };
    }
    // If manual override became stale/invalid, fall through to automatic detection before failing!
    const fallbackCandidates = await getCommonCandidates(key);
    for (const candidate of fallbackCandidates) {
      const autoProbe = await probeSingleExecutable(key, candidate);
      if (autoProbe.ok) {
        return { key, label, ok: true, path: candidate, version: autoProbe.version, source: 'auto' };
      }
    }
    return {
      key,
      label,
      ok: false,
      path: manualPath,
      version: null,
      source: 'manual',
      error: probe.error || `تعذّر تشغيل ${label} من المسار المحدد.`,
      hint: TOOL_HINTS[key],
    };
  }

  const candidates = await getCommonCandidates(key);
  let lastError: string | undefined;
  for (const candidate of candidates) {
    const probe = await probeSingleExecutable(key, candidate);
    if (probe.ok) {
      return { key, label, ok: true, path: candidate, version: probe.version, source: 'auto' };
    }
    lastError = probe.error;
  }

  return {
    key,
    label,
    ok: false,
    path: null,
    version: null,
    source: 'missing',
    error: lastError || `لم يتم العثور على ${label} تلقائياً على جهازك.`,
    hint: TOOL_HINTS[key],
  };
}

export async function inspectEnvironment(): Promise<EnvironmentReport> {
  const cfg = readConfig();
  const [node, python, ffmpeg, ffprobe] = await Promise.all([
    detectTool('node', cfg.toolPaths.node),
    detectTool('python', cfg.toolPaths.python),
    detectTool('ffmpeg', cfg.toolPaths.ffmpeg),
    detectTool('ffprobe', cfg.toolPaths.ffprobe),
  ]);

  const pythonCaps = await checkPythonCaps(python.ok ? python.path : null);
  const tajawalFont = checkTajawalFont();
  const renderScriptExists = fs.existsSync(RENDER_SCRIPT);

  const summaryIssues: string[] = [];
  if (!renderScriptExists) summaryIssues.push('ملف محرك render.py غير موجود.');
  for (const tool of [python, ffmpeg, ffprobe, node]) {
    if (!tool.ok) summaryIssues.push(`${tool.label}: ${tool.error || 'غير متاح'}`);
  }
  if (python.ok && !pythonCaps.ok) {
    summaryIssues.push(`مكتبات Python: ${pythonCaps.error || 'غير مكتملة'}`);
  }
  if (!tajawalFont.ok) {
    summaryIssues.push('خط Tajawal-Bold.ttf غير موجود بعد.');
  }

  const allReadyForRender = Boolean(
    renderScriptExists && python.ok && pythonCaps.ok && ffmpeg.ok && ffprobe.ok && node.ok && tajawalFont.ok
  );

  return {
    platform: process.platform,
    isWindows: process.platform === 'win32',
    checkedAt: new Date().toISOString(),
    renderScriptExists,
    renderScriptPath: RENDER_SCRIPT,
    tools: { node, python, ffmpeg, ffprobe },
    pythonCaps,
    tajawalFont,
    allReadyForRender,
    summaryIssues,
  };
}
