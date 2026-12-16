import { describe, expect, it } from 'vitest';
import {
  isActivationKey,
  isInteractiveFocusTarget,
  shouldDeferShortcutToInteractiveTarget,
} from './shortcutFocusGuard';

describe('shortcutFocusGuard interactive target detection', () => {
  it('recognizes native interactive tags and contenteditable targets', () => {
    for (const tagName of ['BUTTON', 'a', 'Input', 'TEXTAREA', 'SELECT']) {
      expect(isInteractiveFocusTarget({ tagName })).toBe(true);
    }
    expect(isInteractiveFocusTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isInteractiveFocusTarget({ tagName: 'DIV', contentEditable: true })).toBe(true);
    expect(isInteractiveFocusTarget({ tagName: 'DIV', contentEditable: 'plaintext-only' })).toBe(true);
    expect(
      isInteractiveFocusTarget({
        tagName: 'DIV',
        getAttribute: (name) => (name === 'contenteditable' ? 'true' : null),
      })
    ).toBe(true);
    expect(
      isInteractiveFocusTarget({
        tagName: 'DIV',
        getAttribute: (name) => (name === 'contenteditable' ? '' : null),
      })
    ).toBe(true);
  });

  it('recognizes interactive ARIA roles from property or attribute', () => {
    expect(isInteractiveFocusTarget({ tagName: 'DIV', role: 'button' })).toBe(true);
    expect(
      isInteractiveFocusTarget({
        tagName: 'SPAN',
        getAttribute: (name) => (name === 'role' ? 'button' : null),
      })
    ).toBe(true);
    expect(isInteractiveFocusTarget({ tagName: 'DIV', role: 'link' })).toBe(true);
    expect(isInteractiveFocusTarget({ tagName: 'DIV', role: 'checkbox' })).toBe(true);
    expect(isInteractiveFocusTarget({ tagName: 'DIV', role: 'slider' })).toBe(true);
  });

  it('does not treat plain or non-interactive containers as interactive', () => {
    expect(isInteractiveFocusTarget(null)).toBe(false);
    expect(isInteractiveFocusTarget(undefined)).toBe(false);
    expect(isInteractiveFocusTarget({ tagName: 'DIV' })).toBe(false);
    expect(isInteractiveFocusTarget({ tagName: 'DIV', role: 'application' })).toBe(false);
    expect(isInteractiveFocusTarget({ tagName: 'DIV', role: 'region' })).toBe(false);
    expect(
      isInteractiveFocusTarget({
        tagName: 'DIV',
        getAttribute: (name) => (name === 'contenteditable' ? 'false' : null),
      })
    ).toBe(false);
  });
});

describe('shortcutFocusGuard activation keys', () => {
  it('detects Space and Enter from code or key fallback', () => {
    expect(isActivationKey({ code: 'Space' })).toBe(true);
    expect(isActivationKey({ key: ' ' })).toBe(true);
    expect(isActivationKey({ code: 'Enter' })).toBe(true);
    expect(isActivationKey({ code: 'NumpadEnter' })).toBe(true);
    expect(isActivationKey({ key: 'Enter' })).toBe(true);
    expect(isActivationKey({ code: 'KeyJ', key: 'j' })).toBe(false);
    expect(isActivationKey({ code: 'ArrowLeft', key: 'ArrowLeft' })).toBe(false);
  });

  it('defers Space/Enter on interactive elements but allows other keys and targets', () => {
    const button = { tagName: 'BUTTON' };
    const viewport = { tagName: 'DIV', role: 'application' };

    expect(shouldDeferShortcutToInteractiveTarget({ code: 'Space', key: ' ' }, button)).toBe(true);
    expect(shouldDeferShortcutToInteractiveTarget({ code: 'Enter', key: 'Enter' }, button)).toBe(true);
    expect(
      shouldDeferShortcutToInteractiveTarget({ code: 'Space' }, { tagName: 'DIV', role: 'button' })
    ).toBe(true);
    expect(
      shouldDeferShortcutToInteractiveTarget({ code: 'Enter' }, { tagName: 'TEXTAREA' })
    ).toBe(true);

    // Non-activation keys keep global shortcuts even on a focused button.
    expect(shouldDeferShortcutToInteractiveTarget({ code: 'KeyJ', key: 'j' }, button)).toBe(false);
    expect(shouldDeferShortcutToInteractiveTarget({ code: 'ArrowRight' }, button)).toBe(false);

    // Space/Enter on the timeline viewport (role=application) stays global.
    expect(shouldDeferShortcutToInteractiveTarget({ code: 'Space', key: ' ' }, viewport)).toBe(false);
    expect(shouldDeferShortcutToInteractiveTarget({ code: 'Enter' }, viewport)).toBe(false);
    expect(shouldDeferShortcutToInteractiveTarget({ code: 'Space' }, null)).toBe(false);
  });
});
