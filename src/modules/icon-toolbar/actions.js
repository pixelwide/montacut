import { ACTION_IDS, PRIMARY_ACTION_IDS, SECONDARY_ACTION_IDS } from './action-ids.js';

/**
 * 동작 카탈로그.
 * - id: 안정 동작 id (ACTION_IDS)
 * - label: 툴바/메뉴에 보이는 짧은 한국어 라벨
 * - ariaLabel: 스크린리더용 명시적 이름
 * - tooltip: 마우스 오버 도움말(단축키는 모델 생성 시 덧붙임)
 * - icon: icons.js의 아이콘 id
 * - shortcut: 플랫폼 중립 단축키 토큰 (Mod/Shift/Alt/Ctrl + 키)
 * - tier: primary(아이콘+짧은 라벨) | secondary(더보기로 접힘)
 */
export const ACTIONS = Object.freeze([
  Object.freeze({
    id: ACTION_IDS.IMPORT,
    label: '가져오기',
    ariaLabel: '미디어 가져오기',
    tooltip: '미디어 가져오기',
    icon: 'import',
    group: 'project',
    tier: 'primary',
    shortcut: 'Mod+O',
    description: '영상·이미지·오디오 파일을 프로젝트로 가져온다.',
    legacyLabels: Object.freeze(['가져오기', '미디어 가져오기', '불러오기']),
  }),
  Object.freeze({
    id: ACTION_IDS.PLAY,
    label: '재생',
    ariaLabel: '재생 또는 일시정지',
    tooltip: '재생/일시정지',
    icon: 'play',
    group: 'edit',
    tier: 'primary',
    shortcut: 'Space',
    description: '타임라인 재생과 일시정지를 전환한다.',
    legacyLabels: Object.freeze(['재생', '일시정지', '재생/일시정지']),
  }),
  Object.freeze({
    id: ACTION_IDS.SPLIT,
    label: '분할',
    ariaLabel: '클립 분할',
    tooltip: '클립 분할',
    icon: 'split',
    group: 'edit',
    tier: 'primary',
    shortcut: 'Mod+B',
    description: '재생 헤드 위치에서 선택 클립을 분할한다.',
    legacyLabels: Object.freeze(['분할', '클립 분할', '자르기']),
  }),
  Object.freeze({
    id: ACTION_IDS.ALIGN_SOUND,
    label: '사운드 정렬',
    ariaLabel: '사운드 위치 정렬',
    tooltip: '사운드 위치 정렬',
    icon: 'align-sound',
    group: 'edit',
    tier: 'primary',
    shortcut: 'Mod+Shift+A',
    description: '선택한 사운드 클립을 타임라인 기준 위치에 정렬한다.',
    legacyLabels: Object.freeze(['사운드 위치 정렬', '사운드 정렬', '오디오 정렬']),
  }),
  Object.freeze({
    id: ACTION_IDS.SUBTITLE,
    label: '자막',
    ariaLabel: '자막 패널 열기',
    tooltip: '자막',
    icon: 'subtitle',
    group: 'edit',
    tier: 'primary',
    shortcut: 'Mod+Shift+T',
    description: '자막 패널을 열거나 자막 편집을 시작한다.',
    legacyLabels: Object.freeze(['자막', '자막 편집', '자막 추가']),
  }),
  Object.freeze({
    id: ACTION_IDS.EXPORT,
    label: '내보내기',
    ariaLabel: '영상 내보내기',
    tooltip: '영상 내보내기',
    icon: 'export',
    group: 'output',
    tier: 'primary',
    shortcut: 'Mod+E',
    description: '현재 프로젝트를 영상 파일로 내보낸다.',
    legacyLabels: Object.freeze(['내보내기', '영상 내보내기', '출력']),
  }),
  Object.freeze({
    id: ACTION_IDS.SAVE,
    label: '저장',
    ariaLabel: '프로젝트 저장',
    tooltip: '프로젝트 저장',
    icon: 'save',
    group: 'project',
    tier: 'primary',
    shortcut: 'Mod+S',
    description: '현재 프로젝트를 저장한다.',
    legacyLabels: Object.freeze(['저장', '프로젝트 저장']),
  }),
  Object.freeze({
    id: ACTION_IDS.UNDO,
    label: '되돌리기',
    ariaLabel: '되돌리기',
    tooltip: '되돌리기',
    icon: 'undo',
    group: 'history',
    tier: 'secondary',
    shortcut: 'Mod+Z',
    description: '마지막 편집을 되돌린다.',
    legacyLabels: Object.freeze(['되돌리기', '실행 취소']),
  }),
  Object.freeze({
    id: ACTION_IDS.REDO,
    label: '다시 실행',
    ariaLabel: '다시 실행',
    tooltip: '다시 실행',
    icon: 'redo',
    group: 'history',
    tier: 'secondary',
    shortcut: 'Mod+Shift+Z',
    description: '되돌린 편집을 다시 적용한다.',
    legacyLabels: Object.freeze(['다시 실행', '재실행']),
  }),
  Object.freeze({
    id: ACTION_IDS.ZOOM_IN,
    label: '확대',
    ariaLabel: '타임라인 확대',
    tooltip: '타임라인 확대',
    icon: 'zoom-in',
    group: 'view',
    tier: 'secondary',
    shortcut: 'Mod+=',
    description: '타임라인 배율을 확대한다.',
    legacyLabels: Object.freeze(['확대', '타임라인 확대']),
  }),
  Object.freeze({
    id: ACTION_IDS.ZOOM_OUT,
    label: '축소',
    ariaLabel: '타임라인 축소',
    tooltip: '타임라인 축소',
    icon: 'zoom-out',
    group: 'view',
    tier: 'secondary',
    shortcut: 'Mod+-',
    description: '타임라인 배율을 축소한다.',
    legacyLabels: Object.freeze(['축소', '타임라인 축소']),
  }),
  Object.freeze({
    id: ACTION_IDS.FIT_TIMELINE,
    label: '맞춤',
    ariaLabel: '타임라인 전체 맞춤',
    tooltip: '타임라인 전체 맞춤',
    icon: 'fit',
    group: 'view',
    tier: 'secondary',
    shortcut: 'Shift+Z',
    description: '전체 타임라인이 보이도록 배율을 맞춘다.',
    legacyLabels: Object.freeze(['타임라인 맞춤', '전체 맞춤', '맞춤']),
  }),
  Object.freeze({
    id: ACTION_IDS.TOGGLE_SNAP,
    label: '스냅',
    ariaLabel: '스냅 켜기 또는 끄기',
    tooltip: '스냅 켜기/끄기',
    icon: 'magnet',
    group: 'view',
    tier: 'secondary',
    shortcut: 'N',
    description: '클립 스냅 기능을 켜고 끈다.',
    legacyLabels: Object.freeze(['스냅', '자석', '스냅 켜기/끄기']),
  }),
  Object.freeze({
    id: ACTION_IDS.FULLSCREEN,
    label: '전체 화면',
    ariaLabel: '전체 화면 전환',
    tooltip: '전체 화면',
    icon: 'fullscreen',
    group: 'view',
    tier: 'secondary',
    shortcut: 'Mod+Ctrl+F',
    description: '미리보기/앱 전체 화면을 전환한다.',
    legacyLabels: Object.freeze(['전체 화면', '풀스크린']),
  }),
  Object.freeze({
    id: ACTION_IDS.SETTINGS,
    label: '설정',
    ariaLabel: '설정 열기',
    tooltip: '설정',
    icon: 'settings',
    group: 'app',
    tier: 'secondary',
    shortcut: 'Mod+,',
    description: '앱 설정을 연다.',
    legacyLabels: Object.freeze(['설정', '환경 설정']),
  }),
  Object.freeze({
    id: ACTION_IDS.SHORTCUTS,
    label: '단축키',
    ariaLabel: '단축키 목록 열기',
    tooltip: '단축키 목록',
    icon: 'keyboard',
    group: 'app',
    tier: 'secondary',
    shortcut: 'Mod+/',
    description: '키보드 단축키 목록을 연다.',
    legacyLabels: Object.freeze(['단축키', '단축키 목록', '키보드 단축키']),
  }),
]);

const ACTION_BY_ID = new Map(ACTIONS.map((action) => [action.id, action]));

const ACTION_ID_BY_LEGACY_LABEL = new Map();
for (const action of ACTIONS) {
  for (const legacyLabel of action.legacyLabels) {
    if (!ACTION_ID_BY_LEGACY_LABEL.has(legacyLabel)) {
      ACTION_ID_BY_LEGACY_LABEL.set(legacyLabel, action.id);
    }
  }
}

export function getAction(actionId) {
  const action = ACTION_BY_ID.get(actionId);
  if (!action) {
    throw new Error(`Unknown action id: ${actionId}`);
  }
  return action;
}

export function listActions() {
  return ACTIONS;
}

export function listPrimaryActions() {
  return PRIMARY_ACTION_IDS.map(getAction);
}

export function listSecondaryActions() {
  return SECONDARY_ACTION_IDS.map(getAction);
}

/**
 * 안정 id 또는 레거시 한국어 라벨을 동작 id로 해석한다.
 * AI/API가 라벨을 넘겨도 같은 동작 id로 수렴하게 한다.
 */
export function resolveActionId(input) {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new Error('Action id or label must be a non-empty string');
  }
  const value = input.trim();
  if (ACTION_BY_ID.has(value)) return value;
  const mapped = ACTION_ID_BY_LEGACY_LABEL.get(value);
  if (mapped) return mapped;
  throw new Error(`Unknown action id or label: ${input}`);
}
