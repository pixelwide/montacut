import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as ui from '../src/modules/empty-project-import-cta/index.mjs';
import {
  ImportCtaError,
  UnsupportedPlatformError,
  MAC_ONLY_FEATURES,
  PLATFORM_RULES,
  SUPPORTED_PLATFORMS,
  createPlatformAdapter,
  getPlatformAdapter,
  MEDIA_KINDS,
  SUPPORTED_FORMATS,
  ACCEPT_ATTRIBUTE,
  SUPPORTED_FORMAT_HINT,
  getExtension,
  classifyFile,
  classifyFiles,
  DROP_ROLES,
  DROP_TARGET_RULES,
  DROP_TARGET_NONE,
  resolveDropTarget,
  STATE_VERSION,
  SCREEN_STATES,
  SCREEN_STATE_VALUES,
  validateImportCtaState,
  createInitialState,
  reduceImportCta,
  isDropHighlighted,
  handlePlaybackClick,
  buildImportCtaViewModel,
  serializeImportCtaState,
  deserializeImportCtaState,
} from '../src/modules/empty-project-import-cta/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = join(HERE, '..', 'src', 'modules', 'empty-project-import-cta');

const errCode = (code) => (error) => error instanceof ImportCtaError && error.code === code;

function dropzoneTarget() {
  return resolveDropTarget({ x: 50, y: 50 }, [
    {
      id: 'empty-import-dropzone',
      role: DROP_ROLES.IMPORT_DROPZONE,
      rect: { x: 0, y: 0, width: 100, height: 100 },
    },
  ]);
}

function file(name, path = null) {
  return path === null ? { name } : { name, path };
}

function importingState(files = [file('clip.mp4')]) {
  const initial = createInitialState();
  return reduceImportCta(initial, {
    type: 'select-files',
    files,
  }).state;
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
  assert.equal(adapter.pickerLabel, '파일 선택');
  assert.equal(adapter.filePickerShortcutDisplay, '⌘O');
  assert.equal(adapter.formatShortcut('Mod+Shift+O'), '⌘⇧O');
  assert.equal(adapter.filePickerShortcut, 'Mod+O');

  assert.ok(MAC_ONLY_FEATURES.length >= 3);
  for (const feature of MAC_ONLY_FEATURES) {
    assert.ok(feature.id && feature.label && feature.detail);
  }
  assert.equal(getPlatformAdapter('darwin'), adapter);
});

test('플랫폼: 지원하지 않는 플랫폼은 UnsupportedPlatformError로 거부한다', () => {
  assert.throws(
    () => createPlatformAdapter('win32'),
    (error) =>
      error instanceof UnsupportedPlatformError &&
      error instanceof ImportCtaError &&
      error.code === 'UNSUPPORTED_PLATFORM',
  );
  assert.throws(() => getPlatformAdapter('linux'), errCode('UNSUPPORTED_PLATFORM'));
});

test('플랫폼: 경로 정규화는 맥 규칙(NFC·대소문자 무시·슬래시 통일)을 따른다', () => {
  const adapter = getPlatformAdapter();
  assert.equal(adapter.normalizePath('C:\\Media\\\\Clip.MP4'), 'C:/Media/Clip.MP4');
  assert.equal(adapter.normalizePath('/Users/me/Movies/clip.mp4/'), '/Users/me/Movies/clip.mp4');
  assert.equal(adapter.normalizePath('/'), '/');
  assert.equal(adapter.normalizePath('/Users/me/e\u0301.mp4'), '/Users/me/\u00e9.mp4');
  assert.equal(adapter.pathKey('/Users/me/Clip.MP4'), '/users/me/clip.mp4');
  assert.equal(adapter.pathKey('/Users/me/e\u0301.mp4'), adapter.pathKey('/Users/me/\u00e9.mp4'));
  assert.throws(() => adapter.normalizePath(''), errCode('INVALID_INPUT'));
  assert.throws(() => adapter.pathKey('   '), errCode('INVALID_INPUT'));
});

// --- 지원 형식 ---

test('형식: 지원 형식 목록·accept 속성·짧은 안내 문구가 일관된다', () => {
  assert.deepEqual([...SUPPORTED_FORMATS.video], ['mp4', 'mov', 'mkv', 'webm', 'avi']);
  assert.deepEqual([...SUPPORTED_FORMATS.audio], ['wav', 'mp3', 'm4a']);
  assert.equal(
    ACCEPT_ATTRIBUTE,
    '.mp4,.mov,.mkv,.webm,.avi,.wav,.mp3,.m4a',
  );
  for (const ext of [...SUPPORTED_FORMATS.video, ...SUPPORTED_FORMATS.audio]) {
    assert.ok(ACCEPT_ATTRIBUTE.includes(`.${ext}`));
    assert.ok(SUPPORTED_FORMAT_HINT.toLowerCase().includes(ext));
  }
  assert.ok(SUPPORTED_FORMAT_HINT.length <= 48, '지원 형식 안내는 한 줄로 짧아야 한다');
  assert.ok(!SUPPORTED_FORMAT_HINT.includes('.'), '확장자 점 없이 짧게 표기한다');
});

test('형식: 확장자 추출과 파일 분류(영상·오디오·미지원)를 처리한다', () => {
  assert.equal(getExtension('clip.MP4'), 'mp4');
  assert.equal(getExtension('/a/b\\c.mov'), 'mov');
  assert.equal(getExtension('noext'), '');
  assert.equal(getExtension('.hidden'), '');
  assert.throws(() => getExtension(''), errCode('INVALID_INPUT'));

  const video = classifyFile({ name: 'clip.MP4', path: '/tmp/clip.MP4' });
  assert.deepEqual(video, {
    supported: true,
    name: 'clip.MP4',
    path: '/tmp/clip.MP4',
    kind: MEDIA_KINDS.VIDEO,
    extension: 'mp4',
  });

  const audio = classifyFile({ path: '/tmp/song.m4a' });
  assert.equal(audio.supported, true);
  assert.equal(audio.name, 'song.m4a');
  assert.equal(audio.kind, MEDIA_KINDS.AUDIO);

  const unsupported = classifyFile({ name: 'notes.txt' });
  assert.equal(unsupported.supported, false);
  assert.equal(unsupported.reason, 'unsupported-format');
  assert.equal(unsupported.kind, null);

  assert.throws(() => classifyFile({}), errCode('INVALID_INPUT'));
  assert.throws(() => classifyFile(null), errCode('INVALID_INPUT'));
});

test('형식: classifyFiles는 지원/미지원을 나누고 같은 경로 중복을 제거한다', () => {
  const result = classifyFiles([
    { name: 'clip.mp4', path: '/Media/Clip.MP4' },
    { name: 'clip.mp4', path: '/media/clip.mp4' },
    { name: 'song.wav', path: '/Media/song.wav' },
    { name: 'notes.txt', path: '/Media/notes.txt' },
  ]);
  assert.equal(result.accepted.length, 2);
  assert.deepEqual(result.accepted.map((f) => f.name), ['clip.mp4', 'song.wav']);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].name, 'notes.txt');
  assert.equal(result.rejected[0].reason, 'unsupported-format');
  assert.deepEqual(result.duplicates, ['clip.mp4']);
  assert.throws(() => classifyFiles('nope'), errCode('INVALID_INPUT'));
});

// --- 드롭 대상 판정 ---

test('드롭 대상: 명시적 영역 판정으로 import-dropzone을 찾고 재생을 시작하지 않는다', () => {
  const regions = [
    {
      id: 'preview-surface',
      role: DROP_ROLES.PREVIEW,
      rect: { x: 0, y: 0, width: 100, height: 100 },
    },
    {
      id: 'empty-import-dropzone',
      role: DROP_ROLES.IMPORT_DROPZONE,
      rect: { x: 10, y: 10, width: 60, height: 60 },
    },
  ];
  const target = resolveDropTarget({ x: 20, y: 20 }, regions);
  assert.equal(target.targetId, 'empty-import-dropzone');
  assert.equal(target.role, DROP_ROLES.IMPORT_DROPZONE);
  assert.equal(target.acceptsFiles, true);
  assert.equal(target.action, 'import');
  assert.equal(target.highlight, true);
  assert.equal(target.startsPlayback, false);
});

test('드롭 대상: 겹치는 영역은 마지막(상위 z-order)이 이기고 바깥은 none이다', () => {
  const regions = [
    {
      id: 'top-dropzone',
      role: DROP_ROLES.IMPORT_DROPZONE,
      rect: { x: 0, y: 0, width: 100, height: 100 },
    },
    {
      id: 'play-button',
      role: DROP_ROLES.PLAY_BUTTON,
      rect: { x: 40, y: 40, width: 20, height: 20 },
    },
  ];
  const playArea = resolveDropTarget({ x: 50, y: 50 }, regions);
  assert.equal(playArea.targetId, 'play-button');
  assert.equal(playArea.action, 'import');
  assert.equal(playArea.startsPlayback, false);

  const outside = resolveDropTarget({ x: 500, y: 500 }, regions);
  assert.deepEqual(outside, { ...DROP_TARGET_NONE });
  assert.equal(outside.role, DROP_ROLES.NONE);
  assert.equal(outside.startsPlayback, false);
});

test('드롭 대상: 모든 드롭 역할은 파일을 받고 재생을 시작하지 않는다', () => {
  for (const [role, rule] of Object.entries(DROP_TARGET_RULES)) {
    assert.equal(rule.acceptsFiles, true, role);
    assert.equal(rule.action, 'import', role);
    assert.equal(rule.startsPlayback, false, role);
  }
  assert.throws(() => resolveDropTarget({ x: 'a', y: 1 }, []), errCode('INVALID_INPUT'));
  assert.throws(() => resolveDropTarget({ x: 1, y: 1 }, 'nope'), errCode('INVALID_INPUT'));
  assert.throws(
    () =>
      resolveDropTarget({ x: 1, y: 1 }, [
        { id: 'a', role: 'unknown', rect: { x: 0, y: 0, width: 1, height: 1 } },
      ]),
    errCode('INVALID_INPUT'),
  );
  assert.throws(
    () =>
      resolveDropTarget({ x: 1, y: 1 }, [
        { id: 'a', role: DROP_ROLES.TIMELINE, rect: { x: 0, y: 0, width: 0, height: 1 } },
      ]),
    errCode('INVALID_INPUT'),
  );
  assert.throws(
    () =>
      resolveDropTarget({ x: 1, y: 1 }, [
        { id: 'a', role: DROP_ROLES.TIMELINE, rect: { x: 0, y: 0, width: 1, height: 1 } },
        { id: 'a', role: DROP_ROLES.PREVIEW, rect: { x: 0, y: 0, width: 1, height: 1 } },
      ]),
    errCode('INVALID_INPUT'),
  );
});

// --- 초기 화면 상태와 뷰 모델 ---

test('초기 상태: 빈 프로젝트는 드롭존과 파일 선택 CTA가 한눈에 보인다', () => {
  const state = createInitialState();
  assert.equal(state.version, STATE_VERSION);
  assert.equal(state.screen, SCREEN_STATES.EMPTY);
  assert.equal(state.hasMedia, false);
  assert.equal(state.suppressNextPlaybackClick, false);
  assert.deepEqual(SCREEN_STATE_VALUES, ['empty', 'importing', 'timeline']);

  const model = buildImportCtaViewModel(state);
  assert.equal(model.screen, 'empty');
  assert.equal(model.dropHighlighted, false);
  assert.equal(model.dropStartsPlayback, false);
  assert.equal(model.dropzone.visible, true);
  assert.equal(model.dropzone.highlighted, false);
  assert.equal(model.dropzone.startsPlayback, false);
  assert.equal(model.dropzone.hint, SUPPORTED_FORMAT_HINT);
  assert.equal(model.dropzone.accept, ACCEPT_ATTRIBUTE);
  assert.ok(model.dropzone.title.length > 0);
  assert.equal(model.filePickerCta.visible, true);
  assert.equal(model.filePickerCta.label, '파일 선택');
  assert.equal(model.filePickerCta.shortcut, '⌘O');
  assert.equal(model.filePickerCta.ariaLabel, '파일 선택 (⌘O)');
  assert.equal(model.importing.visible, false);
  assert.equal(model.timeline.visible, false);
  assert.equal(model.playButtonEnabled, false);
  assert.equal(model.platform.id, 'darwin');
  assert.equal(model.platform.baseline, true);
});

test('초기 상태: 미디어가 있는 프로젝트는 타임라인 화면으로 시작한다', () => {
  const state = createInitialState({ hasMedia: true });
  assert.equal(state.screen, SCREEN_STATES.TIMELINE);
  const model = buildImportCtaViewModel(state);
  assert.equal(model.dropzone.visible, false);
  assert.equal(model.filePickerCta.visible, false);
  assert.equal(model.timeline.visible, true);
  assert.equal(model.playButtonEnabled, true);
  assert.throws(() => createInitialState({ hasMedia: 'yes' }), errCode('INVALID_INPUT'));
});

// --- 드래그 강조 ---

test('드래그 강조: 중첩 dragenter/dragleave 깊이를 세어 깜빡임 없이 유지한다', () => {
  const target = dropzoneTarget();
  const initial = createInitialState();

  const enter1 = reduceImportCta(initial, { type: 'drag-enter', target });
  assert.equal(enter1.state.dragDepth, 1);
  assert.equal(isDropHighlighted(enter1.state), true);
  assert.equal(buildImportCtaViewModel(enter1.state).dropHighlighted, true);
  assert.equal(initial.dragDepth, 0, '입력 상태 불변');

  const enter2 = reduceImportCta(enter1.state, { type: 'drag-enter', target });
  assert.equal(enter2.state.dragDepth, 2);

  const leave1 = reduceImportCta(enter2.state, { type: 'drag-leave' });
  assert.equal(leave1.state.dragDepth, 1);
  assert.equal(isDropHighlighted(leave1.state), true);

  const leave2 = reduceImportCta(leave1.state, { type: 'drag-leave' });
  assert.equal(leave2.state.dragDepth, 0);
  assert.equal(leave2.state.hoverTarget, null);
  assert.equal(isDropHighlighted(leave2.state), false);

  const leaveExtra = reduceImportCta(leave2.state, { type: 'drag-leave' });
  assert.equal(leaveExtra.state, leave2.state, '이미 0이면 같은 상태 반환');
});

test('드래그 강조: dragover만 와도 강조되고 파일 비수용 대상은 강조하지 않는다', () => {
  const target = dropzoneTarget();
  const over = reduceImportCta(createInitialState(), { type: 'drag-over', target });
  assert.equal(over.state.dragDepth, 1);
  assert.equal(isDropHighlighted(over.state), true);

  const nonAccepting = {
    targetId: 'status-bar',
    role: DROP_ROLES.TIMELINE,
    acceptsFiles: false,
    action: 'none',
    highlight: false,
    startsPlayback: false,
  };
  const entered = reduceImportCta(createInitialState(), {
    type: 'drag-enter',
    target: nonAccepting,
  });
  assert.equal(entered.state.dragDepth, 1);
  assert.equal(entered.state.hoverTarget, null);
  assert.equal(isDropHighlighted(entered.state), false);
});

test('드래그 강조: 가져오기 중에는 드래그 이벤트를 무시한다', () => {
  const state = importingState();
  const result = reduceImportCta(state, { type: 'drag-enter', target: dropzoneTarget() });
  assert.equal(result.state, state);
  assert.deepEqual(result.effects, []);
});

// --- 드롭과 재생 구분 ---

test('드롭: 지원 파일 드롭은 가져오기 효과만 내고 재생 효과를 내지 않는다', () => {
  const initial = createInitialState();
  const target = dropzoneTarget();
  const result = reduceImportCta(initial, {
    type: 'drop',
    target,
    files: [{ name: 'clip.mp4', path: '/Media/clip.mp4' }, { name: 'notes.txt' }],
  });

  assert.equal(result.state.screen, SCREEN_STATES.IMPORTING);
  assert.equal(result.state.pendingFiles.length, 1);
  assert.equal(result.state.pendingFiles[0].kind, MEDIA_KINDS.VIDEO);
  assert.equal(result.state.rejectedFiles.length, 1);
  assert.equal(result.state.error, null);
  assert.equal(result.state.dragDepth, 0);
  assert.equal(result.state.hoverTarget, null);
  assert.equal(result.state.suppressNextPlaybackClick, true);
  assert.equal(result.effects.length, 1);
  assert.deepEqual(result.effects[0], {
    type: 'import-files',
    source: 'drop',
    files: result.state.pendingFiles,
    targetId: 'empty-import-dropzone',
    startsPlayback: false,
  });
  assert.ok(result.effects.every((effect) => effect.type !== 'play'));
});

test('드롭: 드롭 직후 클릭은 재생으로 오인하지 않고 다음 클릭만 재생한다', () => {
  const drop = reduceImportCta(createInitialState(), {
    type: 'drop',
    target: dropzoneTarget(),
    files: [file('clip.mp4')],
  });
  const afterDropClick = handlePlaybackClick(drop.state);
  assert.equal(afterDropClick.play, false);
  assert.equal(afterDropClick.state.suppressNextPlaybackClick, false);

  const completed = reduceImportCta(afterDropClick.state, {
    type: 'import-complete',
    imported: [{ name: 'clip.mp4' }],
  });
  const realClick = handlePlaybackClick(completed.state);
  assert.equal(realClick.play, true);
  assert.equal(realClick.state, completed.state);
});

test('드롭: 미지원 파일만 있으면 빈 화면을 유지하고 오류를 표시한다', () => {
  const result = reduceImportCta(createInitialState(), {
    type: 'drop',
    target: dropzoneTarget(),
    files: [{ name: 'notes.txt' }, { name: 'image.png' }],
  });
  assert.equal(result.state.screen, SCREEN_STATES.EMPTY);
  assert.equal(result.state.error.code, 'NO_SUPPORTED_FILES');
  assert.equal(result.state.rejectedFiles.length, 2);
  assert.deepEqual(result.effects, []);
  const model = buildImportCtaViewModel(result.state);
  assert.equal(model.dropzone.visible, true);
  assert.equal(model.error.code, 'NO_SUPPORTED_FILES');
  assert.equal(model.rejected.count, 2);
});

test('드롭: 파일을 받지 않는 대상이나 빈 드롭은 가져오지 않고 강조만 해제한다', () => {
  const nonAccepting = {
    targetId: 'preview-chrome',
    role: DROP_ROLES.PREVIEW,
    acceptsFiles: false,
    action: 'none',
    highlight: false,
    startsPlayback: false,
  };
  const entered = reduceImportCta(createInitialState(), {
    type: 'drag-enter',
    target: dropzoneTarget(),
  }).state;
  const dropped = reduceImportCta(entered, {
    type: 'drop',
    target: nonAccepting,
    files: [file('clip.mp4')],
  });
  assert.equal(dropped.state.screen, SCREEN_STATES.EMPTY);
  assert.equal(dropped.state.dragDepth, 0);
  assert.equal(dropped.state.hoverTarget, null);
  assert.equal(dropped.state.suppressNextPlaybackClick, true);
  assert.deepEqual(dropped.effects, []);

  const emptyDrop = reduceImportCta(createInitialState(), {
    type: 'drop',
    target: dropzoneTarget(),
    files: [],
  });
  assert.equal(emptyDrop.state.screen, SCREEN_STATES.EMPTY);
  assert.equal(emptyDrop.state.error, null);
  assert.deepEqual(emptyDrop.effects, []);
});

test('드롭: 미리보기·재생 버튼 위에 놓아도 재생이 아니라 가져오기로 판정한다', () => {
  const regions = [
    {
      id: 'preview',
      role: DROP_ROLES.PREVIEW,
      rect: { x: 0, y: 0, width: 300, height: 200 },
    },
    {
      id: 'play',
      role: DROP_ROLES.PLAY_BUTTON,
      rect: { x: 120, y: 80, width: 40, height: 40 },
    },
  ];
  for (const point of [{ x: 10, y: 10 }, { x: 130, y: 90 }]) {
    const target = resolveDropTarget(point, regions);
    const result = reduceImportCta(createInitialState(), {
      type: 'drop',
      target,
      files: [file('clip.mov')],
    });
    assert.equal(target.startsPlayback, false);
    assert.equal(result.state.screen, SCREEN_STATES.IMPORTING);
    assert.equal(result.effects[0].type, 'import-files');
    assert.equal(result.effects[0].startsPlayback, false);
    assert.ok(result.effects.every((effect) => effect.type !== 'play'));
  }
});

test('드롭: 같은 파일 중복은 한 번만 가져오고 가져오기 중 드롭은 무시한다', () => {
  const result = reduceImportCta(createInitialState(), {
    type: 'drop',
    target: dropzoneTarget(),
    files: [
      { name: 'clip.mp4', path: '/Media/Clip.mp4' },
      { name: 'clip.mp4', path: '/media/clip.mp4' },
    ],
  });
  assert.equal(result.state.pendingFiles.length, 1);

  const again = reduceImportCta(result.state, {
    type: 'drop',
    target: dropzoneTarget(),
    files: [file('other.mp4')],
  });
  assert.equal(again.state, result.state);
  assert.deepEqual(again.effects, []);
});

// --- 파일 선택 CTA ---

test('파일 선택: CTA 선택은 picker 출처의 가져오기 효과를 낸다', () => {
  const result = reduceImportCta(createInitialState(), {
    type: 'select-files',
    files: [file('voice.wav', '/Media/voice.wav')],
  });
  assert.equal(result.state.screen, SCREEN_STATES.IMPORTING);
  assert.equal(result.state.pendingFiles.length, 1);
  assert.equal(result.state.pendingFiles[0].kind, MEDIA_KINDS.AUDIO);
  assert.equal(result.state.suppressNextPlaybackClick, false);
  assert.deepEqual(result.effects[0], {
    type: 'import-files',
    source: 'picker',
    files: result.state.pendingFiles,
    targetId: null,
    startsPlayback: false,
  });
  const model = buildImportCtaViewModel(result.state);
  assert.equal(model.importing.visible, true);
  assert.equal(model.importing.fileCount, 1);
  assert.equal(model.dropzone.visible, false);
});

test('파일 선택: 빈 선택은 상태를 유지하고 가져오기 중 선택은 무시한다', () => {
  const initial = createInitialState();
  const empty = reduceImportCta(initial, { type: 'select-files', files: [] });
  assert.equal(empty.state, initial);
  assert.deepEqual(empty.effects, []);

  const state = importingState();
  const ignored = reduceImportCta(state, {
    type: 'select-files',
    files: [file('other.mp3')],
  });
  assert.equal(ignored.state, state);
  assert.deepEqual(ignored.effects, []);
});

// --- 가져오기 완료 → 타임라인 전환 ---

test('완료: 가져오기 완료 시 타임라인으로 전환하고 포커스 효과를 낸다', () => {
  const state = importingState([file('a.mp4'), file('b.mp3')]);
  const result = reduceImportCta(state, {
    type: 'import-complete',
    imported: [{ name: 'a.mp4' }, { name: 'b.mp3' }],
  });
  assert.equal(result.state.screen, SCREEN_STATES.TIMELINE);
  assert.equal(result.state.hasMedia, true);
  assert.equal(result.state.importedCount, 2);
  assert.equal(result.state.pendingFiles.length, 0);
  assert.equal(result.state.error, null);
  assert.equal(result.state.suppressNextPlaybackClick, false);
  assert.deepEqual(result.effects, [
    { type: 'show-timeline', importedCount: 2, reason: 'import-complete' },
  ]);

  const model = buildImportCtaViewModel(result.state);
  assert.equal(model.timeline.visible, true);
  assert.equal(model.timeline.importedCount, 2);
  assert.equal(model.dropzone.visible, false);
  assert.equal(model.importing.visible, false);
  assert.equal(model.playButtonEnabled, true);
});

test('완료: 잘못된 전이와 빈 완료 목록은 거부한다', () => {
  assert.throws(
    () =>
      reduceImportCta(createInitialState(), {
        type: 'import-complete',
        imported: [{ name: 'a.mp4' }],
      }),
    errCode('INVALID_TRANSITION'),
  );
  assert.throws(
    () => reduceImportCta(importingState(), { type: 'import-complete', imported: [] }),
    errCode('INVALID_INPUT'),
  );
});

test('실패·취소: 빈 프로젝트로 돌아가고 오류/효과를 남긴다', () => {
  const state = importingState();
  const failed = reduceImportCta(state, {
    type: 'import-failed',
    code: 'DECODE_FAILED',
    message: '파일을 읽지 못했습니다.',
  });
  assert.equal(failed.state.screen, SCREEN_STATES.EMPTY);
  assert.deepEqual(failed.state.error, {
    code: 'DECODE_FAILED',
    message: '파일을 읽지 못했습니다.',
  });
  assert.equal(failed.state.pendingFiles.length, 0);
  assert.deepEqual(failed.effects, [
    { type: 'import-failed', code: 'DECODE_FAILED', message: '파일을 읽지 못했습니다.' },
  ]);

  const withMedia = createInitialState({ hasMedia: true });
  const started = reduceImportCta(withMedia, {
    type: 'select-files',
    files: [file('extra.mp4')],
  }).state;
  const failedAgain = reduceImportCta(started, { type: 'import-failed' });
  assert.equal(failedAgain.state.screen, SCREEN_STATES.TIMELINE);
  assert.equal(failedAgain.state.error.code, 'IMPORT_FAILED');

  const cancelled = reduceImportCta(state, { type: 'cancel-import' });
  assert.equal(cancelled.state.screen, SCREEN_STATES.EMPTY);
  assert.equal(cancelled.state.error, null);
  assert.deepEqual(cancelled.effects, [{ type: 'cancel-import' }]);

  assert.throws(
    () => reduceImportCta(createInitialState(), { type: 'cancel-import' }),
    errCode('INVALID_TRANSITION'),
  );
  assert.throws(
    () => reduceImportCta(createInitialState(), { type: 'import-failed' }),
    errCode('INVALID_TRANSITION'),
  );
});

test('리셋·잘못된 이벤트: 초기 상태로 복귀하고 알 수 없는 이벤트는 거부한다', () => {
  const state = importingState();
  const reset = reduceImportCta(state, { type: 'reset' });
  assert.equal(reset.state.screen, SCREEN_STATES.EMPTY);
  assert.equal(reset.state.hasMedia, false);
  assert.deepEqual(reset.effects, []);

  const resetWithMedia = reduceImportCta(state, { type: 'reset', hasMedia: true });
  assert.equal(resetWithMedia.state.screen, SCREEN_STATES.TIMELINE);

  assert.throws(
    () => reduceImportCta(createInitialState(), { type: 'unknown-event' }),
    errCode('INVALID_EVENT'),
  );
  assert.throws(() => reduceImportCta(createInitialState(), {}), errCode('INVALID_EVENT'));
  assert.throws(
    () => reduceImportCta(createInitialState(), { type: 'drop', target: dropzoneTarget() }),
    errCode('INVALID_INPUT'),
  );
});

// --- 직렬화 ---

test('직렬화: 상태 JSON 왕복과 손상된 상태 거부', () => {
  const states = [
    createInitialState(),
    importingState([file('clip.mp4', '/Media/clip.mp4')]),
    reduceImportCta(importingState(), {
      type: 'import-complete',
      imported: [{ name: 'clip.mp4' }],
    }).state,
  ];
  for (const state of states) {
    const json = serializeImportCtaState(state);
    assert.deepEqual(deserializeImportCtaState(json), state);
  }

  assert.throws(() => deserializeImportCtaState('not json'), errCode('INVALID_SERIALIZATION'));
  assert.throws(() => deserializeImportCtaState(123), errCode('INVALID_SERIALIZATION'));
  assert.throws(
    () => deserializeImportCtaState(JSON.stringify({ ...createInitialState(), version: 2 })),
    errCode('INVALID_SERIALIZATION'),
  );
  assert.throws(
    () =>
      deserializeImportCtaState(
        JSON.stringify({ ...createInitialState(), screen: SCREEN_STATES.TIMELINE }),
      ),
    errCode('INVALID_SERIALIZATION'),
  );
  assert.throws(
    () =>
      deserializeImportCtaState(
        JSON.stringify({ ...createInitialState(), pendingFiles: [file('clip.mp4')] }),
      ),
    errCode('INVALID_SERIALIZATION'),
  );
  assert.throws(
    () =>
      deserializeImportCtaState(
        JSON.stringify({ ...createInitialState(), suppressNextPlaybackClick: 'yes' }),
      ),
    errCode('INVALID_SERIALIZATION'),
  );
  assert.throws(
    () => validateImportCtaState({ ...createInitialState(), screen: 'importing' }),
    errCode('INVALID_INPUT'),
  );
});

// --- export 이름 충돌 ---

test('export 이름 충돌 없음: 모듈 공개 이름이 중복되지 않고 배럴에 모두 노출된다', () => {
  const moduleFiles = readdirSync(MODULE_DIR)
    .filter((name) => name.endsWith('.mjs') && name !== 'index.mjs')
    .sort();
  assert.ok(moduleFiles.length >= 5);

  const exportNames = [];
  for (const fileName of moduleFiles) {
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
    for (const part of block[1].split(',')) {
      const name = part.trim();
      if (name) barrelNames.push(name);
    }
  }
  assert.equal(new Set(barrelNames).size, barrelNames.length);
  assert.deepEqual([...barrelNames].sort(), [...exportNames].sort());
  assert.deepEqual(Object.keys(ui).sort(), [...exportNames].sort());
});
