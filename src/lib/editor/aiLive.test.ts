import { describe, expect, it } from 'vitest';
import { aiCursorCycle, planAiCursors } from './aiLive';
describe('AI live cursor plan', () => {
  it('caps cursor count and labels tasks deterministically', () => {
    const tasks = planAiCursors(['select', 'subtitle', 'color', 'cut'], 3);
    expect(tasks).toHaveLength(3);
    expect(tasks.map((t) => t.label)).toEqual(['컷 선택', '자막', '색보정']);
    expect(aiCursorCycle(1, 2)).toEqual(aiCursorCycle(1, 2));
  });
});
