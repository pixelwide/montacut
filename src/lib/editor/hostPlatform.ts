export type HostOs = 'macos' | 'windows' | 'linux';

export interface NavigatorPlatformLike {
  userAgentData?: {
    platform?: string | null;
  } | null;
  platform?: string | null;
  userAgent?: string | null;
}

export const HOST_OS_VALUES: readonly HostOs[] = ['macos', 'windows', 'linux'];

function normalizeOsToken(raw: string | null | undefined): HostOs | null {
  if (!raw) return null;
  const token = raw.trim().toLowerCase();
  if (!token) return null;
  if (token.includes('win')) return 'windows';
  if (
    token.includes('mac') ||
    token.includes('darwin') ||
    token.includes('iphone') ||
    token.includes('ipad') ||
    token.includes('ipod')
  ) {
    return 'macos';
  }
  if (
    token.includes('linux') ||
    token.includes('x11') ||
    token.includes('android') ||
    token.includes('cros')
  ) {
    return 'linux';
  }
  return null;
}

/**
 * Detects the host desktop OS for UI/keymap/IME profiles.
 * Priority: navigator.userAgentData.platform -> navigator.platform -> navigator.userAgent.
 * Accepts an injected navigator-like object for tests/SSR; defaults to macOS when no
 * platform information is available so existing macOS behavior stays unchanged.
 */
export function detectHostOs(
  nav?: NavigatorPlatformLike | null,
  fallback: HostOs = 'macos'
): HostOs {
  const source: NavigatorPlatformLike | null =
    nav !== undefined
      ? nav
      : typeof navigator !== 'undefined'
        ? (navigator as NavigatorPlatformLike)
        : null;
  if (!source) return fallback;

  const candidates = [
    source.userAgentData?.platform,
    source.platform,
    source.userAgent,
  ];
  for (const candidate of candidates) {
    const detected = normalizeOsToken(candidate);
    if (detected) return detected;
  }
  return fallback;
}

export function isMacHost(hostOs: HostOs): boolean {
  return hostOs === 'macos';
}

/**
 * Neutral preview backend label for detached preview UI.
 * macOS keeps the existing CAMetalLayer wording; other hosts use a neutral label.
 */
export function previewBackendLabel(hostOs: HostOs = detectHostOs()): string {
  return hostOs === 'macos' ? 'CAMetalLayer' : '분리 미리보기 표면';
}

/** macOS standard quit chord (Cmd+Q); OS-reserved so it is not in the editor keymap. */
export function isQuitShortcut(ev: {
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}): boolean {
  return Boolean(ev.metaKey) && !ev.ctrlKey && !ev.altKey && ev.code === 'KeyQ';
}
