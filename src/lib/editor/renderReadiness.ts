import type { JsonProject } from './types';

/** A project is renderable only when the timeline actually contains a clip. */
export function hasRenderableClips(project: JsonProject): boolean {
  return project.timeline.clips.length > 0;
}
