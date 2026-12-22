import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  ModelInfo,
  ProviderId,
  ProviderTestResult,
  VaultPublicState,
} from '../types';
import { ErrorBox } from './ErrorBox';

interface ProviderCardDraft {
  newApiKey: string;
  showNewKey: boolean;
  baseUrl: string;
  selectedModel: string;
  models: ModelInfo[];
  loadingModels: boolean;
  testing: boolean;
  saving: boolean;
  activating: boolean;
  testToken: string | null;
  testMessage: string | null;
  testModel: string | null;
  testVision: boolean;
  error: string | null;
}

const PROVIDER_INFO: Array<{ id: ProviderId; name: string; subtitle: string }> = [
  {
    id: 'google',
    name: 'Google AI Studio',
    subtitle: 'خانة المفتاح فقط — تختار الأداة أنسب موديل تلقائياً من القائمة الحية.',
  },
  {
    id: 'freellm',
    name: 'FreeLLM (محلي)',
    subtitle: 'اتصال متوافق مع OpenAI يعمل على جهازك عبر Base URL ومفتاح اختياري.',
  },
  {
    id: 'nvidia',
    name: 'NVIDIA API',
    subtitle: 'مفتاح + رابط Base URL + قائمة موديلات حية تُجلب من الخادم.',
  },
];

function emptyDraft(baseUrl = ''): ProviderCardDraft {
  return {
    newApiKey: '',
    showNewKey: false,
    baseUrl,
    selectedModel: '',
    models: [],
    loadingModels: false,
    testing: false,
    saving: false,
    activating: false,
    testToken: null,
    testMessage: null,
    testModel: null,
    testVision: false,
    error: null,
  };
}

export function ProvidersSettingsTab({ onChanged }: { onChanged?: (msg: string) => void }) {
  const [vault, setVault] = useState<VaultPublicState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<Record<ProviderId, ProviderCardDraft>>({
    google: emptyDraft(''),
    freellm: emptyDraft(''),
    nvidia: emptyDraft('https://integrate.api.nvidia.com/v1'),
  });

  const patchDraft = (id: ProviderId, patch: Partial<ProviderCardDraft>) => {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const loadVault = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/providers');
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data.error || 'تعذّر قراءة حالة مزودي الذكاء الاصطناعي.');
        return;
      }
      const nextVault = data as VaultPublicState;
      setVault(nextVault);
      setDrafts((prev) => ({
        google: { ...prev.google },
        freellm: {
          ...prev.freellm,
          baseUrl: prev.freellm.baseUrl || nextVault.providers.freellm.baseUrl || '',
        },
        nvidia: {
          ...prev.nvidia,
          baseUrl:
            prev.nvidia.baseUrl ||
            nextVault.providers.nvidia.baseUrl ||
            'https://integrate.api.nvidia.com/v1',
          selectedModel:
            prev.nvidia.selectedModel || nextVault.providers.nvidia.selectedModel || '',
        },
      }));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'تعذّر الاتصال بخادم سبورة المحلي.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVault();
  }, [loadVault]);

  const handleFetchModels = async (id: ProviderId) => {
    const d = drafts[id];
    const meta = vault?.providers[id];
    patchDraft(id, { loadingModels: true, error: null });
    try {
      const res = await fetch('/api/providers/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: id,
          apiKey: d.newApiKey.trim() || undefined,
          useSavedKey: !d.newApiKey.trim() && Boolean(meta?.configured),
          baseUrl: d.baseUrl.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        patchDraft(id, { loadingModels: false, error: data.error || 'تعذّر جلب الموديلات.' });
        return;
      }
      const models = (data.models || []) as ModelInfo[];
      patchDraft(id, {
        loadingModels: false,
        models,
        selectedModel: d.selectedModel || models[0]?.id || '',
      });
    } catch (err) {
      patchDraft(id, {
        loadingModels: false,
        error: err instanceof Error ? err.message : 'تعذّر جلب قائمة الموديلات.',
      });
    }
  };

  const handleTest = async (id: ProviderId) => {
    const d = drafts[id];
    const meta = vault?.providers[id];
    patchDraft(id, { testing: true, error: null, testMessage: null, testToken: null });
    try {
      const res = await fetch('/api/providers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: id,
          apiKey: d.newApiKey.trim() || undefined,
          useSavedKey: !d.newApiKey.trim() && Boolean(meta?.configured),
          baseUrl: id === 'google' ? undefined : d.baseUrl.trim(),
          selectedModel: id === 'nvidia' ? d.selectedModel || null : null,
        }),
      });
      const data = (await res.json()) as ProviderTestResult;
      if (!res.ok || !data.ok) {
        patchDraft(id, {
          testing: false,
          testToken: null,
          error: data.error || 'فشل اختبار الاتصال بالمزود.',
        });
        return;
      }
      patchDraft(id, {
        testing: false,
        models: data.models || [],
        selectedModel: id === 'nvidia' ? data.selectedModel || d.selectedModel : '',
        testToken: data.testToken || null,
        testMessage: data.message,
        testModel: data.selectedModel,
        testVision: data.supportsVision,
        error: null,
      });
    } catch (err) {
      patchDraft(id, {
        testing: false,
        testToken: null,
        error: err instanceof Error ? err.message : 'تعذّر الاتصال بخادم سبورة لإجراء الاختبار.',
      });
    }
  };

  const handleSave = async (id: ProviderId) => {
    const d = drafts[id];
    if (!d.testToken) return;
    const meta = vault?.providers[id];
    patchDraft(id, { saving: true, error: null });
    try {
      const res = await fetch('/api/providers/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: id,
          testToken: d.testToken,
          apiKey: d.newApiKey.trim() || undefined,
          keepExistingKey: !d.newApiKey.trim() && Boolean(meta?.configured),
          baseUrl: id === 'google' ? undefined : d.baseUrl.trim(),
          selectedModel: id === 'nvidia' ? d.selectedModel || d.testModel : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        patchDraft(id, { saving: false, error: data.error || 'تعذّر حفظ الاتصال.' });
        return;
      }
      if (data.state) setVault(data.state as VaultPublicState);
      patchDraft(id, {
        saving: false,
        newApiKey: '',
        showNewKey: false,
        testToken: null,
        testMessage: 'تم حفظ الاتصال مشفّراً بنجاح.',
      });
      onChanged?.(`تم حفظ اتصال ${PROVIDER_INFO.find((p) => p.id === id)?.name} مشفّراً.`);
    } catch (err) {
      patchDraft(id, {
        saving: false,
        error: err instanceof Error ? err.message : 'تعذّر حفظ الاتصال.',
      });
    }
  };

  const handleActivate = async (id: ProviderId) => {
    patchDraft(id, { activating: true, error: null });
    try {
      const res = await fetch('/api/providers/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: id }),
      });
      const data = await res.json();
      if (!res.ok) {
        patchDraft(id, { activating: false, error: data.error || 'تعذّر تفعيل هذا المزود.' });
        return;
      }
      if (data.state) setVault(data.state as VaultPublicState);
      patchDraft(id, { activating: false });
      onChanged?.(`تم اختيار ${PROVIDER_INFO.find((p) => p.id === id)?.name} كمزود نشط.`);
    } catch (err) {
      patchDraft(id, {
        activating: false,
        error: err instanceof Error ? err.message : 'تعذّر تفعيل المزود.',
      });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-sm text-[var(--text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>جارٍ تحميل حالة المزودين المشفّرة...</span>
      </div>
    );
  }

  if (loadError) {
    return <ErrorBox title="تعذّر تحميل المزودين" message={loadError} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 px-4 py-3 text-xs">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--ok)]" />
          <span className="leading-relaxed text-[var(--text)]">
            التشفير الحالي:{' '}
            <strong className="font-mono-num">
              {vault?.encryptionMode === 'dpapi' ? 'Windows DPAPI (مرتبط بحسابك)' : 'AES-256-GCM محلي'}
            </strong>
            {' '}· لا يُرجع الخادم المفتاح كاملاً أبداً، ويظهر آخر 4 أحرف فقط بعد الحفظ.
          </span>
        </div>
        <span className="text-[var(--text-muted)]">
          المزود النشط:{' '}
          <strong className="text-[var(--text)]">
            {vault?.activeProvider
              ? PROVIDER_INFO.find((p) => p.id === vault.activeProvider)?.name
              : 'غير محدد'}
          </strong>
        </span>
      </div>

      <div className="space-y-4">
        {PROVIDER_INFO.map((info) => {
          const meta = vault?.providers[info.id];
          const d = drafts[info.id];
          const isActive = vault?.activeProvider === info.id;
          const isTypingNewKey = d.newApiKey.length > 0;
          const activeModelLabel =
            info.id === 'nvidia' ? meta?.selectedModel : meta?.autoSelectedModel;

          return (
            <section
              key={info.id}
              className={`rounded-2xl border p-4 space-y-3.5 transition-colors ${
                isActive
                  ? 'border-[var(--accent)] bg-[var(--surface-2)]/55'
                  : 'border-[var(--border)] bg-[var(--surface-2)]/30'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-[var(--text)]">{info.name}</h3>
                    {isActive && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-fg)]">
                        <Sparkles className="h-3 w-3" />
                        <span>نشط</span>
                      </span>
                    )}
                    {!isActive && meta?.configured && (
                      <span className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] text-[var(--ok)]">
                        محفوظ
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">{info.subtitle}</p>
                </div>

                {meta?.configured && !isActive && (
                  <button
                    type="button"
                    disabled={d.activating}
                    onClick={() => handleActivate(info.id)}
                    className="rounded-xl border border-[var(--accent)] px-3.5 py-1.5 text-xs font-bold text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] disabled:opacity-50 whitespace-nowrap"
                  >
                    {d.activating ? 'جارٍ التفعيل...' : 'استخدم هذا المزود'}
                  </button>
                )}
              </div>

              {/* Base URL (FreeLLM & NVIDIA only) */}
              {info.id !== 'google' && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[var(--text)]">
                    رابط Base URL {info.id === 'freellm' ? '(مثال: http://127.0.0.1:8080/v1)' : ''}
                  </label>
                  <input
                    dir="ltr"
                    type="url"
                    value={d.baseUrl}
                    onChange={(e) =>
                      patchDraft(info.id, {
                        baseUrl: e.target.value,
                        testToken: null,
                        testMessage: null,
                      })
                    }
                    placeholder={
                      info.id === 'nvidia'
                        ? 'https://integrate.api.nvidia.com/v1'
                        : 'http://127.0.0.1:8080/v1'
                    }
                    className="font-mono-num w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left text-xs text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              )}

              {/* API Key field: saved key stays masked showing ONLY last 4 chars; eye works ONLY while typing a new key */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium text-[var(--text)]">
                    مفتاح API {info.id === 'freellm' ? '(اختياري إن كان الخادم بدون مفتاح)' : ''}
                  </label>
                  {meta?.configured && meta.last4 && (
                    <span className="font-mono-num text-[var(--text-muted)]" dir="ltr">
                      المحفوظ حالياً: ••••••••{meta.last4}
                    </span>
                  )}
                </div>
                <div className="relative flex items-center">
                  <input
                    dir="ltr"
                    type={isTypingNewKey && d.showNewKey ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={d.newApiKey}
                    onChange={(e) =>
                      patchDraft(info.id, {
                        newApiKey: e.target.value,
                        showNewKey: e.target.value.length > 0 ? d.showNewKey : false,
                        testToken: null,
                        testMessage: null,
                      })
                    }
                    placeholder={
                      meta?.configured && meta.last4
                        ? `••••••••••••${meta.last4} (اكتب مفتاحاً جديداً للاستبدال)`
                        : 'أدخل مفتاح الـ API'
                    }
                    className="font-mono-num w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2 pl-10 pr-3 text-left text-xs text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  {isTypingNewKey && (
                    <button
                      type="button"
                      aria-label={d.showNewKey ? 'إخفاء المفتاح أثناء الكتابة' : 'إظهار المفتاح أثناء الكتابة'}
                      onClick={() => patchDraft(info.id, { showNewKey: !d.showNewKey })}
                      className="absolute left-2.5 flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                    >
                      {d.showNewKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </div>
              </div>

              {/* NVIDIA live model selector ONLY (Google has NO model picker by user requirement) */}
              {info.id === 'nvidia' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label className="font-medium text-[var(--text)]">الموديل (قائمة حية من /models)</label>
                    <button
                      type="button"
                      disabled={d.loadingModels}
                      onClick={() => handleFetchModels('nvidia')}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[var(--accent)] hover:bg-[var(--surface)] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${d.loadingModels ? 'animate-spin' : ''}`} />
                      <span>تحديث القائمة</span>
                    </button>
                  </div>
                  <select
                    dir="ltr"
                    value={d.selectedModel}
                    onChange={(e) =>
                      patchDraft('nvidia', {
                        selectedModel: e.target.value,
                        testToken: null,
                        testMessage: null,
                      })
                    }
                    className="font-mono-num w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left text-xs text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {d.models.length === 0 ? (
                      <option value={d.selectedModel || ''}>
                        {d.selectedModel || 'اضغط «تحديث القائمة» أو «اختبار الاتصال» لجلب الموديلات'}
                      </option>
                    ) : (
                      d.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id} {m.supportsVision ? '(يدعم الصور)' : ''}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {/* Saved model summary */}
              {activeModelLabel && (
                <p className="text-[11px] text-[var(--text-muted)]">
                  الموديل المستخدم: <span className="font-mono-num text-[var(--text)]" dir="ltr">{activeModelLabel}</span>
                  {' · '}قراءة الصور: {meta?.supportsVision ? 'مدعومة' : 'غير مدعومة (سيُكتب الوصف يدوياً)'}
                </p>
              )}

              {d.error && <ErrorBox title="فشل الاتصال" message={d.error} />}

              {d.testMessage && (
                <div className="flex items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ok)]">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{d.testMessage}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={d.testing}
                  onClick={() => handleTest(info.id)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs font-bold text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                >
                  {d.testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{d.testing ? 'جارٍ اختبار توليد حقيقي...' : 'اختبار الاتصال'}</span>
                </button>

                <button
                  type="button"
                  disabled={!d.testToken || d.saving}
                  onClick={() => handleSave(info.id)}
                  title={!d.testToken ? 'اختبر الاتصال بنجاح أولاً لتفعيل الحفظ' : undefined}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {d.saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{d.saving ? 'جارٍ الحفظ...' : 'حفظ الاتصال'}</span>
                </button>

                {!d.testToken && (
                  <span className="text-[11px] text-[var(--text-muted)]">
                    يُفعَّل الحفظ بعد نجاح اختبار الاتصال الفعلي فقط.
                  </span>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        لا يوجد أي تبديل صامت بين المزودين: إذا فشل المزود النشط أو انتهت حصته سيظهر السبب بوضوح لتختار مزوداً آخر بنفسك.
      </p>
    </div>
  );
}
