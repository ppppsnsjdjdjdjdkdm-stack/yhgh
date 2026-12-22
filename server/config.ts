import fs from 'node:fs';
import { CONFIG_PATH, ensureAppDirs } from './paths.ts';
import type { AspectRatio, FpsPreset, ResolutionPreset } from './templates.ts';

export type ToolKey = 'python' | 'ffmpeg' | 'ffprobe' | 'node';
export type ThemeKey = 'night' | 'forest' | 'day';

export interface VideoDefaults {
  aspect: AspectRatio;
  resolution: ResolutionPreset;
  fps: FpsPreset;
}

export interface AppConfig {
  toolPaths: Partial<Record<ToolKey, string>>;
  theme: ThemeKey;
  defaults: VideoDefaults;
  updatedAt: string;
}

const VALID_THEMES = new Set<ThemeKey>(['night', 'forest', 'day']);
const VALID_ASPECTS = new Set<AspectRatio>(['16:9', '9:16', '1:1']);
const VALID_RESOLUTIONS = new Set<ResolutionPreset>(['720p', '1080p']);
const VALID_FPS = new Set<FpsPreset>([24, 30]);

const DEFAULT_PREFS: VideoDefaults = {
  aspect: '16:9',
  resolution: '720p',
  fps: 24,
};

function writeConfigAtomically(next: AppConfig): AppConfig {
  ensureAppDirs();
  const tmpPath = `${CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, CONFIG_PATH);
  return next;
}

export function readConfig(): AppConfig {
  ensureAppDirs();
  if (!fs.existsSync(CONFIG_PATH)) {
    return {
      toolPaths: {},
      theme: 'night',
      defaults: { ...DEFAULT_PREFS },
      updatedAt: new Date().toISOString(),
    };
  }
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const toolPaths: Partial<Record<ToolKey, string>> = {};
    if (parsed.toolPaths && typeof parsed.toolPaths === 'object') {
      for (const key of ['python', 'ffmpeg', 'ffprobe', 'node'] as const) {
        const val = parsed.toolPaths[key];
        if (typeof val === 'string' && val.trim()) {
          toolPaths[key] = val.trim();
        }
      }
    }
    const theme = parsed.theme && VALID_THEMES.has(parsed.theme) ? parsed.theme : 'night';
    const d = parsed.defaults;
    const defaults: VideoDefaults = {
      aspect: d?.aspect && VALID_ASPECTS.has(d.aspect) ? d.aspect : DEFAULT_PREFS.aspect,
      resolution: d?.resolution && VALID_RESOLUTIONS.has(d.resolution) ? d.resolution : DEFAULT_PREFS.resolution,
      fps: d?.fps && VALID_FPS.has(d.fps) ? d.fps : DEFAULT_PREFS.fps,
    };
    return {
      toolPaths,
      theme,
      defaults,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return {
      toolPaths: {},
      theme: 'night',
      defaults: { ...DEFAULT_PREFS },
      updatedAt: new Date().toISOString(),
    };
  }
}

export function saveToolOverride(tool: ToolKey, executablePath: string | null): AppConfig {
  const current = readConfig();
  const nextPaths = { ...current.toolPaths };
  if (executablePath && executablePath.trim()) {
    nextPaths[tool] = executablePath.trim();
  } else {
    delete nextPaths[tool];
  }
  return writeConfigAtomically({
    ...current,
    toolPaths: nextPaths,
    updatedAt: new Date().toISOString(),
  });
}

export function savePreferences(patch: {
  theme?: ThemeKey;
  defaults?: Partial<VideoDefaults>;
}): AppConfig {
  const current = readConfig();
  const nextTheme = patch.theme && VALID_THEMES.has(patch.theme) ? patch.theme : current.theme;
  const nextDefaults: VideoDefaults = {
    aspect:
      patch.defaults?.aspect && VALID_ASPECTS.has(patch.defaults.aspect)
        ? patch.defaults.aspect
        : current.defaults.aspect,
    resolution:
      patch.defaults?.resolution && VALID_RESOLUTIONS.has(patch.defaults.resolution)
        ? patch.defaults.resolution
        : current.defaults.resolution,
    fps:
      patch.defaults?.fps && VALID_FPS.has(patch.defaults.fps)
        ? patch.defaults.fps
        : current.defaults.fps,
  };
  return writeConfigAtomically({
    ...current,
    theme: nextTheme,
    defaults: nextDefaults,
    updatedAt: new Date().toISOString(),
  });
}
