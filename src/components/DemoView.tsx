import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  Maximize2,
  Play,
  Square,
  Volume2,
  XCircle,
} from 'lucide-react';
import type {
  AspectRatio,
  DemoBoardResponse,
  EnvironmentReport,
  FpsPreset,
  OutputFileEntry,
  RenderProgressEvent,
  ResolutionPreset,
  SafetyAllResponse,
  VideoDefaults,
} from '../types';
import { ErrorBox } from './ErrorBox';

interface DemoViewProps {
  report: EnvironmentReport | null;
  defaults: VideoDefaults;
  onBack: () => void;
  onThumbnailUpdated: () => void;
  onOpenTools: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

export function DemoView({ report, defaults, onBack, onThumbnailUpdated, onOpenTools }: DemoViewProps) {
  const [aspect, setAspect] = useState<AspectRatio>(defaults.aspect);
  const [resolution, setResolution] = useState<ResolutionPreset>(defaults.resolution);
  const [fps, setFps] = useState<FpsPreset>(defaults.fps);
  const [time, setTime] = useState(4.8);
  const [fullRes, setFullRes] = useState(false);

  const [boardInfo, setBoardInfo] = useState<DemoBoardResponse | null>(null);
  const [safetyAll, setSafetyAll] = useState<SafetyAllResponse | null>(null);

  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [frameMeta, setFrameMeta] = useState<{ w: number; h: number; ms: number; full: boolean } | null>(null);
  const [frameLoading, setFrameLoading] = useState(false);
  const [frameError, setFrameError] = useState<string | null>(null);

  const [renderState, setRenderState] = useState<RenderProgressEvent | null>(null);
  const [rendering, setRendering] = useState(false);
  const [outputs, setOutputs] = useState<OutputFileEntry[]>([]);
  const [folderMsg, setFolderMsg] = useState<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const loadOutputs = useCallback(async () => {
    try {
      const res = await fetch('/api/demo/outputs');
      if (res.ok) {
        const data = await res.json();
        setOutputs(data.files || []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadOutputs();
    fetch('/api/demo/safety-all')
      .then((r) => r.json())
      .then((d: SafetyAllResponse) => setSafetyAll(d))
      .catch(() => {});
  }, [loadOutputs]);

  useEffect(() => {
    fetch(`/api/demo/board?aspect=${encodeURIComponent(aspect)}&resolution=${resolution}&fps=${fps}`)
      .then((r) => r.json())
      .then((d: DemoBoardResponse) => setBoardInfo(d))
      .catch(() => {});
  }, [aspect, resolution, fps]);

  const fetchPreviewFrame = useCallback(
    async (targetTime: number, requestFullRes: boolean) => {
      setFrameLoading(true);
      setFrameError(null);
      try {
        const url = `/api/demo/frame?aspect=${encodeURIComponent(aspect)}&resolution=${resolution}&fps=${fps}&time=${targetTime.toFixed(2)}&fullRes=${requestFullRes ? '1' : '0'}`;
        const res = await fetch(url);
        if (!res.ok) {
          const errData = await res.json().catch(() => ({ error: 'تعذّر توليد الإطار من render.py.' }));
          setFrameError(errData.error || 'تعذّر توليد الإطار من render.py.');
          setFrameUrl(null);
          setFrameMeta(null);
          return;
        }
        const blob = await res.blob();
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        objectUrlRef.current = nextUrl;
        setFrameUrl(nextUrl);
        setFrameMeta({
          w: Number(res.headers.get('X-Render-Width') || 0),
          h: Number(res.headers.get('X-Render-Height') || 0),
          ms: Number(res.headers.get('X-Render-Ms') || 0),
          full: res.headers.get('X-Render-FullRes') === '1',
        });
        if (targetTime >= 4.0) onThumbnailUpdated();
      } catch (err) {
        setFrameError(err instanceof Error ? err.message : 'حدث خطأ أثناء طلب إطار المعاينة.');
      } finally {
        setFrameLoading(false);
      }
    },
    [aspect, resolution, fps, onThumbnailUpdated]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      if (report?.allReadyForRender) {
        fetchPreviewFrame(time, fullRes);
      } else {
        setFrameUrl(null);
        setFrameMeta(null);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [aspect, resolution, fps, time, fullRes, report?.allReadyForRender, fetchPreviewFrame]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      if (eventSourceRef.current) eventSourceRef.current.close();
    };
  }, []);

  const handleStartRender = () => {
    if (eventSourceRef.current) eventSourceRef.current.close();
    setRendering(true);
    setRenderState({ type: 'start', message: 'جارٍ بدء التصدير عبر render.py...' });

    const es = new EventSource(
      `/api/demo/render-stream?aspect=${encodeURIComponent(aspect)}&resolution=${resolution}&fps=${fps}`
    );
    eventSourceRef.current = es;

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as RenderProgressEvent;
        setRenderState(data);
        if (data.type === 'done' || data.type === 'error' || data.type === 'cancelled') {
          setRendering(false);
          es.close();
          eventSourceRef.current = null;
          if (data.type === 'done') {
            loadOutputs();
            onThumbnailUpdated();
          }
        }
      } catch {
        // ignore
      }
    };

    es.onerror = () => {
      setRendering(false);
      setRenderState((prev) =>
        prev?.type === 'done' ? prev : { type: 'error', message: 'انقطع الاتصال بخدمة التصدير المحلية.' }
      );
      es.close();
      eventSourceRef.current = null;
    };
  };

  const handleCancelRender = async () => {
    try {
      await fetch('/api/demo/render-cancel', { method: 'POST' });
    } catch {
      // ignore
    }
  };

  const handleOpenFolder = async (fileName?: string) => {
    setFolderMsg(null);
    try {
      const res = await fetch('/api/demo/open-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName }),
      });
      const data = await res.json();
      if (!res.ok) setFolderMsg(data.error || 'تعذّر فتح المجلد.');
    } catch {
      setFolderMsg('تعذّر فتح المجلد.');
    }
  };

  const progressPct =
    renderState?.frame && renderState?.total
      ? Math.min(100, Math.round((renderState.frame / renderState.total) * 100))
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap"
          >
            <ArrowRight className="h-4 w-4" />
            <span>العودة للمشاريع</span>
          </button>
          <div>
            <h1 className="text-xl font-bold">المشروع التجريبي — إيجاد نصف المساحة</h1>
            <p className="text-xs text-[var(--text-muted)]">
              مبني بالقوالب (<span className="font-mono-num">title_diagram_result</span>) · المعاينة من <span className="font-mono-num">render.py</span> مباشرة
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1">
            {(['16:9', '9:16', '1:1'] as AspectRatio[]).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => {
                  setAspect(a);
                  setFullRes(false);
                }}
                className={`font-mono-num rounded-lg px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap ${
                  aspect === a
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {a}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1">
            {(['720p', '1080p'] as ResolutionPreset[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setResolution(r);
                  setFullRes(false);
                }}
                className={`font-mono-num rounded-lg px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap ${
                  resolution === r
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1">
            {([24, 30] as FpsPreset[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFps(f)}
                className={`font-mono-num rounded-lg px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap ${
                  fps === f
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {f} fps
              </button>
            ))}
          </div>
        </div>
      </div>

      {safetyAll && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-[var(--border)] pb-4 text-xs">
          <span className="font-bold text-[var(--text)]">فحص هامش الأمان (5%):</span>
          {safetyAll.results.map((r) => (
            <span key={r.aspect} className="inline-flex items-center gap-1.5 tabular-nums text-[var(--text-muted)]">
              {r.safety.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ok)]" aria-hidden="true" />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-[var(--danger)]" aria-hidden="true" />
              )}
              <span className="font-mono-num font-bold text-[var(--text)]">{r.aspect}</span>
              <span>({r.width}×{r.height})</span>
              <span>· {r.safety.ok ? 'آمن' : `${r.safety.issues.length} ملاحظة`}</span>
            </span>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="lg:col-span-8">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
              <span>
                المعاينة من <span className="font-mono-num text-[var(--text)]">render.py</span>
                {frameMeta ? ` · ${frameMeta.w}×${frameMeta.h} (${frameMeta.full ? 'دقة كاملة' : 'منخفضة للسرعة'}) · ${frameMeta.ms}ms` : ''}
              </span>
              <button
                type="button"
                disabled={!report?.allReadyForRender || frameLoading}
                onClick={() => {
                  setFullRes(true);
                  fetchPreviewFrame(time, true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50 whitespace-nowrap"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>معاينة بالدقة الكاملة</span>
              </button>
            </div>

            {/* Whiteboard frame keeps its fixed paper white (#f6f6f1) regardless of UI theme */}
            <div className="flex min-h-[300px] items-center justify-center rounded-xl border border-[var(--border)] bg-[#f6f6f1] p-3 text-[#293848]">
              {!report?.allReadyForRender ? (
                <div className="max-w-md space-y-3 p-4 text-center">
                  <p className="text-sm font-bold text-[#293848]">المعاينة تحتاج تجهيز الأدوات المطلوبة أولاً</p>
                  <p className="text-xs leading-relaxed text-[#293848]/75">
                    تستخدم سبورة محرك <span className="font-mono-num">render.py</span> مباشرةً. اضغط الزر بالأسفل للبحث عن الأدوات وتثبيت مكتبات Python والخط وFFmpeg تلقائياً.
                  </p>
                  <button
                    type="button"
                    onClick={onOpenTools}
                    className="rounded-lg bg-[#293848] px-4 py-2 text-xs font-bold text-white hover:bg-[#1b6c96]"
                  >
                    تجهيز وتثبيت الأدوات تلقائياً
                  </button>
                </div>
              ) : frameError ? (
                <div className="w-full p-2">
                  <ErrorBox title="تعذّر رسم إطار المعاينة" message={frameError} />
                </div>
              ) : frameUrl ? (
                <img
                  src={frameUrl}
                  alt={`معاينة من render.py عند الثانية ${time.toFixed(1)}`}
                  className="max-h-[460px] w-auto rounded object-contain"
                />
              ) : (
                <p className="text-xs text-[#293848]/70">
                  {frameLoading ? 'جارٍ رسم الإطار عبر render.py...' : 'اختر لحظة زمنية للمعاينة'}
                </p>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="demo-scrubber" className="font-medium">اللحظة الزمنية</label>
                <span className="font-mono-num text-[var(--text-muted)]" dir="ltr">{time.toFixed(1)}s / 9.8s</span>
              </div>
              <input
                id="demo-scrubber"
                type="range"
                min={0.2}
                max={9.8}
                step={0.2}
                value={time}
                onChange={(e) => {
                  setFullRes(false);
                  setTime(Number(e.target.value));
                }}
                className="w-full accent-[var(--accent)]"
              />
              {boardInfo && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {boardInfo.scene.beats.map((b) => (
                    <button
                      key={b.index}
                      type="button"
                      onClick={() => {
                        setFullRes(false);
                        setTime(Number((b.end - 0.1).toFixed(1)));
                      }}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap"
                    >
                      {b.index}. {b.label} ({b.start.toFixed(1)}–{b.end.toFixed(1)}ث)
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <Volume2 className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                <span>صوت تجريبي إرشادي (WAV محلي بدون API)</span>
              </div>
              <audio controls src="/api/demo/audio" className="h-8 max-w-full" />
            </div>
          </div>
        </section>

        <aside className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold">تصدير الفيديو التجريبي</h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                ألوان الفيديو ثابتة ولا تتأثر بثيم الواجهة. يُفحص الفيديو الناتج عبر <span className="font-mono-num">FFprobe</span> قبل إظهار «تم الانتهاء».
              </p>
            </div>

            {!rendering ? (
              <button
                type="button"
                disabled={!report?.allReadyForRender}
                onClick={handleStartRender}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-45 whitespace-nowrap"
              >
                <Play className="h-4 w-4" />
                <span>تصدير MP4 ({resolution} · {aspect})</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCancelRender}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-2.5 text-sm font-bold text-[var(--danger)] whitespace-nowrap"
              >
                <Square className="h-4 w-4" />
                <span>إلغاء التصدير</span>
              </button>
            )}

            {renderState && (
              <div className="space-y-2 border-t border-[var(--border)] pt-3">
                {renderState.type === 'progress' && renderState.frame && renderState.total && (
                  <>
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span>إطار {renderState.frame} من {renderState.total}</span>
                      <span>
                        {progressPct}%
                        {renderState.etaSec !== null && renderState.etaSec !== undefined ? ` · ~${renderState.etaSec}ث` : ''}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
                      <div
                        className="h-full bg-[var(--accent)] transition-all duration-150"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </>
                )}

                {(renderState.type === 'start' || renderState.type === 'verifying' || renderState.type === 'cancelled') && (
                  <p className="text-xs text-[var(--text-muted)]">{renderState.message}</p>
                )}

                {renderState.type === 'error' && (
                  <ErrorBox
                    title="فشل التصدير التجريبي"
                    message={renderState.message || 'حدث خطأ أثناء إنشاء الفيديو.'}
                  />
                )}

                {renderState.type === 'done' && renderState.verification && (
                  <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/70 p-3 text-xs">
                    <div className="flex items-center gap-1.5 font-bold text-[var(--ok)]">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>تم الانتهاء وتم التحقق عبر FFprobe</span>
                    </div>
                    <div className="space-y-1 tabular-nums text-[var(--text-muted)]">
                      <p>الأبعاد: <span className="font-mono-num text-[var(--text)]">{renderState.verification.width}×{renderState.verification.height}</span></p>
                      <p>المدة: <span className="font-mono-num text-[var(--text)]">{renderState.verification.videoDuration.toFixed(2)}ث</span> (الصوت موجود)</p>
                      {renderState.fileSizeBytes && (
                        <p>الحجم: <span className="text-[var(--text)]">{formatSize(renderState.fileSizeBytes)}</span></p>
                      )}
                    </div>
                    {renderState.fileName && (
                      <>
                        <video
                          controls
                          src={`/api/demo/output/${encodeURIComponent(renderState.fileName)}`}
                          className="w-full rounded-lg border border-[var(--border)] bg-black"
                        />
                        <button
                          type="button"
                          onClick={() => handleOpenFolder(renderState.fileName)}
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-medium text-[var(--text)] hover:bg-[var(--surface-hover)]"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          <span>فتح مجلد الحفظ</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {folderMsg && <p className="text-xs text-[var(--danger)]">{folderMsg}</p>}
          </div>

          {outputs.length > 0 && (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">آخر الفيديوهات</h3>
                <button
                  type="button"
                  onClick={() => handleOpenFolder()}
                  className="text-xs text-[var(--accent)] hover:underline"
                >
                  فتح المجلد
                </button>
              </div>
              <ul className="space-y-2 text-xs">
                {outputs.slice(0, 4).map((f) => (
                  <li key={f.fileName} className="border-t border-[var(--border)] pt-2">
                    <a
                      href={f.url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono-num block truncate text-[var(--accent)] hover:underline"
                      dir="ltr"
                    >
                      {f.fileName}
                    </a>
                    <span className="text-[var(--text-muted)] tabular-nums">{formatSize(f.sizeBytes)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {boardInfo && !boardInfo.safety.ok && (
            <ErrorBox
              title="ملاحظات هامش الأمان"
              message={boardInfo.safety.issues.map((i) => i.message).join(' — ')}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
