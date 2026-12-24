import { ACTION_CATALOG, type ActionId, type KeyBinding } from './keymapPresets';
import { formatBindingBadge } from './keymap';
import type { HostOs } from './hostPlatform';
import type { Language } from '../i18n';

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

export interface ShortcutHelpOptions {
  query?: string;
  category?: string;
  language?: Language;
}

const SHORTCUT_HELP_GROUPS_KO: ReadonlyArray<{ id: ShortcutHelpGroupId; label: string }> = [
  { id: 'playback', label: '재생 · 탐색' },
  { id: 'edit', label: '컷 · 트림' },
  { id: 'timeline', label: '타임라인 · 비교' },
  { id: 'file', label: '파일 · 실행 취소' },
  { id: 'other', label: '기타' },
];

const SHORTCUT_HELP_GROUPS_EN: ReadonlyArray<{ id: ShortcutHelpGroupId; label: string }> = [
  { id: 'playback', label: 'Playback · Navigation' },
  { id: 'edit', label: 'Cut · Trim' },
  { id: 'timeline', label: 'Timeline · Compare' },
  { id: 'file', label: 'File · Undo' },
  { id: 'other', label: 'Other' },
];

export const SHORTCUT_HELP_GROUPS = SHORTCUT_HELP_GROUPS_KO;

export function getShortcutHelpGroups(language: Language = 'ko') {
  return language === 'en' ? SHORTCUT_HELP_GROUPS_EN : SHORTCUT_HELP_GROUPS_KO;
}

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
  'ACT-31': 'edit',
  'ACT-32': 'edit',
  'ACT-33': 'edit',
  'ACT-34': 'edit',
  'AUX-ESC': 'timeline',
  'AUX-STEP5L': 'playback',
  'AUX-STEP5R': 'playback',
  'AUX-PREVMARKER': 'playback',
  'REV-ORIG': 'timeline',
  'REV-A': 'timeline',
  'REV-B': 'timeline',
};

const DESCRIPTIONS_KO: Record<string, string> = {
  'ACT-01': '재생하거나 일시정지합니다',
  'ACT-02': '누르고 있는 동안 뒤로 재생합니다',
  'ACT-03': '재생을 멈추고 재생헤드를 유지합니다',
  'ACT-04': '정방향으로 재생합니다',
  'ACT-05': '재생헤드를 1프레임 뒤로 이동합니다',
  'ACT-06': '재생헤드를 1프레임 앞으로 이동합니다',
  'ACT-07': '이전 편집점으로 이동합니다',
  'ACT-08': '다음 편집점으로 이동합니다',
  'ACT-09': '현재 위치를 구간 시작점으로 지정합니다',
  'ACT-10': '현재 위치를 구간 끝점으로 지정합니다',
  'ACT-11': '선택/플레이헤드 클립을 두 클립으로 나눕니다 (FCP·CapCut)',
  'ACT-12': '선택 도구로 전환합니다',
  'ACT-13': '클릭한 위치에서 바로 분할하는 면도날 도구로 전환합니다',
  'ACT-14': '선택 구간을 삽입 편집합니다',
  'ACT-15': '선택 구간을 덮어쓰기 편집합니다',
  'ACT-16': '같은 길이의 선택 구간을 교체합니다',
  'ACT-17': '선택 클립을 지우고 빈칸을 유지합니다 (⌫)',
  'ACT-18': '선택 클립을 지우고 뒤 클립을 당깁니다 (Delete ⌦ / Shift+⌫)',
  'ACT-19': '선택 클립의 시작 경계를 1프레임 당깁니다',
  'ACT-20': '선택 클립의 끝 경계를 1프레임 늘립니다',
  'ACT-21': '인접한 두 클립의 경계를 1프레임 왼쪽으로 롤합니다',
  'ACT-22': '인접한 두 클립의 경계를 1프레임 오른쪽으로 롤합니다',
  'ACT-23': '스냅을 켜거나 끕니다',
  'ACT-24': '타임라인을 확대합니다',
  'ACT-25': '타임라인을 축소합니다',
  'ACT-26': '마지막 편집을 되돌립니다',
  'ACT-27': '되돌린 편집을 다시 실행합니다',
  'ACT-28': '현재 프로젝트를 저장합니다',
  'ACT-29': '선택 클립의 고정 잠금을 켜거나 끕니다',
  'ACT-30': '다음 마커로 이동합니다',
  'ACT-31': '선택한 클립을 비활성화하거나 활성화합니다 (V)',
  'ACT-32': '선택한 클립을 한꺼번에 복제합니다 (Cmd+D)',
  'ACT-33': '선택한 영상 클립의 오디오를 별도 오디오 클립으로 분리합니다 (Alt+A)',
  'ACT-34': '분리된 오디오 클립을 원본 영상 클립에 다시 연결합니다 (Alt+Shift+A)',
  'AUX-ESC': '진행 중인 드래그를 취소하거나 오버레이를 닫습니다',
  'AUX-STEP5L': '재생헤드를 5프레임 뒤로 이동합니다',
  'AUX-STEP5R': '재생헤드를 5프레임 앞으로 이동합니다',
  'AUX-PREVMARKER': '이전 마커로 이동합니다',
  'REV-ORIG': '원안을 읽기 전용으로 미리 봅니다',
  'REV-A': '후보 A를 읽기 전용으로 미리 봅니다',
  'REV-B': '후보 B를 읽기 전용으로 미리 봅니다',
  'HELP-OPEN': '이 도움말 오버레이를 엽니다',
};

const DESCRIPTIONS_EN: Record<string, string> = {
  'ACT-01': 'Play or pause playback',
  'ACT-02': 'Play backward while held',
  'ACT-03': 'Stop playback and hold the playhead',
  'ACT-04': 'Play forward',
  'ACT-05': 'Move playhead back 1 frame',
  'ACT-06': 'Move playhead forward 1 frame',
  'ACT-07': 'Jump to the previous edit point',
  'ACT-08': 'Jump to the next edit point',
  'ACT-09': 'Set the in point at the playhead',
  'ACT-10': 'Set the out point at the playhead',
  'ACT-11': 'Split selected clip or playhead position into two clips (FCP · CapCut)',
  'ACT-12': 'Switch to the selection tool',
  'ACT-13': 'Switch to the razor tool for click-to-split',
  'ACT-14': 'Insert edit the selected range',
  'ACT-15': 'Overwrite edit the selected range',
  'ACT-16': 'Replace the selected range with the same length',
  'ACT-17': 'Delete selected clip and keep the gap (⌫)',
  'ACT-18': 'Delete selected clip and ripple following clips (Delete ⌦ / Shift+⌫)',
  'ACT-19': 'Trim clip start edge by 1 frame',
  'ACT-20': 'Trim clip end edge by 1 frame',
  'ACT-21': 'Roll adjacent clip boundary left by 1 frame',
  'ACT-22': 'Roll adjacent clip boundary right by 1 frame',
  'ACT-23': 'Toggle snapping on or off',
  'ACT-24': 'Zoom timeline in',
  'ACT-25': 'Zoom timeline out',
  'ACT-26': 'Undo the last edit',
  'ACT-27': 'Redo the last undone edit',
  'ACT-28': 'Save the current project',
  'ACT-29': 'Toggle hard lock on the selected clip',
  'ACT-30': 'Jump to the next marker',
  'ACT-31': 'Disable or enable the selected clip (V)',
  'ACT-32': 'Duplicate the selected clips together (Cmd+D)',
  'ACT-33': 'Detach selected video clip audio into standalone audio clips (Alt+A)',
  'ACT-34': 'Reattach detached audio clips back into their video clips (Alt+Shift+A)',
  'AUX-ESC': 'Cancel the active drag or close the overlay',
  'AUX-STEP5L': 'Move playhead back 5 frames',
  'AUX-STEP5R': 'Move playhead forward 5 frames',
  'AUX-PREVMARKER': 'Jump to the previous marker',
  'REV-ORIG': 'Preview the original read-only',
  'REV-A': 'Preview candidate A read-only',
  'REV-B': 'Preview candidate B read-only',
  'HELP-OPEN': 'Open this shortcut help overlay',
};

function groupFor(actionId: string): ShortcutHelpGroupId {
  return GROUP_BY_ACTION[actionId] ?? 'other';
}

function groupLabel(id: ShortcutHelpGroupId, language: Language): string {
  return getShortcutHelpGroups(language).find((g) => g.id === id)?.label ?? (language === 'en' ? 'Other' : '기타');
}

export function buildShortcutHelpEntries(
  keymap: Partial<Record<ActionId, KeyBinding | null>>,
  hostOs: HostOs = 'macos',
  language: Language = 'ko'
): ShortcutHelpEntry[] {
  const descriptions = language === 'en' ? DESCRIPTIONS_EN : DESCRIPTIONS_KO;
  const unassigned = language === 'en' ? 'Unassigned' : '미할당';
  const entries: ShortcutHelpEntry[] = ACTION_CATALOG.map((meta) => {
    const group = groupFor(meta.id);
    const rawBadge = formatBindingBadge(keymap[meta.id], hostOs);
    const badge = rawBadge === '미할당' ? unassigned : rawBadge;
    const keys = badge === unassigned ? unassigned : meta.id === 'ACT-18' ? `${badge} / Delete` : badge;
    return {
      id: meta.id,
      actionId: meta.id,
      label: language === 'en' ? meta.labelEn : meta.labelKo,
      description: descriptions[meta.id] ?? meta.coreCommandLabel,
      keys,
      group,
      groupLabel: groupLabel(group, language),
    };
  });
  entries.push({
    id: 'HELP-OPEN',
    actionId: 'HELP-OPEN',
    label: language === 'en' ? 'Open Shortcut Help' : '단축키 도움말 열기',
    description: descriptions['HELP-OPEN'],
    keys: hostOs === 'macos' ? '? / Cmd+/' : '? / Ctrl+/',
    group: 'file',
    groupLabel: groupLabel('file', language),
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
    category === '' || category === 'all' || category === '전체' || category === 'All' ? null : category;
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
  options: ShortcutHelpOptions = {}
): ShortcutHelpView {
  const language = options.language ?? 'ko';
  const entries = buildShortcutHelpEntries(keymap, hostOs, language);
  const matched = filterShortcutHelpEntries(entries, options);
  const groups = getShortcutHelpGroups(language)
    .map((group) => ({
      id: group.id,
      label: group.label,
      entries: matched.filter((entry) => entry.group === group.id),
    }))
    .filter((group) => group.entries.length > 0);
  return { total: entries.length, matched: matched.length, groups };
}
