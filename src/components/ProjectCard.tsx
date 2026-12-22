import { useEffect, useRef, useState } from 'react';
import { Check, Copy, MoreVertical, Pencil, Trash2, Video } from 'lucide-react';
import type { ProjectRecord } from '../types';

interface ProjectCardProps {
  project: ProjectRecord;
  thumbVersion: number;
  onOpen: (project: ProjectRecord) => void;
  onRename: (project: ProjectRecord) => void;
  onDuplicate: (project: ProjectRecord) => void;
  onDelete: (project: ProjectRecord) => void;
}

const STAGE_LABEL: Record<ProjectRecord['stage'], string> = {
  inputs: 'المدخلات',
  animate: 'التحريك',
  export: 'الإخراج',
};

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '0 ث';
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  if (mins === 0) return `${rem} ث`;
  return `${mins} د ${rem} ث`;
}

function formatArabicDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function ProjectCard({
  project,
  thumbVersion,
  onOpen,
  onRename,
  onDuplicate,
  onDelete,
}: ProjectCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setImgFailed(false);
  }, [project.hasThumbnail, thumbVersion]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const showThumb = project.hasThumbnail && !imgFailed;

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] transition-colors hover:border-[var(--text-muted)]/45">
      {/* Real 16:9 thumbnail from render.py/FFmpeg, or honest empty preview state */}
      <button
        type="button"
        onClick={() => onOpen(project)}
        className="relative aspect-[16/9] w-full overflow-hidden border-b border-[var(--border)] bg-[var(--thumb-bg)] text-center focus:outline-none"
      >
        {showThumb ? (
          <img
            src={`/api/projects/${encodeURIComponent(project.id)}/thumbnail?v=${thumbVersion}`}
            alt={`معاينة ${project.name}`}
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-6 text-[var(--text-muted)]">
            <Video className="h-7 w-7 opacity-45" aria-hidden="true" />
            <span className="text-xs opacity-75">
              {project.kind === 'demo' ? 'اضغط لفتح المشروع وتوليد المعاينة' : 'لا توجد صورة معاينة بعد'}
            </span>
          </div>
        )}
      </button>

      {/* Card body mirroring the reference screenshot's proportions & metadata rhythm */}
      <div className="flex flex-1 flex-col justify-between p-5">
        <div className="space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <h2 className="truncate text-lg font-bold text-[var(--text)]" title={project.name}>
              {project.name}
            </h2>

            <div className="relative shrink-0" ref={menuRef}>
              <button
                type="button"
                aria-label="خيارات المشروع"
                onClick={() => setMenuOpen((v) => !v)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {menuOpen && (
                <div
                  className="absolute left-0 top-9 z-20 w-40 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] py-1"
                  style={{ boxShadow: 'var(--shadow)' }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onRename(project);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-right text-xs text-[var(--text)] hover:bg-[var(--surface-2)]"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span>إعادة تسمية</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onDuplicate(project);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-right text-xs text-[var(--text)] hover:bg-[var(--surface-2)]"
                  >
                    <Copy className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span>نسخ المشروع</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1 text-xs text-[var(--text-muted)] tabular-nums">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{STAGE_LABEL[project.stage]}</span>
              <span aria-hidden="true">·</span>
              <span>{project.segmentCount} مقطع</span>
              <span aria-hidden="true">·</span>
              <span>{formatDuration(project.durationSec)}</span>
            </p>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>آخر تحديث: {formatArabicDate(project.updatedAt)}</span>
              {project.videoReady && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--ok)]">
                    <span>فيديو جاهز</span>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={() => onOpen(project)}
            className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
          >
            فتح المشروع
          </button>

          <button
            type="button"
            onClick={() => onDelete(project)}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-bg)] hover:text-[var(--danger)] whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>حذف</span>
          </button>
        </div>
      </div>
    </article>
  );
}
