import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { readConfig, savePreferences, saveToolOverride, type ThemeKey, type ToolKey } from './server/config.ts';
import {
  cancelActiveDemoRender,
  ensureDemoAudio,
  openDemoOutputFolder,
  renderFrameFromEngine,
  runDemoRender,
} from './server/demo.ts';
import {
  compileSceneToBoard,
  generateAllScenesStream,
  generateSingleScene,
  renderCompiledSceneFrame,
  type GeneratedScene,
} from './server/generator.ts';
import {
  cancelActiveInstall,
  runAutoInstall,
  type InstallTarget,
} from './server/installer.ts';
import {
  deleteLibraryAsset,
  getLibraryAssetFile,
  listLibraryAssets,
  saveLibraryAsset,
  updateLibraryAsset,
} from './server/library.ts';
import { appendLog, clearLogs, readLogs, sanitizeSecrets } from './server/logger.ts';
import {
  APP_ROOT,
  APP_VERSION,
  DEMO_AUDIO_PATH,
  DEMO_OUTPUT_DIR,
  TAJAWAL_FONT_PATH,
  assertInsideDir,
  ensureAppDirs,
  normalizeExecutablePath,
} from './server/paths.ts';
import {
  buildProblemReport,
  createProject,
  deleteProject,
  duplicateProject,
  ensureDemoProject,
  getProject,
  getProjectAudioFilePath,
  getProjectThumbnailPath,
  listProjects,
  probeUploadedAudioDuration,
  renameProject,
  saveProjectAudio,
  saveProjectScenes,
  saveProjectScript,
  saveProjectSegments,
  saveProjectSrtUpload,
  setProjectStage,
  undoProjectScenes,
  type ProjectStage,
} from './server/projects.ts';
import {
  consumeTestToken,
  fetchProviderModelsOnly,
  generateWithProvider,
  getActiveProviderOrThrow,
  testProviderConnection,
} from './server/providers.ts';
import type { SrtSegment } from './server/srt.ts';
import {
  buildDemoBoard,
  type AspectRatio,
  type FpsPreset,
  type ResolutionPreset,
} from './server/templates.ts';
import { inspectEnvironment, probeSingleExecutable } from './server/tools.ts';
import {
  getVaultPublicState,
  saveProviderConnection,
  setActiveProvider,
  type ProviderId,
} from './server/vault.ts';

const PORT = Number(process.env.PORT || 3000);
// Strictly bind to loopback 127.0.0.1 only per user requirement.
const BIND_HOST = '127.0.0.1';
const VALID_TOOLS = new Set<ToolKey>(['python', 'ffmpeg', 'ffprobe', 'node']);
const VALID_THEMES = new Set<ThemeKey>(['night', 'forest', 'day']);
const VALID_ASPECTS = new Set<AspectRatio>(['16:9', '9:16', '1:1']);
const VALID_RESOLUTIONS = new Set<ResolutionPreset>(['720p', '1080p']);
const VALID_FPS = new Set<FpsPreset>([24, 30]);
const VALID_STAGES = new Set<ProjectStage>(['inputs', 'animate', 'export']);
const VALID_PROVIDERS = new Set<ProviderId>(['google', 'freellm', 'nvidia']);

const activeGenControllers = new Map<string, AbortController>();

ensureAppDirs();
ensureDemoAudio();
appendLog('info', 'الخادم', `تم تشغيل سبورة v${APP_VERSION} على ${BIND_HOST}:${PORT}.`);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));

const rawAudioUpload = express.raw({ type: '*/*', limit: '100mb' });
const rawAssetUpload = express.raw({ type: '*/*', limit: '16mb' });
const rawSrtUpload = express.raw({ type: '*/*', limit: '5mb' });

function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1';
}

function parseHostnameFromHostHeader(hostHeader: string | undefined): string {
  if (!hostHeader) return '';
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function safeHeaderFilename(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  try {
    return path.basename(decodeURIComponent(raw)).slice(0, 140) || fallback;
  } catch {
    return path.basename(raw).slice(0, 140) || fallback;
  }
}

// Reject any cross-origin request from external websites while allowing strict same-origin
// (both local Windows http://127.0.0.1:3000 and same-origin preview proxy).
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'cross-site') {
    res.status(403).json({ error: 'تم رفض الطلب لأنه قادم من موقع خارجي.' });
    return;
  }

  const hostHeader = req.headers.host;
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').trim();
  const expectedHost = (forwardedHost || hostHeader || '').toLowerCase();
  const reqHostname = parseHostnameFromHostHeader(expectedHost);
  const origin = req.headers.origin;

  if (origin) {
    try {
      const originUrl = new URL(origin);
      const originHost = originUrl.host.toLowerCase();
      const sameAsHost =
        (hostHeader && originHost === hostHeader.toLowerCase()) ||
        (forwardedHost && originHost === forwardedHost.toLowerCase());
      if (!sameAsHost) {
        res.status(403).json({ error: 'تم رفض الطلب لأن مصدره لا يطابق هذا التطبيق.' });
        return;
      }
      // On direct local access (no reverse-proxy headers), enforce loopback hostname too.
      if (!forwardedProto && !forwardedHost && !isLoopbackHostname(originUrl.hostname)) {
        res.status(403).json({ error: 'الخادم المحلي يقبل الطلبات من 127.0.0.1 فقط.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'ترويسة Origin غير صالحة.' });
      return;
    }
  } else if (!forwardedProto && !forwardedHost && reqHostname && !isLoopbackHostname(reqHostname)) {
    res.status(403).json({ error: 'الخادم المحلي يقبل الطلبات على 127.0.0.1 فقط.' });
    return;
  }

  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    app: 'sabboura',
    version: APP_VERSION,
    bindHost: BIND_HOST,
    port: PORT,
    platform: process.platform,
  });
});

// Serve user-placed Tajawal-Bold.ttf locally so browser UI matches render.py typography.
app.get('/fonts/Tajawal-Bold.ttf', (_req: Request, res: Response) => {
  if (!fs.existsSync(TAJAWAL_FONT_PATH)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'font/ttf');
  res.sendFile(TAJAWAL_FONT_PATH);
});

// Preferences (theme & default video output presets saved persistently on disk)
app.get('/api/preferences', (_req: Request, res: Response) => {
  const cfg = readConfig();
  res.json({ version: APP_VERSION, theme: cfg.theme, defaults: cfg.defaults });
});

app.post('/api/preferences', (req: Request, res: Response) => {
  try {
    const theme = req.body?.theme as ThemeKey | undefined;
    const defaults = req.body?.defaults as Partial<{ aspect: AspectRatio; resolution: ResolutionPreset; fps: FpsPreset }> | undefined;

    if (theme !== undefined && !VALID_THEMES.has(theme)) {
      res.status(400).json({ error: 'الثيم المختار غير صالح.' });
      return;
    }
    const cleanDefaults: Partial<{ aspect: AspectRatio; resolution: ResolutionPreset; fps: FpsPreset }> = {};
    if (defaults) {
      if (defaults.aspect && VALID_ASPECTS.has(defaults.aspect)) cleanDefaults.aspect = defaults.aspect;
      if (defaults.resolution && VALID_RESOLUTIONS.has(defaults.resolution)) cleanDefaults.resolution = defaults.resolution;
      if (defaults.fps && VALID_FPS.has(Number(defaults.fps) as FpsPreset)) {
        cleanDefaults.fps = Number(defaults.fps) as FpsPreset;
      }
    }
    const next = savePreferences({ theme, defaults: cleanDefaults });
    res.json({ ok: true, version: APP_VERSION, theme: next.theme, defaults: next.defaults });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر حفظ الإعدادات.' });
  }
});

// Real local tool detection & capability checks (accessible inside Updates AND Settings)
app.get('/api/tools', async (_req: Request, res: Response) => {
  try {
    const report = await inspectEnvironment();
    res.json(report);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذّر فحص الأدوات المحلية.';
    appendLog('error', 'فحص الأدوات', msg);
    res.status(500).json({ error: msg });
  }
});

app.post('/api/tools/override', async (req: Request, res: Response) => {
  try {
    const tool = req.body?.tool as ToolKey;
    const rawPath = req.body?.path;
    if (!VALID_TOOLS.has(tool)) {
      res.status(400).json({ error: 'اسم الأداة غير صالح.' });
      return;
    }

    if (rawPath === null || rawPath === '') {
      saveToolOverride(tool, null);
      appendLog('info', 'فحص الأدوات', `تم إرجاع ${tool} للكشف التلقائي.`);
      const report = await inspectEnvironment();
      res.json({ ok: true, report });
      return;
    }

    if (typeof rawPath !== 'string') {
      res.status(400).json({ error: 'يجب إرسال المسار كنص صحيح.' });
      return;
    }

    const normalized = normalizeExecutablePath(rawPath);
    const probe = await probeSingleExecutable(tool, normalized);
    if (!probe.ok) {
      const msg = `تعذّر تشغيل ${tool} من المسار المحدد: ${probe.error || 'تحقق من صحة الملف.'}`;
      appendLog('warn', 'فحص الأدوات', msg);
      res.status(400).json({ error: msg });
      return;
    }

    saveToolOverride(tool, normalized);
    appendLog('info', 'فحص الأدوات', `تم حفظ مسار يدوي للأداة ${tool} (${probe.version}).`);
    const report = await inspectEnvironment();
    res.json({ ok: true, savedPath: normalized, version: probe.version, report });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذّر حفظ مسار الأداة.';
    appendLog('error', 'فحص الأدوات', msg);
    res.status(400).json({ error: msg });
  }
});

// Real streaming auto-installer (Python, Python venv packages, FFmpeg/FFprobe, Tajawal-Bold.ttf)
const VALID_INSTALL_TARGETS = new Set<InstallTarget>(['all', 'python', 'pythonPackages', 'ffmpeg', 'font']);
app.get('/api/tools/install-stream', async (req: Request, res: Response) => {
  const rawTarget = String(req.query.target || 'all') as InstallTarget;
  const target: InstallTarget = VALID_INSTALL_TARGETS.has(rawTarget) ? rawTarget : 'all';

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let closed = false;
  req.on('close', () => {
    closed = true;
  });

  const send = (payload: unknown) => {
    if (!closed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  await runAutoInstall(target, send);
  if (!res.writableEnded) {
    res.end();
  }
});

app.post('/api/tools/install-cancel', (_req: Request, res: Response) => {
  const cancelled = cancelActiveInstall();
  res.json({ ok: true, cancelled });
});

// =========================================================================
// AI Providers & Encrypted Key Vault (NEVER returns full API keys!)
// =========================================================================
app.get('/api/providers', (_req: Request, res: Response) => {
  try {
    res.json(getVaultPublicState());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذّر قراءة إعدادات المزودين.' });
  }
});

app.post('/api/providers/models', async (req: Request, res: Response) => {
  try {
    const provider = req.body?.provider as ProviderId;
    if (!VALID_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'المزود غير صالح.' });
      return;
    }
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined;
    const baseUrl = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : undefined;
    const useSavedKey = Boolean(req.body?.useSavedKey);

    const models = await fetchProviderModelsOnly({ provider, apiKey, baseUrl, useSavedKey });
    res.json({ ok: true, models });
  } catch (err) {
    const msg = sanitizeSecrets(err instanceof Error ? err.message : 'تعذّر جلب قائمة الموديلات.');
    res.status(400).json({ error: msg });
  }
});

app.post('/api/providers/test', async (req: Request, res: Response) => {
  try {
    const provider = req.body?.provider as ProviderId;
    if (!VALID_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'المزود غير صالح.' });
      return;
    }
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined;
    const baseUrl = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : undefined;
    const selectedModel = typeof req.body?.selectedModel === 'string' ? req.body.selectedModel : null;
    const useSavedKey = Boolean(req.body?.useSavedKey);

    const result = await testProviderConnection({ provider, apiKey, baseUrl, selectedModel, useSavedKey });
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    const msg = sanitizeSecrets(err instanceof Error ? err.message : 'فشل اختبار الاتصال.');
    res.status(400).json({ ok: false, error: msg });
  }
});

app.post('/api/providers/save', async (req: Request, res: Response) => {
  try {
    const provider = req.body?.provider as ProviderId;
    const testToken = typeof req.body?.testToken === 'string' ? req.body.testToken : '';
    if (!VALID_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'المزود غير صالح.' });
      return;
    }

    const tokenCheck = consumeTestToken(testToken, provider);
    if (!tokenCheck.valid) {
      res.status(400).json({ error: 'اضغط «اختبار الاتصال» بنجاح أولاً قبل حفظ الاتصال.' });
      return;
    }

    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined;
    const keepExistingKey = Boolean(req.body?.keepExistingKey);
    const baseUrl = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : undefined;
    const selectedModel = typeof req.body?.selectedModel === 'string' ? req.body.selectedModel : tokenCheck.selectedModel || null;

    await saveProviderConnection({
      id: provider,
      apiKey,
      keepExistingKey,
      baseUrl,
      selectedModel: provider === 'nvidia' ? selectedModel : null,
      autoSelectedModel: provider !== 'nvidia' ? tokenCheck.selectedModel || null : null,
      supportsVision: tokenCheck.supportsVision,
    });
    appendLog('info', 'المزودون', `تم حفظ اتصال ${provider} مشفّراً بنجاح.`);
    res.json({ ok: true, state: getVaultPublicState() });
  } catch (err) {
    const msg = sanitizeSecrets(err instanceof Error ? err.message : 'تعذّر حفظ الاتصال.');
    appendLog('error', 'المزودون', msg);
    res.status(400).json({ error: msg });
  }
});

app.post('/api/providers/active', (req: Request, res: Response) => {
  try {
    const provider = req.body?.provider as ProviderId;
    if (!VALID_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'المزود غير صالح.' });
      return;
    }
    setActiveProvider(provider);
    appendLog('info', 'المزودون', `تم اختيار ${provider} كمزود نشط.`);
    res.json({ ok: true, state: getVaultPublicState() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر تفعيل المزود.' });
  }
});

// =========================================================================
// Shared Asset Library (SVG / PNG / JPG)
// =========================================================================
app.get('/api/library', (_req: Request, res: Response) => {
  res.json({ assets: listLibraryAssets() });
});

app.post('/api/library', rawAssetUpload, (req: Request, res: Response) => {
  try {
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const originalName = safeHeaderFilename(req.headers['x-file-name'] as string | undefined, 'asset.png');
    const customName = safeHeaderFilename(req.headers['x-asset-name'] as string | undefined, '');
    const customDesc = req.headers['x-asset-desc']
      ? decodeURIComponent(String(req.headers['x-asset-desc']))
      : '';
    const customKeywords = req.headers['x-asset-keywords']
      ? decodeURIComponent(String(req.headers['x-asset-keywords']))
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    const asset = saveLibraryAsset({
      originalName,
      buffer: buf,
      name: customName || undefined,
      description: customDesc || undefined,
      keywords: customKeywords,
    });
    res.status(201).json({ ok: true, asset });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر رفع الصورة للمكتبة.' });
  }
});

app.get('/api/library/:id/file', (req: Request, res: Response) => {
  const found = getLibraryAssetFile(String(req.params.id));
  if (!found) {
    res.status(404).end();
    return;
  }
  const mime = found.asset.ext === 'svg' ? 'image/svg+xml' : found.asset.ext === 'jpg' ? 'image/jpeg' : 'image/png';
  res.setHeader('Content-Type', mime);
  res.sendFile(found.filePath);
});

app.patch('/api/library/:id', (req: Request, res: Response) => {
  try {
    const asset = updateLibraryAsset(String(req.params.id), {
      name: req.body?.name,
      description: req.body?.description,
      keywords: req.body?.keywords,
    });
    res.json({ ok: true, asset });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر تعديل بيانات الصورة.' });
  }
});

app.delete('/api/library/:id', (req: Request, res: Response) => {
  try {
    deleteLibraryAsset(String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر حذف الصورة.' });
  }
});

app.post('/api/library/:id/tag', async (req: Request, res: Response) => {
  try {
    const found = getLibraryAssetFile(String(req.params.id));
    if (!found) {
      res.status(404).json({ error: 'الصورة غير موجودة.' });
      return;
    }
    if (found.asset.ext === 'svg') {
      res.status(400).json({ error: 'الوسم التلقائي متاح لصور PNG وJPG فقط. يمكنك كتابة الوصف يدوياً.' });
      return;
    }
    const provider = getActiveProviderOrThrow();
    const vault = getVaultPublicState();
    if (!vault.providers[provider].supportsVision) {
      res.status(400).json({ error: 'الموديل النشط حالياً لا يدعم قراءة الصور. اكتب الاسم والوصف يدوياً أو اختر موديلاً يدعم الرؤية.' });
      return;
    }
    const b64 = fs.readFileSync(found.filePath).toString('base64');
    const raw = await generateWithProvider({
      provider,
      prompt: 'صف هذه الصورة لاستخدامها في فيديو سبورة تعليمي. أعد JSON فقط بهذا الشكل: {"name":"اسم عربي قصير","description":"وصف من جملة واحدة","keywords":["كلمة1","كلمة2","كلمة3"]}',
      imageBase64Png: b64,
      jsonMode: provider === 'google',
      maxTokens: 200,
    });
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('لم يُرجع الموديل وسماً صالحاً.');
    const parsed = JSON.parse(m[0]) as { name?: string; description?: string; keywords?: string[] };
    const updated = updateLibraryAsset(found.asset.id, {
      name: parsed.name,
      description: parsed.description,
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords : undefined,
    });
    res.json({ ok: true, asset: updated });
  } catch (err) {
    res.status(400).json({ error: sanitizeSecrets(err instanceof Error ? err.message : 'تعذّر توليد الوسم التلقائي.') });
  }
});

// =========================================================================
// Projects CRUD & Phase 2/3 Inputs, Generation, Edit, Undo, render.py Preview
// =========================================================================
app.get('/api/projects', (_req: Request, res: Response) => {
  try {
    res.json({ version: APP_VERSION, projects: listProjects() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذّر قراءة قائمة المشاريع.' });
  }
});

app.post('/api/projects', (req: Request, res: Response) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    const project = createProject(name);
    res.status(201).json({ ok: true, project });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر إنشاء المشروع.' });
  }
});

app.post('/api/projects/demo', (_req: Request, res: Response) => {
  try {
    const project = ensureDemoProject();
    res.json({ ok: true, project });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذّر فتح المشروع التجريبي.' });
  }
});

app.get('/api/projects/:id', (req: Request, res: Response) => {
  try {
    const project = getProject(String(req.params.id));
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود.' });
      return;
    }
    res.json({ project });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'معرّف المشروع غير صالح.' });
  }
});

app.patch('/api/projects/:id', (req: Request, res: Response) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    const project = renameProject(String(req.params.id), name);
    res.json({ ok: true, project });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر إعادة تسمية المشروع.' });
  }
});

app.patch('/api/projects/:id/stage', (req: Request, res: Response) => {
  try {
    const stage = req.body?.stage as ProjectStage;
    if (!VALID_STAGES.has(stage)) {
      res.status(400).json({ error: 'الخطوة المختارة غير صالحة.' });
      return;
    }
    const project = setProjectStage(String(req.params.id), stage);
    res.json({ ok: true, project });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر تغيير الخطوة.' });
  }
});

app.patch('/api/projects/:id/script', (req: Request, res: Response) => {
  try {
    const script = typeof req.body?.script === 'string' ? req.body.script : '';
    const project = saveProjectScript(String(req.params.id), script);
    res.json({ ok: true, project });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر حفظ النص المكتوب.' });
  }
});

app.post('/api/projects/:id/upload-audio', rawAudioUpload, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const project = getProject(id);
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود.' });
      return;
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const fileName = safeHeaderFilename(req.headers['x-file-name'] as string | undefined, 'audio.wav');
    const mime = String(req.headers['x-file-mime'] || '');

    // Save first, then probe real duration via FFprobe if available.
    let updated = saveProjectAudio(id, fileName, buf, mime, null);
    const env = await inspectEnvironment();
    if (env.tools.ffprobe.ok && env.tools.ffprobe.path) {
      const audioInfo = getProjectAudioFilePath(id);
      if (audioInfo) {
        const dur = await probeUploadedAudioDuration(env.tools.ffprobe.path, audioInfo.filePath);
        if (dur !== null) {
          updated = saveProjectAudio(id, fileName, buf, mime, dur);
        }
      }
    }
    res.json({ ok: true, project: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذّر رفع ملف الصوت.';
    appendLog('error', 'المدخلات', msg);
    res.status(400).json({ error: msg });
  }
});

app.get('/api/projects/:id/audio', (req: Request, res: Response) => {
  try {
    const found = getProjectAudioFilePath(String(req.params.id));
    if (!found) {
      res.status(404).end();
      return;
    }
    const stat = fs.statSync(found.filePath);
    const total = stat.size;
    const range = req.headers.range;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', found.mime || 'audio/mpeg');

    if (range) {
      const m = range.match(/bytes=(\d*)-(\d*)/);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
        if (start >= total || start > end) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(found.filePath, { start, end }).pipe(res);
        return;
      }
    }

    res.setHeader('Content-Length', String(total));
    fs.createReadStream(found.filePath).pipe(res);
  } catch {
    res.status(404).end();
  }
});

app.post('/api/projects/:id/upload-srt', (req: Request, res: Response, next: NextFunction) => {
  // If JSON was already parsed by express.json, handle immediately; otherwise read raw buffer.
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (ct.includes('application/json')) {
    try {
      const id = String(req.params.id);
      const fileName = typeof req.body?.fileName === 'string' ? path.basename(req.body.fileName) : 'subtitles.srt';
      const text = typeof req.body?.text === 'string' ? req.body.text : '';
      const updated = saveProjectSrtUpload(id, fileName, Buffer.from(text, 'utf8'));
      res.json({ ok: true, project: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر قراءة ملف SRT.' });
    }
    return;
  }
  next();
}, rawSrtUpload, (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const fileName = safeHeaderFilename(req.headers['x-file-name'] as string | undefined, 'subtitles.srt');
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const updated = saveProjectSrtUpload(id, fileName, buf);
    res.json({ ok: true, project: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر رفع ملف SRT.' });
  }
});

app.patch('/api/projects/:id/segments', (req: Request, res: Response) => {
  try {
    const segments = Array.isArray(req.body?.segments) ? (req.body.segments as SrtSegment[]) : null;
    if (!segments) {
      res.status(400).json({ error: 'بيانات المقاطع غير صالحة.' });
      return;
    }
    const updated = saveProjectSegments(String(req.params.id), segments);
    res.json({ ok: true, project: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر حفظ المقاطع.' });
  }
});

// Phase 3: SSE streaming AI scene generation (saves each scene immediately + resume)
app.get('/api/projects/:id/generate-stream', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const project = getProject(id);

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (payload: unknown) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  if (!project) {
    send({ type: 'error', message: 'المشروع غير موجود.' });
    res.end();
    return;
  }
  if (project.srt.segments.length === 0) {
    send({ type: 'error', message: 'ارفع ملف SRT أو أضف مقاطع في خطوة «المدخلات» أولاً.' });
    res.end();
    return;
  }

  try {
    getActiveProviderOrThrow();
  } catch (err) {
    send({ type: 'error', message: err instanceof Error ? err.message : 'لا يوجد مزود API نشط.' });
    res.end();
    return;
  }

  const prevCtrl = activeGenControllers.get(id);
  if (prevCtrl) prevCtrl.abort();
  const controller = new AbortController();
  activeGenControllers.set(id, controller);

  req.on('close', () => {
    controller.abort();
    if (activeGenControllers.get(id) === controller) activeGenControllers.delete(id);
  });

  const restart = req.query.restart === '1';
  const existingScenes = restart ? [] : project.scenes;

  send({ type: 'start', message: 'جارٍ توليد المشاهد عبر المزود النشط...' });
  const collected: GeneratedScene[] = [];

  try {
    await generateAllScenesStream({
      segments: project.srt.segments,
      existingScenes,
      aspect: project.defaults.aspect,
      resolution: project.defaults.resolution,
      fps: project.defaults.fps,
      signal: controller.signal,
      onScene: (scene, index, total) => {
        const idx = collected.findIndex((s) => s.index === scene.index);
        if (idx >= 0) collected[idx] = scene;
        else collected.push(scene);
        // Merge with any later existing scenes so partial resume never discards them.
        const merged = [...collected];
        for (const old of existingScenes) {
          if (!merged.some((m) => m.segmentIndices.join(',') === old.segmentIndices.join(','))) {
            merged.push(old);
          }
        }
        merged.sort((a, b) => a.startSec - b.startSec);
        saveProjectScenes(id, merged, index === 1);
        send({ type: 'scene', scene, index, total });
      },
    });
    if (controller.signal.aborted) {
      send({ type: 'cancelled', message: 'تم إيقاف التوليد وحفظ المشاهد المكتملة.' });
    } else {
      send({ type: 'done', message: `اكتمل توليد ${collected.length} مشهد بنجاح.`, total: collected.length });
    }
  } catch (err) {
    const msg = sanitizeSecrets(err instanceof Error ? err.message : 'فشل توليد المشاهد.');
    appendLog('error', 'التوليد', msg);
    send({ type: 'error', message: msg });
  } finally {
    if (activeGenControllers.get(id) === controller) activeGenControllers.delete(id);
    if (!res.writableEnded) res.end();
  }
});

app.post('/api/projects/:id/generate-cancel', (req: Request, res: Response) => {
  const id = String(req.params.id);
  const ctrl = activeGenControllers.get(id);
  if (ctrl) {
    ctrl.abort();
    activeGenControllers.delete(id);
    appendLog('warn', 'التوليد', `طلب المستخدم إيقاف توليد مشروع ${id}.`);
    res.json({ ok: true, cancelled: true });
    return;
  }
  res.json({ ok: true, cancelled: false });
});

app.post('/api/projects/:id/scenes/:sceneId/refine', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const sceneId = String(req.params.sceneId);
    const refineRequest = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!refineRequest) {
      res.status(400).json({ error: 'اكتب طلب التعديل على المشهد.' });
      return;
    }
    const project = getProject(id);
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود.' });
      return;
    }
    const idx = project.scenes.findIndex((s) => s.id === sceneId);
    if (idx === -1) {
      res.status(404).json({ error: 'المشهد غير موجود.' });
      return;
    }
    const current = project.scenes[idx];
    const sceneSegments = project.srt.segments.filter((s) => current.segmentIndices.includes(s.index));
    const refined = await generateSingleScene({
      sceneIndex: current.index,
      sceneSegments: sceneSegments.length > 0 ? sceneSegments : project.srt.segments.slice(0, 2),
      allSegments: project.srt.segments,
      aspect: project.defaults.aspect,
      resolution: project.defaults.resolution,
      fps: project.defaults.fps,
      refineRequest,
      previousScene: current,
    });
    refined.id = current.id;
    const nextScenes = [...project.scenes];
    nextScenes[idx] = refined;
    const updated = saveProjectScenes(id, nextScenes, true);
    appendLog('info', 'التوليد', `تم تعديل المشهد ${current.index} بناءً على طلب المستخدم.`);
    res.json({ ok: true, project: updated, scene: refined });
  } catch (err) {
    res.status(400).json({ error: sanitizeSecrets(err instanceof Error ? err.message : 'تعذّر تعديل المشهد.') });
  }
});

app.patch('/api/projects/:id/scenes', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const project = getProject(id);
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود.' });
      return;
    }
    const scenesInput = Array.isArray(req.body?.scenes) ? (req.body.scenes as GeneratedScene[]) : null;
    if (!scenesInput) {
      res.status(400).json({ error: 'بيانات المشاهد غير صالحة.' });
      return;
    }
    // Re-run code-based compile/safety check on every edited scene.
    const checked = scenesInput.map((sc) => {
      const compiled = compileSceneToBoard(sc, project.defaults.aspect, project.defaults.resolution, project.defaults.fps);
      return { ...sc, reviewIssues: compiled.issues };
    });
    const updated = saveProjectScenes(id, checked, true);
    res.json({ ok: true, project: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر حفظ تعديلات المشاهد.' });
  }
});

app.post('/api/projects/:id/undo', (req: Request, res: Response) => {
  try {
    const updated = undoProjectScenes(String(req.params.id));
    res.json({ ok: true, project: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر التراجع عن آخر تعديل.' });
  }
});

// Preview STRICTLY from render.py — NO browser drawing engine!
app.get('/api/projects/:id/scenes/:sceneId/frame', async (req: Request, res: Response) => {
  try {
    const project = getProject(String(req.params.id));
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود.' });
      return;
    }
    const scene = project.scenes.find((s) => s.id === String(req.params.sceneId));
    if (!scene) {
      res.status(404).json({ error: 'المشهد غير موجود.' });
      return;
    }
    const fullRes = req.query.fullRes === '1' || req.query.fullRes === 'true';
    const time = Number(req.query.time ?? Math.max(0.5, (scene.endSec - scene.startSec) * 0.75));
    const started = Date.now();
    const compiled = compileSceneToBoard(scene, project.defaults.aspect, project.defaults.resolution, project.defaults.fps);
    const png = await renderCompiledSceneFrame(compiled.board, time, fullRes);

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Render-Ms', String(Date.now() - started));
    res.setHeader('X-Render-FullRes', fullRes ? '1' : '0');
    res.setHeader('X-Render-Width', String(compiled.board.width));
    res.setHeader('X-Render-Height', String(compiled.board.height));
    res.send(png);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذّر رسم إطار المعاينة عبر render.py.';
    res.status(400).json({ error: msg });
  }
});

app.post('/api/projects/:id/duplicate', (req: Request, res: Response) => {
  try {
    const project = duplicateProject(String(req.params.id));
    res.status(201).json({ ok: true, project });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر نسخ المشروع.' });
  }
});

app.delete('/api/projects/:id', (req: Request, res: Response) => {
  try {
    deleteProject(String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر حذف المشروع.' });
  }
});

app.get('/api/projects/:id/thumbnail', (req: Request, res: Response) => {
  try {
    const thumb = getProjectThumbnailPath(String(req.params.id));
    if (!thumb) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.sendFile(thumb);
  } catch {
    res.status(404).end();
  }
});

// Real Logs & Sanitized Problem Report
app.get('/api/logs', (_req: Request, res: Response) => {
  res.json({ logs: readLogs(200) });
});

app.delete('/api/logs', (_req: Request, res: Response) => {
  clearLogs();
  res.json({ ok: true, logs: readLogs(200) });
});

app.get('/api/report', async (_req: Request, res: Response) => {
  try {
    const env = await inspectEnvironment();
    const reportText = buildProblemReport(env);
    res.json({ ok: true, version: APP_VERSION, reportText });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذّر توليد تقرير المشكلة.' });
  }
});

// Demo board & real render.py preview / export routes
app.get('/api/demo/board', (req: Request, res: Response) => {
  const aspect = (VALID_ASPECTS.has(req.query.aspect as AspectRatio) ? req.query.aspect : '16:9') as AspectRatio;
  const resolution = (VALID_RESOLUTIONS.has(req.query.resolution as ResolutionPreset) ? req.query.resolution : '720p') as ResolutionPreset;
  const fpsNum = Number(req.query.fps || 24) as FpsPreset;
  const fps = (VALID_FPS.has(fpsNum) ? fpsNum : 24) as FpsPreset;

  const built = buildDemoBoard(aspect, resolution, fps);
  res.json({
    ...built,
    audioUrl: '/api/demo/audio',
    previewNote: 'المعاينة تُولَّد مباشرة من محرك render.py بدقة منخفضة للسرعة، ويمكنك طلب الدقة الكاملة للمشهد الحالي.',
  });
});

app.get('/api/demo/safety-all', (_req: Request, res: Response) => {
  const aspects: AspectRatio[] = ['16:9', '9:16', '1:1'];
  const results = aspects.map((aspect) => {
    const built = buildDemoBoard(aspect, '1080p', 24);
    return {
      aspect,
      width: built.board.width,
      height: built.board.height,
      safety: built.safety,
      eventCount: built.board.events.length,
    };
  });
  res.json({ ok: results.every((r) => r.safety.ok), results });
});

app.get('/api/demo/audio', (_req: Request, res: Response) => {
  const audioPath = ensureDemoAudio();
  res.setHeader('Content-Type', 'audio/wav');
  res.sendFile(audioPath || DEMO_AUDIO_PATH);
});

app.get('/api/demo/frame', async (req: Request, res: Response) => {
  try {
    const aspect = (VALID_ASPECTS.has(req.query.aspect as AspectRatio) ? req.query.aspect : '16:9') as AspectRatio;
    const resolution = (VALID_RESOLUTIONS.has(req.query.resolution as ResolutionPreset) ? req.query.resolution : '720p') as ResolutionPreset;
    const fpsNum = Number(req.query.fps || 24) as FpsPreset;
    const fps = (VALID_FPS.has(fpsNum) ? fpsNum : 24) as FpsPreset;
    const time = Number(req.query.time ?? 4.8);
    const fullRes = req.query.fullRes === '1' || req.query.fullRes === 'true';

    const rendered = await renderFrameFromEngine({ aspect, resolution, fps, time, fullRes });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Render-Width', String(rendered.width));
    res.setHeader('X-Render-Height', String(rendered.height));
    res.setHeader('X-Render-Ms', String(rendered.renderMs));
    res.setHeader('X-Render-FullRes', rendered.fullRes ? '1' : '0');
    res.send(rendered.pngBuffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذّر رسم إطار المعاينة عبر render.py.';
    appendLog('error', 'معاينة render.py', msg);
    res.status(400).json({ error: msg });
  }
});

app.get('/api/demo/render-stream', async (req: Request, res: Response) => {
  const aspect = (VALID_ASPECTS.has(req.query.aspect as AspectRatio) ? req.query.aspect : '16:9') as AspectRatio;
  const resolution = (VALID_RESOLUTIONS.has(req.query.resolution as ResolutionPreset) ? req.query.resolution : '720p') as ResolutionPreset;
  const fpsNum = Number(req.query.fps || 24) as FpsPreset;
  const fps = (VALID_FPS.has(fpsNum) ? fpsNum : 24) as FpsPreset;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let closed = false;
  req.on('close', () => {
    closed = true;
    cancelActiveDemoRender();
  });

  const send = (payload: unknown) => {
    if (!closed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  await runDemoRender({ aspect, resolution, fps }, send);
  if (!res.writableEnded) {
    res.end();
  }
});

app.post('/api/demo/render-cancel', (_req: Request, res: Response) => {
  const cancelled = cancelActiveDemoRender();
  if (cancelled) appendLog('warn', 'التصدير', 'طلب المستخدم إلغاء تصدير الفيديو التجريبي.');
  res.json({ ok: true, cancelled });
});

app.get('/api/demo/output/:fileName', (req: Request, res: Response) => {
  try {
    const safeName = path.basename(String(req.params.fileName || ''));
    if (!safeName.toLowerCase().endsWith('.mp4')) {
      res.status(400).json({ error: 'اسم الملف غير صالح.' });
      return;
    }
    const resolved = assertInsideDir(path.join(DEMO_OUTPUT_DIR, safeName), DEMO_OUTPUT_DIR);
    if (!fs.existsSync(resolved)) {
      res.status(404).json({ error: 'الملف غير موجود.' });
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.sendFile(resolved);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذّر قراءة ملف الفيديو.' });
  }
});

app.get('/api/demo/outputs', (_req: Request, res: Response) => {
  ensureAppDirs();
  const files = fs
    .readdirSync(DEMO_OUTPUT_DIR)
    .filter((f) => f.toLowerCase().endsWith('.mp4'))
    .map((name) => {
      const stat = fs.statSync(path.join(DEMO_OUTPUT_DIR, name));
      return {
        fileName: name,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        url: `/api/demo/output/${encodeURIComponent(name)}`,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ outputDir: DEMO_OUTPUT_DIR, files });
});

app.post('/api/demo/open-folder', async (req: Request, res: Response) => {
  try {
    const fileName = typeof req.body?.fileName === 'string' ? path.basename(req.body.fileName) : undefined;
    await openDemoOutputFolder(fileName);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'تعذّر فتح مجلد الحفظ.',
    });
  }
});

async function start() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(APP_ROOT, 'dist', 'index.html'));

  if (isProd) {
    const distDir = path.join(APP_ROOT, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      root: APP_ROOT,
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, BIND_HOST, () => {
    console.log(`سبورة تعمل محلياً على: http://${BIND_HOST}:${PORT}`);
  });
}

start().catch((err) => {
  console.error('تعذّر تشغيل خادم سبورة:', err);
  process.exit(1);
});
