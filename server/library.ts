import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { appendLog } from './logger.ts';
import { DATA_DIR, assertInsideDir, ensureAppDirs } from './paths.ts';

export const LIBRARY_DIR = path.join(DATA_DIR, 'library');
const LIBRARY_INDEX_PATH = path.join(LIBRARY_DIR, 'index.json');

export interface LibraryAsset {
  id: string;
  fileName: string;
  ext: 'svg' | 'png' | 'jpg';
  name: string;
  description: string;
  keywords: string[];
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
}

function ensureLibrary(): void {
  ensureAppDirs();
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
}

function readIndex(): LibraryAsset[] {
  ensureLibrary();
  if (!fs.existsSync(LIBRARY_INDEX_PATH)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(LIBRARY_INDEX_PATH, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeIndex(items: LibraryAsset[]): void {
  ensureLibrary();
  const tmp = `${LIBRARY_INDEX_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2), 'utf8');
  fs.renameSync(tmp, LIBRARY_INDEX_PATH);
}

export function listLibraryAssets(): LibraryAsset[] {
  return readIndex().filter((item) => fs.existsSync(path.join(LIBRARY_DIR, path.basename(item.fileName))));
}

export function getLibraryAssetFile(id: string): { asset: LibraryAsset; filePath: string } | null {
  const item = readIndex().find((a) => a.id === id);
  if (!item) return null;
  const fp = assertInsideDir(path.join(LIBRARY_DIR, path.basename(item.fileName)), LIBRARY_DIR);
  if (!fs.existsSync(fp)) return null;
  return { asset: item, filePath: fp };
}

export function saveLibraryAsset(options: {
  originalName: string;
  buffer: Buffer;
  name?: string;
  description?: string;
  keywords?: string[];
}): LibraryAsset {
  ensureLibrary();
  const rawExt = path.extname(options.originalName).toLowerCase().replace('.', '');
  const ext: 'svg' | 'png' | 'jpg' | null =
    rawExt === 'svg' ? 'svg' : rawExt === 'png' ? 'png' : rawExt === 'jpg' || rawExt === 'jpeg' ? 'jpg' : null;
  if (!ext) {
    throw new Error('صيغة الصورة غير مدعومة. المسموح: SVG أو PNG أو JPG.');
  }
  if (options.buffer.length === 0 || options.buffer.length > 15 * 1024 * 1024) {
    throw new Error('حجم الصورة غير صالح (الحد الأقصى 15 ميجابايت).');
  }

  const id = `asset-${crypto.randomBytes(5).toString('hex')}`;
  const fileName = `${id}.${ext}`;
  const filePath = assertInsideDir(path.join(LIBRARY_DIR, fileName), LIBRARY_DIR);
  fs.writeFileSync(filePath, options.buffer);

  const now = new Date().toISOString();
  const baseName = path.basename(options.originalName, path.extname(options.originalName)).slice(0, 60);
  const item: LibraryAsset = {
    id,
    fileName,
    ext,
    name: (options.name || baseName || 'صورة بدون اسم').trim().slice(0, 60),
    description: (options.description || '').trim().slice(0, 240),
    keywords: Array.isArray(options.keywords)
      ? options.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 12)
      : [],
    sizeBytes: options.buffer.length,
    createdAt: now,
    updatedAt: now,
  };

  const items = readIndex();
  items.unshift(item);
  writeIndex(items);
  appendLog('info', 'المكتبة', `تم رفع صورة «${item.name}» (${ext.toUpperCase()}).`);
  return item;
}

export function updateLibraryAsset(
  id: string,
  patch: { name?: string; description?: string; keywords?: string[] }
): LibraryAsset {
  const items = readIndex();
  const idx = items.findIndex((a) => a.id === id);
  if (idx === -1) throw new Error('العنصر غير موجود في المكتبة.');
  const curr = items[idx];
  const updated: LibraryAsset = {
    ...curr,
    name: typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim().slice(0, 60) : curr.name,
    description: typeof patch.description === 'string' ? patch.description.trim().slice(0, 240) : curr.description,
    keywords: Array.isArray(patch.keywords)
      ? patch.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 12)
      : curr.keywords,
    updatedAt: new Date().toISOString(),
  };
  items[idx] = updated;
  writeIndex(items);
  return updated;
}

export function deleteLibraryAsset(id: string): void {
  const items = readIndex();
  const idx = items.findIndex((a) => a.id === id);
  if (idx === -1) throw new Error('العنصر غير موجود في المكتبة.');
  const target = items[idx];
  const fp = assertInsideDir(path.join(LIBRARY_DIR, path.basename(target.fileName)), LIBRARY_DIR);
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
  items.splice(idx, 1);
  writeIndex(items);
  appendLog('info', 'المكتبة', `تم حذف «${target.name}» من المكتبة.`);
}
