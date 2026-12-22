import fs from 'node:fs';
import { ACTIVITY_LOG_PATH, ensureAppDirs } from './paths.ts';

export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  id: string;
  ts: string;
  level: LogLevel;
  scope: string;
  message: string;
}

const MAX_LOG_LINES = 500;

// Strip anything resembling an API key, token, or Bearer header before writing to disk or problem reports.
export function sanitizeSecrets(input: string): string {
  return input
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '[REDACTED]')
    .replace(/nvapi-[0-9A-Za-z_-]{16,}/g, '[REDACTED]')
    .replace(/ghp_[0-9A-Za-z]{20,}/g, '[REDACTED]')
    .replace(/(Bearer\s+)[0-9A-Za-z._-]+/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|token|secret|password)\s*[:=]\s*["']?)[^\s"',&]+/gi, '$1[REDACTED]');
}

export function appendLog(level: LogLevel, scope: string, message: string): LogEntry {
  ensureAppDirs();
  const entry: LogEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    ts: new Date().toISOString(),
    level,
    scope: sanitizeSecrets(scope).slice(0, 48),
    message: sanitizeSecrets(message).slice(0, 600),
  };
  try {
    fs.appendFileSync(ACTIVITY_LOG_PATH, JSON.stringify(entry) + '\n', 'utf8');
    // Keep file compact so reads stay instantaneous.
    const raw = fs.readFileSync(ACTIVITY_LOG_PATH, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    if (lines.length > MAX_LOG_LINES) {
      fs.writeFileSync(ACTIVITY_LOG_PATH, lines.slice(-MAX_LOG_LINES).join('\n') + '\n', 'utf8');
    }
  } catch {
    // never crash request path on log IO error
  }
  return entry;
}

export function readLogs(limit = 150): LogEntry[] {
  ensureAppDirs();
  if (!fs.existsSync(ACTIVITY_LOG_PATH)) return [];
  try {
    const raw = fs.readFileSync(ACTIVITY_LOG_PATH, 'utf8');
    const entries: LogEntry[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as LogEntry;
        if (parsed && typeof parsed.message === 'string') {
          entries.push({
            ...parsed,
            message: sanitizeSecrets(parsed.message),
          });
        }
      } catch {
        // skip malformed line
      }
    }
    return entries.slice(-Math.max(1, limit)).reverse();
  } catch {
    return [];
  }
}

export function clearLogs(): void {
  ensureAppDirs();
  fs.writeFileSync(ACTIVITY_LOG_PATH, '', 'utf8');
  appendLog('info', 'السجل', 'تم مسح سجل العمليات بناءً على طلب المستخدم.');
}
