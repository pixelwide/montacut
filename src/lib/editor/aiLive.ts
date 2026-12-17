/** AI live-view plan: deterministic virtual cursor tasks (not OS mouse). */
export interface AiCursorTask { id: string; label: string; color: string; xPct: number; yPct: number; }
export const AI_TASK_STYLES: Record<string, { label: string; color: string; xPct: number; yPct: number }> = {
  select: { label: '컷 선택', color: '#38bdf8', xPct: 42, yPct: 78 },
  cut: { label: '자르기', color: '#facc15', xPct: 55, yPct: 78 },
  transition: { label: '전환', color: '#c084fc', xPct: 82, yPct: 46 },
  subtitle: { label: '자막', color: '#4ade80', xPct: 82, yPct: 62 },
  color: { label: '색보정', color: '#fb7185', xPct: 82, yPct: 34 },
  preview: { label: '미리보기', color: '#f8fafc', xPct: 50, yPct: 36 },
  move: { label: '클립 이동', color: '#34d399', xPct: 48, yPct: 78 },
  trim: { label: '트림', color: '#fbbf24', xPct: 60, yPct: 78 },
};
export function planAiCursors(kinds: string[], maxCursors: number): AiCursorTask[] {
  const cap = Math.max(1, Math.min(6, Math.round(maxCursors) || 3));
  return kinds.slice(0, cap).map((kind, i) => {
    const s = AI_TASK_STYLES[kind] ?? AI_TASK_STYLES.select;
    return { id: `ai-cursor-${i}-${kind}`, label: s.label, color: s.color, xPct: s.xPct, yPct: s.yPct };
  });
}
export function aiCursorCycle(step: number, maxCursors: number): AiCursorTask[] {
  const kinds = Object.keys(AI_TASK_STYLES);
  const rotated = kinds.map((_, i) => kinds[(i + step) % kinds.length]);
  return planAiCursors(rotated, maxCursors);
}

/** Real editor work event recorded from command/pointer/keyboard dispatch. */
export interface AiWorkEvent {
  id: string;
  seq: number;
  kind: string;
  label: string;
  clipId: string | null;
  command: string;
}
const COMMAND_KIND: Record<string, string> = {
  DragMoveClip: 'move', MoveClip: 'move',
  DragEdge: 'trim', TrimEdge: 'trim', DragRoll: 'trim', RollEdit: 'trim',
  RazorClick: 'cut', SplitClip: 'cut', DeleteClip: 'cut', ContextDelete: 'cut',
  SetClipAttachment: 'transition',
  UpdateSubtitle: 'subtitle', AddSubtitle: 'subtitle', DeleteSubtitle: 'subtitle',
  SetClipTransform: 'color', SetClipAudioMix: 'color',
  InsertClip: 'select', OverwriteClip: 'select',
  DropAssetOverwrite: 'select', DropAssetInsert: 'select', DropAssetReplace: 'select',
};
/** Classify a dispatched command/intent payload into a live-view event. */
export function classifyWorkEvent(payload: unknown, seq: number): AiWorkEvent | null {
  if (!payload || typeof payload !== 'object') return null;
  const command = Object.keys(payload as Record<string, unknown>)[0];
  if (!command) return null;
  const kind = COMMAND_KIND[command] ?? 'preview';
  const body = (payload as Record<string, unknown>)[command] as Record<string, unknown> | undefined;
  const clipId = typeof body?.clip_id === 'string' ? body.clip_id
    : typeof body?.left_clip_id === 'string' ? body.left_clip_id : null;
  return {
    id: `ai-event-${seq}-${command}`,
    seq, kind, command, clipId,
    label: AI_TASK_STYLES[kind]?.label ?? kind,
  };
}
/** Deterministic cursors from the most recent real events (newest first). */
export function planCursorsFromEvents(events: AiWorkEvent[], maxCursors: number): AiCursorTask[] {
  const kinds: string[] = [];
  for (const e of [...events].sort((a, b) => b.seq - a.seq)) {
    if (!kinds.includes(e.kind)) kinds.push(e.kind);
  }
  return planAiCursors(kinds, maxCursors);
}
/** Recording export: deterministic JSON of the recorded work events. */
export function buildRecordingExport(events: AiWorkEvent[], projectId: string): string {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  return JSON.stringify({ format: 'montacut-ai-live-recording', version: 1, projectId, events: sorted }, null, 2);
}
