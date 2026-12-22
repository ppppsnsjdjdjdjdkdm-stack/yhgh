import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Maximize2,
  Play,
  RotateCcw,
  Save,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react';
import type {
  ColorRole,
  EnvironmentReport,
  GeneratedScene,
  ProjectRecord,
  SceneElement,
  TemplateKind,
  VaultPublicState,
} from '../types';
import { ErrorBox } from './ErrorBox';

interface AnimateTabProps {
  project: ProjectRecord;
  report: EnvironmentReport | null;
  onProjectUpdated: (next: ProjectRecord) => void;
  onOpenSettings: (tab?: 'providers' | 'tools' | 'appearance') => void;
  onToast: (msg: string) => void;
}

const SLOTS_BY_TEMPLATE: Record<TemplateKind, string[]> = {
  title_diagram_result: ['title', 'diagram', 'result', 'caption'],
  steps_rtl: ['title', 'step1', 'step2', 'step3'],
  comparison: ['title', 'compareRight', 'compareLeft'],
  center_idea: ['center'],
};

const COLOR_ROLE_LABELS: Record<ColorRole, string> = {
  ink: 'حبر داكن',
  blue: 'أزرق أساسي',
  accent: 'برتقالي مميز',
  wash: 'ظل أزرق هادئ',
  warm: 'ظل دافئ',
};

const TEMPLATE_LABELS: Record<TemplateKind, string> = {
  title_diagram_result: 'عنوان + رسم + نتيجة',
  steps_rtl: 'خطوات من اليمين لليسار',
  comparison: 'مقارنة عمودين',
  center_idea: 'فكرة مركزية',
};

export function AnimateTab({
  project,
  report,
  onProjectUpdated,
  onOpenSettings,
  onToast,
}: AnimateTabProps) {
  const [vault, setVault] = useState<VaultPublicState | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genStatus, setGenStatus] = useState<string | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    project.scenes[0]?.id || null
  );
  const [previewTime, setPreviewTime] = useState(1.2);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [frameMeta, setFrameMeta] = useState<{ w: number; h: number; ms: number; full: boolean } | null>(null);
  const [frameLoading, setFrameLoading] = useState(false);
  const [frameError, setFrameError] = useState<string | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const [scenesDraft, setScenesDraft] = useState<GeneratedScene[]>(project.scenes);
  const [dirty, setDirty] = useState(false);
  const [savingEdits, setSavingEdits] = useState(false);

  const [refinePrompt, setRefinePrompt] = useState('');
  const [refining, setRefining] = useState(false);
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    fetch('/api/providers')
      .then((r) => r.json())
      .then((d: VaultPublicState) => setVault(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setScenesDraft(project.scenes);
    setDirty(false);
    if (!selectedSceneId && project.scenes.length > 0) {
      setSelectedSceneId(project.scenes[0].id);
    } else if (selectedSceneId && !project.scenes.some((s) => s.id === selectedSceneId)) {
      setSelectedSceneId(project.scenes[0]?.id || null);
    }
  }, [project.scenes, selectedSceneId]);

  useEffect(() => {
    return () => {
      if (eventSourceRef.current) eventSourceRef.current.close();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  const activeScene = scenesDraft.find((s) => s.id === selectedSceneId) || scenesDraft[0] || null;
  const sceneDuration = activeScene ? Math.max(1, activeScene.endSec - activeScene.startSec) : 3;

  const fetchSceneFrame = useCallback(
    async (sceneId: string, timeSec: number, fullRes: boolean) => {
      setFrameLoading(true);
      setFrameError(null);
      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(project.id)}/scenes/${encodeURIComponent(sceneId)}/frame?time=${timeSec.toFixed(2)}&fullRes=${fullRes ? '1' : '0'}`
        );
        if (!res.ok) {
          const errData = await res.json().catch(() => ({ error: 'تعذّر رسم الإطار عبر render.py.' }));
          setFrameError(errData.error || 'تعذّر رسم الإطار عبر render.py.');
          setFrameUrl(null);
          return;
        }
        const blob = await res.blob();
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        setFrameUrl(url);
        setFrameMeta({
          w: Number(res.headers.get('X-Render-Width') || 0),
          h: Number(res.headers.get('X-Render-Height') || 0),
          ms: Number(res.headers.get('X-Render-Ms') || 0),
          full: res.headers.get('X-Render-FullRes') === '1',
        });
      } catch (err) {
        setFrameError(err instanceof Error ? err.message : 'تعذّر طلب إطار المعاينة.');
      } finally {
        setFrameLoading(false);
      }
    },
    [project.id]
  );

  useEffect(() => {
    if (!activeScene || !report?.allReadyForRender) {
      setFrameUrl(null);
      setFrameMeta(null);
      return;
    }
    const t = setTimeout(() => {
      fetchSceneFrame(activeScene.id, Math.min(sceneDuration, previewTime), false);
    }, 220);
    return () => clearTimeout(t);
  }, [activeScene?.id, previewTime, sceneDuration, report?.allReadyForRender, fetchSceneFrame]);

  const refreshProject = async () => {
    const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}`);
    if (res.ok) {
      const data = await res.json();
      if (data.project) onProjectUpdated(data.project as ProjectRecord);
    }
  };

  const handleStartGeneration = (restart = false) => {
    if (eventSourceRef.current) eventSourceRef.current.close();
    setGenerating(true);
    setGenError(null);
    setGenStatus('جارٍ الاتصال بالمزود النشط لتوليد المشاهد...');

    const es = new EventSource(
      `/api/projects/${encodeURIComponent(project.id)}/generate-stream?restart=${restart ? '1' : '0'}`
    );
    eventSourceRef.current = es;

    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data) as {
          type: 'start' | 'scene' | 'done' | 'cancelled' | 'error';
          message?: string;
          scene?: GeneratedScene;
          index?: number;
          total?: number;
        };
        if (data.type === 'start') {
          setGenStatus(data.message || 'بدأ التوليد...');
        } else if (data.type === 'scene' && data.scene) {
          setGenStatus(`تم توليد وحفظ المشهد ${data.index} من ${data.total}`);
          setScenesDraft((prev) => {
            const exists = prev.findIndex((s) => s.index === data.scene!.index);
            if (exists >= 0) {
              const copy = [...prev];
              copy[exists] = data.scene!;
              return copy;
            }
            return [...prev, data.scene!];
          });
          if (!selectedSceneId) setSelectedSceneId(data.scene.id);
        } else if (data.type === 'done' || data.type === 'cancelled') {
          setGenStatus(data.message || null);
          setGenerating(false);
          es.close();
          eventSourceRef.current = null;
          refreshProject();
        } else if (data.type === 'error') {
          setGenError(data.message || 'حدث خطأ أثناء توليد المشاهد.');
          setGenerating(false);
          es.close();
          eventSourceRef.current = null;
          refreshProject();
        }
      } catch {
        // ignore parse error
      }
    };

    es.onerror = () => {
      setGenerating(false);
      setGenError((curr) => curr || 'انقطع الاتصال أثناء التوليد. يمكنك المتابعة لاحقاً من آخر مشهد محفوظ.');
      es.close();
      eventSourceRef.current = null;
      refreshProject();
    };
  };

  const handleStopGeneration = async () => {
    try {
      await fetch(`/api/projects/${encodeURIComponent(project.id)}/generate-cancel`, {
        method: 'POST',
      });
    } catch {
      // ignore
    }
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setGenerating(false);
    setGenStatus('تم إيقاف التوليد وحفظ المشاهد المكتملة.');
    refreshProject();
  };

  const patchElement = (sceneId: string, elId: string, patch: Partial<SceneElement>) => {
    setDirty(true);
    setScenesDraft((prev) =>
      prev.map((sc) =>
        sc.id === sceneId
          ? {
              ...sc,
              elements: sc.elements.map((el) => (el.id === elId ? { ...el, ...patch } : el)),
            }
          : sc
      )
    );
  };

  const deleteElement = (sceneId: string, elId: string) => {
    setDirty(true);
    setScenesDraft((prev) =>
      prev.map((sc) =>
        sc.id === sceneId ? { ...sc, elements: sc.elements.filter((el) => el.id !== elId) } : sc
      )
    );
  };

  const handleSaveEdits = async () => {
    setSavingEdits(true);
    setGenError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/scenes`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenes: scenesDraft }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGenError(data.error || 'تعذّر حفظ تعديلات المشاهد.');
        return;
      }
      onProjectUpdated(data.project as ProjectRecord);
      setDirty(false);
      onToast('تم حفظ تعديلات العناصر وإعادة فحص الأمان.');
      if (activeScene && report?.allReadyForRender) {
        fetchSceneFrame(activeScene.id, Math.min(sceneDuration, previewTime), false);
      }
    } catch {
      setGenError('تعذّر حفظ تعديلات المشاهد.');
    } finally {
      setSavingEdits(false);
    }
  };

  const handleUndo = async () => {
    setUndoing(true);
    setGenError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/undo`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setGenError(data.error || 'لا توجد تعديلات سابقة للتراجع عنها.');
        return;
      }
      onProjectUpdated(data.project as ProjectRecord);
      onToast('تم الرجوع عن آخر تعديل.');
    } catch {
      setGenError('تعذّر التراجع عن آخر تعديل.');
    } finally {
      setUndoing(false);
    }
  };

  const handleRefineScene = async () => {
    if (!activeScene || !refinePrompt.trim()) return;
    setRefining(true);
    setGenError(null);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(project.id)}/scenes/${encodeURIComponent(activeScene.id)}/refine`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: refinePrompt.trim() }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setGenError(data.error || 'تعذّر تعديل هذا المشهد.');
        return;
      }
      onProjectUpdated(data.project as ProjectRecord);
      setRefinePrompt('');
      onToast(`تم تحديث المشهد ${activeScene.index}.`);
    } catch {
      setGenError('تعذّر تعديل المشهد.');
    } finally {
      setRefining(false);
    }
  };

  const hasProvider = Boolean(vault?.activeProvider);
  const hasSegments = project.srt.segments.length > 0;

  return (
    <div className="space-y-6">
      {/* Top generation control bar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          {!generating ? (
            <>
              <button
                type="button"
                disabled={!hasSegments}
                onClick={() => handleStartGeneration(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{scenesDraft.length > 0 ? 'استكمال التوليد' : 'بدء التوليد'}</span>
              </button>
              {scenesDraft.length > 0 && (
                <button
                  type="button"
                  disabled={!hasSegments}
                  onClick={() => handleStartGeneration(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs font-bold text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-45"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>إعادة التوليد من الصفر</span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={handleStopGeneration}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-5 py-2.5 text-xs font-bold text-[var(--danger)]"
            >
              <Square className="h-3.5 w-3.5" />
              <span>إيقاف</span>
            </button>
          )}

          <button
            type="button"
            disabled={project.undoStack.length === 0 || undoing}
            onClick={handleUndo}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs font-bold text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-45"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>رجوع عن آخر تعديل</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => onOpenSettings('providers')}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-hover)]"
        >
          <Settings className="h-3.5 w-3.5" />
          <span>إعدادات المزود ({vault?.activeProvider || 'غير محدد'})</span>
        </button>
      </section>

      {!hasProvider && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
          style={{ backgroundColor: 'var(--warn-bg)', borderColor: 'var(--warn-border)' }}
        >
          <div className="flex items-center gap-2 text-[var(--text)]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--warn)]" />
            <span>لم تختر مزود ذكاء اصطناعي نشط بعد. افتح الإعدادات لاختبار الاتصال وحفظه وتفعيله.</span>
          </div>
          <button
            type="button"
            onClick={() => onOpenSettings('providers')}
            className="font-bold text-[var(--warn)] hover:underline"
          >
            فتح مزودي الذكاء الاصطناعي
          </button>
        </div>
      )}

      {!hasSegments && (
        <ErrorBox
          title="لا توجد مقاطع SRT بعد"
          message="ارجع إلى خطوة «المدخلات» وارفع ملف SRT أو أضف مقاطع أولاً حتى يبدأ توليد المشاهد."
        />
      )}

      {genStatus && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--text)]">
          {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" /> : <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />}
          <span>{genStatus}</span>
        </div>
      )}

      {genError && <ErrorBox title="ملاحظة التوليد" message={genError} />}

      {/* Preview strictly from render.py + active scene editor */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Preview Pane (NO browser drawing engine!) */}
        <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>
              المعاينة من <span className="font-mono-num text-[var(--text)]">render.py</span>
              {frameMeta ? ` · ${frameMeta.w}×${frameMeta.h} (${frameMeta.full ? 'دقة كاملة' : 'منخفضة للسرعة'}) · ${frameMeta.ms}ms` : ''}
            </span>
            <button
              type="button"
              disabled={!activeScene || !report?.allReadyForRender || frameLoading}
              onClick={() => activeScene && fetchSceneFrame(activeScene.id, Math.min(sceneDuration, previewTime), true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-45"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>معاينة بالدقة الكاملة</span>
            </button>
          </div>

          <div className="flex min-h-[290px] items-center justify-center rounded-xl border border-[var(--border)] bg-[#f6f6f1] p-3 text-[#293848]">
            {!report?.allReadyForRender ? (
              <div className="max-w-md space-y-3 p-4 text-center">
                <p className="text-sm font-bold text-[#293848]">المعاينة المرئية تحتاج تجهيز الأدوات أولاً</p>
                <p className="text-xs leading-relaxed text-[#293848]/75">
                  تستخدم سبورة محرك <span className="font-mono-num">render.py</span> مباشرةً. اضغط بالأسفل للبحث عن الأدوات وتثبيت أي عنصر ناقص تلقائياً.
                </p>
                <button
                  type="button"
                  onClick={() => onOpenSettings('tools')}
                  className="rounded-lg bg-[#293848] px-4 py-2 text-xs font-bold text-white hover:bg-[#1b6c96]"
                >
                  تجهيز وتثبيت الأدوات تلقائياً
                </button>
              </div>
            ) : !activeScene ? (
              <p className="text-xs text-[#293848]/70">اضغط «بدء التوليد» لإنشاء المشاهد ومعاينتها هنا.</p>
            ) : frameError ? (
              <div className="w-full p-2">
                <ErrorBox title="تعذّر رسم الإطار عبر render.py" message={frameError} />
              </div>
            ) : frameUrl ? (
              <img
                src={frameUrl}
                alt={`معاينة المشهد ${activeScene.index} من render.py`}
                className="max-h-[420px] w-auto rounded object-contain"
              />
            ) : (
              <p className="text-xs text-[#293848]/70">
                {frameLoading ? 'جارٍ الرسم عبر render.py...' : 'اختر مشهداً للمعاينة'}
              </p>
            )}
          </div>

          {activeScene && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="scene-time-slider" className="font-medium">
                  وقت المعاينة داخل المشهد {activeScene.index}
                </label>
                <span className="font-mono-num text-[var(--text-muted)]" dir="ltr">
                  {Math.min(sceneDuration, previewTime).toFixed(1)}s / {sceneDuration.toFixed(1)}s
                </span>
              </div>
              <input
                id="scene-time-slider"
                type="range"
                min={0.1}
                max={sceneDuration}
                step={0.1}
                value={Math.min(sceneDuration, previewTime)}
                onChange={(e) => setPreviewTime(Number(e.target.value))}
                className="w-full accent-[var(--accent)]"
              />
            </div>
          )}
        </section>

        {/* Active Scene Elements & Refinement Pane */}
        <aside className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 lg:col-span-5">
          {!activeScene ? (
            <p className="py-12 text-center text-xs text-[var(--text-muted)]">
              ستظهر تفاصيل المشهد وعناصره هنا بعد التوليد.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
                <div>
                  <h3 className="text-sm font-bold">
                    المشهد {activeScene.index}: {activeScene.title}
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    القالب: {TEMPLATE_LABELS[activeScene.template]} · {activeScene.startSec.toFixed(1)}–{activeScene.endSec.toFixed(1)}ث
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!dirty || savingEdits}
                  onClick={handleSaveEdits}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingEdits ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}</span>
                </button>
              </div>

              {activeScene.reviewIssues.length > 0 && (
                <div
                  className="rounded-xl border p-3 text-[11px] space-y-1"
                  style={{ backgroundColor: 'var(--warn-bg)', borderColor: 'var(--warn-border)' }}
                >
                  <p className="font-bold text-[var(--warn)]">ملاحظات المراجعة التلقائية:</p>
                  <ul className="list-disc space-y-0.5 pr-4 text-[var(--text)]">
                    {activeScene.reviewIssues.map((iss, i) => (
                      <li key={i}>{iss}</li>
                    ))}
                  </ul>
                </div>
              )}

              {activeScene.aiReviewNote && (
                <p className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/50 px-3 py-2 text-[11px] text-[var(--text-muted)]">
                  مراجعة AI: <span className="text-[var(--text)]">{activeScene.aiReviewNote}</span>
                </p>
              )}

              {/* Single-scene AI refinement */}
              <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-3">
                <label htmlFor="refine-input" className="block text-xs font-bold">
                  طلب تعديل على هذا المشهد فقط
                </label>
                <div className="flex gap-2">
                  <input
                    id="refine-input"
                    type="text"
                    value={refinePrompt}
                    onChange={(e) => setRefinePrompt(e.target.value)}
                    placeholder="مثال: المشهد زحمة، بسطه واكتفِ بفكرتين"
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={refining || !refinePrompt.trim()}
                    onClick={handleRefineScene}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45"
                  >
                    {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                    <span>عدّل</span>
                  </button>
                </div>
              </div>

              {/* Elements Editor */}
              <div className="max-h-[300px] space-y-2.5 overflow-y-auto pr-1">
                {activeScene.elements.map((el) => (
                  <div
                    key={el.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-num font-bold text-[var(--accent)]">
                        {el.kind} · {el.slot}
                      </span>
                      <button
                        type="button"
                        aria-label="حذف العنصر"
                        onClick={() => deleteElement(activeScene.id, el.id)}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {el.kind === 'text' && (
                      <input
                        type="text"
                        value={el.text || ''}
                        onChange={(e) => patchElement(activeScene.id, el.id, { text: e.target.value })}
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text)]"
                      />
                    )}

                    <div className="grid grid-cols-3 gap-2">
                      <select
                        value={el.slot}
                        onChange={(e) => patchElement(activeScene.id, el.id, { slot: e.target.value })}
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] text-[var(--text)]"
                      >
                        {SLOTS_BY_TEMPLATE[activeScene.template].map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                      <select
                        value={el.colorRole}
                        onChange={(e) =>
                          patchElement(activeScene.id, el.id, { colorRole: e.target.value as ColorRole })
                        }
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] text-[var(--text)]"
                      >
                        {(Object.keys(COLOR_ROLE_LABELS) as ColorRole[]).map((cr) => (
                          <option key={cr} value={cr}>{COLOR_ROLE_LABELS[cr]}</option>
                        ))}
                      </select>
                      <input
                        dir="ltr"
                        type="number"
                        step={0.1}
                        min={0}
                        title="وقت الظهور (ث)"
                        value={el.overrideStartSec ?? el.startSec}
                        onChange={(e) =>
                          patchElement(activeScene.id, el.id, { overrideStartSec: Number(e.target.value) })
                        }
                        className="font-mono-num rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-left text-[11px] text-[var(--text)]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Bottom Scene Timeline */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <h3 className="font-bold">التايم لاين (المشاهد والعناصر)</h3>
          <span className="text-[var(--text-muted)]">{scenesDraft.length} مشهد</span>
        </div>

        {scenesDraft.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border)] py-6 text-center text-xs text-[var(--text-muted)]">
            لم يتم توليد مشاهد بعد.
          </p>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-1">
            {scenesDraft.map((sc) => {
              const isSelected = activeScene?.id === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => {
                    setSelectedSceneId(sc.id);
                    setPreviewTime(Math.max(0.5, (sc.endSec - sc.startSec) * 0.72));
                  }}
                  className={`min-w-[200px] shrink-0 rounded-xl border p-3 text-right transition-colors ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--surface-2)]'
                      : 'border-[var(--border)] bg-[var(--surface-2)]/40 hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[var(--text)]">مشهد {sc.index}</span>
                    <span className="font-mono-num text-[11px] text-[var(--text-muted)]" dir="ltr">
                      {sc.startSec.toFixed(1)}–{sc.endSec.toFixed(1)}s
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs text-[var(--text)]">{sc.title}</p>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>{sc.elements.length} عنصر</span>
                    {sc.reviewIssues.length > 0 && (
                      <span className="font-bold text-[var(--warn)]">{sc.reviewIssues.length} ملاحظة</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
