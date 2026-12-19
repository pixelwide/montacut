import test from 'node:test';
import assert from 'node:assert/strict';
import * as moduleExports from '../src/modules/project-media-relative-path.mjs';
import {
  MEDIA_PATH_DISPLAY_STATUS,
  MEDIA_PATH_ADAPTERS,
  MEDIA_PATH_MODES,
  MEDIA_PATH_STATE_VERSION,
  MEDIA_PATH_STYLES,
  MISSING_REASONS,
  RELATIVE_STATUS,
  REOPEN_STATUS,
  RESOLVED_FROM,
  basenameProjectMediaPath,
  buildSavedProject,
  computeMediaRelativePath,
  createMediaFileIndex,
  createMediaPathAdapter,
  deserializeMediaPathState,
  dirnameProjectMediaPath,
  finalizeReopenSession,
  getProjectMediaVolumeKey,
  isAbsoluteProjectMediaPath,
  joinProjectMediaPath,
  normalizeProjectMediaPath,
  prepareMediaForSave,
  relinkInSession,
  reopenProject,
  resolveMediaForReopen,
  runMediaPathRecipe,
  serializeMediaPathState,
} from '../src/modules/project-media-relative-path.mjs';

const PROJECT_FILE = '/Users/tester/Movies/monta-demo/project.monta.json';
const PROJECT_DIR = '/Users/tester/Movies/monta-demo';

const projectFixture = () => ({
  id: 'proj-1',
  name: '일요일 저녁 체크',
  fps: 30,
  media: [
    { id: 'm1', path: '/Users/tester/Movies/monta-demo/clip-a.mp4', sizeBytes: 1000, durationMs: 5000 },
    { id: 'm2', path: '/Users/tester/Movies/monta-demo/media/clip-b.mp4', sizeBytes: 2000, durationMs: 9000 },
    { id: 'm3', path: '/Users/tester/Movies/monta-demo/assets/sound/bgm.wav', sizeBytes: 3000, durationMs: 12000 },
  ],
  timeline: { tracks: [{ id: 'v1', clips: [{ mediaId: 'm1' }] }] },
});

/* ------------------------------------------------------------------ */
/* 경로 어댑터 · 정규화                                                 */
/* ------------------------------------------------------------------ */

test('경로 어댑터: 기본은 macOS POSIX이고 win32 어댑터를 교체 가능하게 제공한다', () => {
  const posix = createMediaPathAdapter();
  assert.equal(posix.style, MEDIA_PATH_STYLES.POSIX);
  assert.equal(posix.separator, '/');
  assert.equal(MEDIA_PATH_ADAPTERS.posix.style, 'posix');
  assert.equal(MEDIA_PATH_ADAPTERS.win32.separator, '\\');
  assert.throws(() => createMediaPathAdapter('beos'), /UNSUPPORTED_MEDIA_PATH_STYLE/);
});

test('normalizeProjectMediaPath: 중복 슬래시·역슬래시·./..·끝 슬래시 정규화', () => {
  assert.equal(normalizeProjectMediaPath('/Users/tester//Movies/./monta-demo/'), '/Users/tester/Movies/monta-demo');
  assert.equal(normalizeProjectMediaPath('C:\\Users\\tester\\Movies\\..\\clips\\a.mp4', { pathStyle: 'win32' }), 'C:/Users/tester/clips/a.mp4');
  assert.equal(normalizeProjectMediaPath('media\\sub\\clip.mp4'), 'media/sub/clip.mp4');
  assert.equal(normalizeProjectMediaPath('  '), '');
  assert.equal(normalizeProjectMediaPath(null), '');
  assert.equal(normalizeProjectMediaPath('/a/../../b'), '/b');
  assert.equal(normalizeProjectMediaPath('../../shared/a.mp4'), '../../shared/a.mp4');
});

test('dirname/basename/join/isAbsolute 헬퍼', () => {
  assert.equal(dirnameProjectMediaPath(PROJECT_FILE), PROJECT_DIR);
  assert.equal(dirnameProjectMediaPath('/Users/tester'), '/Users');
  assert.equal(dirnameProjectMediaPath('/'), '/');
  assert.equal(basenameProjectMediaPath('/Users/tester/Movies/clip.mp4'), 'clip.mp4');
  assert.equal(basenameProjectMediaPath('/'), '');
  assert.equal(joinProjectMediaPath(PROJECT_DIR, 'media/clip.mp4'), '/Users/tester/Movies/monta-demo/media/clip.mp4');
  assert.equal(joinProjectMediaPath(PROJECT_DIR, '../shared/clip.mp4'), '/Users/tester/Movies/shared/clip.mp4');
  assert.equal(joinProjectMediaPath(PROJECT_DIR, '/abs/clip.mp4'), '/abs/clip.mp4');
  assert.equal(isAbsoluteProjectMediaPath('/Users/a.mp4'), true);
  assert.equal(isAbsoluteProjectMediaPath('media/a.mp4'), false);
  assert.equal(dirnameProjectMediaPath('C:\\Users\\tester\\project.monta', { pathStyle: 'win32' }), 'C:/Users/tester');
});

test('볼륨 키: macOS 루트 볼륨과 /Volumes 외장 볼륨을 구분한다', () => {
  assert.equal(getProjectMediaVolumeKey('/Users/tester/a.mp4'), '/');
  assert.equal(getProjectMediaVolumeKey('/Volumes/SSD/media/a.mp4'), '/Volumes/SSD');
  assert.equal(getProjectMediaVolumeKey('/Volumes/SSD/other/a.mp4'), '/Volumes/SSD');
  assert.equal(getProjectMediaVolumeKey('relative/a.mp4'), null);
  assert.equal(getProjectMediaVolumeKey('C:\\media\\a.mp4', { pathStyle: 'win32' }), 'C:');
  assert.equal(getProjectMediaVolumeKey('c:\\media\\a.mp4', { pathStyle: 'win32' }), 'C:');
  assert.equal(getProjectMediaVolumeKey('D:\\media\\a.mp4', { pathStyle: 'win32' }), 'D:');
  assert.equal(getProjectMediaVolumeKey('\\\\nas\\share\\a.mp4', { pathStyle: 'win32' }), '//nas/share');
});

/* ------------------------------------------------------------------ */
/* 상대경로 계산                                                       */
/* ------------------------------------------------------------------ */

test('상대경로: 같은 폴더 미디어는 파일명만 남긴다', () => {
  const result = computeMediaRelativePath({
    projectFilePath: PROJECT_FILE,
    mediaPath: '/Users/tester/Movies/monta-demo/clip-a.mp4',
  });
  assert.equal(result.ok, true);
  assert.equal(result.relativePath, 'clip-a.mp4');
  assert.equal(result.pathMode, MEDIA_PATH_MODES.RELATIVE);
  assert.equal(result.relativizable, true);
  assert.equal(result.reason, null);
  assert.equal(result.projectDir, PROJECT_DIR);
});

test('상대경로: 하위 폴더는 media/... 형태로 계산한다', () => {
  const result = computeMediaRelativePath({
    projectFilePath: PROJECT_FILE,
    mediaPath: '/Users/tester/Movies/monta-demo/media/clip-b.mp4',
  });
  assert.equal(result.ok, true);
  assert.equal(result.relativePath, 'media/clip-b.mp4');

  const nested = computeMediaRelativePath({
    projectFilePath: PROJECT_FILE,
    mediaPath: '/Users/tester/Movies/monta-demo/assets/sound/bgm.wav',
  });
  assert.equal(nested.relativePath, 'assets/sound/bgm.wav');
});

test('상대경로: 상위 폴더는 ../로 계산한다', () => {
  const oneUp = computeMediaRelativePath({
    projectFilePath: '/Users/tester/Movies/monta-demo/sub/project.monta.json',
    mediaPath: '/Users/tester/Movies/monta-demo/shared/a.mp4',
  });
  assert.equal(oneUp.ok, true);
  assert.equal(oneUp.relativePath, '../shared/a.mp4');

  const twoUp = computeMediaRelativePath({
    projectDir: '/Users/tester/Movies/monta-demo/sub',
    mediaPath: '/Users/tester/Movies/media/a.mp4',
  });
  assert.equal(twoUp.relativePath, '../../media/a.mp4');
});

test('상대경로: projectDir 직접 지정도 projectFilePath와 동일하게 동작한다', () => {
  const viaFile = computeMediaRelativePath({
    projectFilePath: PROJECT_FILE,
    mediaPath: '/Users/tester/Movies/monta-demo/media/clip-b.mp4',
  });
  const viaDir = computeMediaRelativePath({
    projectDir: PROJECT_DIR,
    mediaPath: '/Users/tester/Movies/monta-demo/media/clip-b.mp4',
  });
  assert.equal(viaFile.relativePath, viaDir.relativePath);
});

test('상대경로: 프로젝트 파일 경로/폴더가 없으면 TypeError', () => {
  assert.throws(
    () => computeMediaRelativePath({ mediaPath: '/Users/tester/a.mp4' }),
    /projectFilePath 또는 projectDir가 필요합니다/,
  );
});

test('상대경로: 볼륨이 다르면 상대화 불가(DIFFERENT_VOLUME)로 표시한다', () => {
  const result = computeMediaRelativePath({
    projectFilePath: PROJECT_FILE,
    mediaPath: '/Volumes/SSD/media/a.mp4',
  });
  assert.equal(result.ok, false);
  assert.equal(result.relativePath, null);
  assert.equal(result.reason, RELATIVE_STATUS.DIFFERENT_VOLUME);
  assert.equal(result.relativizable, false);
  assert.equal(result.pathMode, MEDIA_PATH_MODES.ABSOLUTE);
  assert.equal(result.projectVolume, '/');
  assert.equal(result.mediaVolume, '/Volumes/SSD');
});

test('상대경로: 같은 외장 볼륨끼리는 상대경로를 계산한다', () => {
  const same = computeMediaRelativePath({
    projectFilePath: '/Volumes/SSD/proj/project.monta.json',
    mediaPath: '/Volumes/SSD/proj/media/a.mp4',
  });
  assert.equal(same.ok, true);
  assert.equal(same.relativePath, 'media/a.mp4');

  const sibling = computeMediaRelativePath({
    projectFilePath: '/Volumes/SSD/proj/project.monta.json',
    mediaPath: '/Volumes/SSD/shared/a.mp4',
  });
  assert.equal(sibling.ok, true);
  assert.equal(sibling.relativePath, '../shared/a.mp4');

  const otherVolume = computeMediaRelativePath({
    projectFilePath: '/Volumes/SSD/proj/project.monta.json',
    mediaPath: '/Volumes/BACKUP/a.mp4',
  });
  assert.equal(otherVolume.ok, false);
  assert.equal(otherVolume.reason, RELATIVE_STATUS.DIFFERENT_VOLUME);
});

test('상대경로: Windows 드라이브가 다르면 상대화 불가, 같으면 상대경로(순수 어댑터)', () => {
  const diff = computeMediaRelativePath({
    projectFilePath: 'C:\\Movies\\proj\\project.monta.json',
    mediaPath: 'D:\\media\\a.mp4',
    pathStyle: 'win32',
  });
  assert.equal(diff.ok, false);
  assert.equal(diff.reason, RELATIVE_STATUS.DIFFERENT_VOLUME);
  assert.equal(diff.projectVolume, 'C:');
  assert.equal(diff.mediaVolume, 'D:');

  const same = computeMediaRelativePath({
    projectFilePath: 'C:\\Movies\\proj\\project.monta.json',
    mediaPath: 'c:\\movies\\proj\\media\\a.mp4',
    pathStyle: 'win32',
  });
  assert.equal(same.ok, true);
  assert.equal(same.relativePath, 'media/a.mp4');
});

test('상대경로: UNC 공유가 다르면 상대화 불가, 같은 공유는 상대경로', () => {
  const same = computeMediaRelativePath({
    projectFilePath: '\\\\nas\\share\\proj\\project.monta.json',
    mediaPath: '\\\\nas\\share\\proj\\media\\a.mp4',
    pathStyle: 'win32',
  });
  assert.equal(same.ok, true);
  assert.equal(same.relativePath, 'media/a.mp4');

  const diff = computeMediaRelativePath({
    projectFilePath: '\\\\nas\\share\\proj\\project.monta.json',
    mediaPath: '\\\\nas\\other\\a.mp4',
    pathStyle: 'win32',
  });
  assert.equal(diff.ok, false);
  assert.equal(diff.reason, RELATIVE_STATUS.DIFFERENT_VOLUME);
});

test('상대경로: 이미 상대경로인 미디어 경로는 그대로 유지한다', () => {
  const result = computeMediaRelativePath({
    projectFilePath: PROJECT_FILE,
    mediaPath: './media\\clip-b.mp4',
  });
  assert.equal(result.ok, true);
  assert.equal(result.relativePath, 'media/clip-b.mp4');
  assert.equal(result.alreadyRelative, true);
});

test('상대경로: 미디어 경로가 없으면 NO_PATH로 실패 표시한다', () => {
  const empty = computeMediaRelativePath({ projectFilePath: PROJECT_FILE, mediaPath: '' });
  assert.equal(empty.ok, false);
  assert.equal(empty.relativePath, null);
  assert.equal(empty.reason, RELATIVE_STATUS.NO_PATH);
  const missing = computeMediaRelativePath({ projectFilePath: PROJECT_FILE });
  assert.equal(missing.reason, RELATIVE_STATUS.NO_PATH);
});

test('상대경로: 프로젝트 경로가 상대경로면 PROJECT_NOT_ABSOLUTE로 표시한다', () => {
  const result = computeMediaRelativePath({
    projectFilePath: 'proj/project.monta.json',
    mediaPath: '/Users/tester/a.mp4',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, RELATIVE_STATUS.PROJECT_NOT_ABSOLUTE);
});

/* ------------------------------------------------------------------ */
/* 저장 준비                                                           */
/* ------------------------------------------------------------------ */

test('prepareMediaForSave: 같은 폴더/하위 폴더 레코드에 상대경로를 기록한다', () => {
  const same = prepareMediaForSave({
    media: { id: 'm1', path: '/Users/tester/Movies/monta-demo/clip-a.mp4', sizeBytes: 1000, tags: ['a'] },
    projectFilePath: PROJECT_FILE,
  });
  assert.equal(same.id, 'm1');
  assert.equal(same.name, 'clip-a.mp4');
  assert.equal(same.relativePath, 'clip-a.mp4');
  assert.equal(same.savedAbsolutePath, '/Users/tester/Movies/monta-demo/clip-a.mp4');
  assert.equal(same.pathMode, MEDIA_PATH_MODES.RELATIVE);
  assert.equal(same.relativizable, true);
  assert.equal(same.relativeStatus, RELATIVE_STATUS.OK);
  assert.deepEqual(same.tags, ['a']);

  const sub = prepareMediaForSave({
    media: { id: 'm2', path: '/Users/tester/Movies/monta-demo/media/clip-b.mp4' },
    projectFilePath: PROJECT_FILE,
  });
  assert.equal(sub.relativePath, 'media/clip-b.mp4');
  assert.equal(sub.pathMode, MEDIA_PATH_MODES.RELATIVE);
});

test('prepareMediaForSave: 볼륨이 다른 미디어는 상대경로 null + absolute 모드로 표시한다', () => {
  const record = prepareMediaForSave({
    media: { id: 'm-ext', path: '/Volumes/SSD/media/a.mp4' },
    projectFilePath: PROJECT_FILE,
  });
  assert.equal(record.relativePath, null);
  assert.equal(record.savedAbsolutePath, '/Volumes/SSD/media/a.mp4');
  assert.equal(record.pathMode, MEDIA_PATH_MODES.ABSOLUTE);
  assert.equal(record.relativizable, false);
  assert.equal(record.relativeStatus, RELATIVE_STATUS.DIFFERENT_VOLUME);
});

test('prepareMediaForSave: 상대경로만 있는 입력/경로 없는 입력도 처리한다', () => {
  const relativeOnly = prepareMediaForSave({
    media: { id: 'r1', path: 'media/clip-b.mp4' },
    projectFilePath: PROJECT_FILE,
  });
  assert.equal(relativeOnly.relativePath, 'media/clip-b.mp4');
  assert.equal(relativeOnly.savedAbsolutePath, null);
  assert.equal(relativeOnly.pathMode, MEDIA_PATH_MODES.RELATIVE);

  const relativeField = prepareMediaForSave({
    media: { id: 'r2', relativePath: './assets/a.mp4' },
    projectFilePath: PROJECT_FILE,
  });
  assert.equal(relativeField.relativePath, 'assets/a.mp4');

  const noPath = prepareMediaForSave({
    media: { id: 'n1', name: '알 수 없음' },
    projectFilePath: PROJECT_FILE,
  });
  assert.equal(noPath.relativePath, null);
  assert.equal(noPath.savedAbsolutePath, null);
  assert.equal(noPath.relativeStatus, RELATIVE_STATUS.NO_PATH);
  assert.equal(noPath.name, '알 수 없음');
});

test('prepareMediaForSave: 입력 객체를 변경하지 않는다', () => {
  const media = { id: 'm1', path: '/Users/tester/Movies/monta-demo/clip-a.mp4', sizeBytes: 1000 };
  const snapshot = structuredClone(media);
  prepareMediaForSave({ media, projectFilePath: PROJECT_FILE });
  assert.deepEqual(media, snapshot);
});

test('buildSavedProject: 전체 미디어에 상대경로를 기록하고 프로젝트 메타를 보존한다', () => {
  const project = projectFixture();
  const snapshot = structuredClone(project);
  const saved = buildSavedProject({ project, projectFilePath: PROJECT_FILE });

  assert.equal(saved.id, 'proj-1');
  assert.equal(saved.fps, 30);
  assert.deepEqual(saved.timeline, project.timeline);
  assert.equal(saved.projectDir, PROJECT_DIR);
  assert.equal(saved.projectFilePath, PROJECT_FILE);
  assert.equal(saved.mediaPathVersion, MEDIA_PATH_STATE_VERSION);
  assert.deepEqual(saved.media.map((m) => m.relativePath), [
    'clip-a.mp4',
    'media/clip-b.mp4',
    'assets/sound/bgm.wav',
  ]);
  assert.ok(saved.media.every((m) => m.pathMode === MEDIA_PATH_MODES.RELATIVE));
  assert.deepEqual(project, snapshot);
});

test('buildSavedProject: 다른 볼륨 미디어가 섞여도 각각 올바르게 표시한다', () => {
  const project = {
    media: [
      { id: 'local', path: '/Users/tester/Movies/monta-demo/a.mp4' },
      { id: 'external', path: '/Volumes/SSD/b.mp4' },
    ],
  };
  const saved = buildSavedProject({ project, projectFilePath: PROJECT_FILE });
  assert.equal(saved.media[0].relativePath, 'a.mp4');
  assert.equal(saved.media[0].pathMode, MEDIA_PATH_MODES.RELATIVE);
  assert.equal(saved.media[1].relativePath, null);
  assert.equal(saved.media[1].pathMode, MEDIA_PATH_MODES.ABSOLUTE);
  assert.equal(saved.media[1].relativeStatus, RELATIVE_STATUS.DIFFERENT_VOLUME);
});

/* ------------------------------------------------------------------ */
/* 재개 탐색                                                           */
/* ------------------------------------------------------------------ */

test('재개: 같은 위치에서는 상대경로 우선으로 찾고 changed=false', () => {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  const files = [
    '/Users/tester/Movies/monta-demo/clip-a.mp4',
    '/Users/tester/Movies/monta-demo/media/clip-b.mp4',
    '/Users/tester/Movies/monta-demo/assets/sound/bgm.wav',
  ];
  const session = reopenProject({
    project: saved,
    projectFilePath: PROJECT_FILE,
    exists: createMediaFileIndex(files),
  });

  assert.equal(session.summary.total, 3);
  assert.equal(session.summary.resolved, 3);
  assert.equal(session.summary.missing, 0);
  assert.equal(session.summary.fromRelative, 3);
  assert.equal(session.summary.changedPaths, 0);
  assert.equal(session.ui.hasMissing, false);
  assert.equal(session.ui.allResolved, true);
  assert.ok(session.items.every((item) => item.resolvedFrom === RESOLVED_FROM.RELATIVE));
  assert.ok(session.items.every((item) => item.displayStatus === MEDIA_PATH_DISPLAY_STATUS.FOUND_RELATIVE));
  assert.equal(session.items[0].attempts[0].source, 'relative');
});

test('재개: 프로젝트 폴더를 옮겨도 상대경로 우선으로 새 위치에서 찾는다', () => {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  const movedFile = '/Users/tester/Desktop/moved/monta-demo/media/clip-b.mp4';
  const movedProjectFile = '/Users/tester/Desktop/moved/monta-demo/project.monta.json';
  const session = reopenProject({
    project: saved,
    projectFilePath: movedProjectFile,
    exists: createMediaFileIndex([movedFile]),
  });

  const item = session.items.find((i) => i.id === 'm2');
  assert.equal(item.status, REOPEN_STATUS.RESOLVED);
  assert.equal(item.resolvedFrom, RESOLVED_FROM.RELATIVE);
  assert.equal(item.resolvedPath, movedFile);
  assert.equal(item.savedAbsolutePath, '/Users/tester/Movies/monta-demo/media/clip-b.mp4');
  assert.equal(item.changed, true);
  assert.equal(item.displayStatus, MEDIA_PATH_DISPLAY_STATUS.FOUND_RELATIVE);
  assert.equal(session.summary.fromRelative, 1);
  assert.equal(session.summary.missing, 2);
});

test('재개: 상대경로가 실패하면 저장된 절대경로로 폴백한다', () => {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  const oldFile = '/Users/tester/Movies/monta-demo/media/clip-b.mp4';
  const movedProjectFile = '/Users/tester/Desktop/moved/monta-demo/project.monta.json';
  const session = reopenProject({
    project: saved,
    projectFilePath: movedProjectFile,
    exists: createMediaFileIndex([oldFile]),
  });

  const item = session.items.find((i) => i.id === 'm2');
  assert.equal(item.status, REOPEN_STATUS.RESOLVED);
  assert.equal(item.resolvedFrom, RESOLVED_FROM.ABSOLUTE_FALLBACK);
  assert.equal(item.resolvedPath, oldFile);
  assert.equal(item.changed, false);
  assert.equal(item.displayStatus, MEDIA_PATH_DISPLAY_STATUS.FOUND_ABSOLUTE_FALLBACK);
  assert.deepEqual(item.attempts.map((a) => a.source), ['relative', 'absolute']);
  assert.equal(item.attempts[0].exists, false);
  assert.equal(item.attempts[1].exists, true);
  assert.equal(session.summary.fromAbsoluteFallback, 1);
});

test('재개: 상대경로와 절대경로 모두 실패하면 누락 목록에 사유와 시도 경로를 남긴다', () => {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  const movedProjectFile = '/Users/tester/Desktop/moved/monta-demo/project.monta.json';
  const session = reopenProject({
    project: saved,
    projectFilePath: movedProjectFile,
    exists: createMediaFileIndex([]),
  });

  assert.equal(session.summary.missing, 3);
  assert.equal(session.ui.hasMissing, true);
  assert.equal(session.ui.allResolved, false);
  assert.equal(session.missing.length, 3);

  const missing = session.missing.find((m) => m.id === 'm2');
  assert.equal(missing.reason, MISSING_REASONS.RELATIVE_AND_ABSOLUTE_MISSING);
  assert.match(missing.reasonLabel, /찾지 못했습니다/);
  assert.equal(missing.displayStatus, MEDIA_PATH_DISPLAY_STATUS.MISSING);
  assert.equal(missing.displayLabel, '미디어를 찾을 수 없음');
  assert.equal(missing.actions.relink, true);
  assert.equal(missing.actions.removeFromProject, true);
  assert.deepEqual(missing.attempts.map((a) => a.source), ['relative', 'absolute']);
  assert.equal(missing.attempts[0].path, '/Users/tester/Desktop/moved/monta-demo/media/clip-b.mp4');
  assert.equal(missing.attempts[1].path, '/Users/tester/Movies/monta-demo/media/clip-b.mp4');
  assert.equal(missing.attempts.every((a) => a.exists === false), true);
});

test('재개: 다른 볼륨 미디어는 상대경로 시도 없이 절대경로만 확인한다', () => {
  const saved = buildSavedProject({
    project: {
      media: [{ id: 'ext', path: '/Volumes/SSD/media/a.mp4' }],
    },
    projectFilePath: PROJECT_FILE,
  });
  assert.equal(saved.media[0].relativePath, null);

  const found = reopenProject({
    project: saved,
    projectFilePath: '/Users/tester/Desktop/moved/project.monta.json',
    exists: createMediaFileIndex(['/Volumes/SSD/media/a.mp4']),
  });
  assert.equal(found.items[0].status, REOPEN_STATUS.RESOLVED);
  assert.equal(found.items[0].resolvedFrom, RESOLVED_FROM.ABSOLUTE_FALLBACK);
  assert.deepEqual(found.items[0].attempts.map((a) => a.source), ['absolute']);

  const missing = reopenProject({
    project: saved,
    projectFilePath: '/Users/tester/Desktop/moved/project.monta.json',
    exists: createMediaFileIndex([]),
  });
  assert.equal(missing.items[0].status, REOPEN_STATUS.MISSING);
  assert.equal(missing.items[0].reason, MISSING_REASONS.DIFFERENT_VOLUME_ABSOLUTE_MISSING);
  assert.deepEqual(missing.items[0].attempts.map((a) => a.source), ['absolute']);
});

test('재개: 같은 경로로 해석되는 상대/절대 후보는 중복 확인하지 않는다', () => {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  const session = reopenProject({
    project: saved,
    projectFilePath: PROJECT_FILE,
    exists: createMediaFileIndex([]),
  });
  const item = session.items.find((i) => i.id === 'm1');
  assert.equal(item.status, REOPEN_STATUS.MISSING);
  assert.equal(item.attempts.length, 1);
  assert.equal(item.attempts[0].source, 'relative');
  assert.equal(item.reason, MISSING_REASONS.RELATIVE_AND_ABSOLUTE_MISSING);
});

test('재개: 상대경로만 있는 미디어가 누락되면 RELATIVE_MISSING', () => {
  const result = resolveMediaForReopen({
    item: { id: 'r1', path: 'media/clip-b.mp4' },
    projectDir: PROJECT_DIR,
    exists: createMediaFileIndex([]),
  });
  assert.equal(result.status, REOPEN_STATUS.MISSING);
  assert.equal(result.reason, MISSING_REASONS.RELATIVE_MISSING);
  assert.deepEqual(result.attempts.map((a) => a.source), ['relative']);
});

test('재개: 절대경로만 있는 미디어가 누락되면 ABSOLUTE_MISSING', () => {
  const result = resolveMediaForReopen({
    item: { id: 'a1', savedAbsolutePath: '/Users/tester/only/a.mp4', relativeStatus: 'no-path' },
    projectDir: PROJECT_DIR,
    exists: createMediaFileIndex([]),
  });
  assert.equal(result.status, REOPEN_STATUS.MISSING);
  assert.equal(result.reason, MISSING_REASONS.ABSOLUTE_MISSING);
  assert.deepEqual(result.attempts.map((a) => a.source), ['absolute']);
});

test('재개: 경로 정보가 없는 미디어는 NO_PATH로 누락 표시한다', () => {
  const result = resolveMediaForReopen({
    item: { id: 'n1', name: '이름만 있음' },
    projectDir: PROJECT_DIR,
    exists: createMediaFileIndex([]),
  });
  assert.equal(result.status, REOPEN_STATUS.MISSING);
  assert.equal(result.reason, MISSING_REASONS.NO_PATH);
  assert.equal(result.attempts.length, 0);
  assert.equal(result.name, '이름만 있음');
  assert.equal(result.displayStatus, MEDIA_PATH_DISPLAY_STATUS.MISSING);
});

test('재개: exists를 주지 않으면 모두 누락으로 판정한다(순수 모듈)', () => {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  const session = reopenProject({ project: saved, projectFilePath: PROJECT_FILE });
  assert.equal(session.summary.missing, 3);
  assert.equal(session.summary.resolved, 0);
});

test('재개: 입력 프로젝트를 변경하지 않는다', () => {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  const snapshot = structuredClone(saved);
  const session = reopenProject({
    project: saved,
    projectFilePath: '/Users/tester/Desktop/moved/project.monta.json',
    exists: createMediaFileIndex([]),
  });
  assert.deepEqual(saved, snapshot);
  assert.notEqual(session.project, saved);
});

test('재개: 여러 상태가 섞인 프로젝트의 요약 카운트가 정확하다', () => {
  const saved = buildSavedProject({
    project: {
      media: [
        { id: 'rel', path: '/Users/tester/Movies/monta-demo/a.mp4' },
        { id: 'abs', path: '/Users/tester/Movies/monta-demo/media/b.mp4' },
        { id: 'miss', path: '/Users/tester/Movies/monta-demo/media/c.mp4' },
        { id: 'ext', path: '/Volumes/SSD/d.mp4' },
      ],
    },
    projectFilePath: PROJECT_FILE,
  });
  const session = reopenProject({
    project: saved,
    projectFilePath: '/Users/tester/Desktop/moved/project.monta.json',
    exists: createMediaFileIndex([
      '/Users/tester/Desktop/moved/a.mp4', // rel: moved with project
      '/Users/tester/Movies/monta-demo/media/b.mp4', // abs fallback
      '/Volumes/SSD/d.mp4', // external abs
    ]),
  });

  assert.equal(session.summary.total, 4);
  assert.equal(session.summary.resolved, 3);
  assert.equal(session.summary.missing, 1);
  assert.equal(session.summary.fromRelative, 1);
  assert.equal(session.summary.fromAbsoluteFallback, 2);
  assert.equal(session.summary.changedPaths, 1);
  assert.deepEqual(session.missing.map((m) => m.id), ['miss']);
});

test('createMediaFileIndex: 경로 정규화 및 대소문자 옵션', () => {
  const exact = createMediaFileIndex(['/Users/tester/Movies//Clip-A.MP4']);
  assert.equal(exact('/Users/tester/Movies/Clip-A.MP4'), true);
  assert.equal(exact('/Users/tester/Movies/clip-a.mp4'), false);
  assert.equal(exact(''), false);
  assert.equal(exact(null), false);

  const insensitive = createMediaFileIndex(['/Users/tester/Movies/Clip-A.MP4'], {
    caseInsensitive: true,
  });
  assert.equal(insensitive('/Users/tester/Movies/clip-a.mp4'), true);
  assert.equal(insensitive.paths.length, 1);
});

/* ------------------------------------------------------------------ */
/* 재연결 · 프로젝트 반영 여부 선택                                    */
/* ------------------------------------------------------------------ */

function missingSession() {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  return reopenProject({
    project: saved,
    projectFilePath: '/Users/tester/Desktop/moved/monta-demo/project.monta.json',
    exists: createMediaFileIndex([]),
  });
}

test('재연결: applyToProject=true면 프로젝트 레코드의 경로·상대경로를 갱신한다', () => {
  const session = missingSession();
  const newPath = '/Users/tester/Desktop/moved/monta-demo/media/new-clip-b.mp4';
  const updated = relinkInSession(session, {
    mediaId: 'm2',
    newPath,
    applyToProject: true,
    exists: createMediaFileIndex([newPath]),
  });

  const item = updated.items.find((i) => i.id === 'm2');
  assert.equal(item.status, REOPEN_STATUS.RESOLVED);
  assert.equal(item.resolvedFrom, RESOLVED_FROM.RELINKED);
  assert.equal(item.resolvedPath, newPath);
  assert.equal(item.relinked, true);
  assert.equal(item.displayStatus, MEDIA_PATH_DISPLAY_STATUS.RELINKED);
  assert.equal(item.decision.applyToProject, true);
  assert.equal(item.decision.relativePath, 'media/new-clip-b.mp4');
  assert.equal(item.decision.pathMode, MEDIA_PATH_MODES.RELATIVE);

  const projectMedia = updated.project.media.find((m) => m.id === 'm2');
  assert.equal(projectMedia.path, newPath);
  assert.equal(projectMedia.savedAbsolutePath, newPath);
  assert.equal(projectMedia.relativePath, 'media/new-clip-b.mp4');
  assert.equal(projectMedia.pathMode, MEDIA_PATH_MODES.RELATIVE);
  assert.equal(projectMedia.relativizable, true);
  assert.equal(projectMedia.relativeStatus, RELATIVE_STATUS.OK);
  assert.equal(updated.projectDirty, true);
  assert.deepEqual(updated.updatedMediaIds, ['m2']);
  assert.equal(updated.summary.relinked, 1);
  assert.equal(updated.summary.missing, 2);
  assert.equal(updated.missing.some((m) => m.id === 'm2'), false);
});

test('재연결: applyToProject=false면 세션 경로만 바꾸고 프로젝트는 유지한다', () => {
  const session = missingSession();
  const snapshot = structuredClone(session.project);
  const newPath = '/Users/tester/Desktop/moved/monta-demo/media/new-clip-b.mp4';
  const updated = relinkInSession(session, {
    mediaId: 'm2',
    newPath,
    applyToProject: false,
  });

  const item = updated.items.find((i) => i.id === 'm2');
  assert.equal(item.status, REOPEN_STATUS.RESOLVED);
  assert.equal(item.resolvedPath, newPath);
  assert.equal(item.savedAbsolutePath, '/Users/tester/Movies/monta-demo/media/clip-b.mp4');
  assert.equal(item.changed, true);
  assert.equal(item.decision.applyToProject, false);
  assert.equal(item.decision.relativePath, 'media/new-clip-b.mp4');

  assert.deepEqual(updated.project, snapshot);
  assert.equal(updated.projectDirty, false);
  assert.deepEqual(updated.updatedMediaIds, []);
  assert.equal(updated.missing.some((m) => m.id === 'm2'), false);
});

test('재연결: 다른 볼륨으로 재연결하면 상대경로 null + absolute 모드로 프로젝트에 반영한다', () => {
  const session = missingSession();
  const externalPath = '/Volumes/SSD/relinked/clip-a.mp4';
  const updated = relinkInSession(session, {
    mediaId: 'm1',
    newPath: externalPath,
    applyToProject: true,
  });

  const item = updated.items.find((i) => i.id === 'm1');
  assert.equal(item.decision.relativePath, null);
  assert.equal(item.decision.pathMode, MEDIA_PATH_MODES.ABSOLUTE);
  assert.equal(item.decision.relativizable, false);
  assert.equal(item.decision.relativeStatus, RELATIVE_STATUS.DIFFERENT_VOLUME);

  const projectMedia = updated.project.media.find((m) => m.id === 'm1');
  assert.equal(projectMedia.path, externalPath);
  assert.equal(projectMedia.relativePath, null);
  assert.equal(projectMedia.pathMode, MEDIA_PATH_MODES.ABSOLUTE);
  assert.equal(projectMedia.relativeStatus, RELATIVE_STATUS.DIFFERENT_VOLUME);
});

test('재연결: 상대경로로 새 경로를 넘기면 프로젝트 폴더 기준으로 해석한다', () => {
  const session = missingSession();
  const updated = relinkInSession(session, {
    mediaId: 'm3',
    newPath: 'assets/sound/bgm.wav',
    applyToProject: true,
  });
  const item = updated.items.find((i) => i.id === 'm3');
  assert.equal(
    item.resolvedPath,
    '/Users/tester/Desktop/moved/monta-demo/assets/sound/bgm.wav',
  );
  assert.equal(item.decision.relativePath, 'assets/sound/bgm.wav');
});

test('재연결: 알 수 없는 mediaId/빈 경로/존재하지 않는 새 경로는 오류 코드로 거부한다', () => {
  const session = missingSession();
  assert.throws(
    () => relinkInSession(session, { mediaId: 'nope', newPath: '/a.mp4' }),
    (error) => error.code === 'MEDIA_NOT_FOUND',
  );
  assert.throws(
    () => relinkInSession(session, { mediaId: 'm1', newPath: '  ' }),
    /newPath가 필요합니다/,
  );
  assert.throws(
    () =>
      relinkInSession(session, {
        mediaId: 'm1',
        newPath: '/not/here.mp4',
        exists: createMediaFileIndex([]),
      }),
    (error) => error.code === 'RELINK_PATH_NOT_FOUND',
  );
  assert.throws(() => relinkInSession(null, { mediaId: 'm1', newPath: '/a.mp4' }), /재개 세션이 필요합니다/);
});

test('재연결: 이전 세션과 프로젝트를 변경하지 않는다(불변 갱신)', () => {
  const session = missingSession();
  const sessionSnapshot = structuredClone(session);
  const updated = relinkInSession(session, {
    mediaId: 'm1',
    newPath: '/Users/tester/Desktop/moved/monta-demo/new-a.mp4',
    applyToProject: true,
  });
  assert.deepEqual(session, sessionSnapshot);
  assert.notEqual(updated, session);
  assert.notEqual(updated.project, session.project);
  assert.notEqual(updated.items, session.items);
});

test('finalizeReopenSession: 저장할 프로젝트와 변경 요약을 반환한다', () => {
  const session = missingSession();
  const updated = relinkInSession(session, {
    mediaId: 'm1',
    newPath: '/Users/tester/Desktop/moved/monta-demo/new-a.mp4',
    applyToProject: true,
  });
  const finalized = finalizeReopenSession(updated);
  assert.equal(finalized.projectChanged, true);
  assert.deepEqual(finalized.updatedMediaIds, ['m1']);
  assert.equal(finalized.project.media[0].relativePath, 'new-a.mp4');
  assert.equal(finalized.missing.length, 2);
  assert.equal(finalized.summary.relinked, 1);
  assert.throws(() => finalizeReopenSession(null), /재개 세션이 필요합니다/);
});

/* ------------------------------------------------------------------ */
/* 직렬화                                                              */
/* ------------------------------------------------------------------ */

test('직렬화: 세션 상태를 JSON 왕복하고 버전 불일치를 거부한다', () => {
  const session = missingSession();
  const updated = relinkInSession(session, {
    mediaId: 'm1',
    newPath: '/Users/tester/Desktop/moved/monta-demo/new-a.mp4',
    applyToProject: true,
  });
  const json = serializeMediaPathState(updated);
  const restored = deserializeMediaPathState(json);
  assert.equal(restored.version, MEDIA_PATH_STATE_VERSION);
  assert.deepEqual(restored, JSON.parse(JSON.stringify(updated)));

  assert.throws(
    () => deserializeMediaPathState({ version: 999 }),
    (error) => error.code === 'UNSUPPORTED_MEDIA_PATH_VERSION',
  );
  assert.throws(() => deserializeMediaPathState('{bad json'), SyntaxError);
  assert.throws(() => serializeMediaPathState(null), /직렬화할 상태가 필요합니다/);
});

/* ------------------------------------------------------------------ */
/* 레시피 (AI/CLI 호출)                                                */
/* ------------------------------------------------------------------ */

test('레시피 relative: API와 동일한 판정을 반환한다', () => {
  const recipe = {
    action: 'relative',
    projectFilePath: PROJECT_FILE,
    mediaPath: '/Users/tester/Movies/monta-demo/media/clip-b.mp4',
  };
  assert.deepEqual(
    runMediaPathRecipe(recipe),
    computeMediaRelativePath({
      projectFilePath: PROJECT_FILE,
      mediaPath: '/Users/tester/Movies/monta-demo/media/clip-b.mp4',
    }),
  );

  const diff = runMediaPathRecipe({
    action: 'relative',
    projectFilePath: PROJECT_FILE,
    mediaPath: '/Volumes/SSD/a.mp4',
  });
  assert.equal(diff.reason, RELATIVE_STATUS.DIFFERENT_VOLUME);
});

test('레시피 prepare-media / save-project: API와 동일하다', () => {
  const media = { id: 'm1', path: '/Users/tester/Movies/monta-demo/clip-a.mp4' };
  assert.deepEqual(
    runMediaPathRecipe({ action: 'prepare-media', media, projectFilePath: PROJECT_FILE }),
    prepareMediaForSave({ media, projectFilePath: PROJECT_FILE }),
  );

  const project = projectFixture();
  assert.deepEqual(
    runMediaPathRecipe({ action: 'save-project', project, projectFilePath: PROJECT_FILE }),
    buildSavedProject({ project, projectFilePath: PROJECT_FILE }),
  );
});

test('레시피 resolve-media / reopen: files 목록으로 같은 재개 판정을 호출한다', () => {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  const files = ['/Users/tester/Movies/monta-demo/media/clip-b.mp4'];
  const moved = '/Users/tester/Desktop/moved/monta-demo/project.monta.json';

  const viaRecipe = runMediaPathRecipe({
    action: 'reopen',
    project: saved,
    projectFilePath: moved,
    files,
  });
  const viaApi = reopenProject({
    project: saved,
    projectFilePath: moved,
    exists: createMediaFileIndex(files),
  });
  assert.deepEqual(viaRecipe, viaApi);
  assert.equal(viaRecipe.items.find((i) => i.id === 'm2').resolvedFrom, RESOLVED_FROM.ABSOLUTE_FALLBACK);

  const single = runMediaPathRecipe({
    action: 'resolve-media',
    item: saved.media[1],
    projectFilePath: moved,
    files: ['/Users/tester/Desktop/moved/monta-demo/media/clip-b.mp4'],
  });
  assert.equal(single.status, REOPEN_STATUS.RESOLVED);
  assert.equal(single.resolvedFrom, RESOLVED_FROM.RELATIVE);
});

test('레시피 relink: applyToProject 선택을 그대로 반영하고 verifyNewPath를 지원한다', () => {
  const saved = buildSavedProject({ project: projectFixture(), projectFilePath: PROJECT_FILE });
  const moved = '/Users/tester/Desktop/moved/monta-demo/project.monta.json';
  const newPath = '/Users/tester/Desktop/moved/monta-demo/new-clip.mp4';

  const notApplied = runMediaPathRecipe({
    action: 'relink',
    project: saved,
    projectFilePath: moved,
    files: [],
    mediaId: 'm1',
    newPath,
    applyToProject: false,
  });
  assert.equal(notApplied.items.find((i) => i.id === 'm1').decision.applyToProject, false);
  assert.equal(notApplied.projectDirty, false);
  assert.equal(notApplied.project.media[0].relativePath, 'clip-a.mp4');

  const applied = runMediaPathRecipe({
    action: 'relink',
    project: saved,
    projectFilePath: moved,
    files: [newPath],
    verifyNewPath: true,
    mediaId: 'm1',
    newPath,
    applyToProject: true,
  });
  assert.equal(applied.items.find((i) => i.id === 'm1').decision.applyToProject, true);
  assert.equal(applied.projectDirty, true);
  assert.equal(applied.project.media[0].relativePath, 'new-clip.mp4');

  assert.throws(
    () =>
      runMediaPathRecipe({
        action: 'relink',
        project: saved,
        projectFilePath: moved,
        files: [],
        verifyNewPath: true,
        mediaId: 'm1',
        newPath: '/missing.mp4',
      }),
    (error) => error.code === 'RELINK_PATH_NOT_FOUND',
  );
});

test('레시피 finalize 및 알 수 없는 액션 오류', () => {
  const session = missingSession();
  const finalized = runMediaPathRecipe({ action: 'finalize', session });
  assert.deepEqual(finalized, finalizeReopenSession(session));
  assert.throws(
    () => runMediaPathRecipe({ action: 'unknown' }),
    (error) => error.code === 'UNKNOWN_MEDIA_PATH_ACTION',
  );
  assert.throws(() => runMediaPathRecipe(null), /레시피 객체가 필요합니다/);
});

/* ------------------------------------------------------------------ */
/* export 이름 충돌 확인                                               */
/* ------------------------------------------------------------------ */

test('export 이름 충돌 확인: 기존 형제 모듈의 일반 이름과 겹치지 않는다', () => {
  const legacySiblingExports = new Set([
    'PLAN_VERSION',
    'CONSOLIDATE_MODES',
    'MEDIA_STATUS',
    'normalizePath',
    'classifyMedia',
    'resolveUniqueName',
    'resolveUniqueFolderName',
    'allocateUniqueNames',
    'computeEffectiveSegments',
    'createConsolidationPlan',
    'serializePlan',
    'deserializePlan',
    'runConsolidateRecipe',
    'STATE_VERSION',
    'basename',
    'extensionOf',
    'stemOf',
    'createRelinkState',
    'scoreCandidate',
    'rankCandidates',
    'addOfflineItem',
    'removeOfflineItem',
    'selectCandidate',
    'getSelectedCandidate',
    'applyFolderRule',
    'buildRelinkPlan',
    'applyRelinkPlan',
    'serializeState',
    'deserializeState',
    'ITEM_STATUS',
    'REASONS',
    'WARNINGS',
    'SCORE',
    'DISPLAY_STATUS',
    'normalizeHash',
    'dirnameOf',
    'basenameOf',
    'createOfflineItem',
    'matchItem',
    'getBlockedReason',
    'createUndoSnapshot',
    'undoRelink',
    'batchRelink',
    'relinkFolder',
    'buildRelinkView',
    'runRelinkRecipe',
  ]);
  const exportedNames = Object.keys(moduleExports);
  assert.equal(new Set(exportedNames).size, exportedNames.length);
  for (const name of exportedNames) {
    assert.equal(
      legacySiblingExports.has(name),
      false,
      `형제 모듈 export 이름과 충돌: ${name}`,
    );
  }
});
