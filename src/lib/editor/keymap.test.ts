import { describe, expect, it } from 'vitest';
import {
  createCustomKeymapDoc,
  deleteActionIsRipple,
  matchAction,
  parseCustomKeymapDoc,
  resolveEffectiveKeymap,
  validateKeymap,
} from './keymap';
import { ACTION_CATALOG, KEYMAP_PRESETS, k, type PresetId } from './keymapPresets';

const ALL_PRESETS: PresetId[] = ['fcp', 'premiere', 'resolve', 'capcut'];

describe('keymap 30+7 actions x 4 presets 0-conflict & physical key matching', () => {
  it('verifies all 37 catalog actions exist and have zero conflicts across all 4 presets', () => {
    expect(ACTION_CATALOG.length).toBe(37);
    for (const preset of ALL_PRESETS) {
      const resolved = resolveEffectiveKeymap(preset);
      const conflicts = validateKeymap(resolved);
      expect(conflicts, `preset=${preset}`).toEqual([]);
      // Core navigation ADR-03 preservation across every preset
      expect(matchAction({ code: 'Space' }, resolved)).toBe('ACT-01');
      expect(matchAction({ code: 'KeyJ' }, resolved)).toBe('ACT-02');
      expect(matchAction({ code: 'KeyK' }, resolved)).toBe('ACT-03');
      expect(matchAction({ code: 'KeyL' }, resolved)).toBe('ACT-04');
      expect(matchAction({ code: 'ArrowLeft' }, resolved)).toBe('ACT-05');
      expect(matchAction({ code: 'ArrowRight' }, resolved)).toBe('ACT-06');
      expect(matchAction({ code: 'ArrowUp' }, resolved)).toBe('ACT-07');
      expect(matchAction({ code: 'ArrowDown' }, resolved)).toBe('ACT-08');
      expect(matchAction({ code: 'KeyI' }, resolved)).toBe('ACT-09');
      expect(matchAction({ code: 'KeyO' }, resolved)).toBe('ACT-10');
      // Read-only A/B slots Ctrl+1/2/3 preserved identically across every preset
      expect(matchAction({ code: 'Digit1', ctrlKey: true }, resolved)).toBe('REV-ORIG');
      expect(matchAction({ code: 'Digit2', ctrlKey: true }, resolved)).toBe('REV-A');
      expect(matchAction({ code: 'Digit3', ctrlKey: true }, resolved)).toBe('REV-B');
    }
  });

  it('preserves DR-01 non-ripple default delete across all presets', () => {
    for (const preset of ALL_PRESETS) {
      const resolved = resolveEffectiveKeymap(preset);
      const defaultDel = matchAction({ code: 'Backspace' }, resolved);
      const explicitRippleDel = matchAction({ code: 'Backspace', shiftKey: true }, resolved);
      expect(defaultDel).toBe('ACT-17');
      expect(deleteActionIsRipple(defaultDel!)).toBe(false);
      expect(explicitRippleDel).toBe('ACT-18');
      expect(deleteActionIsRipple(explicitRippleDel!)).toBe(true);
    }
  });

  it('detects injected custom binding duplicate and OS-reserved collisions', () => {
    const dup = resolveEffectiveKeymap('fcp', {
      'ACT-11': KEYMAP_PRESETS.fcp['ACT-12'], // KeyA clashes with ACT-12
    });
    const dupConflicts = validateKeymap(dup);
    expect(dupConflicts.some((c) => c.reason === 'duplicate_binding' && c.actionIds.includes('ACT-11'))).toBe(
      true
    );

    const reserved = resolveEffectiveKeymap('premiere', {
      'ACT-14': k('Space', { mod: true }), // Cmd+Space forbidden OS reserved
    });
    const resConflicts = validateKeymap(reserved);
    expect(resConflicts.some((c) => c.reason === 'os_reserved' && c.signature === 'M:Space')).toBe(
      true
    );
  });

  it('matches physical KeyboardEvent.code even when Korean IME alters key string', () => {
    const fcp = resolveEffectiveKeymap('fcp');
    // Simulates macOS WKWebView Korean 2-set emitting key='ㅓ' with physical code='KeyJ'
    expect(matchAction({ code: 'KeyJ' }, fcp)).toBe('ACT-02');
    expect(matchAction({ code: 'KeyB' }, fcp)).toBe('ACT-13');
    // Premiere binds KeyS (Snap) and Cmd+KeyS (Save) cleanly without conflict
    const pr = resolveEffectiveKeymap('premiere');
    expect(matchAction({ code: 'KeyS' }, pr)).toBe('ACT-23');
    expect(matchAction({ code: 'KeyS', metaKey: true }, pr)).toBe('ACT-28');
  });

  it('round-trips keymap.v1 JSON safely', () => {
    const doc = createCustomKeymapDoc('resolve', { 'ACT-30': k('KeyG') });
    const parsed = parseCustomKeymapDoc(JSON.parse(JSON.stringify(doc)));
    expect(parsed).toEqual(doc);
    expect(validateKeymap(resolveEffectiveKeymap(parsed!.base_preset, parsed!.overrides))).toEqual([]);
  });
});
