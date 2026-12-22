import { useState } from 'react';
import { AlertTriangle, Check, Copy } from 'lucide-react';

interface ErrorBoxProps {
  title: string;
  message: string;
  hint?: string;
  details?: string;
}

export function ErrorBox({ title, message, hint, details }: ErrorBoxProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const log = [title, message, hint ? `الحل المقترح: ${hint}` : '', details ? `التفاصيل:\n${details}` : '']
      .filter(Boolean)
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(log);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = log;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      } catch {
        // ignore clipboard errors
      }
    }
  };

  return (
    <div
      role="alert"
      className="rounded-xl border p-4 text-[var(--text)]"
      style={{
        backgroundColor: 'var(--danger-bg)',
        borderColor: 'var(--danger-border)',
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-bold">{title}</p>
            <p className="mt-1 break-words text-sm leading-relaxed opacity-90">{message}</p>
            {hint && <p className="mt-1.5 text-xs leading-relaxed opacity-80">ما العمل؟ {hint}</p>}
          </div>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[var(--ok)]" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? 'تم النسخ' : 'نسخ السجل'}</span>
        </button>
      </div>
      {details && (
        <pre
          dir="ltr"
          className="font-mono-num mt-3 max-h-40 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-left text-xs text-[var(--text)]"
        >
          {details}
        </pre>
      )}
    </div>
  );
}
