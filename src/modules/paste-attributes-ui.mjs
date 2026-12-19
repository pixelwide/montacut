// 몬타컷 클립 속성 복사·붙여넣기 순수 모듈 (DOM/프레임워크 의존 없음)
// 속성 묶음 선택, 붙여넣기 계획, 적용/차이 요약, 일괄 처리/스냅샷, 직렬화만 담당한다.

export const BUNDLE_VERSION = 1;

export const ATTRIBUTE_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'transform', label: '변형' }),
  Object.freeze({ id: 'crop', label: '크롭' }),
  Object.freeze({ id: 'color', label: '색보정' }),
  Object.freeze({ id: 'effects', label: '효과' }),
  Object.freeze({ id: 'audio', label: '오디오' }),
  Object.freeze({ id: 'speed', label: '속도' }),
]);

const CATEGORY_MAP = new Map(ATTRIBUTE_CATEGORIES.map((c) => [c.id, c]));

export class PasteAttributesError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'PasteAttributesError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

const fail = (code, message, details) => {
  throw new PasteAttributesError(code, message, details);
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const cloneValue = (v) => {
  if (v === undefined) return undefined;
  try {
    const text = JSON.stringify(v);
    if (text === undefined) fail('INVALID_VALUE', '값은 JSON으로 직렬화할 수 있어야 합니다.');
    return JSON.parse(text);
  } catch (err) {
    if (err instanceof PasteAttributesError) throw err;
    fail('INVALID_VALUE', '값은 JSON으로 직렬화할 수 있어야 합니다.');
  }
};

function stableStringify(v) {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (isPlainObject(v)) {
    const keys = Object.keys(v).sort().filter((k) => v[k] !== undefined);
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

const valuesEqual = (a, b) => stableStringify(a) === stableStringify(b);

function normalizeCopiedAt(value) {
  if (value === undefined) return new Date().toISOString();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) fail('INVALID_COPIED_AT', 'copiedAt 시각을 해석할 수 없습니다.');
  return date.toISOString();
}

export function normalizeBundle(input, { requireVersion = false } = {}) {
  if (!isPlainObject(input)) fail('INVALID_BUNDLE', '속성 묶음은 객체여야 합니다.');
  if (input.version === undefined) {
    if (requireVersion) fail('INVALID_BUNDLE', '속성 묶음 버전이 없습니다.');
  } else if (input.version !== BUNDLE_VERSION) {
    fail('UNSUPPORTED_BUNDLE_VERSION', `지원하지 않는 속성 묶음 버전: ${input.version}`);
  }
  if (typeof input.sourceClipId !== 'string' || input.sourceClipId.trim() === '') {
    fail('MISSING_SOURCE', '원본 클립 id가 필요합니다.');
  }
  if (!Array.isArray(input.categories)) fail('INVALID_BUNDLE', 'categories 배열이 필요합니다.');
  const seen = new Set();
  const categories = input.categories.map((entry) => {
    if (!isPlainObject(entry)) fail('INVALID_CATEGORY', '속성 범주 항목은 객체여야 합니다.');
    const meta = CATEGORY_MAP.get(entry.id);
    if (!meta) fail('UNKNOWN_CATEGORY', `알 수 없는 속성 범주: ${entry.id}`, { categoryId: entry.id });
    if (seen.has(entry.id)) {
      fail('DUPLICATE_CATEGORY', `중복된 속성 범주: ${entry.id}`, { categoryId: entry.id });
    }
    seen.add(entry.id);
    if (!Object.prototype.hasOwnProperty.call(entry, 'value') || entry.value === undefined) {
      fail('INVALID_CATEGORY', `범주 ${entry.id}의 값이 없습니다.`, { categoryId: entry.id });
    }
    const included = entry.included === undefined ? true : entry.included;
    if (typeof included !== 'boolean') {
      fail('INVALID_CATEGORY', `범주 ${entry.id}의 included는 불리언이어야 합니다.`, { categoryId: entry.id });
    }
    return { id: meta.id, label: meta.label, value: cloneValue(entry.value), included };
  });
  return {
    version: BUNDLE_VERSION,
    sourceClipId: input.sourceClipId,
    copiedAt: normalizeCopiedAt(input.copiedAt),
    categories,
  };
}

export function createAttributeBundle({ sourceClipId, categories, copiedAt } = {}) {
  if (typeof sourceClipId !== 'string' || sourceClipId.trim() === '') {
    fail('MISSING_SOURCE', '원본 클립 id가 필요합니다.');
  }
  if (!Array.isArray(categories)) fail('INVALID_BUNDLE', 'categories 배열이 필요합니다.');
  return normalizeBundle({ version: BUNDLE_VERSION, sourceClipId, categories, copiedAt });
}

export function createBundleFromClip(clip, { included, copiedAt } = {}) {
  if (!isPlainObject(clip)) fail('INVALID_CLIP', '클립은 객체여야 합니다.');
  if (typeof clip.id !== 'string' || clip.id.trim() === '') fail('INVALID_CLIP', '클립 id가 필요합니다.');
  const attrs = isPlainObject(clip.attributes) ? clip.attributes : {};
  let includeSet = null;
  let includeMap = null;
  if (included !== undefined) {
    if (Array.isArray(included)) {
      includeSet = new Set();
      for (const id of included) {
        if (!CATEGORY_MAP.has(id)) fail('UNKNOWN_CATEGORY', `알 수 없는 속성 범주: ${id}`, { categoryId: id });
        if (includeSet.has(id)) fail('DUPLICATE_CATEGORY', `중복된 속성 범주: ${id}`, { categoryId: id });
        includeSet.add(id);
      }
    } else if (isPlainObject(included)) {
      includeMap = included;
    } else {
      fail('INVALID_SELECTION', 'included는 배열 또는 객체여야 합니다.');
    }
  }
  const categories = [];
  for (const meta of ATTRIBUTE_CATEGORIES) {
    if (!Object.prototype.hasOwnProperty.call(attrs, meta.id) || attrs[meta.id] === undefined) continue;
    let isIncluded = true;
    if (includeSet) isIncluded = includeSet.has(meta.id);
    else if (includeMap && Object.prototype.hasOwnProperty.call(includeMap, meta.id)) {
      if (typeof includeMap[meta.id] !== 'boolean') {
        fail('INVALID_SELECTION', `범주 ${meta.id}의 포함 여부는 불리언이어야 합니다.`);
      }
      isIncluded = includeMap[meta.id];
    }
    categories.push({ id: meta.id, value: attrs[meta.id], included: isIncluded });
  }
  return createAttributeBundle({ sourceClipId: clip.id, categories, copiedAt });
}

export function setCategoryIncluded(bundle, categoryId, included) {
  const normalized = normalizeBundle(bundle);
  if (!CATEGORY_MAP.has(categoryId)) {
    fail('UNKNOWN_CATEGORY', `알 수 없는 속성 범주: ${categoryId}`, { categoryId });
  }
  if (typeof included !== 'boolean') fail('INVALID_ARGUMENT', 'included는 불리언이어야 합니다.');
  if (!normalized.categories.some((c) => c.id === categoryId)) {
    fail('CATEGORY_NOT_IN_BUNDLE', `속성 묶음에 없는 범주: ${categoryId}`, { categoryId });
  }
  return {
    ...normalized,
    categories: normalized.categories.map((c) => (c.id === categoryId ? { ...c, included } : c)),
  };
}

function effectIdOf(item) {
  if (typeof item === 'string') return item;
  if (isPlainObject(item)) return item.id ?? item.effectId ?? item.type ?? null;
  return null;
}

function getEffectItems(value) {
  if (Array.isArray(value)) return value;
  if (isPlainObject(value) && Array.isArray(value.items)) return value.items;
  return null;
}

function filterEffectsForTarget(value, target) {
  const items = getEffectItems(value);
  if (!items) return { value: cloneValue(value), excludedEffectIds: [], allExcluded: false };
  const supported = Array.isArray(target.supportedEffects) ? new Set(target.supportedEffects) : null;
  const unsupported = Array.isArray(target.unsupportedEffects) ? new Set(target.unsupportedEffects) : null;
  const excluded = [];
  const kept = [];
  for (const item of items) {
    const id = effectIdOf(item);
    const compatible =
      id === null || (!unsupported?.has(id) && (!supported || supported.has(id)));
    if (compatible) kept.push(item);
    else excluded.push(id);
  }
  if (excluded.length === 0) return { value: cloneValue(value), excludedEffectIds: [], allExcluded: false };
  const excludedEffectIds = [...new Set(excluded)];
  if (kept.length === 0) return { value: null, excludedEffectIds, allExcluded: true };
  const filtered = Array.isArray(value) ? kept : { ...value, items: kept };
  return { value: cloneValue(filtered), excludedEffectIds, allExcluded: false };
}

function validateTarget(target, seen) {
  if (!isPlainObject(target)) fail('INVALID_TARGET', '대상 클립 설명은 객체여야 합니다.');
  if (typeof target.id !== 'string' || target.id.trim() === '') {
    fail('INVALID_TARGET', '대상 클립 id가 필요합니다.');
  }
  if (seen.has(target.id)) {
    fail('DUPLICATE_TARGET', `중복된 대상 클립: ${target.id}`, { targetId: target.id });
  }
  seen.add(target.id);
  if (target.locked !== undefined && typeof target.locked !== 'boolean') {
    fail('INVALID_TARGET', `대상 ${target.id}의 locked는 불리언이어야 합니다.`);
  }
  for (const key of ['supportedCategories', 'supportedEffects', 'unsupportedEffects']) {
    if (target[key] === undefined) continue;
    if (!Array.isArray(target[key]) || target[key].some((x) => typeof x !== 'string')) {
      fail('INVALID_TARGET', `대상 ${target.id}의 ${key}는 문자열 배열이어야 합니다.`);
    }
  }
  return target;
}

function resolveSelection(bundle, selection) {
  const bundleIds = new Set(bundle.categories.map((c) => c.id));
  if (selection === undefined) {
    return bundle.categories.filter((c) => c.included).map((c) => c.id);
  }
  if (Array.isArray(selection)) {
    const seen = new Set();
    for (const id of selection) {
      if (!CATEGORY_MAP.has(id)) fail('UNKNOWN_CATEGORY', `알 수 없는 속성 범주: ${id}`, { categoryId: id });
      if (seen.has(id)) fail('DUPLICATE_CATEGORY', `선택에 중복된 범주: ${id}`, { categoryId: id });
      if (!bundleIds.has(id)) {
        fail('CATEGORY_NOT_IN_BUNDLE', `속성 묶음에 없는 범주: ${id}`, { categoryId: id });
      }
      seen.add(id);
    }
    return bundle.categories.filter((c) => seen.has(c.id)).map((c) => c.id);
  }
  if (isPlainObject(selection)) {
    const overrides = new Map();
    for (const [id, flag] of Object.entries(selection)) {
      if (!CATEGORY_MAP.has(id)) fail('UNKNOWN_CATEGORY', `알 수 없는 속성 범주: ${id}`, { categoryId: id });
      if (!bundleIds.has(id)) {
        fail('CATEGORY_NOT_IN_BUNDLE', `속성 묶음에 없는 범주: ${id}`, { categoryId: id });
      }
      if (typeof flag !== 'boolean') fail('INVALID_SELECTION', `범주 ${id}의 선택 값은 불리언이어야 합니다.`);
      overrides.set(id, flag);
    }
    return bundle.categories
      .filter((c) => (overrides.has(c.id) ? overrides.get(c.id) : c.included))
      .map((c) => c.id);
  }
  fail('INVALID_SELECTION', 'selection은 배열 또는 객체여야 합니다.');
}

export function createPastePlan({ bundle, targets, selection } = {}) {
  const normalized = normalizeBundle(bundle);
  if (!Array.isArray(targets)) fail('INVALID_TARGET', 'targets 배열이 필요합니다.');
  const seenTargets = new Set();
  const validatedTargets = targets.map((t) => validateTarget(t, seenTargets));
  const selectedIds = resolveSelection(normalized, selection);
  const selectedSet = new Set(selectedIds);

  const planTargets = validatedTargets.map((target) => {
    const reasons = [];
    const isSelf = target.id === normalized.sourceClipId;
    const isLocked = target.locked === true;
    const supportedCats = Array.isArray(target.supportedCategories)
      ? new Set(target.supportedCategories)
      : null;
    if (isSelf) reasons.push({ code: 'self-target', message: '원본 클립 자신에게는 붙여넣을 수 없습니다.' });
    if (isLocked) reasons.push({ code: 'locked-clip', message: '잠긴 클립입니다.' });
    if (selectedIds.length === 0) {
      reasons.push({ code: 'empty-selection', message: '선택된 속성 범주가 없습니다.' });
    }

    const categories = normalized.categories.map((cat) => {
      const selected = selectedSet.has(cat.id);
      const base = { categoryId: cat.id, label: cat.label, selected };
      if (!selected) return { ...base, applicable: false, reason: null };
      if (isSelf || isLocked) {
        const code = isSelf ? 'self-target' : 'locked-clip';
        const reason = {
          code,
          message: isSelf ? '원본 클립 자신에게는 붙여넣을 수 없습니다.' : '잠긴 클립입니다.',
        };
        return { ...base, applicable: false, reason };
      }
      if (supportedCats && !supportedCats.has(cat.id)) {
        const reason = {
          code: 'unsupported-category',
          message: `대상 클립이 ${cat.label} 범주를 지원하지 않습니다.`,
        };
        reasons.push({ categoryId: cat.id, ...reason });
        return { ...base, applicable: false, reason };
      }
      if (cat.id === 'effects') {
        const filtered = filterEffectsForTarget(cat.value, target);
        if (filtered.allExcluded) {
          const reason = {
            code: 'incompatible-effects',
            message: '호환되는 효과가 없습니다.',
            excludedEffectIds: filtered.excludedEffectIds,
          };
          reasons.push({ categoryId: cat.id, code: reason.code, message: reason.message });
          return { ...base, applicable: false, reason, excludedEffectIds: filtered.excludedEffectIds };
        }
        const entry = { ...base, applicable: true, reason: null, value: filtered.value };
        if (filtered.excludedEffectIds.length > 0) {
          entry.excludedEffectIds = filtered.excludedEffectIds;
          entry.note = {
            code: 'incompatible-effects-excluded',
            message: '호환되지 않는 효과를 제외했습니다.',
            excludedEffectIds: filtered.excludedEffectIds,
          };
          reasons.push({
            categoryId: cat.id,
            code: entry.note.code,
            message: entry.note.message,
          });
        }
        return entry;
      }
      return { ...base, applicable: true, reason: null, value: cloneValue(cat.value) };
    });

    const applicable = categories.some((c) => c.selected && c.applicable);
    if (!applicable && reasons.length === 0) {
      reasons.push({ code: 'no-applicable-category', message: '적용 가능한 범주가 없습니다.' });
    }
    return { targetId: target.id, applicable, reasons, categories };
  });

  return {
    version: BUNDLE_VERSION,
    sourceClipId: normalized.sourceClipId,
    copiedAt: normalized.copiedAt,
    selectedCategoryIds: selectedIds,
    targets: planTargets,
  };
}

const emptyDiff = () => ({ changed: false, changedCategories: [], before: {}, after: {} });

export function applyPasteToClip({ clip, plan, targetId, options = {} } = {}) {
  if (!isPlainObject(clip)) fail('INVALID_CLIP', '클립은 객체여야 합니다.');
  if (typeof clip.id !== 'string' || clip.id.trim() === '') fail('INVALID_CLIP', '클립 id가 필요합니다.');
  if (!isPlainObject(clip.attributes)) fail('INVALID_CLIP', '클립 attributes는 객체여야 합니다.');
  if (!isPlainObject(plan) || !Array.isArray(plan.targets)) fail('INVALID_PLAN', '붙여넣기 계획이 올바르지 않습니다.');
  const id = targetId ?? clip.id;
  const entry = plan.targets.find((t) => t && t.targetId === id);
  if (!entry) fail('TARGET_NOT_IN_PLAN', `붙여넣기 계획에 대상이 없습니다: ${id}`, { targetId: id });
  if (!entry.applicable) return { clip, changed: false, diff: emptyDiff() };

  const preserveKeyframes = options.preserveKeyframes !== false;
  const nextAttributes = { ...clip.attributes };
  const changedCategories = [];
  const before = {};
  const after = {};

  for (const cat of entry.categories || []) {
    if (!cat || !cat.selected || !cat.applicable) continue;
    const existing = clip.attributes[cat.categoryId];
    let incoming = cloneValue(cat.value);
    if (
      preserveKeyframes &&
      isPlainObject(existing) &&
      isPlainObject(incoming) &&
      Object.prototype.hasOwnProperty.call(existing, 'keyframes')
    ) {
      incoming = { ...incoming, keyframes: cloneValue(existing.keyframes) };
    }
    if (valuesEqual(existing, incoming)) continue;
    nextAttributes[cat.categoryId] = incoming;
    changedCategories.push(cat.categoryId);
    before[cat.categoryId] = cloneValue(existing);
    after[cat.categoryId] = cloneValue(incoming);
  }

  if (changedCategories.length === 0) return { clip, changed: false, diff: emptyDiff() };
  const nextClip = { ...clip, attributes: nextAttributes };
  return {
    clip: nextClip,
    changed: true,
    diff: { changed: true, changedCategories, before, after },
  };
}

export function createSnapshot(clips) {
  if (!Array.isArray(clips)) fail('INVALID_ARGUMENT', 'clips 배열이 필요합니다.');
  return { version: BUNDLE_VERSION, clips: cloneValue(clips) };
}

export function restoreSnapshot(snapshot) {
  if (!isPlainObject(snapshot) || !Array.isArray(snapshot.clips)) {
    fail('INVALID_SNAPSHOT', '스냅샷이 올바르지 않습니다.');
  }
  return cloneValue(snapshot.clips);
}

export function applyPasteBatch({ clips, plan, options = {} } = {}) {
  if (!Array.isArray(clips)) fail('INVALID_ARGUMENT', 'clips 배열이 필요합니다.');
  if (!isPlainObject(plan) || !Array.isArray(plan.targets)) fail('INVALID_PLAN', '붙여넣기 계획이 올바르지 않습니다.');
  const snapshot = createSnapshot(clips);
  const clipById = new Map();
  for (const clip of clips) {
    if (isPlainObject(clip) && typeof clip.id === 'string') clipById.set(clip.id, clip);
  }

  const results = [];
  const failures = [];
  const updatedById = new Map();

  for (const entry of plan.targets) {
    const targetId = entry?.targetId;
    const clip = clipById.get(targetId);
    if (!clip) {
      const error = { code: 'CLIP_NOT_FOUND', message: `대상 클립을 찾을 수 없습니다: ${targetId}` };
      failures.push({ targetId, error });
      results.push({ targetId, ok: false, status: 'failed', changed: false, error });
      continue;
    }
    try {
      const applied = applyPasteToClip({ clip, plan, targetId, options });
      if (applied.changed) {
        updatedById.set(targetId, applied.clip);
        results.push({
          targetId,
          ok: true,
          status: 'applied',
          changed: true,
          clip: applied.clip,
          diff: applied.diff,
        });
      } else if (entry.applicable) {
        results.push({
          targetId,
          ok: true,
          status: 'unchanged',
          changed: false,
          clip,
          diff: applied.diff,
        });
      } else {
        results.push({
          targetId,
          ok: true,
          status: 'skipped',
          changed: false,
          clip,
          reasons: entry.reasons || [],
          diff: applied.diff,
        });
      }
    } catch (err) {
      const error = { code: err?.code || 'APPLY_FAILED', message: err?.message || String(err) };
      failures.push({ targetId, error });
      results.push({ targetId, ok: false, status: 'failed', changed: false, error });
    }
  }

  const nextClips = clips.map((clip) =>
    isPlainObject(clip) && updatedById.has(clip.id) ? updatedById.get(clip.id) : clip,
  );
  return { clips: nextClips, results, failures, snapshot };
}

export function serializeBundle(bundle) {
  return JSON.stringify(normalizeBundle(bundle));
}

export function deserializeBundle(json) {
  if (typeof json !== 'string') fail('INVALID_BUNDLE', '직렬화된 문자열이 필요합니다.');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    fail('SERIALIZATION_ERROR', '속성 묶음 JSON을 해석할 수 없습니다.');
  }
  return normalizeBundle(parsed, { requireVersion: true });
}

export function serializePlan(plan) {
  if (!isPlainObject(plan) || !Array.isArray(plan.targets)) {
    fail('INVALID_PLAN', '붙여넣기 계획이 올바르지 않습니다.');
  }
  return JSON.stringify(plan);
}

export function deserializePlan(json) {
  if (typeof json !== 'string') fail('INVALID_PLAN', '직렬화된 문자열이 필요합니다.');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    fail('SERIALIZATION_ERROR', '붙여넣기 계획 JSON을 해석할 수 없습니다.');
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.targets)) {
    fail('INVALID_PLAN', '붙여넣기 계획이 올바르지 않습니다.');
  }
  return parsed;
}
