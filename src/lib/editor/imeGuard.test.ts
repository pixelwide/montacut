import { describe, expect, it } from 'vitest';
import {
  createImeGuardState,
  evaluateImeKeyGuard,
  onCompositionEnd,
  onCompositionStart,
} from './imeGuard';

describe('Korean 2-set macOS WKWebView 3-layer IME guard', () => {
  it('Layer 2: delegates ALL keys including Escape/Enter/Space/Backspace when composing or keyCode 229', () => {
    const state = createImeGuardState();
    const inputEl = { tagName: 'INPUT' };
    onCompositionStart(state);

    for (const code of ['Escape', 'Enter', 'Space', 'Backspace', 'KeyJ', 'ArrowLeft']) {
      expect(evaluateImeKeyGuard({ code, target: inputEl }, state, 100)).toEqual({
        action: 'delegate_ime',
        reason: 'layer2_composing',
      });
    }

    onCompositionEnd(state, 100);
    // Synthetic keyCode 229 / Process key without compositionstart still caught by Layer 2
    expect(
      evaluateImeKeyGuard({ code: 'KeyA', key: 'Process', keyCode: 229, target: null }, state, 200)
    ).toEqual({
      action: 'delegate_ime',
      reason: 'layer2_composing',
    });
  });

  it('Layer 3: suppresses ghost Enter/Space/Escape arriving within 30ms after compositionend', () => {
    const state = createImeGuardState();
    onCompositionStart(state);
    onCompositionEnd(state, 1000);

    // 10ms after compositionend -> suppressed (counterexample preventing ghost shortcut leak)
    expect(evaluateImeKeyGuard({ code: 'Enter', target: null }, state, 1010)).toEqual({
      action: 'delegate_ime',
      reason: 'layer3_post_composition_ghost',
    });
    expect(evaluateImeKeyGuard({ code: 'Space', target: { tagName: 'TEXTAREA' } }, state, 1020)).toEqual({
      action: 'delegate_ime',
      reason: 'layer3_post_composition_ghost',
    });

    // 35ms after compositionend -> normal dispatch resumes
    expect(evaluateImeKeyGuard({ code: 'Space', target: null }, state, 1035)).toEqual({
      action: 'allow_shortcut',
    });
  });

  it('Layer 1: isolates focused inputs except Escape blur and Mod+Enter confirm', () => {
    const state = createImeGuardState();
    const textArea = { tagName: 'TEXTAREA' };

    expect(evaluateImeKeyGuard({ code: 'KeyJ', target: textArea }, state, 500)).toEqual({
      action: 'ignore_shortcut',
      reason: 'layer1_text_input_focused',
    });
    expect(
      evaluateImeKeyGuard({ code: 'Backspace', target: { tagName: 'DIV', isContentEditable: true } }, state, 500)
    ).toEqual({
      action: 'ignore_shortcut',
      reason: 'layer1_text_input_focused',
    });
    expect(evaluateImeKeyGuard({ code: 'Escape', target: textArea }, state, 500)).toEqual({
      action: 'blur_input',
      reason: 'layer1_escape_from_input',
    });
    expect(evaluateImeKeyGuard({ code: 'Enter', metaKey: true, target: textArea }, state, 500)).toEqual({
      action: 'commit_input',
      reason: 'layer1_mod_enter_from_input',
    });

    // Non-input target allows shortcut cleanly
    expect(evaluateImeKeyGuard({ code: 'KeyJ', target: { tagName: 'DIV' } }, state, 500)).toEqual({
      action: 'allow_shortcut',
    });
  });
});
