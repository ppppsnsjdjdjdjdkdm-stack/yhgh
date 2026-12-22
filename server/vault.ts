import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type ProviderId = 'google' | 'freellm' | 'nvidia';

export interface ProviderSecretMeta {
  configured: boolean;
  last4: string | null;
  baseUrl?: string;
  selectedModel?: string | null;
  autoSelectedModel?: string | null;
  supportsVision?: boolean;
  testedAt?: string;
}

interface StoredProviderEntry {
  encryptedKey: string | null; // Base64 DPAPI blob (Windows) or AES-GCM payload (non-Windows)
  last4: string | null;
  baseUrl?: string;
  selectedModel?: string | null;
  autoSelectedModel?: string | null;
  supportsVision?: boolean;
  testedAt?: string;
}

interface VaultFile {
  version: 1;
  encryptionMode: 'dpapi' | 'aes-256-gcm';
  activeProvider: ProviderId | null;
  providers: Partial<Record<ProviderId, StoredProviderEntry>>;
  updatedAt: string;
}

// Stored strictly OUTSIDE the app & updates folder so updates never touch keys!
function getVaultDir(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'Sabboura');
  }
  return path.join(os.homedir(), '.sabboura-vault');
}

export function getVaultPath(): string {
  return path.join(getVaultDir(), 'secrets.vault.json');
}

function getFallbackKeyPath(): string {
  return path.join(getVaultDir(), '.local-key');
}

export function getEncryptionMode(): 'dpapi' | 'aes-256-gcm' {
  return process.platform === 'win32' ? 'dpapi' : 'aes-256-gcm';
}

function ensureVaultDir(): void {
  const dir = getVaultDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

// Windows DPAPI CurrentUser encryption via PowerShell — secret ALWAYS passes via stdin, never CLI args!
function runPowerShellStdin(script: string, stdinText: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { shell: false, windowsHide: true }
    );
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (c: Buffer) => (stdout += c.toString('utf8')));
    child.stderr?.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
    child.on('error', (err) => reject(new Error(`تعذّر تشغيل PowerShell لتشفير المفتاح: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || `فشل DPAPI برمز ${code}`));
    });
    child.stdin?.write(stdinText, 'utf8');
    child.stdin?.end();
  });
}

async function dpapiEncrypt(plainText: string): Promise<string> {
  const script =
    'Add-Type -AssemblyName System.Security; ' +
    '$raw = [Console]::In.ReadToEnd(); ' +
    '$bytes = [System.Text.Encoding]::UTF8.GetBytes($raw); ' +
    '$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); ' +
    '[Convert]::ToBase64String($enc)';
  return runPowerShellStdin(script, plainText);
}

async function dpapiDecrypt(base64Blob: string): Promise<string> {
  const script =
    'Add-Type -AssemblyName System.Security; ' +
    '$raw = [Console]::In.ReadToEnd().Trim(); ' +
    '$enc = [Convert]::FromBase64String($raw); ' +
    '$bytes = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); ' +
    '[System.Text.Encoding]::UTF8.GetString($bytes)';
  return runPowerShellStdin(script, base64Blob);
}

function getOrCreateFallbackKey(): Buffer {
  ensureVaultDir();
  const kp = getFallbackKeyPath();
  if (fs.existsSync(kp)) {
    const raw = fs.readFileSync(kp, 'utf8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32) return buf;
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(kp, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return key;
}

function aesEncrypt(plainText: string): string {
  const key = getOrCreateFallbackKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function aesDecrypt(blob: string): string {
  const key = getOrCreateFallbackKey();
  const buf = Buffer.from(blob, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const encrypted = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

async function encryptSecret(plainText: string): Promise<string> {
  return process.platform === 'win32' ? dpapiEncrypt(plainText) : aesEncrypt(plainText);
}

async function decryptSecret(blob: string, mode: 'dpapi' | 'aes-256-gcm'): Promise<string> {
  if (mode === 'dpapi') {
    if (process.platform !== 'win32') {
      throw new Error('هذا المفتاح مشفّر بنظام Windows DPAPI ولا يمكن فكه على نظام آخر.');
    }
    return dpapiDecrypt(blob);
  }
  return aesDecrypt(blob);
}

function readVault(): VaultFile {
  ensureVaultDir();
  const vp = getVaultPath();
  if (!fs.existsSync(vp)) {
    return {
      version: 1,
      encryptionMode: getEncryptionMode(),
      activeProvider: null,
      providers: {},
      updatedAt: new Date().toISOString(),
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(vp, 'utf8')) as VaultFile;
    if (parsed && typeof parsed === 'object' && parsed.providers) {
      return parsed;
    }
  } catch {
    // ignore corrupt vault
  }
  return {
    version: 1,
    encryptionMode: getEncryptionMode(),
    activeProvider: null,
    providers: {},
    updatedAt: new Date().toISOString(),
  };
}

function writeVault(vault: VaultFile): void {
  ensureVaultDir();
  const vp = getVaultPath();
  const tmp = `${vp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(vault, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, vp);
}

// Public safe view: NEVER returns full API keys — only `configured` + `last4`!
export function getVaultPublicState(): {
  encryptionMode: 'dpapi' | 'aes-256-gcm';
  vaultPath: string;
  activeProvider: ProviderId | null;
  providers: Record<ProviderId, ProviderSecretMeta>;
} {
  const vault = readVault();
  const makeMeta = (id: ProviderId): ProviderSecretMeta => {
    const e = vault.providers[id];
    return {
      configured: Boolean(e && (e.encryptedKey || (id === 'freellm' && e.baseUrl))),
      last4: e?.last4 || null,
      baseUrl: e?.baseUrl || (id === 'nvidia' ? 'https://integrate.api.nvidia.com/v1' : ''),
      selectedModel: e?.selectedModel || null,
      autoSelectedModel: e?.autoSelectedModel || null,
      supportsVision: e?.supportsVision ?? false,
      testedAt: e?.testedAt,
    };
  };

  return {
    encryptionMode: getEncryptionMode(),
    vaultPath: getVaultPath(),
    activeProvider: vault.activeProvider,
    providers: {
      google: makeMeta('google'),
      freellm: makeMeta('freellm'),
      nvidia: makeMeta('nvidia'),
    },
  };
}

export async function saveProviderConnection(options: {
  id: ProviderId;
  apiKey?: string;
  keepExistingKey?: boolean;
  baseUrl?: string;
  selectedModel?: string | null;
  autoSelectedModel?: string | null;
  supportsVision?: boolean;
}): Promise<void> {
  const vault = readVault();
  const existing = vault.providers[options.id];
  const mode = getEncryptionMode();

  let encryptedKey = existing?.encryptedKey || null;
  let last4 = existing?.last4 || null;

  if (options.apiKey && options.apiKey.trim()) {
    const clean = options.apiKey.trim();
    encryptedKey = await encryptSecret(clean);
    last4 = clean.length >= 4 ? clean.slice(-4) : clean;
  } else if (!options.keepExistingKey && options.id === 'freellm') {
    encryptedKey = null;
    last4 = null;
  }

  vault.encryptionMode = mode;
  vault.providers[options.id] = {
    encryptedKey,
    last4,
    baseUrl: options.baseUrl?.trim() || existing?.baseUrl || (options.id === 'nvidia' ? 'https://integrate.api.nvidia.com/v1' : ''),
    selectedModel: options.selectedModel ?? existing?.selectedModel ?? null,
    autoSelectedModel: options.autoSelectedModel ?? existing?.autoSelectedModel ?? null,
    supportsVision: options.supportsVision ?? existing?.supportsVision ?? false,
    testedAt: new Date().toISOString(),
  };
  vault.updatedAt = new Date().toISOString();
  writeVault(vault);
}

export function setActiveProvider(id: ProviderId): void {
  const vault = readVault();
  const entry = vault.providers[id];
  if (!entry || (!entry.encryptedKey && id !== 'freellm')) {
    throw new Error('اختبر هذا المزود واحفظ اتصاله أولاً قبل اختياره كمزود نشط.');
  }
  if (id === 'freellm' && !entry.baseUrl) {
    throw new Error('أدخل رابط FreeLLM واختبره واحفظه أولاً.');
  }
  vault.activeProvider = id;
  vault.updatedAt = new Date().toISOString();
  writeVault(vault);
}

export async function getDecryptedProviderConfig(id: ProviderId): Promise<{
  apiKey: string | null;
  baseUrl: string;
  model: string | null;
  supportsVision: boolean;
}> {
  const vault = readVault();
  const entry = vault.providers[id];
  if (!entry) {
    throw new Error('هذا المزود غير محفوظ بعد. افتح الإعدادات واختبر الاتصال ثم احفظه.');
  }
  const apiKey = entry.encryptedKey ? await decryptSecret(entry.encryptedKey, vault.encryptionMode || getEncryptionMode()) : null;
  return {
    apiKey,
    baseUrl: entry.baseUrl || (id === 'nvidia' ? 'https://integrate.api.nvidia.com/v1' : ''),
    model: entry.selectedModel || entry.autoSelectedModel || null,
    supportsVision: Boolean(entry.supportsVision),
  };
}
