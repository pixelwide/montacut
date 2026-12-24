export interface MultiMouseSettings {
  enabled: boolean;
  ai: boolean;
  batch: boolean;
  single: boolean;
  speed: number;
  cursorCount: number;
  showTrail: boolean;
}

export interface MultiMouseAction {
  id: string;
  seq: number;
  command: string;
  kind: string;
  label: string;
  actionColor: string;
  clipId: string | null;
  clipIds: string[];
  scope: string;
  category: string;
  target?: { x: number; y: number; xPct?: number; yPct?: number };
  atMs?: number;
  expandedFrom?: string;
  cursorId?: string;
  cursorIndex?: number;
  startMs?: number;
  endMs?: number;
}

export interface MultiMouseMove {
  cursorId: string;
  cursorIndex: number;
  color: string;
  actionId: string;
  actionIndex: number;
  kind: string;
  label: string;
  actionColor: string;
  clipId: string | null;
  clipIds: string[];
  scope: string;
  category: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  target: { x: number; y: number };
  distancePx: number;
  durationMs: number;
  startMs: number;
  endMs: number;
  path: Array<{ x: number; y: number; t: number; atMs: number }>;
  progress?: number;
  active?: boolean;
  done?: boolean;
}

export interface MultiMouseCursor {
  id: string;
  index: number;
  color: string;
  label: string;
  taskIds: string[];
  startMs: number;
  endMs: number;
  totalDistancePx: number;
  moves: MultiMouseMove[];
}

export interface MultiMousePlan {
  ok: boolean;
  viewport: { width: number; height: number };
  actions: MultiMouseAction[];
  cursors: MultiMouseCursor[];
  timeline: MultiMouseMove[];
  cursorCount: number;
  durationMs: number;
  makespanMs: number;
  speed: number;
  settings: { speed: number; cursorCount: number };
}

export const MULTI_MOUSE_SETTINGS_KEY: string;
export const MULTI_MOUSE_API_OPTION: string;
export const MULTI_MOUSE_DEFAULTS: Readonly<MultiMouseSettings>;
export const MULTI_MOUSE_LIMITS: Readonly<{
  minSpeed: number;
  maxSpeed: number;
  minCursors: number;
  maxCursors: number;
  minDurationMs: number;
  maxDurationMs: number;
}>;
export const MULTI_MOUSE_PALETTE: Readonly<string[]>;
export const MULTI_MOUSE_KIND_STYLES: Readonly<Record<string, { label: string; color: string }>>;

export function normalizeMultiMouseSettings(raw?: unknown): MultiMouseSettings;
export function loadMultiMouseSettings(storage?: Storage | null): MultiMouseSettings;
export function saveMultiMouseSettings(settings: unknown, storage?: Storage | null): MultiMouseSettings;
export function shouldShowMultiMouse(settings: unknown, category?: string): boolean;
export function buildMultiMouseApiOption(
  settings: unknown,
  category?: string
): { enabled: boolean; speed: number; cursor_count: number; show_trail: boolean };
export function classifyMultiMouseActions(
  payload: unknown,
  seq?: number,
  opts?: { category?: string; label?: string }
): MultiMouseAction[];
export function expandMultiMouseActions(
  actions: MultiMouseAction[],
  projectOrClips: unknown
): MultiMouseAction[];
export function actionsFromApplied(
  applied: unknown,
  opts?: { seq?: number; category?: string; newClipIds?: string[] }
): MultiMouseAction[];
export function normalizeMultiMouseResponse(
  value: unknown
): (MultiMouseSettings & { actions: MultiMouseAction[] }) | null;
export function buildMultiMousePlan(input?: Record<string, unknown>): MultiMousePlan;
export function cursorStateAt(plan: MultiMousePlan | null, elapsedMs: number): {
  elapsedMs: number;
  durationMs: number;
  finished: boolean;
  progress: number;
  activeCount: number;
  cursors: Array<{
    id: string;
    index: number;
    color: string;
    label: string;
    x: number;
    y: number;
    progress: number;
    phase: string;
    action: MultiMouseMove | null;
    activeAction: MultiMouseMove | null;
  }>;
  actions: MultiMouseMove[];
};
export function summarizeMultiMousePlan(plan: MultiMousePlan | null): Record<string, unknown> | null;
export function resolveMultiMouseRunWindow(input: {
  plannedDurationMs?: number;
  actualDurationMs?: number | null;
  minVisibleMs?: number;
  speed?: number;
}): { durationMs: number; endsWithWork: boolean; minVisibleMs: number };
export const SYNTHETIC_SAMPLE: Readonly<{
  viewport: { width: number; height: number };
  actions: MultiMouseAction[];
}>;
