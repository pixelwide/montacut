import { describe, expect, it } from 'vitest';
import {
  collectFocusableElements,
  FOCUSABLE_SELECTOR,
  getNextFocusIndex,
  isFocusableElement,
  resolveFocusTrapTarget,
  type FocusableElementLike,
} from './modalA11y';

function fakeEl(partial: Partial<FocusableElementLike> & { tagName: string }): FocusableElementLike {
  const attrs = new Map<string, string>();
  return {
    ...partial,
    getAttribute: (name: string) => {
      if (partial.getAttribute) {
        const value = partial.getAttribute(name);
        if (value !== null) return value;
      }
      return attrs.get(name) ?? null;
    },
  };
}

function fakeRoot<T extends FocusableElementLike>(elements: T[]) {
  return {
    querySelectorAll(selector: string) {
      expect(selector).toBe(FOCUSABLE_SELECTOR);
      return elements;
    },
  };
}

describe('modalA11y focusable collection (pure, no jsdom)', () => {
  it('keeps only enabled, visible, tab-focusable elements in DOM order', () => {
    const closeBtn = fakeEl({ tagName: 'BUTTON', tabIndex: 0 });
    const disabledBtn = fakeEl({ tagName: 'BUTTON', tabIndex: 0, disabled: true });
    const hiddenInput = fakeEl({ tagName: 'INPUT', tabIndex: 0, type: 'hidden' });
    const skippedTab = fakeEl({ tagName: 'DIV', tabIndex: -1 });
    const textInput = fakeEl({ tagName: 'INPUT', tabIndex: 0, type: 'text' });
    const collapsed = fakeEl({
      tagName: 'BUTTON',
      tabIndex: 0,
      getClientRects: () => [],
    });

    const result = collectFocusableElements(
      fakeRoot([closeBtn, disabledBtn, hiddenInput, skippedTab, textInput, collapsed])
    );

    expect(result).toEqual([closeBtn, textInput]);
  });

  it('excludes aria-hidden, inert, hidden attr and contenteditable=false divs', () => {
    const ariaHidden = fakeEl({
      tagName: 'BUTTON',
      tabIndex: 0,
      getAttribute: (name) => (name === 'aria-hidden' ? 'true' : null),
    });
    const hiddenAttr = fakeEl({
      tagName: 'BUTTON',
      tabIndex: 0,
      getAttribute: (name) => (name === 'hidden' ? '' : null),
    });
    const inert = fakeEl({
      tagName: 'BUTTON',
      tabIndex: 0,
      getAttribute: (name) => (name === 'inert' ? '' : null),
    });
    const ceFalse = fakeEl({
      tagName: 'DIV',
      tabIndex: 0,
      getAttribute: (name) => (name === 'contenteditable' ? 'false' : null),
    });
    const linkWithoutHref = fakeEl({ tagName: 'A', tabIndex: 0 });

    const result = collectFocusableElements(
      fakeRoot([ariaHidden, hiddenAttr, inert, ceFalse, linkWithoutHref])
    );
    expect(result).toEqual([]);
  });

  it('uses natural tab order defaults when tabIndex is not provided', () => {
    expect(isFocusableElement({ tagName: 'BUTTON' })).toBe(true);
    expect(isFocusableElement({ tagName: 'DIV' })).toBe(false);
    expect(isFocusableElement({ tagName: 'DIV', getAttribute: (n) => (n === 'tabindex' ? '0' : null) })).toBe(true);
    expect(
      isFocusableElement(
        { tagName: 'DIV', getAttribute: (n) => (n === 'contenteditable' ? 'true' : null) }
      )
    ).toBe(true);
  });

  it('can include negative tabindex elements when explicitly requested', () => {
    const root = fakeRoot([fakeEl({ tagName: 'DIV', tabIndex: -1 })]);
    expect(collectFocusableElements(root)).toEqual([]);
    expect(collectFocusableElements(root, { includeNegativeTabIndex: true })).toHaveLength(1);
  });
});

describe('modalA11y tab trap math (pure)', () => {
  it('wraps forward and backward at boundaries', () => {
    expect(getNextFocusIndex(0, 3, false)).toBe(1);
    expect(getNextFocusIndex(2, 3, false)).toBe(0);
    expect(getNextFocusIndex(0, 3, true)).toBe(2);
    expect(getNextFocusIndex(2, 3, true)).toBe(1);
    expect(getNextFocusIndex(-1, 3, false)).toBe(0);
    expect(getNextFocusIndex(-1, 3, true)).toBe(2);
    expect(getNextFocusIndex(0, 0, false)).toBe(-1);
  });

  it('only intercepts at the first/last boundary or when focus is outside the list', () => {
    const first = fakeEl({ tagName: 'BUTTON', tabIndex: 0 });
    const middle = fakeEl({ tagName: 'INPUT', tabIndex: 0 });
    const last = fakeEl({ tagName: 'BUTTON', tabIndex: 0 });
    const outside = fakeEl({ tagName: 'BUTTON', tabIndex: 0 });
    const elements = [first, middle, last];

    expect(resolveFocusTrapTarget(elements, first, true)).toBe(last);
    expect(resolveFocusTrapTarget(elements, last, false)).toBe(first);
    expect(resolveFocusTrapTarget(elements, middle, false)).toBeNull();
    expect(resolveFocusTrapTarget(elements, middle, true)).toBeNull();
    expect(resolveFocusTrapTarget(elements, outside, false)).toBe(first);
    expect(resolveFocusTrapTarget(elements, outside, true)).toBe(last);
    expect(resolveFocusTrapTarget([], outside, false)).toBeNull();
  });
});
