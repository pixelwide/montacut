import {
  ACTION_CATALOG,
  KEYMAP_PRESETS,
  type ActionId,
  type KeyBinding,
  type PresetId,
} from './keymapPresets';
import type { HostOs } from './hostPlatform';

type HostOsOrIsMac = HostOs | boolean;

function normalizeHostOs(value: HostOsOrIsMac | undefined): HostOs {
  if (value === undefined) return 'macos';
  if (typeof value === 'boolean') return value ? 'macos' : 'windows';
  return value;
}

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

const OS_RESERVED_BY_HOST: Record<HostOs, readonly string[]> = {
  macos: ['M:KeyH', 'M:KeyQ', 'M:KeyW', 'M:KeyM', 'M:Space', 'C:Space'],
  windows: ['A:F4', 'A:Tab', 'M:KeyW', 'M:KeyQ', 'C:A:Delete'],
  linux: ['A:F4', 'A:Tab', 'S:Space', 'M:KeyQ', 'M:KeyW'],
};

export function getOsReservedSignatures(hostOs: HostOs = 'macos'): ReadonlySet<string> {
  return new Set<string>(OS_RESERVED_BY_HOST[hostOs]);
}

export const OS_RESERVED_SIGNATURES: ReadonlySet<string> = getOsReservedSignatures('macos');

export function bindingSignature(b: KeyBinding): string {
  const mods: string[] = [];
  if (b.mod) mods.push('M');
  if (b.ctrl) mods.push('C');
  if (b.shift) mods.push('S');
  if (b.alt) mods.push('A');
  return `${mods.join('')}:${b.code}`;
}

export function formatBindingBadge(
  b: KeyBinding | null | undefined,
  hostOsOrIsMac: HostOsOrIsMac = 'macos'
): string {
  if (!b) return '미할당';
  const isMac = normalizeHostOs(hostOsOrIsMac) === 'macos';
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
  overrides: Partial<Record<ActionId, KeyBinding | null>> = {},
  hostOs: HostOs = 'macos'
): Record<ActionId, KeyBinding | null> {
  const base = KEYMAP_PRESETS[preset];
  const merged: Partial<Record<ActionId, KeyBinding | null>> = {};
  for (const meta of ACTION_CATALOG) {
    if (Object.prototype.hasOwnProperty.call(overrides, meta.id)) {
      merged[meta.id] = overrides[meta.id] ?? null;
    } else {
      const binding = base[meta.id];
      // macOS keeps Ctrl+1/2/3 (ctrl=true). Windows/Linux map Ctrl to mod, so the
      // fixed read-only A/B slots use Ctrl+1/2/3 through mod=true instead.
      if (
        hostOs !== 'macos' &&
        (meta.id === 'REV-ORIG' || meta.id === 'REV-A' || meta.id === 'REV-B') &&
        binding &&
        binding.ctrl
      ) {
        merged[meta.id] = { ...binding, ctrl: false, mod: true };
      } else {
        merged[meta.id] = binding;
      }
    }
  }
  return merged as Record<ActionId, KeyBinding | null>;
}

export function validateKeymap(
  bindings: Record<ActionId, KeyBinding | null>,
  hostOsOrIsMac: HostOsOrIsMac = 'macos'
): KeymapConflict[] {
  const hostOs = normalizeHostOs(hostOsOrIsMac);
  const reserved = getOsReservedSignatures(hostOs);
  const conflicts: KeymapConflict[] = [];
  const bySig = new Map<string, ActionId[]>();

  for (const meta of ACTION_CATALOG) {
    const binding = bindings[meta.id];
    if (!binding) continue;
    const sig = bindingSignature(binding);
    if (reserved.has(sig)) {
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

export function eventToBinding(
  ev: KeyEventLike,
  hostOsOrIsMac: HostOsOrIsMac = 'macos'
): KeyBinding {
  const isMac = normalizeHostOs(hostOsOrIsMac) === 'macos';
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
  hostOsOrIsMac: HostOsOrIsMac = 'macos'
): ActionId | null {
  const hostOs = normalizeHostOs(hostOsOrIsMac);
  const sig = bindingSignature(eventToBinding(ev, hostOs));
  for (const meta of ACTION_CATALOG) {
    const b = bindings[meta.id];
    if (b && bindingSignature(b) === sig) {
      return meta.id;
    }
  }
  // FCP/CapCut convention: the dedicated forward-Delete key (⌦ / Delete) is an
  // explicit ripple delete, while Backspace remains the DR-01 non-ripple default
  // and Shift+Backspace keeps its explicit ripple binding.
  if (
    ev.code === 'Delete' &&
    !ev.metaKey &&
    !ev.ctrlKey &&
    !ev.altKey &&
    !ev.shiftKey &&
    bindings['ACT-18']
  ) {
    return 'ACT-18';
  }
  // Non-macOS auxiliary Alt+1/2/3 mapping for the fixed read-only A/B slots.
  if (
    hostOs !== 'macos' &&
    ev.altKey &&
    !ev.ctrlKey &&
    !ev.metaKey &&
    !ev.shiftKey
  ) {
    const aux: Partial<Record<string, ActionId>> = {
      Digit1: 'REV-ORIG',
      Digit2: 'REV-A',
      Digit3: 'REV-B',
    };
    const actionId = aux[ev.code];
    if (actionId && bindings[actionId]) return actionId;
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
