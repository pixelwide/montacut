import { ACTION_CATALOG, type ActionId, type KeyBinding } from './keymapPresets';
import { formatBindingBadge } from './keymap';
import type { HostOs } from './hostPlatform';

export type ShortcutHelpGroupId = 'playback' | 'edit' | 'timeline' | 'file' | 'other';

export interface ShortcutHelpEntry {
  id: string;
  actionId: string;
  label: string;
  description: string;
  keys: string;
  group: ShortcutHelpGroupId;
  groupLabel: string;
}

export interface ShortcutHelpGroup {
  id: ShortcutHelpGroupId;
  label: string;
  entries: ShortcutHelpEntry[];
}

export interface ShortcutHelpView {
  total: number;
  matched: number;
  groups: ShortcutHelpGroup[];
}

export const SHORTCUT_HELP_GROUPS: ReadonlyArray<{ id: ShortcutHelpGroupId; label: string }> = [
  { id: 'playback', label: '재생 · 탐색' },
  { id: 'edit', label: '컷 · 트림' },
  { id: 'timeline', label: '타임라인 · 비교' },
  { id: 'file', label: '파일 · 실행 취소' },
  { id: 'other', label: '기타' },
];

const GROUP_BY_ACTION: Record<string, ShortcutHelpGroupId> = {
  'ACT-01': 'playback',
  'ACT-02': 'playback',
  'ACT-03': 'playback',
  'ACT-04': 'playback',
  'ACT-05': 'playback',
  'ACT-06': 'playback',
  'ACT-07': 'playback',
  'ACT-08': 'playback',
  'ACT-09': 'playback',
  'ACT-10': 'playback',
  'ACT-11': 'edit',
  'ACT-12': 'edit',
  'ACT-13': 'edit',
  'ACT-14': 'edit',
  'ACT-15': 'edit',
  'ACT-16': 'edit',
  'ACT-17': 'edit',
  'ACT-18': 'edit',
  'ACT-19': 'edit',
  'ACT-20': 'edit',
  'ACT-21': 'edit',
  'ACT-22': 'edit',
  'ACT-23': 'edit',
  'ACT-24': 'timeline',
  'ACT-25': 'timeline',
  'ACT-26': 'file',
  'ACT-27': 'file',
  'ACT-28': 'file',
  'ACT-29': 'timeline',
  'ACT-30': 'timeline',
  'AUX-ESC': 'timeline',
  'AUX-STEP5L': 'playback',
  'AUX-STEP5R': 'playback',
  'AUX-PREVMARKER': 'playback',
  'REV-ORIG': 'timeline',
  'REV-A': 'timeline',
  'REV-B': 'timeline',
};

const EXTRA_DESCRIPTIONS: Record<string, string> = {
  'ACT-11': '선택/플레이헤드 클립을 두 클립으로 나눕니다 (FCP·CapCut)',
  'ACT-13': '클릭한 위치에서 바로 분할하는 면도날 도구 (B)',
  'ACT-17': '선택 클립을 지우고 빈칸을 유지합니다 (⌫)',
  'ACT-18': '선택 클립을 지우고 뒤 클립을 당깁니다 (Delete ⌦ / Shift+⌫)',
  'ACT-26': '마지막 편집을 되돌립니다',
  'AUX-ESC': '진행 중인 드래그를 취소하거나 오버레이를 닫습니다',
};

function groupFor(actionId: string): ShortcutHelpGroupId {
  return GROUP_BY_ACTION[actionId] ?? 'other';
}

function groupLabel(id: ShortcutHelpGroupId): string {
  return SHORTCUT_HELP_GROUPS.find((g) => g.id === id)?.label ?? '기타';
}

export function buildShortcutHelpEntries(
  keymap: Partial<Record<ActionId, KeyBinding | null>>,
  hostOs: HostOs = 'macos'
): ShortcutHelpEntry[] {
  const entries: ShortcutHelpEntry[] = ACTION_CATALOG.map((meta) => {
    const group = groupFor(meta.id);
    const badge = formatBindingBadge(keymap[meta.id], hostOs);
    const keys = badge === '미할당' ? '미할당' : meta.id === 'ACT-18' ? `${badge} / Delete` : badge;
    return {
      id: meta.id,
      actionId: meta.id,
      label: meta.labelKo,
      description: EXTRA_DESCRIPTIONS[meta.id] ?? meta.coreCommandLabel,
      keys,
      group,
      groupLabel: groupLabel(group),
    };
  });
  entries.push({
    id: 'HELP-OPEN',
    actionId: 'HELP-OPEN',
    label: '단축키 도움말 열기',
    description: '이 도움말 오버레이를 엽니다',
    keys: hostOs === 'macos' ? '? / Cmd+/' : '? / Ctrl+/',
    group: 'file',
    groupLabel: groupLabel('file'),
  });
  return entries;
}

function normalizeQuery(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase();
}

export function filterShortcutHelpEntries(
  entries: readonly ShortcutHelpEntry[],
  options: { query?: string; category?: string } = {}
): ShortcutHelpEntry[] {
  const needle = normalizeQuery(options.query);
  const category = String(options.category ?? 'all');
  const categoryFilter =
    category === '' || category === 'all' || category === '전체' ? null : category;
  return entries.filter((entry) => {
    if (categoryFilter && entry.group !== categoryFilter) return false;
    if (!needle) return true;
    return (
      entry.label.toLowerCase().includes(needle) ||
      entry.description.toLowerCase().includes(needle) ||
      entry.keys.toLowerCase().includes(needle) ||
      entry.id.toLowerCase().includes(needle) ||
      entry.groupLabel.toLowerCase().includes(needle)
    );
  });
}

export function buildShortcutHelpView(
  keymap: Partial<Record<ActionId, KeyBinding | null>>,
  hostOs: HostOs = 'macos',
  options: { query?: string; category?: string } = {}
): ShortcutHelpView {
  const entries = buildShortcutHelpEntries(keymap, hostOs);
  const matched = filterShortcutHelpEntries(entries, options);
  const groups = SHORTCUT_HELP_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    entries: matched.filter((entry) => entry.group === group.id),
  })).filter((group) => group.entries.length > 0);
  return { total: entries.length, matched: matched.length, groups };
}
