/**
 * 플랫폼 경계.
 * 2026-12-18 사장님 확정: 개발 기준은 맥(macOS)이다.
 * 단축키 표기·가속키·메뉴 role·경로 등 플랫폼 의존 값은 이 파일 밖으로 새지 않는다.
 * Windows/Linux 어댑터는 지금 구현하지 않으며, 필요 시 createPlatformAdapter에 추가한다.
 */
export const SUPPORTED_PLATFORMS = Object.freeze(['darwin']);

export const MAC_ONLY_FEATURES = Object.freeze([
  Object.freeze({
    id: 'modifier-symbols',
    label: 'macOS 수정자 기호',
    detail: '⌘ ⇧ ⌥ ⌃ 기호로 단축키를 표시한다.',
  }),
  Object.freeze({
    id: 'native-menu-roles',
    label: 'macOS 네이티브 메뉴 role',
    detail: '앱 메뉴/편집 메뉴 등 네이티브 메뉴 role 매핑을 사용한다.',
  }),
  Object.freeze({
    id: 'accelerator-format',
    label: 'macOS 가속키 표기',
    detail: 'Cmd/Shift/Alt/Ctrl 조합 문자열로 가속키를 등록한다.',
  }),
  Object.freeze({
    id: 'shortcut-primary-modifier',
    label: 'macOS 주 수정자',
    detail: 'Mod 토큰은 ⌘(Command)로 해석된다.',
  }),
]);

const MAC_MODIFIER_SYMBOLS = Object.freeze({
  Mod: '⌘',
  Shift: '⇧',
  Alt: '⌥',
  Ctrl: '⌃',
});

const MAC_ACCELERATOR_TOKENS = Object.freeze({
  Mod: 'Cmd',
  Shift: 'Shift',
  Alt: 'Alt',
  Ctrl: 'Ctrl',
});

function parseShortcut(shortcut) {
  if (typeof shortcut !== 'string' || shortcut.length === 0) {
    throw new Error('Shortcut must be a non-empty string');
  }
  return shortcut.split('+').map((token) => token.trim()).filter(Boolean);
}

function createDarwinAdapter() {
  return Object.freeze({
    platform: 'darwin',
    name: 'macOS',
    macOnly: true,
    modifierSymbols: MAC_MODIFIER_SYMBOLS,
    formatShortcut(shortcut) {
      const tokens = parseShortcut(shortcut);
      return tokens
        .map((token) => {
          if (MAC_MODIFIER_SYMBOLS[token]) return MAC_MODIFIER_SYMBOLS[token];
          if (token === 'Space') return 'Space';
          return token.length === 1 ? token.toUpperCase() : token;
        })
        .join('');
    },
    formatAccelerator(shortcut) {
      const tokens = parseShortcut(shortcut);
      return tokens
        .map((token) => MAC_ACCELERATOR_TOKENS[token] ?? token)
        .join('+');
    },
    menuRoles: Object.freeze({
      app: 'appMenu',
      edit: 'editMenu',
      view: 'viewMenu',
      window: 'windowMenu',
      help: 'helpMenu',
    }),
  });
}

const DARWIN_ADAPTER = createDarwinAdapter();

export class UnsupportedPlatformError extends Error {
  constructor(platform) {
    super(
      `Unsupported platform "${platform}". Currently supported: ${SUPPORTED_PLATFORMS.join(', ')}`,
    );
    this.name = 'UnsupportedPlatformError';
    this.platform = platform;
  }
}

/**
 * @param {string} [platform] 기본값은 현재 런타임 플랫폼. 테스트/주입 가능.
 */
export function createPlatformAdapter(platform = process.platform) {
  if (platform === 'darwin') return DARWIN_ADAPTER;
  throw new UnsupportedPlatformError(platform);
}

export function getPlatformAdapter(platform = process.platform) {
  return createPlatformAdapter(platform);
}
