import { describe, expect, it } from 'vitest';
import { DEFAULT_STORAGE_SETTINGS, normalizeStorageSettings, planStorageActions } from './storageSettings';

describe('storage settings plan', () => {
  it('defaults are safe: auto off, confirm on', () => {
    expect(DEFAULT_STORAGE_SETTINGS.autoManage).toBe(false);
    expect(DEFAULT_STORAGE_SETTINGS.confirmBeforeMove).toBe(true);
    expect(normalizeStorageSettings({ unusedDays: 0 }).unusedDays).toBe(30);
  });
  it('warns on low space and does nothing when auto-manage is off', () => {
    const actions = planStorageActions({
      settings: DEFAULT_STORAGE_SETTINGS, nowMs: 100 * 86400000, freeActiveGiB: 5,
      projects: [{ projectId: 'p1', lastUsedMs: 0, location: 'active' }],
    });
    expect(actions[0].kind).toBe('warn-low-space');
    expect(actions.some((a) => a.kind === 'archive-candidate')).toBe(false);
  });
  it('plans archive/restore deterministically with copy-verify-switch, never delete', () => {
    const settings = { ...DEFAULT_STORAGE_SETTINGS, autoManage: true, unusedDays: 30 };
    const actions = planStorageActions({
      settings, nowMs: 100 * 86400000, freeActiveGiB: 100, reopenProjectId: 'p2',
      projects: [
        { projectId: 'p1', lastUsedMs: 0, location: 'active' },
        { projectId: 'p2', lastUsedMs: 0, location: 'archive' },
      ],
    });
    expect(actions.map((a) => a.kind)).toEqual(['archive-candidate', 'restore-candidate']);
    for (const a of actions) {
      if (a.kind === 'archive-candidate' || a.kind === 'restore-candidate') {
        expect(a.requiresConfirm).toBe(true);
        expect(a.steps.join(' ')).toContain('자동 삭제 금지');
      }
    }
  });
});
