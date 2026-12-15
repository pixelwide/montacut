export interface TargetElementLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

export interface KeyGuardEventLike {
  code: string;
  key?: string;
  keyCode?: number;
  isComposing?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  target?: TargetElementLike | null;
}

export interface ImeGuardState {
  isComposing: boolean;
  lastCompositionEndMs: number;
}

export const COMPOSITION_END_GHOST_MS = 30;
const GHOST_GUARD_CODES = new Set(['Enter', 'NumpadEnter', 'Space', 'Escape']);

export function createImeGuardState(): ImeGuardState {
  return {
    isComposing: false,
    lastCompositionEndMs: -Infinity,
  };
}

export function onCompositionStart(state: ImeGuardState): void {
  state.isComposing = true;
}

export function onCompositionEnd(state: ImeGuardState, nowMs = performance.now()): void {
  state.isComposing = false;
  state.lastCompositionEndMs = nowMs;
}

export function isTextInputTarget(target: TargetElementLike | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (target.isContentEditable) return true;
  if (target.getAttribute && target.getAttribute('contenteditable') === 'true') {
    return true;
  }
  return false;
}

export type GuardDecision =
  | { action: 'delegate_ime'; reason: 'layer2_composing' | 'layer3_post_composition_ghost' }
  | { action: 'blur_input'; reason: 'layer1_escape_from_input' }
  | { action: 'commit_input'; reason: 'layer1_mod_enter_from_input' }
  | { action: 'ignore_shortcut'; reason: 'layer1_text_input_focused' }
  | { action: 'allow_shortcut' };

/**
 * 3-layer Korean 2-set IME guard for macOS WKWebView:
 * Layer 1: Focus gate on INPUT/TEXTAREA/SELECT/[contenteditable="true"].
 * Layer 2: Active IME composition (`state.isComposing`, `ev.isComposing`, `keyCode===229`, `key==='Process'`).
 * Layer 3: 30ms post-compositionend ghost Enter/Space/Escape suppression.
 */
export function evaluateImeKeyGuard(
  ev: KeyGuardEventLike,
  state: ImeGuardState,
  nowMs = performance.now(),
  isMac = true
): GuardDecision {
  // Layer 2 must run first so composition Escape/Enter/Space delegates cleanly to OS IME
  if (
    state.isComposing ||
    ev.isComposing === true ||
    ev.keyCode === 229 ||
    ev.key === 'Process'
  ) {
    return { action: 'delegate_ime', reason: 'layer2_composing' };
  }

  // Layer 3 blocks WKWebView's stray post-compositionend Enter/Space/Escape within 30ms
  const sinceEnd = nowMs - state.lastCompositionEndMs;
  if (sinceEnd >= 0 && sinceEnd <= COMPOSITION_END_GHOST_MS && GHOST_GUARD_CODES.has(ev.code)) {
    return { action: 'delegate_ime', reason: 'layer3_post_composition_ghost' };
  }

  // Layer 1 isolates text inputs while leaving Escape blur & Mod+Enter confirm available
  if (isTextInputTarget(ev.target)) {
    const modPressed = isMac ? Boolean(ev.metaKey) : Boolean(ev.ctrlKey);
    if (ev.code === 'Escape') {
      return { action: 'blur_input', reason: 'layer1_escape_from_input' };
    }
    if (modPressed && (ev.code === 'Enter' || ev.code === 'NumpadEnter')) {
      return { action: 'commit_input', reason: 'layer1_mod_enter_from_input' };
    }
    return { action: 'ignore_shortcut', reason: 'layer1_text_input_focused' };
  }

  return { action: 'allow_shortcut' };
}
