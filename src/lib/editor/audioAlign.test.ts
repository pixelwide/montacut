import { describe, expect, it } from 'vitest';
import { candidateApplyState, friendlyConflictMessage, planSoundAlign, reconcileAssetStatus, verifyAlignRecipe } from './audioAlign';

const track = Array.from({ length: 600 }, (_, i) => 0.5 + 0.5 * Math.sin(i / 7) + (i % 50 === 0 ? 1 : 0));

describe('planSoundAlign', () => {
  it('places clip at matching position snapped to frame boundary', () => {
    const clip = track.slice(200, 350);
    const plan = planSoundAlign([{ clipId: 'c1', envelope: clip, currentStartFrame: 0 }], track, { fps: 30 });
    expect(plan.assignments).toHaveLength(1);
    expect(plan.assignments[0].startFrame).toBe(60); // 2.00s * 30
    expect(plan.undo[0]).toEqual({ clipId: 'c1', fromFrame: 0, toFrame: 60 });
    expect(verifyAlignRecipe(plan, [{ clipId: 'c1', envelope: clip }], track)).toBe(true);
  });
  it('does not auto-place ambiguous repeated chorus', () => {
    const repeated = [...track.slice(0, 300), ...track.slice(0, 300)];
    const plan = planSoundAlign([{ clipId: 'c1', envelope: repeated.slice(50, 200) }], repeated, {});
    expect(plan.assignments).toHaveLength(0);
    expect(plan.unplaced[0].reason).toContain('반복 구간');
    expect(plan.unplaced[0].candidates.length).toBeGreaterThan(1);
  });
  it('skips locked clips and grows tracks on overlap', () => {
    const clip = track.slice(200, 350);
    const plan = planSoundAlign([
      { clipId: 'a', envelope: clip }, { clipId: 'b', envelope: clip },
      { clipId: 'l', envelope: clip, locked: true },
    ], track, { mainTrackIndex: 1 });
    expect(plan.trackCount).toBe(2);
    expect(plan.assignments.find((x) => x.trackIndex === 1)?.isMainTrack).toBe(true);
    expect(plan.unplaced[0].clipId).toBe('l');
  });
});

describe('astra improvements', () => {
  it('reconciles online vs offline diagnostic', () => {
    expect(reconcileAssetStatus('online', ['CONFLICT_ASSET_OFFLINE']).inconsistent).toBe(true);
    expect(reconcileAssetStatus('online', []).label).toBe('온라인');
  });
  it('friendly messages and apply button state', () => {
    expect(friendlyConflictMessage('CONFLICT_ASSET_OFFLINE')).toContain('재연결');
    expect(candidateApplyState({ busy: false, stale: false, selectedCount: 0 }).disabled).toBe(true);
    expect(candidateApplyState({ busy: false, stale: false, selectedCount: 2 }).label).toContain('2개');
  });
});

describe('friendlyConflictMessage UI-UX coverage', () => {
  it('explains guide audio leak as output-gate auto-exclusion', () => {
    const guide = friendlyConflictMessage('CONFLICT_GUIDE_AUDIO_LEAK');
    expect(guide).toContain('자동 제외');
    expect(guide).not.toContain('출력을 끄세요');
  });
  it('explains gap/duration and source shortage conflicts without raw codes', () => {
    const gap = friendlyConflictMessage('CONFLICT_GAP_OR_DURATION');
    expect(gap).toContain('길이');
    expect(gap).not.toContain('CONFLICT_GAP_OR_DURATION');
    const short = friendlyConflictMessage('CONFLICT_SOURCE_SHORTAGE');
    expect(short).toContain('짧');
    expect(short).not.toContain('CONFLICT_SOURCE_SHORTAGE');
  });
  it('adds concrete asset/shortage/lock details when diagnostics provide them', () => {
    const msg = friendlyConflictMessage('CONFLICT_SOURCE_SHORTAGE', {
      at_time: { num: 300, timebase: 30, rate_den: 1 },
      boundary_time: null,
      violated_lock_ids: [],
      affected_ranges: [],
      asset_id: 'ast_short',
      anchor_id: null,
      sync_policy: null,
      shortage_frames: 12,
      shift_frames: null,
      first_displaced_lock_boundary: null,
      suggested_resolutions: ['ALT_TAKE:ast_long'],
    });
    expect(msg).toContain('ast_short');
    expect(msg).toContain('12프레임 부족');
    expect(msg).toContain('300f');
    expect(msg).toContain('ALT_TAKE:ast_long');
  });
});
