import { describe, expect, it } from 'vitest';
import { detectHostOs, isMacHost, isQuitShortcut, previewBackendLabel } from './hostPlatform';

describe('hostPlatform 3-OS detection and neutral preview backend label', () => {
  it('prefers navigator.userAgentData.platform over platform/userAgent', () => {
    expect(
      detectHostOs({
        userAgentData: { platform: 'Windows' },
        platform: 'MacIntel',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      })
    ).toBe('windows');

    expect(
      detectHostOs({
        userAgentData: { platform: 'macOS' },
        platform: 'Win32',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      })
    ).toBe('macos');

    expect(
      detectHostOs({
        userAgentData: { platform: 'Linux' },
        platform: 'MacIntel',
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      })
    ).toBe('linux');
  });

  it('falls back to navigator.platform then userAgent for macOS/Windows/Linux', () => {
    expect(detectHostOs({ platform: 'MacIntel', userAgent: '' })).toBe('macos');
    expect(detectHostOs({ platform: 'Win32', userAgent: '' })).toBe('windows');
    expect(detectHostOs({ platform: 'Linux x86_64', userAgent: '' })).toBe('linux');

    expect(
      detectHostOs({
        platform: 'unknown',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      })
    ).toBe('windows');
    expect(
      detectHostOs({
        platform: '',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15',
      })
    ).toBe('macos');
    expect(
      detectHostOs({
        platform: '',
        userAgent: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:120.0) Gecko/20100101',
      })
    ).toBe('linux');
  });

  it('supports SSR/test fallback injection and defaults to macOS when unavailable', () => {
    expect(detectHostOs(null)).toBe('macos');
    expect(detectHostOs(null, 'linux')).toBe('linux');
    expect(detectHostOs({ platform: 'UnknownOS', userAgent: 'Unknown' }, 'windows')).toBe('windows');
    expect(isMacHost('macos')).toBe(true);
    expect(isMacHost('windows')).toBe(false);
    expect(isMacHost('linux')).toBe(false);
  });

  it('uses CAMetalLayer on macOS and a neutral label on Windows/Linux', () => {
    expect(previewBackendLabel('macos')).toBe('CAMetalLayer');
    expect(previewBackendLabel('windows')).toBe('분리 미리보기 표면');
    expect(previewBackendLabel('linux')).toBe('분리 미리보기 표면');
  });

  it('recognizes Cmd+Q as the macOS quit shortcut but not Ctrl/Alt variants', () => {
    expect(isQuitShortcut({ code: 'KeyQ', metaKey: true })).toBe(true);
    expect(isQuitShortcut({ code: 'KeyQ', ctrlKey: true })).toBe(false);
    expect(isQuitShortcut({ code: 'KeyQ', metaKey: true, altKey: true })).toBe(false);
    expect(isQuitShortcut({ code: 'KeyB', metaKey: true })).toBe(false);
  });
});
