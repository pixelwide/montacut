/**
 * Pure focus guard for global editor shortcuts.
 *
 * Native activation keys (Space/Enter) on a focused interactive element must
 * reach the element instead of being preventDefault'ed by the window-level
 * shortcut handler. Kept DOM-free so it can be unit-tested without jsdom.
 */

export interface ShortcutFocusTargetLike {
  tagName?: string | null;
  role?: string | null;
  isContentEditable?: boolean;
  contentEditable?: string | boolean;
  getAttribute?: (name: string) => string | null;
}

export interface ActivationKeyEventLike {
  code?: string;
  key?: string;
}

const INTERACTIVE_TAGS = new Set([
  'BUTTON',
  'A',
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'SUMMARY',
  'OPTION',
  'DETAILS',
]);

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'tab',
  'textbox',
  'searchbox',
  'combobox',
  'slider',
  'spinbutton',
  'treeitem',
]);

function readAttribute(target: ShortcutFocusTargetLike, name: string): string | null {
  if (typeof target.getAttribute !== 'function') return null;
  return target.getAttribute(name);
}

function hasContentEditable(target: ShortcutFocusTargetLike): boolean {
  if (target.isContentEditable === true) return true;
  if (target.contentEditable === true) return true;
  if (typeof target.contentEditable === 'string') {
    const value = target.contentEditable.trim().toLowerCase();
    if (value === 'true' || value === 'plaintext-only') return true;
  }
  const attr = readAttribute(target, 'contenteditable');
  if (attr === null) return false;
  const value = attr.trim().toLowerCase();
  return value === '' || value === 'true' || value === 'plaintext-only';
}

/** True when the event target is an interactive control that owns Space/Enter. */
export function isInteractiveFocusTarget(
  target: ShortcutFocusTargetLike | null | undefined
): boolean {
  if (!target) return false;

  const tag = (target.tagName ?? '').trim().toUpperCase();
  if (INTERACTIVE_TAGS.has(tag)) return true;

  const roleValue = target.role || readAttribute(target, 'role') || '';
  const role = roleValue.trim().toLowerCase().split(/\s+/)[0] ?? '';
  if (role && INTERACTIVE_ROLES.has(role)) return true;

  return hasContentEditable(target);
}

/** True for Space/Enter activation keys (both code and key fallbacks). */
export function isActivationKey(ev: ActivationKeyEventLike): boolean {
  return (
    ev.code === 'Space' ||
    ev.code === 'Enter' ||
    ev.code === 'NumpadEnter' ||
    ev.key === ' ' ||
    ev.key === 'Spacebar' ||
    ev.key === 'Enter'
  );
}

/**
 * Global shortcuts should yield when Space/Enter originates from a focused
 * interactive element so native button/link activation and text editing work.
 */
export function shouldDeferShortcutToInteractiveTarget(
  ev: ActivationKeyEventLike,
  target: ShortcutFocusTargetLike | null | undefined
): boolean {
  return isActivationKey(ev) && isInteractiveFocusTarget(target);
}
