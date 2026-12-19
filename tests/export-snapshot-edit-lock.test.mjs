import test from 'node:test';
import assert from 'node:assert/strict';
import * as moduleExports from '../src/modules/export-snapshot-edit-lock/index.mjs';
import {
  EXPORT_SNAPSHOT_BASELINE_TITLE,
  EXPORT_SNAPSHOT_DIFF_CATEGORIES,
  EXPORT_SNAPSHOT_ENCODER_PROFILES,
  EXPORT_SNAPSHOT_ERROR_CODES,
  EXPORT_SNAPSHOT_FORMATS,
  EXPORT_SNAPSHOT_MAC_ONLY,
  EXPORT_SNAPSHOT_MODULE_ID,
  EXPORT_SNAPSHOT_NOTICE_CODES,
  EXPORT_SNAPSHOT_OPERATIONS,
  EXPORT_SNAPSHOT_PATH_STYLES,
  EXPORT_SNAPSHOT_PLATFORM,
  EXPORT_SNAPSHOT_SHORTCUT_PROFILES,
  EXPORT_SNAPSHOT_STATE_VERSION,
  EXPORT_SNAPSHOT_STATUS,
  EXPORT_SNAPSHOT_STATUSES,
  EXPORT_SNAPSHOT_TEXT,
  EXPORT_SNAPSHOT_VERSION,
  EXPORT_SNAPSHOT_VOLATILE_KEYS,
  ExportSnapshotError,
  applyExportSnapshotCommand,
  applyExportSnapshotRecipe,
  assertExportSnapshot,
  assertExportSnapshotProject,
  assertExportSnapshotState,
  cancelExportSnapshot,
  captureExportSnapshot,
  cloneExportSnapshotProject,
  compareExportSnapshotStateWithProject,
  completeExportSnapshot,
  computeExportSnapshotProjectStats,
  createExportSnapshotEncoderAdapter,
  createExportSnapshotPathAdapter,
  createExportSnapshotShortcutAdapter,
  createExportSnapshotState,
  describeExportSnapshotOperations,
  deserializeExportSnapshotState,
  dismissExportSnapshot,
  failExportSnapshot,
  fingerprintExportSnapshotProject,
  getExportSnapshotPlatformInfo,
  getExportSnapshotUi,
  isExportSnapshotError,
  normalizeExportSnapshotPath,
  noteExportSnapshotEdit,
  queryExportSnapshotState,
  resolveExportSnapshotTime,
  runExportSnapshotRecipe,
  serializeExportSnapshotState,
  stableStringifyExportSnapshot,
  startExportSnapshot,
  stripExportSnapshotVolatileKeys,
  summarizeExportSnapshotDiff,
} from '../src/modules/export-snapshot-edit-lock/index.mjs';

/* ------------------------------------------------------------------ */
/* 픽스처 (개인 경로는 일반 경로 /Users/tester 사용)                    */
/* ------------------------------------------------------------------ */

const T0 = Date.UTC(2026, 11, 20, 10, 0, 0); // 2026-12-20T10:00:00.000Z
const ISO0 = new Date(T0).toISOString();
const T1 = T0 + 5_000;
const ISO1 = new Date(T1).toISOString();
const T2 = T0 + 60_000;
const ISO2 = new Date(T2).toISOString();

const clone = (value) => JSON.parse(JSON.stringify(value));

const makeProject = () => ({
  schema_version: '1.0',
  project_id: 'proj-sunday',
  current_rev: 12,
  audit_seq: 3,
  name: '일요일 저녁 체크',
  assets: [
    { asset_id: 'a1', path: '/Users/tester/Movies/monta-demo/clip-a.mp4', duration_ms: 5000 },
    { asset_id: 'a2', path: '/Users/tester/Movies/monta-demo/clip-b.mp4', duration_ms: 9000 },
  ],
  timeline: {
    sequence: {
      sequence_id: 'seq-1',
      name: 'main',
      kind: 'mv',
      width: 1920,
      height: 1080,
      fps: { num: 30, den: 1 },
      audio_sample_rate: 48000,
      color_space: 'bt709',
    },
    tracks: [
      { track_id: 'v1', kind: 'video', order: 0, magnetic_mode: true, muted: false, export_enabled: true },
      { track_id: 'a1', kind: 'audio', order: 1, magnetic_mode: false, muted: false, export_enabled: true },
    ],
    clips: [
      {
        clip_id: 'c1',
        track_id: 'v1',
        asset_id: 'a1',
        tl_range: { start: { num: 0 }, end: { num: 90 } },
        src_range: { start: { num: 0 }, end: { num: 90 } },
        audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false },
      },
      {
        clip_id: 'c2',
        track_id: 'v1',
        asset_id: 'a2',
        tl_range: { start: { num: 90 }, end: { num: 180 } },
        src_range: { start: { num: 0 }, end: { num: 90 } },
        audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false },
      },
    ],
    subtitles: [{ subtitle_id: 's1', track_id: 'sub1', tl_range: { start: { num: 0 }, end: { num: 30 } }, text: '안녕하세요' }],
    markers: {
      beat_grid_status: 'ready',
      beats: [{ beat_id: 'b1', time: { num: 30 } }],
      song_sections: [],
      vocal_sync_anchors: [],
    },
  },
  lock_table: [{ lock_id: 'lk1', strength: 'HARD_LOCK', frame: 30 }],
});

const startedRendering = (project = makeProject(), extra = {}) =>
  startExportSnapshot(createExportSnapshotState(), {
    project,
    exportId: 'exp-1',
    now: T0,
    outputPath: '/Users/tester/Movies/monta-demo/renders/sunday.mp4',
    ...extra,
  });

/* ------------------------------------------------------------------ */
/* 플랫폼 경계 (macOS 기준, 교체 가능한 어댑터)                          */
/* ------------------------------------------------------------------ */

test('플랫폼: 기본은 darwin/posix이고 맥 전용 목록이 표시된다', () => {
  assert.equal(EXPORT_SNAPSHOT_PLATFORM.target, 'darwin');
  assert.equal(EXPORT_SNAPSHOT_PLATFORM.pathStyle, 'posix');
  assert.equal(EXPORT_SNAPSHOT_PLATFORM.pathSeparator, '/');
  assert.deepEqual([...EXPORT_SNAPSHOT_PLATFORM.buildTargets], ['darwin']);
  assert.equal(EXPORT_SNAPSHOT_PLATFORM.windowsLinuxBuildTest, false);
  assert.ok(EXPORT_SNAPSHOT_MAC_ONLY.length >= 3);
  assert.ok(EXPORT_SNAPSHOT_MAC_ONLY.some((line) => line.includes('VideoToolbox')));
  assert.ok(EXPORT_SNAPSHOT_MAC_ONLY.some((line) => line.includes('⌘')));
  assert.equal(EXPORT_SNAPSHOT_PATH_STYLES.POSIX, 'posix');
  assert.equal(EXPORT_SNAPSHOT_PATH_STYLES.WIN32, 'win32');
});

test('플랫폼: 경로 정규화는 posix 기본, win32는 교체 어댑터 뒤에만 존재', () => {
  assert.equal(
    normalizeExportSnapshotPath('/Users/tester/Movies//monta-demo/./renders/'),
    '/Users/tester/Movies/monta-demo/renders',
  );
  assert.equal(normalizeExportSnapshotPath('renders\\sub\\out.mp4'), 'renders/sub/out.mp4');
  assert.equal(normalizeExportSnapshotPath('/a/../b'), '/b');
  assert.equal(normalizeExportSnapshotPath('C:\\Movies\\proj\\renders\\out.mp4', { pathStyle: 'win32' }), 'C:/Movies/proj/renders/out.mp4');
  assert.equal(normalizeExportSnapshotPath('c:\\movies\\..\\out.mp4', { pathStyle: 'win32' }), 'C:/out.mp4');
  assert.equal(normalizeExportSnapshotPath('\\\\server\\share\\out.mp4', { pathStyle: 'win32' }), '//server/share/out.mp4');
  assert.equal(normalizeExportSnapshotPath('/'), '/');

  const posix = createExportSnapshotPathAdapter();
  assert.equal(posix.style, 'posix');
  assert.equal(posix.separator, '/');
  assert.equal(posix.normalize('/Users/tester//renders/'), '/Users/tester/renders');
  const win32 = createExportSnapshotPathAdapter('win32');
  assert.equal(win32.style, 'win32');
  assert.equal(win32.separator, '\\');
  assert.equal(win32.normalize('C:\\Movies\\renders\\out.mp4'), 'C:/Movies/renders/out.mp4');

  assert.throws(() => normalizeExportSnapshotPath(''), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_OUTPUT_PATH);
  assert.throws(() => normalizeExportSnapshotPath('a\0b'), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_OUTPUT_PATH);
  assert.throws(() => createExportSnapshotPathAdapter('beos'), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.UNSUPPORTED_PATH_STYLE);
  assert.throws(() => normalizeExportSnapshotPath('a', { pathStyle: 'beos' }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.UNSUPPORTED_PATH_STYLE);
});

test('플랫폼: 인코더·단축키 어댑터는 교체 가능하고 기본은 맥 프로필이다', () => {
  const macEncoder = createExportSnapshotEncoderAdapter();
  assert.equal(macEncoder.profile, 'macos');
  assert.equal(macEncoder.codec, 'h264_videotoolbox');
  assert.equal(macEncoder.hardwareAccelerated, true);
  assert.equal(macEncoder.macOnly, true);
  assert.equal(macEncoder.forFormat('mp4').format, 'mp4');
  const neutralEncoder = createExportSnapshotEncoderAdapter('neutral');
  assert.equal(neutralEncoder.codec, 'libx264');
  assert.equal(neutralEncoder.hardwareAccelerated, false);
  assert.equal(EXPORT_SNAPSHOT_ENCODER_PROFILES.neutral.macOnly, false);
  assert.throws(() => createExportSnapshotEncoderAdapter('nope'), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.UNSUPPORTED_ENCODER_PROFILE);

  const macShortcut = createExportSnapshotShortcutAdapter();
  assert.equal(macShortcut.profile, 'macos');
  assert.equal(macShortcut.modifier, 'Cmd');
  assert.equal(macShortcut.keys.startExport, 'Cmd+E');
  assert.equal(macShortcut.labels.showDiff, '⇧⌘D');
  const neutralShortcut = createExportSnapshotShortcutAdapter('neutral');
  assert.equal(neutralShortcut.modifier, 'Ctrl');
  assert.equal(neutralShortcut.keys.startExport, 'Ctrl+E');
  assert.equal(EXPORT_SNAPSHOT_SHORTCUT_PROFILES.neutral.macOnly, false);
  assert.throws(() => createExportSnapshotShortcutAdapter('nope'), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.UNSUPPORTED_SHORTCUT_PROFILE);

  const info = getExportSnapshotPlatformInfo();
  assert.equal(info.platform.target, 'darwin');
  info.macOnly.push('mutated');
  info.platform.buildTargets.push('linux');
  const again = getExportSnapshotPlatformInfo();
  assert.equal(again.macOnly.includes('mutated'), false);
  assert.deepEqual(again.platform.buildTargets, ['darwin']);
});

/* ------------------------------------------------------------------ */
/* 스냅샷 캡처: 버전·시작 시각·딥클론·지문·통계                          */
/* ------------------------------------------------------------------ */

test('스냅샷: 버전·시작 시각·exportId·프로젝트 메타·통계를 기록한다', () => {
  const project = makeProject();
  const snap = captureExportSnapshot({ project, exportId: 'exp-1', now: T0 });
  assert.equal(snap.snapshotVersion, EXPORT_SNAPSHOT_VERSION);
  assert.equal(snap.snapshotVersion, 1);
  assert.equal(snap.snapshotId, 'snap-exp-1');
  assert.equal(snap.exportId, 'exp-1');
  assert.equal(snap.startedAt, ISO0);
  assert.equal(snap.startedAtMs, T0);
  assert.equal(snap.projectId, 'proj-sunday');
  assert.equal(snap.projectRevision, 12);
  assert.match(snap.fingerprint, /^fnv1a64:[0-9a-f]{16}$/);
  assert.deepEqual(snap.stats, {
    clips: 2,
    tracks: 2,
    subtitles: 1,
    assets: 2,
    locks: 1,
    markers: 1,
    markerGroups: 3,
    durationFrames: 180,
    revision: 12,
  });
  assert.deepEqual(snap.project, project);
  assert.equal(assertExportSnapshot(snap).snapshotVersion, 1);
});

test('스냅샷: now는 Date/ISO/ms 모두 같은 시각으로 정규화되고 기본 exportId가 결정적이다', () => {
  const fromMs = resolveExportSnapshotTime(T0);
  const fromDate = resolveExportSnapshotTime(new Date(T0));
  const fromIso = resolveExportSnapshotTime(ISO0);
  assert.deepEqual(fromMs, { atMs: T0, iso: ISO0 });
  assert.deepEqual(fromDate, fromMs);
  assert.deepEqual(fromIso, fromMs);

  const snap = captureExportSnapshot({ project: makeProject(), now: ISO0 });
  assert.equal(snap.exportId, `export-proj-sunday-${T0}`);
  assert.equal(snap.snapshotId, `snap-export-proj-sunday-${T0}`);

  const noIdProject = { clips: [], timeline: { clips: [] } };
  const snap2 = captureExportSnapshot({ project: noIdProject, now: T0 });
  assert.equal(snap2.exportId, `export-project-${T0}`);
  assert.equal(snap2.projectId, null);
  assert.equal(snap2.projectRevision, null);
});

test('스냅샷: 입력 프로젝트를 딥클론해 이후 편집이 스냅샷에 섞이지 않는다', () => {
  const project = makeProject();
  const snap = captureExportSnapshot({ project, exportId: 'exp-1', now: T0 });
  project.timeline.clips[0].tl_range.end.num = 999;
  project.name = '바뀐 이름';
  assert.equal(snap.project.timeline.clips[0].tl_range.end.num, 90);
  assert.equal(snap.project.name, '일요일 저녁 체크');
  assert.notEqual(snap.project, project);
  assert.notEqual(snap.project.timeline, project.timeline);

  const cloned = cloneExportSnapshotProject(project);
  assert.deepEqual(cloned, project);
  assert.notEqual(cloned, project);
});

test('스냅샷: 지문은 키 순서에 안정적이고 휘발성 키(개정/저장시각)를 무시한다', () => {
  const a = makeProject();
  const b = makeProject();
  const reordered = {};
  for (const key of Object.keys(b).reverse()) reordered[key] = b[key];
  assert.equal(fingerprintExportSnapshotProject(a), fingerprintExportSnapshotProject(reordered));

  const revOnly = makeProject();
  revOnly.current_rev = 99;
  revOnly.audit_seq = 42;
  revOnly.saved_at = '2026-12-20T10:05:00.000Z';
  assert.equal(fingerprintExportSnapshotProject(a), fingerprintExportSnapshotProject(revOnly));

  const moved = makeProject();
  moved.timeline.clips[0].tl_range.start.num = 15;
  assert.notEqual(fingerprintExportSnapshotProject(a), fingerprintExportSnapshotProject(moved));

  assert.equal(
    stableStringifyExportSnapshot({ b: 1, a: { d: 2, c: 3 } }),
    stableStringifyExportSnapshot({ a: { c: 3, d: 2 }, b: 1 }),
  );
  const stripped = stripExportSnapshotVolatileKeys({ ...a, current_rev: 1 });
  assert.equal('current_rev' in stripped, false);
  assert.equal('current_rev' in a, true);
  assert.ok(EXPORT_SNAPSHOT_VOLATILE_KEYS.includes('current_rev'));
  assert.ok(EXPORT_SNAPSHOT_VOLATILE_KEYS.includes('audit_seq'));
});

test('스냅샷: 잘못된 프로젝트/시각/exportId/버전은 오류 코드로 거부된다', () => {
  assert.throws(() => captureExportSnapshot({ project: null, now: T0 }), (err) => err instanceof ExportSnapshotError && err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_PROJECT);
  assert.throws(() => captureExportSnapshot({ project: [], now: T0 }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_PROJECT);
  assert.throws(() => captureExportSnapshot({ project: { fn: () => 1 }, now: T0 }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_PROJECT);
  const cyclic = { a: 1 };
  cyclic.self = cyclic;
  assert.throws(() => captureExportSnapshot({ project: cyclic, now: T0 }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_PROJECT);

  assert.throws(() => captureExportSnapshot({ project: makeProject(), now: -1 }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TIME);
  assert.throws(() => captureExportSnapshot({ project: makeProject(), now: 'not-a-date' }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TIME);
  assert.throws(() => captureExportSnapshot({ project: makeProject(), now: NaN }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TIME);
  assert.throws(() => captureExportSnapshot({ project: makeProject(), exportId: '  ', now: T0 }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_EXPORT_ID);

  const snap = captureExportSnapshot({ project: makeProject(), now: T0 });
  assert.throws(() => assertExportSnapshot({ ...snap, snapshotVersion: 2 }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_VERSION);
  assert.throws(() => assertExportSnapshot({ ...snap, startedAt: 'bad' }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT);
  assert.throws(() => assertExportSnapshot({ ...snap, stats: null }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT);
  assert.equal(isExportSnapshotError(new ExportSnapshotError('X', 'x')), true);
  assert.equal(isExportSnapshotError(new Error('x')), false);
  assert.throws(() => failExportSnapshot('INVALID_STATE', 'boom'), (err) => err.code === 'INVALID_STATE');
  assert.deepEqual(computeExportSnapshotProjectStats(makeProject()).clips, 2);
  assert.deepEqual(assertExportSnapshotProject({ a: 1 }), { a: 1 });
});

/* ------------------------------------------------------------------ */
/* 시작: 스냅샷 고정 상태 전이                                          */
/* ------------------------------------------------------------------ */

test('상태: 초기 상태는 idle이고 스냅샷이 없다', () => {
  const state = createExportSnapshotState();
  assert.equal(state.stateVersion, EXPORT_SNAPSHOT_STATE_VERSION);
  assert.equal(state.status, EXPORT_SNAPSHOT_STATUS.IDLE);
  assert.equal(state.snapshot, null);
  assert.equal(state.snapshotDiscarded, false);
  assert.deepEqual(state.editDuringRender, {
    occurred: false,
    detected: false,
    count: 0,
    lastEditedAt: null,
    lastEditedAtMs: null,
    lastDescription: null,
    lastDiff: null,
  });
  assert.deepEqual(assertExportSnapshotState(state), state);
});

test('시작: idle → rendering, 스냅샷·시작 시각·출력 옵션을 고정한다', () => {
  const project = makeProject();
  const state = startedRendering(project);
  assert.equal(state.status, EXPORT_SNAPSHOT_STATUS.RENDERING);
  assert.equal(state.exportId, 'exp-1');
  assert.equal(state.startedAt, ISO0);
  assert.equal(state.startedAtMs, T0);
  assert.equal(state.snapshot.snapshotVersion, 1);
  assert.equal(state.snapshot.fingerprint, fingerprintExportSnapshotProject(project));
  assert.deepEqual(state.snapshot.project, project);
  assert.equal(state.exportOptions.format, 'mp4');
  assert.equal(state.exportOptions.outputPath, '/Users/tester/Movies/monta-demo/renders/sunday.mp4');
  assert.equal(state.exportOptions.encoder.profile, 'macos');
  assert.equal(state.exportOptions.encoder.codec, 'h264_videotoolbox');
  assert.equal(state.exportOptions.platform.pathStyle, 'posix');
  assert.equal(state.exportOptions.platform.encoderProfile, 'macos');
  assert.equal(state.exportOptions.platform.shortcutProfile, 'macos');
  assert.equal(state.result, null);
  assert.equal(state.diff, null);
  assert.equal(state.editDuringRender.occurred, false);
  assert.equal(state.snapshotDiscarded, false);
  assert.equal(assertExportSnapshotState(state).status, EXPORT_SNAPSHOT_STATUS.RENDERING);
});

test('시작: 출력 경로 정규화·포맷·어댑터 프로필을 교체할 수 있다', () => {
  const state = startExportSnapshot(createExportSnapshotState(), {
    project: makeProject(),
    exportId: 'exp-2',
    now: T0,
    format: 'mov',
    outputPath: '/Users/tester/Movies//monta-demo/renders/../out/final.mov',
    pathStyle: 'win32',
    encoderProfile: 'neutral',
    shortcutProfile: 'neutral',
    options: { preset: 'medium' },
  });
  assert.equal(state.exportOptions.format, 'mov');
  assert.equal(state.exportOptions.outputPath, '/Users/tester/Movies/monta-demo/out/final.mov');
  assert.equal(state.exportOptions.encoder.profile, 'neutral');
  assert.equal(state.exportOptions.encoder.codec, 'libx264');
  assert.equal(state.exportOptions.platform.pathStyle, 'win32');
  assert.equal(state.exportOptions.platform.shortcutProfile, 'neutral');
  assert.deepEqual(state.exportOptions.extra, { preset: 'medium' });

  const winOut = startExportSnapshot(createExportSnapshotState(), {
    project: makeProject(),
    exportId: 'exp-3',
    now: T0,
    outputPath: 'C:\\Movies\\monta-demo\\renders\\out.mp4',
    pathStyle: 'win32',
  });
  assert.equal(winOut.exportOptions.outputPath, 'C:/Movies/monta-demo/renders/out.mp4');

  assert.ok(EXPORT_SNAPSHOT_FORMATS.includes('gif'));
  assert.throws(
    () => startExportSnapshot(createExportSnapshotState(), { project: makeProject(), exportId: 'x', now: T0, format: 'avi' }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_FORMAT,
  );
  assert.throws(
    () => startExportSnapshot(createExportSnapshotState(), { project: makeProject(), exportId: 'x', now: T0, encoderProfile: 'bad' }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.UNSUPPORTED_ENCODER_PROFILE,
  );
});

test('시작: 렌더 중 중복 시작은 불가하고 완료/취소 후 재시작은 새 스냅샷으로 교체된다', () => {
  const rendering = startedRendering();
  assert.throws(
    () => startExportSnapshot(rendering, { project: makeProject(), exportId: 'exp-again', now: T1 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );

  const completed = completeExportSnapshot(rendering, { currentProject: makeProject(), now: T1 });
  const restarted = startExportSnapshot(completed, {
    project: makeProject(),
    exportId: 'exp-next',
    now: T2,
  });
  assert.equal(restarted.status, EXPORT_SNAPSHOT_STATUS.RENDERING);
  assert.equal(restarted.exportId, 'exp-next');
  assert.equal(restarted.startedAt, ISO2);
  assert.equal(restarted.snapshot.exportId, 'exp-next');
  assert.equal(restarted.result, null);
  assert.equal(restarted.editDuringRender.count, 0);

  const cancelled = cancelExportSnapshot(rendering, { now: T1, reason: '사용자 취소' });
  const restartedAfterCancel = startExportSnapshot(cancelled, {
    project: makeProject(),
    exportId: 'exp-after-cancel',
    now: T2,
  });
  assert.equal(restartedAfterCancel.status, EXPORT_SNAPSHOT_STATUS.RENDERING);
  assert.equal(restartedAfterCancel.snapshotDiscarded, false);
  assert.equal(restartedAfterCancel.snapshot.exportId, 'exp-after-cancel');
});

test('시작: 전이 함수는 입력 상태를 변경하지 않는다', () => {
  const idle = createExportSnapshotState();
  const before = clone(idle);
  const rendering = startExportSnapshot(idle, { project: makeProject(), exportId: 'exp-1', now: T0 });
  assert.deepEqual(idle, before);
  assert.notEqual(rendering, idle);

  const renderingBefore = clone(rendering);
  const edited = noteExportSnapshotEdit(rendering, {
    project: (() => {
      const p = makeProject();
      p.timeline.clips[0].tl_range.start.num = 10;
      return p;
    })(),
    now: T1,
    description: '클립 이동',
  });
  assert.deepEqual(rendering, renderingBefore);
  assert.notEqual(edited, rendering);
});

/* ------------------------------------------------------------------ */
/* 렌더 중 편집: 스냅샷 불변 + '출력은 시작 시점 기준' 안내               */
/* ------------------------------------------------------------------ */

const editedProject = () => {
  const p = makeProject();
  p.current_rev = 13;
  p.audit_seq = 4;
  p.timeline.clips[0].tl_range.start.num = 10;
  p.timeline.clips[0].tl_range.end.num = 100;
  p.timeline.clips[0].audio_link.gain_milli_db = 250;
  p.timeline.subtitles.push({
    subtitle_id: 's2',
    track_id: 'sub1',
    tl_range: { start: { num: 40 }, end: { num: 70 } },
    text: '렌더 중 추가한 자막',
  });
  return p;
};

test('렌더 중 편집: 편집 기록·차이 갱신, 스냅샷은 그대로 고정된다', () => {
  const rendering = startedRendering();
  const snapshotFingerprint = rendering.snapshot.fingerprint;
  const snapshotProjectBefore = clone(rendering.snapshot.project);
  const edited = noteExportSnapshotEdit(rendering, {
    project: editedProject(),
    now: T1,
    description: '클립 이동 + 자막 추가',
  });

  assert.equal(edited.status, EXPORT_SNAPSHOT_STATUS.RENDERING);
  assert.equal(edited.editDuringRender.occurred, true);
  assert.equal(edited.editDuringRender.detected, true);
  assert.equal(edited.editDuringRender.count, 1);
  assert.equal(edited.editDuringRender.lastEditedAt, ISO1);
  assert.equal(edited.editDuringRender.lastEditedAtMs, T1);
  assert.equal(edited.editDuringRender.lastDescription, '클립 이동 + 자막 추가');
  assert.equal(edited.editDuringRender.lastDiff.changed, true);
  assert.equal(edited.snapshot.fingerprint, snapshotFingerprint);
  assert.deepEqual(edited.snapshot.project, snapshotProjectBefore);
  assert.equal(edited.snapshot.project.timeline.clips[0].tl_range.start.num, 0);
  assert.equal(edited.diff.changed, true);
  assert.equal(edited.diff.counts.clips.changed, 1);
  assert.equal(edited.diff.counts.subtitles.added, 1);
  assert.ok(edited.diff.summaryText.includes('클립'));
  assert.ok(edited.diff.summaryText.includes('자막'));
});

test('렌더 중 편집: UI 안내가 "출력은 시작 시점 기준"으로 활성화되고 편집은 계속 허용된다', () => {
  const edited = noteExportSnapshotEdit(startedRendering(), {
    project: editedProject(),
    now: T1,
    description: '사운드 위치 정렬',
  });
  const ui = getExportSnapshotUi(edited, { now: T1 + 1000 });
  assert.equal(ui.isRendering, true);
  assert.equal(ui.snapshotLocked, true);
  assert.equal(ui.editAllowed, true);
  assert.equal(ui.timelineEditable, true);
  assert.equal(ui.hasSnapshot, true);
  assert.equal(ui.elapsedMs, 6000);
  assert.equal(ui.editDuringRender.occurred, true);
  assert.equal(ui.editDuringRender.detected, true);
  assert.equal(ui.editDuringRender.count, 1);
  assert.equal(ui.editDuringRender.lastDescription, '사운드 위치 정렬');
  assert.equal(ui.notice.active, true);
  assert.equal(ui.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.BASELINE);
  assert.equal(ui.notice.title, EXPORT_SNAPSHOT_BASELINE_TITLE);
  assert.equal(ui.notice.title, '출력은 시작 시점 기준');
  assert.equal(ui.notice.tone, 'warning');
  assert.ok(ui.notice.message.includes('이번 출력에 반영되지 않습니다'));
  assert.equal(ui.notice.detail, edited.diff.summaryText);
  assert.equal(ui.diff.changed, true);
  assert.equal(ui.diffSummary, edited.diff.summaryText);
});

test('렌더 중 편집: 편집 전에는 잠금 안내만 비활성 상태로 표시된다', () => {
  const ui = getExportSnapshotUi(startedRendering(), { now: T0 + 2500 });
  assert.equal(ui.notice.active, false);
  assert.equal(ui.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.LOCKED);
  assert.equal(ui.notice.title, EXPORT_SNAPSHOT_TEXT.lockedTitle);
  assert.ok(ui.notice.detail.includes('스냅샷 v1'));
  assert.equal(ui.notice.detail.includes(ISO0), true);
  assert.equal(ui.elapsedMs, 2500);
  assert.equal(ui.diff, null);
  assert.equal(ui.diffSummary, null);
  assert.equal(ui.editDuringRender.occurred, false);
});

test('렌더 중 편집: 여러 번 편집하면 횟수가 누적되고 마지막 편집 시각·설명이 갱신된다', () => {
  const first = noteExportSnapshotEdit(startedRendering(), {
    project: editedProject(),
    now: T1,
    description: '1차 편집',
  });
  const secondProject = editedProject();
  secondProject.timeline.clips[1].tl_range.end.num = 200;
  const second = noteExportSnapshotEdit(first, {
    project: secondProject,
    now: T2,
    description: '2차 편집',
  });
  assert.equal(second.editDuringRender.count, 2);
  assert.equal(second.editDuringRender.lastEditedAt, ISO2);
  assert.equal(second.editDuringRender.lastDescription, '2차 편집');
  assert.equal(second.diff.counts.clips.changed, 2);
  assert.equal(second.snapshot.project.timeline.clips[1].tl_range.end.num, 180);
});

test('렌더 중 편집: 스냅샷과 같은 내용이면 발생 이력은 유지되고 현재 차이는 해제된다', () => {
  const edited = noteExportSnapshotEdit(startedRendering(), {
    project: editedProject(),
    now: T1,
    description: '편집',
  });
  const sameAsSnapshot = noteExportSnapshotEdit(edited, {
    project: makeProject(),
    now: T2,
  });
  assert.equal(sameAsSnapshot.editDuringRender.occurred, true);
  assert.equal(sameAsSnapshot.editDuringRender.detected, false);
  assert.equal(sameAsSnapshot.editDuringRender.count, 1);
  assert.equal(sameAsSnapshot.editDuringRender.lastEditedAt, ISO1);
  assert.equal(sameAsSnapshot.editDuringRender.lastEditedAtMs, T1);
  assert.equal(sameAsSnapshot.diff.changed, false);
  assert.equal(sameAsSnapshot.diff.summaryText, '변경 없음');
  const ui = getExportSnapshotUi(sameAsSnapshot, { now: T2 });
  assert.equal(ui.notice.active, true);
  assert.equal(ui.notice.title, '출력은 시작 시점 기준');
  assert.equal(ui.notice.detail, '변경 없음');
});

test('렌더 중 편집: 개정 번호/감사 번호만 바뀐 커밋은 편집으로 세지 않는다', () => {
  const revOnly = makeProject();
  revOnly.current_rev = 99;
  revOnly.audit_seq = 100;
  const state = noteExportSnapshotEdit(startedRendering(), { project: revOnly, now: T1 });
  assert.equal(state.editDuringRender.occurred, false);
  assert.equal(state.editDuringRender.detected, false);
  assert.equal(state.editDuringRender.count, 0);
  assert.equal(state.diff.changed, false);
  assert.equal(state.diff.revision.delta, 87);
});

test('렌더 중 편집: 렌더 중이 아니거나 입력이 잘못되면 오류', () => {
  const idle = createExportSnapshotState();
  assert.throws(
    () => noteExportSnapshotEdit(idle, { project: editedProject(), now: T1 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
  const completed = completeExportSnapshot(startedRendering(), { currentProject: makeProject(), now: T1 });
  assert.throws(
    () => noteExportSnapshotEdit(completed, { project: editedProject(), now: T2 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
  assert.throws(
    () => noteExportSnapshotEdit(startedRendering(), { project: null, now: T1 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_PROJECT,
  );
  assert.throws(
    () => noteExportSnapshotEdit(startedRendering(), { project: editedProject(), now: T1, description: 123 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_DESCRIPTION,
  );
});

/* ------------------------------------------------------------------ */
/* 취소: 스냅샷 폐기                                                   */
/* ------------------------------------------------------------------ */

test('취소: 렌더 중 취소하면 스냅샷을 폐기하고 cancelled 상태가 된다', () => {
  const edited = noteExportSnapshotEdit(startedRendering(), {
    project: editedProject(),
    now: T1,
    description: '편집',
  });
  const cancelled = cancelExportSnapshot(edited, { now: T2, reason: '사용자가 취소' });
  assert.equal(cancelled.status, EXPORT_SNAPSHOT_STATUS.CANCELLED);
  assert.equal(cancelled.snapshot, null);
  assert.equal(cancelled.snapshotDiscarded, true);
  assert.equal(cancelled.cancelledAt, ISO2);
  assert.equal(cancelled.cancelledAtMs, T2);
  assert.equal(cancelled.cancelReason, '사용자가 취소');
  assert.equal(cancelled.diff, null);
  assert.equal(cancelled.result, null);
  assert.equal(cancelled.editDuringRender.lastDiff, null);
  assert.equal(cancelled.editDuringRender.occurred, true);
  assert.equal(cancelled.editDuringRender.count, 1);
  assert.equal(cancelled.exportId, 'exp-1');
  assert.equal(cancelled.startedAt, ISO0);
  assert.equal(assertExportSnapshotState(cancelled).snapshot, null);

  const ui = getExportSnapshotUi(cancelled, { now: T2 + 500 });
  assert.equal(ui.isCancelled, true);
  assert.equal(ui.hasSnapshot, false);
  assert.equal(ui.snapshot, null);
  assert.equal(ui.snapshotDiscarded, true);
  assert.equal(ui.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.CANCELLED);
  assert.equal(ui.notice.title, EXPORT_SNAPSHOT_TEXT.cancelledTitle);
  assert.ok(ui.notice.message.includes('폐기'));
  assert.equal(ui.notice.detail, '사용자가 취소');
  assert.equal(ui.diff, null);
  assert.equal(ui.result, null);
});

test('취소: 렌더 중이 아니면 취소 불가, 잘못된 사유는 거부된다', () => {
  const idle = createExportSnapshotState();
  assert.throws(
    () => cancelExportSnapshot(idle, { now: T1 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
  const completed = completeExportSnapshot(startedRendering(), { currentProject: makeProject(), now: T1 });
  assert.throws(
    () => cancelExportSnapshot(completed, { now: T2 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
  const cancelled = cancelExportSnapshot(startedRendering(), { now: T1 });
  assert.throws(
    () => cancelExportSnapshot(cancelled, { now: T2 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
  assert.throws(
    () => cancelExportSnapshot(startedRendering(), { now: T1, reason: 42 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_DESCRIPTION,
  );
  const noReason = cancelExportSnapshot(startedRendering(), { now: T1 });
  assert.equal(noReason.cancelReason, null);
  assert.equal(noReason.snapshot, null);
  assert.equal(noReason.snapshotDiscarded, true);
});

/* ------------------------------------------------------------------ */
/* 완료: 현재 프로젝트와 스냅샷 차이 요약                                */
/* ------------------------------------------------------------------ */

test('완료: 현재 프로젝트와 스냅샷의 차이 요약을 확정하고 스냅샷을 유지한다', () => {
  const rendering = startedRendering();
  const completed = completeExportSnapshot(rendering, {
    currentProject: editedProject(),
    now: T2,
    ok: true,
    outputPath: '/Users/tester/Movies/monta-demo/renders//final.mp4',
  });
  assert.equal(completed.status, EXPORT_SNAPSHOT_STATUS.COMPLETED);
  assert.equal(completed.completedAt, ISO2);
  assert.equal(completed.completedAtMs, T2);
  assert.equal(completed.snapshotDiscarded, false);
  assert.equal(completed.snapshot.snapshotVersion, 1);
  assert.equal(completed.result.ok, true);
  assert.equal(completed.result.outputPath, '/Users/tester/Movies/monta-demo/renders/final.mp4');
  assert.equal(completed.result.elapsedMs, 60_000);
  assert.equal(completed.result.snapshotVersion, 1);
  assert.equal(completed.result.snapshotId, 'snap-exp-1');
  assert.equal(completed.result.diff.changed, true);
  assert.equal(completed.result.diff.counts.clips.changed, 1);
  assert.equal(completed.result.diff.counts.subtitles.added, 1);
  assert.equal(completed.editDuringRender.occurred, true);
  assert.equal(completed.editDuringRender.detected, true);
  assert.equal(completed.editDuringRender.count, 1);
  assert.equal(completed.diff, completed.result.diff);
  assert.equal(completed.snapshot.project.timeline.clips[0].tl_range.start.num, 0);

  const ui = getExportSnapshotUi(completed);
  assert.equal(ui.isCompleted, true);
  assert.equal(ui.snapshotLocked, false);
  assert.equal(ui.editAllowed, true);
  assert.equal(ui.elapsedMs, 60_000);
  assert.equal(ui.notice.active, true);
  assert.equal(ui.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.DIFF_SUMMARY);
  assert.equal(ui.notice.title, EXPORT_SNAPSHOT_TEXT.diffTitle);
  assert.ok(ui.notice.message.includes(completed.result.diff.summaryText));
  assert.equal(ui.result.ok, true);
  assert.equal(ui.result.diff.changed, true);
  assert.equal(ui.diffSummary, completed.result.diff.summaryText);
});

test('완료: 변경이 없으면 완료 안내가 비활성이고 차이 요약은 "변경 없음"이다', () => {
  const completed = completeExportSnapshot(startedRendering(), { currentProject: makeProject(), now: T1 });
  assert.equal(completed.result.diff.changed, false);
  assert.equal(completed.result.diff.summaryText, '변경 없음');
  assert.equal(completed.result.elapsedMs, 5000);
  assert.equal(completed.result.outputPath, '/Users/tester/Movies/monta-demo/renders/sunday.mp4');
  const ui = getExportSnapshotUi(completed);
  assert.equal(ui.notice.active, false);
  assert.equal(ui.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.COMPLETED);
  assert.equal(ui.notice.title, EXPORT_SNAPSHOT_TEXT.completedTitle);
  assert.equal(ui.notice.detail, '변경 없음');
  assert.equal(ui.diffSummary, '변경 없음');
});

test('완료: currentProject를 생략하면 마지막 편집 diff 또는 빈 diff를 사용한다', () => {
  const edited = noteExportSnapshotEdit(startedRendering(), {
    project: editedProject(),
    now: T1,
    description: '편집',
  });
  const completedFromLast = completeExportSnapshot(edited, { now: T2 });
  assert.equal(completedFromLast.result.diff.changed, true);
  assert.equal(completedFromLast.result.diff.counts.clips.changed, 1);

  const completedFromEmpty = completeExportSnapshot(startedRendering(), { now: T2 });
  assert.equal(completedFromEmpty.result.diff.changed, false);
  assert.equal(completedFromEmpty.result.diff.summaryText, '변경 없음');
});

test('완료: 편집 기록 없이 완료 시점 프로젝트만 달라도 차이를 감지해 기록한다', () => {
  const completed = completeExportSnapshot(startedRendering(), {
    currentProject: editedProject(),
    now: T1,
  });
  assert.equal(completed.editDuringRender.occurred, true);
  assert.equal(completed.editDuringRender.detected, true);
  assert.equal(completed.editDuringRender.count, 1);
  assert.equal(completed.result.diff.changed, true);
});

test('완료: ok=false와 출력 경로 덮어쓰기를 기록하고, 완료 상태가 아니면 전이 오류', () => {
  const completed = completeExportSnapshot(startedRendering(), {
    currentProject: makeProject(),
    now: T1,
    ok: false,
    outputPath: '/Users/tester/Movies/out/failed.mp4',
  });
  assert.equal(completed.result.ok, false);
  assert.equal(completed.result.outputPath, '/Users/tester/Movies/out/failed.mp4');

  const idle = createExportSnapshotState();
  assert.throws(
    () => completeExportSnapshot(idle, { currentProject: makeProject(), now: T1 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
  const cancelled = cancelExportSnapshot(startedRendering(), { now: T1 });
  assert.throws(
    () => completeExportSnapshot(cancelled, { currentProject: makeProject(), now: T2 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
  assert.throws(
    () => completeExportSnapshot(completed, { currentProject: makeProject(), now: T2 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
});

test('완료 후 조회: currentProject를 넘기면 상태 변경 없이 실시간 차이를 다시 계산한다', () => {
  const completed = completeExportSnapshot(startedRendering(), { currentProject: makeProject(), now: T1 });
  assert.equal(completed.result.diff.changed, false);
  const later = editedProject();
  const ui = getExportSnapshotUi(completed, { currentProject: later, now: T2 });
  assert.equal(ui.diff.changed, true);
  assert.equal(ui.result.diff.changed, true);
  assert.equal(ui.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.DIFF_SUMMARY);
  assert.equal(completed.result.diff.changed, false);
  const compare = compareExportSnapshotStateWithProject(completed, later);
  assert.equal(compare.changed, true);
  assert.equal(compare.summaryText, ui.diff.summaryText);
});

test('완료/취소 후 dismiss하면 대기 상태로 돌아가고 스냅샷을 정리한다', () => {
  const completed = completeExportSnapshot(startedRendering(), { currentProject: editedProject(), now: T1 });
  const dismissedFromCompleted = dismissExportSnapshot(completed, { now: T2 });
  assert.deepEqual(dismissedFromCompleted, createExportSnapshotState());
  const cancelled = cancelExportSnapshot(startedRendering(), { now: T1 });
  const dismissedFromCancelled = dismissExportSnapshot(cancelled, { now: T2 });
  assert.deepEqual(dismissedFromCancelled, createExportSnapshotState());
  assert.deepEqual(dismissExportSnapshot(createExportSnapshotState(), { now: T2 }), createExportSnapshotState());
  assert.throws(
    () => dismissExportSnapshot(startedRendering(), { now: T1 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
  assert.throws(
    () => compareExportSnapshotStateWithProject(cancelled, makeProject()),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE,
  );
});

/* ------------------------------------------------------------------ */
/* 차이 요약 세부 분류                                                 */
/* ------------------------------------------------------------------ */

test('차이 요약: 동일 프로젝트는 변경 없음, 개정 번호 변화는 delta로만 기록', () => {
  const a = makeProject();
  const same = summarizeExportSnapshotDiff(a, makeProject());
  assert.equal(same.changed, false);
  assert.equal(same.totalChanges, 0);
  assert.equal(same.summaryText, '변경 없음');
  assert.deepEqual(same.summaryLines, []);
  assert.equal(same.revision.delta, 0);
  assert.equal(same.fingerprints.snapshot, same.fingerprints.current);

  const revOnly = makeProject();
  revOnly.current_rev = 20;
  revOnly.audit_seq = 9;
  const revDiff = summarizeExportSnapshotDiff(a, revOnly);
  assert.equal(revDiff.changed, false);
  assert.equal(revDiff.revision.snapshot, 12);
  assert.equal(revDiff.revision.current, 20);
  assert.equal(revDiff.revision.delta, 8);

  const noRevA = { clips: [] };
  const noRevB = { clips: [] };
  assert.equal(summarizeExportSnapshotDiff(noRevA, noRevB).revision.delta, null);
});

test('차이 요약: 클립 이동·트림은 tl_range 변경 필드로 요약된다', () => {
  const before = makeProject();
  const after = makeProject();
  after.current_rev = 13;
  after.timeline.clips[0].tl_range.start.num = 12;
  after.timeline.clips[0].tl_range.end.num = 102;
  const diff = summarizeExportSnapshotDiff(before, after);
  assert.equal(diff.changed, true);
  assert.deepEqual(diff.counts.clips, { added: 0, removed: 0, changed: 1, reordered: 0 });
  const entry = diff.changes.find((c) => c.category === 'clips' && c.kind === 'changed');
  assert.equal(entry.id, 'c1');
  assert.ok(entry.changedFields.includes('tl_range'));
  assert.ok(entry.changedPaths.some((p) => p.startsWith('tl_range.')));
  assert.equal(diff.summaryText, '클립: 변경 1');
  assert.equal(diff.revision.delta, 1);
});

test('차이 요약: 사운드 위치 정렬/게인 변경은 audio_link 하위 경로로 요약된다', () => {
  const before = makeProject();
  const after = makeProject();
  after.timeline.clips[0].audio_link.gain_milli_db = -320;
  after.timeline.clips[0].audio_link.muted = true;
  const diff = summarizeExportSnapshotDiff(before, after);
  const entry = diff.changes.find((c) => c.category === 'clips' && c.kind === 'changed');
  assert.ok(entry.changedFields.includes('audio_link'));
  assert.ok(entry.changedPaths.includes('audio_link.gain_milli_db'));
  assert.ok(entry.changedPaths.includes('audio_link.muted'));
});

test('차이 요약: 클립 추가·삭제·순서 변경을 구분한다', () => {
  const before = makeProject();
  const addedProject = makeProject();
  addedProject.timeline.clips.push({
    clip_id: 'c3',
    track_id: 'v1',
    asset_id: 'a1',
    tl_range: { start: { num: 180 }, end: { num: 240 } },
  });
  const addedDiff = summarizeExportSnapshotDiff(before, addedProject);
  assert.deepEqual(addedDiff.counts.clips, { added: 1, removed: 0, changed: 0, reordered: 0 });
  assert.equal(addedDiff.changes[0].kind, 'added');
  assert.equal(addedDiff.changes[0].id, 'c3');
  assert.ok(addedDiff.summaryText.includes('추가 1'));

  const removedProject = makeProject();
  removedProject.timeline.clips = removedProject.timeline.clips.filter((c) => c.clip_id !== 'c2');
  const removedDiff = summarizeExportSnapshotDiff(before, removedProject);
  assert.deepEqual(removedDiff.counts.clips, { added: 0, removed: 1, changed: 0, reordered: 0 });
  assert.equal(removedDiff.changes[0].kind, 'removed');
  assert.ok(removedDiff.summaryText.includes('삭제 1'));

  const reorderedProject = makeProject();
  reorderedProject.timeline.clips.reverse();
  const reorderedDiff = summarizeExportSnapshotDiff(before, reorderedProject);
  assert.deepEqual(reorderedDiff.counts.clips, { added: 0, removed: 0, changed: 0, reordered: 1 });
  const reorderedEntry = reorderedDiff.changes.find((c) => c.kind === 'reordered');
  assert.equal(reorderedEntry.id, null);
  assert.ok(reorderedDiff.summaryText.includes('순서 변경'));
});

test('차이 요약: 트랙·자막·미디어·잠금 컬렉션 변경을 분류한다', () => {
  const before = makeProject();
  const after = makeProject();
  after.timeline.tracks[0].muted = true;
  after.timeline.tracks.push({ track_id: 'v2', kind: 'video', order: 2 });
  after.timeline.subtitles[0].text = '수정된 자막';
  after.assets.push({ asset_id: 'a3', path: '/Users/tester/Movies/monta-demo/bgm.wav' });
  after.lock_table[0].strength = 'AI_GUARD';
  const diff = summarizeExportSnapshotDiff(before, after);
  assert.deepEqual(diff.counts.tracks, { added: 1, removed: 0, changed: 1, reordered: 0 });
  assert.deepEqual(diff.counts.subtitles, { added: 0, removed: 0, changed: 1, reordered: 0 });
  assert.deepEqual(diff.counts.assets, { added: 1, removed: 0, changed: 0, reordered: 0 });
  assert.deepEqual(diff.counts.locks, { added: 0, removed: 0, changed: 1, reordered: 0 });
  for (const category of ['tracks', 'subtitles', 'assets', 'locks']) {
    assert.ok(diff.changes.some((c) => c.category === category), `${category} change expected`);
  }
  assert.ok(diff.summaryText.includes('트랙'));
  assert.ok(diff.summaryText.includes('자막'));
  assert.ok(diff.summaryText.includes('미디어'));
  assert.ok(diff.summaryText.includes('잠금'));
});

test('차이 요약: 시퀀스 설정·마커/비트·기타 설정 변경을 분류한다', () => {
  const before = makeProject();
  const after = makeProject();
  after.timeline.sequence.width = 1080;
  after.timeline.sequence.height = 1920;
  after.timeline.sequence.fps = { num: 60, den: 1 };
  after.timeline.markers.beats.push({ beat_id: 'b2', time: { num: 60 } });
  after.name = '다른 이름';
  after.timeline.extra_flag = true;
  const diff = summarizeExportSnapshotDiff(before, after);
  assert.ok(diff.counts.sequence.changed >= 3);
  assert.ok(diff.counts.markers.changed >= 1);
  assert.ok(diff.counts.other.changed >= 2);
  assert.ok(diff.changes.some((c) => c.category === 'sequence' && c.id === 'width'));
  assert.ok(diff.changes.some((c) => c.category === 'sequence' && c.id === 'fps.num'));
  assert.ok(diff.changes.some((c) => c.category === 'markers' && c.id.includes('beats')));
  assert.ok(diff.changes.some((c) => c.category === 'other' && c.id === 'name'));
  assert.ok(diff.changes.some((c) => c.category === 'other' && c.id === 'timeline.extra_flag'));
  assert.ok(diff.summaryText.includes('시퀀스 설정'));
  assert.ok(diff.summaryText.includes('마커/비트'));
  assert.ok(diff.summaryText.includes('기타 설정'));
  assert.equal(diff.changed, true);
  assert.ok(diff.totalChanges > 0);
});

test('차이 요약: 일반 프로젝트 픽스처(최상위 clips/media)와 결정성·불변성을 지킨다', () => {
  const before = {
    id: 'p1',
    clips: [{ id: 'c1', start: 0, end: 10 }],
    media: [{ id: 'm1', path: '/Users/tester/clip.mp4' }],
  };
  const after = clone(before);
  after.clips[0].end = 20;
  after.media.push({ id: 'm2', path: '/Users/tester/clip2.mp4' });
  const beforeCopy = clone(before);
  const afterCopy = clone(after);
  const diffA = summarizeExportSnapshotDiff(before, after);
  const diffB = summarizeExportSnapshotDiff(before, after);
  assert.deepEqual(diffA, diffB);
  assert.deepEqual(before, beforeCopy);
  assert.deepEqual(after, afterCopy);
  assert.equal(diffA.counts.clips.changed, 1);
  assert.equal(diffA.counts.assets.added, 1);
  assert.equal(diffA.changes.find((c) => c.category === 'clips').changedFields.includes('end'), true);

  assert.throws(
    () => summarizeExportSnapshotDiff(null, after),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_DIFF_INPUT,
  );
  assert.throws(
    () => summarizeExportSnapshotDiff(before, []),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_DIFF_INPUT,
  );
  assert.ok(EXPORT_SNAPSHOT_DIFF_CATEGORIES.includes('clips'));
});

/* ------------------------------------------------------------------ */
/* UI 모델 · 상태 검증                                                 */
/* ------------------------------------------------------------------ */

test('UI: idle 상태는 대기 안내와 맥 단축키·플랫폼 정보를 제공한다', () => {
  const ui = getExportSnapshotUi(createExportSnapshotState());
  assert.equal(ui.isIdle, true);
  assert.equal(ui.hasSnapshot, false);
  assert.equal(ui.snapshotLocked, false);
  assert.equal(ui.editAllowed, true);
  assert.equal(ui.notice.active, false);
  assert.equal(ui.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.IDLE);
  assert.equal(ui.notice.title, EXPORT_SNAPSHOT_TEXT.idleTitle);
  assert.equal(ui.snapshot, null);
  assert.equal(ui.result, null);
  assert.equal(ui.elapsedMs, null);
  assert.equal(ui.shortcuts.profile, 'macos');
  assert.equal(ui.shortcuts.keys.startExport, 'Cmd+E');
  assert.equal(ui.shortcuts.labels.cancelExport, 'Esc');
  assert.equal(ui.platform.platform.target, 'darwin');
  assert.ok(Array.isArray(ui.platform.macOnly));
});

test('UI: 스냅샷 뷰에는 버전·시작 시각·통계가 있고 프로젝트 본문은 노출하지 않는다', () => {
  const ui = getExportSnapshotUi(startedRendering(), { now: T0 + 3000 });
  assert.equal(ui.snapshot.snapshotVersion, 1);
  assert.equal(ui.snapshot.snapshotId, 'snap-exp-1');
  assert.equal(ui.snapshot.exportId, 'exp-1');
  assert.equal(ui.snapshot.startedAt, ISO0);
  assert.equal(ui.snapshot.startedAtMs, T0);
  assert.equal(ui.snapshot.projectId, 'proj-sunday');
  assert.equal(ui.snapshot.projectRevision, 12);
  assert.equal(ui.snapshot.stats.clips, 2);
  assert.equal('project' in ui.snapshot, false);
  assert.equal(ui.exportOptions.format, 'mp4');
  assert.equal(ui.exportOptions.encoder.codec, 'h264_videotoolbox');
  assert.equal(ui.elapsedMs, 3000);
});

test('UI: queryExportSnapshotState는 getExportSnapshotUi와 같은 결과를 반환한다', () => {
  const edited = noteExportSnapshotEdit(startedRendering(), {
    project: editedProject(),
    now: T1,
    description: '편집',
  });
  assert.deepEqual(
    queryExportSnapshotState(edited, { now: T2, currentProject: editedProject() }),
    getExportSnapshotUi(edited, { now: T2, currentProject: editedProject() }),
  );
});

test('상태 검증: 잘못된 상태/버전/스냅샷 조합은 오류 코드로 거부된다', () => {
  assert.throws(() => assertExportSnapshotState(null), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE);
  assert.throws(() => assertExportSnapshotState({ ...createExportSnapshotState(), stateVersion: 2 }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_VERSION);
  assert.throws(() => assertExportSnapshotState({ ...createExportSnapshotState(), status: 'running' }), (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE);
  assert.throws(
    () => assertExportSnapshotState({ ...createExportSnapshotState(), status: EXPORT_SNAPSHOT_STATUS.RENDERING }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE,
  );
  const rendering = startedRendering();
  assert.throws(
    () => assertExportSnapshotState({ ...rendering, snapshotDiscarded: true }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE,
  );
  const cancelled = cancelExportSnapshot(rendering, { now: T1 });
  assert.throws(
    () => assertExportSnapshotState({ ...cancelled, snapshot: rendering.snapshot }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE,
  );
  assert.throws(
    () => assertExportSnapshotState({ ...cancelled, snapshotDiscarded: false }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE,
  );
});

/* ------------------------------------------------------------------ */
/* 직렬화 / 복원                                                       */
/* ------------------------------------------------------------------ */

test('직렬화: idle·rendering(편집 포함)·completed·cancelled 상태가 그대로 왕복된다', () => {
  const idle = createExportSnapshotState();
  assert.deepEqual(deserializeExportSnapshotState(serializeExportSnapshotState(idle)), idle);

  const edited = noteExportSnapshotEdit(startedRendering(), {
    project: editedProject(),
    now: T1,
    description: '편집',
  });
  const editedJson = serializeExportSnapshotState(edited);
  assert.equal(typeof editedJson, 'string');
  assert.ok(editedJson.includes('"snapshotVersion":1'));
  assert.ok(editedJson.includes(ISO0));
  assert.deepEqual(deserializeExportSnapshotState(editedJson), edited);

  const completed = completeExportSnapshot(edited, { currentProject: editedProject(), now: T2 });
  assert.deepEqual(deserializeExportSnapshotState(serializeExportSnapshotState(completed)), completed);

  const cancelled = cancelExportSnapshot(edited, { now: T2, reason: '취소' });
  const cancelledRoundTrip = deserializeExportSnapshotState(serializeExportSnapshotState(cancelled));
  assert.deepEqual(cancelledRoundTrip, cancelled);
  assert.equal(cancelledRoundTrip.snapshot, null);
  assert.equal(cancelledRoundTrip.snapshotDiscarded, true);
});

test('직렬화: 깨진 JSON·버전 불일치·잘못된 입력은 오류 코드로 거부된다', () => {
  assert.throws(
    () => deserializeExportSnapshotState('{broken'),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SERIALIZED,
  );
  assert.throws(
    () => deserializeExportSnapshotState(123),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SERIALIZED,
  );
  assert.throws(
    () => deserializeExportSnapshotState(JSON.stringify({ ...createExportSnapshotState(), stateVersion: 99 })),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_VERSION,
  );
  const rendering = startedRendering();
  const badSnapshot = clone(rendering);
  badSnapshot.snapshot.snapshotVersion = 7;
  assert.throws(
    () => deserializeExportSnapshotState(JSON.stringify(badSnapshot)),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_VERSION,
  );
});

/* ------------------------------------------------------------------ */
/* AI API · 레시피: 같은 상태를 조회·전이                               */
/* ------------------------------------------------------------------ */

test('AI API: 연산 목록은 6개 op와 from/params 스키마를 노출하고 복사본을 반환한다', () => {
  const ops = describeExportSnapshotOperations();
  assert.deepEqual(
    ops.map((o) => o.op),
    ['start', 'edit', 'complete', 'cancel', 'dismiss', 'query'],
  );
  assert.deepEqual(ops.map((o) => o.to), ['rendering', 'rendering', 'completed', 'cancelled', 'idle', 'unchanged']);
  assert.deepEqual([...EXPORT_SNAPSHOT_OPERATIONS[0].from], ['idle', 'completed', 'cancelled']);
  assert.ok(ops[0].params.includes('project'));
  assert.ok(ops[1].params.includes('project'));
  assert.ok(ops[2].params.includes('currentProject?'));
  assert.ok(ops[5].params.includes('currentProject?'));
  ops[0].from.push('mutated');
  ops[0].params.push('mutated');
  const again = describeExportSnapshotOperations();
  assert.deepEqual(again[0].from, ['idle', 'completed', 'cancelled']);
  assert.equal(again[0].params.includes('mutated'), false);
});

test('AI API: applyExportSnapshotCommand는 직접 함수와 같은 상태를 만든다', () => {
  const idle = createExportSnapshotState();
  const viaStart = applyExportSnapshotCommand(idle, {
    op: 'start',
    project: makeProject(),
    exportId: 'exp-1',
    now: T0,
    outputPath: '/Users/tester/Movies/monta-demo/renders/sunday.mp4',
  });
  assert.deepEqual(viaStart, startedRendering());

  const editCmd = { op: 'edit', project: editedProject(), now: T1, description: '편집' };
  const viaEdit = applyExportSnapshotCommand(viaStart, editCmd);
  assert.deepEqual(viaEdit, noteExportSnapshotEdit(startedRendering(), editCmd));

  const completeCmd = { op: 'complete', currentProject: editedProject(), now: T2 };
  const viaComplete = applyExportSnapshotCommand(viaEdit, completeCmd);
  assert.deepEqual(viaComplete, completeExportSnapshot(viaEdit, completeCmd));

  const cancelCmd = { op: 'cancel', now: T1, reason: '취소' };
  assert.deepEqual(
    applyExportSnapshotCommand(viaStart, cancelCmd),
    cancelExportSnapshot(startedRendering(), cancelCmd),
  );

  assert.deepEqual(applyExportSnapshotCommand(viaComplete, { op: 'dismiss', now: T2 }), createExportSnapshotState());
  assert.deepEqual(applyExportSnapshotCommand(viaStart, { op: 'query', now: T1 }), viaStart);

  assert.throws(
    () => applyExportSnapshotCommand(viaStart, { op: 'nope' }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.UNKNOWN_OP,
  );
  assert.throws(
    () => applyExportSnapshotCommand(viaStart, null),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_COMMAND,
  );
  assert.throws(
    () => applyExportSnapshotCommand(idle, { op: 'cancel', now: T1 }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION,
  );
});

test('AI API: applyExportSnapshotRecipe는 명령 배열을 순차 적용한다', () => {
  const commands = [
    { op: 'start', project: makeProject(), exportId: 'exp-1', now: T0, outputPath: '/Users/tester/Movies/monta-demo/renders/sunday.mp4' },
    { op: 'edit', project: editedProject(), now: T1, description: '편집' },
    { op: 'complete', currentProject: editedProject(), now: T2 },
  ];
  const viaRecipe = applyExportSnapshotRecipe(createExportSnapshotState(), commands);
  let direct = startedRendering();
  direct = noteExportSnapshotEdit(direct, { project: editedProject(), now: T1, description: '편집' });
  direct = completeExportSnapshot(direct, { currentProject: editedProject(), now: T2 });
  assert.deepEqual(viaRecipe, direct);

  assert.throws(
    () => applyExportSnapshotRecipe(createExportSnapshotState(), 'nope'),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_RECIPE,
  );
});

test('AI API: runExportSnapshotRecipe는 상태·뷰·직렬화·차이·연산 목록을 같은 함수로 조회한다', () => {
  const startRecipe = {
    action: 'start',
    project: makeProject(),
    exportId: 'exp-1',
    now: T0,
    outputPath: '/Users/tester/Movies/monta-demo/renders/sunday.mp4',
  };
  const rendering = runExportSnapshotRecipe(startRecipe);
  assert.deepEqual(rendering, startedRendering());

  const edited = runExportSnapshotRecipe({
    action: 'edit',
    state: rendering,
    project: editedProject(),
    now: T1,
    description: '편집',
  });
  assert.deepEqual(edited, noteExportSnapshotEdit(rendering, { project: editedProject(), now: T1, description: '편집' }));

  // AI가 조회한 뷰는 UI 모델과 완전히 동일하다.
  const aiView = runExportSnapshotRecipe({
    action: 'query',
    state: edited,
    now: T1,
    currentProject: editedProject(),
  });
  assert.deepEqual(aiView, getExportSnapshotUi(edited, { now: T1, currentProject: editedProject() }));
  assert.equal(aiView.notice.title, '출력은 시작 시점 기준');
  assert.equal(aiView.notice.active, true);

  const completed = runExportSnapshotRecipe({
    action: 'complete',
    state: edited,
    currentProject: editedProject(),
    now: T2,
  });
  assert.deepEqual(completed, completeExportSnapshot(edited, { currentProject: editedProject(), now: T2 }));
  const completedView = runExportSnapshotRecipe({ action: 'query', state: completed });
  assert.equal(completedView.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.DIFF_SUMMARY);
  assert.equal(completedView.diffSummary, completed.result.diff.summaryText);

  const cancelled = runExportSnapshotRecipe({ action: 'cancel', state: edited, now: T2, reason: '취소' });
  assert.deepEqual(cancelled, cancelExportSnapshot(edited, { now: T2, reason: '취소' }));
  assert.deepEqual(
    runExportSnapshotRecipe({ action: 'dismiss', state: cancelled, now: T2 }),
    createExportSnapshotState(),
  );

  const serialized = runExportSnapshotRecipe({ action: 'serialize', state: completed });
  assert.equal(serialized, serializeExportSnapshotState(completed));
  const deserialized = runExportSnapshotRecipe({ action: 'deserialize', json: serialized });
  assert.deepEqual(deserialized, completed);
  // 직렬화 문자열을 넘겨도 같은 상태로 조회된다.
  const viewFromJson = runExportSnapshotRecipe({ action: 'query', state: serialized });
  assert.deepEqual(viewFromJson, getExportSnapshotUi(completed));

  const directCommand = runExportSnapshotRecipe({
    action: 'command',
    state: rendering,
    command: { op: 'edit', project: editedProject(), now: T1, description: '편집' },
  });
  assert.deepEqual(directCommand, edited);

  const directRecipe = runExportSnapshotRecipe({
    action: 'recipe',
    state: createExportSnapshotState(),
    commands: [
      { op: 'start', project: makeProject(), exportId: 'exp-1', now: T0, outputPath: '/Users/tester/Movies/monta-demo/renders/sunday.mp4' },
      { op: 'edit', project: editedProject(), now: T1, description: '편집' },
      { op: 'complete', currentProject: editedProject(), now: T2 },
    ],
  });
  assert.deepEqual(directRecipe, completed);

  const diffRecipe = runExportSnapshotRecipe({
    action: 'diff',
    snapshotProject: makeProject(),
    currentProject: editedProject(),
  });
  assert.deepEqual(diffRecipe, summarizeExportSnapshotDiff(makeProject(), editedProject()));
  assert.deepEqual(
    runExportSnapshotRecipe({ action: 'operations' }),
    describeExportSnapshotOperations(),
  );
  assert.deepEqual(runExportSnapshotRecipe({ action: 'platform' }), getExportSnapshotPlatformInfo());

  assert.throws(
    () => runExportSnapshotRecipe({ action: 'nope' }),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.UNKNOWN_RECIPE_ACTION,
  );
  assert.throws(
    () => runExportSnapshotRecipe({}),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_RECIPE,
  );
  assert.throws(
    () => runExportSnapshotRecipe(null),
    (err) => err.code === EXPORT_SNAPSHOT_ERROR_CODES.INVALID_RECIPE,
  );
});

test('AI 레시피: 실사용 흐름(시작→편집→조회→완료→조회)이 한 레시피로 재현된다', () => {
  let state = createExportSnapshotState();
  state = applyExportSnapshotRecipe(state, [
    { op: 'start', project: makeProject(), exportId: 'sunday-export', now: T0, outputPath: '/Users/tester/Movies/monta-demo/renders/sunday.mp4' },
  ]);
  const beforeEditView = getExportSnapshotUi(state, { now: T1 });
  assert.equal(beforeEditView.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.LOCKED);

  const duringProject = editedProject();
  duringProject.timeline.clips[1].audio_link.gain_milli_db = -120;
  state = applyExportSnapshotRecipe(state, [
    { op: 'edit', project: duringProject, now: T1, description: '사운드 위치 정렬' },
  ]);
  const duringView = getExportSnapshotUi(state, { now: T1 + 1000 });
  assert.equal(duringView.notice.active, true);
  assert.equal(duringView.notice.title, '출력은 시작 시점 기준');
  assert.ok(duringView.diff.changes.some((c) => c.category === 'clips' && c.changedPaths.includes('audio_link.gain_milli_db')));

  const afterProject = clone(duringProject);
  afterProject.timeline.subtitles[0].text = '완료 후 수정';
  state = applyExportSnapshotRecipe(state, [
    { op: 'complete', currentProject: afterProject, now: T2 },
  ]);
  const doneView = getExportSnapshotUi(state);
  assert.equal(doneView.isCompleted, true);
  assert.equal(doneView.notice.code, EXPORT_SNAPSHOT_NOTICE_CODES.DIFF_SUMMARY);
  assert.ok(doneView.diff.changed);
  assert.ok(doneView.diffSummary.length > 0);
  assert.equal(doneView.snapshot.startedAt, ISO0);
  assert.equal(doneView.result.completedAt, ISO2);
});

/* ------------------------------------------------------------------ */
/* export 이름 충돌 확인                                               */
/* ------------------------------------------------------------------ */

test('export 이름 충돌 확인: 공개 이름은 모두 고유하고 ExportSnapshot 접두사를 가진다', () => {
  const names = Object.keys(moduleExports);
  assert.equal(names.length, new Set(names).size);
  for (const name of names) {
    assert.ok(
      name.startsWith('EXPORT_SNAPSHOT_') || name.includes('ExportSnapshot'),
      `export name must be prefixed: ${name}`,
    );
  }
  assert.equal(EXPORT_SNAPSHOT_MODULE_ID, 'export-snapshot-edit-lock');
  assert.ok(EXPORT_SNAPSHOT_STATUSES.includes('rendering'));
  assert.ok(EXPORT_SNAPSHOT_FORMATS.includes('mp4'));
});

test('export 이름 충돌 확인: 형제 내보내기/스냅샷/렌더 모듈의 공개 이름과 겹치지 않는다', () => {
  // cb-work 형제 모듈(export queue / render cancel / project snapshot / export history 등)의
  // 공개 export 이름 대표 목록. 일반 이름(STATES, applyCommand, serializeState 등)과 충돌 없음.
  const siblingExports = new Set([
    'STATES', 'KINDS', 'DECISIONS', 'CLEANUP_KINDS', 'OPERATIONS', 'PLATFORM', 'SCHEMA_VERSION',
    'STATUSES', 'STATUS_LABELS', 'ALLOWED_TRANSITIONS', 'FAILURE_CODES', 'MOVE_MODES', 'TRANSITIONS',
    'ITEM_STATUSES', 'SNAPSHOT_KIND', 'SNAPSHOT_NAME_MAX', 'SNAPSHOT_SORT_FIELDS', 'STATE_VERSION',
    'OPERATION_TYPES', 'HISTORY_VERSION', 'MODULE_ID', 'VERSION', 'PLATFORMS', 'PLATFORM_CODEC_ENCODERS',
    'ExportQueueError', 'RenderCancelError', 'SnapshotError', 'ExportPresetError', 'PreflightInputError',
    'createSession', 'createQueue', 'createQueueItem', 'createCommand', 'createHistory', 'createSnapshotState',
    'applyCommand', 'applyCommands', 'applyRecipe', 'applyAction', 'applyQueueAction', 'describeOperations',
    'choose', 'cleanupTargets', 'normalizePath', 'serialize', 'deserialize', 'serializeState', 'deserializeState',
    'serializeQueue', 'deserializeQueue', 'serializeHistory', 'deserializeHistory', 'serializeCommand',
    'deserializeCommand', 'serializeAssessment', 'deserializeAssessment', 'serializePreflight', 'deserializePreflight',
    'runHistoryOperation', 'runOperation', 'runPreflightOperation', 'runRecipe', 'runVerifyOpenOperation',
    'summarizeRestoreDiff', 'addSnapshot', 'sortSnapshots', 'renameSnapshot', 'togglePin', 'selectRestorePoint',
    'estimateOutputBytes', 'assessExportDiskSpace', 'createSettings', 'validateSettings', 'toRecipe',
    'resolve', 'createState', 'applyRatio', 'applyTier', 'setWidth', 'setHeight', 'setLockAspect',
    'createHistoryState', 'listHistory', 'recordExport', 'retryCommand', 'retryFailed', 'selectNext',
    'addItem', 'moveItem', 'transitionItem', 'cancelItem', 'completeItem', 'failItem', 'startItem',
  ]);
  const collisions = Object.keys(moduleExports).filter((name) => siblingExports.has(name));
  assert.deepEqual(collisions, []);
});
