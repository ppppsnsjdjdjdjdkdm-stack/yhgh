import { useEffect, useState, type ReactNode } from 'react';
import { RefreshCw, Trash2, X } from 'lucide-react';
import type {
  AspectRatio,
  EnvironmentReport,
  FpsPreset,
  LogEntry,
  ProjectRecord,
  ResolutionPreset,
  ThemeKey,
  VideoDefaults,
} from '../types';
import { ProvidersSettingsTab } from './ProvidersSettingsTab';
import { ToolsView } from './ToolsView';

function ModalShell({
  title,
  onClose,
  wide = false,
  children,
}: {
  title: string;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex max-h-[88vh] w-full flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] ${
          wide ? 'max-w-4xl' : 'max-w-md'
        }`}
        style={{ boxShadow: 'var(--shadow)' }}
      >
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-base font-bold">{title}</h2>
          <button
            type="button"
            aria-label="إغلاق"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function NewProjectModal({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (name: string) => Promise<string | null>;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErr('اكتب اسماً للمشروع أولاً.');
      return;
    }
    setBusy(true);
    setErr(null);
    const errorMsg = await onSubmit(name.trim());
    setBusy(false);
    if (errorMsg) setErr(errorMsg);
  };

  return (
    <ModalShell title="مشروع جديد" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="new-proj-name" className="mb-1.5 block text-sm font-medium">
            اسم المشروع
          </label>
          <input
            id="new-proj-name"
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="مثال: شرح نظرية فيثاغورس"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>
        {err && <p className="text-xs text-[var(--danger)]">{err}</p>}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {busy ? 'جارٍ الإنشاء...' : 'إنشاء وفتح المشروع'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function RenameProjectModal({
  project,
  onClose,
  onSubmit,
}: {
  project: ProjectRecord;
  onClose: () => void;
  onSubmit: (id: string, name: string) => Promise<string | null>;
}) {
  const [name, setName] = useState(project.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErr('اكتب اسماً صحيحاً للمشروع.');
      return;
    }
    setBusy(true);
    setErr(null);
    const errorMsg = await onSubmit(project.id, name.trim());
    setBusy(false);
    if (errorMsg) setErr(errorMsg);
  };

  return (
    <ModalShell title="إعادة تسمية المشروع" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          type="text"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
        />
        {err && <p className="text-xs text-[var(--danger)]">{err}</p>}
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {busy ? 'جارٍ الحفظ...' : 'حفظ الاسم'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function ConfirmDeleteModal({
  project,
  onClose,
  onConfirm,
}: {
  project: ProjectRecord;
  onClose: () => void;
  onConfirm: (id: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  return (
    <ModalShell title="تأكيد حذف المشروع" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-[var(--text-muted)]">
          هل أنت متأكد من حذف مشروع <span className="font-bold text-[var(--text)]">«{project.name}»</span> وجميع ملفاته من الجهاز؟ لا يمكن التراجع عن هذا الإجراء.
        </p>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            إلغاء
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm(project.id);
              setBusy(false);
            }}
            className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-5 py-2 text-sm font-bold text-[var(--danger)] hover:opacity-90 disabled:opacity-50"
          >
            {busy ? 'جارٍ الحذف...' : 'نعم، احذف المشروع'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function UpdatesAndToolsModal({
  version,
  report,
  loading,
  error,
  onRefresh,
  onOverrideSaved,
  onClose,
}: {
  version: string;
  report: EnvironmentReport | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOverrideSaved: (next: EnvironmentReport) => void;
  onClose: () => void;
}) {
  return (
    <ModalShell title={`التحديثات وفحص الأدوات · v${version}`} onClose={onClose} wide>
      <div className="space-y-6">
        <ToolsView
          report={report}
          loading={loading}
          error={error}
          onRefresh={onRefresh}
          onOverrideSaved={onOverrideSaved}
        />

        <div className="border-t border-[var(--border)] pt-4 text-xs leading-relaxed text-[var(--text-muted)]">
          الإصدار الحالي المثبّت: <span className="font-mono-num text-[var(--text)]">v{version}</span> ·
          ميزة التحديث التلقائي من مستودع GitHub ستُفعَّل في المرحلة الأخيرة دون المساس بمشاريعك أو ملفاتك أو خط <span className="font-mono-num">Tajawal-Bold.ttf</span>.
        </div>
      </div>
    </ModalShell>
  );
}

export function LogModal({
  logs,
  loading,
  onRefresh,
  onClear,
  onClose,
}: {
  logs: LogEntry[];
  loading: boolean;
  onRefresh: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const levelLabel = { info: 'عملية', warn: 'تنبيه', error: 'خطأ' };
  const levelColor = {
    info: 'text-[var(--text-muted)]',
    warn: 'text-[var(--warn)]',
    error: 'text-[var(--danger)]',
  };

  return (
    <ModalShell title="سجل العمليات الحقيقية" onClose={onClose} wide>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[var(--text-muted)]">
            يعرض هذا السجل العمليات والأخطاء الفعلية المحفوظة محلياً دون أي مفاتيح أو أسرار.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
            {logs.length > 0 && (
              <button
                type="button"
                onClick={onClear}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-[var(--text-muted)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>مسح السجل</span>
              </button>
            )}
          </div>
        </div>

        {logs.length === 0 ? (
          <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 py-10 text-center text-sm text-[var(--text-muted)]">
            لا توجد عمليات مسجلة حتى الآن.
          </p>
        ) : (
          <div className="max-h-[55vh] divide-y divide-[var(--border)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/30">
            {logs.map((entry) => (
              <div key={entry.id} className="flex flex-col gap-1 px-4 py-3 text-xs sm:flex-row sm:items-start sm:gap-3">
                <span className="font-mono-num shrink-0 text-[var(--text-muted)]" dir="ltr">
                  {new Date(entry.ts).toLocaleTimeString('en-GB', { hour12: false })}
                </span>
                <span className={`w-12 shrink-0 font-bold ${levelColor[entry.level]}`}>
                  {levelLabel[entry.level]}
                </span>
                <span className="shrink-0 font-bold text-[var(--text)]">{entry.scope}</span>
                <span className="min-w-0 flex-1 break-words leading-relaxed text-[var(--text)]/90">
                  {entry.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </ModalShell>
  );
}

export function SettingsModal({
  theme,
  defaults,
  initialTab = 'providers',
  report,
  toolsLoading,
  toolsError,
  onRefreshTools,
  onOverrideSaved,
  onSave,
  onToast,
  onClose,
}: {
  theme: ThemeKey;
  defaults: VideoDefaults;
  initialTab?: 'providers' | 'tools' | 'appearance';
  report: EnvironmentReport | null;
  toolsLoading: boolean;
  toolsError: string | null;
  onRefreshTools: () => void;
  onOverrideSaved: (next: EnvironmentReport) => void;
  onSave: (nextTheme: ThemeKey, nextDefaults: VideoDefaults) => Promise<void>;
  onToast?: (msg: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'providers' | 'tools' | 'appearance'>(initialTab);
  const [localTheme, setLocalTheme] = useState<ThemeKey>(theme);
  const [aspect, setAspect] = useState<AspectRatio>(defaults.aspect);
  const [resolution, setResolution] = useState<ResolutionPreset>(defaults.resolution);
  const [fps, setFps] = useState<FpsPreset>(defaults.fps);
  const [saving, setSaving] = useState(false);

  return (
    <ModalShell title="الإعدادات" onClose={onClose} wide>
      <div className="space-y-5 text-sm">
        {/* 3 Clear Tabs inside Settings */}
        <div
          role="tablist"
          aria-label="أقسام الإعدادات"
          className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1"
        >
          {(
            [
              ['providers', 'مزودو الذكاء الاصطناعي'],
              ['tools', 'فحص الأدوات'],
              ['appearance', 'المظهر والافتراضيات'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`rounded-lg px-4 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
                tab === key
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'providers' && <ProvidersSettingsTab onChanged={onToast} />}

        {tab === 'tools' && (
          <ToolsView
            report={report}
            loading={toolsLoading}
            error={toolsError}
            onRefresh={onRefreshTools}
            onOverrideSaved={onOverrideSaved}
          />
        )}

        {tab === 'appearance' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <p className="font-bold">ثيم الواجهة</p>
              <p className="text-xs text-[var(--text-muted)]">
                يتغير مظهر الأداة فقط، وتبقى ألوان السبورة داخل الفيديو ثابتة.
              </p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['night', 'ليل أزرق'],
                    ['forest', 'غابة هادية'],
                    ['day', 'نهار'],
                  ] as Array<[ThemeKey, string]>
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setLocalTheme(k)}
                    className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                      localTheme === k
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="font-bold">مقاس الفيديو الافتراضي</p>
              <div className="grid grid-cols-3 gap-2">
                {(['16:9', '9:16', '1:1'] as AspectRatio[]).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setAspect(a)}
                    className={`font-mono-num rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                      aspect === a
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <p className="font-bold">الدقة الافتراضية</p>
                <div className="grid grid-cols-2 gap-2">
                  {(['720p', '1080p'] as ResolutionPreset[]).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setResolution(r)}
                      className={`font-mono-num rounded-xl border px-2 py-2 text-xs font-bold transition-colors ${
                        resolution === r
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="font-bold">الإطارات في الثانية</p>
                <div className="grid grid-cols-2 gap-2">
                  {([24, 30] as FpsPreset[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFps(f)}
                      className={`font-mono-num rounded-xl border px-2 py-2 text-xs font-bold transition-colors ${
                        fps === f
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-sm text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
              >
                إغلاق
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  await onSave(localTheme, { aspect, resolution, fps });
                  setSaving(false);
                }}
                className="rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {saving ? 'جارٍ الحفظ...' : 'حفظ المظهر والافتراضيات'}
              </button>
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

