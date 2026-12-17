/**
 * Project/file storage automation settings + deterministic plan.
 * AI-callable: same settings + same inputs always produce the same plan.
 * Safety defaults: auto-manage OFF, confirm before move ON, originals are
 * never auto-deleted (archive move = copy -> verify -> path switch only).
 */
export interface StorageSettings {
  autoManage: boolean;
  activeDir: string; // internal SSD: active projects, proxy, cache
  archiveDir: string; // external disk: originals, archived projects
  unusedDays: number; // archive candidate threshold
  proxyCacheDir: string;
  lowSpaceWarnGiB: number;
  confirmBeforeMove: boolean;
}

export const DEFAULT_STORAGE_SETTINGS: StorageSettings = {
  autoManage: false,
  activeDir: '',
  archiveDir: '',
  unusedDays: 30,
  proxyCacheDir: '',
  lowSpaceWarnGiB: 20,
  confirmBeforeMove: true,
};

export function normalizeStorageSettings(raw: Partial<StorageSettings> | null): StorageSettings {
  const s = { ...DEFAULT_STORAGE_SETTINGS, ...(raw ?? {}) };
  return {
    autoManage: Boolean(s.autoManage),
    activeDir: String(s.activeDir ?? ''),
    archiveDir: String(s.archiveDir ?? ''),
    unusedDays: Math.max(1, Math.min(3650, Math.round(Number(s.unusedDays) || 30))),
    proxyCacheDir: String(s.proxyCacheDir ?? ''),
    lowSpaceWarnGiB: Math.max(1, Math.min(10000, Number(s.lowSpaceWarnGiB) || 20)),
    confirmBeforeMove: s.confirmBeforeMove !== false,
  };
}

export type StorageAction =
  | { kind: 'none'; reason: string }
  | { kind: 'warn-low-space'; freeGiB: number; thresholdGiB: number }
  | { kind: 'archive-candidate'; projectId: string; requiresConfirm: boolean; steps: string[] }
  | { kind: 'restore-candidate'; projectId: string; requiresConfirm: boolean; steps: string[] };

export function planStorageActions(params: {
  settings: StorageSettings;
  nowMs: number;
  freeActiveGiB: number;
  projects: Array<{ projectId: string; lastUsedMs: number; location: 'active' | 'archive' }>;
  reopenProjectId?: string;
}): StorageAction[] {
  const s = normalizeStorageSettings(params.settings);
  const actions: StorageAction[] = [];
  if (params.freeActiveGiB < s.lowSpaceWarnGiB) {
    actions.push({ kind: 'warn-low-space', freeGiB: params.freeActiveGiB, thresholdGiB: s.lowSpaceWarnGiB });
  }
  if (!s.autoManage) {
    actions.push({ kind: 'none', reason: '자동 관리 꺼짐' });
    return actions;
  }
  const unusedMs = s.unusedDays * 24 * 60 * 60 * 1000;
  for (const p of params.projects) {
    if (params.reopenProjectId === p.projectId && p.location === 'archive') {
      actions.push({
        kind: 'restore-candidate', projectId: p.projectId, requiresConfirm: s.confirmBeforeMove,
        steps: ['아카이브에서 활성 폴더로 복사', '해시 검증', '경로 전환', '원본 아카이브 유지(자동 삭제 금지)'],
      });
    } else if (p.location === 'active' && params.nowMs - p.lastUsedMs >= unusedMs) {
      actions.push({
        kind: 'archive-candidate', projectId: p.projectId, requiresConfirm: s.confirmBeforeMove,
        steps: ['활성에서 아카이브로 복사', '해시 검증', '경로 전환', '원본 자동 삭제 금지(승인 게이트)'],
      });
    }
  }
  if (actions.length === 0) actions.push({ kind: 'none', reason: '이동 후보 없음' });
  return actions;
}
