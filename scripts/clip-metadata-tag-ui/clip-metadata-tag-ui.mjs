// Pure clip metadata / tag editing module (no DOM, no I/O).
export const LIMITS = Object.freeze({
  title: 120,
  tag: 30,
  tags: 20,
  memo: 1000,
});

export const SERIALIZATION_VERSION = 1;

const METADATA_FIELDS = ['title', 'tags', 'memo', 'rating', 'favorite'];

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function normalizeTitle(value) {
  if (typeof value !== 'string') throw new TypeError('title must be a string');
  const title = value.trim().replace(/\s+/g, ' ');
  if (title.length > LIMITS.title) throw new RangeError(`title exceeds ${LIMITS.title} characters`);
  return title;
}

export function normalizeTag(value) {
  if (typeof value !== 'string') throw new TypeError('tag must be a string');
  const tag = value.trim().replace(/^#+/, '').replace(/\s+/g, ' ').toLowerCase();
  if (tag.length > LIMITS.tag) throw new RangeError(`tag exceeds ${LIMITS.tag} characters`);
  return tag;
}

export function normalizeTags(values) {
  if (!Array.isArray(values)) throw new TypeError('tags must be an array');
  const out = [];
  const seen = new Set();
  for (const raw of values) {
    const tag = normalizeTag(raw);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  if (out.length > LIMITS.tags) throw new RangeError(`tags exceed ${LIMITS.tags} entries`);
  return out;
}

export function normalizeMemo(value) {
  if (typeof value !== 'string') throw new TypeError('memo must be a string');
  const memo = value.trim();
  if (memo.length > LIMITS.memo) throw new RangeError(`memo exceeds ${LIMITS.memo} characters`);
  return memo;
}

export function normalizeRating(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('rating must be a finite number');
  }
  if (!Number.isInteger(value) || value < 0 || value > 5) {
    throw new RangeError('rating must be an integer between 0 and 5');
  }
  return value;
}

export function normalizeFavorite(value) {
  if (typeof value !== 'boolean') throw new TypeError('favorite must be a boolean');
  return value;
}

export function normalizeClip(clip) {
  if (!isPlainObject(clip)) throw new TypeError('clip must be an object');
  if (typeof clip.id !== 'string' || clip.id.trim() === '') {
    throw new TypeError('clip id must be a non-empty string');
  }
  return Object.freeze({
    id: clip.id.trim(),
    title: clip.title === undefined ? '' : normalizeTitle(clip.title),
    tags: Object.freeze(normalizeTags(clip.tags === undefined ? [] : clip.tags)),
    memo: clip.memo === undefined ? '' : normalizeMemo(clip.memo),
    rating: clip.rating === undefined ? 0 : normalizeRating(clip.rating),
    favorite: clip.favorite === undefined ? false : normalizeFavorite(clip.favorite),
  });
}

export function normalizeClips(clips) {
  if (!Array.isArray(clips)) throw new TypeError('clips must be an array');
  const seen = new Set();
  return clips.map((clip) => {
    const normalized = normalizeClip(clip);
    if (seen.has(normalized.id)) throw new RangeError(`duplicate clip id: ${normalized.id}`);
    seen.add(normalized.id);
    return normalized;
  });
}

function normalizeAffix(value, label) {
  if (typeof value !== 'string') throw new TypeError(`${label} must be a string`);
  if (value.length > LIMITS.title) throw new RangeError(`${label} exceeds ${LIMITS.title} characters`);
  return value;
}

function normalizeOperation(op) {
  if (!isPlainObject(op)) throw new TypeError('operation must be an object');
  switch (op.type) {
    case 'addTags':
    case 'removeTags':
    case 'replaceTags':
      return { type: op.type, tags: normalizeTags(op.tags) };
    case 'setRating':
      return { type: op.type, rating: normalizeRating(op.rating) };
    case 'setFavorite':
      return { type: op.type, favorite: normalizeFavorite(op.favorite) };
    case 'titleAffix':
      return {
        type: op.type,
        prefix: op.prefix === undefined ? '' : normalizeAffix(op.prefix, 'prefix'),
        suffix: op.suffix === undefined ? '' : normalizeAffix(op.suffix, 'suffix'),
      };
    default:
      throw new TypeError(`unknown operation type: ${String(op.type)}`);
  }
}

function applyOperation(clip, op) {
  switch (op.type) {
    case 'addTags':
      return { ...clip, tags: Object.freeze(normalizeTags([...clip.tags, ...op.tags])) };
    case 'removeTags': {
      const drop = new Set(op.tags);
      return { ...clip, tags: Object.freeze(clip.tags.filter((tag) => !drop.has(tag))) };
    }
    case 'replaceTags':
      return { ...clip, tags: Object.freeze([...op.tags]) };
    case 'setRating':
      return { ...clip, rating: op.rating };
    case 'setFavorite':
      return { ...clip, favorite: op.favorite };
    case 'titleAffix':
      return { ...clip, title: normalizeTitle(`${op.prefix}${clip.title}${op.suffix}`) };
  }
}

const pickMetadata = (clip) => ({
  title: clip.title,
  tags: [...clip.tags],
  memo: clip.memo,
  rating: clip.rating,
  favorite: clip.favorite,
});

const fieldEqual = (field, a, b) =>
  field === 'tags' ? a.length === b.length && a.every((tag, i) => tag === b[i]) : a === b;

export function applyBulkEdit(clips, selectedIds, operation) {
  const library = normalizeClips(clips);
  if (!Array.isArray(selectedIds)) throw new TypeError('selectedIds must be an array');
  const op = normalizeOperation(operation);
  const selected = new Set();
  for (const rawId of selectedIds) {
    if (typeof rawId !== 'string' || rawId.trim() === '') {
      throw new TypeError('selection id must be a non-empty string');
    }
    selected.add(rawId.trim());
  }
  const known = new Set(library.map((clip) => clip.id));
  const missing = [...selected].filter((id) => !known.has(id));
  const diff = [];
  const next = library.map((clip) => {
    if (!selected.has(clip.id)) return clip;
    const updated = applyOperation(clip, op);
    const changedFields = METADATA_FIELDS.filter((field) => !fieldEqual(field, clip[field], updated[field]));
    if (changedFields.length > 0) {
      diff.push({ clipId: clip.id, before: pickMetadata(clip), after: pickMetadata(updated), changedFields });
    }
    return updated;
  });
  const inverse = {
    type: 'restore',
    entries: diff.map(({ clipId, before }) => ({ clipId, metadata: before })),
  };
  return { clips: next, diff, inverse, missing };
}

export function applyInverse(clips, inverse) {
  const library = normalizeClips(clips);
  if (!isPlainObject(inverse) || inverse.type !== 'restore' || !Array.isArray(inverse.entries)) {
    throw new TypeError('invalid inverse operation');
  }
  const restore = new Map();
  for (const entry of inverse.entries) {
    if (!isPlainObject(entry) || typeof entry.clipId !== 'string' || !isPlainObject(entry.metadata)) {
      throw new TypeError('invalid inverse entry');
    }
    restore.set(entry.clipId, normalizeClip({ ...entry.metadata, id: entry.clipId }));
  }
  const known = new Set(library.map((clip) => clip.id));
  const missing = [...restore.keys()].filter((id) => !known.has(id));
  const next = library.map((clip) => restore.get(clip.id) ?? clip);
  return { clips: next, missing };
}

export function getTagUsage(clips) {
  const counts = new Map();
  for (const clip of normalizeClips(clips)) {
    for (const tag of clip.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function suggestTags(clips, query = '', options = {}) {
  if (typeof query !== 'string') throw new TypeError('query must be a string');
  if (!isPlainObject(options)) throw new TypeError('options must be an object');
  const limit = options.limit === undefined ? 10 : options.limit;
  if (!Number.isInteger(limit) || limit < 0) throw new RangeError('limit must be a non-negative integer');
  const q = query.trim().replace(/^#+/, '').replace(/\s+/g, ' ').toLowerCase();
  const prefix = [];
  const contains = [];
  for (const item of getTagUsage(clips)) {
    if (!q || item.tag.startsWith(q)) prefix.push(item);
    else if (item.tag.includes(q)) contains.push(item);
  }
  return [...prefix, ...contains].slice(0, limit).map((item) => item.tag);
}

export function serializeClips(clips) {
  return JSON.stringify({ version: SERIALIZATION_VERSION, clips: normalizeClips(clips) });
}

export function deserializeClips(serialized) {
  if (typeof serialized !== 'string') throw new TypeError('serialized clips must be a string');
  let parsed;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new TypeError('serialized clips is not valid JSON');
  }
  if (
    !isPlainObject(parsed) ||
    parsed.version !== SERIALIZATION_VERSION ||
    !Array.isArray(parsed.clips)
  ) {
    throw new TypeError('serialized clips has an unsupported shape or version');
  }
  return normalizeClips(parsed.clips);
}
