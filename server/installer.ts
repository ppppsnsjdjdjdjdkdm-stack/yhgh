import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { appendLog } from './logger.ts';
import {
  FONTS_DIR,
  PORTABLE_FFMPEG_DIR,
  REQUIREMENTS_PATH,
  TAJAWAL_FONT_PATH,
  TOOLS_DIR,
  VENV_DIR,
  VENV_PYTHON_PATH,
  ensureAppDirs,
} from './paths.ts';
import { inspectEnvironment, type EnvironmentReport } from './tools.ts';

export type InstallTarget = 'all' | 'python' | 'pythonPackages' | 'ffmpeg' | 'font';

export interface InstallProgressEvent {
  type: 'start' | 'step' | 'log' | 'done' | 'error' | 'cancelled';
  target?: InstallTarget;
  message?: string;
  report?: EnvironmentReport;
}

const FONT_URLS = [
  'https://raw.githubusercontent.com/google/fonts/main/ofl/tajawal/Tajawal-Bold.ttf',
  'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/tajawal/Tajawal-Bold.ttf',
];

const FFMPEG_PORTABLE_ZIP_URL =
  'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';

let activeInstallProc: ChildProcess | null = null;
let installCancelled = false;

export function cancelActiveInstall(): boolean {
  installCancelled = true;
  if (activeInstallProc) {
    try {
      activeInstallProc.kill('SIGTERM');
    } catch {
      try {
        activeInstallProc.kill();
      } catch {
        // ignore
      }
    }
    return true;
  }
  return false;
}

function runStreaming(
  cmd: string,
  args: string[],
  onLine: (line: string) => void,
  timeoutMs = 10 * 60 * 1000
): Promise<{ ok: boolean; code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    let stderr = '';
    let settled = false;
    const finish = (ok: boolean, code: number | null, errText: string) => {
      if (!settled) {
        settled = true;
        activeInstallProc = null;
        resolve({ ok, code, stderr: errText });
      }
    };

    try {
      const child = spawn(cmd, args, {
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
          PIP_DISABLE_PIP_VERSION_CHECK: '1',
        },
      });
      activeInstallProc = child;

      const timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        finish(false, null, 'انتهت مهلة التثبيت.');
      }, timeoutMs);

      const emitChunk = (chunk: Buffer, isErr = false) => {
        const text = chunk.toString('utf8');
        if (isErr) stderr += text;
        for (const raw of text.split(/\r?\n/)) {
          const clean = raw.trim();
          if (clean) onLine(clean.slice(0, 180));
        }
      };

      child.stdout?.on('data', (c: Buffer) => emitChunk(c, false));
      child.stderr?.on('data', (c: Buffer) => emitChunk(c, true));
      child.on('error', (err) => {
        clearTimeout(timer);
        finish(false, null, err.message);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        finish(code === 0, code, stderr.trim());
      });
    } catch (err) {
      finish(false, null, err instanceof Error ? err.message : String(err));
    }
  });
}

async function hasWinget(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const res = await runStreaming('winget', ['--version'], () => {}, 5000);
  return res.ok;
}

async function downloadFileTo(url: string, destPath: string, onEvent: (ev: InstallProgressEvent) => void): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const res = await fetch(url, { redirect: 'follow', signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length < 10_000) throw new Error('حجم الملف المُنزّل أصغر من المتوقع.');
    const tmp = `${destPath}.tmp`;
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, destPath);
    onEvent({ type: 'log', message: `تم تنزيل ${(buf.length / 1024).toFixed(0)} ك.ب بنجاح.` });
  } finally {
    clearTimeout(timer);
  }
}

export async function installTajawalFont(onEvent: (ev: InstallProgressEvent) => void): Promise<boolean> {
  ensureAppDirs();
  fs.mkdirSync(FONTS_DIR, { recursive: true });
  if (fs.existsSync(TAJAWAL_FONT_PATH) && fs.statSync(TAJAWAL_FONT_PATH).size >= 10_000) {
    onEvent({ type: 'log', message: 'خط Tajawal-Bold.ttf موجود بالفعل.' });
    return true;
  }

  onEvent({ type: 'step', message: 'جارٍ تحميل خط Tajawal-Bold.ttf الرسمي داخل الأداة...' });
  let lastErr = '';
  for (const url of FONT_URLS) {
    if (installCancelled) return false;
    try {
      await downloadFileTo(url, TAJAWAL_FONT_PATH, onEvent);
      // Verify TTF/OTF signature bytes (0x00010000 or "OTTO")
      const head = fs.readFileSync(TAJAWAL_FONT_PATH).subarray(0, 4);
      const isTtf =
        (head[0] === 0x00 && head[1] === 0x01 && head[2] === 0x00 && head[3] === 0x00) ||
        head.toString('ascii') === 'OTTO';
      if (!isTtf) {
        fs.unlinkSync(TAJAWAL_FONT_PATH);
        throw new Error('الملف الذي تم تنزيله ليس خط TTF صالحاً.');
      }
      appendLog('info', 'التجهيز التلقائي', 'تم تنزيل وتثبيت خط Tajawal-Bold.ttf بنجاح.');
      onEvent({ type: 'log', message: 'تم تثبيت خط Tajawal-Bold.ttf بنجاح.' });
      return true;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  appendLog('error', 'التجهيز التلقائي', `تعذّر تنزيل خط Tajawal-Bold.ttf: ${lastErr}`);
  onEvent({
    type: 'log',
    message: `تعذّر تنزيل الخط تلقائياً (${lastErr}). تأكد من الاتصال بالإنترنت أو ضعه يدوياً في whiteboard-animation/scripts/fonts/.`,
  });
  return false;
}

export async function installPythonWindows(onEvent: (ev: InstallProgressEvent) => void): Promise<boolean> {
  if (process.platform !== 'win32') {
    onEvent({
      type: 'log',
      message: 'تثبيت Python التلقائي متاح على Windows عبر run.bat/winget.',
    });
    return false;
  }

  if (!(await hasWinget())) {
    onEvent({
      type: 'log',
      message: 'لم يتم العثور على أداة winget. نزّل Python 3.12 من python.org (مع تفعيل Add to PATH).',
    });
    return false;
  }

  onEvent({ type: 'step', message: 'جارٍ تثبيت Python 3.12 تلقائياً عبر winget...' });
  const res = await runStreaming(
    'winget',
    [
      'install',
      '--id',
      'Python.Python.3.12',
      '-e',
      '--source',
      'winget',
      '--accept-package-agreements',
      '--accept-source-agreements',
    ],
    (line) => onEvent({ type: 'log', message: line })
  );
  if (res.ok) {
    appendLog('info', 'التجهيز التلقائي', 'تم تثبيت Python 3.12 تلقائياً.');
    return true;
  }
  appendLog('error', 'التجهيز التلقائي', `فشل تثبيت Python: ${res.stderr}`);
  onEvent({ type: 'log', message: `تعذّر تثبيت Python تلقائياً (${res.stderr || 'رمز ' + res.code}).` });
  return false;
}

const GET_PIP_URL = 'https://bootstrap.pypa.io/get-pip.py';

async function hasPip(pythonBin: string): Promise<boolean> {
  const res = await runStreaming(pythonBin, ['-m', 'pip', '--version'], () => {}, 10_000);
  return res.ok;
}

export async function installPythonPackages(onEvent: (ev: InstallProgressEvent) => void): Promise<boolean> {
  ensureAppDirs();
  const env = await inspectEnvironment();
  let pythonBin = env.tools.python.ok ? env.tools.python.path : null;
  if (!pythonBin) {
    onEvent({ type: 'log', message: 'لم يتم العثور على Python لتثبيت المكتبات.' });
    return false;
  }

  // If an earlier attempt left a broken .venv without pip, remove and recreate it cleanly.
  if (fs.existsSync(VENV_PYTHON_PATH) && !(await hasPip(VENV_PYTHON_PATH))) {
    onEvent({ type: 'log', message: 'تم اكتشاف بيئة .venv غير مكتملة — جارٍ إصلاحها...' });
  }

  // Create isolated project .venv so we never conflict with system/externally-managed Python!
  if (!fs.existsSync(VENV_PYTHON_PATH)) {
    onEvent({ type: 'step', message: 'جارٍ إنشاء بيئة Python معزولة (.venv) داخل مجلد الأداة...' });
    let venvRes = await runStreaming(
      pythonBin,
      ['-m', 'venv', VENV_DIR],
      (line) => onEvent({ type: 'log', message: line }),
      120_000
    );
    if (!venvRes.ok) {
      // Retry with --without-pip so we can bootstrap pip cleanly right after (Debian/Ubuntu minimal Python).
      try {
        if (fs.existsSync(VENV_DIR)) fs.rmSync(VENV_DIR, { recursive: true, force: true });
      } catch {
        // ignore
      }
      venvRes = await runStreaming(
        pythonBin,
        ['-m', 'venv', '--without-pip', VENV_DIR],
        (line) => onEvent({ type: 'log', message: line }),
        120_000
      );
    }
    if (venvRes.ok && fs.existsSync(VENV_PYTHON_PATH)) {
      pythonBin = VENV_PYTHON_PATH;
    } else {
      try {
        if (fs.existsSync(VENV_DIR)) fs.rmSync(VENV_DIR, { recursive: true, force: true });
      } catch {
        // ignore
      }
      onEvent({
        type: 'log',
        message: 'تعذّر إنشاء .venv — سيتم المحاولة مباشرة عبر Python المثبّت (--user).',
      });
    }
  } else {
    pythonBin = VENV_PYTHON_PATH;
  }

  // Bootstrap pip via official get-pip.py if missing (works with zero system/root access).
  if (!(await hasPip(pythonBin))) {
    onEvent({ type: 'step', message: 'جارٍ تفعيل مدير مكتبات Python (pip) تلقائياً...' });
    const getPipPath = path.join(TOOLS_DIR, 'get-pip.py');
    try {
      await downloadFileTo(GET_PIP_URL, getPipPath, onEvent);
      const bootArgs =
        pythonBin === VENV_PYTHON_PATH ? [getPipPath] : [getPipPath, '--user', '--break-system-packages'];
      const bootRes = await runStreaming(
        pythonBin,
        bootArgs,
        (line) => onEvent({ type: 'log', message: line }),
        180_000
      );
      try {
        if (fs.existsSync(getPipPath)) fs.unlinkSync(getPipPath);
      } catch {
        // ignore
      }
      if (!bootRes.ok && !(await hasPip(pythonBin))) {
        throw new Error(bootRes.stderr || 'تعذّر تشغيل get-pip.py');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog('error', 'التجهيز التلقائي', `تعذّر تفعيل pip: ${msg}`);
      onEvent({ type: 'log', message: `تعذّر تفعيل pip تلقائياً: ${msg.slice(0, 180)}` });
      return false;
    }
  }

  onEvent({ type: 'step', message: 'جارٍ تثبيت Pillow وarabic-reshaper وpython-bidi...' });
  const pipArgs =
    pythonBin === VENV_PYTHON_PATH
      ? ['-m', 'pip', 'install', '--upgrade', '-r', REQUIREMENTS_PATH]
      : ['-m', 'pip', 'install', '--user', '-r', REQUIREMENTS_PATH];

  let res = await runStreaming(pythonBin, pipArgs, (line) => onEvent({ type: 'log', message: line }));
  if (!res.ok && pythonBin !== VENV_PYTHON_PATH) {
    // Fallback for Debian/Ubuntu externally-managed Python environments
    res = await runStreaming(
      pythonBin,
      ['-m', 'pip', 'install', '--break-system-packages', '-r', REQUIREMENTS_PATH],
      (line) => onEvent({ type: 'log', message: line })
    );
  }
  if (res.ok) {
    appendLog('info', 'التجهيز التلقائي', 'تم تثبيت مكتبات Python المطلوبة بنجاح.');
    return true;
  }
  appendLog('error', 'التجهيز التلقائي', `فشل تثبيت مكتبات Python: ${res.stderr}`);
  onEvent({ type: 'log', message: `فشل تثبيت مكتبات Python: ${res.stderr.slice(0, 180) || 'تحقق من الإنترنت'}` });
  return false;
}

export async function installFfmpegPortableWindows(onEvent: (ev: InstallProgressEvent) => void): Promise<boolean> {
  ensureAppDirs();
  fs.mkdirSync(TOOLS_DIR, { recursive: true });
  const zipPath = path.join(TOOLS_DIR, 'ffmpeg-temp.zip');

  onEvent({ type: 'step', message: 'جارٍ تنزيل نسخة FFmpeg المحمولة داخل مجلد الأداة (tools/ffmpeg)...' });
  try {
    await downloadFileTo(FFMPEG_PORTABLE_ZIP_URL, zipPath, onEvent);
    onEvent({ type: 'step', message: 'جارٍ فك ضغط FFmpeg وFFprobe...' });
    fs.mkdirSync(PORTABLE_FFMPEG_DIR, { recursive: true });

    const psScript = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${PORTABLE_FFMPEG_DIR.replace(/'/g, "''")}' -Force`;
    const ex = await runStreaming(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      (line) => onEvent({ type: 'log', message: line }),
      180_000
    );
    try {
      if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    } catch {
      // ignore cleanup error
    }
    if (!ex.ok) throw new Error(ex.stderr || 'فشل فك الضغط');
    appendLog('info', 'التجهيز التلقائي', 'تم تنزيل وفك ضغط FFmpeg المحمول داخل tools/ffmpeg.');
    return true;
  } catch (err) {
    try {
      if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : String(err);
    appendLog('error', 'التجهيز التلقائي', `تعذّر تنزيل FFmpeg المحمول: ${msg}`);
    onEvent({ type: 'log', message: `تعذّر تنزيل FFmpeg المحمول (${msg}).` });
    return false;
  }
}

export async function installFfmpeg(onEvent: (ev: InstallProgressEvent) => void): Promise<boolean> {
  if (process.platform !== 'win32') {
    onEvent({ type: 'log', message: 'FFmpeg مثبّت أو يتطلب مدير حزم النظام على غير Windows.' });
    return false;
  }

  if (await hasWinget()) {
    onEvent({ type: 'step', message: 'جارٍ تثبيت FFmpeg وFFprobe عبر winget...' });
    const res = await runStreaming(
      'winget',
      [
        'install',
        '--id',
        'Gyan.FFmpeg',
        '-e',
        '--source',
        'winget',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ],
      (line) => onEvent({ type: 'log', message: line })
    );
    if (res.ok) {
      appendLog('info', 'التجهيز التلقائي', 'تم تثبيت FFmpeg وFFprobe عبر winget.');
      return true;
    }
    onEvent({ type: 'log', message: 'تعذّر التثبيت عبر winget — جارٍ استخدام النسخة المحمولة داخل الأداة...' });
  }

  return installFfmpegPortableWindows(onEvent);
}

export async function runAutoInstall(
  target: InstallTarget,
  onEvent: (ev: InstallProgressEvent) => void
): Promise<void> {
  if (activeInstallProc) {
    onEvent({ type: 'error', message: 'يوجد تثبيت جارٍ بالفعل. انتظر اكتماله أو أوقفه أولاً.' });
    return;
  }
  installCancelled = false;
  onEvent({ type: 'start', target, message: 'بدأ الفحص والتجهيز التلقائي للأدوات الناقصة...' });

  try {
    let report = await inspectEnvironment();

    if ((target === 'all' || target === 'python') && !report.tools.python.ok) {
      await installPythonWindows(onEvent);
      if (installCancelled) {
        onEvent({ type: 'cancelled', message: 'تم إيقاف التثبيت.' });
        return;
      }
      report = await inspectEnvironment();
    }

    if ((target === 'all' || target === 'pythonPackages') && !report.pythonCaps.ok) {
      await installPythonPackages(onEvent);
      if (installCancelled) {
        onEvent({ type: 'cancelled', message: 'تم إيقاف التثبيت.' });
        return;
      }
      report = await inspectEnvironment();
    }

    if ((target === 'all' || target === 'ffmpeg') && (!report.tools.ffmpeg.ok || !report.tools.ffprobe.ok)) {
      await installFfmpeg(onEvent);
      if (installCancelled) {
        onEvent({ type: 'cancelled', message: 'تم إيقاف التثبيت.' });
        return;
      }
      report = await inspectEnvironment();
    }

    if ((target === 'all' || target === 'font') && !report.tajawalFont.ok) {
      await installTajawalFont(onEvent);
      if (installCancelled) {
        onEvent({ type: 'cancelled', message: 'تم إيقاف التثبيت.' });
        return;
      }
      report = await inspectEnvironment();
    }

    onEvent({
      type: 'done',
      target,
      report,
      message: report.allReadyForRender
        ? 'جميع الأدوات جاهزة الآن للعمل والمعاينة والتصدير.'
        : `انتهت المحاولة، وما زال ينقص ${report.summaryIssues.length} عنصر. راجع الملاحظات بالأسفل.`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء التجهيز التلقائي.';
    appendLog('error', 'التجهيز التلقائي', msg);
    onEvent({ type: 'error', message: msg });
  }
}
