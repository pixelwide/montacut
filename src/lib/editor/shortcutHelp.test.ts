import { describe, expect, it } from 'vitest';
import { buildShortcutHelpEntries, buildShortcutHelpView, getShortcutHelpGroups } from './shortcutHelp';
import { resolveEffectiveKeymap } from './keymap';

describe('shortcut help overlay model', () => {
  it('lists every action plus the help shortcut with current effective keys', () => {
    const keymap = resolveEffectiveKeymap('fcp', {}, 'macos');
    const entries = buildShortcutHelpEntries(keymap, 'macos');
    expect(entries.length).toBeGreaterThanOrEqual(38);
    expect(entries.find((e) => e.id === 'ACT-11')?.keys).toBe('Cmd+B');
    expect(entries.find((e) => e.id === 'ACT-13')?.keys).toBe('B');
    expect(entries.find((e) => e.id === 'ACT-18')?.description).toContain('Delete');
    expect(entries.find((e) => e.id === 'HELP-OPEN')?.keys).toContain('Cmd+/');
    expect(entries.find((e) => e.id === 'ACT-31')?.keys).toBe('V');
    expect(entries.find((e) => e.id === 'ACT-31')?.description).toContain('비활성화');
    expect(entries.every((e) => e.keys.length > 0)).toBe(true);
  });

  it('filters by Korean/English query and category', () => {
    const keymap = resolveEffectiveKeymap('capcut', {}, 'macos');
    const split = buildShortcutHelpView(keymap, 'macos', { query: '분할' });
    expect(split.matched).toBeGreaterThan(0);
    expect(split.groups.some((g) => g.entries.some((e) => e.id === 'ACT-11'))).toBe(true);

    const english = buildShortcutHelpView(keymap, 'macos', { query: 'undo' });
    expect(english.groups.some((g) => g.entries.some((e) => e.id === 'ACT-26'))).toBe(true);

    const editOnly = buildShortcutHelpView(keymap, 'macos', { category: 'edit' });
    expect(editOnly.groups).toHaveLength(1);
    expect(editOnly.groups[0].id).toBe('edit');
    expect(editOnly.matched).toBeGreaterThan(5);

    const none = buildShortcutHelpView(keymap, 'macos', { query: '존재하지않는키워드' });
    expect(none.matched).toBe(0);
    expect(none.groups).toEqual([]);
  });

  it('adapts help key label to non-macOS hosts', () => {
    const keymap = resolveEffectiveKeymap('fcp', {}, 'windows');
    const entries = buildShortcutHelpEntries(keymap, 'windows');
    expect(entries.find((e) => e.id === 'ACT-11')?.keys).toBe('Ctrl+B');
    expect(entries.find((e) => e.id === 'HELP-OPEN')?.keys).toBe('? / Ctrl+/');
  });

  it('renders only Korean copy when Korean is selected', () => {
    const keymap = resolveEffectiveKeymap('fcp', {}, 'macos');
    const entries = buildShortcutHelpEntries(keymap, 'macos', 'ko');
    const first = entries.find((e) => e.id === 'ACT-01');
    expect(first?.label).toBe('재생 / 일시정지');
    expect(first?.description).toBe('재생하거나 일시정지합니다');
    expect(first?.description).not.toContain('Transport');
    expect(entries.find((e) => e.id === 'HELP-OPEN')?.label).toBe('단축키 도움말 열기');
    expect(getShortcutHelpGroups('ko').map((g) => g.label)).toEqual([
      '재생 · 탐색',
      '컷 · 트림',
      '타임라인 · 비교',
      '파일 · 실행 취소',
      '기타',
    ]);
  });

  it('renders only English copy when English is selected', () => {
    const keymap = resolveEffectiveKeymap('fcp', {}, 'macos');
    const entries = buildShortcutHelpEntries(keymap, 'macos', 'en');
    const first = entries.find((e) => e.id === 'ACT-01');
    expect(first?.label).toBe('Play / Pause');
    expect(first?.description).toBe('Play or pause playback');
    expect(entries.find((e) => e.id === 'HELP-OPEN')?.label).toBe('Open Shortcut Help');
    expect(entries.find((e) => e.id === 'ACT-31')?.keys).toBe('V');
    expect(entries.find((e) => e.id === 'ACT-31')?.description).toBe(
      'Disable or enable the selected clip (V)'
    );
    const hangul = /[\uac00-\ud7a3]/;
    expect(entries.every((e) => !hangul.test(e.label) && !hangul.test(e.description) && !hangul.test(e.groupLabel))).toBe(
      true
    );
    expect(getShortcutHelpGroups('en').map((g) => g.label)).toEqual([
      'Playback · Navigation',
      'Cut · Trim',
      'Timeline · Compare',
      'File · Undo',
      'Other',
    ]);
  });

  it('localizes unassigned key labels and filters English categories', () => {
    const keymap = resolveEffectiveKeymap('fcp', { 'ACT-24': null }, 'macos');
    const ko = buildShortcutHelpEntries(keymap, 'macos', 'ko');
    const en = buildShortcutHelpEntries(keymap, 'macos', 'en');
    expect(ko.find((e) => e.id === 'ACT-24')?.keys).toBe('미할당');
    expect(en.find((e) => e.id === 'ACT-24')?.keys).toBe('Unassigned');
    const editOnly = buildShortcutHelpView(keymap, 'macos', {
      category: 'edit',
      language: 'en',
      query: 'razor',
    });
    expect(editOnly.groups).toHaveLength(1);
    expect(editOnly.groups[0].entries.some((e) => e.id === 'ACT-13')).toBe(true);
  });
});
