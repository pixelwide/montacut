// Pure channel-mapping state + ops (no DOM). Node ESM, zero deps.

export const LAYOUTS = Object.freeze({
  mono: Object.freeze(['M']),
  stereo: Object.freeze(['L', 'R']),
  '5.1': Object.freeze(['FL', 'FR', 'FC', 'LFE', 'SL', 'SR']),
});

export const GAIN_MIN = 0;
export const GAIN_MAX = 4; // +12 dB linear
export const PRESETS = Object.freeze([
  'identity', 'swap', 'left-only', 'right-only',
  'mono-mix', 'mono-to-stereo', 'downmix-5.1-to-stereo',
]);
const DOWNMIX_COEF = 0.707;

const fail = (code, msg) => {
  const e = new Error(msg);
  e.code = code;
  return e;
};
const clampGain = (g) => {
  if (typeof g !== 'number' || !Number.isFinite(g)) throw fail('INVALID_GAIN', `gain must be finite: ${g}`);
  return Math.min(GAIN_MAX, Math.max(GAIN_MIN, g));
};
const assertLayout = (name) => {
  if (!Object.hasOwn(LAYOUTS, name)) throw fail('UNKNOWN_LAYOUT', `unknown layout: ${name}`);
  return LAYOUTS[name];
};
const clone = (s) => structuredClone(s);
const term = (source, gain = 1) => ({ source, gain });

function buildPreset(sourceLayout, outputLayout, name) {
  const src = assertLayout(sourceLayout);
  const out = assertLayout(outputLayout);
  const same = sourceLayout === outputLayout;
  const make = (terms) => out.map((channel, i) => ({ channel, terms: terms[i] }));
  const identity = () => make(src.map((c) => [term(c, 1)]));
  const requireLayouts = (sl, ol) => {
    if (sourceLayout !== sl || outputLayout !== ol) {
      throw fail('LAYOUT_MISMATCH', `${name} requires ${sl} -> ${ol}, got ${sourceLayout} -> ${outputLayout}`);
    }
  };
  switch (name) {
    case 'identity':
      if (!same) throw fail('LAYOUT_MISMATCH', `identity requires equal layouts, got ${sourceLayout} -> ${outputLayout}`);
      return make(src.map((c) => [term(c, 1)]));
    case 'swap':
      if (sourceLayout === 'stereo') return make([[term('R')], [term('L')]]);
      if (sourceLayout === '5.1') {
        const map = { FL: 'FR', FR: 'FL', SL: 'SR', SR: 'SL' };
        return make(src.map((c) => [term(map[c] ?? c, 1)]));
      }
      throw fail('LAYOUT_MISMATCH', `swap requires stereo or 5.1, got ${sourceLayout}`);
    case 'left-only':
      requireLayouts('stereo', 'stereo');
      return make([[term('L', 1)], []]);
    case 'right-only':
      requireLayouts('stereo', 'stereo');
      return make([[], [term('R', 1)]]);
    case 'mono-mix':
      requireLayouts('stereo', 'mono');
      return make([[term('L', 0.5), term('R', 0.5)]]);
    case 'mono-to-stereo':
      requireLayouts('mono', 'stereo');
      return make([[term('M', 1)], [term('M', 1)]]);
    case 'downmix-5.1-to-stereo':
      requireLayouts('5.1', 'stereo');
      return make([
        [term('FL', 1), term('FC', DOWNMIX_COEF), term('SL', DOWNMIX_COEF)],
        [term('FR', 1), term('FC', DOWNMIX_COEF), term('SR', DOWNMIX_COEF)],
      ]);
    default:
      throw fail('UNKNOWN_PRESET', `unknown preset: ${name}`);
  }
}

export function createMapping({ sourceLayout, outputLayout, preset = 'identity' } = {}) {
  const src = assertLayout(sourceLayout);
  const out = assertLayout(outputLayout);
  const base = { sourceLayout, outputLayout, preset: 'custom', locked: false, outputs: [] };
  if (preset === 'custom') {
    base.outputs = out.map((channel) => ({ channel, terms: [] }));
    return base;
  }
  const outputs = buildPreset(sourceLayout, outputLayout, preset);
  return { ...base, preset, outputs: outputs.map((o) => ({ channel: o.channel, terms: o.terms.map((t) => ({ ...t })) })) };
}

const ensureUnlocked = (state) => {
  if (state?.locked) throw fail('LOCKED', 'mapping is locked');
};
const requireOut = (state, channel) => {
  const o = state.outputs.find((x) => x.channel === channel);
  if (!o) throw fail('UNKNOWN_CHANNEL', `unknown output channel: ${channel}`);
  return o;
};
const requireSource = (state, source) => {
  if (!LAYOUTS[state.sourceLayout].includes(source)) {
    throw fail('UNKNOWN_CHANNEL', `unknown source channel: ${source}`);
  }
};

export function applyPreset(state, preset) {
  ensureUnlocked(state);
  const outputs = buildPreset(state.sourceLayout, state.outputLayout, preset);
  return { ...clone(state), preset, outputs };
}

export function setOutputTerms(state, channel, terms) {
  ensureUnlocked(state);
  const next = clone(state);
  const o = requireOut(next, channel);
  if (!Array.isArray(terms)) throw fail('INVALID_TERMS', 'terms must be an array');
  o.terms = terms.map((t) => {
    requireSource(next, t.source);
    return term(t.source, clampGain(t.gain ?? 1));
  });
  next.preset = 'custom';
  return next;
}

export function setTermGain(state, channel, source, gain) {
  ensureUnlocked(state);
  const next = clone(state);
  const o = requireOut(next, channel);
  requireSource(next, source);
  const t = o.terms.find((x) => x.source === source);
  if (!t) throw fail('NOT_FOUND', `no term ${channel} <- ${source}`);
  t.gain = clampGain(gain);
  next.preset = 'custom';
  return next;
}

export function addTerm(state, channel, source, gain = 1) {
  ensureUnlocked(state);
  const next = clone(state);
  const o = requireOut(next, channel);
  requireSource(next, source);
  const g = clampGain(gain);
  const existing = o.terms.find((x) => x.source === source);
  if (existing) existing.gain = g;
  else o.terms.push(term(source, g));
  next.preset = 'custom';
  return next;
}

export function removeTerm(state, channel, source) {
  ensureUnlocked(state);
  const next = clone(state);
  const o = requireOut(next, channel);
  o.terms = o.terms.filter((x) => x.source !== source);
  next.preset = 'custom';
  return next;
}

export function clearOutput(state, channel) {
  return setOutputTerms(state, channel, []);
}

export function lock(state) { return { ...clone(state), locked: true }; }
export function unlock(state) { return { ...clone(state), locked: false }; }

export function validateMapping(state) {
  const errors = [];
  const warnings = [];
  const addErr = (code, message, channel) => errors.push({ code, message, ...(channel ? { channel } : {}) });
  if (!state || !Object.hasOwn(LAYOUTS, state.sourceLayout)) addErr('UNKNOWN_LAYOUT', `bad sourceLayout: ${state?.sourceLayout}`);
  if (!state || !Object.hasOwn(LAYOUTS, state.outputLayout)) addErr('UNKNOWN_LAYOUT', `bad outputLayout: ${state?.outputLayout}`);
  if (errors.length) return { ok: false, errors, warnings };
  const outNames = LAYOUTS[state.outputLayout];
  const srcNames = LAYOUTS[state.sourceLayout];
  if (!Array.isArray(state.outputs) || state.outputs.length !== outNames.length) {
    addErr('OUTPUT_SHAPE', `expected ${outNames.length} output channels`);
    return { ok: false, errors, warnings };
  }
  for (const o of state.outputs) {
    if (!outNames.includes(o.channel)) addErr('UNKNOWN_CHANNEL', `unknown output channel: ${o.channel}`, o.channel);
    const terms = Array.isArray(o.terms) ? o.terms : [];
    if (!Array.isArray(o.terms)) addErr('INVALID_TERMS', 'terms must be an array', o.channel);
    for (const t of terms) {
      if (!srcNames.includes(t.source)) addErr('UNKNOWN_CHANNEL', `unknown source channel: ${t.source}`, o.channel);
      if (typeof t.gain !== 'number' || !Number.isFinite(t.gain) || t.gain < GAIN_MIN || t.gain > GAIN_MAX) {
        addErr('GAIN_OUT_OF_RANGE', `gain out of range: ${t.gain}`, o.channel);
      }
    }
    const audible = terms.some((t) => typeof t.gain === 'number' && t.gain > 0 && srcNames.includes(t.source));
    if (!audible) warnings.push({ code: 'SILENT_OUTPUT', message: `output ${o.channel} is silent`, channel: o.channel });
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function serialize(state) { return JSON.stringify(state); }

export function deserialize(text) {
  const state = JSON.parse(text);
  const { ok, errors } = validateMapping(state);
  if (!ok) throw fail('INVALID_STATE', `invalid mapping state: ${errors.map((e) => e.code).join(',')}`);
  return clone(state);
}

export function snapshot(state) { return clone(state); }
export function restore(snap) { return clone(snap); }

export function reset(state) {
  ensureUnlocked(state);
  const same = state.sourceLayout === state.outputLayout;
  if (same) return createMapping({ sourceLayout: state.sourceLayout, outputLayout: state.outputLayout, preset: 'identity' });
  return createMapping({ sourceLayout: state.sourceLayout, outputLayout: state.outputLayout, preset: 'custom' });
}
