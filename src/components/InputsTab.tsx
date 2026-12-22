import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileAudio,
  FileText,
  ImagePlus,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { LibraryAsset, ProjectRecord, SrtSegment, WordTiming } from '../types';
import { ErrorBox } from './ErrorBox';

interface InputsTabProps {
  project: ProjectRecord;
  onProjectUpdated: (next: ProjectRecord) => void;
  onGoToAnimate: () => void;
  onToast: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} ب`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

export function InputsTab({ project, onProjectUpdated, onGoToAnimate, onToast }: InputsTabProps) {
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const libInputRef = useRef<HTMLInputElement | null>(null);

  const [audioBusy, setAudioBusy] = useState(false);
  const [srtBusy, setSrtBusy] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [srtError, setSrtError] = useState<string | null>(null);

  const [segmentsDraft, setSegmentsDraft] = useState<SrtSegment[]>(project.srt.segments);
  const [segmentsDirty, setSegmentsDirty] = useState(false);
  const [savingSegments, setSavingSegments] = useState(false);
  const [expandedSegId, setExpandedSegId] = useState<string | null>(null);

  const [scriptDraft, setScriptDraft] = useState(project.script || '');
  const [savingScript, setSavingScript] = useState(false);

  const [assets, setAssets] = useState<LibraryAsset[]>([]);
  const [libBusy, setLibBusy] = useState(false);
  const [libError, setLibError] = useState<string | null>(null);
  const [taggingId, setTaggingId] = useState<string | null>(null);
  const [audioKey, setAudioKey] = useState(1);

  useEffect(() => {
    setSegmentsDraft(project.srt.segments);
    setSegmentsDirty(false);
  }, [project.id, project.srt.segments]);

  useEffect(() => {
    setScriptDraft(project.script || '');
  }, [project.id, project.script]);

  const loadLibrary = useCallback(async () => {
    try {
      const res = await fetch('/api/library');
      if (res.ok) {
        const data = await res.json();
        setAssets(data.assets || []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadLibrary();
  }, [loadLibrary]);

  const handleUploadAudio = async (file: File) => {
    setAudioBusy(true);
    setAudioError(null);
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/upload-audio`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
          'X-File-Mime': file.type || '',
        },
        body: buf,
      });
      const data = await res.json();
      if (!res.ok) {
        setAudioError(data.error || 'تعذّر رفع ملف الصوت.');
        return;
      }
      onProjectUpdated(data.project as ProjectRecord);
      setAudioKey((k) => k + 1);
      onToast('تم رفع ملف الصوت بنجاح.');
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'تعذّر رفع ملف الصوت.');
    } finally {
      setAudioBusy(false);
      if (audioInputRef.current) audioInputRef.current.value = '';
    }
  };

  const handleUploadSrt = async (file: File) => {
    setSrtBusy(true);
    setSrtError(null);
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/upload-srt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: buf,
      });
      const data = await res.json();
      if (!res.ok) {
        setSrtError(data.error || 'تعذّر قراءة ملف SRT.');
        return;
      }
      onProjectUpdated(data.project as ProjectRecord);
      onToast(`تم استيراد ${(data.project as ProjectRecord).srt.segments.length} مقطع من ملف SRT.`);
    } catch (err) {
      setSrtError(err instanceof Error ? err.message : 'تعذّر رفع ملف SRT.');
    } finally {
      setSrtBusy(false);
      if (srtInputRef.current) srtInputRef.current.value = '';
    }
  };

  const updateSeg = (idx: number, patch: Partial<SrtSegment>) => {
    setSegmentsDirty(true);
    setSegmentsDraft((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const updateWord = (segIdx: number, wordIdx: number, patch: Partial<WordTiming>) => {
    setSegmentsDirty(true);
    setSegmentsDraft((prev) =>
      prev.map((s, i) => {
        if (i !== segIdx) return s;
        return {
          ...s,
          words: s.words.map((w, wi) => (wi === wordIdx ? { ...w, ...patch, manual: true } : w)),
        };
      })
    );
  };

  const handleAddSegment = () => {
    const last = segmentsDraft[segmentsDraft.length - 1];
    const start = last ? Math.round((last.end + 0.1) * 100) / 100 : 0;
    const end = Math.round((start + 3) * 100) / 100;
    setSegmentsDirty(true);
    setSegmentsDraft((prev) => [
      ...prev,
      {
        id: `seg-${Date.now()}`,
        index: prev.length + 1,
        lineNumber: prev.length * 4 + 1,
        start,
        end,
        text: '',
        words: [],
      },
    ]);
  };

  const handleDeleteSegment = (idx: number) => {
    setSegmentsDirty(true);
    setSegmentsDraft((prev) =>
      prev.filter((_, i) => i !== idx).map((s, i) => ({ ...s, index: i + 1 }))
    );
  };

  const handleSaveSegments = async () => {
    setSavingSegments(true);
    setSrtError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/segments`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ segments: segmentsDraft }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSrtError(data.error || 'تعذّر حفظ تعديلات المقاطع.');
        return;
      }
      onProjectUpdated(data.project as ProjectRecord);
      setSegmentsDirty(false);
      onToast('تم حفظ المقاطع وإعادة حساب توقيت الكلمات.');
    } catch (err) {
      setSrtError(err instanceof Error ? err.message : 'تعذّر حفظ المقاطع.');
    } finally {
      setSavingSegments(false);
    }
  };

  const handleSaveScript = async () => {
    setSavingScript(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/script`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ script: scriptDraft }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data.error || 'تعذّر حفظ النص المكتوب.');
        return;
      }
      onProjectUpdated(data.project as ProjectRecord);
      onToast('تم حفظ النص المكتوب.');
    } catch {
      onToast('تعذّر حفظ النص المكتوب.');
    } finally {
      setSavingScript(false);
    }
  };

  const handleUploadAsset = async (file: File) => {
    setLibBusy(true);
    setLibError(null);
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch('/api/library', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: buf,
      });
      const data = await res.json();
      if (!res.ok) {
        setLibError(data.error || 'تعذّر رفع الصورة للمكتبة.');
        return;
      }
      await loadLibrary();
      onToast(`تمت إضافة «${data.asset.name}» إلى المكتبة.`);
    } catch (err) {
      setLibError(err instanceof Error ? err.message : 'تعذّر رفع الصورة.');
    } finally {
      setLibBusy(false);
      if (libInputRef.current) libInputRef.current.value = '';
    }
  };

  const handleAutoTagAsset = async (id: string) => {
    setTaggingId(id);
    setLibError(null);
    try {
      const res = await fetch(`/api/library/${encodeURIComponent(id)}/tag`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setLibError(data.error || 'تعذّر توليد الوصف التلقائي.');
        return;
      }
      await loadLibrary();
      onToast('تم تحديث وصف الصورة بالذكاء الاصطناعي.');
    } catch {
      setLibError('تعذّر توليد الوصف التلقائي.');
    } finally {
      setTaggingId(null);
    }
  };

  const handleDeleteAsset = async (id: string) => {
    try {
      const res = await fetch(`/api/library/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        await loadLibrary();
        onToast('تم حذف الصورة من المكتبة.');
      }
    } catch {
      // ignore
    }
  };

  const errors = project.srt.issues.filter((i) => i.severity === 'error');
  const warnings = project.srt.issues.filter((i) => i.severity === 'warn');

  return (
    <div className="space-y-6">
      {/* Row 1: Audio & SRT Upload Cards */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Audio Upload */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <FileAudio className="h-5 w-5 shrink-0 text-[var(--accent)]" />
              <div>
                <h2 className="text-sm font-bold">ملف الصوت (التعليق الصوتي)</h2>
                <p className="text-xs text-[var(--text-muted)]">الصيغ المدعومة: MP3 · WAV · M4A</p>
              </div>
            </div>

            <input
              ref={audioInputRef}
              type="file"
              accept=".mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUploadAudio(file);
              }}
            />
            <button
              type="button"
              disabled={audioBusy}
              onClick={() => audioInputRef.current?.click()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {audioBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              <span>{project.audio ? 'استبدال الصوت' : 'رفع ملف صوت'}</span>
            </button>
          </div>

          {audioError && <ErrorBox title="تعذّر رفع الصوت" message={audioError} />}

          {project.audio ? (
            <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/50 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-num truncate font-bold text-[var(--text)]" dir="ltr">
                  {project.audio.fileName}
                </span>
                <span className="font-mono-num text-[var(--text-muted)]">
                  {formatBytes(project.audio.sizeBytes)}
                  {project.audio.durationSec ? ` · ${project.audio.durationSec.toFixed(2)}ث` : ' · المدة غير مقاسة (FFprobe غير متاح)'}
                </span>
              </div>
              <audio
                key={audioKey}
                controls
                src={`/api/projects/${encodeURIComponent(project.id)}/audio?v=${audioKey}`}
                className="h-9 w-full"
              />
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-[var(--border)] py-6 text-center text-xs text-[var(--text-muted)]">
              لم يُرفع ملف صوت بعد.
            </p>
          )}
        </section>

        {/* SRT Upload */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <FileText className="h-5 w-5 shrink-0 text-[var(--accent)]" />
              <div>
                <h2 className="text-sm font-bold">ملف التوقيت (SRT)</h2>
                <p className="text-xs text-[var(--text-muted)]">يفحص الترميز العربي وتداخل الأوقات ويعرض رقم السطر.</p>
              </div>
            </div>

            <input
              ref={srtInputRef}
              type="file"
              accept=".srt,text/plain"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUploadSrt(file);
              }}
            />
            <button
              type="button"
              disabled={srtBusy}
              onClick={() => srtInputRef.current?.click()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {srtBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              <span>{project.srt.fileName ? 'استبدال SRT' : 'رفع ملف SRT'}</span>
            </button>
          </div>

          {srtError && <ErrorBox title="تعذّر معالجة ملف SRT" message={srtError} />}

          {project.srt.fileName || project.srt.segments.length > 0 ? (
            <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/50 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-num truncate font-bold text-[var(--text)]" dir="ltr">
                  {project.srt.fileName || 'مقاطع مُدخلة يدوياً'}
                </span>
                <span className="text-[var(--text-muted)]">
                  {project.srt.segments.length} مقطع · الترميز: {project.srt.detectedEncoding}
                </span>
              </div>
              {project.srt.issues.length === 0 ? (
                <div className="flex items-center gap-1.5 text-[var(--ok)]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>لم يتم اكتشاف أي أخطاء في الترميز أو التوقيت.</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3 text-[var(--warn)]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {errors.length > 0 ? `${errors.length} خطأ` : ''}
                    {errors.length > 0 && warnings.length > 0 ? ' · ' : ''}
                    {warnings.length > 0 ? `${warnings.length} تنبيه` : ''}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-[var(--border)] py-6 text-center text-xs text-[var(--text-muted)]">
              ارفع ملف SRT عربي أو أضف مقاطع يدوياً في الجدول بالأسفل.
            </p>
          )}
        </section>
      </div>

      {/* Line-numbered SRT Issues List */}
      {project.srt.issues.length > 0 && (
        <section
          className="rounded-2xl border p-4 space-y-2"
          style={{ backgroundColor: 'var(--warn-bg)', borderColor: 'var(--warn-border)' }}
        >
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--warn)]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>ملاحظات فحص ملف SRT (مع رقم السطر):</span>
          </div>
          <ul className="space-y-1.5 text-xs text-[var(--text)]">
            {project.srt.issues.map((issue, idx) => (
              <li key={`${issue.lineNumber}-${issue.kind}-${idx}`} className="flex items-start gap-2">
                <span
                  className={`font-bold shrink-0 ${
                    issue.severity === 'error' ? 'text-[var(--danger)]' : 'text-[var(--warn)]'
                  }`}
                >
                  {issue.severity === 'error' ? 'خطأ' : 'تنبيه'}
                </span>
                <span>{issue.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Editable Segments Table + Word-timing override */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold">جدول المقاطع وتوقيت الكلمات</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              توقيت كل كلمة يُحسب تلقائياً بنسبة طولها من مدة المقطع، ويمكنك فتح أي مقطع وتعديل توقيت كلماته يدوياً.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAddSegment}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold text-[var(--text)] hover:bg-[var(--surface-hover)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>إضافة مقطع</span>
            </button>
            <button
              type="button"
              disabled={!segmentsDirty || savingSegments}
              onClick={handleSaveSegments}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-1.5 text-xs font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingSegments ? 'جارٍ الحفظ...' : 'حفظ تعديلات المقاطع'}</span>
            </button>
          </div>
        </div>

        {segmentsDraft.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border)] py-8 text-center text-xs text-[var(--text-muted)]">
            لا توجد مقاطع حتى الآن. ارفع ملف SRT أو اضغط «إضافة مقطع».
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]">
                <tr>
                  <th className="w-12 px-3 py-2.5 font-bold">#</th>
                  <th className="w-24 px-2 py-2.5 font-bold">البداية (ث)</th>
                  <th className="w-24 px-2 py-2.5 font-bold">النهاية (ث)</th>
                  <th className="px-3 py-2.5 font-bold">النص العربي</th>
                  <th className="w-28 px-2 py-2.5 font-bold">الكلمات / حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {segmentsDraft.map((seg, idx) => {
                  const isExpanded = expandedSegId === seg.id;
                  return (
                    <tr key={seg.id} className="align-top">
                      <td className="font-mono-num px-3 py-2.5 text-[var(--text-muted)]">
                        {idx + 1}
                        <div className="text-[10px]">سطر {seg.lineNumber}</div>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          dir="ltr"
                          type="number"
                          step={0.1}
                          min={0}
                          value={seg.start}
                          onChange={(e) => updateSeg(idx, { start: Number(e.target.value) })}
                          className="font-mono-num w-20 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-left text-xs text-[var(--text)]"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          dir="ltr"
                          type="number"
                          step={0.1}
                          min={0}
                          value={seg.end}
                          onChange={(e) => updateSeg(idx, { end: Number(e.target.value) })}
                          className="font-mono-num w-20 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-left text-xs text-[var(--text)]"
                        />
                      </td>
                      <td className="px-3 py-2 space-y-2">
                        <input
                          type="text"
                          value={seg.text}
                          onChange={(e) => updateSeg(idx, { text: e.target.value })}
                          placeholder="اكتب نص هذا المقطع..."
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        {isExpanded && (
                          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/50 p-2.5 space-y-2">
                            <p className="text-[11px] text-[var(--text-muted)]">
                              توقيت الكلمات المحسوب (عدّل أي وقت لتثبيته يدوياً):
                            </p>
                            {seg.words.length === 0 ? (
                              <p className="text-[11px] text-[var(--text-muted)]">احفظ التعديلات أولاً لحساب الكلمات.</p>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                {seg.words.map((w, wi) => (
                                  <div
                                    key={`${seg.id}-w-${wi}`}
                                    className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1"
                                  >
                                    <span className="font-bold text-[var(--text)]">{w.text}</span>
                                    <input
                                      dir="ltr"
                                      type="number"
                                      min={0}
                                      step={0.05}
                                      value={Number.isFinite(w.start) ? w.start : 0}
                                      onChange={(e) => {
                                        const v = Number(e.target.value);
                                        updateWord(idx, wi, { start: Number.isFinite(v) && v >= 0 ? v : 0 });
                                      }}
                                      className="font-mono-num w-14 rounded bg-[var(--surface-2)] px-1 py-0.5 text-[10px] text-[var(--text)]"
                                    />
                                    <span className="text-[10px] text-[var(--text-muted)]">–</span>
                                    <input
                                      dir="ltr"
                                      type="number"
                                      min={0}
                                      step={0.05}
                                      value={Number.isFinite(w.end) ? w.end : 0}
                                      onChange={(e) => {
                                        const v = Number(e.target.value);
                                        updateWord(idx, wi, { end: Number.isFinite(v) && v >= 0 ? v : 0 });
                                      }}
                                      className="font-mono-num w-14 rounded bg-[var(--surface-2)] px-1 py-0.5 text-[10px] text-[var(--text)]"
                                    />
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setExpandedSegId(isExpanded ? null : seg.id)}
                            title="توقيت الكلمات"
                            className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[11px] hover:bg-[var(--surface-hover)]"
                          >
                            {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                            <span>{seg.words.length}</span>
                          </button>
                          <button
                            type="button"
                            aria-label="حذف المقطع"
                            onClick={() => handleDeleteSegment(idx)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {segmentsDraft.length > 0 && (
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onGoToAnimate}
              className="rounded-xl border border-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)]"
            >
              الانتقال إلى خطوة التحريك
            </button>
          </div>
        )}
      </section>

      {/* Optional Script + Shared Asset Library */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold">النص المكتوب (اختياري)</h2>
              <p className="text-xs text-[var(--text-muted)]">احتفظ بالنص الأصلي للرجوع إليه أو مراجعة المصطلحات.</p>
            </div>
            <button
              type="button"
              disabled={savingScript}
              onClick={handleSaveScript}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingScript ? 'جارٍ الحفظ...' : 'حفظ النص'}</span>
            </button>
          </div>
          <textarea
            rows={5}
            value={scriptDraft}
            onChange={(e) => setScriptDraft(e.target.value)}
            placeholder="الصق النص الأصلي للحلقة هنا إن أردت..."
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
          />
        </section>

        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold">مكتبة الصور المشتركة (اختياري)</h2>
              <p className="text-xs text-[var(--text-muted)]">SVG · PNG · JPG للاستخدام داخل المشاهد.</p>
            </div>
            <input
              ref={libInputRef}
              type="file"
              accept=".svg,.png,.jpg,.jpeg,image/svg+xml,image/png,image/jpeg"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUploadAsset(file);
              }}
            />
            <button
              type="button"
              disabled={libBusy}
              onClick={() => libInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              {libBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
              <span>رفع صورة</span>
            </button>
          </div>

          {libError && <ErrorBox title="ملاحظة المكتبة" message={libError} />}

          {assets.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--border)] py-8 text-center text-xs text-[var(--text-muted)]">
              المكتبة فارغة حالياً.
            </p>
          ) : (
            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {assets.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-2 text-xs"
                >
                  <img
                    src={`/api/library/${encodeURIComponent(a.id)}/file`}
                    alt={a.name}
                    className="h-10 w-10 shrink-0 rounded-lg border border-[var(--border)] bg-[#f6f6f1] object-contain p-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-[var(--text)]">{a.name}</p>
                    <p className="truncate text-[11px] text-[var(--text-muted)]">
                      {a.description || `${a.ext.toUpperCase()} · ${formatBytes(a.sizeBytes)}`}
                    </p>
                  </div>
                  {a.ext !== 'svg' && (
                    <button
                      type="button"
                      disabled={taggingId === a.id}
                      onClick={() => handleAutoTagAsset(a.id)}
                      title="وصف تلقائي بالذكاء الاصطناعي"
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                    >
                      {taggingId === a.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="حذف الصورة"
                    onClick={() => handleDeleteAsset(a.id)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
