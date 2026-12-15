import { describe, expect, it } from 'vitest';
import {
  computeLevel2Matrix,
  computeLevel2OverallStatus,
  defaultAll23HumanChecks,
  defaultL2HumanChecks,
  sanitizeAllHumanChecksPending,
  summarizeColumnReadiness,
  validateDefectRetestEntry,
  validateWorklogEntry,
  type Level2AutoStatus,
  type Level2RealStatus,
} from './u12Level2';

describe('u12Level2', () => {
  it('enforces all 23 human checks as PENDING_HUMAN_CHECK even when tampered', () => {
    const l2 = defaultL2HumanChecks();
    expect(l2).toHaveLength(4);
    expect(l2.map((c) => c.id)).toEqual(['L2-01', 'L2-02', 'L2-03', 'L2-04']);

    const canonical = defaultAll23HumanChecks();
    expect(canonical).toHaveLength(23);
    expect(new Set(canonical.map((c) => c.id)).size).toBe(23);

    const tampered = canonical.map((c) => ({ ...c, status: 'PASS' }));
    const sanitized = sanitizeAllHumanChecksPending(tampered);
    expect(sanitized).toHaveLength(23);
    expect(sanitized.every((c) => c.status === 'PENDING_HUMAN_CHECK')).toBe(true);
  });

  it('keeps Level 2 8-row matrix separated into Auto / Real / Human and prohibits interim LEVEL_2_MV_ONLY', () => {
    const auto: Record<string, Level2AutoStatus> = {
      'U12-A01': 'PASS',
      'U12-A02': 'PASS',
      'U12-A03': 'PASS',
      'U12-A04': 'PASS',
      'U12-A05': 'PASS',
      'U12-A06': 'PASS',
      'U12-A07': 'PASS',
      'U12-A08': 'PASS',
    };
    const realPartialMvOnly: Record<string, Level2RealStatus> = {
      'U10-A08_htp_chorus_2nd': 'PASS',
      'U12-R01_htp_full_song': 'PASS',
      'U12-R02_nakwon_shorts': 'NOT_RUN',
      'U12-R03_cross_work_ruleset_transfer': 'NOT_RUN',
    };
    const rows = computeLevel2Matrix(auto, realPartialMvOnly, defaultAll23HumanChecks());
    expect(rows).toHaveLength(8);
    expect(rows.every((r) => r.auto === 'PASS')).toBe(true);
    expect(rows.every((r) => r.human === 'PENDING_HUMAN_CHECK')).toBe(true);
    expect(rows[0].real).toBe('PASS');
    expect(rows[0].overall).toBe('PENDING_REAL_WORKS_AND_HUMAN_CHECK');
    expect(rows[4].real).toBe('NOT_RUN');
    expect(computeLevel2OverallStatus(rows)).toBe('PENDING_REAL_WORKS_AND_HUMAN_CHECK');
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain('LEVEL_2_MV_ONLY');
  });

  it('distinguishes PARTIAL_AUTO_ONLY from full Level 2 PASS', () => {
    const auto: Record<string, Level2AutoStatus> = Object.fromEntries(
      Array.from({ length: 8 }, (_, idx) => [`U12-A0${idx + 1}`, 'PASS']),
    );
    const noReal: Record<string, Level2RealStatus> = {
      'U10-A08_htp_chorus_2nd': 'NOT_RUN',
      'U12-R01_htp_full_song': 'NOT_RUN',
      'U12-R02_nakwon_shorts': 'NOT_RUN',
      'U12-R03_cross_work_ruleset_transfer': 'NOT_RUN',
    };
    const pendingRows = computeLevel2Matrix(auto, noReal, defaultAll23HumanChecks());
    expect(summarizeColumnReadiness(pendingRows)).toEqual({
      autoReady: true,
      realReady: false,
      humanReady: false,
      partialAutoOnly: true,
    });

    const allRealPass: Record<string, Level2RealStatus> = {
      'U10-A08_htp_chorus_2nd': 'PASS',
      'U12-R01_htp_full_song': 'PASS',
      'U12-R02_nakwon_shorts': 'PASS',
      'U12-R03_cross_work_ruleset_transfer': 'PASS',
    };
    const allHumanPass = defaultAll23HumanChecks().map((c) => ({ ...c, status: 'PASS' }));
    const passRows = computeLevel2Matrix(auto, allRealPass, allHumanPass);
    expect(computeLevel2OverallStatus(passRows)).toBe('PASS');
  });

  it('validates U12 worklog and defect-retest rules', () => {
    expect(
      validateWorklogEntry({
        unit: 'U12a',
        work_kind: 'SYNTHETIC_U12A',
        machine_tag: 'mac2-muse',
        human_active_ms: 0,
        elapsed_total_ms: 12000,
        master_audio_corrupted: 0,
        lock_breach: 0,
        unintended_change: 0,
        undo_failure: 0,
        abs_path_leak_count: 0,
        ime_leak_count: 0,
        stale_preview_count: 0,
        worst_ui_stall_ms: 14,
        audio_underrun_count: 0,
        human_checks_status: 'PENDING_HUMAN_CHECK',
      }),
    ).toEqual([]);

    const badWorklog = validateWorklogEntry({
      unit: 'U12b',
      work_kind: 'MV_FULL_SONG',
      machine_tag: 'mac2-muse',
      source_copy_id: '/Users/alice/private/mv.mp4',
      source_sha256_before: 'aaa',
      source_sha256_after: 'bbb',
      human_active_ms: 0,
      elapsed_total_ms: 0,
      master_audio_corrupted: 0,
      lock_breach: 1,
      unintended_change: 0,
      undo_failure: 0,
      abs_path_leak_count: 0,
      ime_leak_count: 0,
      stale_preview_count: 0,
      worst_ui_stall_ms: 120,
      audio_underrun_count: 0,
      human_checks_status: 'PENDING_HUMAN_CHECK',
    });
    expect(badWorklog.length).toBeGreaterThanOrEqual(4);

    const badDefect = validateDefectRetestEntry({
      defect_id: 'DEF-U12-001',
      unit: 'U12b',
      work_kind: 'SHORTS_REAL',
      severity: 'Blocker',
      symptom: 'stall',
      root_cause: 'lock',
      commit_sha: '-',
      regression_test: '-',
      retest_command: '-',
      retest_result: 'PASS',
    });
    expect(badDefect).toHaveLength(3);
  });
});
