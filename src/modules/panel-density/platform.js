/**
 * 플랫폼 경계.
 * 2026-12-18 사장님 확정: 개발 기준은 맥(macOS)이다.
 * 경로 구분자·단축키 표기·툴팁 지연·스크롤바 스타일 등 플랫폼 의존 값은 이 파일 밖으로 새지 않는다.
 * Windows/Linux 어댑터는 지금 구현하지 않으며, 필요 시 createPlatformAdapter에 추가한다.
 */
export const SUPPORTED_PLATFORMS = Object.freeze(['darwin']);

export const MAC_ONLY_FEATURES = Object.freeze([
  Object.freeze({
    id: 'overlay-scrollbars',
    label: 'macOS 오버레이 스크롤바',
    detail: '패널 스크롤 영역은 오버레이 스크롤바를 기준으로 오른쪽 여백을 계산한다.',
  }),
  Object.freeze({
    id: 'help-tag-delay',
    label: 'macOS 도움말 태그 지연',
    detail: '짧은 툴팁은 도움말 태그 지연 시간 뒤에 표시한다.',
  }),
  Object.freeze({
    id: 'modifier-symbols',
    label: 'macOS 수정자 기호',
    detail: '⌘ ⇧ ⌥ ⌃ 기호로 접기·도움말 단축키를 표시한다.',
  }),
  Object.freeze({
    id: 'disclosure-chevron',
    label: 'macOS 공개 화살표',
    detail: '접기/펼치기 섹션 머리에 오른쪽/아래 공개 화살표 관례를 사용한다.',
  }),
]);

const MAC_MODIFIER_SYMBOLS = Object.freeze({
  Mod: '⌘',
  Shift: '⇧',
  Alt: '⌥',
  Ctrl: '⌃',
});

const MAC_SHORTCUTS = Object.freeze({
  togglePanel: 'Mod+Alt+P',
  toggleHelp: 'Mod+/',
  toggleAdvanced: 'Mod+Alt+A',
});

function parseShortcut(shortcut) {
  if (typeof shortcut !== 'string' || shortcut.length === 0) {
    throw new Error('Shortcut must be a non-empty string');
  }
  return shortcut
    .split('+')
    .map((token) => token.trim())
    .filter(Boolean);
}

function createDarwinAdapter() {
  return Object.freeze({
    platform: 'darwin',
    name: 'macOS',
    macOnly: true,
    pathSeparator: '/',
    shortcuts: MAC_SHORTCUTS,
    tooltipDelayMs: 600,
    scrollbarStyle: 'overlay',
    formatShortcut(shortcut) {
      const tokens = parseShortcut(shortcut);
      return tokens
        .map((token) => {
          if (MAC_MODIFIER_SYMBOLS[token]) return MAC_MODIFIER_SYMBOLS[token];
          return token.length === 1 ? token.toUpperCase() : token;
        })
        .join('');
    },
  });
}

const DARWIN_ADAPTER = createDarwinAdapter();

export class UnsupportedPlatformError extends Error {
  constructor(platform) {
    super(`Unsupported platform "${platform}". Currently supported: ${SUPPORTED_PLATFORMS.join(', ')}`);
    this.name = 'UnsupportedPlatformError';
    this.platform = platform;
  }
}

export function createPlatformAdapter(platform = process.platform) {
  if (platform === 'darwin') return DARWIN_ADAPTER;
  throw new UnsupportedPlatformError(platform);
}

export function getPlatformAdapter(platform = process.platform) {
  return createPlatformAdapter(platform);
}
