import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES,
  FALLBACK_CATEGORY,
  normalizeKeyCombo,
  normalizeCategory,
  getCategory,
  normalizeShortcut,
  findDuplicateShortcuts,
  searchShortcuts,
  groupByCategory,
  buildShortcutHelpView,
  serializeShortcuts,
  deserializeShortcuts,
} from './shortcut-help-search-ui.mjs';

const SAMPLE = [
  { id: 'cut', name: '잘라내기', description: '선택 구간을 잘라냅니다', keys: 'cmd + x', category: '편집' },
  { id: 'split', name: '분할', description: '재생 헤드에서 클립 분할', keys: 'cmd+b', category: 'timeline' },
  { id: 'play', name: '재생/일시정지', description: '미리보기 재생 토글', keys: 'space', category: 'playback' },
  { id: 'save', name: '저장', description: '프로젝트 파일 저장 (Save)', keys: 'cmd+s', category: 'file' },
  { id: 'undo', name: '실행 취소', description: '마지막 편집 되돌리기', keys: 'shift+cmd+z', category: 'edit' },
  { id: 'mystery', name: '미분류 동작', description: '알 수 없는 분류 항목', keys: 'ctrl+alt+m', category: 'weird' },
];

test('normalizeKeyCombo: 수식키 순서 고정·별칭·대소문자 통일', () => {
  assert.equal(normalizeKeyCombo('shift + cmd + z'), 'Shift+Meta+Z');
  assert.equal(normalizeKeyCombo('CMD+SHIFT+Z'), 'Shift+Meta+Z');
  assert.equal(normalizeKeyCombo('command + option + control + return'), 'Ctrl+Alt+Meta+Enter');
  assert.equal(normalizeKeyCombo('⌘+⇧+⌥+⌃+a'), 'Ctrl+Alt+Shift+Meta+A');
  assert.equal(normalizeKeyCombo('alt+ctrl+shift+meta+f12'), 'Ctrl+Alt+Shift+Meta+F12');
  assert.equal(normalizeKeyCombo(['cmd', 'shift', 'z']), 'Shift+Meta+Z');
  assert.equal(normalizeKeyCombo('ctrl+space'), 'Ctrl+Space');
  assert.equal(normalizeKeyCombo('cmd+plus'), 'Meta++');
  assert.equal(normalizeKeyCombo('ctrl + +'), 'Ctrl++');
  assert.equal(normalizeKeyCombo('  '), '');
  assert.equal(normalizeKeyCombo(null), '');
  assert.equal(normalizeKeyCombo('   '), '');
});

test('normalizeKeyCombo: 중복 수식키 제거 및 키 별칭', () => {
  assert.equal(normalizeKeyCombo('ctrl+control+k'), 'Ctrl+K');
  assert.equal(normalizeKeyCombo('arrowleft'), 'ArrowLeft');
  assert.equal(normalizeKeyCombo('cmd+del'), 'Meta+Delete');
  assert.equal(normalizeKeyCombo('shift+esc'), 'Shift+Escape');
});

test('normalizeCategory / getCategory: 알 수 없는 분류 폴백', () => {
  assert.equal(normalizeCategory('edit'), 'edit');
  assert.equal(normalizeCategory('편집'), 'edit');
  assert.equal(normalizeCategory('PLAYBACK'), 'playback');
  assert.equal(normalizeCategory(''), 'other');
  assert.equal(normalizeCategory('unknown-cat'), 'other');
  assert.equal(normalizeCategory(undefined), FALLBACK_CATEGORY.id);
  assert.deepEqual(getCategory('timeline'), { id: 'timeline', label: '타임라인' });
  assert.deepEqual(getCategory('nope'), { ...FALLBACK_CATEGORY });
});

test('normalizeShortcut: 필드 정리와 기본값', () => {
  const shortcut = normalizeShortcut({ title: ' 테스트 ', desc: ' 설명 ', combo: 'cmd+k', category: '파일' }, 3);
  assert.deepEqual(shortcut, {
    id: 'shortcut-4',
    name: '테스트',
    description: '설명',
    keys: 'Meta+K',
    category: 'file',
  });
  assert.deepEqual(normalizeShortcut(null, 0), {
    id: 'shortcut-1',
    name: '',
    description: '',
    keys: '',
    category: 'other',
  });
});

test('findDuplicateShortcuts: 정규화 기준 중복 탐지', () => {
  const duplicates = findDuplicateShortcuts([
    { id: 'a', name: 'A', keys: 'cmd+shift+z', category: 'edit' },
    { id: 'b', name: 'B', keys: 'SHIFT + command + Z', category: 'playback' },
    { id: 'c', name: 'C', keys: 'cmd+s', category: 'file' },
    { id: 'd', name: 'D', keys: '', category: 'file' },
    { id: 'e', name: 'E', keys: '', category: 'file' },
  ]);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].combo, 'Shift+Meta+Z');
  assert.deepEqual(duplicates[0].shortcuts.map((s) => s.id), ['a', 'b']);
  assert.deepEqual(findDuplicateShortcuts([]), []);
});

test('searchShortcuts: 이름·설명 대소문자 무시 검색', () => {
  assert.deepEqual(searchShortcuts(SAMPLE, { query: '분할' }).map((s) => s.id), ['split']);
  assert.deepEqual(searchShortcuts(SAMPLE, { query: '일시정지' }).map((s) => s.id), ['play']);
  assert.deepEqual(searchShortcuts(SAMPLE, { query: '헤드' }).map((s) => s.id), ['split']);
  assert.deepEqual(searchShortcuts(SAMPLE, { query: 'SAVE' }).map((s) => s.id), ['save']);
  assert.deepEqual(searchShortcuts(SAMPLE, { query: 'save' }).map((s) => s.id), ['save']);
  assert.deepEqual(searchShortcuts(SAMPLE, { query: '  ' }).map((s) => s.id), SAMPLE.map((s) => s.id));
  assert.deepEqual(searchShortcuts(SAMPLE, {}).map((s) => s.id), SAMPLE.map((s) => s.id));
  assert.deepEqual(searchShortcuts(SAMPLE, { query: '없는검색어' }), []);
});

test('searchShortcuts: 검색어와 분류 필터 조합', () => {
  assert.deepEqual(
    searchShortcuts(SAMPLE, { query: '편집', category: 'edit' }).map((s) => s.id),
    ['undo'],
  );
  assert.deepEqual(
    searchShortcuts(SAMPLE, { query: '', category: '편집' }).map((s) => s.id),
    ['cut', 'undo'],
  );
  assert.deepEqual(
    searchShortcuts(SAMPLE, { query: '', category: 'playback' }).map((s) => s.id),
    ['play'],
  );
  assert.deepEqual(
    searchShortcuts(SAMPLE, { query: '저장', category: 'playback' }),
    [],
  );
});

test('searchShortcuts: 알 수 없는 분류 필터는 기타로 폴백', () => {
  assert.deepEqual(
    searchShortcuts(SAMPLE, { query: '', category: 'no-such-category' }).map((s) => s.id),
    ['mystery'],
  );
  assert.deepEqual(
    searchShortcuts(SAMPLE, { query: '', category: 'all' }).length,
    SAMPLE.length,
  );
});

test('groupByCategory: 분류 순서 고정·빈 그룹 제외', () => {
  const groups = groupByCategory(SAMPLE, {});
  assert.deepEqual(groups.map((g) => g.category.id), ['edit', 'playback', 'timeline', 'file', 'other']);
  assert.deepEqual(groups[0].shortcuts.map((s) => s.id), ['cut', 'undo']);
  assert.deepEqual(groups[4].category, { ...FALLBACK_CATEGORY });
  assert.deepEqual(groupByCategory(SAMPLE, { category: 'timeline' }).map((g) => g.category.id), ['timeline']);
  assert.deepEqual(groupByCategory(SAMPLE, { query: '없음' }), []);
  assert.equal(CATEGORIES.length, 4);
});

test('buildShortcutHelpView: 집계·그룹·중복 동시 제공', () => {
  const view = buildShortcutHelpView(SAMPLE, { query: '일시정지' });
  assert.equal(view.total, SAMPLE.length);
  assert.equal(view.matched, 1);
  assert.deepEqual(view.groups.map((g) => g.category.id), ['playback']);
  assert.equal(view.duplicates.length, 0);
});

test('직렬화 왕복 및 경계 처리', () => {
  const serialized = serializeShortcuts(SAMPLE);
  const restored = deserializeShortcuts(serialized);
  assert.deepEqual(restored.map((s) => s.keys), [
    'Meta+X', 'Meta+B', 'Space', 'Meta+S', 'Shift+Meta+Z', 'Ctrl+Alt+M',
  ]);
  assert.deepEqual(restored.map((s) => s.category), [
    'edit', 'timeline', 'playback', 'file', 'edit', 'other',
  ]);
  assert.deepEqual(deserializeShortcuts(serializeShortcuts(restored)), restored);
  assert.deepEqual(deserializeShortcuts(''), []);
  assert.deepEqual(deserializeShortcuts('{broken json'), []);
  assert.deepEqual(deserializeShortcuts('{"version":1}'), []);
  assert.deepEqual(deserializeShortcuts(serializeShortcuts([])), []);
  assert.deepEqual(deserializeShortcuts(JSON.stringify([{ name: '배열형', keys: 'cmd+q', category: 'file' }])), [
    { id: 'shortcut-1', name: '배열형', description: '', keys: 'Meta+Q', category: 'file' },
  ]);
});
