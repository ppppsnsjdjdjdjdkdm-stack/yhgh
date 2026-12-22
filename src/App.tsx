import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileText,
  PenTool,
  Plus,
  Settings,
} from 'lucide-react';
import { DemoView } from './components/DemoView';
import {
  ConfirmDeleteModal,
  LogModal,
  NewProjectModal,
  RenameProjectModal,
  SettingsModal,
  UpdatesAndToolsModal,
} from './components/Modals';
import { ProjectCard } from './components/ProjectCard';
import { ProjectWorkspace } from './components/ProjectWorkspace';
import type {
  EnvironmentReport,
  LogEntry,
  PreferencesResponse,
  ProjectRecord,
  ThemeKey,
  VideoDefaults,
} from './types';

type ActiveModal =
  | null
  | { type: 'new' }
  | { type: 'rename'; project: ProjectRecord }
  | { type: 'delete'; project: ProjectRecord }
  | { type: 'updates' }
  | { type: 'logs' }
  | { type: 'settings'; tab?: 'providers' | 'tools' | 'appearance' };

const THEME_OPTIONS: Array<{ key: ThemeKey; label: string }> = [
  { key: 'night', label: 'ليل أزرق' },
  { key: 'forest', label: 'غابة هادية' },
  { key: 'day', label: 'نهار' },
];

export default function App() {
  const [version, setVersion] = useState('0.1.0');
  const [theme, setTheme] = useState<ThemeKey>('night');
  const [defaults, setDefaults] = useState<VideoDefaults>({
    aspect: '16:9',
    resolution: '720p',
    fps: 24,
  });

  const [report, setReport] = useState<EnvironmentReport | null>(null);
  const [toolsLoading, setToolsLoading] = useState(true);
  const [toolsError, setToolsError] = useState<string | null>(null);

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [activeProject, setActiveProject] = useState<ProjectRecord | null>(null);
  const [thumbVersion, setThumbVersion] = useState(1);

  const [modal, setModal] = useState<ActiveModal>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const [reportCopied, setReportCopied] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2600);
  }, []);

  // Apply selected UI theme (video whiteboard colors remain fixed in render.py).
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const loadPreferences = useCallback(async () => {
    try {
      const res = await fetch('/api/preferences');
      if (res.ok) {
        const data = (await res.json()) as PreferencesResponse;
        setVersion(data.version || '0.1.0');
        setTheme(data.theme || 'night');
        if (data.defaults) setDefaults(data.defaults);
      }
    } catch {
      // keep default theme
    }
  }, []);

  const loadTools = useCallback(async () => {
    setToolsLoading(true);
    setToolsError(null);
    try {
      const res = await fetch('/api/tools');
      const data = await res.json();
      if (!res.ok) {
        setToolsError(data.error || 'تعذّر قراءة حالة الأدوات المحلية.');
        return;
      }
      setReport(data as EnvironmentReport);
    } catch (err) {
      setToolsError(err instanceof Error ? err.message : 'تعذّر الاتصال بخادم سبورة المحلي.');
    } finally {
      setToolsLoading(false);
    }
  }, []);

  const loadProjects = useCallback(async () => {
    setProjectsLoading(true);
    try {
      const res = await fetch('/api/projects');
      if (res.ok) {
        const data = await res.json();
        setProjects(data.projects || []);
        if (data.version) setVersion(data.version);
      }
    } catch {
      // ignore
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const res = await fetch('/api/logs');
      if (res.ok) {
        const data = await res.json();
        setLogs(data.logs || []);
      }
    } catch {
      // ignore
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPreferences();
    loadTools();
    loadProjects();
  }, [loadPreferences, loadTools, loadProjects]);

  const handleChangeTheme = async (nextTheme: ThemeKey) => {
    setTheme(nextTheme);
    try {
      await fetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: nextTheme }),
      });
    } catch {
      // UI still updated
    }
  };

  const handleSaveSettings = async (nextTheme: ThemeKey, nextDefaults: VideoDefaults) => {
    setTheme(nextTheme);
    setDefaults(nextDefaults);
    try {
      const res = await fetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: nextTheme, defaults: nextDefaults }),
      });
      if (res.ok) showToast('تم حفظ الإعدادات.');
    } catch {
      showToast('تعذّر حفظ الإعدادات.');
    }
  };

  const handleCopyReport = async () => {
    try {
      const res = await fetch('/api/report');
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'تعذّر تجهيز تقرير المشكلة.');
        return;
      }
      try {
        await navigator.clipboard.writeText(data.reportText);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = data.reportText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setReportCopied(true);
      showToast('تم نسخ تقرير المشكلة (بدون أي مفاتيح).');
      setTimeout(() => setReportCopied(false), 2000);
    } catch {
      showToast('تعذّر نسخ تقرير المشكلة إلى الحافظة.');
    }
  };

  const handleCreateProject = async (name: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذّر إنشاء المشروع.';
      await loadProjects();
      setModal(null);
      setActiveProject(data.project as ProjectRecord);
      showToast(`تم إنشاء مشروع «${name}».`);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'تعذّر إنشاء المشروع.';
    }
  };

  const handleOpenDemo = async () => {
    try {
      const res = await fetch('/api/projects/demo', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'تعذّر فتح المشروع التجريبي.');
        return;
      }
      await loadProjects();
      setActiveProject(data.project as ProjectRecord);
    } catch {
      showToast('تعذّر فتح المشروع التجريبي.');
    }
  };

  const handleRenameProject = async (id: string, name: string): Promise<string | null> => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذّر إعادة تسمية المشروع.';
      await loadProjects();
      setActiveProject((curr) => (curr && curr.id === id ? (data.project as ProjectRecord) : curr));
      setModal(null);
      showToast('تم تحديث اسم المشروع.');
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'تعذّر إعادة التسمية.';
    }
  };

  const handleDuplicateProject = async (project: ProjectRecord) => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/duplicate`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'تعذّر نسخ المشروع.');
        return;
      }
      await loadProjects();
      showToast(`تم نسخ المشروع بنجاح.`);
    } catch {
      showToast('تعذّر نسخ المشروع.');
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        showToast(data.error || 'تعذّر حذف المشروع.');
        return;
      }
      await loadProjects();
      setActiveProject((curr) => (curr && curr.id === id ? null : curr));
      setModal(null);
      showToast('تم حذف المشروع.');
    } catch {
      showToast('تعذّر حذف المشروع.');
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Single-row top bar matching reference layout order & spacing */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--header)]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-4 px-6 py-3.5">
          {/* Right (RTL start): icon + «سبورة» + version */}
          <button
            type="button"
            onClick={() => setActiveProject(null)}
            className="flex items-center gap-3 whitespace-nowrap shrink-0 focus:outline-none"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-[var(--accent)]">
              <PenTool className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-lg font-bold tracking-tight text-[var(--text)]">سبورة</span>
            <span className="font-mono-num rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
              v{version}
            </span>
          </button>

          {/* Left (RTL end): theme switcher -> التحديثات -> تقرير المشكلة -> السجل -> الإعدادات */}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <div
              role="group"
              aria-label="تغيير ثيم الواجهة"
              className="flex items-center gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1"
            >
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => handleChangeTheme(opt.key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    theme === opt.key
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setModal({ type: 'updates' })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-xs font-bold text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>التحديثات</span>
            </button>

            <button
              type="button"
              onClick={handleCopyReport}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)] whitespace-nowrap shrink-0"
            >
              {reportCopied ? (
                <Check className="h-3.5 w-3.5 text-[var(--ok)]" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{reportCopied ? 'تم النسخ' : 'تقرير المشكلة'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setModal({ type: 'logs' });
                loadLogs();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)] whitespace-nowrap shrink-0"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>السجل</span>
            </button>

            <button
              type="button"
              onClick={() => setModal({ type: 'settings' })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-xs font-bold text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              <span>الإعدادات</span>
            </button>
          </div>
        </div>
      </header>

      {/* Small quiet top notice ONLY when a tool or font is missing */}
      {report && !report.allReadyForRender && (
        <div
          className="border-b"
          style={{
            backgroundColor: 'var(--warn-bg)',
            borderColor: 'var(--warn-border)',
          }}
        >
          <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-2 px-6 py-2 text-xs">
            <div className="flex items-center gap-2 text-[var(--text)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--warn)]" aria-hidden="true" />
              <span>
                ينقص تجهيز {report.summaryIssues.length} عنصر لتصدير الفيديو ({report.summaryIssues[0]})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setModal({ type: 'settings', tab: 'tools' })}
              className="rounded-lg bg-[var(--accent)] px-3 py-1 font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] whitespace-nowrap"
            >
              تجهيز وتثبيت تلقائي
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-[1380px] px-6 py-8">
        {!activeProject ? (
          <div className="space-y-8">
            {/* Projects home header row matching screenshot */}
            <div className="flex flex-wrap items-start justify-between gap-5">
              <div>
                <h1 className="text-3xl font-bold tracking-tight text-[var(--text)]">مشاريع سبورة</h1>
                <p className="mt-1.5 text-sm text-[var(--text-muted)]">
                  أنشئ مشروع فيديو سبورة بيضاء عربي جديد أو جرّب المشروع التجريبي المبني بالقوالب محلياً بالكامل.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenDemo}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-6 py-3 text-sm font-bold text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap"
                >
                  مشروع تجريبي
                </button>
                <button
                  type="button"
                  onClick={() => setModal({ type: 'new' })}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-6 py-3 text-sm font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>مشروع جديد</span>
                </button>
              </div>
            </div>

            {projectsLoading ? (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                {[0, 1].map((n) => (
                  <div
                    key={n}
                    className="h-[340px] rounded-2xl border border-[var(--border)] bg-[var(--surface)]/60"
                  />
                ))}
              </div>
            ) : projects.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)]/50 px-6 py-16 text-center">
                <p className="text-base font-bold text-[var(--text)]">لا توجد مشاريع بعد</p>
                <p className="mt-1.5 max-w-md text-sm text-[var(--text-muted)]">
                  اضغط «+ مشروع جديد» لإنشاء أول مشروع على جهازك، أو افتح «مشروع تجريبي» لاختبار محرك الرسم وتصدير MP4 فوراً دون API.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={handleOpenDemo}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-5 py-2.5 text-sm font-bold text-[var(--text)] hover:bg-[var(--surface-hover)]"
                  >
                    مشروع تجريبي
                  </button>
                  <button
                    type="button"
                    onClick={() => setModal({ type: 'new' })}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    <Plus className="h-4 w-4" />
                    <span>مشروع جديد</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                {projects.map((p) => (
                  <ProjectCard
                    key={p.id}
                    project={p}
                    thumbVersion={thumbVersion}
                    onOpen={async (proj) => {
                      setActiveProject(proj);
                      try {
                        const res = await fetch(`/api/projects/${encodeURIComponent(proj.id)}`);
                        if (res.ok) {
                          const data = await res.json();
                          if (data.project) setActiveProject(data.project as ProjectRecord);
                        }
                      } catch {
                        // keep cached summary
                      }
                    }}
                    onRename={(proj) => setModal({ type: 'rename', project: proj })}
                    onDuplicate={handleDuplicateProject}
                    onDelete={(proj) => setModal({ type: 'delete', project: proj })}
                  />
                ))}
              </div>
            )}
          </div>
        ) : activeProject.kind === 'demo' ? (
          <DemoView
            report={report}
            defaults={defaults}
            onBack={() => {
              setActiveProject(null);
              loadProjects();
              setThumbVersion((v) => v + 1);
            }}
            onThumbnailUpdated={() => {
              setThumbVersion((v) => v + 1);
              loadProjects();
            }}
            onOpenTools={() => setModal({ type: 'updates' })}
          />
        ) : (
          <ProjectWorkspace
            project={activeProject}
            report={report}
            onProjectUpdated={(next) => {
              setActiveProject(next);
              setProjects((prev) => prev.map((p) => (p.id === next.id ? next : p)));
            }}
            onBack={() => {
              setActiveProject(null);
              loadProjects();
            }}
            onRename={(proj) => setModal({ type: 'rename', project: proj })}
            onDelete={(proj) => setModal({ type: 'delete', project: proj })}
            onOpenSettings={(tab = 'providers') => setModal({ type: 'settings', tab })}
            onToast={showToast}
          />
        )}
      </main>

      {/* Modals */}
      {modal?.type === 'new' && (
        <NewProjectModal onClose={() => setModal(null)} onSubmit={handleCreateProject} />
      )}
      {modal?.type === 'rename' && (
        <RenameProjectModal
          project={modal.project}
          onClose={() => setModal(null)}
          onSubmit={handleRenameProject}
        />
      )}
      {modal?.type === 'delete' && (
        <ConfirmDeleteModal
          project={modal.project}
          onClose={() => setModal(null)}
          onConfirm={handleDeleteProject}
        />
      )}
      {modal?.type === 'updates' && (
        <UpdatesAndToolsModal
          version={version}
          report={report}
          loading={toolsLoading}
          error={toolsError}
          onRefresh={loadTools}
          onOverrideSaved={(next) => setReport(next)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'logs' && (
        <LogModal
          logs={logs}
          loading={logsLoading}
          onRefresh={loadLogs}
          onClear={async () => {
            await fetch('/api/logs', { method: 'DELETE' });
            loadLogs();
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'settings' && (
        <SettingsModal
          theme={theme}
          defaults={defaults}
          initialTab={modal.tab || 'providers'}
          report={report}
          toolsLoading={toolsLoading}
          toolsError={toolsError}
          onRefreshTools={loadTools}
          onOverrideSaved={(next) => setReport(next)}
          onSave={handleSaveSettings}
          onToast={showToast}
          onClose={() => setModal(null)}
        />
      )}

      {/* Subtle feedback toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-5 z-50 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs font-bold text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow)' }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
