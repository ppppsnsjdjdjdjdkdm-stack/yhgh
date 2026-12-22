import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  Pencil,
  Settings,
  Trash2,
} from 'lucide-react';
import type { EnvironmentReport, ProjectRecord, ProjectStage } from '../types';
import { AnimateTab } from './AnimateTab';
import { InputsTab } from './InputsTab';

interface ProjectWorkspaceProps {
  project: ProjectRecord;
  report: EnvironmentReport | null;
  onProjectUpdated: (next: ProjectRecord) => void;
  onBack: () => void;
  onRename: (project: ProjectRecord) => void;
  onDelete: (project: ProjectRecord) => void;
  onOpenSettings: (tab?: 'providers' | 'tools' | 'appearance') => void;
  onToast: (msg: string) => void;
}

const STEPS: Array<{ key: ProjectStage; num: number; label: string }> = [
  { key: 'inputs', num: 1, label: 'المدخلات' },
  { key: 'animate', num: 2, label: 'التحريك' },
  { key: 'export', num: 3, label: 'الإخراج' },
];

export function ProjectWorkspace({
  project,
  report,
  onProjectUpdated,
  onBack,
  onRename,
  onDelete,
  onOpenSettings,
  onToast,
}: ProjectWorkspaceProps) {
  const [stage, setStage] = useState<ProjectStage>(project.stage || 'inputs');

  useEffect(() => {
    setStage(project.stage || 'inputs');
  }, [project.id, project.stage]);

  const handleSelectStage = async (next: ProjectStage) => {
    setStage(next);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/stage`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: next }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.project) onProjectUpdated(data.project as ProjectRecord);
      }
    } catch {
      // UI still switched
    }
  };

  return (
    <div className="space-y-6">
      {/* Workspace top bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap"
          >
            <ArrowRight className="h-4 w-4" />
            <span>العودة للمشاريع</span>
          </button>
          <h1 className="truncate text-2xl font-bold">{project.name}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenSettings('providers')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-xs font-bold text-[var(--text)] hover:bg-[var(--surface-hover)] whitespace-nowrap"
          >
            <Settings className="h-3.5 w-3.5" />
            <span>الإعدادات</span>
          </button>
          <button
            type="button"
            onClick={() => onRename(project)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] whitespace-nowrap"
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>إعادة تسمية</span>
          </button>
          <button
            type="button"
            onClick={() => onDelete(project)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3.5 py-2 text-xs font-medium text-[var(--text-muted)] hover:border-[var(--danger-border)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)] whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>حذف</span>
          </button>
        </div>
      </div>

      {/* 3 Visible Project Steps at Top */}
      <nav
        aria-label="خطوات المشروع"
        className="grid grid-cols-3 gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5"
      >
        {STEPS.map((st) => {
          const active = stage === st.key;
          return (
            <button
              key={st.key}
              type="button"
              onClick={() => handleSelectStage(st.key)}
              className={`flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
              }`}
            >
              <span
                className={`font-mono-num flex h-6 w-6 items-center justify-center rounded-md text-xs ${
                  active
                    ? 'bg-black/15 text-[var(--accent-fg)]'
                    : 'bg-[var(--surface-2)] text-[var(--text)]'
                }`}
              >
                {st.num}
              </span>
              <span>{st.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Step Content */}
      {stage === 'inputs' && (
        <InputsTab
          project={project}
          onProjectUpdated={onProjectUpdated}
          onGoToAnimate={() => handleSelectStage('animate')}
          onToast={onToast}
        />
      )}

      {stage === 'animate' && (
        <AnimateTab
          project={project}
          report={report}
          onProjectUpdated={onProjectUpdated}
          onOpenSettings={onOpenSettings}
          onToast={onToast}
        />
      )}

      {stage === 'export' && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-5">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="h-5 w-5 text-[var(--accent)]" />
            <div>
              <h2 className="text-base font-bold">ملخص الإخراج النهائي</h2>
              <p className="text-xs text-[var(--text-muted)]">
                ألوان الفيديو تبقى ثابتة دائماً على خلفية السبورة الورقية الدافئة مهما تغيّر ثيم الواجهة.
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-4 border-y border-[var(--border)] py-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-[var(--text-muted)]">المقاس والدقة</dt>
              <dd className="font-mono-num mt-1 font-bold">
                {project.defaults.aspect} · {project.defaults.resolution} · {project.defaults.fps}fps
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">ملف الصوت</dt>
              <dd className="mt-1 font-bold">
                {project.audio ? `${project.audio.durationSec ? project.audio.durationSec.toFixed(1) + 'ث' : 'مرفوع'}` : 'غير مرفوع بعد'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">المقاطع / المشاهد</dt>
              <dd className="mt-1 font-bold">
                {project.srt.segments.length} مقطع · {project.scenes.length} مشهد
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">مجلد حفظ المشروع</dt>
              <dd className="font-mono-num mt-1 truncate text-xs text-[var(--text-muted)]" dir="ltr">
                data/projects/{project.id}/output
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            {report?.allReadyForRender ? (
              <span className="inline-flex items-center gap-1.5 font-bold text-[var(--ok)]">
                <CheckCircle2 className="h-4 w-4" />
                <span>أدوات التصدير المحلية جاهزة</span>
              </span>
            ) : (
              <span>
                ينقص تجهيز بعض الأدوات المحلية قبل التصدير النهائي —{' '}
                <button
                  type="button"
                  onClick={() => onOpenSettings('tools')}
                  className="font-bold text-[var(--accent)] hover:underline"
                >
                  افتح فحص الأدوات
                </button>
              </span>
            )}
          </div>

          <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/50 px-4 py-3 text-xs leading-relaxed text-[var(--text-muted)]">
            تصدير ملف MP4 النهائي للمشاريع العادية (مع شريط التقدم والإلغاء وفحص FFprobe) سيُفعَّل في المرحلة 4.
            يمكنك حالياً اختبار التصدير الكامل من «المشروع التجريبي».
          </p>
        </section>
      )}
    </div>
  );
}
