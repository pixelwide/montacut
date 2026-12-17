/**
 * monta-cut media pool UI core (DOM independent, pure functions).
 *
 * Normalized media item shape:
 *   {
 *     id: string|number,
 *     name: string,
 *     path: string,              // normalized POSIX-ish relative path
 *     kind: 'video'|'audio'|'image',
 *     durationMs: number|null,   // integer ms, >= 0
 *     width: number|null,        // positive integer
 *     height: number|null,       // positive integer
 *     hash: string|null,         // lower-cased content hash
 *   }
 *
 * All mutating-looking APIs return new objects/arrays; inputs are never mutated.
 * Normalized items and returned pool/state objects are frozen.
 */

export const MEDIA_KINDS = Object.freeze(['video', 'audio', 'image']);
export const MEDIA_KIND_ORDER = Object.freeze({ video: 0, audio: 1, image: 2 });

export const DUPLICATE_POLICIES = Object.freeze({
  SKIP: 'skip',
  REPLACE: 'replace',
  KEEP_BOTH: 'keep-both',
});

export const SORT_KEYS = Object.freeze([
  'name',
  'kind',
  'duration',
  'resolution',
  'path',
  'hash',
  'id',
]);

export const SORT_DIRECTIONS = Object.freeze({
  ASC: 'asc',
  DESC: 'desc',
});

export const USAGE_FILTERS = Object.freeze(['all', 'used', 'unused']);

export const MAX_NAME_LENGTH = 120;
export const FORBIDDEN_NAME_PATTERN = /[\\/:*?"<>|\u0000-\u001f\u007f]/;

const KIND_ALIASES = Object.freeze({
  video: 'video',
  movie: 'video',
  audio: 'audio',
  music: 'audio',
  sound: 'audio',
  voice: 'audio',
  image: 'image',
  img: 'image',
  photo: 'image',
  picture: 'image',
});

const EXTENSION_KINDS = Object.freeze({
  mp4: 'video',
  mov: 'video',
  mkv: 'video',
  webm: 'video',
  avi: 'video',
  m4v: 'video',
  mpg: 'video',
  mpeg: 'video',
  ts: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  aac: 'audio',
  flac: 'audio',
  ogg: 'audio',
  opus: 'audio',
  wma: 'audio',
  aiff: 'audio',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  bmp: 'image',
  tiff: 'image',
  tif: 'image',
  heic: 'image',
  svg: 'image',
  avif: 'image',
});

const EMPTY_ARRAY = Object.freeze([]);
const EMPTY_MODIFIERS = Object.freeze({
  toggle: false,
  range: false,
  additive: false,
  subtractive: false,
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidId(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function errorEntry(code, message) {
  return Object.freeze({ code, message });
}

function batchError(id, code, message) {
  return Object.freeze({ id, code, message });
}

function freezeList(list) {
  return Object.freeze(list);
}

function freezeItem(item) {
  return Object.freeze(item);
}

function compareIdStrings(a, b) {
  const as = String(a);
  const bs = String(b);
  if (as < bs) return -1;
  if (as > bs) return 1;
  return 0;
}

function compareIds(a, b) {
  return compareIdStrings(a, b);
}

function compareText(a, b) {
  const as = String(a ?? '');
  const bs = String(b ?? '');
  const al = as.toLowerCase();
  const bl = bs.toLowerCase();
  if (al < bl) return -1;
  if (al > bl) return 1;
  if (as < bs) return -1;
  if (as > bs) return 1;
  return 0;
}

function firstValidId(...candidates) {
  for (const candidate of candidates) {
    if (isValidId(candidate)) return candidate;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Normalization                                                              */
/* -------------------------------------------------------------------------- */

/** Normalize a media path: trim, backslashes -> '/', collapse '.', '..', '//'. */
export function normalizeMediaPath(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (!text) return null;
  text = text.replace(/\\/g, '/').replace(/\/{2,}/g, '/');

  const isAbsolute = text.startsWith('/');
  const parts = [];
  for (const segment of text.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') {
        parts.pop();
      } else if (!isAbsolute) {
        parts.push('..');
      }
      continue;
    }
    parts.push(segment);
  }

  const joined = `${isAbsolute ? '/' : ''}${parts.join('/')}`;
  if (joined === '' || joined === '/') return isAbsolute ? '/' : null;
  return joined;
}

function basenameOfPath(path) {
  if (typeof path !== 'string' || path.length === 0) return null;
  const parts = path.split('/');
  const last = parts[parts.length - 1];
  return last && last.length > 0 ? last : null;
}

function extensionOf(nameOrPath) {
  if (typeof nameOrPath !== 'string') return null;
  const base = basenameOfPath(nameOrPath) ?? nameOrPath;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return null;
  return base.slice(dot + 1).toLowerCase();
}

function normalizeKind(rawKind, path) {
  if (rawKind !== undefined && rawKind !== null && rawKind !== '') {
    if (typeof rawKind !== 'string') return null;
    const key = rawKind.trim().toLowerCase();
    return KIND_ALIASES[key] ?? null;
  }
  const ext = extensionOf(path);
  if (!ext) return null;
  return EXTENSION_KINDS[ext] ?? null;
}

function normalizeDurationMs(raw) {
  let value = null;
  if (raw.durationMs !== undefined) value = raw.durationMs;
  else if (raw.duration_ms !== undefined) value = raw.duration_ms;
  else if (raw.durationSeconds !== undefined) value = raw.durationSeconds * 1000;
  else if (raw.durationSec !== undefined) value = raw.durationSec * 1000;
  else if (raw.duration !== undefined) {
    if (isFiniteNumber(raw.duration)) {
      value = raw.duration * 1000;
    } else if (raw.duration && typeof raw.duration === 'object') {
      if (isFiniteNumber(raw.duration.ms)) value = raw.duration.ms;
      else if (isFiniteNumber(raw.duration.seconds)) value = raw.duration.seconds * 1000;
    }
  }
  if (!isFiniteNumber(value) || value < 0) return null;
  return Math.round(value);
}

function toPositiveInt(value) {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    value = Number.parseInt(value.trim(), 10);
  }
  if (!isFiniteNumber(value) || value <= 0) return null;
  const int = Math.trunc(value);
  return int > 0 ? int : null;
}

function parseResolutionText(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d+)\s*[x×]\s*(\d+)$/i);
  if (!match) return null;
  return {
    width: toPositiveInt(match[1]),
    height: toPositiveInt(match[2]),
  };
}

function normalizeResolution(raw) {
  let widthSource = raw.width ?? raw.videoWidth ?? null;
  let heightSource = raw.height ?? raw.videoHeight ?? null;

  if (
    (widthSource === null || widthSource === undefined) &&
    (heightSource === null || heightSource === undefined) &&
    raw.resolution !== undefined &&
    raw.resolution !== null
  ) {
    if (typeof raw.resolution === 'string') {
      const parsed = parseResolutionText(raw.resolution);
      if (parsed) {
        widthSource = parsed.width;
        heightSource = parsed.height;
      }
    } else if (typeof raw.resolution === 'object') {
      widthSource = raw.resolution.width ?? null;
      heightSource = raw.resolution.height ?? null;
    }
  }

  const width = toPositiveInt(widthSource);
  const height = toPositiveInt(heightSource);
  if (width === null || height === null) return { width: null, height: null };
  return { width, height };
}

function normalizeHash(raw) {
  let value =
    raw.hash ??
    raw.content_sha256 ??
    raw.contentSha256 ??
    raw.contentHash ??
    raw.content_hash ??
    raw.sha256 ??
    raw.checksum;
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return null;
  value = value.trim().toLowerCase();
  if (value.startsWith('sha256:')) value = value.slice('sha256:'.length).trim();
  return value.length > 0 ? value : null;
}

function rawMediaPath(raw) {
  return (
    raw.path ??
    raw.rel_path ??
    raw.relPath ??
    raw.filePath ??
    raw.filepath ??
    raw.file
  );
}

function rawMediaName(raw) {
  const value = raw.name ?? raw.title ?? raw.fileName ?? raw.filename;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return null;
}

/**
 * Parse a raw import record into a normalized media item.
 * Returns { ok, item, errors } where errors are { code, message } objects.
 */
export function parseMediaItem(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object') {
    errors.push(errorEntry('invalid-item', 'Media item must be an object'));
    return { ok: false, item: null, errors: freezeList(errors) };
  }

  const id = firstValidId(raw.id, raw.asset_id, raw.assetId, raw.media_id, raw.mediaId);
  if (id === null) {
    errors.push(errorEntry('invalid-id', 'Media item requires a non-empty id'));
  }

  const path = normalizeMediaPath(rawMediaPath(raw));
  if (path === null) {
    errors.push(errorEntry('missing-path', 'Media item requires a file path'));
  }

  let name = rawMediaName(raw);
  if (name === null && path !== null) {
    name = basenameOfPath(path);
  }
  if (name === null || name.length === 0) {
    errors.push(errorEntry('missing-name', 'Media item requires a name or path'));
  }

  const kind = normalizeKind(raw.kind ?? raw.media_kind ?? raw.mediaKind ?? raw.type, path);
  if (kind === null) {
    errors.push(
      errorEntry('unsupported-kind', 'Media kind must be video, audio, or image'),
    );
  }

  if (errors.length > 0) {
    return { ok: false, item: null, errors: freezeList(errors) };
  }

  const durationMs = normalizeDurationMs(raw);
  const { width, height } = normalizeResolution(raw);
  const hash = normalizeHash(raw);

  const item = freezeItem({
    id,
    name,
    path,
    kind,
    durationMs,
    width,
    height,
    hash,
  });
  return { ok: true, item, errors: EMPTY_ARRAY };
}

/** Normalize one raw record to a frozen media item, or null when invalid. */
export function normalizeMediaItem(raw) {
  return parseMediaItem(raw).item;
}

/** Normalize a batch of raw records; invalid records are reported separately. */
export function normalizeImportItems(rawList) {
  const items = [];
  const rejected = [];
  if (!Array.isArray(rawList)) {
    return { items: freezeList(items), rejected: freezeList(rejected) };
  }
  rawList.forEach((raw, index) => {
    const parsed = parseMediaItem(raw);
    if (parsed.ok) items.push(parsed.item);
    else rejected.push(Object.freeze({ index, raw, errors: parsed.errors }));
  });
  return { items: freezeList(items), rejected: freezeList(rejected) };
}

/** Resolution label like "1920x1080", or null when unknown. */
export function resolutionLabel(item) {
  if (!item || typeof item !== 'object') return null;
  if (toPositiveInt(item.width) === null || toPositiveInt(item.height) === null) return null;
  return `${item.width}x${item.height}`;
}

/* -------------------------------------------------------------------------- */
/* Duplicate detection                                                        */
/* -------------------------------------------------------------------------- */

/** Find the first pool item matching by path (preferred) or content hash. */
export function findDuplicateMatch(item, pool) {
  const byPath = [];
  const byHash = [];
  if (item && typeof item === 'object' && Array.isArray(pool)) {
    const path = item.path ?? null;
    const hash = typeof item.hash === 'string' && item.hash.length > 0 ? item.hash : null;
    for (const candidate of pool) {
      if (!candidate || typeof candidate !== 'object') continue;
      if (path !== null && candidate.path === path) byPath.push(candidate);
      if (hash !== null && candidate.hash === hash) byHash.push(candidate);
    }
  }
  const pathMatch = byPath.length > 0 ? byPath[0] : null;
  const hashMatch = byHash.length > 0 ? byHash[0] : null;
  const match = pathMatch ?? hashMatch;
  const reasons = [];
  if (pathMatch !== null) reasons.push('path');
  if (hashMatch !== null) reasons.push('hash');
  return {
    duplicate: match !== null,
    match,
    reasons: freezeList(reasons),
    byPath: freezeList(byPath),
    byHash: freezeList(byHash),
  };
}

/** Group items that share a path or a content hash. */
export function findDuplicateGroups(items) {
  const pathGroups = new Map();
  const hashGroups = new Map();
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item !== 'object' || !isValidId(item.id)) continue;
      if (typeof item.path === 'string' && item.path.length > 0) {
        const group = pathGroups.get(item.path) ?? [];
        group.push(item.id);
        pathGroups.set(item.path, group);
      }
      if (typeof item.hash === 'string' && item.hash.length > 0) {
        const group = hashGroups.get(item.hash) ?? [];
        group.push(item.id);
        hashGroups.set(item.hash, group);
      }
    }
  }
  const collect = (groups) => {
    const out = [];
    const keys = [...groups.keys()].sort(compareIdStrings);
    for (const key of keys) {
      const ids = groups.get(key);
      if (ids.length > 1) {
        out.push(Object.freeze({ key, ids: freezeList(ids) }));
      }
    }
    return freezeList(out);
  };
  return {
    byPath: collect(pathGroups),
    byHash: collect(hashGroups),
  };
}

/* -------------------------------------------------------------------------- */
/* Import + duplicate policy                                                  */
/* -------------------------------------------------------------------------- */

function makeUniqueId(baseId, usedKeys) {
  const base = String(baseId);
  let n = 2;
  while (usedKeys.has(`${base}~${n}`)) n += 1;
  return `${base}~${n}`;
}

/**
 * Merge incoming raw or normalized items into a pool applying a duplicate policy.
 * Duplicate = same normalized path or same non-empty content hash.
 * Policy:
 *   - skip: keep existing pool item, report incoming in `skipped`
 *   - replace: replace first duplicate in place, preserving the existing id
 *   - keep-both: append incoming with a unique id, report in `keptBoth`
 */
export function importMediaItems(pool, incoming, options = {}) {
  const poolInput = Array.isArray(pool) ? pool : [];
  const incomingInput = Array.isArray(incoming) ? incoming : [];
  const policy = options && options.policy !== undefined ? options.policy : DUPLICATE_POLICIES.SKIP;
  if (
    policy !== DUPLICATE_POLICIES.SKIP &&
    policy !== DUPLICATE_POLICIES.REPLACE &&
    policy !== DUPLICATE_POLICIES.KEEP_BOTH
  ) {
    throw new TypeError(`Unknown duplicate policy: ${policy}`);
  }

  const workingPool = poolInput.slice();
  const usedKeys = new Set(workingPool.map((item) => String(item.id)));
  const added = [];
  const skipped = [];
  const replaced = [];
  const keptBoth = [];
  const rejected = [];
  const remapped = [];

  incomingInput.forEach((raw, index) => {
    const parsed = parseMediaItem(raw);
    if (!parsed.ok) {
      rejected.push(Object.freeze({ index, raw, errors: parsed.errors }));
      return;
    }
    const item = parsed.item;
    const duplicate = findDuplicateMatch(item, workingPool);

    if (duplicate.duplicate) {
      if (policy === DUPLICATE_POLICIES.SKIP) {
        skipped.push(
          Object.freeze({
            item,
            duplicateOf: duplicate.match.id,
            reasons: duplicate.reasons,
          }),
        );
        return;
      }

      if (policy === DUPLICATE_POLICIES.REPLACE) {
        const targetIndex = workingPool.indexOf(duplicate.match);
        const replacement = freezeItem({ ...item, id: duplicate.match.id });
        workingPool[targetIndex] = replacement;
        replaced.push(
          Object.freeze({
            before: duplicate.match,
            after: replacement,
            duplicateOf: duplicate.match.id,
            incomingId: item.id,
            reasons: duplicate.reasons,
          }),
        );
        return;
      }

      // keep-both
      let assignedId = item.id;
      if (usedKeys.has(String(assignedId))) {
        assignedId = makeUniqueId(item.id, usedKeys);
        remapped.push(Object.freeze({ from: item.id, to: assignedId, reason: 'duplicate' }));
      }
      usedKeys.add(String(assignedId));
      const kept = assignedId === item.id ? item : freezeItem({ ...item, id: assignedId });
      workingPool.push(kept);
      added.push(kept);
      keptBoth.push(
        Object.freeze({
          item: kept,
          duplicateOf: duplicate.match.id,
          reasons: duplicate.reasons,
        }),
      );
      return;
    }

    // Not a path/hash duplicate, but the id must still be unique in the pool.
    let assignedId = item.id;
    if (usedKeys.has(String(assignedId))) {
      assignedId = makeUniqueId(item.id, usedKeys);
      remapped.push(Object.freeze({ from: item.id, to: assignedId, reason: 'id-collision' }));
    }
    usedKeys.add(String(assignedId));
    const stored = assignedId === item.id ? item : freezeItem({ ...item, id: assignedId });
    workingPool.push(stored);
    added.push(stored);
  });

  const resultPool = freezeList(workingPool);
  return {
    pool: resultPool,
    added: freezeList(added),
    skipped: freezeList(skipped),
    replaced: freezeList(replaced),
    keptBoth: freezeList(keptBoth),
    rejected: freezeList(rejected),
    remapped: freezeList(remapped),
    changed: added.length > 0 || replaced.length > 0,
  };
}

/* -------------------------------------------------------------------------- */
/* Sort / filter / search                                                     */
/* -------------------------------------------------------------------------- */

function normalizeSortOptions(options) {
  if (typeof options === 'string') return { key: options, direction: 'asc' };
  const opts = options && typeof options === 'object' ? options : {};
  const key = opts.key === undefined ? 'name' : opts.key;
  if (!SORT_KEYS.includes(key)) {
    throw new RangeError(`Unknown sort key: ${key}`);
  }
  const rawDirection = opts.direction ?? opts.dir ?? 'asc';
  const direction = typeof rawDirection === 'string' ? rawDirection.toLowerCase() : rawDirection;
  if (direction !== SORT_DIRECTIONS.ASC && direction !== SORT_DIRECTIONS.DESC) {
    throw new RangeError(`Unknown sort direction: ${rawDirection}`);
  }
  return { key, direction };
}

function compareNullable(aValue, bValue, compare, direction) {
  const aNull = aValue === null || aValue === undefined;
  const bNull = bValue === null || bValue === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return 1; // nulls always last
  if (bNull) return -1;
  const result = compare(aValue, bValue);
  return direction === SORT_DIRECTIONS.DESC ? -result : result;
}

/** Deterministic comparator for normalized media items. */
export function compareMediaItems(a, b, options = {}) {
  const { key, direction } = normalizeSortOptions(options);
  const dirMul = direction === SORT_DIRECTIONS.DESC ? -1 : 1;

  let primary = 0;
  switch (key) {
    case 'name':
      primary = compareText(a.name, b.name) * dirMul;
      break;
    case 'kind': {
      const ao = MEDIA_KIND_ORDER[a.kind] ?? 99;
      const bo = MEDIA_KIND_ORDER[b.kind] ?? 99;
      primary = (ao - bo) * dirMul;
      if (primary === 0) primary = compareText(a.kind, b.kind) * dirMul;
      break;
    }
    case 'duration':
      primary = compareNullable(
        a.durationMs,
        b.durationMs,
        (x, y) => x - y,
        direction,
      );
      break;
    case 'resolution': {
      const area = (item) =>
        item.width !== null && item.height !== null ? item.width * item.height : null;
      primary = compareNullable(area(a), area(b), (x, y) => x - y, direction);
      break;
    }
    case 'path':
      primary = compareText(a.path, b.path) * dirMul;
      break;
    case 'hash':
      primary = compareNullable(a.hash, b.hash, compareText, direction);
      break;
    case 'id':
      primary = compareIds(a.id, b.id) * dirMul;
      break;
    default:
      primary = 0;
  }
  if (primary !== 0) return primary;

  if (key !== 'name') {
    const nameTie = compareText(a.name, b.name);
    if (nameTie !== 0) return nameTie;
  }
  if (key !== 'id') {
    const idTie = compareIds(a.id, b.id);
    if (idTie !== 0) return idTie;
  }
  return 0;
}

/** Sort normalized media items without mutating the input array. */
export function sortMediaItems(items, options = {}) {
  if (!Array.isArray(items)) return freezeList([]);
  const normalized = normalizeSortOptions(options);
  const copy = items.slice();
  copy.sort((a, b) => compareMediaItems(a, b, normalized));
  return freezeList(copy);
}

function normalizeSearchText(value) {
  return String(value ?? '')
    .trim()
    .normalize('NFC')
    .toLowerCase();
}

function resolveUsageIndex(filter, options) {
  const direct = options.usageIndex ?? filter.usageIndex ?? null;
  if (direct && typeof direct === 'object') return direct;
  if (Array.isArray(options.clips)) return computeMediaUsage(options.clips);
  if (Array.isArray(filter.clips)) return computeMediaUsage(filter.clips);
  return null;
}

/**
 * Filter media items by kind, name substring, and used/unused state.
 * filter: { kind, kinds, search, searchFields, usage, usageIndex, clips }
 * options: { usageIndex, clips }
 */
export function filterMediaItems(items, filter = {}, options = {}) {
  if (!Array.isArray(items)) return [];
  let spec = filter;
  if (typeof spec === 'string') spec = { search: spec };
  if (!spec || typeof spec !== 'object') spec = {};
  const opts = options && typeof options === 'object' ? options : {};

  let allowedKinds = null;
  if (Array.isArray(spec.kinds) && spec.kinds.length > 0) {
    allowedKinds = spec.kinds.map((k) => String(k).toLowerCase());
  } else if (typeof spec.kind === 'string' && spec.kind.toLowerCase() !== 'all') {
    allowedKinds = [spec.kind.toLowerCase()];
  }

  const search = normalizeSearchText(spec.search);
  const searchFields = Array.isArray(spec.searchFields) && spec.searchFields.length > 0
    ? spec.searchFields
    : ['name'];

  const usageFilter = String(spec.usage ?? 'all').toLowerCase();
  if (!USAGE_FILTERS.includes(usageFilter)) {
    throw new RangeError(`Unknown usage filter: ${spec.usage}`);
  }
  let usageIndex = null;
  if (usageFilter !== 'all') {
    usageIndex = resolveUsageIndex(spec, opts);
    if (usageIndex === null) {
      throw new TypeError('Usage filter requires usageIndex or clips');
    }
  }

  return items.filter((item) => {
    if (!item || typeof item !== 'object') return false;
    if (allowedKinds !== null && !allowedKinds.includes(String(item.kind).toLowerCase())) {
      return false;
    }
    if (search.length > 0) {
      let matched = false;
      for (const field of searchFields) {
        const value = item[field];
        if (typeof value === 'string' && normalizeSearchText(value).includes(search)) {
          matched = true;
          break;
        }
      }
      if (!matched) return false;
    }
    if (usageFilter !== 'all') {
      const used = isMediaUsed(usageIndex, item.id);
      if (usageFilter === 'used' && !used) return false;
      if (usageFilter === 'unused' && used) return false;
    }
    return true;
  });
}

/** Convenience: filter then sort in one call. */
export function queryMediaItems(items, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const filtered = filterMediaItems(items, opts.filter ?? {}, {
    usageIndex: opts.usageIndex,
    clips: opts.clips,
  });
  return sortMediaItems(filtered, opts.sort ?? {});
}

/* -------------------------------------------------------------------------- */
/* Timeline usage + unused cleanup candidates                                 */
/* -------------------------------------------------------------------------- */

/**
 * Aggregate clip references per asset id.
 * Returns a frozen plain object: { [assetId]: { assetId, clipIds, clipCount, trackIds } }
 */
export function computeMediaUsage(clips) {
  const accumulator = new Map();
  if (Array.isArray(clips)) {
    for (const clip of clips) {
      if (!clip || typeof clip !== 'object') continue;
      const assetId = firstValidId(
        clip.asset_id,
        clip.assetId,
        clip.media_id,
        clip.mediaId,
        clip.asset,
      );
      if (assetId === null) continue;
      const key = String(assetId);
      let entry = accumulator.get(key);
      if (!entry) {
        entry = { assetId, clipIds: new Set(), clipCount: 0, trackIds: new Set() };
        accumulator.set(key, entry);
      }
      entry.clipCount += 1;
      const clipId = firstValidId(clip.clip_id, clip.id);
      if (clipId !== null) entry.clipIds.add(clipId);
      const trackId = clip.track_id ?? clip.trackId ?? clip.track;
      if (isValidId(trackId)) entry.trackIds.add(trackId);
    }
  }

  const out = {};
  const keys = [...accumulator.keys()].sort(compareIdStrings);
  for (const key of keys) {
    const entry = accumulator.get(key);
    out[key] = Object.freeze({
      assetId: entry.assetId,
      clipIds: freezeList([...entry.clipIds].sort(compareIds)),
      clipCount: entry.clipCount,
      trackIds: freezeList([...entry.trackIds].sort(compareIds)),
    });
  }
  return Object.freeze(out);
}

/** Look up usage for an asset id; missing ids return an empty entry. */
export function getMediaUsage(usageIndex, id) {
  if (usageIndex && typeof usageIndex === 'object') {
    const entry = usageIndex[String(id)];
    if (entry && typeof entry === 'object') return entry;
  }
  return Object.freeze({
    assetId: id,
    clipIds: EMPTY_ARRAY,
    clipCount: 0,
    trackIds: EMPTY_ARRAY,
  });
}

/** True when at least one clip references the asset id. */
export function isMediaUsed(usageIndex, id) {
  return getMediaUsage(usageIndex, id).clipCount > 0;
}

/**
 * Compute unused media cleanup candidates (no deletion is performed).
 * Accepts either a clips array or a precomputed usage index.
 * Returns { candidates, unusedIds, usedIds, missingAssetIds }.
 */
export function findUnusedMediaCandidates(items, clipsOrUsage) {
  const usage = Array.isArray(clipsOrUsage)
    ? computeMediaUsage(clipsOrUsage)
    : clipsOrUsage && typeof clipsOrUsage === 'object'
      ? clipsOrUsage
      : {};
  const itemList = Array.isArray(items) ? items : [];

  const candidates = [];
  const unusedIds = [];
  const usedIds = [];
  const poolKeys = new Set();
  for (const item of itemList) {
    if (!item || typeof item !== 'object' || !isValidId(item.id)) continue;
    poolKeys.add(String(item.id));
    if (isMediaUsed(usage, item.id)) usedIds.push(item.id);
    else {
      candidates.push(item);
      unusedIds.push(item.id);
    }
  }

  const missingAssetIds = Object.keys(usage)
    .filter((key) => {
      const entry = usage[key];
      return entry && entry.clipCount > 0 && !poolKeys.has(key);
    })
    .sort(compareIdStrings);

  return {
    candidates: freezeList(candidates),
    unusedIds: freezeList(unusedIds),
    usedIds: freezeList(usedIds),
    missingAssetIds: freezeList(missingAssetIds),
  };
}

/* -------------------------------------------------------------------------- */
/* Selection state                                                            */
/* -------------------------------------------------------------------------- */

function normalizeMediaModifiers(modifiers) {
  const result = { ...EMPTY_MODIFIERS };
  if (modifiers === undefined || modifiers === null) return Object.freeze(result);

  const applyToken = (token) => {
    switch (token) {
      case 'toggle':
      case 'ctrl':
      case 'control':
      case 'meta':
      case 'cmd':
      case 'command':
        result.toggle = true;
        break;
      case 'shift':
      case 'range':
        result.range = true;
        break;
      case 'add':
      case 'additive':
        result.additive = true;
        break;
      case 'alt':
      case 'subtract':
      case 'subtractive':
        result.subtractive = true;
        break;
      default:
        break;
    }
  };

  if (typeof modifiers === 'string') {
    for (const token of modifiers.toLowerCase().split('+')) {
      applyToken(token.trim());
    }
    return Object.freeze(result);
  }

  if (typeof modifiers === 'object') {
    if (modifiers.ctrlKey || modifiers.metaKey || modifiers.ctrl || modifiers.meta || modifiers.cmd) {
      result.toggle = true;
    }
    if (modifiers.shiftKey || modifiers.shift) result.range = true;
    if (modifiers.toggle) result.toggle = true;
    if (modifiers.range) result.range = true;
    if (modifiers.additive) result.additive = true;
    if (modifiers.subtractive || modifiers.altKey || modifiers.alt) result.subtractive = true;
  }
  return Object.freeze(result);
}

export { normalizeMediaModifiers };

function indexSelectionItems(items) {
  const list = [];
  const byId = new Map();
  const order = new Map();
  if (Array.isArray(items)) {
    for (const entry of items) {
      const id = entry && typeof entry === 'object' ? entry.id : entry;
      if (!isValidId(id)) continue;
      if (byId.has(id)) continue;
      byId.set(id, entry);
      order.set(id, list.length);
      list.push(id);
    }
  }
  return { list, byId, order };
}

function normalizeSelectionInput(rawState) {
  if (Array.isArray(rawState)) {
    return { selectedIds: rawState, anchorId: null };
  }
  if (rawState && typeof rawState === 'object') {
    return {
      selectedIds: Array.isArray(rawState.selectedIds) ? rawState.selectedIds : [],
      anchorId: isValidId(rawState.anchorId) ? rawState.anchorId : null,
    };
  }
  return { selectedIds: [], anchorId: null };
}

function dedupeValidIds(ids) {
  const out = [];
  const seen = new Set();
  for (const id of ids) {
    if (!isValidId(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function freezeSelectionState(selectedIds, anchorId) {
  return Object.freeze({
    selectedIds: freezeList(selectedIds),
    anchorId: isValidId(anchorId) ? anchorId : null,
  });
}

/** Create an immutable pool selection state. */
export function createMediaSelection(initial = {}) {
  const raw = normalizeSelectionInput(initial);
  const selectedIds = dedupeValidIds(raw.selectedIds);
  return freezeSelectionState(selectedIds, raw.anchorId);
}

export function diffMediaSelection(prevIds, nextIds) {
  const prevList = Array.isArray(prevIds) ? prevIds : [];
  const nextList = Array.isArray(nextIds) ? nextIds : [];
  const prevSet = new Set(prevList);
  const nextSet = new Set(nextList);
  return {
    added: nextList.filter((id) => !prevSet.has(id)),
    removed: prevList.filter((id) => !nextSet.has(id)),
  };
}

function sortSelectedIds(ids, index) {
  const unique = [];
  const seen = new Set();
  for (const id of ids) {
    if (!isValidId(id) || seen.has(id) || !index.byId.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  unique.sort((a, b) => index.order.get(a) - index.order.get(b));
  return unique;
}

function buildSelectionResult(prevState, nextIds, nextAnchor, index) {
  const selectedIds = sortSelectedIds(nextIds, index);
  const anchorId =
    isValidId(nextAnchor) && index.byId.has(nextAnchor) ? nextAnchor : null;
  const changes = diffMediaSelection(prevState.selectedIds, selectedIds);
  const selectionChanged = changes.added.length > 0 || changes.removed.length > 0;
  const changed = selectionChanged || prevState.anchorId !== anchorId;
  return {
    state: freezeSelectionState(selectedIds, anchorId),
    changes: {
      added: freezeList(changes.added),
      removed: freezeList(changes.removed),
    },
    changed,
    selectionChanged,
  };
}

/** Normalize/clean an arbitrary state against the visible item list. */
export function normalizeMediaSelection(state, items) {
  const index = indexSelectionItems(items);
  const base = normalizeSelectionInput(state);
  const selectedIds = sortSelectedIds(base.selectedIds, index);
  const anchorId =
    base.anchorId !== null && index.byId.has(base.anchorId) ? base.anchorId : null;
  return freezeSelectionState(selectedIds, anchorId);
}

/** Remove selected ids (and anchor) that no longer exist in items. */
export function pruneMediaSelection(state, items) {
  const index = indexSelectionItems(items);
  const prev = normalizeSelectionInput(state);
  return buildSelectionResult(prev, prev.selectedIds, prev.anchorId, index);
}

/** Replace the selection programmatically (AI / API path). */
export function setMediaSelection(state, items, ids, options = {}) {
  const index = indexSelectionItems(items);
  const prev = normalizeSelectionInput(state);
  const inputIds = Array.isArray(ids) ? ids : [];
  const nextAnchor = Object.prototype.hasOwnProperty.call(options, 'anchorId')
    ? options.anchorId
    : prev.anchorId;
  return buildSelectionResult(prev, inputIds, nextAnchor, index);
}

/** Click on empty pool area: clears selection unless toggle/additive is held. */
export function clickEmptyMedia(state, items, modifiers) {
  const index = indexSelectionItems(items);
  const prev = normalizeSelectionInput(state);
  const mods = normalizeMediaModifiers(modifiers);
  if (mods.toggle || mods.additive) {
    return buildSelectionResult(prev, prev.selectedIds, prev.anchorId, index);
  }
  return buildSelectionResult(prev, [], null, index);
}

function rangeIdsBetween(anchorId, targetId, index) {
  const anchorPos = index.order.get(anchorId);
  const targetPos = index.order.get(targetId);
  if (anchorPos === undefined || targetPos === undefined) return [];
  const lo = Math.min(anchorPos, targetPos);
  const hi = Math.max(anchorPos, targetPos);
  return index.list.slice(lo, hi + 1);
}

/**
 * Single click on a media item with optional modifiers.
 * - none: replace selection with the item, anchor = item
 * - toggle (ctrl/meta): toggle item, anchor = item
 * - range (shift): select anchor..item in visible order; additive/toggle unions
 * - additive: add item to selection; subtractive: remove item
 * - unknown id: behaves like clickEmpty
 */
export function selectMediaItem(state, items, id, modifiers) {
  const index = indexSelectionItems(items);
  const prev = normalizeSelectionInput(state);
  const mods = normalizeMediaModifiers(modifiers);

  if (!isValidId(id) || !index.byId.has(id)) {
    if (mods.toggle || mods.additive) {
      return buildSelectionResult(prev, prev.selectedIds, prev.anchorId, index);
    }
    return buildSelectionResult(prev, [], null, index);
  }

  if (mods.range) {
    const anchorId =
      prev.anchorId !== null && index.byId.has(prev.anchorId) ? prev.anchorId : id;
    const rangeIds = rangeIdsBetween(anchorId, id, index);
    const nextIds =
      mods.toggle || mods.additive
        ? [...prev.selectedIds, ...rangeIds]
        : rangeIds;
    return buildSelectionResult(prev, nextIds, anchorId, index);
  }

  if (mods.subtractive) {
    const nextIds = prev.selectedIds.filter((selectedId) => selectedId !== id);
    return buildSelectionResult(prev, nextIds, prev.anchorId, index);
  }

  if (mods.toggle) {
    const nextIds = prev.selectedIds.includes(id)
      ? prev.selectedIds.filter((selectedId) => selectedId !== id)
      : [...prev.selectedIds, id];
    return buildSelectionResult(prev, nextIds, id, index);
  }

  if (mods.additive) {
    return buildSelectionResult(prev, [...prev.selectedIds, id], id, index);
  }

  return buildSelectionResult(prev, [id], id, index);
}

/** Toggle one media item selection (convenience wrapper). */
export function toggleMediaItem(state, items, id) {
  return selectMediaItem(state, items, id, 'toggle');
}

/** Shift-range selection from the current anchor to id. */
export function selectMediaRange(state, items, id, modifiers) {
  const mods = normalizeMediaModifiers(modifiers);
  return selectMediaItem(state, items, id, { ...mods, range: true });
}

/** Select every visible item. */
export function selectAllMedia(state, items) {
  const index = indexSelectionItems(items);
  const prev = normalizeSelectionInput(state);
  const nextIds = index.list;
  const nextAnchor = index.list.length > 0 ? index.list[0] : null;
  return buildSelectionResult(prev, nextIds, nextAnchor, index);
}

/** Clear selection. When items are given, stale ids are reported as removed too. */
export function clearMediaSelection(state, items) {
  const prev = normalizeSelectionInput(state);
  if (Array.isArray(items)) {
    const index = indexSelectionItems(items);
    return buildSelectionResult(prev, [], null, index);
  }
  const changes = diffMediaSelection(prev.selectedIds, []);
  return {
    state: freezeSelectionState([], null),
    changes: {
      added: EMPTY_ARRAY,
      removed: freezeList(changes.removed),
    },
    changed: prev.selectedIds.length > 0 || prev.anchorId !== null,
    selectionChanged: prev.selectedIds.length > 0,
  };
}

/** Selected media items in visible order. */
export function getSelectedMediaItems(state, items) {
  const index = indexSelectionItems(items);
  const base = normalizeSelectionInput(state);
  return sortSelectedIds(base.selectedIds, index).map((id) => index.byId.get(id));
}

/** Selected ids in visible order (stale/invalid ids removed). */
export function getSelectedMediaIds(state, items) {
  const index = indexSelectionItems(items);
  const base = normalizeSelectionInput(state);
  return sortSelectedIds(base.selectedIds, index);
}

/** Check whether an id is currently selected. */
export function isMediaSelected(state, id) {
  return Boolean(
    state && Array.isArray(state.selectedIds) && state.selectedIds.includes(id),
  );
}

/* -------------------------------------------------------------------------- */
/* Rename validation + patches                                                */
/* -------------------------------------------------------------------------- */

function normalizeNameKey(name) {
  return String(name ?? '')
    .trim()
    .normalize('NFC')
    .toLowerCase();
}

/**
 * Validate a media display name.
 * options: { items, ignoreId, maxLength }
 * Returns { ok, name, code, errors } with errors [{ code, message }].
 * Codes: invalid, empty, forbidden-char, too-long, duplicate.
 */
export function validateMediaName(name, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const items = Array.isArray(opts.items) ? opts.items : [];
  const maxLength = Number.isInteger(opts.maxLength) && opts.maxLength > 0
    ? opts.maxLength
    : MAX_NAME_LENGTH;
  const ignoreId = opts.ignoreId;

  const errors = [];
  let trimmed = '';

  if (name === null || name === undefined) {
    errors.push(errorEntry('empty', 'Name is empty'));
  } else if (typeof name !== 'string') {
    errors.push(errorEntry('invalid', 'Name must be a string'));
  } else {
    trimmed = name.trim();
    if (trimmed.length === 0) {
      errors.push(errorEntry('empty', 'Name is empty'));
    } else {
      if (FORBIDDEN_NAME_PATTERN.test(trimmed)) {
        errors.push(
          errorEntry('forbidden-char', 'Name contains forbidden characters'),
        );
      }
      if ([...trimmed].length > maxLength) {
        errors.push(errorEntry('too-long', `Name exceeds ${maxLength} characters`));
      }
      const key = normalizeNameKey(trimmed);
      const duplicate = items.find(
        (item) =>
          item &&
          typeof item === 'object' &&
          isValidId(item.id) &&
          !(ignoreId !== undefined && ignoreId !== null && item.id === ignoreId) &&
          normalizeNameKey(item.name) === key,
      );
      if (duplicate) {
        errors.push(errorEntry('duplicate', `Duplicate media name: ${trimmed}`));
      }
    }
  }

  return {
    ok: errors.length === 0,
    name: trimmed,
    code: errors.length > 0 ? errors[0].code : null,
    errors: freezeList(errors),
  };
}

/** Rename one item in place (immutably) after validation. */
export function renameMediaItem(items, id, newName) {
  const list = Array.isArray(items) ? items : [];
  const index = list.findIndex((item) => item && item.id === id);
  if (index === -1) {
    const errors = freezeList([errorEntry('not-found', `Media item not found: ${id}`)]);
    return {
      ok: false,
      pool: list,
      item: null,
      previous: null,
      patch: null,
      changed: false,
      code: 'not-found',
      errors,
    };
  }

  const existing = list[index];
  const validation = validateMediaName(newName, { items: list, ignoreId: id });
  if (!validation.ok) {
    return {
      ok: false,
      pool: list,
      item: existing,
      previous: existing,
      patch: null,
      changed: false,
      code: validation.code,
      errors: validation.errors,
    };
  }

  if (validation.name === existing.name) {
    return {
      ok: true,
      pool: freezeList(list.slice()),
      item: existing,
      previous: existing,
      patch: null,
      changed: false,
      code: null,
      errors: EMPTY_ARRAY,
    };
  }

  const updated = freezeItem({ ...existing, name: validation.name });
  const nextPool = list.slice();
  nextPool[index] = updated;
  return {
    ok: true,
    pool: freezeList(nextPool),
    item: updated,
    previous: existing,
    patch: Object.freeze({ id, from: existing.name, to: validation.name }),
    changed: true,
    code: null,
    errors: EMPTY_ARRAY,
  };
}

function normalizeRenameChanges(changes) {
  if (Array.isArray(changes)) {
    return changes.map((entry) => {
      if (!entry || typeof entry !== 'object') return { id: entry, name: undefined };
      const name = entry.name !== undefined ? entry.name : entry.newName;
      return { id: entry.id, name };
    });
  }
  if (changes && typeof changes === 'object') {
    return Object.keys(changes).map((key) => ({ id: key, name: changes[key] }));
  }
  throw new TypeError('Rename changes must be an array or object map');
}

/**
 * Validate a batch of renames atomically and produce rename patches.
 * changes: [{ id, name }] or { [id]: name }
 * Returns { ok, patches: [{ id, from, to }], errors, pool, changed }.
 * Final names are checked for duplicates (so swaps are allowed).
 * When !ok, pool is the unchanged input list.
 */
export function planBatchRename(items, changes) {
  const list = Array.isArray(items) ? items : [];
  const requests = normalizeRenameChanges(changes);
  const errors = [];
  const itemById = new Map();
  list.forEach((item, index) => {
    if (item && isValidId(item.id) && !itemById.has(item.id)) {
      itemById.set(item.id, { item, index });
    }
  });

  const seenRequestIds = new Set();
  const proposals = [];

  for (const request of requests) {
    const { id } = request;
    if (!isValidId(id)) {
      errors.push(batchError(id ?? null, 'invalid-id', 'Rename request requires a valid id'));
      continue;
    }
    if (seenRequestIds.has(id)) {
      errors.push(batchError(id, 'duplicate-request', `Duplicate rename request: ${id}`));
      continue;
    }
    seenRequestIds.add(id);

    const entry = itemById.get(id);
    if (!entry) {
      errors.push(batchError(id, 'not-found', `Media item not found: ${id}`));
      continue;
    }

    const validation = validateMediaName(request.name, { items: [] });
    if (!validation.ok) {
      for (const err of validation.errors) {
        errors.push(batchError(id, err.code, err.message));
      }
      continue;
    }
    proposals.push({
      id,
      index: entry.index,
      item: entry.item,
      name: validation.name,
    });
  }

  // Final-name duplicate check across the whole pool.
  const finalNames = list.map((item) => normalizeNameKey(item?.name));
  for (const proposal of proposals) {
    finalNames[proposal.index] = normalizeNameKey(proposal.name);
  }
  for (const proposal of proposals) {
    const key = normalizeNameKey(proposal.name);
    let duplicate = false;
    for (let i = 0; i < finalNames.length; i += 1) {
      if (i === proposal.index) continue;
      if (finalNames[i] === key) {
        duplicate = true;
        break;
      }
    }
    if (duplicate) {
      errors.push(
        batchError(proposal.id, 'duplicate', `Duplicate media name: ${proposal.name}`),
      );
      proposal.duplicate = true;
    }
  }

  const patches = [];
  for (const proposal of proposals) {
    if (proposal.duplicate) continue;
    if (proposal.item.name === proposal.name) continue;
    patches.push(
      Object.freeze({ id: proposal.id, from: proposal.item.name, to: proposal.name }),
    );
  }

  const ok = errors.length === 0;
  if (!ok) {
    return {
      ok: false,
      patches: freezeList(patches),
      errors: freezeList(errors),
      pool: list,
      changed: false,
    };
  }

  const nextPool = list.slice();
  for (const proposal of proposals) {
    if (proposal.item.name === proposal.name) continue;
    nextPool[proposal.index] = freezeItem({ ...proposal.item, name: proposal.name });
  }
  return {
    ok: true,
    patches: freezeList(patches),
    errors: EMPTY_ARRAY,
    pool: freezeList(nextPool),
    changed: patches.length > 0,
  };
}

/** Apply pre-validated rename patches ({ id, to } or { id, name }) immutably. */
export function applyRenamePatches(items, patches) {
  const list = Array.isArray(items) ? items : [];
  const targets = new Map();
  if (Array.isArray(patches)) {
    for (const patch of patches) {
      if (!patch || typeof patch !== 'object' || !isValidId(patch.id)) continue;
      const name = patch.to !== undefined ? patch.to : patch.name;
      if (typeof name !== 'string' || name.trim().length === 0) continue;
      targets.set(patch.id, name.trim());
    }
  }
  const nextPool = list.map((item) => {
    if (!item || typeof item !== 'object' || !targets.has(item.id)) return item;
    const nextName = targets.get(item.id);
    if (nextName === item.name) return item;
    return freezeItem({ ...item, name: nextName });
  });
  return freezeList(nextPool);
}

function padNumber(value, padding) {
  const sign = value < 0 ? '-' : '';
  const digits = String(Math.abs(Math.trunc(value)));
  const width = Number.isInteger(padding) && padding > 0 ? padding : 0;
  return `${sign}${digits.padStart(width, '0')}`;
}

function splitExtension(name) {
  if (typeof name !== 'string') return { base: '', ext: '' };
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return { base: name, ext: '' };
  return { base: name.slice(0, dot), ext: name.slice(dot) };
}

/**
 * Build numbered rename patches for a list of ids.
 * options: { prefix, suffix, start, step, padding, keepExtension }
 * Defaults: prefix '', suffix '', start 1, step 1, padding 2, keepExtension true.
 * ids null/undefined means all pool items in pool order.
 */
export function planNumberedRename(items, ids, options = {}) {
  const list = Array.isArray(items) ? items : [];
  const opts = options && typeof options === 'object' ? options : {};
  if (ids !== undefined && ids !== null && !Array.isArray(ids)) {
    throw new TypeError('ids must be an array or null');
  }
  const prefix = opts.prefix === undefined || opts.prefix === null ? '' : String(opts.prefix);
  const suffix = opts.suffix === undefined || opts.suffix === null ? '' : String(opts.suffix);
  const start = isFiniteNumber(opts.start) ? Math.trunc(opts.start) : 1;
  const step = isFiniteNumber(opts.step) ? Math.trunc(opts.step) : 1;
  const padding = Number.isInteger(opts.padding) && opts.padding >= 0 ? opts.padding : 2;
  const keepExtension = opts.keepExtension !== false;

  const idList = ids === undefined || ids === null ? list.map((item) => item?.id) : ids;
  const itemById = new Map();
  for (const item of list) {
    if (item && isValidId(item.id) && !itemById.has(item.id)) itemById.set(item.id, item);
  }

  const errors = [];
  const changes = [];
  const seen = new Set();
  let counter = 0;
  for (const id of idList) {
    if (seen.has(id)) continue;
    seen.add(id);
    const item = itemById.get(id);
    if (!item) {
      errors.push(
        Object.freeze({
          id,
          code: 'not-found',
          message: `Media item not found: ${id}`,
        }),
      );
      continue;
    }
    const numberText = padNumber(start + counter * step, padding);
    counter += 1;
    let name = `${prefix}${numberText}${suffix}`;
    if (keepExtension) {
      const { ext } = splitExtension(item.name);
      name += ext;
    }
    changes.push({ id, name });
  }

  const planned = planBatchRename(list, changes);
  if (errors.length > 0) {
    return {
      ok: false,
      patches: planned.patches,
      errors: freezeList([...errors, ...planned.errors]),
      pool: list,
      changed: false,
    };
  }
  return planned;
}
