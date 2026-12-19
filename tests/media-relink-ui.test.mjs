import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ITEM_STATUS,
  REASONS,
  WARNINGS,
  SCORE,
  DISPLAY_STATUS,
  createOfflineItem,
  normalizeHash,
  normalizePath,
  dirnameOf,
  basenameOf,
  scoreCandidate,
  rankCandidates,
  matchItem,
  batchRelink,
  relinkFolder,
  buildRelinkView,
  createUndoSnapshot,
  undoRelink,
  getBlockedReason,
  runRelinkRecipe,
} from '../src/modules/media-relink-ui.mjs';

const item = (overrides = {}) =>
  createOfflineItem({
    id: 'i1',
    originalPath: '/project/media/clip.mp4',
    sizeBytes: 1000,
    hash: 'sha256:ABCD',
    durationMs: 5000,
    ...overrides,
  });

const cand = (overrides = {}) => ({
  id: 'c1',
  path: '/backup/clip.mp4',
  sizeBytes: 1000,
  hash: 'abcd',
  durationMs: 5000,
  ...overrides,
});

test('createOfflineItem: 기본값과 파생 필드', () => {
  const created = createOfflineItem({
    id: 'a',
    originalPath: 'C:\\media\\shot_01.mp4',
    sizeBytes: 12,
  });
  assert.equal(created.filename, 'shot_01.mp4');
  assert.equal(created.status, ITEM_STATUS.OFFLINE);
  assert.equal(created.hash, null);
  assert.equal(created.durationMs, null);
  assert.equal(created.connectedPath, null);
  assert.deepEqual(created.warnings, []);
});

test('createOfflineItem: 필수값/타입 검증', () => {
  assert.throws(() => createOfflineItem({ originalPath: '/a.mp4' }), /item\.id/);
  assert.throws(() => createOfflineItem({ id: 'a' }), /originalPath/);
  assert.throws(
    () => createOfflineItem({ id: 'a', originalPath: '/a.mp4', status: 'weird' }),
    /invalid item\.status/,
  );
  assert.throws(
    () => createOfflineItem({ id: 'a', originalPath: '/a.mp4', sizeBytes: -1 }),
    /sizeBytes/,
  );
});

test('경로 유틸: 윈도우/유닉스 구분자 정규화', () => {
  assert.equal(normalizePath('C:\\media\\sub\\clip.mp4'), 'C:/media/sub/clip.mp4');
  assert.equal(dirnameOf('C:\\media\\sub\\clip.mp4'), 'C:/media/sub');
  assert.equal(basenameOf('C:\\media\\sub\\clip.mp4'), 'clip.mp4');
  assert.equal(dirnameOf('/clip.mp4'), '/');
  assert.equal(dirnameOf('clip.mp4'), '');
});

test('normalizeHash: 대소문자/접두사 정규화', () => {
  assert.equal(normalizeHash('  SHA256:ABCDEF  '), 'abcdef');
  assert.equal(normalizeHash('md5:0011'), '0011');
  assert.equal(normalizeHash(''), null);
  assert.equal(normalizeHash(undefined), null);
});

test('점수: 해시 일치가 가장 강한 신호', () => {
  const result = scoreCandidate(item(), cand({ filename: 'other-name.mp4', sizeBytes: 999 }));
  assert.equal(result.hashMatch, true);
  assert.equal(
    result.score,
    SCORE.HASH_MATCH + SCORE.SIZE_MISMATCH + SCORE.DURATION_MATCH,
  );
  assert.equal(result.passesThreshold, true);
  assert.equal(result.requiresForce, true); // 길이 불일치
  assert.ok(result.warnings.includes(WARNINGS.SIZE_MISMATCH));
});

test('점수: 파일명 exact + 길이 일치 + 길이(duration) 일치', () => {
  const result = scoreCandidate(item({ hash: null }), cand({ hash: null }));
  assert.equal(result.filenameMatch, 'exact');
  assert.equal(result.sizeMatch, true);
  assert.equal(result.durationMatch, true);
  assert.equal(
    result.score,
    SCORE.FILENAME_EXACT + SCORE.SIZE_MATCH + SCORE.DURATION_MATCH,
  );
  assert.equal(result.requiresForce, false);
  assert.equal(result.eligible, true);
  assert.equal(result.connectable, true);
  assert.deepEqual(result.warnings, []);
});

test('점수: 파일명 대소문자/확장자 정규화 등급', () => {
  const ci = scoreCandidate(
    item({ hash: null, sizeBytes: null, durationMs: null }),
    cand({ hash: null, sizeBytes: null, durationMs: null, path: '/b/CLIP.mp4' }),
  );
  assert.equal(ci.filenameMatch, 'case_insensitive');
  assert.equal(ci.score, SCORE.FILENAME_CASE_INSENSITIVE);

  const norm = scoreCandidate(
    item({ hash: null, sizeBytes: null, durationMs: null, filename: 'clip_final.mp4' }),
    cand({ hash: null, sizeBytes: null, durationMs: null, path: '/b/clip final.mov' }),
  );
  assert.equal(norm.filenameMatch, 'normalized');
  assert.equal(norm.score, SCORE.FILENAME_NORMALIZED);
});

test('점수: 부분 유사 파일명은 유사도 점수를 받는다', () => {
  const result = scoreCandidate(
    item({ hash: null, sizeBytes: null, filename: 'interview_scene_01.mp4' }),
    cand({ hash: null, sizeBytes: null, path: '/b/interview_scene_02.mp4' }),
  );
  assert.equal(result.filenameMatch, 'similar');
  assert.ok(result.score > 0 && result.score < SCORE.FILENAME_NORMALIZED);
});

test('임계값: 기준 미만 후보는 제외되고 옵션으로 조정 가능', () => {
  const it = item({ hash: null, sizeBytes: null, durationMs: null });
  const c = cand({ hash: null, sizeBytes: null, durationMs: null });
  const strict = matchItem(it, [c], { threshold: 45 });
  assert.equal(strict.outcome, 'below_threshold');
  assert.equal(strict.reason, REASONS.BELOW_THRESHOLD);
  assert.equal(strict.ranking.ranked[0].score, 40);
  assert.equal(strict.ranking.excluded.length, 1);

  const relaxed = matchItem(it, [c], { threshold: 35 });
  assert.equal(relaxed.outcome, 'matched');
});

test('임계값: 옵션으로 조정 가능하고 미만 후보는 eligible에서 빠진다', () => {
  const it = item({ hash: null, sizeBytes: null, durationMs: null });
  const ranking = rankCandidates(
    it,
    [
      cand({ id: 'weak', path: '/b/zzz.mp4', hash: null, sizeBytes: null, durationMs: null }),
      cand({ id: 'strong', path: '/b/clip.mp4', hash: null, sizeBytes: null, durationMs: null }),
    ],
    { threshold: 35 },
  );
  assert.equal(ranking.eligible.length, 1);
  assert.equal(ranking.eligible[0].candidateId, 'strong');
  assert.equal(ranking.excluded.length, 1);
});

test('길이 불일치: 경고 + 강제 연결 필요, force 없으면 connectable=false', () => {
  const it = item({ hash: null, sizeBytes: 1000, durationMs: null });
  const c = cand({ hash: null, sizeBytes: 2000, durationMs: null });
  const noForce = scoreCandidate(it, c);
  assert.equal(noForce.score, SCORE.FILENAME_EXACT + SCORE.SIZE_MISMATCH);
  assert.equal(noForce.requiresForce, true);
  assert.equal(noForce.forceAllowed, true);
  assert.equal(noForce.connectable, false);

  const forced = scoreCandidate(it, c, { force: true });
  assert.equal(forced.connectable, true);

  const match = matchItem(it, [c]);
  assert.equal(match.outcome, 'requires_force');
  assert.equal(match.reason, REASONS.SIZE_MISMATCH_REQUIRES_FORCE);
  assert.ok(match.warnings.includes(WARNINGS.SIZE_MISMATCH));
});

test('강제 연결 불가: 파일명 유사도도 해시 일치도 없으면 FORCE_NOT_ALLOWED', () => {
  const it = item({ hash: null, sizeBytes: 1000, filename: 'alpha.mp4', durationMs: null });
  const c = cand({ hash: null, sizeBytes: 2000, path: '/b/omega.xyz', durationMs: null });
  const match = matchItem(it, [c], { threshold: -20 });
  assert.equal(match.outcome, 'force_not_allowed');
  assert.equal(match.reason, REASONS.FORCE_NOT_ALLOWED);
  assert.equal(match.ranking.ranked[0].forceAllowed, false);
  const forced = matchItem(it, [c], { threshold: -20, force: true });
  assert.equal(forced.outcome, 'force_not_allowed');
});

test('해시 불일치: 경고 + 강제 연결 필요', () => {
  const it = item({ hash: 'aaaa', sizeBytes: 1000, durationMs: null });
  const c = cand({ hash: 'bbbb', sizeBytes: 1000, durationMs: null });
  const match = matchItem(it, [c]);
  assert.equal(match.outcome, 'requires_force');
  assert.equal(match.reason, REASONS.HASH_MISMATCH_REQUIRES_FORCE);
  assert.ok(match.warnings.includes(WARNINGS.HASH_MISMATCH));
});

test('재생 길이 불일치: 경고만 남고 강제 연결 사유는 아니다', () => {
  const it = item({ hash: null, sizeBytes: 1000, durationMs: 5000 });
  const c = cand({ hash: null, sizeBytes: 1000, durationMs: 6000 });
  const result = scoreCandidate(it, c);
  assert.equal(result.requiresForce, false);
  assert.ok(result.warnings.includes(WARNINGS.DURATION_MISMATCH));
  assert.equal(matchItem(it, [c]).outcome, 'matched');
});

test('정렬: 동일 점수에서 결정적 순서 (입력 순서 무관)', () => {
  const it = item({ hash: null, sizeBytes: 1000, durationMs: null });
  const a = cand({ id: 'b', path: '/b/clip.mp4', hash: null, durationMs: null });
  const b = cand({ id: 'a', path: '/a/clip.mp4', hash: null, durationMs: null });
  const forward = rankCandidates(it, [a, b]);
  const reverse = rankCandidates(it, [b, a]);
  assert.equal(forward.ranked[0].path, '/a/clip.mp4');
  assert.equal(reverse.ranked[0].path, '/a/clip.mp4');
  assert.deepEqual(
    forward.ranked.map((r) => r.candidateId),
    reverse.ranked.map((r) => r.candidateId),
  );
});

test('정렬: 점수가 다르면 점수 내림차순', () => {
  const it = item({ hash: null, sizeBytes: 1000, durationMs: null });
  const low = cand({ id: 'low', path: '/b/clip.mp4', hash: null, sizeBytes: 2000, durationMs: null });
  const high = cand({ id: 'high', path: '/b/clip.mp4', hash: null, sizeBytes: 1000, durationMs: null });
  const ranking = rankCandidates(it, [low, high]);
  assert.equal(ranking.ranked[0].candidateId, 'high');
});

test('중복 후보: 같은 경로는 하나로 합치고 카운트/경고를 남긴다', () => {
  const it = item({ hash: null });
  const c = cand({ hash: null });
  const ranking = rankCandidates(it, [c, { ...c, id: 'c2' }, { ...c, id: 'c3' }]);
  assert.equal(ranking.ranked.length, 1);
  assert.equal(ranking.ranked[0].duplicateCount, 3);
  assert.ok(ranking.ranked[0].warnings.includes(WARNINGS.DUPLICATE_CANDIDATE));
  assert.equal(ranking.duplicatePaths.length, 1);
});

test('중복 후보: 다른 경로의 동일 해시는 플래그되고 최상위 동점은 AMBIGUOUS_TOP', () => {
  const it = item({ sizeBytes: 1000, durationMs: null });
  const c1 = cand({ id: 'c1', path: '/b/one.mp4', sizeBytes: 1000, durationMs: null });
  const c2 = cand({ id: 'c2', path: '/a/two.mp4', sizeBytes: 1000, durationMs: null });
  const ranking = rankCandidates(it, [c1, c2]);
  assert.equal(ranking.ranked.length, 2);
  assert.ok(ranking.ranked.every((r) => r.duplicateHash));
  assert.equal(ranking.duplicateHashes.length, 2);

  const match = matchItem(it, [c1, c2]);
  assert.equal(match.outcome, 'matched');
  assert.equal(match.path, '/a/two.mp4'); // 경로 사전순 결정적 선택
  assert.ok(match.warnings.includes(WARNINGS.AMBIGUOUS_TOP));
  assert.ok(match.warnings.includes(WARNINGS.DUPLICATE_CANDIDATE));
});

test('경계: 후보 없음', () => {
  const match = matchItem(item(), []);
  assert.equal(match.outcome, 'no_candidate');
  assert.equal(match.reason, REASONS.NO_CANDIDATE);
  assert.equal(match.candidate, null);
});

test('경계: 이미 연결됨/건너뜀 상태는 매칭 대상에서 제외', () => {
  const connected = matchItem(
    item({ status: ITEM_STATUS.CONNECTED, connectedPath: '/old/clip.mp4', connectedCandidateId: 'c9' }),
    [cand()],
  );
  assert.equal(connected.outcome, 'already_connected');
  assert.equal(connected.reason, REASONS.ALREADY_CONNECTED);

  const skipped = matchItem(item({ status: ITEM_STATUS.SKIPPED }), [cand()]);
  assert.equal(skipped.outcome, 'skipped');
  assert.equal(skipped.reason, REASONS.SKIPPED);
});

test('배치: 폴더 매핑으로 같은 폴더 나머지 항목 자동 매칭', () => {
  const items = [
    item({ id: 'i1', originalPath: '/old/a.mp4', hash: null }),
    item({ id: 'i2', originalPath: '/old/b.mp4', hash: null }),
    item({ id: 'i3', originalPath: '/old/c.mp4', hash: null }),
  ];
  const candidates = [
    cand({ id: 'ca', path: '/new/a.mp4', hash: null }),
    cand({ id: 'cb', path: '/new/b.mp4', hash: null }),
    // c.mp4에 해당하는 후보 없음 (다른 후보들은 임계값 미만)
  ];
  const result = batchRelink({
    items,
    folderMappings: [{ sourceDir: '/old', targetDir: '/new', candidates }],
  });

  assert.equal(result.summary.total, 3);
  assert.equal(result.summary.success, 2);
  assert.equal(result.summary.failed, 1);
  assert.equal(result.summary.blockedReason, null);

  const byId = Object.fromEntries(result.results.map((r) => [r.itemId, r]));
  assert.equal(byId.i1.outcome, 'success');
  assert.equal(byId.i1.connectedPath, '/new/a.mp4');
  assert.equal(byId.i2.outcome, 'success');
  assert.equal(byId.i2.connectedPath, '/new/b.mp4');
  assert.equal(byId.i3.outcome, 'failed');
  assert.equal(byId.i3.reason, REASONS.BELOW_THRESHOLD);

  const updated = Object.fromEntries(result.items.map((i) => [i.id, i]));
  assert.equal(updated.i1.status, ITEM_STATUS.CONNECTED);
  assert.equal(updated.i1.connectedPath, '/new/a.mp4');
  assert.equal(updated.i3.status, ITEM_STATUS.OFFLINE);
});

test('배치: folderMapping에 candidates 생략 시 전역 후보를 targetDir로 필터', () => {
  const items = [item({ id: 'i1', originalPath: '/old/a.mp4', hash: null })];
  const result = batchRelink({
    items,
    folderMappings: [{ sourceDir: '/old', targetDir: '/new' }],
    candidates: [
      cand({ id: 'right', path: '/new/a.mp4', hash: null }),
      cand({ id: 'wrong', path: '/elsewhere/a.mp4', hash: null }),
    ],
  });
  assert.equal(result.results[0].outcome, 'success');
  assert.equal(result.results[0].candidateId, 'right');
});

test('배치: 부분 성공 시 실패 사유별 결과 반환', () => {
  const items = [
    item({ id: 'ok', originalPath: '/old/ok.mp4', hash: null }),
    item({ id: 'force', originalPath: '/old/force.mp4', hash: 'forcehash', sizeBytes: 1000 }),
    item({ id: 'none', originalPath: '/old/none.mp4', hash: null }),
    item({ id: 'nomap', originalPath: '/other/x.mp4', hash: null }),
    item({ id: 'skip', originalPath: '/old/skip.mp4', status: ITEM_STATUS.SKIPPED }),
  ];
  const result = batchRelink({
    items,
    folderMappings: [
      {
        sourceDir: '/old',
        targetDir: '/new',
        candidates: [
          cand({ id: 'c-ok', path: '/new/ok.mp4', hash: null }),
          cand({ id: 'c-force', path: '/new/force.mp4', hash: 'forcehash', sizeBytes: 9999 }),
        ],
      },
    ],
  });
  const byId = Object.fromEntries(result.results.map((r) => [r.itemId, r]));
  assert.equal(byId.ok.outcome, 'success');
  assert.equal(byId.force.outcome, 'failed');
  assert.equal(byId.force.reason, REASONS.SIZE_MISMATCH_REQUIRES_FORCE);
  assert.equal(byId.force.candidateId, 'c-force');
  assert.equal(byId.none.outcome, 'failed');
  assert.equal(byId.none.reason, REASONS.BELOW_THRESHOLD);
  assert.equal(byId.nomap.outcome, 'failed');
  assert.equal(byId.nomap.reason, REASONS.NO_FOLDER_MAPPING);
  assert.equal(byId.skip.outcome, 'skipped');

  // force 옵션을 켜면 불일치 항목도 성공
  const forced = batchRelink({
    items,
    folderMappings: [
      {
        sourceDir: '/old',
        targetDir: '/new',
        candidates: [
          cand({ id: 'c-ok', path: '/new/ok.mp4', hash: null }),
          cand({ id: 'c-force', path: '/new/force.mp4', hash: 'forcehash', sizeBytes: 9999 }),
        ],
      },
    ],
    options: { force: true },
  });
  const forcedById = Object.fromEntries(forced.results.map((r) => [r.itemId, r]));
  assert.equal(forcedById.force.outcome, 'success');
  assert.ok(forcedById.force.warnings.includes(WARNINGS.SIZE_MISMATCH));
});

test('배치: 잠긴 프로젝트가 읽기 전용보다 우선 차단', () => {
  const items = [item({ id: 'i1', originalPath: '/old/a.mp4', hash: null })];
  const mapping = [{ sourceDir: '/old', targetDir: '/new', candidates: [cand({ path: '/new/a.mp4', hash: null })] }];

  const locked = batchRelink({
    items,
    folderMappings: mapping,
    project: { locked: true, readOnly: true },
  });
  assert.equal(locked.blockedReason, REASONS.LOCKED_PROJECT);
  assert.equal(locked.results[0].outcome, 'failed');
  assert.equal(locked.results[0].reason, REASONS.LOCKED_PROJECT);
  assert.equal(locked.items[0].status, ITEM_STATUS.OFFLINE);

  const readOnly = batchRelink({ items, folderMappings: mapping, project: { readOnly: true } });
  assert.equal(readOnly.blockedReason, REASONS.READ_ONLY);
  assert.equal(readOnly.results[0].reason, REASONS.READ_ONLY);

  assert.equal(getBlockedReason({ locked: true }), REASONS.LOCKED_PROJECT);
  assert.equal(getBlockedReason({ readOnly: true }), REASONS.READ_ONLY);
  assert.equal(getBlockedReason({}), null);
});

test('배치: relinkFolder 래퍼와 윈도우 경로 매핑', () => {
  const result = relinkFolder({
    items: [item({ id: 'i1', originalPath: 'C:\\old\\a.mp4', hash: null })],
    sourceDir: 'C:\\old',
    targetDir: 'D:\\new',
    candidates: [cand({ id: 'c1', path: 'D:\\new\\a.mp4', hash: null })],
  });
  assert.equal(result.results[0].outcome, 'success');
  assert.equal(result.results[0].connectedPath, 'D:\\new\\a.mp4');
});

test('배치: 입력 불변성 보장', () => {
  const items = [item({ id: 'i1', originalPath: '/old/a.mp4', hash: null })];
  const candidates = [cand({ id: 'c1', path: '/new/a.mp4', hash: null })];
  const beforeItems = JSON.stringify(items);
  const beforeCandidates = JSON.stringify(candidates);
  const result = batchRelink({
    items,
    folderMappings: [{ sourceDir: '/old', targetDir: '/new', candidates }],
  });
  assert.equal(JSON.stringify(items), beforeItems);
  assert.equal(JSON.stringify(candidates), beforeCandidates);
  assert.notEqual(result.items[0], items[0]);
});

test('스냅샷/되돌리기: 이전 연결 상태 복원', () => {
  const before = [
    item({
      id: 'i1',
      originalPath: '/old/a.mp4',
      hash: null,
      status: ITEM_STATUS.CONNECTED,
      connectedPath: '/prev/a.mp4',
      connectedCandidateId: 'prev',
    }),
    item({ id: 'i2', originalPath: '/old/b.mp4', hash: null }),
  ];
  const snapshot = createUndoSnapshot(before);
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.entries.length, 2);
  assert.equal(snapshot.entries[0].connectedPath, '/prev/a.mp4');

  // i1을 다시 매칭하고 i2를 연결한 뒤 되돌린다
  const relinked = [
    { ...before[0], status: ITEM_STATUS.CONNECTED, connectedPath: '/new/a.mp4', connectedCandidateId: 'c1' },
    { ...before[1], status: ITEM_STATUS.CONNECTED, connectedPath: '/new/b.mp4', connectedCandidateId: 'c2' },
  ];
  const restored = undoRelink(relinked, snapshot);
  assert.equal(restored[0].connectedPath, '/prev/a.mp4');
  assert.equal(restored[0].connectedCandidateId, 'prev');
  assert.equal(restored[1].status, ITEM_STATUS.OFFLINE);
  assert.equal(restored[1].connectedPath, null);
  assert.equal(restored[1].reason, null);
  assert.throws(() => undoRelink(restored, null), /snapshot/);
});

test('배치 스냅샷으로 성공/실패 혼재 후 전체 되돌리기', () => {
  const items = [
    item({ id: 'i1', originalPath: '/old/a.mp4', hash: null }),
    item({ id: 'i2', originalPath: '/old/b.mp4', hash: null }),
  ];
  const result = batchRelink({
    items,
    folderMappings: [
      {
        sourceDir: '/old',
        targetDir: '/new',
        candidates: [cand({ id: 'c1', path: '/new/a.mp4', hash: null })],
      },
    ],
  });
  assert.equal(result.summary.success, 1);
  const restored = undoRelink(result.items, result.snapshot);
  assert.ok(restored.every((i) => i.status === ITEM_STATUS.OFFLINE));
  assert.ok(restored.every((i) => i.connectedPath === null));
});

test('화면 상태: 항목별 표시 상태와 액션 가능 여부', () => {
  const items = [
    item({ id: 'ready', originalPath: '/old/ready.mp4', hash: null }),
    item({ id: 'force', originalPath: '/old/force.mp4' }),
    item({ id: 'none', originalPath: '/old/none.mp4', hash: null }),
    item({ id: 'searching', originalPath: '/old/searching.mp4', status: ITEM_STATUS.SEARCHING }),
    item({
      id: 'connected',
      originalPath: '/old/connected.mp4',
      status: ITEM_STATUS.CONNECTED,
      connectedPath: '/new/connected.mp4',
    }),
    item({ id: 'skipped', originalPath: '/old/skipped.mp4', status: ITEM_STATUS.SKIPPED }),
  ];
  const candidatesByItemId = {
    ready: [cand({ id: 'c-ready', path: '/new/ready.mp4', hash: null })],
    force: [cand({ id: 'c-force', path: '/new/force.mp4', sizeBytes: 5 })],
    none: [],
  };
  const view = buildRelinkView({ items, candidatesByItemId });
  const byId = Object.fromEntries(view.items.map((i) => [i.id, i]));

  assert.equal(byId.ready.displayStatus, DISPLAY_STATUS.OFFLINE_READY);
  assert.equal(byId.ready.displayLabel, '오프라인 (연결 가능)');
  assert.deepEqual(byId.ready.actions, {
    search: true,
    connect: true,
    forceConnect: false,
    skip: true,
    undo: false,
  });
  assert.equal(byId.ready.topCandidate.candidateId, 'c-ready');

  assert.equal(byId.force.displayStatus, DISPLAY_STATUS.OFFLINE_REQUIRES_FORCE);
  assert.equal(byId.force.offlineReason, REASONS.SIZE_MISMATCH_REQUIRES_FORCE);
  assert.ok(byId.force.warnings.includes(WARNINGS.SIZE_MISMATCH));
  assert.equal(byId.force.actions.connect, false);
  assert.equal(byId.force.actions.forceConnect, true);
  assert.equal(byId.force.actions.skip, true);

  assert.equal(byId.none.displayStatus, DISPLAY_STATUS.OFFLINE_NO_CANDIDATE);
  assert.equal(byId.none.offlineReason, REASONS.NO_CANDIDATE);
  assert.equal(byId.none.actions.connect, false);
  assert.equal(byId.none.actions.search, true);

  assert.equal(byId.searching.displayStatus, DISPLAY_STATUS.SEARCHING);
  assert.equal(byId.searching.displayLabel, '후보검색중');
  assert.equal(byId.searching.actions.search, true);
  assert.equal(byId.searching.actions.skip, true);

  assert.equal(byId.connected.displayStatus, DISPLAY_STATUS.CONNECTED);
  assert.equal(byId.connected.actions.undo, true);
  assert.equal(byId.connected.actions.connect, false);

  assert.equal(byId.skipped.displayStatus, DISPLAY_STATUS.SKIPPED);
  assert.equal(byId.skipped.actions.undo, true);
});

test('화면 상태: 잠김/읽기 전용이면 모든 액션 비활성 + 차단 사유', () => {
  const items = [
    item({ id: 'off', originalPath: '/old/a.mp4', hash: null }),
    item({ id: 'conn', originalPath: '/old/b.mp4', status: ITEM_STATUS.CONNECTED, connectedPath: '/new/b.mp4' }),
  ];
  const view = buildRelinkView({
    items,
    candidatesByItemId: { off: [cand({ path: '/new/a.mp4', hash: null })] },
    project: { readOnly: true },
  });
  assert.equal(view.blockedReason, REASONS.READ_ONLY);
  assert.equal(view.items[0].displayStatus, DISPLAY_STATUS.OFFLINE_BLOCKED);
  assert.equal(view.items[0].offlineReason, REASONS.READ_ONLY);
  assert.ok(Object.values(view.items[0].actions).every((value) => value === false));
  assert.equal(view.items[1].actions.undo, false);

  const locked = buildRelinkView({ items, project: { locked: true, readOnly: true } });
  assert.equal(locked.blockedReason, REASONS.LOCKED_PROJECT);
});

test('화면 상태: 진행률 계산과 빈 목록 경계', () => {
  const items = [
    item({ id: '1', originalPath: '/a/1.mp4', status: ITEM_STATUS.CONNECTED, connectedPath: '/b/1.mp4' }),
    item({ id: '2', originalPath: '/a/2.mp4', status: ITEM_STATUS.CONNECTED, connectedPath: '/b/2.mp4' }),
    item({ id: '3', originalPath: '/a/3.mp4', status: ITEM_STATUS.SKIPPED }),
    item({ id: '4', originalPath: '/a/4.mp4' }),
    item({ id: '5', originalPath: '/a/5.mp4', status: ITEM_STATUS.SEARCHING }),
  ];
  const view = buildRelinkView({ items });
  assert.deepEqual(view.progress, {
    total: 5,
    connected: 2,
    skipped: 1,
    searching: 1,
    offline: 1,
    processed: 3,
    pending: 2,
    ratio: 0.6,
    connectedRatio: 0.4,
  });
  assert.equal(view.snapshot.entries.length, 5);

  const empty = buildRelinkView({ items: [] });
  assert.equal(empty.progress.total, 0);
  assert.equal(empty.progress.ratio, 0);
  assert.equal(empty.progress.connectedRatio, 0);
});

test('화면 상태: candidatesByItemId가 {candidates} 형태도 허용', () => {
  const view = buildRelinkView({
    items: [item({ id: 'i1', originalPath: '/old/a.mp4', hash: null })],
    candidatesByItemId: {
      i1: { candidates: [cand({ id: 'c1', path: '/new/a.mp4', hash: null })] },
    },
  });
  assert.equal(view.items[0].displayStatus, DISPLAY_STATUS.OFFLINE_READY);
  assert.equal(view.items[0].candidateCount, 1);
});

test('레시피: rank/match/folder/view/undo 액션 디스패치', () => {
  const ranked = runRelinkRecipe({
    action: 'rank',
    item: item({ hash: null }),
    candidates: [cand({ hash: null })],
  });
  assert.equal(ranked.eligible.length, 1);

  const matched = runRelinkRecipe({
    action: 'match',
    item: item({ hash: null }),
    candidates: [cand({ hash: null })],
  });
  assert.equal(matched.outcome, 'matched');

  const folder = runRelinkRecipe({
    action: 'folder',
    items: [item({ id: 'i1', originalPath: '/old/a.mp4', hash: null })],
    sourceDir: '/old',
    targetDir: '/new',
    candidates: [cand({ id: 'c1', path: '/new/a.mp4', hash: null })],
  });
  assert.equal(folder.summary.success, 1);

  const view = runRelinkRecipe({
    action: 'view',
    items: [item({ id: 'i1', originalPath: '/old/a.mp4', hash: null })],
    candidatesByItemId: { i1: [cand({ id: 'c1', path: '/new/a.mp4', hash: null })] },
  });
  assert.equal(view.items[0].displayStatus, DISPLAY_STATUS.OFFLINE_READY);

  const undone = runRelinkRecipe({
    action: 'undo',
    items: folder.items,
    snapshot: folder.snapshot,
  });
  assert.equal(undone.items[0].status, ITEM_STATUS.OFFLINE);

  const batch = runRelinkRecipe({
    action: 'batch',
    items: [item({ id: 'i1', originalPath: '/old/a.mp4', hash: null })],
    folderMappings: [{ sourceDir: '/old', targetDir: '/new' }],
    candidates: [cand({ id: 'c1', path: '/new/a.mp4', hash: null })],
  });
  assert.equal(batch.summary.success, 1);

  assert.throws(() => runRelinkRecipe({ action: 'nope' }), /unknown recipe action/);
  assert.throws(() => runRelinkRecipe(null), /recipe/);
});

test('순수성: 동일 입력 반복 호출 시 결과 동일', () => {
  const it = item({ hash: null });
  const candidates = [
    cand({ id: 'c2', path: '/b/clip.mp4', hash: null }),
    cand({ id: 'c1', path: '/a/clip.mp4', hash: null }),
  ];
  const first = rankCandidates(it, candidates);
  const second = rankCandidates(it, candidates);
  assert.deepEqual(first, second);
  assert.deepEqual(first.ranked.map((r) => r.candidateId), ['c1', 'c2']);
});
