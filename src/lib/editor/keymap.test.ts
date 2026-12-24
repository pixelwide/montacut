import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  createCustomKeymapDoc,
  deleteActionIsRipple,
  eventToBinding,
  formatBindingBadge,
  getOsReservedSignatures,
  matchAction,
  parseCustomKeymapDoc,
  resolveEffectiveKeymap,
  validateKeymap,
  type KeyEventLike,
} from './keymap';
import type { HostOs } from './hostPlatform';
import { ACTION_CATALOG, KEYMAP_PRESETS, k, type ActionId, type KeyBinding, type PresetId } from './keymapPresets';

const ALL_PRESETS: PresetId[] = ['fcp', 'premiere', 'resolve', 'capcut'];
const ALL_HOST_OSES: HostOs[] = ['macos', 'windows', 'linux'];

function bindingToCombo(b: KeyBinding): string {
  const parts: string[] = [];
  if (b.mod) parts.push('Cmd');
  if (b.ctrl) parts.push('Ctrl');
  if (b.alt) parts.push('Alt');
  if (b.shift) parts.push('Shift');
  let key = b.code;
  if (key.startsWith('Key')) key = key.slice(3);
  else if (key.startsWith('Digit')) key = key.slice(5);
  else if (key === 'Comma') key = ',';
  else if (key === 'Period') key = '.';
  else if (key === 'Equal') key = '=';
  else if (key === 'Minus') key = '-';
  else if (key === 'BracketLeft') key = '[';
  else if (key === 'BracketRight') key = ']';
  parts.push(key);
  return parts.join('+');
}

function bindingToEvent(b: KeyBinding, hostOs: HostOs): KeyEventLike {
  if (hostOs === 'macos') {
    return {
      code: b.code,
      metaKey: b.mod,
      ctrlKey: b.ctrl,
      shiftKey: b.shift,
      altKey: b.alt,
    };
  }
  return {
    code: b.code,
    metaKey: false,
    ctrlKey: b.mod || b.ctrl,
    shiftKey: b.shift,
    altKey: b.alt,
  };
}

describe('shipped preset JSON matches runtime presets for every action', () => {
  it('has identical bindings in scripts/keymap/presets/*.json and KEYMAP_PRESETS', () => {
    const presetsDir = fileURLToPath(new URL('../../../scripts/keymap/presets', import.meta.url));
    for (const preset of ALL_PRESETS) {
      const doc = JSON.parse(readFileSync(`${presetsDir}/${preset}.json`, 'utf8')) as {
        preset: string;
        bindings: Array<{ id: string; combo: string }>;
      };
      expect(doc.preset, `preset field in ${preset}.json`).toBe(preset);
      const jsonById = new Map(doc.bindings.map((b) => [b.id, b.combo]));
      const runtimeIds = Object.keys(KEYMAP_PRESETS[preset]);
      expect(jsonById.size, `duplicate/missing ids in ${preset}.json`).toBe(doc.bindings.length);
      expect([...jsonById.keys()].sort(), `action ids in ${preset}.json`).toEqual([...runtimeIds].sort());
      for (const id of runtimeIds as ActionId[]) {
        expect(jsonById.get(id), `${preset}.json ${id}`).toBe(bindingToCombo(KEYMAP_PRESETS[preset][id]));
      }
      expect(runtimeIds.sort()).toEqual(ACTION_CATALOG.map((a) => a.id).sort());
    }
  });
});

describe('keymap 31+7 actions x 4 presets 0-conflict & physical key matching', () => {
  it('verifies all 38 catalog actions exist and have zero conflicts across all 4 presets', () => {
    expect(ACTION_CATALOG.length).toBe(39);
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
      // V toggles clip enabled/disabled across every preset (including Premiere).
      expect(matchAction({ code: 'KeyV' }, resolved)).toBe('ACT-31');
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
      // FCP/CapCut dedicated Delete (forward delete) is explicit ripple delete too.
      const forwardDel = matchAction({ code: 'Delete' }, resolved);
      expect(forwardDel).toBe('ACT-18');
      expect(deleteActionIsRipple(forwardDel!)).toBe(true);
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

describe('3-OS keymap matrix: 4 presets x 3 OS x all actions 0-conflict & 100% matching', () => {
  it('resolves every action without conflicts and matches its binding on macOS/Windows/Linux', () => {
    for (const hostOs of ALL_HOST_OSES) {
      for (const preset of ALL_PRESETS) {
        const resolved = resolveEffectiveKeymap(preset, {}, hostOs);
        expect(validateKeymap(resolved, hostOs), `hostOs=${hostOs} preset=${preset}`).toEqual([]);
        for (const meta of ACTION_CATALOG) {
          const binding = resolved[meta.id];
          expect(binding, `missing binding hostOs=${hostOs} preset=${preset} action=${meta.id}`).not.toBeNull();
          const matched = matchAction(bindingToEvent(binding!, hostOs), resolved, hostOs);
          expect(matched, `hostOs=${hostOs} preset=${preset} action=${meta.id}`).toBe(meta.id);
        }
      }
    }
  });

  it('fixes Ctrl+1/2/3 read-only A/B slots on non-macOS while preserving macOS Ctrl+1/2/3', () => {
    for (const preset of ALL_PRESETS) {
      const mac = resolveEffectiveKeymap(preset, {}, 'macos');
      expect(mac['REV-ORIG']).toEqual(k('Digit1', { ctrl: true }));
      expect(matchAction({ code: 'Digit1', ctrlKey: true }, mac, 'macos')).toBe('REV-ORIG');
      expect(matchAction({ code: 'Digit2', ctrlKey: true }, mac, 'macos')).toBe('REV-A');
      expect(matchAction({ code: 'Digit3', ctrlKey: true }, mac, 'macos')).toBe('REV-B');

      for (const hostOs of ['windows', 'linux'] as HostOs[]) {
        const resolved = resolveEffectiveKeymap(preset, {}, hostOs);
        expect(resolved['REV-ORIG']).toEqual(k('Digit1', { mod: true }));
        expect(matchAction({ code: 'Digit1', ctrlKey: true }, resolved, hostOs)).toBe('REV-ORIG');
        expect(matchAction({ code: 'Digit2', ctrlKey: true }, resolved, hostOs)).toBe('REV-A');
        expect(matchAction({ code: 'Digit3', ctrlKey: true }, resolved, hostOs)).toBe('REV-B');
        // Auxiliary Alt+1/2/3 fallback also resolves without conflicts.
        expect(matchAction({ code: 'Digit1', altKey: true }, resolved, hostOs)).toBe('REV-ORIG');
        expect(matchAction({ code: 'Digit2', altKey: true }, resolved, hostOs)).toBe('REV-A');
        expect(matchAction({ code: 'Digit3', altKey: true }, resolved, hostOs)).toBe('REV-B');
      }
    }
  });

  it('maps Ctrl to mod on non-macOS and preserves Cmd/Ctrl separation on macOS', () => {
    expect(eventToBinding({ code: 'KeyS', ctrlKey: true }, 'windows')).toEqual({
      code: 'KeyS',
      mod: true,
      ctrl: false,
      shift: false,
      alt: false,
    });
    expect(eventToBinding({ code: 'Digit1', ctrlKey: true }, false)).toEqual({
      code: 'Digit1',
      mod: true,
      ctrl: false,
      shift: false,
      alt: false,
    });
    expect(eventToBinding({ code: 'Digit1', ctrlKey: true }, true)).toEqual({
      code: 'Digit1',
      mod: false,
      ctrl: true,
      shift: false,
      alt: false,
    });
    expect(eventToBinding({ code: 'KeyS', metaKey: true }, 'macos')).toEqual({
      code: 'KeyS',
      mod: true,
      ctrl: false,
      shift: false,
      alt: false,
    });
    expect(formatBindingBadge(k('KeyS', { mod: true }), 'macos')).toBe('Cmd+S');
    expect(formatBindingBadge(k('KeyS', { mod: true }), 'windows')).toBe('Ctrl+S');
    expect(formatBindingBadge(k('KeyS', { alt: true }), 'linux')).toBe('Alt+S');
  });

  it('exposes OS-specific reserved signature sets and validates against them', () => {
    expect([...getOsReservedSignatures('macos')]).toEqual([
      'M:KeyH',
      'M:KeyQ',
      'M:KeyW',
      'M:KeyM',
      'M:Space',
      'C:Space',
    ]);
    expect([...getOsReservedSignatures('windows')]).toEqual([
      'A:F4',
      'A:Tab',
      'M:KeyW',
      'M:KeyQ',
      'C:A:Delete',
    ]);
    expect([...getOsReservedSignatures('linux')]).toEqual([
      'A:F4',
      'A:Tab',
      'S:Space',
      'M:KeyQ',
      'M:KeyW',
    ]);

    const windowsReserved = resolveEffectiveKeymap(
      'fcp',
      { 'ACT-14': k('F4', { alt: true }) },
      'windows'
    );
    expect(
      validateKeymap(windowsReserved, 'windows').some(
        (c) => c.reason === 'os_reserved' && c.signature === 'A:F4' && c.actionIds.includes('ACT-14')
      )
    ).toBe(true);

    const linuxReserved = resolveEffectiveKeymap(
      'fcp',
      { 'ACT-14': k('Space', { shift: true }) },
      'linux'
    );
    expect(
      validateKeymap(linuxReserved, 'linux').some(
        (c) => c.reason === 'os_reserved' && c.signature === 'S:Space' && c.actionIds.includes('ACT-14')
      )
    ).toBe(true);

    // macOS reserved set does not flag Windows/Linux-only signatures.
    const macCheck = resolveEffectiveKeymap('fcp', { 'ACT-14': k('F4', { alt: true }) }, 'macos');
    expect(validateKeymap(macCheck, 'macos')).toEqual([]);
  });
});
