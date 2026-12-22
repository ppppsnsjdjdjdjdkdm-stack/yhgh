import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Square,
  XCircle,
} from 'lucide-react';
import type { EnvironmentReport, ToolCheckResult, ToolKey } from '../types';
import { ErrorBox } from './ErrorBox';

export type InstallTarget = 'all' | 'python' | 'pythonPackages' | 'ffmpeg' | 'font';

interface ToolsViewProps {
  report: EnvironmentReport | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOverrideSaved: (next: EnvironmentReport) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 بايت';
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} كيلوبايت`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} ميجابايت`;
}

export function ToolsView({ report, loading, error, onRefresh, onOverrideSaved }: ToolsViewProps) {
  const [editingKey, setEditingKey] = useState<ToolKey | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [savingKey, setSavingKey] = useState<ToolKey | null>(null);
  const [overrideError, setOverrideError] = useState<string | null>(null);

  const [installingTarget, setInstallingTarget] = useState<InstallTarget | null>(null);
  const [installStatus, setInstallStatus] = useState<string | null>(null);
  const [installLogs, setInstallLogs] = useState<string[]>([]);
  const [installError, setInstallError] = useState<string | null>(null);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    return () => {
      if (esRef.current) esRef.current.close();
    };
  }, []);

  const startInstall = (target: InstallTarget) => {
    if (esRef.current) esRef.current.close();
    setInstallingTarget(target);
    setInstallError(null);
    setInstallLogs([]);
    setInstallStatus('جارٍ بدء الفحص والتجهيز التلقائي...');

    const es = new EventSource(`/api/tools/install-stream?target=${encodeURIComponent(target)}`);
    esRef.current = es;

    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data) as {
          type: 'start' | 'step' | 'log' | 'done' | 'error' | 'cancelled';
          message?: string;
          report?: EnvironmentReport;
        };
        if (data.type === 'start' || data.type === 'step') {
          if (data.message) {
            setInstallStatus(data.message);
            setInstallLogs((prev) => [...prev.slice(-40), data.message!]);
          }
        } else if (data.type === 'log' && data.message) {
          setInstallLogs((prev) => [...prev.slice(-40), data.message!]);
        } else if (data.type === 'done') {
          if (data.report) onOverrideSaved(data.report);
          setInstallStatus(data.message || 'اكتمل التجهيز التلقائي.');
          setInstallingTarget(null);
          es.close();
          esRef.current = null;
        } else if (data.type === 'cancelled') {
          setInstallStatus(data.message || 'تم إيقاف التثبيت.');
          setInstallingTarget(null);
          es.close();
          esRef.current = null;
        } else if (data.type === 'error') {
          setInstallError(data.message || 'حدث خطأ أثناء التثبيت التلقائي.');
          setInstallingTarget(null);
          es.close();
          esRef.current = null;
        }
      } catch {
        // ignore parse errors
      }
    };

    es.onerror = () => {
      setInstallingTarget(null);
      setInstallError((curr) => curr || 'انقطع الاتصال بخدمة التجهيز التلقائي.');
      es.close();
      esRef.current = null;
    };
  };

  const cancelInstall = async () => {
    try {
      await fetch('/api/tools/install-cancel', { method: 'POST' });
    } catch {
      // ignore
    }
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    setInstallingTarget(null);
    setInstallStatus('تم إيقاف التثبيت.');
  };

  const startEdit = (tool: ToolCheckResult) => {
    setOverrideError(null);
    setEditingKey(tool.key);
    setManualInput(tool.path || '');
  };

  const handleSaveOverride = async (key: ToolKey, nextPath: string | null) => {
    setSavingKey(key);
    setOverrideError(null);
    try {
      const res = await fetch('/api/tools/override', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: key, path: nextPath }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOverrideError(data.error || 'تعذّر حفظ المسار.');
        return;
      }
      setEditingKey(null);
      setManualInput('');
      if (data.report) onOverrideSaved(data.report);
    } catch (err) {
      setOverrideError(err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بالخادم المحلي.');
    } finally {
      setSavingKey(null);
    }
  };

  const toolsOrder: ToolKey[] = ['python', 'ffmpeg', 'ffprobe', 'node'];

  const installTargetForTool = (key: ToolKey): InstallTarget | null => {
    if (key === 'python') return 'python';
    if (key === 'ffmpeg' || key === 'ffprobe') return 'ffmpeg';
    return null;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[var(--text-muted)]">
          تبحث سبورة تلقائياً عن الأدوات على جهازك وتستطيع تثبيت وتجهيز أي عنصر ناقص بضغطة واحدة.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {report && !report.allReadyForRender && !installingTarget && (
            <button
              type="button"
              onClick={() => startInstall('all')}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>تجهيز وتثبيت الكل تلقائياً</span>
            </button>
          )}
          {installingTarget && (
            <button
              type="button"
              onClick={cancelInstall}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-2 text-xs font-bold text-[var(--danger)] whitespace-nowrap"
            >
              <Square className="h-3.5 w-3.5" />
              <span>إيقاف</span>
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || Boolean(installingTarget)}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'جارٍ الفحص...' : 'إعادة الفحص'}</span>
          </button>
        </div>
      </div>

      {error && <ErrorBox title="تعذّر فحص الأدوات" message={error} />}
      {installError && <ErrorBox title="تعذّر التجهيز التلقائي" message={installError} />}
      {overrideError && (
        <ErrorBox
          title="لم يُحفظ المسار اليدوي"
          message={overrideError}
          hint="أدخل المسار الكامل لملف التشغيل (يدعم المسارات العربية والمسافات)."
        />
      )}

      {(installStatus || installLogs.length > 0) && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/70 p-3.5 space-y-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-[var(--text)]">
            {installingTarget ? (
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-[var(--ok)]" />
            )}
            <span>{installStatus}</span>
          </div>
          {installLogs.length > 0 && (
            <pre
              dir="auto"
              className="font-mono-num max-h-36 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]"
            >
              {installLogs.join('\n')}
            </pre>
          )}
        </div>
      )}

      {report && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/70 px-4 py-3 text-sm">
            <div className="flex items-center gap-2">
              {report.allReadyForRender ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ok)]" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0 text-[var(--warn)]" />
              )}
              <span className="font-bold">
                {report.allReadyForRender
                  ? 'جميع الأدوات جاهزة للمعاينة وتصدير الفيديو'
                  : `ينقص تجهيز ${report.summaryIssues.length} عنصر — اضغط «تجهيز وتثبيت الكل تلقائياً»`}
              </span>
            </div>
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              {report.isWindows ? 'Windows' : report.platform} · {new Date(report.checkedAt).toLocaleTimeString('ar-EG')}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {toolsOrder.map((key) => {
              const tool = report.tools[key];
              const isEditing = editingKey === key;
              const autoTarget = installTargetForTool(key);
              return (
                <div
                  key={key}
                  className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {tool.ok ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ok)]" />
                        ) : (
                          <XCircle className="h-4 w-4 shrink-0 text-[var(--danger)]" />
                        )}
                        <h3 className="text-sm font-bold">{tool.label}</h3>
                      </div>
                      <span className="text-xs text-[var(--text-muted)]">
                        {tool.ok ? 'متاح' : 'ناقص'}
                        {tool.source === 'manual' ? ' · يدوي' : tool.source === 'auto' ? ' · تلقائي' : ''}
                      </span>
                    </div>

                    <div className="mt-2.5 space-y-1 text-xs">
                      <p className="font-mono-num break-all text-[var(--text)]" dir="ltr">
                        {tool.version || '—'}
                      </p>
                      <p className="font-mono-num break-all text-[var(--text-muted)]" dir="ltr">
                        {tool.path || 'لم يتم العثور عليه'}
                      </p>
                    </div>

                    {!tool.ok && tool.error && (
                      <p className="mt-2 text-xs leading-relaxed text-[var(--warn)]">
                        {tool.error} {tool.hint ? `— ${tool.hint}` : ''}
                      </p>
                    )}
                  </div>

                  <div className="mt-3 border-t border-[var(--border)] pt-2.5">
                    {!isEditing ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {!tool.ok && autoTarget && (
                          <button
                            type="button"
                            disabled={Boolean(installingTarget)}
                            onClick={() => startInstall(autoTarget)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50 whitespace-nowrap"
                          >
                            <Download className="h-3 w-3" />
                            <span>تثبيت تلقائي</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => startEdit(tool)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          <span>مسار يدوي</span>
                        </button>
                        {tool.source === 'manual' && (
                          <button
                            type="button"
                            onClick={() => handleSaveOverride(key, null)}
                            disabled={savingKey === key}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] whitespace-nowrap"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>إرجاع تلقائي</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <input
                          dir="ltr"
                          type="text"
                          value={manualInput}
                          onChange={(e) => setManualInput(e.target.value)}
                          placeholder={key === 'python' ? 'C:\\Python312\\python.exe' : `C:\\ffmpeg\\bin\\${key}.exe`}
                          className="font-mono-num w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-left text-xs text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={savingKey === key || !manualInput.trim()}
                            onClick={() => handleSaveOverride(key, manualInput)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                          >
                            <Save className="h-3 w-3" />
                            <span>{savingKey === key ? 'جارٍ التجربة...' : 'حفظ والتحقق'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingKey(null);
                              setOverrideError(null);
                            }}
                            className="rounded-lg px-2.5 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-4 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  {report.pythonCaps.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ok)]" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0 text-[var(--danger)]" />
                  )}
                  <h3 className="text-sm font-bold">مكتبات Python وتشكيل العربية</h3>
                </div>
                <div className="mt-2.5 space-y-1 text-[var(--text-muted)]">
                  <p>Pillow: <span className="font-mono-num text-[var(--text)]">{report.pythonCaps.pillowVersion || 'غير مثبّت'}</span></p>
                  <p>libraqm: <span className="text-[var(--text)]">{report.pythonCaps.hasRaqm ? 'مدعوم' : 'غير متاح'}</span></p>
                  <p>
                    arabic-reshaper + python-bidi:{' '}
                    <span className="text-[var(--text)]">
                      {report.pythonCaps.hasArabicReshaper && report.pythonCaps.hasPythonBidi ? 'مثبّت' : 'غير مكتمل'}
                    </span>
                  </p>
                </div>
                {report.pythonCaps.error && (
                  <p className="mt-2 text-[var(--warn)]">{report.pythonCaps.error}</p>
                )}
              </div>
              {!report.pythonCaps.ok && report.tools.python.ok && (
                <div className="mt-3 border-t border-[var(--border)] pt-2.5">
                  <button
                    type="button"
                    disabled={Boolean(installingTarget)}
                    onClick={() => startInstall('pythonPackages')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <Download className="h-3 w-3" />
                    <span>تثبيت مكتبات Python تلقائياً</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-4 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  {report.tajawalFont.ok && report.renderScriptExists ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ok)]" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0 text-[var(--danger)]" />
                  )}
                  <h3 className="text-sm font-bold">محرك render.py وخط Tajawal</h3>
                </div>
                <div className="mt-2.5 space-y-1 text-[var(--text-muted)]">
                  <p>
                    render.py: <span className="text-[var(--text)]">{report.renderScriptExists ? 'موجود' : 'مفقود'}</span>
                  </p>
                  <p>
                    Tajawal-Bold.ttf:{' '}
                    <span className="text-[var(--text)]">
                      {report.tajawalFont.ok ? `موجود (${formatBytes(report.tajawalFont.sizeBytes)})` : 'غير موجود بعد'}
                    </span>
                  </p>
                </div>
                {report.tajawalFont.error && (
                  <p className="mt-2 text-[var(--warn)]">{report.tajawalFont.hint}</p>
                )}
              </div>
              {!report.tajawalFont.ok && (
                <div className="mt-3 border-t border-[var(--border)] pt-2.5">
                  <button
                    type="button"
                    disabled={Boolean(installingTarget)}
                    onClick={() => startInstall('font')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <Download className="h-3 w-3" />
                    <span>تحميل خط Tajawal-Bold.ttf تلقائياً</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
