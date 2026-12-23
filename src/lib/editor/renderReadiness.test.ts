import { describe, expect, it } from 'vitest';
import { hasRenderableClips } from './renderReadiness';
import type { JsonProject } from './types';

function projectWithClips(count: number): JsonProject {
  return {
    timeline: {
      clips: Array.from({ length: count }, (_, i) => ({ clip_id: `clp_${i}` })),
    },
  } as unknown as JsonProject;
}

describe('render readiness', () => {
  it('reports an empty timeline as not renderable', () => {
    expect(hasRenderableClips(projectWithClips(0))).toBe(false);
  });

  it('reports a timeline with at least one clip as renderable', () => {
    expect(hasRenderableClips(projectWithClips(1))).toBe(true);
  });
});
