export type ToolKey = 'python' | 'ffmpeg' | 'ffprobe' | 'node';
export type ThemeKey = 'night' | 'forest' | 'day';
export type AspectRatio = '16:9' | '9:16' | '1:1';
export type ResolutionPreset = '720p' | '1080p';
export type FpsPreset = 24 | 30;
export type ProjectStage = 'inputs' | 'animate' | 'export';

export type ProviderId = 'google' | 'freellm' | 'nvidia';
export type ColorRole = 'ink' | 'blue' | 'accent' | 'wash' | 'warm';
export type TemplateKind = 'title_diagram_result' | 'steps_rtl' | 'comparison' | 'center_idea';
export type ElementKind = 'text' | 'line' | 'arrow' | 'shape' | 'icon' | 'image' | 'fill' | 'erase';
export type BasicShape = 'circle' | 'rect' | 'check' | 'cross' | 'arrow_straight' | 'arrow_curved';

export interface VideoDefaults {
  aspect: AspectRatio;
  resolution: ResolutionPreset;
  fps: FpsPreset;
}

export interface PreferencesResponse {
  version: string;
  theme: ThemeKey;
  defaults: VideoDefaults;
}

export interface WordTiming {
  index: number;
  text: string;
  start: number;
  end: number;
  manual?: boolean;
}

export interface SrtSegment {
  id: string;
  index: number;
  lineNumber: number;
  start: number;
  end: number;
  text: string;
  words: WordTiming[];
}

export interface SrtIssue {
  lineNumber: number;
  segmentIndex?: number;
  kind: 'encoding' | 'format' | 'time_order' | 'overlap' | 'exceeds_audio' | 'empty_text';
  severity: 'error' | 'warn';
  message: string;
}

export interface ProjectAudioMeta {
  fileName: string;
  storedFile: string;
  mime: string;
  sizeBytes: number;
  durationSec: number | null;
}

export interface ProjectSrtMeta {
  fileName: string | null;
  rawText: string;
  encodingOk: boolean;
  detectedEncoding: 'utf-8' | 'windows-1256' | 'unknown';
  segments: SrtSegment[];
  issues: SrtIssue[];
}

export interface SceneElement {
  id: string;
  kind: ElementKind;
  slot: string;
  colorRole: ColorRole;
  startSegment: number;
  startWord: number;
  text?: string;
  shape?: BasicShape;
  iconName?: string;
  assetId?: string;
  startSec: number;
  endSec: number;
  overrideStartSec?: number;
}

export interface GeneratedScene {
  id: string;
  index: number;
  type: 'whiteboard';
  template: TemplateKind;
  title: string;
  segmentIndices: number[];
  startSec: number;
  endSec: number;
  elements: SceneElement[];
  reviewIssues: string[];
  aiReviewNote?: string;
  attempts: number;
}

export interface ProjectRecord {
  id: string;
  name: string;
  kind: 'standard' | 'demo';
  stage: ProjectStage;
  segmentCount: number;
  durationSec: number;
  videoReady: boolean;
  outputFileName: string | null;
  hasThumbnail: boolean;
  defaults: VideoDefaults;
  audio: ProjectAudioMeta | null;
  srt: ProjectSrtMeta;
  script: string;
  scenes: GeneratedScene[];
  undoStack: GeneratedScene[][];
  createdAt: string;
  updatedAt: string;
}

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

export interface ProviderSecretMeta {
  configured: boolean;
  last4: string | null;
  baseUrl?: string;
  selectedModel?: string | null;
  autoSelectedModel?: string | null;
  supportsVision?: boolean;
  testedAt?: string;
}

export interface VaultPublicState {
  encryptionMode: 'dpapi' | 'aes-256-gcm';
  vaultPath: string;
  activeProvider: ProviderId | null;
  providers: Record<ProviderId, ProviderSecretMeta>;
}

export interface ModelInfo {
  id: string;
  displayName?: string;
  supportsVision?: boolean;
}

export interface ProviderTestResult {
  ok: boolean;
  provider: ProviderId;
  selectedModel: string | null;
  models: ModelInfo[];
  supportsVision: boolean;
  testToken?: string;
  message: string;
  error?: string;
}

export interface LogEntry {
  id: string;
  ts: string;
  level: 'info' | 'warn' | 'error';
  scope: string;
  message: string;
}

export interface ToolCheckResult {
  key: ToolKey;
  label: string;
  ok: boolean;
  path: string | null;
  version: string | null;
  source: 'manual' | 'auto' | 'missing';
  error?: string;
  hint?: string;
}

export interface PythonCaps {
  ok: boolean;
  pillowVersion: string | null;
  hasRaqm: boolean;
  hasArabicReshaper: boolean;
  hasPythonBidi: boolean;
  arabicShapingReady: boolean;
  error?: string;
  hint?: string;
}

export interface FontCheckResult {
  ok: boolean;
  path: string;
  sizeBytes: number;
  error?: string;
  hint?: string;
}

export interface EnvironmentReport {
  platform: string;
  isWindows: boolean;
  checkedAt: string;
  renderScriptExists: boolean;
  renderScriptPath: string;
  tools: Record<ToolKey, ToolCheckResult>;
  pythonCaps: PythonCaps;
  tajawalFont: FontCheckResult;
  allReadyForRender: boolean;
  summaryIssues: string[];
}

export interface SafetyIssue {
  eventIndex: number;
  eventType: string;
  kind: string;
  message: string;
}

export interface SafetyReport {
  ok: boolean;
  safeMarginRatio: number;
  safeRect: { x: number; y: number; w: number; h: number };
  issues: SafetyIssue[];
}

export interface DemoBoardResponse {
  board: {
    width: number;
    height: number;
    fps: FpsPreset;
    endHold: number;
    events: Array<{ type: string; from: number; to: number }>;
  };
  scene: {
    id: string;
    type: 'whiteboard';
    template: string;
    title: string;
    aspect: AspectRatio;
    duration: number;
    beats: Array<{ index: number; label: string; text: string; start: number; end: number }>;
  };
  safety: SafetyReport;
  audioUrl: string;
  previewNote: string;
}

export interface SafetyAllResponse {
  ok: boolean;
  results: Array<{
    aspect: AspectRatio;
    width: number;
    height: number;
    safety: SafetyReport;
    eventCount: number;
  }>;
}

export interface FfprobeVerification {
  ok: boolean;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
  videoDuration: number;
  audioDuration: number;
  expectedDuration: number;
  durationDiffSec: number;
  error?: string;
}

export interface RenderProgressEvent {
  type: 'start' | 'progress' | 'verifying' | 'done' | 'cancelled' | 'error';
  frame?: number;
  total?: number;
  etaSec?: number | null;
  outputPath?: string;
  fileName?: string;
  fileSizeBytes?: number;
  verification?: FfprobeVerification;
  message?: string;
}

export interface OutputFileEntry {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
}
