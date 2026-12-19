import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as ui from '../src/modules/recent-project-recovery-banner/index.mjs';
import {
  RecentRecoveryError,
  UnsupportedPlatformError,
  SUPPORTED_PLATFORMS,
  PLATFORM_RULES,
  MAC_ONLY_FEATURES,
  createPlatformAdapter,
  getPlatformAdapter,
  parseTimestampMs,
  MAX_RECENT_PROJECTS,
  RECENT_ICONS,
  buildRecentProjectList,
  recordRecentProject,
  RECOVERY_STATUSES,
  RECOVERY_REASONS,
  RECOVERY_CHOICES,
  RECOVERY_CHOICE_VALUES,
  RECOVERY_ICONS,
  RECOVERY_CHOICE_RULES,
  buildRecoveryKey,
  evaluateRecoveryCandidate,
  RECOVERY_STATE_VERSION,
  RECOVERY_EVENT_TYPES,
  validateRecoveryUiState,
  createRecoveryUiState,
  reduceRecoveryUi,
  isRecoveryBannerVisible,
  isRecoveryKeyDismissed,
  serializeRecoveryUiState,
  deserializeRecoveryUiState,
  RECOVERY_UI_COPY,
  buildRecoveryUiViewModel,
  evaluateRecoveryDecision,
  RECOVERY_RECIPES,
  RECOVERY_RECIPE_IDS,
  runRecoveryRecipe,
  RECOVERY_API,
} from '../src/modules/recent-project-recovery-banner/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = join(HERE, '..', 'src', 'modules', 'recent-project-recovery-banner');
const TZ = 'Asia/Seoul';

const T = (iso) => Date.parse(iso);
const errCode = (code) => (error) => error instanceof RecentRecoveryError && error.code === code;

function recent(path, lastOpenedAt, extra = {}) {
  return { path, lastOpenedAt, ...extra };
}

function recoveryPoint(path, savedAt, extra = {}) {
  return { projectPath: path, savedAt, ...extra };
}

function originalFile(path, updatedAt, extra = {}) {
  return { path, exists: true, updatedAt, ...extra };
}

function stateWithBanner({ savedAt = '2026-12-19T09:00:00.000Z' } = {}) {
  return createRecoveryUiState({
    platform: 'darwin',
    timeZone: TZ,
    recovery: recoveryPoint('/Users/me/Movies/Project A.montacut', savedAt, {
      snapshotId: 'snap-1',
    }),
    original: originalFile(
      '/Users/me/Movies/Project A.montacut',
      '2026-12-19T08:00:00.000Z',
    ),
  });
}

// --- 플랫폼 경계 ---

test('플랫폼: 맥 기준 어댑터와 맥 전용 기능 목록을 제공한다', () => {
  assert.deepEqual([...SUPPORTED_PLATFORMS], ['darwin']);
  assert.equal(PLATFORM_RULES.darwin.baseline, true);
  assert.equal(PLATFORM_RULES.darwin.macOnly, true);

  const adapter = getPlatformAdapter();
  assert.equal(adapter.platform, 'darwin');
  assert.equal(adapter.name, 'macOS');
  assert.equal(adapter.baseline, true);
  assert.equal(adapter.macOnly, true);
  assert.equal(adapter.openProjectShortcut, 'Mod+O');
  assert.equal(adapter.openProjectShortcutDisplay, '⌘O');
  assert.equal(adapter.formatShortcut('Mod+Shift+O'), '⌘⇧O');
  assert.equal(adapter.missingFileLabel, '파일 없음');
  assert.equal(adapter.revealInFinderLabel, 'Finder에서 보기');

  assert.ok(MAC_ONLY_FEATURES.length >= 3);
  for (const feature of MAC_ONLY_FEATURES) {
    assert.ok(feature.id && feature.label && feature.detail);
  }
  assert.equal(getPlatformAdapter('darwin'), adapter);
});

test('플랫폼: 경로 정규화(NFC·슬래시·대소문자 무시)와 시각 표기를 어댑터가 담당한다', () => {
  const adapter = getPlatformAdapter('darwin');
  const nfd = '/Users/me/Movies/한글.montacut'.normalize('NFD');
  assert.equal(adapter.normalizePath(nfd), '/Users/me/Movies/한글.montacut'.normalize('NFC'));
  assert.equal(adapter.normalizePath('//Users//me///Project A.montacut/'), '/Users/me/Project A.montacut');
  assert.equal(
    adapter.pathKey('/Users/me/Movies/Project A.montacut'),
    adapter.pathKey('/users/ME/movies/project a.montacut'),
  );
  assert.equal(
    adapter.formatDateTime(T('2026-12-19T09:00:00.000Z'), TZ),
    '2026-12-19 18:00',
  );
  assert.equal(
    adapter.formatDateTime(T('2026-12-19T15:30:00.000Z'), 'UTC'),
    '2026-12-19 15:30',
  );
});

test('플랫폼: 지원하지 않는 플랫폼은 UnsupportedPlatformError로 거부한다', () => {
  assert.throws(
    () => createPlatformAdapter('win32'),
    (error) =>
      error instanceof UnsupportedPlatformError &&
      error instanceof RecentRecoveryError &&
      error.code === 'UNSUPPORTED_PLATFORM',
  );
  assert.throws(() => getPlatformAdapter('linux'), errCode('UNSUPPORTED_PLATFORM'));
  assert.throws(
    () => createRecoveryUiState({ platform: 'linux' }),
    errCode('UNSUPPORTED_PLATFORM'),
  );
});

// --- 최근 프로젝트 목록 ---

test('최근 목록: 최신 열람 순으로 정렬하고 없는 파일은 유지하며 missing으로 표시한다', () => {
  const items = buildRecentProjectList(
    [
      recent('/Users/me/Movies/Old.montacut', '2026-12-18T10:00:00.000Z'),
      recent('/Users/me/Movies/Gone.montacut', '2026-12-19T12:00:00.000Z', { exists: false }),
      recent('/Users/me/Movies/New.montacut', '2026-12-19T14:00:00.000Z'),
      recent('/Users/me/Movies/Flagged.montacut', '2026-12-19T11:00:00.000Z', {
        missing: true,
      }),
    ],
    { platform: 'darwin', limit: 10 },
  );

  assert.deepEqual(
    items.map((item) => item.name),
    ['New.montacut', 'Gone.montacut', 'Flagged.montacut', 'Old.montacut'],
  );
  assert.equal(items[0].missing, false);
  assert.equal(items[0].statusIcon, null);
  assert.equal(items[1].missing, true);
  assert.equal(items[1].statusIcon, RECENT_ICONS.MISSING);
  assert.equal(items[2].missing, true);
  assert.equal(items[3].missing, false);
  for (const item of items) {
    assert.equal(item.icon, RECENT_ICONS.PROJECT);
    assert.equal(item.lastOpenedAt, new Date(item.lastOpenedAtMs).toISOString());
  }
});

test('최근 목록: 같은 경로는 맥 대소문자·NFC 무시로 중복 제거하고 최신 항목을 남긴다', () => {
  const items = buildRecentProjectList([
    recent('/Users/me/Movies/Project.montacut', '2026-12-19T09:00:00.000Z', {
      name: '이전 이름',
    }),
    recent('/users/ME/movies/project.montacut', '2026-12-19T10:00:00.000Z', {
      name: '최신 이름',
    }),
    recent('/Users/me/Movies/Project.montacut/'.normalize('NFD'), '2026-12-19T08:00:00.000Z', {
      name: '더 오래된 항목',
    }),
  ]);

  assert.equal(items.length, 1);
  assert.equal(items[0].name, '최신 이름');
  assert.equal(items[0].lastOpenedAt, '2026-12-19T10:00:00.000Z');
});

test('최근 목록: 동률이면 없는 파일보다 존재하는 파일을 남기고 개수 제한을 적용한다', () => {
  const tie = buildRecentProjectList([
    recent('/Users/me/A.montacut', '2026-12-19T10:00:00.000Z', { exists: false, name: 'A' }),
    recent('/users/me/a.montacut', '2026-12-19T10:00:00.000Z', { exists: true, name: 'A2' }),
  ]);
  assert.equal(tie.length, 1);
  assert.equal(tie[0].missing, false);
  assert.equal(tie[0].name, 'A2');

  const entries = Array.from({ length: MAX_RECENT_PROJECTS + 3 }, (_, index) =>
    recent(`/Users/me/P${String(index).padStart(2, '0')}.montacut`, `2026-12-19T${String(index).padStart(2, '0')}:00:00.000Z`),
  );
  const limited = buildRecentProjectList(entries);
  assert.equal(limited.length, MAX_RECENT_PROJECTS);
  assert.equal(limited[0].name, 'P12.montacut');
  assert.equal(buildRecentProjectList(entries, { limit: 2 }).length, 2);
});

test('최근 목록: recordRecentProject는 다시 연 프로젝트를 최신으로 올린다', () => {
  const before = buildRecentProjectList([
    recent('/Users/me/A.montacut', '2026-12-19T09:00:00.000Z'),
    recent('/Users/me/B.montacut', '2026-12-19T10:00:00.000Z'),
  ]);
  const after = recordRecentProject(before, {
    path: '/Users/me/A.montacut',
    lastOpenedAt: '2026-12-19T11:00:00.000Z',
  });
  assert.deepEqual(after.map((item) => item.name), ['A.montacut', 'B.montacut']);
  assert.equal(after[0].lastOpenedAt, '2026-12-19T11:00:00.000Z');
});

test('최근 목록: 잘못된 입력은 INVALID_INPUT으로 거부한다', () => {
  assert.throws(() => buildRecentProjectList('nope'), errCode('INVALID_INPUT'));
  assert.throws(() => buildRecentProjectList([{}]), errCode('INVALID_INPUT'));
  assert.throws(
    () => buildRecentProjectList([recent('/Users/me/A.montacut', 'not-a-date')]),
    errCode('INVALID_INPUT'),
  );
  assert.throws(
    () => buildRecentProjectList([recent('/Users/me/A.montacut', '2026-12-19T09:00:00.000Z', { exists: 'yes' })]),
    errCode('INVALID_INPUT'),
  );
  assert.throws(
    () => buildRecentProjectList([], { limit: 0 }),
    errCode('INVALID_INPUT'),
  );
  assert.throws(() => parseTimestampMs(null), errCode('INVALID_INPUT'));
});

// --- 복구 지점 판정 ---

test('복구 판정: 복구 지점이 원본보다 최신이면 available(newer-than-original)이다', () => {
  const candidate = evaluateRecoveryCandidate(
    {
      recovery: recoveryPoint('/Users/me/Movies/Project.montacut', '2026-12-19T09:00:00.000Z', {
        snapshotId: 'snap-9',
      }),
      original: originalFile('/Users/me/Movies/Project.montacut', '2026-12-19T08:00:00.000Z'),
    },
    { platform: 'darwin', timeZone: TZ },
  );

  assert.equal(candidate.present, true);
  assert.equal(candidate.status, RECOVERY_STATUSES.AVAILABLE);
  assert.equal(candidate.available, true);
  assert.equal(candidate.isNewerThanOriginal, true);
  assert.equal(candidate.originalMissing, false);
  assert.equal(candidate.reason, RECOVERY_REASONS.NEWER_THAN_ORIGINAL);
  assert.equal(candidate.snapshotId, 'snap-9');
  assert.equal(candidate.recoverySavedAt, '2026-12-19T09:00:00.000Z');
  assert.equal(candidate.recoverySavedAtDisplay, '2026-12-19 18:00');
  assert.equal(candidate.originalUpdatedAtDisplay, '2026-12-19 17:00');
  assert.equal(candidate.key, `recovery:${candidate.projectPathKey}:${T('2026-12-19T09:00:00.000Z')}`);
});

test('복구 판정: 원본과 같거나 더 오래된 복구 지점은 not-newer로 표시한다', () => {
  const equal = evaluateRecoveryCandidate({
    recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'),
    original: originalFile('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'),
  });
  assert.equal(equal.status, RECOVERY_STATUSES.NOT_NEWER);
  assert.equal(equal.available, false);
  assert.equal(equal.isNewerThanOriginal, false);
  assert.equal(equal.reason, RECOVERY_REASONS.NOT_NEWER_THAN_ORIGINAL);

  const older = evaluateRecoveryCandidate({
    recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-19T08:00:00.000Z'),
    original: originalFile('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'),
  });
  assert.equal(older.available, false);
  assert.equal(older.isNewerThanOriginal, false);
});

test('복구 판정: 원본이 없으면 항상 복구 가능(original-missing)으로 판정한다', () => {
  const cases = [
    { original: originalFile('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z', { exists: false }) },
    { original: null },
    { original: { path: '/Users/me/P.montacut' } },
  ];
  for (const { original } of cases) {
    const candidate = evaluateRecoveryCandidate(
      {
        recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-18T09:00:00.000Z'),
        original,
      },
      { timeZone: TZ },
    );
    assert.equal(candidate.available, true);
    assert.equal(candidate.isNewerThanOriginal, true);
    assert.equal(candidate.originalMissing, true);
    assert.equal(candidate.status, RECOVERY_STATUSES.AVAILABLE);
    assert.equal(candidate.reason, RECOVERY_REASONS.ORIGINAL_MISSING);
    assert.equal(candidate.originalUpdatedAt, null);
    assert.equal(candidate.originalUpdatedAtDisplay, null);
  }
});

test('복구 판정: 복구 지점이 없으면 status none이고 키는 경로 대소문자를 무시한다', () => {
  const none = evaluateRecoveryCandidate({ recovery: null, original: null });
  assert.equal(none.present, false);
  assert.equal(none.status, RECOVERY_STATUSES.NONE);
  assert.equal(none.available, false);
  assert.equal(none.key, null);
  assert.equal(none.reason, RECOVERY_REASONS.NO_RECOVERY);

  const keyA = buildRecoveryKey(
    { projectPath: '/Users/me/Movies/Project.montacut', savedAtMs: T('2026-12-19T09:00:00.000Z') },
    { platform: 'darwin' },
  );
  const keyB = buildRecoveryKey(
    { projectPath: '/users/ME/movies/project.montacut', savedAtMs: T('2026-12-19T09:00:00.000Z') },
    { platform: 'darwin' },
  );
  assert.equal(keyA, keyB);
});

test('복구 판정: 잘못된 시각·경로 입력은 INVALID_INPUT으로 거부한다', () => {
  assert.throws(
    () => evaluateRecoveryCandidate({ recovery: { projectPath: '', savedAt: 1 } }),
    errCode('INVALID_INPUT'),
  );
  assert.throws(
    () => evaluateRecoveryCandidate({ recovery: recoveryPoint('/Users/me/P.montacut', 'bad') }),
    errCode('INVALID_INPUT'),
  );
  assert.throws(
    () =>
      evaluateRecoveryCandidate({
        recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'),
        original: { path: '/Users/me/P.montacut', exists: true },
      }),
    errCode('INVALID_INPUT'),
  );
});

// --- 상태 전이: 배너 닫기·복구/원본/버리기 ---

test('배너: 복구 지점이 최신이면 표시되고 닫은 뒤 같은 지점은 다시 표시하지 않는다', () => {
  const state = stateWithBanner();
  assert.equal(isRecoveryBannerVisible(state), true);
  assert.equal(state.version, RECOVERY_STATE_VERSION);

  const dismissed = reduceRecoveryUi(state, { type: RECOVERY_EVENT_TYPES.DISMISS_BANNER });
  assert.equal(dismissed.state === state, false);
  assert.equal(isRecoveryBannerVisible(dismissed.state), false);
  assert.equal(isRecoveryKeyDismissed(dismissed.state, state.recovery.key), true);
  assert.deepEqual(dismissed.effects, [
    {
      type: 'dismiss-recovery-banner',
      key: state.recovery.key,
      projectPath: '/Users/me/Movies/Project A.montacut',
    },
  ]);
  // 입력 상태 불변
  assert.equal(isRecoveryBannerVisible(state), true);

  // 같은 복구 지점을 다시 통보해도 재표시 금지
  const again = reduceRecoveryUi(dismissed.state, {
    type: RECOVERY_EVENT_TYPES.SET_RECOVERY,
    recovery: state.recovery.present
      ? recoveryPoint('/Users/me/Movies/Project A.montacut', '2026-12-19T09:00:00.000Z', {
          snapshotId: 'snap-1',
        })
      : null,
    original: originalFile(
      '/Users/me/Movies/Project A.montacut',
      '2026-12-19T08:00:00.000Z',
    ),
  });
  assert.equal(isRecoveryBannerVisible(again.state), false);
  assert.deepEqual(again.effects, []);

  // 이미 닫힌 배너를 또 닫아도 상태 유지
  const noop = reduceRecoveryUi(dismissed.state, { type: RECOVERY_EVENT_TYPES.DISMISS_BANNER });
  assert.equal(noop.state, dismissed.state);
  assert.deepEqual(noop.effects, []);
});

test('배너: 닫은 뒤 더 새로운 복구 지점이 생기면 새 키로 다시 표시된다', () => {
  const state = stateWithBanner();
  const dismissed = reduceRecoveryUi(state, { type: RECOVERY_EVENT_TYPES.DISMISS_BANNER }).state;
  const newer = reduceRecoveryUi(dismissed, {
    type: RECOVERY_EVENT_TYPES.SET_RECOVERY,
    recovery: recoveryPoint('/Users/me/Movies/Project A.montacut', '2026-12-19T10:00:00.000Z', {
      snapshotId: 'snap-2',
    }),
    original: originalFile(
      '/Users/me/Movies/Project A.montacut',
      '2026-12-19T08:00:00.000Z',
    ),
  });
  assert.equal(newer.state.recovery.key !== state.recovery.key, true);
  assert.equal(isRecoveryBannerVisible(newer.state), true);
});

test('배너: 원본보다 오래된 복구 지점은 자동으로 표시하지 않는다', () => {
  const state = createRecoveryUiState({
    recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-19T07:00:00.000Z'),
    original: originalFile('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'),
    timeZone: TZ,
  });
  assert.equal(state.recovery.available, false);
  assert.equal(isRecoveryBannerVisible(state), false);
  const dismissed = reduceRecoveryUi(state, { type: RECOVERY_EVENT_TYPES.DISMISS_BANNER });
  assert.equal(dismissed.state, state);
});

test('선택: 복구는 복구 프로젝트 열기 효과를 내고 복구 지점을 정리한다', () => {
  const state = stateWithBanner();
  const result = reduceRecoveryUi(state, {
    type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY,
    choice: RECOVERY_CHOICES.RECOVER,
  });
  assert.equal(result.state.recovery, null);
  assert.equal(isRecoveryBannerVisible(result.state), false);
  assert.equal(isRecoveryKeyDismissed(result.state, state.recovery.key), true);
  assert.deepEqual(result.state.lastResolution, {
    action: 'recover',
    key: state.recovery.key,
    projectPath: '/Users/me/Movies/Project A.montacut',
    snapshotId: 'snap-1',
    recoverySavedAt: '2026-12-19T09:00:00.000Z',
    opened: 'recovered',
  });
  assert.deepEqual(result.effects, [
    {
      type: 'open-recovered-project',
      choice: 'recover',
      projectPath: '/Users/me/Movies/Project A.montacut',
      snapshotId: 'snap-1',
      recoverySavedAt: '2026-12-19T09:00:00.000Z',
      recoveryKey: state.recovery.key,
      opens: 'recovered',
    },
  ]);
  assert.equal(state.recovery.present, true);
});

test('선택: 원본 열기는 원본 프로젝트 열기 효과를 낸다', () => {
  const state = stateWithBanner();
  const result = reduceRecoveryUi(state, {
    type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY,
    choice: RECOVERY_CHOICES.OPEN_ORIGINAL,
  });
  assert.equal(result.state.recovery, null);
  assert.equal(result.state.lastResolution.opened, 'original');
  assert.equal(result.effects.length, 1);
  assert.equal(result.effects[0].type, 'open-original-project');
  assert.equal(result.effects[0].opens, 'original');
  assert.equal(result.effects[0].choice, 'open-original');
});

test('선택: 버리기는 복구 스냅샷 삭제 효과를 내고 배너를 정리한다', () => {
  const state = stateWithBanner();
  const result = reduceRecoveryUi(state, {
    type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY,
    choice: RECOVERY_CHOICES.DISCARD,
  });
  assert.equal(result.state.recovery, null);
  assert.equal(result.state.lastResolution.opened, null);
  assert.deepEqual(result.effects, [
    {
      type: 'discard-recovery-snapshot',
      choice: 'discard',
      projectPath: '/Users/me/Movies/Project A.montacut',
      snapshotId: 'snap-1',
      recoverySavedAt: '2026-12-19T09:00:00.000Z',
      recoveryKey: state.recovery.key,
      opens: null,
    },
  ]);
});

test('선택: 오래된 복구 지점은 복구가 거부되고 원본 열기·버리기는 허용된다', () => {
  const state = createRecoveryUiState({
    recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-19T07:00:00.000Z'),
    original: originalFile('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'),
    timeZone: TZ,
  });
  assert.throws(
    () =>
      reduceRecoveryUi(state, {
        type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY,
        choice: RECOVERY_CHOICES.RECOVER,
      }),
    errCode('INVALID_TRANSITION'),
  );
  const original = reduceRecoveryUi(state, {
    type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY,
    choice: RECOVERY_CHOICES.OPEN_ORIGINAL,
  });
  assert.equal(original.effects[0].type, 'open-original-project');
  const discarded = reduceRecoveryUi(state, {
    type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY,
    choice: RECOVERY_CHOICES.DISCARD,
  });
  assert.equal(discarded.effects[0].type, 'discard-recovery-snapshot');
});

test('선택: 복구 지점이 없거나 선택지가 잘못되면 오류를 낸다', () => {
  const empty = createRecoveryUiState();
  assert.throws(
    () =>
      reduceRecoveryUi(empty, {
        type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY,
        choice: RECOVERY_CHOICES.RECOVER,
      }),
    errCode('INVALID_TRANSITION'),
  );
  assert.throws(
    () =>
      reduceRecoveryUi(stateWithBanner(), {
        type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY,
        choice: 'keep-both',
      }),
    errCode('INVALID_INPUT'),
  );
  assert.throws(
    () => reduceRecoveryUi(empty, { type: 'unknown' }),
    errCode('INVALID_EVENT'),
  );
  assert.throws(
    () => reduceRecoveryUi(empty, { type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY }),
    errCode('INVALID_INPUT'),
  );
});

test('상태: 최근 목록 이벤트는 정렬·중복 제거하고 변경이 없으면 같은 상태를 돌려준다', () => {
  const initial = createRecoveryUiState({
    recents: [
      recent('/Users/me/A.montacut', '2026-12-19T09:00:00.000Z'),
      recent('/Users/me/B.montacut', '2026-12-19T10:00:00.000Z'),
    ],
    timeZone: TZ,
  });
  assert.deepEqual(initial.recents.map((item) => item.name), ['B.montacut', 'A.montacut']);

  const opened = reduceRecoveryUi(initial, {
    type: RECOVERY_EVENT_TYPES.RECORD_OPEN,
    project: recent('/Users/me/A.montacut', '2026-12-19T11:00:00.000Z'),
  });
  assert.deepEqual(opened.state.recents.map((item) => item.name), ['A.montacut', 'B.montacut']);
  assert.equal(opened.effects.length, 0);
  assert.equal(initial.recents[0].name, 'B.montacut');

  const same = reduceRecoveryUi(opened.state, {
    type: RECOVERY_EVENT_TYPES.RECORD_OPEN,
    project: recent('/Users/me/A.montacut', '2026-12-19T11:00:00.000Z'),
  });
  assert.equal(same.state, opened.state);

  const replaced = reduceRecoveryUi(initial, {
    type: RECOVERY_EVENT_TYPES.SET_RECENTS,
    entries: [
      recent('/Users/me/C.montacut', '2026-12-19T12:00:00.000Z', { exists: false }),
    ],
  });
  assert.deepEqual(replaced.state.recents.map((item) => item.name), ['C.montacut']);
  assert.equal(replaced.state.recents[0].missing, true);
});

test('상태: reset은 플랫폼을 유지하며 새 초기 상태를 만든다', () => {
  const state = stateWithBanner();
  const reset = reduceRecoveryUi(state, {
    type: RECOVERY_EVENT_TYPES.RESET,
    recents: [recent('/Users/me/N.montacut', '2026-12-19T10:00:00.000Z')],
  });
  assert.equal(reset.state.platform, 'darwin');
  assert.equal(reset.state.recovery.present, false);
  assert.equal(reset.state.recovery.status, RECOVERY_STATUSES.NONE);
  assert.equal(reset.state.recents.length, 1);
  assert.deepEqual(reset.effects, []);
});

// --- 뷰 모델 (아이콘 중심 심플 UI) ---

test('뷰: 최근 목록과 배너는 아이콘·짧은 라벨·선택지 3개로 구성된다', () => {
  const state = createRecoveryUiState({
    timeZone: TZ,
    recents: [
      recent('/Users/me/Movies/Gone.montacut', '2026-12-19T12:00:00.000Z', { exists: false }),
      recent('/Users/me/Movies/Good.montacut', '2026-12-19T11:00:00.000Z'),
    ],
    recovery: recoveryPoint('/Users/me/Movies/Project A.montacut', '2026-12-19T09:00:00.000Z'),
    original: originalFile(
      '/Users/me/Movies/Project A.montacut',
      '2026-12-19T08:00:00.000Z',
    ),
  });
  const view = buildRecoveryUiViewModel(state, { timeZone: TZ });

  assert.equal(view.recents.visible, true);
  assert.equal(view.recents.icon, RECENT_ICONS.RECENT);
  assert.equal(view.recents.openShortcut, '⌘O');
  const [gone, good] = view.recents.items;
  assert.equal(gone.missing, true);
  assert.equal(gone.icon, RECENT_ICONS.MISSING);
  assert.equal(gone.badgeIcon, RECOVERY_ICONS.WARNING);
  assert.equal(gone.missingLabel, '파일 없음');
  assert.equal(gone.actions[0].enabled, false);
  assert.equal(gone.actions[1].id, 'reveal-recent');
  assert.equal(gone.actions[1].enabled, true);
  assert.equal(gone.actions[1].icon, RECENT_ICONS.REVEAL);
  assert.equal(good.missing, false);
  assert.equal(good.icon, RECENT_ICONS.PROJECT);
  assert.equal(good.badgeIcon, null);
  assert.equal(good.actions[0].enabled, true);
  assert.equal(good.actions[1].enabled, false);

  assert.equal(view.banner.visible, true);
  assert.equal(view.banner.icon, RECOVERY_ICONS.BANNER);
  assert.equal(view.banner.title, RECOVERY_UI_COPY.bannerTitle);
  assert.equal(view.banner.recoverySavedAtDisplay, '2026-12-19 18:00');
  assert.equal(view.banner.originalUpdatedAtDisplay, '2026-12-19 17:00');
  assert.equal(view.banner.isNewerThanOriginal, true);
  assert.deepEqual(
    view.banner.choices.map((choice) => [choice.id, choice.icon, choice.enabled, choice.primary]),
    [
      ['recover', RECOVERY_ICONS.RECOVER, true, true],
      ['open-original', RECOVERY_ICONS.OPEN_ORIGINAL, true, false],
      ['discard', RECOVERY_ICONS.DISCARD, true, false],
    ],
  );
  assert.equal(view.banner.dismiss.icon, RECOVERY_ICONS.DISMISS);
  assert.equal(view.banner.dismiss.visible, true);
  assert.ok(view.banner.title.length <= 12);
  assert.ok(view.banner.detail.length <= 48);
});

test('뷰: 배너를 닫으면 선택지·닫기 버튼이 숨고 원본 없는 복구는 별도 문구를 쓴다', () => {
  const state = stateWithBanner();
  const dismissed = reduceRecoveryUi(state, { type: RECOVERY_EVENT_TYPES.DISMISS_BANNER }).state;
  const view = buildRecoveryUiViewModel(dismissed, { timeZone: TZ });
  assert.equal(view.banner.visible, false);
  assert.deepEqual(view.banner.choices, []);
  assert.equal(view.banner.dismiss.visible, false);
  assert.equal(view.banner.icon, null);

  const missingOriginal = createRecoveryUiState({
    timeZone: TZ,
    recovery: recoveryPoint('/Users/me/Movies/Project.montacut', '2026-12-19T09:00:00.000Z'),
    original: { path: '/Users/me/Movies/Project.montacut', exists: false },
  });
  const missingView = buildRecoveryUiViewModel(missingOriginal, { timeZone: TZ });
  assert.equal(missingView.banner.visible, true);
  assert.equal(missingView.banner.title, RECOVERY_UI_COPY.bannerTitleOriginalMissing);
  assert.equal(missingView.banner.originalMissing, true);
  assert.equal(missingView.banner.detail, '복구 지점 2026-12-19 18:00');
});

// --- 직렬화 ---

test('직렬화: 상태 JSON 왕복과 손상된 값 거부', () => {
  const state = reduceRecoveryUi(stateWithBanner(), {
    type: RECOVERY_EVENT_TYPES.DISMISS_BANNER,
  }).state;
  const json = serializeRecoveryUiState(state);
  const restored = deserializeRecoveryUiState(json);
  assert.deepEqual(restored, state);
  assert.equal(isRecoveryBannerVisible(restored), false);

  assert.throws(() => deserializeRecoveryUiState('{'), errCode('INVALID_SERIALIZATION'));
  assert.throws(() => deserializeRecoveryUiState(123), errCode('INVALID_SERIALIZATION'));
  assert.throws(
    () => deserializeRecoveryUiState(JSON.stringify({ ...state, version: 99 })),
    errCode('INVALID_SERIALIZATION'),
  );
  assert.throws(
    () =>
      deserializeRecoveryUiState(
        JSON.stringify({ ...state, dismissedRecoveryKeys: ['dup', 'dup'] }),
      ),
    errCode('INVALID_SERIALIZATION'),
  );
  assert.throws(() => validateRecoveryUiState(null), errCode('INVALID_INPUT'));
});

// --- AI가 API·레시피로 같은 판정 호출 ---

test('AI 레시피: evaluate-recovery는 직접 함수와 같은 판정을 돌려준다', () => {
  const input = {
    recovery: recoveryPoint('/Users/me/Movies/Project.montacut', '2026-12-19T09:00:00.000Z'),
    original: originalFile('/Users/me/Movies/Project.montacut', '2026-12-19T08:00:00.000Z'),
    dismissedRecoveryKeys: [],
    platform: 'darwin',
    timeZone: TZ,
  };
  const direct = evaluateRecoveryDecision(input);
  const viaRecipe = runRecoveryRecipe('evaluate-recovery', input);
  assert.deepEqual(viaRecipe, direct);
  assert.equal(direct.bannerVisible, true);
  assert.equal(direct.recommendedChoice, 'recover');
  assert.deepEqual(
    direct.choices.map((choice) => [choice.id, choice.enabled, choice.primary]),
    [
      ['recover', true, true],
      ['open-original', true, false],
      ['discard', true, false],
    ],
  );

  const dismissed = evaluateRecoveryDecision({
    ...input,
    dismissedRecoveryKeys: [direct.candidate.key],
  });
  assert.equal(dismissed.dismissed, true);
  assert.equal(dismissed.bannerVisible, false);
  assert.equal(dismissed.recommendedChoice, 'recover');

  const stale = evaluateRecoveryDecision({
    recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-19T07:00:00.000Z'),
    original: originalFile('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'),
    timeZone: TZ,
  });
  assert.equal(stale.bannerVisible, false);
  assert.equal(stale.recommendedChoice, 'open-original');
  assert.equal(stale.choices.find((choice) => choice.id === 'recover').enabled, false);

  const none = evaluateRecoveryDecision({ recovery: null });
  assert.equal(none.bannerVisible, false);
  assert.equal(none.recommendedChoice, null);
  assert.deepEqual(none.choices, []);
});

test('AI 레시피: list-recents·apply-event·simulate-flow·build-view가 같은 결과를 낸다', () => {
  const entries = [
    recent('/Users/me/B.montacut', '2026-12-19T10:00:00.000Z'),
    recent('/users/me/b.montacut', '2026-12-19T09:00:00.000Z'),
    recent('/Users/me/A.montacut', '2026-12-19T11:00:00.000Z', { exists: false }),
  ];
  assert.deepEqual(
    runRecoveryRecipe('list-recents', { entries, platform: 'darwin' }),
    buildRecentProjectList(entries, { platform: 'darwin' }),
  );

  const initial = createRecoveryUiState({ timeZone: TZ });
  const event = {
    type: RECOVERY_EVENT_TYPES.SET_RECOVERY,
    recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'),
    original: originalFile('/Users/me/P.montacut', '2026-12-19T08:00:00.000Z'),
  };
  assert.deepEqual(
    runRecoveryRecipe('apply-event', { state: initial, event, timeZone: TZ }),
    reduceRecoveryUi(initial, event, { timeZone: TZ }),
  );

  const simulated = runRecoveryRecipe('simulate-flow', {
    timeZone: TZ,
    recents: entries,
    recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'),
    original: originalFile('/Users/me/P.montacut', '2026-12-19T08:00:00.000Z'),
    events: [
      { type: RECOVERY_EVENT_TYPES.DISMISS_BANNER },
      { type: RECOVERY_EVENT_TYPES.SET_RECOVERY, recovery: recoveryPoint('/Users/me/P.montacut', '2026-12-19T09:00:00.000Z'), original: originalFile('/Users/me/P.montacut', '2026-12-19T08:00:00.000Z') },
    ],
  });
  assert.equal(simulated.state.recents.length, 2);
  assert.equal(simulated.state.recents[0].name, 'A.montacut');
  assert.equal(simulated.state.recents[0].missing, true);
  assert.equal(simulated.effects.length, 1);
  assert.equal(simulated.effects[0].type, 'dismiss-recovery-banner');
  assert.equal(simulated.view.banner.visible, false);

  assert.deepEqual(
    runRecoveryRecipe('build-view', { state: simulated.state, timeZone: TZ }),
    buildRecoveryUiViewModel(simulated.state, { timeZone: TZ }),
  );

  assert.deepEqual([...RECOVERY_RECIPE_IDS], RECOVERY_RECIPES.map((recipe) => recipe.id));
  for (const recipe of RECOVERY_RECIPES) {
    assert.ok(recipe.id && recipe.purpose && Array.isArray(recipe.input));
    assert.equal(typeof recipe.run, 'function');
  }
  assert.throws(() => runRecoveryRecipe('nope', {}), errCode('INVALID_RECIPE'));
  assert.throws(() => runRecoveryRecipe('', {}), errCode('INVALID_INPUT'));
});

test('AI API 메타데이터: 이벤트·선택지·레시피·공개 함수가 배럴과 일치한다', () => {
  assert.deepEqual(
    [...RECOVERY_API.events],
    [
      'set-recents',
      'record-open',
      'set-recovery',
      'dismiss-banner',
      'choose-recovery',
      'reset',
    ],
  );
  assert.deepEqual([...RECOVERY_API.choices], [...RECOVERY_CHOICE_VALUES]);
  assert.deepEqual([...RECOVERY_API.recipes], [...RECOVERY_RECIPE_IDS]);
  for (const name of RECOVERY_API.functions) {
    assert.equal(typeof ui[name], 'function', `${name} should be exported as a function`);
  }
  assert.deepEqual(
    Object.keys(RECOVERY_CHOICE_RULES).sort(),
    [...RECOVERY_CHOICE_VALUES].sort(),
  );
  for (const choice of RECOVERY_CHOICE_VALUES) {
    const rule = RECOVERY_CHOICE_RULES[choice];
    assert.equal(typeof rule.effectType, 'string');
    assert.equal(rule.clearsRecovery, true);
    assert.ok(RECOVERY_ICONS[choice === 'recover' ? 'RECOVER' : choice === 'open-original' ? 'OPEN_ORIGINAL' : 'DISCARD']);
  }
});

// --- export 이름 충돌 ---

test('export 이름 충돌 없음: 모듈 공개 이름이 중복되지 않고 배럴에 모두 노출된다', () => {
  const files = readdirSync(MODULE_DIR)
    .filter((name) => name.endsWith('.mjs') && name !== 'index.mjs')
    .sort();
  assert.ok(files.length >= 5);

  const exportNames = [];
  for (const fileName of files) {
    const source = readFileSync(join(MODULE_DIR, fileName), 'utf8');
    const names = [
      ...source.matchAll(/^export\s+(?:const|let|var|function|class)\s+([A-Za-z0-9_$]+)/gm),
    ].map((match) => match[1]);
    assert.ok(names.length > 0, `${fileName} should export something`);
    exportNames.push(...names);
  }
  const duplicates = exportNames.filter((name, index) => exportNames.indexOf(name) !== index);
  assert.deepEqual(duplicates, [], `duplicate export names: ${duplicates.join(', ')}`);

  const barrelSource = readFileSync(join(MODULE_DIR, 'index.mjs'), 'utf8');
  const barrelNames = [];
  for (const block of barrelSource.matchAll(/export\s*\{([^}]+)\}\s*from/g)) {
    for (const raw of block[1].split(',')) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+as\s+/);
      barrelNames.push((parts[1] ?? parts[0]).trim());
    }
  }
  assert.deepEqual([...barrelNames].sort(), [...exportNames].sort());
  assert.deepEqual(Object.keys(ui).sort(), [...exportNames].sort());
});

// --- 일요일 저녁 체크 실사용 흐름 ---

test('실사용 흐름: 최근 목록 확인 → 자동복구 배너 → 닫기(재표시 금지) → 복구 실행', () => {
  const projectPath = '/Users/me/Movies/일요일 체크.montacut';
  let state = createRecoveryUiState({
    timeZone: TZ,
    recents: [
      recent(projectPath, '2026-12-19T12:00:00.000Z', { exists: false }),
      recent('/Users/me/Movies/지난주.montacut', '2026-12-12T12:00:00.000Z'),
    ],
    recovery: recoveryPoint(projectPath, '2026-12-19T12:05:00.000Z', { snapshotId: 'auto-1' }),
    original: { path: projectPath, exists: false },
  });

  let view = buildRecoveryUiViewModel(state, { timeZone: TZ });
  assert.equal(view.recents.items[0].missing, true);
  assert.equal(view.banner.visible, true);
  assert.equal(view.banner.originalMissing, true);

  state = reduceRecoveryUi(state, { type: RECOVERY_EVENT_TYPES.DISMISS_BANNER }).state;
  state = reduceRecoveryUi(state, {
    type: RECOVERY_EVENT_TYPES.SET_RECOVERY,
    recovery: recoveryPoint(projectPath, '2026-12-19T12:05:00.000Z', { snapshotId: 'auto-1' }),
    original: { path: projectPath, exists: false },
  }).state;
  view = buildRecoveryUiViewModel(state, { timeZone: TZ });
  assert.equal(view.banner.visible, false);

  const chosen = reduceRecoveryUi(state, {
    type: RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY,
    choice: RECOVERY_CHOICES.RECOVER,
  });
  assert.equal(chosen.effects[0].type, 'open-recovered-project');
  assert.equal(chosen.effects[0].projectPath, projectPath);
  assert.equal(chosen.state.lastResolution.opened, 'recovered');
  assert.equal(isRecoveryBannerVisible(chosen.state), false);

  const reopened = reduceRecoveryUi(chosen.state, {
    type: RECOVERY_EVENT_TYPES.RECORD_OPEN,
    project: recent(projectPath, '2026-12-19T12:10:00.000Z'),
  });
  assert.equal(reopened.state.recents[0].name, '일요일 체크.montacut');
  assert.equal(reopened.state.recents[0].missing, false);
});
