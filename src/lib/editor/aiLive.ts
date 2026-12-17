/** AI live-view plan: deterministic virtual cursor tasks (not OS mouse). */
export interface AiCursorTask { id: string; label: string; color: string; xPct: number; yPct: number; }
export const AI_TASK_STYLES: Record<string, { label: string; color: string; xPct: number; yPct: number }> = {
  select: { label: '컷 선택', color: '#38bdf8', xPct: 42, yPct: 78 },
  cut: { label: '자르기', color: '#facc15', xPct: 55, yPct: 78 },
  transition: { label: '전환', color: '#c084fc', xPct: 82, yPct: 46 },
  subtitle: { label: '자막', color: '#4ade80', xPct: 82, yPct: 62 },
  color: { label: '색보정', color: '#fb7185', xPct: 82, yPct: 34 },
  preview: { label: '미리보기', color: '#f8fafc', xPct: 50, yPct: 36 },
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
