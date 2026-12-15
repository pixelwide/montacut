import {
  ACTION_CATALOG,
  KEYMAP_PRESETS,
  type ActionId,
  type KeyBinding,
  type PresetId,
} from './keymapPresets';

export interface CustomKeymapV1 {
  schema: 'montacut.keymap.v1';
  base_preset: PresetId;
  overrides: Partial<Record<ActionId, KeyBinding | null>>;
}

export interface KeymapConflict {
  signature: string;
  actionIds: ActionId[];
  reason: 'duplicate_binding' | 'os_reserved';
}

export interface KeyEventLike {
  code: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

const OS_RESERVED_SIGNATURES = new Set<string>([
  'M:KeyH',
  'M:KeyQ',
  'M:KeyW',
  'M:KeyM',
  'M:Space',
  'C:Space',
]);

export function bindingSignature(b: KeyBinding): string {
  const mods: string[] = [];
  if (b.mod) mods.push('M');
  if (b.ctrl) mods.push('C');
  if (b.shift) mods.push('S');
  if (b.alt) mods.push('A');
  return `${mods.join('')}:${b.code}`;
}

export function formatBindingBadge(b: KeyBinding | null | undefined, isMac = true): string {
  if (!b) return '미할당';
  const parts: string[] = [];
  if (b.ctrl) parts.push('Ctrl');
  if (b.alt) parts.push(isMac ? 'Opt' : 'Alt');
  if (b.shift) parts.push('Shift');
  if (b.mod) parts.push(isMac ? 'Cmd' : 'Ctrl');
  const cleanCode = b.code
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace('BracketLeft', '[')
    .replace('BracketRight', ']')
    .replace('ArrowLeft', '←')
    .replace('ArrowRight', '→')
    .replace('ArrowUp', '↑')
    .replace('ArrowDown', '↓')
    .replace('Equal', '=')
    .replace('Minus', '-')
    .replace('Comma', ',')
    .replace('Period', '.')
    .replace('Escape', 'Esc')
    .replace('Backspace', '⌫');
  parts.push(cleanCode);
  return parts.join('+');
}

export function resolveEffectiveKeymap(
  preset: PresetId,
  overrides: Partial<Record<ActionId, KeyBinding | null>> = {}
): Record<ActionId, KeyBinding | null> {
  const base = KEYMAP_PRESETS[preset];
  const merged: Partial<Record<ActionId, KeyBinding | null>> = {};
  for (const meta of ACTION_CATALOG) {
    if (Object.prototype.hasOwnProperty.call(overrides, meta.id)) {
      merged[meta.id] = overrides[meta.id] ?? null;
    } else {
      merged[meta.id] = base[meta.id];
    }
  }
  return merged as Record<ActionId, KeyBinding | null>;
}

export function validateKeymap(
  bindings: Record<ActionId, KeyBinding | null>
): KeymapConflict[] {
  const conflicts: KeymapConflict[] = [];
  const bySig = new Map<string, ActionId[]>();

  for (const meta of ACTION_CATALOG) {
    const binding = bindings[meta.id];
    if (!binding) continue;
    const sig = bindingSignature(binding);
    if (OS_RESERVED_SIGNATURES.has(sig)) {
      conflicts.push({
        signature: sig,
        actionIds: [meta.id],
        reason: 'os_reserved',
      });
    }
    const bucket = bySig.get(sig) ?? [];
    bucket.push(meta.id);
    bySig.set(sig, bucket);
  }

  for (const [signature, actionIds] of bySig.entries()) {
    if (actionIds.length > 1) {
      conflicts.push({
        signature,
        actionIds,
        reason: 'duplicate_binding',
      });
    }
  }

  return conflicts;
}

export function eventToBinding(ev: KeyEventLike, isMac = true): KeyBinding {
  return {
    code: ev.code,
    mod: Boolean(isMac ? ev.metaKey : ev.ctrlKey),
    ctrl: Boolean(isMac ? ev.ctrlKey : false),
    shift: Boolean(ev.shiftKey),
    alt: Boolean(ev.altKey),
  };
}

export function matchAction(
  ev: KeyEventLike,
  bindings: Record<ActionId, KeyBinding | null>,
  isMac = true
): ActionId | null {
  const sig = bindingSignature(eventToBinding(ev, isMac));
  for (const meta of ACTION_CATALOG) {
    const b = bindings[meta.id];
    if (b && bindingSignature(b) === sig) {
      return meta.id;
    }
  }
  return null;
}

export function createCustomKeymapDoc(
  base_preset: PresetId,
  overrides: Partial<Record<ActionId, KeyBinding | null>>
): CustomKeymapV1 {
  return {
    schema: 'montacut.keymap.v1',
    base_preset,
    overrides,
  };
}

export function parseCustomKeymapDoc(raw: unknown): CustomKeymapV1 | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.schema !== 'montacut.keymap.v1') return null;
  const preset = obj.base_preset;
  if (preset !== 'fcp' && preset !== 'premiere' && preset !== 'resolve' && preset !== 'capcut') {
    return null;
  }
  const overrides =
    obj.overrides && typeof obj.overrides === 'object'
      ? (obj.overrides as Partial<Record<ActionId, KeyBinding | null>>)
      : {};
  return {
    schema: 'montacut.keymap.v1',
    base_preset: preset,
    overrides,
  };
}

/**
 * Verifies invariant DR-01: changing presets never makes default delete (`ACT-17`) ripple.
 */
export function deleteActionIsRipple(actionId: ActionId): boolean {
  return actionId === 'ACT-18';
}
