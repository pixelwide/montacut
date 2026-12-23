#!/usr/bin/env node
/**
 * Keymap preset validator.
 *
 * Usage:
 *   node scripts/keymap/validate_keymap_presets.mjs [presetsDirOrFile] [--json|--text|--both]
 *
 * Validates:
 *   - preset document schema (schema version, preset name, bindings)
 *   - per-binding schema (command id, key combo, category)
 *   - duplicate command ids and duplicate/conflicting key combos
 *   - macOS OS-reserved chord conflicts (Cmd+H/Q/W/M/Space, Ctrl+Space)
 *   - missing required commands
 *
 * Exit code: 0 when every preset is valid, 1 when errors are found or input is invalid.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PRESET_SCHEMA = 'montacut.keymap.preset.v1';

export const ALLOWED_CATEGORIES = new Set([
  'playback',
  'edit',
  'view',
  'marker',
  'tool',
  'project',
  'review',
  'auxiliary',
]);

export const REQUIRED_COMMANDS = [
  'ACT-01', 'ACT-02', 'ACT-03', 'ACT-04', 'ACT-05',
  'ACT-06', 'ACT-07', 'ACT-08', 'ACT-09', 'ACT-10',
  'ACT-11', 'ACT-12', 'ACT-13', 'ACT-14', 'ACT-15',
  'ACT-16', 'ACT-17', 'ACT-18', 'ACT-19', 'ACT-20',
  'ACT-21', 'ACT-22', 'ACT-23', 'ACT-24', 'ACT-25',
  'ACT-26', 'ACT-27', 'ACT-28', 'ACT-29', 'ACT-30', 'ACT-31',
  'AUX-ESC', 'AUX-STEP5L', 'AUX-STEP5R', 'AUX-PREVMARKER',
  'REV-ORIG', 'REV-A', 'REV-B',
];

export const RESERVED_CHORDS = new Set([
  'cmd+h',
  'cmd+q',
  'cmd+w',
  'cmd+m',
  'cmd+space',
  'ctrl+space',
]);

const COMMAND_ID_RE = /^[A-Z][A-Z0-9]*-[A-Z0-9]+$/;
const MODIFIER_ORDER = ['Cmd', 'Ctrl', 'Alt', 'Shift'];
const MODIFIER_MAP = new Map([
  ['cmd', 'Cmd'],
  ['ctrl', 'Ctrl'],
  ['alt', 'Alt'],
  ['shift', 'Shift'],
]);

const NAMED_KEYS = new Map([
  ['space', 'Space'],
  ['escape', 'Escape'],
  ['esc', 'Escape'],
  ['backspace', 'Backspace'],
  ['delete', 'Delete'],
  ['del', 'Delete'],
  ['enter', 'Enter'],
  ['return', 'Enter'],
  ['tab', 'Tab'],
  ['insert', 'Insert'],
  ['ins', 'Insert'],
  ['home', 'Home'],
  ['end', 'End'],
  ['pageup', 'PageUp'],
  ['pagedown', 'PageDown'],
  ['arrowleft', 'ArrowLeft'],
  ['arrowright', 'ArrowRight'],
  ['arrowup', 'ArrowUp'],
  ['arrowdown', 'ArrowDown'],
  ['comma', 'Comma'],
  ['period', 'Period'],
  ['bracketleft', 'BracketLeft'],
  ['bracketright', 'BracketRight'],
  ['slash', 'Slash'],
  ['backslash', 'Backslash'],
  ['semicolon', 'Semicolon'],
  ['quote', 'Quote'],
  ['minus', 'Minus'],
  ['equal', 'Equal'],
  ['backquote', 'Backquote'],
  ...Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, `F${i + 1}`]),
]);

const PUNCTUATION_KEYS = new Set(['=', '-', '[', ']', ',', '.', '/', ';', "'", '`', '\\']);

export function normalizeKey(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  const lower = raw.toLowerCase();
  if (NAMED_KEYS.has(lower)) return NAMED_KEYS.get(lower);
  if (/^[A-Za-z0-9]$/.test(raw)) return raw.toUpperCase();
  if (raw.length === 1 && PUNCTUATION_KEYS.has(raw)) return raw;
  return null;
}

export function parseCombo(combo) {
  if (typeof combo !== 'string' || combo.length === 0 || combo !== combo.trim()) {
    return { ok: false, error: 'key combo must be a non-empty string without surrounding whitespace' };
  }
  const tokens = combo.split('+');
  if (tokens.some((t) => t.length === 0)) {
    return { ok: false, error: `empty token in key combo "${combo}"` };
  }
  const modifiers = new Set();
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const mod = MODIFIER_MAP.get(tokens[i].toLowerCase());
    if (!mod) {
      return { ok: false, error: `unknown modifier "${tokens[i]}" in "${combo}"` };
    }
    if (modifiers.has(mod)) {
      return { ok: false, error: `duplicate modifier "${mod}" in "${combo}"` };
    }
    modifiers.add(mod);
  }
  const last = tokens[tokens.length - 1];
  if (MODIFIER_MAP.has(last.toLowerCase())) {
    return { ok: false, error: `missing key after modifier in "${combo}"` };
  }
  const key = normalizeKey(last);
  if (!key) {
    return { ok: false, error: `unknown key "${last}" in "${combo}"` };
  }
  const orderedMods = MODIFIER_ORDER.filter((m) => modifiers.has(m));
  const canonical = [...orderedMods, key].join('+');
  return {
    ok: true,
    canonical,
    normalized: canonical.toLowerCase(),
    key,
    modifiers: orderedMods,
  };
}

export function validatePresetDocument(doc) {
  const errors = [];
  const add = (code, message, extra = {}) => errors.push({ code, message, ...extra });

  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    add('invalid-schema', 'preset document must be a JSON object');
    return { valid: false, commandCount: 0, preset: null, errors };
  }

  if (doc.schema !== PRESET_SCHEMA) {
    add('invalid-schema', `schema must be "${PRESET_SCHEMA}"`, { actual: doc.schema ?? null });
  }
  if (typeof doc.preset !== 'string' || doc.preset.trim().length === 0) {
    add('invalid-preset-name', 'preset must be a non-empty string');
  }
  if (!Array.isArray(doc.bindings) || doc.bindings.length === 0) {
    add('invalid-bindings', 'bindings must be a non-empty array');
    return { valid: errors.length === 0, commandCount: 0, preset: typeof doc.preset === 'string' ? doc.preset : null, errors };
  }

  const seenIds = new Set();
  const seenCombos = new Map();

  doc.bindings.forEach((binding, index) => {
    if (!binding || typeof binding !== 'object' || Array.isArray(binding)) {
      add('invalid-binding', `binding at index ${index} must be an object`, { index });
      return;
    }

    let commandId = null;
    if (typeof binding.id !== 'string' || !COMMAND_ID_RE.test(binding.id)) {
      add('invalid-id', `invalid command id: ${JSON.stringify(binding.id)}`, {
        commandId: typeof binding.id === 'string' ? binding.id : null,
        index,
      });
    } else {
      commandId = binding.id;
      if (seenIds.has(commandId)) {
        add('duplicate-id', `duplicate command id "${commandId}"`, { commandId, index });
      }
      seenIds.add(commandId);
    }

    if (typeof binding.category !== 'string' || !ALLOWED_CATEGORIES.has(binding.category)) {
      add('invalid-category', `invalid category: ${JSON.stringify(binding.category)}`, {
        commandId,
        index,
      });
    }

    if (binding.description !== undefined && typeof binding.description !== 'string') {
      add('invalid-description', 'description must be a string when present', { commandId, index });
    }

    const parsed = parseCombo(binding.combo);
    if (!parsed.ok) {
      add('invalid-combo', parsed.error, { commandId, combo: binding.combo, index });
    } else {
      if (RESERVED_CHORDS.has(parsed.normalized)) {
        add('reserved-chord', `key combo "${parsed.canonical}" conflicts with an OS-reserved chord`, {
          commandId,
          combo: parsed.canonical,
          index,
        });
      }
      if (seenCombos.has(parsed.normalized)) {
        const first = seenCombos.get(parsed.normalized);
        add('duplicate-combo', `key combo "${parsed.canonical}" is already bound to ${first}`, {
          commandId,
          combo: parsed.canonical,
          conflictsWith: first,
          index,
        });
      } else {
        seenCombos.set(parsed.normalized, commandId ?? `index:${index}`);
      }
    }
  });

  for (const requiredId of REQUIRED_COMMANDS) {
    if (!seenIds.has(requiredId)) {
      add('missing-required-command', `required command "${requiredId}" is missing`, {
        commandId: requiredId,
      });
    }
  }

  return {
    valid: errors.length === 0,
    commandCount: doc.bindings.length,
    preset: typeof doc.preset === 'string' ? doc.preset : null,
    errors,
  };
}

export function validatePresetJson(text, fileLabel = '<input>') {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    return {
      file: fileLabel,
      preset: null,
      commandCount: 0,
      valid: false,
      errors: [{ code: 'invalid-json', message: `invalid JSON: ${err.message}` }],
    };
  }
  const result = validatePresetDocument(doc);
  return { file: fileLabel, ...result };
}

export async function validatePresetFile(filePath) {
  const text = await readFile(filePath, 'utf8');
  return validatePresetJson(text, path.basename(filePath));
}

export async function validatePresetsPath(targetPath) {
  const resolved = path.resolve(targetPath);
  const st = await stat(resolved);
  const directoryErrors = [];
  let files = [];
  if (st.isDirectory()) {
    const entries = await readdir(resolved, { withFileTypes: true });
    files = entries
      .filter((e) => e.isFile() && e.name.endsWith('.json'))
      .map((e) => path.join(resolved, e.name))
      .sort();
    if (files.length === 0) {
      directoryErrors.push({ code: 'no-preset-files', message: 'no *.json preset files found' });
    }
  } else if (st.isFile()) {
    files = [resolved];
  } else {
    directoryErrors.push({ code: 'invalid-target', message: 'target is not a file or directory' });
  }

  const presets = [];
  for (const file of files) {
    try {
      presets.push(await validatePresetFile(file));
    } catch (err) {
      presets.push({
        file: path.basename(file),
        preset: null,
        commandCount: 0,
        valid: false,
        errors: [{ code: 'read-failed', message: `cannot read file: ${err.message}` }],
      });
    }
  }

  const errorsByCode = {};
  let errorCount = directoryErrors.length;
  for (const e of directoryErrors) errorsByCode[e.code] = (errorsByCode[e.code] || 0) + 1;
  for (const preset of presets) {
    for (const e of preset.errors) {
      errorCount += 1;
      errorsByCode[e.code] = (errorsByCode[e.code] || 0) + 1;
    }
  }
  const validPresets = presets.filter((p) => p.valid).length;

  return {
    directory: resolved,
    valid: errorCount === 0,
    errors: directoryErrors,
    summary: {
      presetFiles: presets.length,
      validPresets,
      invalidPresets: presets.length - validPresets,
      errorCount,
      errorsByCode,
    },
    presets,
  };
}

export function formatTextReport(report) {
  const lines = [];
  lines.push(`Keymap preset validation: ${report.directory}`);
  const { presetFiles, validPresets, invalidPresets, errorCount } = report.summary;
  lines.push(`Presets: ${presetFiles}, valid: ${validPresets}, invalid: ${invalidPresets}, errors: ${errorCount}`);
  for (const err of report.errors || []) {
    lines.push(`  [${err.code}] ${err.message}`);
  }
  for (const preset of report.presets) {
    const status = preset.valid ? 'OK' : 'FAIL';
    lines.push(`${status} ${preset.file} (preset: ${preset.preset ?? '?'}, commands: ${preset.commandCount})`);
    for (const err of preset.errors) {
      const ctx = [
        err.commandId ? `id=${err.commandId}` : null,
        err.combo ? `combo=${err.combo}` : null,
      ].filter(Boolean).join(' ');
      lines.push(`  - [${err.code}] ${err.message}${ctx ? ` (${ctx})` : ''}`);
    }
  }
  return lines.join('\n');
}

export function parseArgs(argv) {
  let target = fileURLToPath(new URL('./presets', import.meta.url));
  let format = 'both';
  for (const arg of argv) {
    if (arg === '--json') format = 'json';
    else if (arg === '--text') format = 'text';
    else if (arg === '--both') format = 'both';
    else if (arg.startsWith('-')) throw new Error(`unknown option: ${arg}`);
    else target = arg;
  }
  return { target, format };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  let report;
  try {
    report = await validatePresetsPath(opts.target);
  } catch (err) {
    console.error(`Cannot validate ${opts.target}: ${err.message}`);
    process.exit(1);
  }

  if (opts.format === 'json') {
    console.log(JSON.stringify(report, null, 2));
  } else if (opts.format === 'text') {
    console.log(formatTextReport(report));
  } else {
    console.log(formatTextReport(report));
    console.log('');
    console.log('--- JSON ---');
    console.log(JSON.stringify(report, null, 2));
  }

  process.exit(report.valid ? 0 : 1);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  await main();
}
