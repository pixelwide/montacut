import { describe, expect, it } from 'vitest';
import {
  computePercentileMs,
  evaluateUiOverheadBudget,
  summarizeMetricSamples,
  validateHumanCheckPackage,
} from './u07Runner';
import type { JsonReversalPoint, PendingHumanCheckItem } from './types';

describe('U07b harness helpers', () => {
  it('computes ceil(p*N) percentiles cleanly for 0, 1, and 120 samples', () => {
    expect(computePercentileMs([], 0.95)).toBe(0);
    expect(computePercentileMs([14.2], 0.95)).toBe(14.2);

    const samples = Array.from({ length: 120 }, (_, i) => i + 1);
    const summary = summarizeMetricSamples(samples);
    expect(summary.count).toBe(120);
    expect(summary.p50_ms).toBe(60);
    expect(summary.p95_ms).toBe(114);
    expect(summary.p99_ms).toBe(119);
    expect(summary.max_ms).toBe(120);
    expect(summary.mean_ms).toBeCloseTo(60.5, 6);
  });

  it('enforces UI overhead <= 16.0ms budget in SC-05 breakdown', () => {
    const good = evaluateUiOverheadBudget([12.0, 18.0, 10.0], [4.0, 7.0, 2.0], 16.0);
    expect(good.within_budget).toBe(true);
    expect(good.ui_overhead_ms.max_ms).toBeCloseTo(11.0, 6);

    const bad = evaluateUiOverheadBudget([25.0, 26.0], [3.0, 4.0], 16.0);
    expect(bad.within_budget).toBe(false);
    expect(bad.ui_overhead_ms.p95_ms).toBeGreaterThan(16.0);
  });

  it('never allows auto-PASS on H-01..H-04 human check package', () => {
    const valid: PendingHumanCheckItem[] = [
      { id: 'H-01', title: 'Retime/IME', status: 'PENDING_HUMAN_CHECK' },
      { id: 'H-02', title: 'Scale/SafeArea', status: 'PENDING_HUMAN_CHECK' },
      { id: 'H-03', title: 'UX/Audio', status: 'PENDING_HUMAN_CHECK' },
      { id: 'H-04', title: 'Aspect Policy', status: 'PENDING_HUMAN_CHECK' },
    ];
    expect(validateHumanCheckPackage(valid)).toEqual({
      ok: true,
      ids: ['H-01', 'H-02', 'H-03', 'H-04'],
      allPending: true,
    });

    const spoofed: PendingHumanCheckItem[] = [
      { id: 'H-01', title: 'Retime/IME', status: 'PASS' },
      { id: 'H-02', title: 'Scale/SafeArea', status: 'PENDING_HUMAN_CHECK' },
      { id: 'H-03', title: 'UX/Audio', status: 'PENDING_HUMAN_CHECK' },
      { id: 'H-04', title: 'Aspect Policy', status: 'PENDING_HUMAN_CHECK' },
    ];
    expect(validateHumanCheckPackage(spoofed).ok).toBe(false);
  });

  it('aligns JsonReversalPoint with shorts.project.json first_frame_time schema', () => {
    const rev: JsonReversalPoint = {
      point_id: 'rev_01',
      first_frame_time: { num: 180, timebase: 30, rate_den: 1 },
    };
    expect(rev.first_frame_time.num).toBe(180);
  });
});
