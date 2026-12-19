// 몬타컷 블렌드 모드 · 불투명도 UI 순수 모듈 (DOM/합성 의존 없음)

export const DEFAULT_BLEND_MODE = 'normal';
export const DEFAULT_OPACITY = 100;
export const MIN_OPACITY = 0;
export const MAX_OPACITY = 100;
export const DEFAULT_OPACITY_STEP = 1;

export class BlendOpacityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BlendOpacityError';
    this.code = code;
  }
}

const freezeMode = (id, label, group, extra = {}) =>
  Object.freeze({ id, label, group, defaultOpacity: DEFAULT_OPACITY, ...extra });

export const BLEND_GROUPS = Object.freeze([
  Object.freeze({ id: 'basic', label: '기본' }),
  Object.freeze({ id: 'darken', label: '어둡게' }),
  Object.freeze({ id: 'lighten', label: '밝게' }),
  Object.freeze({ id: 'contrast', label: '대비' }),
  Object.freeze({ id: 'inversion', label: '반전' }),
  Object.freeze({ id: 'component', label: '색상 구성' }),
]);

export const BLEND_MODES = Object.freeze([
  freezeMode('normal', '노멀', 'basic'),
  freezeMode('multiply', '곱하기', 'darken'),
  freezeMode('darken', '어둡게', 'darken'),
  freezeMode('color-burn', '컬러 번', 'darken'),
  freezeMode('screen', '스크린', 'lighten'),
  freezeMode('lighten', '밝게', 'lighten'),
  freezeMode('color-dodge', '컬러 닷지', 'lighten'),
  freezeMode('overlay', '오버레이', 'contrast'),
  freezeMode('soft-light', '소프트 라이트', 'contrast'),
  freezeMode('hard-light', '하드 라이트', 'contrast'),
  freezeMode('difference', '차이', 'inversion'),
  freezeMode('exclusion', '제외', 'inversion'),
  freezeMode('hue', '색조', 'component'),
  freezeMode('saturation', '채도', 'component'),
  freezeMode('color', '색상', 'component'),
  freezeMode('luminosity', '광도', 'component'),
]);

const MODE_MAP = new Map(BLEND_MODES.map((m) => [m.id, m]));
const GROUP_IDS = new Set(BLEND_GROUPS.map((g) => g.id));

export function listBlendModes(group) {
  if (group === undefined) return BLEND_MODES;
  if (!GROUP_IDS.has(group)) {
    throw new BlendOpacityError('UNKNOWN_BLEND_GROUP', `알 수 없는 블렌드 그룹: ${String(group)}`);
  }
  return Object.freeze(BLEND_MODES.filter((m) => m.group === group));
}

export function getBlendMode(id) {
  const mode = typeof id === 'string' ? MODE_MAP.get(id) : undefined;
  if (!mode) {
    throw new BlendOpacityError('UNKNOWN_BLEND_MODE', `알 수 없는 블렌드 모드: ${String(id)}`);
  }
  return mode;
}

export function normalizeBlendMode(value, { fallback = DEFAULT_BLEND_MODE } = {}) {
  if (typeof value === 'string' && MODE_MAP.has(value)) return value;
  if (typeof fallback === 'string' && MODE_MAP.has(fallback)) return fallback;
  return DEFAULT_BLEND_MODE;
}

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

function stepDecimals(step) {
  const s = String(step);
  if (s.includes('e-')) return Number(s.split('e-')[1]) || 0;
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : s.length - dot - 1;
}

export function normalizeOpacity(value, { defaultValue = DEFAULT_OPACITY } = {}) {
  const fallback = Number.isFinite(defaultValue)
    ? clamp(defaultValue, MIN_OPACITY, MAX_OPACITY)
    : DEFAULT_OPACITY;
  if (typeof value !== 'number' || Number.isNaN(value)) return fallback;
  if (value === Infinity) return MAX_OPACITY;
  if (value === -Infinity) return MIN_OPACITY;
  const clamped = clamp(value, MIN_OPACITY, MAX_OPACITY);
  return Object.is(clamped, -0) ? 0 : clamped;
}

export function snapOpacity(value, { step = DEFAULT_OPACITY_STEP, defaultValue = DEFAULT_OPACITY } = {}) {
  const base = normalizeOpacity(value, { defaultValue });
  const safeStep =
    typeof step === 'number' && Number.isFinite(step) && step > 0 ? step : DEFAULT_OPACITY_STEP;
  const snapped = clamp(Math.round(base / safeStep) * safeStep, MIN_OPACITY, MAX_OPACITY);
  const rounded = Number(snapped.toFixed(Math.min(stepDecimals(safeStep) + 2, 10)));
  return Object.is(rounded, -0) ? 0 : rounded;
}

const isActiveSource = (source) =>
  source != null && typeof source === 'object' && source.enabled !== false;

export function resolveOpacity(clip, track, options = {}) {
  const defaultValue = options.defaultValue ?? DEFAULT_OPACITY;
  const fromClip = isActiveSource(clip) && clip.opacity != null ? clip.opacity : undefined;
  const fromTrack = isActiveSource(track) && track.opacity != null ? track.opacity : undefined;
  const raw = fromClip !== undefined ? fromClip : fromTrack !== undefined ? fromTrack : defaultValue;
  return options.step === undefined
    ? normalizeOpacity(raw, { defaultValue })
    : snapOpacity(raw, { step: options.step, defaultValue });
}

export function resolveBlendMode(clip, track, { fallback = DEFAULT_BLEND_MODE } = {}) {
  const fromClip = isActiveSource(clip) && clip.blendMode != null ? clip.blendMode : undefined;
  const fromTrack = isActiveSource(track) && track.blendMode != null ? track.blendMode : undefined;
  const raw = fromClip !== undefined ? fromClip : fromTrack !== undefined ? fromTrack : fallback;
  return normalizeBlendMode(raw, { fallback });
}

// ---- 프리셋 저장소 ----

const PRESET_VERSION = 1;

function normalizePresetName(name, { allowEmpty = false } = {}) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed && !allowEmpty) {
    throw new BlendOpacityError('INVALID_PRESET_NAME', '프리셋 이름은 비어 있을 수 없습니다.');
  }
  return trimmed;
}

function normalizePreset(input) {
  if (input == null || typeof input !== 'object') {
    throw new BlendOpacityError('INVALID_PRESET', '프리셋은 객체여야 합니다.');
  }
  const name = normalizePresetName(input.name);
  let blendMode;
  try {
    blendMode = getBlendMode(input.blendMode ?? DEFAULT_BLEND_MODE).id;
  } catch (err) {
    throw new BlendOpacityError('INVALID_PRESET', err.message);
  }
  if (input.opacity !== undefined && (typeof input.opacity !== 'number' || !Number.isFinite(input.opacity))) {
    throw new BlendOpacityError('INVALID_PRESET', `잘못된 불투명도: ${String(input.opacity)}`);
  }
  const opacity = snapOpacity(input.opacity ?? DEFAULT_OPACITY);
  return Object.freeze({ name, blendMode, opacity });
}

const clonePreset = (p) => ({ ...p });

export function createPresetStore(initial = []) {
  const presets = [];
  const seen = new Set();

  const pushPreset = (p) => {
    presets.push(p);
    seen.add(p.name);
  };

  if (!Array.isArray(initial)) {
    throw new BlendOpacityError('INVALID_PRESET', '초기 프리셋 목록은 배열이어야 합니다.');
  }
  for (const item of initial) {
    const p = normalizePreset(item);
    if (seen.has(p.name)) {
      throw new BlendOpacityError('PRESET_NAME_CONFLICT', `중복 프리셋 이름: ${p.name}`);
    }
    pushPreset(p);
  }

  function uniqueName(base) {
    let n = 2;
    while (seen.has(`${base} (${n})`)) n += 1;
    return `${base} (${n})`;
  }

  function getPreset(name) {
    const key = typeof name === 'string' ? name.trim() : '';
    const found = presets.find((p) => p.name === key);
    return found ? clonePreset(found) : null;
  }

  return Object.freeze({
    list() {
      return presets.map(clonePreset);
    },
    has(name) {
      return seen.has(typeof name === 'string' ? name.trim() : '');
    },
    get: getPreset,
    add(input, { onConflict = 'error' } = {}) {
      const preset = normalizePreset(input);
      let finalPreset = preset;
      if (seen.has(preset.name)) {
        if (onConflict === 'suffix') {
          finalPreset = Object.freeze({ ...preset, name: uniqueName(preset.name) });
        } else {
          throw new BlendOpacityError('PRESET_NAME_CONFLICT', `중복 프리셋 이름: ${preset.name}`);
        }
      }
      pushPreset(finalPreset);
      return clonePreset(finalPreset);
    },
    remove(name) {
      const key = typeof name === 'string' ? name.trim() : '';
      const idx = presets.findIndex((p) => p.name === key);
      if (idx === -1) return false;
      presets.splice(idx, 1);
      seen.delete(key);
      return true;
    },
    resolve(name) {
      const preset = getPreset(name);
      if (!preset) {
        throw new BlendOpacityError('PRESET_NOT_FOUND', `프리셋을 찾을 수 없습니다: ${String(name)}`);
      }
      return { blendMode: preset.blendMode, opacity: preset.opacity };
    },
    serialize() {
      return JSON.stringify({ version: PRESET_VERSION, presets: presets.map(clonePreset) });
    },
  });
}

export function deserializePresets(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      throw new BlendOpacityError('PRESET_SERIALIZATION', '프리셋 JSON을 해석할 수 없습니다.');
    }
  }
  if (data == null || typeof data !== 'object' || Array.isArray(data)) {
    throw new BlendOpacityError('PRESET_SERIALIZATION', '프리셋 직렬화 형식이 잘못되었습니다.');
  }
  if (data.version !== PRESET_VERSION) {
    throw new BlendOpacityError('PRESET_SERIALIZATION', `지원하지 않는 프리셋 버전: ${String(data.version)}`);
  }
  if (!Array.isArray(data.presets)) {
    throw new BlendOpacityError('PRESET_SERIALIZATION', '프리셋 목록이 배열이 아닙니다.');
  }
  try {
    return createPresetStore(data.presets);
  } catch (err) {
    throw new BlendOpacityError('PRESET_SERIALIZATION', err.message);
  }
}

// ---- 상태 전이 ----

const sameConfig = (a, b) => a.blendMode === b.blendMode && a.opacity === b.opacity;

export function createBlendOpacityState(initial = {}) {
  const committed = Object.freeze({
    blendMode: normalizeBlendMode(initial.blendMode),
    opacity: snapOpacity(initial.opacity ?? DEFAULT_OPACITY),
  });
  return Object.freeze({ committed, preview: committed, dirty: false });
}

function withPreview(state, patch) {
  const blendMode =
    patch.blendMode !== undefined ? getBlendMode(patch.blendMode).id : state.preview.blendMode;
  const opacity =
    patch.opacity !== undefined ? snapOpacity(patch.opacity, { step: patch.step }) : state.preview.opacity;
  if (blendMode === state.preview.blendMode && opacity === state.preview.opacity) return state;
  const preview = Object.freeze({ blendMode, opacity });
  const dirty = !sameConfig(preview, state.committed);
  if (!dirty && sameConfig(state.preview, state.committed)) return state;
  return Object.freeze({ committed: state.committed, preview, dirty });
}

export function selectBlendMode(state, blendMode) {
  getBlendMode(blendMode);
  return withPreview(state, { blendMode });
}

export function setOpacity(state, opacity, { step } = {}) {
  return withPreview(state, { opacity, step });
}

export function applyPresetToState(state, preset) {
  const p = normalizePreset(preset);
  return withPreview(state, { blendMode: p.blendMode, opacity: p.opacity });
}

export function commit(state) {
  if (!state.dirty) return state;
  const committed = Object.freeze({ ...state.preview });
  return Object.freeze({ committed, preview: committed, dirty: false });
}

export function cancel(state) {
  if (!state.dirty) return state;
  return Object.freeze({ committed: state.committed, preview: state.committed, dirty: false });
}

// ---- AI/레시피 실행 (순수 함수) ----

export function applyRecipe(recipe, { state = createBlendOpacityState(), presets = createPresetStore() } = {}) {
  if (!Array.isArray(recipe)) {
    throw new BlendOpacityError('INVALID_RECIPE', '레시피는 명령 배열이어야 합니다.');
  }
  let nextState = state;
  let nextPresets = presets;
  for (const cmd of recipe) {
    if (cmd == null || typeof cmd !== 'object' || typeof cmd.type !== 'string') {
      throw new BlendOpacityError('INVALID_RECIPE', '레시피 명령 형식이 잘못되었습니다.');
    }
    switch (cmd.type) {
      case 'setBlendMode':
        nextState = selectBlendMode(nextState, cmd.value);
        break;
      case 'setOpacity':
        nextState = setOpacity(nextState, cmd.value, { step: cmd.step });
        break;
      case 'applyPreset': {
        const preset = nextPresets.get(cmd.name);
        if (!preset) {
          throw new BlendOpacityError('PRESET_NOT_FOUND', `프리셋을 찾을 수 없습니다: ${String(cmd.name)}`);
        }
        nextState = applyPresetToState(nextState, preset);
        break;
      }
      case 'addPreset': {
        const cloned = createPresetStore(nextPresets.list());
        cloned.add(cmd.preset ?? cmd, { onConflict: cmd.onConflict ?? 'suffix' });
        nextPresets = cloned;
        break;
      }
      case 'commit':
        nextState = commit(nextState);
        break;
      case 'cancel':
        nextState = cancel(nextState);
        break;
      default:
        throw new BlendOpacityError('UNKNOWN_RECIPE_COMMAND', `알 수 없는 레시피 명령: ${cmd.type}`);
    }
  }
  return { state: nextState, presets: nextPresets };
}

export function describeCapabilities() {
  return Object.freeze({
    defaultBlendMode: DEFAULT_BLEND_MODE,
    defaultOpacity: DEFAULT_OPACITY,
    opacityRange: Object.freeze([MIN_OPACITY, MAX_OPACITY]),
    groups: BLEND_GROUPS,
    modes: BLEND_MODES,
    commands: Object.freeze(['setBlendMode', 'setOpacity', 'applyPreset', 'addPreset', 'commit', 'cancel']),
  });
}
