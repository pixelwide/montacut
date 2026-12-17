import { describe, expect, it } from 'vitest';
import { aiCursorCycle, buildRecordingExport, classifyWorkEvent, planAiCursors, planCursorsFromEvents } from './aiLive';
describe('AI live cursor plan', () => {
  it('caps cursor count and labels tasks deterministically', () => {
    const tasks = planAiCursors(['select', 'subtitle', 'color', 'cut'], 3);
    expect(tasks).toHaveLength(3);
    expect(tasks.map((t) => t.label)).toEqual(['컷 선택', '자막', '색보정']);
    expect(aiCursorCycle(1, 2)).toEqual(aiCursorCycle(1, 2));
  });
  it('classifies real commands and plans cursors from events', () => {
    const move = classifyWorkEvent({ DragMoveClip: { clip_id: 'c1' } }, 1);
    expect(move?.kind).toBe('move');
    expect(move?.clipId).toBe('c1');
    const sub = classifyWorkEvent({ UpdateSubtitle: { subtitle_id: 's1' } }, 2);
    expect(sub?.kind).toBe('subtitle');
    expect(classifyWorkEvent(null, 3)).toBeNull();
    const cursors = planCursorsFromEvents([move!, sub!], 3);
    expect(cursors.map((c) => c.label)).toEqual(['자막', '클립 이동']);
    const recording = buildRecordingExport([sub!, move!], 'proj-1');
    expect(recording).toBe(buildRecordingExport([move!, sub!], 'proj-1'));
    expect(JSON.parse(recording).events.map((e: { seq: number }) => e.seq)).toEqual([1, 2]);
  });
});
