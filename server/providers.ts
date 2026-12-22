import crypto from 'node:crypto';
import { appendLog, sanitizeSecrets } from './logger.ts';
import { getDecryptedProviderConfig, getVaultPublicState, type ProviderId } from './vault.ts';

export interface ModelInfo {
  id: string;
  displayName?: string;
  supportsVision?: boolean;
}

export interface ProviderTestResult {
  ok: boolean;
  provider: ProviderId;
  selectedModel: string | null;
  models: ModelInfo[];
  supportsVision: boolean;
  testToken?: string;
  message: string;
  error?: string;
}

// Short-lived in-memory proof tokens so "حفظ الاتصال" works ONLY after a REAL successful test!
const verifiedTestTokens = new Map<
  string,
  { provider: ProviderId; selectedModel: string | null; supportsVision: boolean; baseUrl?: string; expiresAt: number }
>();

export function consumeTestToken(token: string, provider: ProviderId): {
  valid: boolean;
  selectedModel?: string | null;
  supportsVision?: boolean;
} {
  const rec = verifiedTestTokens.get(token);
  if (!rec || rec.provider !== provider || Date.now() > rec.expiresAt) {
    return { valid: false };
  }
  verifiedTestTokens.delete(token);
  return {
    valid: true,
    selectedModel: rec.selectedModel,
    supportsVision: rec.supportsVision,
  };
}

function validateBaseUrl(rawUrl: string, allowLoopback: boolean): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('أدخل رابط Base URL.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('صيغة الرابط غير صحيحة. يجب أن يبدأ بـ http:// أو https://');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('الرابط يجب أن يستخدم http:// أو https:// فقط.');
  }
  const host = parsed.hostname.toLowerCase();
  // Always block cloud metadata endpoints.
  if (host === '169.254.169.254' || host === 'metadata.google.internal' || host.startsWith('169.254.')) {
    throw new Error('هذا العنوان محجوب لأسباب أمنية.');
  }
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (isLoopback && !allowLoopback) {
    throw new Error('العنوان المحلي مسموح لمزود FreeLLM فقط.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function friendlyHttpError(status: number, bodyText: string): string {
  const low = bodyText.toLowerCase();
  if (status === 401 || status === 403 || low.includes('api_key_invalid') || low.includes('api key not valid') || low.includes('unauthorized')) {
    return 'مفتاح الـ API غير صحيح أو لا يملك صلاحية الوصول.';
  }
  if (status === 404) {
    return 'الرابط أو الموديل غير موجود (404). تحقق من Base URL واسم الموديل.';
  }
  if (status === 429 || low.includes('quota') || low.includes('rate limit') || low.includes('resource_exhausted')) {
    return 'الحصة (Quota) انتهت أو تم تجاوز حد الطلبات. جرّب لاحقاً أو استخدم مزوداً آخر.';
  }
  if (status >= 500) {
    return `خادم المزود يعاني من مشكلة مؤقتة (${status}).`;
  }
  return `رفض المزود الطلب (${status}): ${sanitizeSecrets(bodyText).slice(0, 180)}`;
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs = 20000): Promise<{ status: number; ok: boolean; text: string; json: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-JSON response
    }
    return { status: res.status, ok: res.ok, text, json };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('انتهت مهلة الاتصال بالمزود. تحقق من سرعة الإنترنت أو حالة الخادم.');
    }
    throw new Error('تعذّر الاتصال بالمزود. تأكد من الإنترنت أو من تشغيل الخادم المحلي (FreeLLM).');
  } finally {
    clearTimeout(timer);
  }
}

// Dynamic Google AI Studio model selector — ZERO hardcoded model names in code!
function scoreGoogleModel(name: string, displayName: string): number {
  const s = `${name} ${displayName}`.toLowerCase();
  // Exclude non-text-generation specialized models dynamically from metadata/naming.
  if (/(embedding|imagen|veo|tts|audio|live|whisper|aqa|bisect|robotics|learnlm|computer)/.test(s)) {
    return -1000;
  }
  let score = 10;
  if (s.includes('flash')) score += 50;
  if (s.includes('lite')) score -= 10;
  if (s.includes('pro')) score += 30;
  if (s.includes('latest')) score += 15;
  if (s.includes('preview') || s.includes('exp')) score -= 5;
  // Prefer higher numeric generation version parsed dynamically from the model id itself.
  const verMatch = name.match(/(\d+(?:\.\d+)?)/);
  if (verMatch) score += Math.min(25, Number(verMatch[1]) * 6);
  return score;
}

export async function listGoogleModels(apiKey: string): Promise<ModelInfo[]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
  const res = await fetchJsonWithTimeout(url, { method: 'GET' });
  if (!res.ok) {
    throw new Error(friendlyHttpError(res.status, res.text));
  }
  const data = res.json as {
    models?: Array<{
      name?: string;
      displayName?: string;
      supportedGenerationMethods?: string[];
    }>;
  };
  const models: Array<ModelInfo & { score: number }> = [];
  for (const m of data?.models || []) {
    if (!m.name || !m.supportedGenerationMethods?.includes('generateContent')) continue;
    const shortId = m.name.replace(/^models\//, '');
    const score = scoreGoogleModel(shortId, m.displayName || '');
    if (score < 0) continue;
    models.push({
      id: shortId,
      displayName: m.displayName || shortId,
      supportsVision: true, // standard multimodal generateContent models accept inlineData images
      score,
    });
  }
  models.sort((a, b) => b.score - a.score);
  return models.map(({ score: _s, ...rest }) => rest);
}

export async function listOpenAICompatibleModels(baseUrl: string, apiKey: string | null): Promise<ModelInfo[]> {
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetchJsonWithTimeout(`${baseUrl}/models`, { method: 'GET', headers });
  if (!res.ok) {
    throw new Error(friendlyHttpError(res.status, res.text));
  }
  const data = res.json as { data?: Array<{ id?: string }> };
  const list = (data?.data || [])
    .filter((m) => typeof m.id === 'string' && m.id.trim().length > 0)
    .map((m) => {
      const id = m.id!.trim();
      const supportsVision = /(vision|vl|multimodal|gpt-4o|claude|gemini|pixtral|llava|neva|llama-3\.2-.*-vision)/i.test(id);
      return { id, displayName: id, supportsVision };
    });
  return list;
}

function pickDefaultOpenAIModel(models: ModelInfo[]): ModelInfo | null {
  if (models.length === 0) return null;
  const preferred = models.find((m) => /(instruct|chat|flash|turbo|mini|llama|qwen|mistral)/i.test(m.id));
  return preferred || models[0];
}

export async function generateWithProvider(options: {
  provider: ProviderId;
  prompt: string;
  systemPrompt?: string;
  apiKey?: string | null;
  baseUrl?: string;
  model?: string | null;
  imageBase64Png?: string;
  jsonMode?: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const stored =
    options.apiKey !== undefined
      ? {
          apiKey: options.apiKey,
          baseUrl: options.baseUrl || (options.provider === 'nvidia' ? 'https://integrate.api.nvidia.com/v1' : ''),
          model: options.model || null,
        }
      : await getDecryptedProviderConfig(options.provider);

  if (options.provider === 'google') {
    if (!stored.apiKey) throw new Error('أدخل مفتاح Google AI Studio.');
    let model = stored.model;
    if (!model) {
      const models = await listGoogleModels(stored.apiKey);
      if (models.length === 0) throw new Error('لم يُرجع مفتاح Google AI Studio أي موديلات متاحة للتوليد.');
      model = models[0].id;
    }

    const parts: Array<Record<string, unknown>> = [{ text: options.prompt }];
    if (options.imageBase64Png) {
      parts.push({ inlineData: { mimeType: 'image/png', data: options.imageBase64Png } });
    }

    const body: Record<string, unknown> = {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: options.maxTokens ?? 2048,
        ...(options.jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    };
    if (options.systemPrompt) {
      body.systemInstruction = { parts: [{ text: options.systemPrompt }] };
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(stored.apiKey)}`;
    const res = await fetchJsonWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: options.signal,
      },
      60000
    );
    if (!res.ok) throw new Error(friendlyHttpError(res.status, res.text));
    const data = res.json as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    if (!text.trim()) throw new Error('أرجع المزود رداً فارغاً.');
    return text.trim();
  }

  // OpenAI-compatible path: FreeLLM & NVIDIA
  const baseUrl = validateBaseUrl(stored.baseUrl, options.provider === 'freellm');
  let model = stored.model;
  if (!model) {
    const models = await listOpenAICompatibleModels(baseUrl, stored.apiKey);
    const chosen = pickDefaultOpenAIModel(models);
    if (!chosen) throw new Error('لم يُرجع المزود أي موديلات متاحة من /models.');
    model = chosen.id;
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (stored.apiKey) headers.Authorization = `Bearer ${stored.apiKey}`;

  const messages: Array<Record<string, unknown>> = [];
  if (options.systemPrompt) {
    messages.push({ role: 'system', content: options.systemPrompt });
  }
  if (options.imageBase64Png) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: options.prompt },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${options.imageBase64Png}` } },
      ],
    });
  } else {
    messages.push({ role: 'user', content: options.prompt });
  }

  const payload: Record<string, unknown> = {
    model,
    messages,
    temperature: 0.3,
    max_tokens: options.maxTokens ?? 2048,
  };

  const res = await fetchJsonWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: options.signal,
    },
    60000
  );
  if (!res.ok) throw new Error(friendlyHttpError(res.status, res.text));
  const data = res.json as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }> | null;
        reasoning_content?: string | null;
      };
    }>;
  };
  const msg = data?.choices?.[0]?.message;
  let text = '';
  if (typeof msg?.content === 'string') {
    text = msg.content;
  } else if (Array.isArray(msg?.content)) {
    text = msg.content.map((part) => part?.text || '').join('');
  }
  if (!text.trim() && typeof msg?.reasoning_content === 'string') {
    text = msg.reasoning_content;
  }
  if (!text.trim()) throw new Error('أرجع المزود رداً فارغاً.');
  return text.trim();
}

export async function testProviderConnection(options: {
  provider: ProviderId;
  apiKey?: string;
  useSavedKey?: boolean;
  baseUrl?: string;
  selectedModel?: string | null;
}): Promise<ProviderTestResult> {
  try {
    let apiKey: string | null = options.apiKey?.trim() || null;
    let baseUrl = options.baseUrl?.trim() || (options.provider === 'nvidia' ? 'https://integrate.api.nvidia.com/v1' : '');

    if (!apiKey && options.useSavedKey) {
      const saved = await getDecryptedProviderConfig(options.provider);
      apiKey = saved.apiKey;
      if (!baseUrl) baseUrl = saved.baseUrl;
    }

    let models: ModelInfo[] = [];
    let chosenModel: ModelInfo | null = null;

    if (options.provider === 'google') {
      if (!apiKey) {
        return { ok: false, provider: 'google', selectedModel: null, models: [], supportsVision: false, message: '', error: 'أدخل مفتاح Google AI Studio أولاً.' };
      }
      models = await listGoogleModels(apiKey);
      if (models.length === 0) {
        return { ok: false, provider: 'google', selectedModel: null, models: [], supportsVision: false, message: '', error: 'لا توجد موديلات توليد متاحة لهذا المفتاح.' };
      }
      chosenModel = models[0]; // Automatic selection, zero hardcoded names!
    } else {
      const cleanUrl = validateBaseUrl(baseUrl, options.provider === 'freellm');
      baseUrl = cleanUrl;
      if (options.provider === 'nvidia' && !apiKey) {
        return { ok: false, provider: 'nvidia', selectedModel: null, models: [], supportsVision: false, message: '', error: 'أدخل مفتاح NVIDIA API أولاً.' };
      }
      models = await listOpenAICompatibleModels(baseUrl, apiKey);
      if (models.length === 0) {
        return { ok: false, provider: options.provider, selectedModel: null, models: [], supportsVision: false, message: '', error: 'لم يتم العثور على موديلات من /models.' };
      }
      if (options.selectedModel) {
        chosenModel = models.find((m) => m.id === options.selectedModel) || pickDefaultOpenAIModel(models);
      } else {
        chosenModel = pickDefaultOpenAIModel(models);
      }
    }

    // Send a REAL tiny generation request to verify key, quota, URL, and model!
    await generateWithProvider({
      provider: options.provider,
      apiKey,
      baseUrl,
      model: chosenModel?.id || null,
      prompt: 'رد بكلمة واحدة فقط: جاهز',
      maxTokens: 120,
    });

    const token = crypto.randomBytes(16).toString('hex');
    verifiedTestTokens.set(token, {
      provider: options.provider,
      selectedModel: chosenModel?.id || null,
      supportsVision: Boolean(chosenModel?.supportsVision),
      baseUrl,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    appendLog('info', 'اختبار API', `نجح اختبار الاتصال بمزود ${options.provider} (الموديل: ${chosenModel?.id}).`);

    return {
      ok: true,
      provider: options.provider,
      selectedModel: chosenModel?.id || null,
      models,
      supportsVision: Boolean(chosenModel?.supportsVision),
      testToken: token,
      message: `نجح الاتصال وتم التحقق بتوليد حقيقي (الموديل: ${chosenModel?.id}).`,
    };
  } catch (err) {
    const msg = sanitizeSecrets(err instanceof Error ? err.message : 'فشل اختبار الاتصال.');
    appendLog('error', 'اختبار API', `فشل اختبار ${options.provider}: ${msg}`);
    return {
      ok: false,
      provider: options.provider,
      selectedModel: null,
      models: [],
      supportsVision: false,
      message: '',
      error: msg,
    };
  }
}

export async function fetchProviderModelsOnly(options: {
  provider: ProviderId;
  apiKey?: string;
  useSavedKey?: boolean;
  baseUrl?: string;
}): Promise<ModelInfo[]> {
  let apiKey: string | null = options.apiKey?.trim() || null;
  let baseUrl = options.baseUrl?.trim() || (options.provider === 'nvidia' ? 'https://integrate.api.nvidia.com/v1' : '');

  if (!apiKey && options.useSavedKey) {
    const saved = await getDecryptedProviderConfig(options.provider);
    apiKey = saved.apiKey;
    if (!baseUrl) baseUrl = saved.baseUrl;
  }

  if (options.provider === 'google') {
    if (!apiKey) throw new Error('أدخل مفتاح Google AI Studio أولاً.');
    return listGoogleModels(apiKey);
  }
  const cleanUrl = validateBaseUrl(baseUrl, options.provider === 'freellm');
  return listOpenAICompatibleModels(cleanUrl, apiKey);
}

export function getActiveProviderOrThrow(): ProviderId {
  const state = getVaultPublicState();
  if (!state.activeProvider) {
    throw new Error('لا يوجد مزود API نشط. افتح الإعدادات واختر «استخدم هذا المزود» بعد اختبار الاتصال وحفظه.');
  }
  return state.activeProvider;
}
