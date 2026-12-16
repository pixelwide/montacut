/**
 * Shared modal accessibility helpers.
 *
 * Pure focusable-element collection / tab-order helpers are separated from the
 * DOM action so they can be unit-tested without jsdom. The `modalA11y` action
 * wires initial focus, Tab/Shift+Tab trapping, Escape close and focus restore.
 */

export interface FocusableElementLike {
  tagName?: string;
  disabled?: boolean;
  hidden?: boolean;
  tabIndex?: number;
  type?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  getClientRects?: () => ArrayLike<unknown>;
  closest?: (selector: string) => unknown;
}

export interface FocusableFilterOptions {
  /** Include elements with tabindex < 0 (normally excluded from Tab order). */
  includeNegativeTabIndex?: boolean;
  /** Skip layout visibility check (default: check getClientRects when present). */
  skipVisibilityCheck?: boolean;
}

export interface QueryRootLike<T> {
  querySelectorAll(selector: string): ArrayLike<T> | Iterable<T>;
}

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button',
  'input',
  'select',
  'textarea',
  'iframe',
  'object',
  'embed',
  'summary',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]',
  '[tabindex]',
].join(',');

const NATURALLY_FOCUSABLE_TAGS = new Set([
  'A',
  'AREA',
  'BUTTON',
  'INPUT',
  'SELECT',
  'TEXTAREA',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SUMMARY',
  'AUDIO',
  'VIDEO',
]);

function getAttr(el: FocusableElementLike, name: string): string | null {
  return el.getAttribute ? el.getAttribute(name) : null;
}

function hasHiddenAncestor(el: FocusableElementLike): boolean {
  if (typeof el.closest !== 'function') return false;
  return Boolean(el.closest('[hidden], [inert], [aria-hidden="true"]'));
}

export function isFocusableElement(
  el: FocusableElementLike | null | undefined,
  options: FocusableFilterOptions = {}
): boolean {
  if (!el) return false;
  const tag = (el.tagName ?? '').toUpperCase();
  if (!tag) return false;

  if (el.disabled === true || getAttr(el, 'disabled') !== null) return false;
  if (el.hidden === true || getAttr(el, 'hidden') !== null) return false;
  if (getAttr(el, 'aria-hidden') === 'true') return false;
  if (getAttr(el, 'inert') !== null) return false;
  if (hasHiddenAncestor(el)) return false;

  if (tag === 'INPUT' && (el.type ?? getAttr(el, 'type') ?? '').toLowerCase() === 'hidden') {
    return false;
  }
  if ((tag === 'A' || tag === 'AREA') && el.getAttribute && el.getAttribute('href') === null) {
    return false;
  }
  if ((tag === 'AUDIO' || tag === 'VIDEO') && el.getAttribute && el.getAttribute('controls') === null) {
    return false;
  }

  const contentEditableAttr = getAttr(el, 'contenteditable');
  if (contentEditableAttr !== null && contentEditableAttr.toLowerCase() === 'false') {
    const naturallyFocusable = NATURALLY_FOCUSABLE_TAGS.has(tag) || getAttr(el, 'tabindex') !== null;
    if (!naturallyFocusable) return false;
  }

  const tabIndexAttr = getAttr(el, 'tabindex');
  let tabIndex: number;
  if (typeof el.tabIndex === 'number') {
    tabIndex = el.tabIndex;
  } else if (tabIndexAttr !== null && tabIndexAttr.trim() !== '') {
    const parsed = Number(tabIndexAttr);
    tabIndex = Number.isFinite(parsed) ? parsed : -1;
  } else {
    const contentEditable =
      el.isContentEditable === true ||
      (contentEditableAttr !== null && contentEditableAttr.toLowerCase() !== 'false');
    tabIndex = NATURALLY_FOCUSABLE_TAGS.has(tag) || contentEditable ? 0 : -1;
  }
  if (tabIndex < 0 && !options.includeNegativeTabIndex) return false;

  if (!options.skipVisibilityCheck && typeof el.getClientRects === 'function') {
    const rects = el.getClientRects();
    if (rects && rects.length === 0) return false;
  }

  return true;
}

/** Collect Tab-focusable elements in DOM order from a root element. */
export function collectFocusableElements<T extends FocusableElementLike>(
  root: QueryRootLike<T> | null | undefined,
  options: FocusableFilterOptions = {}
): T[] {
  if (!root) return [];
  const nodes = Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR) as ArrayLike<T> | Iterable<T>);
  return nodes.filter((el) => isFocusableElement(el, options));
}

/** Pure Tab/Shift+Tab index calculation with wrap-around. */
export function getNextFocusIndex(currentIndex: number, count: number, shiftKey: boolean): number {
  if (count <= 0) return -1;
  if (currentIndex < 0) return shiftKey ? count - 1 : 0;
  if (shiftKey) return (currentIndex - 1 + count) % count;
  return (currentIndex + 1) % count;
}

/**
 * Resolve the element that should receive focus for a Tab keypress.
 * Returns null when the browser's native next/previous element can be used.
 */
export function resolveFocusTrapTarget<T extends FocusableElementLike>(
  elements: readonly T[],
  activeElement: FocusableElementLike | null | undefined,
  shiftKey: boolean
): T | null {
  if (elements.length === 0) return null;
  const currentIndex = activeElement ? elements.indexOf(activeElement as T) : -1;
  if (currentIndex === -1) {
    return shiftKey ? elements[elements.length - 1] : elements[0];
  }
  if (shiftKey && currentIndex === 0) return elements[elements.length - 1];
  if (!shiftKey && currentIndex === elements.length - 1) return elements[0];
  return null;
}

export interface ModalA11yOptions {
  /** Called when Escape is pressed inside the modal (unless inner handler stops propagation). */
  onEscape?: () => void;
  /** Optional selector or element to focus first; defaults to the first focusable element. */
  initialFocus?: string | HTMLElement | null;
  /** Restore focus to the element focused before opening (default true). */
  restoreFocus?: boolean;
  /** Allow Escape to call onEscape (default true). */
  closeOnEscape?: boolean;
}

export interface ModalA11yActionReturn {
  update(next: ModalA11yOptions): void;
  destroy(): void;
}

/**
 * Svelte action for modal/dialog roots.
 * Mount it on the dialog element rendered inside `{#if open}` so mount/destroy
 * align with open/close lifecycle.
 */
export function modalA11y(
  node: HTMLElement,
  options: ModalA11yOptions = {}
): ModalA11yActionReturn {
  let opts = options;
  const previousFocus =
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

  function focusElement(target: HTMLElement | null | undefined) {
    if (!target || typeof target.focus !== 'function') return false;
    target.focus();
    return document.activeElement === target;
  }

  function focusInitial() {
    if (typeof opts.initialFocus === 'string' && opts.initialFocus.trim() !== '') {
      const target = node.querySelector<HTMLElement>(opts.initialFocus);
      if (focusElement(target)) return;
    } else if (
      typeof HTMLElement !== 'undefined' &&
      opts.initialFocus instanceof HTMLElement &&
      focusElement(opts.initialFocus)
    ) {
      return;
    }

    const focusables = collectFocusableElements(node);
    if (focusables.length > 0) {
      if (focusElement(focusables[0] as unknown as HTMLElement)) return;
    }

    if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
    focusElement(node);
  }

  function handleKeydown(ev: KeyboardEvent) {
    if (ev.key === 'Escape' || ev.code === 'Escape') {
      if (opts.closeOnEscape !== false) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        opts.onEscape?.();
      }
      return;
    }

    if (ev.key !== 'Tab') return;
    const focusables = collectFocusableElements(node);
    if (focusables.length === 0) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
      node.focus();
      return;
    }

    const target = resolveFocusTrapTarget(
      focusables,
      document.activeElement as unknown as FocusableElementLike | null,
      ev.shiftKey
    );
    if (target) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      focusElement(target as unknown as HTMLElement);
    }
  }

  focusInitial();
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleKeydown);
  }

  return {
    update(next: ModalA11yOptions) {
      opts = next;
    },
    destroy() {
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', handleKeydown);
      }
      if (opts.restoreFocus === false) return;
      if (
        previousFocus &&
        previousFocus !== document.body &&
        previousFocus.isConnected !== false &&
        typeof previousFocus.focus === 'function'
      ) {
        previousFocus.focus();
      }
    },
  };
}
