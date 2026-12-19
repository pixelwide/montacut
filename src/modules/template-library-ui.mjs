const STATE_VERSION = 1;
const SORTS = new Set(['name', 'recent']);
const PHASES = new Set(['browse', 'preview', 'applied']);
const DEFAULT_PAGE_SIZE = 10;
const DEFAULT_RECENT_LIMIT = 10;
const MAX_PAGE_SIZE = 100;

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  throw err;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function validateTemplate(raw) {
  if (!isPlainObject(raw)) fail('INVALID_TEMPLATE', 'template must be an object');
  if (!isNonEmptyString(raw.id)) fail('INVALID_TEMPLATE', 'template.id must be a non-empty string');
  if (!isNonEmptyString(raw.name)) fail('INVALID_TEMPLATE', `template.name invalid for ${raw.id}`);
  if (!isNonEmptyString(raw.category)) fail('INVALID_TEMPLATE', `template.category invalid for ${raw.id}`);
  if (!Array.isArray(raw.tags) || raw.tags.some((tag) => !isNonEmptyString(tag))) {
    fail('INVALID_TEMPLATE', `template.tags invalid for ${raw.id}`);
  }
  if (!Array.isArray(raw.aspectRatios) || raw.aspectRatios.length === 0
    || raw.aspectRatios.some((ratio) => !isNonEmptyString(ratio))) {
    fail('INVALID_TEMPLATE', `template.aspectRatios invalid for ${raw.id}`);
  }
  if (!Number.isInteger(raw.requiredSlots) || raw.requiredSlots < 0) {
    fail('INVALID_TEMPLATE', `template.requiredSlots invalid for ${raw.id}`);
  }
  if (!isNonEmptyString(raw.version)) fail('INVALID_TEMPLATE', `template.version invalid for ${raw.id}`);
  return {
    id: raw.id,
    name: raw.name,
    category: raw.category,
    tags: [...raw.tags],
    aspectRatios: [...raw.aspectRatios],
    requiredSlots: raw.requiredSlots,
    version: raw.version,
  };
}

function assertState(state) {
  if (!isPlainObject(state) || !Array.isArray(state.catalog) || !isPlainObject(state.query)) {
    fail('INVALID_STATE', 'invalid library state');
  }
}

function findTemplate(state, id) {
  assertState(state);
  if (!isNonEmptyString(id)) fail('INVALID_INPUT', 'template id must be a non-empty string');
  const template = state.catalog.find((item) => item.id === id);
  if (!template) fail('TEMPLATE_NOT_FOUND', `template not found: ${id}`);
  return template;
}

function defaultQuery(pageSize) {
  return { category: null, search: '', aspectRatio: null, sort: 'name', page: 1, pageSize };
}

function queriesEqual(a, b) {
  return a.category === b.category
    && a.search === b.search
    && a.aspectRatio === b.aspectRatio
    && a.sort === b.sort
    && a.page === b.page
    && a.pageSize === b.pageSize;
}

function normalizeQueryPatch(state, patch) {
  if (!isPlainObject(patch)) fail('INVALID_INPUT', 'query patch must be an object');
  const next = { ...state.query };
  let filterChanged = false;
  let pageProvided = false;

  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'category':
      case 'aspectRatio': {
        if (value !== null && !isNonEmptyString(value)) {
          fail('INVALID_INPUT', `${key} must be null or a non-empty string`);
        }
        next[key] = value === null ? null : value.trim();
        break;
      }
      case 'search': {
        if (typeof value !== 'string') fail('INVALID_INPUT', 'search must be a string');
        next.search = value.trim();
        break;
      }
      case 'sort': {
        if (!SORTS.has(value)) fail('INVALID_INPUT', `unsupported sort: ${value}`);
        next.sort = value;
        break;
      }
      case 'page': {
        if (!Number.isInteger(value) || value < 1) fail('INVALID_INPUT', 'page must be an integer >= 1');
        next.page = value;
        pageProvided = true;
        break;
      }
      case 'pageSize': {
        if (!Number.isInteger(value) || value < 1 || value > MAX_PAGE_SIZE) {
          fail('INVALID_INPUT', `pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`);
        }
        next.pageSize = value;
        break;
      }
      default:
        fail('INVALID_INPUT', `unknown query field: ${key}`);
    }
    if (next[key] !== state.query[key] && key !== 'page') filterChanged = true;
  }

  if (filterChanged && !pageProvided) next.page = 1;
  return next;
}

export function createLibrary(catalog, options = {}) {
  if (!Array.isArray(catalog)) fail('INVALID_INPUT', 'catalog must be an array');
  if (!isPlainObject(options)) fail('INVALID_INPUT', 'options must be an object');
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const recentLimit = options.recentLimit ?? DEFAULT_RECENT_LIMIT;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    fail('INVALID_INPUT', `pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`);
  }
  if (!Number.isInteger(recentLimit) || recentLimit < 1) {
    fail('INVALID_INPUT', 'recentLimit must be an integer >= 1');
  }

  const seen = new Set();
  const templates = catalog.map((raw) => {
    const template = validateTemplate(raw);
    if (seen.has(template.id)) fail('DUPLICATE_TEMPLATE_ID', `duplicate template id: ${template.id}`);
    seen.add(template.id);
    return template;
  });

  return {
    stateVersion: STATE_VERSION,
    catalog: templates,
    query: defaultQuery(pageSize),
    selectedId: null,
    previewId: null,
    phase: 'browse',
    favorites: [],
    recent: [],
    recentLimit,
    rollback: null,
    lastApplied: null,
  };
}

export function updateQuery(state, patch) {
  assertState(state);
  const nextQuery = normalizeQueryPatch(state, patch);
  if (queriesEqual(state.query, nextQuery)) return state;
  return { ...state, query: nextQuery };
}

export function resetQuery(state) {
  assertState(state);
  const nextQuery = defaultQuery(state.query.pageSize);
  if (queriesEqual(state.query, nextQuery)) return state;
  return { ...state, query: nextQuery };
}

export function queryCatalog(state) {
  assertState(state);
  const { category, search, aspectRatio, sort, page, pageSize } = state.query;
  const needle = search.toLowerCase();

  let items = state.catalog.filter((template) => {
    if (category !== null && template.category !== category) return false;
    if (aspectRatio !== null && !template.aspectRatios.includes(aspectRatio)) return false;
    if (needle !== '') {
      const inName = template.name.toLowerCase().includes(needle);
      const inTags = template.tags.some((tag) => tag.toLowerCase().includes(needle));
      if (!inName && !inTags) return false;
    }
    return true;
  });

  const byName = (a, b) => a.name.localeCompare(b.name)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  if (sort === 'recent') {
    const order = new Map(state.recent.map((id, index) => [id, index]));
    items = [...items].sort((a, b) => {
      const ai = order.has(a.id) ? order.get(a.id) : Number.POSITIVE_INFINITY;
      const bi = order.has(b.id) ? order.get(b.id) : Number.POSITIVE_INFINITY;
      if (ai !== bi) return ai - bi;
      return byName(a, b);
    });
  } else {
    items = [...items].sort(byName);
  }

  const total = items.length;
  const totalPages = Math.ceil(total / pageSize);
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
  };
}

export function selectTemplate(state, id) {
  findTemplate(state, id);
  if (state.selectedId === id) return state;
  return { ...state, selectedId: id };
}

export function previewTemplate(state, id) {
  findTemplate(state, id);
  if (state.phase === 'preview' && state.previewId === id && state.selectedId === id) {
    return state;
  }
  const rollback = state.phase === 'preview' && state.rollback
    ? state.rollback
    : { phase: state.phase, selectedId: state.selectedId, previewId: state.previewId };
  return { ...state, phase: 'preview', previewId: id, selectedId: id, rollback };
}

export function cancelPreview(state) {
  assertState(state);
  if (state.phase !== 'preview' || !state.rollback) return state;
  return {
    ...state,
    phase: state.rollback.phase,
    selectedId: state.rollback.selectedId,
    previewId: state.rollback.previewId,
    rollback: null,
  };
}

export function toggleFavorite(state, id) {
  findTemplate(state, id);
  const exists = state.favorites.includes(id);
  return {
    ...state,
    favorites: exists
      ? state.favorites.filter((item) => item !== id)
      : [...state.favorites, id],
  };
}

export function markUsed(state, id) {
  findTemplate(state, id);
  if (state.recent[0] === id) return state;
  const recent = [id, ...state.recent.filter((item) => item !== id)]
    .slice(0, state.recentLimit);
  return { ...state, recent };
}

export function planApply(state, input) {
  assertState(state);
  if (!isPlainObject(input)) fail('INVALID_INPUT', 'apply input must be an object');

  const templateId = input.templateId ?? state.previewId ?? state.selectedId;
  if (!isNonEmptyString(templateId)) fail('INVALID_INPUT', 'templateId is required');
  const template = state.catalog.find((item) => item.id === templateId);
  if (!template) {
    return { ok: false, reason: 'TEMPLATE_NOT_FOUND', templateId, message: `template not found: ${templateId}` };
  }

  const range = input.targetRange;
  if (!isPlainObject(range)) fail('INVALID_INPUT', 'targetRange must be an object');
  const { start, end, aspectRatio } = range;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    fail('INVALID_INPUT', 'targetRange requires finite 0 <= start < end');
  }
  if (!isNonEmptyString(aspectRatio)) {
    fail('INVALID_INPUT', 'targetRange.aspectRatio must be a non-empty string');
  }

  if (!template.aspectRatios.includes(aspectRatio)) {
    return {
      ok: false,
      reason: 'ASPECT_MISMATCH',
      templateId,
      aspectRatio,
      supported: [...template.aspectRatios],
      message: `aspect ratio ${aspectRatio} is not supported by ${templateId}`,
    };
  }

  const slots = input.slots ?? [];
  if (!Array.isArray(slots)) fail('INVALID_INPUT', 'slots must be an array');
  if (slots.some((value) => value === undefined)) fail('INVALID_INPUT', 'slot values must not be undefined');
  if (slots.length < template.requiredSlots) {
    return {
      ok: false,
      reason: 'SLOT_INSUFFICIENT',
      templateId,
      required: template.requiredSlots,
      provided: slots.length,
      message: `${templateId} requires ${template.requiredSlots} slot(s), got ${slots.length}`,
    };
  }

  const commands = [
    {
      type: 'apply-template',
      templateId,
      version: template.version,
      range: { start, end, aspectRatio },
    },
    ...slots.slice(0, template.requiredSlots).map((value, index) => ({
      type: 'fill-slot',
      templateId,
      slot: index,
      value,
    })),
  ];
  return { ok: true, templateId, commands };
}

export function confirmApply(state, input) {
  assertState(state);
  if (state.phase !== 'preview') return state;
  if (!isPlainObject(input)) fail('INVALID_INPUT', 'apply input must be an object');
  const templateId = input.templateId ?? state.previewId;
  const plan = planApply(state, { ...input, templateId });
  if (!plan.ok) return state;

  const used = markUsed(state, templateId);
  return {
    ...used,
    phase: 'applied',
    selectedId: templateId,
    previewId: null,
    rollback: null,
    lastApplied: { templateId, commands: plan.commands },
  };
}

export function serializeLibrary(state) {
  assertState(state);
  return JSON.stringify(state);
}

function validateIdList(list, label, templateIds, limit) {
  if (!Array.isArray(list)) fail('INVALID_STATE', `${label} must be an array`);
  if (limit !== undefined && list.length > limit) {
    fail('INVALID_STATE', `${label} exceeds limit ${limit}`);
  }
  const seen = new Set();
  return list.map((id) => {
    if (typeof id !== 'string' || !templateIds.has(id)) {
      fail('TEMPLATE_NOT_FOUND', `unknown template id in ${label}: ${id}`);
    }
    if (seen.has(id)) fail('INVALID_STATE', `duplicate id in ${label}: ${id}`);
    seen.add(id);
    return id;
  });
}

function validateOptionalId(id, label, templateIds) {
  if (id === null) return null;
  if (typeof id !== 'string' || !templateIds.has(id)) {
    fail('TEMPLATE_NOT_FOUND', `unknown template id in ${label}: ${id}`);
  }
  return id;
}

export function deserializeLibrary(text) {
  if (typeof text !== 'string') fail('INVALID_INPUT', 'serialized library must be a string');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('INVALID_INPUT', 'serialized library is not valid JSON');
  }
  if (!isPlainObject(raw)) fail('INVALID_STATE', 'serialized library must be an object');
  if (raw.stateVersion !== STATE_VERSION) {
    fail('INVALID_STATE', `unsupported stateVersion: ${raw.stateVersion}`);
  }
  if (!isPlainObject(raw.query)) fail('INVALID_STATE', 'query must be an object');

  const base = createLibrary(raw.catalog, {
    pageSize: raw.query.pageSize,
    recentLimit: raw.recentLimit,
  });
  const templateIds = new Set(base.catalog.map((template) => template.id));

  const query = normalizeQueryPatch({ query: defaultQuery(base.query.pageSize) }, raw.query);
  const selectedId = validateOptionalId(raw.selectedId, 'selectedId', templateIds);
  const previewId = validateOptionalId(raw.previewId, 'previewId', templateIds);
  if (!PHASES.has(raw.phase)) fail('INVALID_STATE', `invalid phase: ${raw.phase}`);
  if (raw.phase === 'preview') {
    if (previewId === null) fail('INVALID_STATE', 'preview phase requires previewId');
    if (!isPlainObject(raw.rollback)) fail('INVALID_STATE', 'preview phase requires rollback');
  } else if (previewId !== null) {
    fail('INVALID_STATE', 'previewId must be null outside preview phase');
  }

  const favorites = validateIdList(raw.favorites, 'favorites', templateIds);
  const recent = validateIdList(raw.recent, 'recent', templateIds, base.recentLimit);

  let rollback = null;
  if (raw.rollback !== null && raw.rollback !== undefined) {
    if (!isPlainObject(raw.rollback) || !PHASES.has(raw.rollback.phase)) {
      fail('INVALID_STATE', 'invalid rollback');
    }
    rollback = {
      phase: raw.rollback.phase,
      selectedId: validateOptionalId(raw.rollback.selectedId, 'rollback.selectedId', templateIds),
      previewId: validateOptionalId(raw.rollback.previewId, 'rollback.previewId', templateIds),
    };
  }
  if (raw.phase === 'preview' && rollback === null) {
    fail('INVALID_STATE', 'preview phase requires rollback');
  }

  if (raw.lastApplied !== null && raw.lastApplied !== undefined && !isPlainObject(raw.lastApplied)) {
    fail('INVALID_STATE', 'lastApplied must be an object or null');
  }

  return {
    stateVersion: STATE_VERSION,
    catalog: base.catalog,
    query,
    selectedId,
    previewId,
    phase: raw.phase,
    favorites,
    recent,
    recentLimit: base.recentLimit,
    rollback,
    lastApplied: raw.lastApplied ?? null,
  };
}
