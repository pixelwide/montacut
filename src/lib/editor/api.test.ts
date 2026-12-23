import { describe, expect, it } from 'vitest';
import {
  buildPreviewPngUrl,
  classifyProjectOpenError,
  compareProjectSummaries,
  summarizeProject,
  validateProjectPathInput,
  type ProjectSummary,
} from './api';
import type { BootstrapResp } from './types';

function fakeBoot(over: Partial<ProjectSummary> = {}): BootstrapResp {
  const clipCount = over.clipCount ?? 3;
  const lockCount = over.lockCount ?? 1;
  return {
    dirty: over.dirty ?? false,
    project: {
      project_id: over.projectId ?? 'proj-1',
      current_rev: over.rev ?? 7,
      timeline: {
        sequence: { name: over.name ?? '후렴 편집' },
        clips: Array.from({ length: clipCount }, (_, i) => ({ clip_id: `c${i}` })),
      },
      lock_table: Array.from({ length: lockCount }, (_, i) => ({ lock_id: `l${i}` })),
    },
  } as unknown as BootstrapResp;
}

describe('integrated preview PNG URL', () => {
  it('keeps full-resolution defaults and adds optional display-size caps', () => {
    expect(
      buildPreviewPngUrl({
        timelineFrame: 120,
        showSafeArea: true,
        showTimecode: true,
        showSubtitles: true,
        branch: '',
      })
    ).toBe(
      '/api/preview/frame.png?timeline_frame=120&show_safe_area=true&show_timecode=true&show_subtitles=true&branch='
    );
    expect(
      buildPreviewPngUrl({
        timelineFrame: 121,
        showSafeArea: false,
        showTimecode: false,
        showSubtitles: false,
        branch: 'br/1',
        selQuery: 'a,b',
        maxWidth: 1280,
        maxHeight: 720,
      })
    ).toBe(
      '/api/preview/frame.png?timeline_frame=121&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=br%2F1&sel=a%2Cb&max_width=1280&max_height=720'
    );
  });

  it('appends the project revision so an edit commit forces a fresh frame URL', () => {
    expect(
      buildPreviewPngUrl({
        timelineFrame: 0,
        showSafeArea: true,
        showTimecode: true,
        showSubtitles: true,
        branch: '',
        maxWidth: 960,
        maxHeight: 540,
        revision: 'proj-1:8',
      })
    ).toBe(
      '/api/preview/frame.png?timeline_frame=0&show_safe_area=true&show_timecode=true&show_subtitles=true&branch=&max_width=960&max_height=540&rev=proj-1%3A8'
    );
  });
});

describe('Astra 02 project open helpers', () => {
  it('summarizes name/rev/clips/locks/dirty for before-after compare', () => {
    expect(summarizeProject(fakeBoot())).toEqual({
      name: '후렴 편집',
      projectId: 'proj-1',
      rev: 7,
      clipCount: 3,
      lockCount: 1,
      dirty: false,
    });
    // 빈 시퀀스 이름이면 project_id로 대체
    expect(summarizeProject(fakeBoot({ name: '  ' })).name).toBe('proj-1');
  });

  it('compare rows mark only changed fields (resume of same project is unchanged)', () => {
    const before = summarizeProject(fakeBoot());
    const same = compareProjectSummaries(before, summarizeProject(fakeBoot()));
    expect(same.every((r) => !r.changed)).toBe(true);
    const after = compareProjectSummaries(
      before,
      summarizeProject(fakeBoot({ rev: 8, clipCount: 4 }))
    );
    expect(after.filter((r) => r.changed).map((r) => r.label)).toEqual([
      '개정(rev)',
      '클립 수',
    ]);
  });

  it('path validation rejects empty, media files and non-json', () => {
    expect(validateProjectPathInput('  ')).toContain('경로');
    expect(validateProjectPathInput('/tmp/clip.mp4')).toContain('영상');
    expect(validateProjectPathInput('/tmp/project.txt')).toContain('.json');
    expect(validateProjectPathInput('/tmp/my.project.json')).toBeNull();
  });

  it('classifies open errors: not found vs corrupt vs schema', () => {
    expect(classifyProjectOpenError('PROJECT_NOT_FOUND: /x.json').kind).toBe('not_found');
    expect(
      classifyProjectOpenError('/api/project/open (400): open project: store I/O error: No such file')
        .kind
    ).toBe('not_found');
    expect(classifyProjectOpenError('unrecoverable corruption: project validation failed').kind).toBe(
      'corrupt'
    );
    expect(classifyProjectOpenError('expected value at line 1 column 1').kind).toBe('corrupt');
    expect(classifyProjectOpenError("SCHEMA_VERSION_UNSUPPORTED: found 'x'").kind).toBe(
      'unsupported_schema'
    );
    expect(classifyProjectOpenError('host lock').kind).toBe('other');
  });
});
