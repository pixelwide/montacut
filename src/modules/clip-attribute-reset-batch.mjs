// MontaCut selected-clip attribute reset (batch) pure module.
// No DOM, no I/O, no platform APIs. All functions are pure: inputs are never
// mutated and every result is a fresh object.
//
// The same plan computation drives both preview and execution, so the numbers
// shown before confirming (clips / attributes / entries that actually change)
// always match what execution applies. Already-default attributes are excluded.
// Locked tracks, locked clips and inactive clips are skipped with distinct
// reasons. Execution returns per-clip previous-value snapshots for undo.

export const CLIP_ATTRIBUTE_RESET_VERSION = 1;

export const RESET_ATTRIBUTES = Object.freeze({
  POSITION: 'position',
  SIZE: 'size',
  ROTATION: 'rotation',
  OPACITY: 'opacity',
  SPEED: 'speed',
  VOLUME: 'volume',
});

export const RESET_ATTRIBUTE_IDS = Object.freeze([
  RESET_ATTRIBUTES.POSITION,
  RESET_ATTRIBUTES.SIZE,
  RESET_ATTRIBUTES.ROTATION,
  RESET_ATTRIBUTES.OPACITY,
  RESET_ATTRIBUTES.SPEED,
  RESET_ATTRIBUTES.VOLUME,
]);

// Defaults are what "초기화" means for each attribute.
// - position: offset { x, y } (unitless project coordinates), default 0/0
// - size: relative scale { width, height } where 1 = original size, default 1/1
// - rotation: degrees, default 0
// - opacity: 0..1, default 1
// - speed: multiplier 0.1..8, default 1
// - volume: 0..2 multiplier, default 1
export const RESET_ATTRIBUTE_DEFAULTS = Object.freeze({
  position: Object.freeze({ x: 0, y: 0 }),
  size: Object.freeze({ width: 1, height: 1 }),
  rotation: 0,
  opacity: 1,
  speed: 1,
  volume: 1,
});

// Icon keys for the icon-first UI (per-attribute reset icon / checkmark state).
export const RESET_ATTRIBUTE_ICONS = Object.freeze({
  position: 'move',
  size: 'resize',
  rotation: 'rotate',
  opacity: 'opacity',
  speed: 'speed',
  volume: 'volume',
});

export const RESET_ATTRIBUTE_META = Object.freeze(
  RESET_ATTRIBUTE_IDS.map((id, index) =>
    Object.freeze({
      id,
      order: index,
      icon: RESET_ATTRIBUTE_ICONS[id],
      default: cloneValue(RESET_ATTRIBUTE_DEFAULTS[id]),
    }),
  ),
);

export const RESET_SKIP_REASONS = Object.freeze({
  CLIP_NOT_FOUND: 'CLIP_NOT_FOUND',
  INACTIVE_CLIP: 'INACTIVE_CLIP',
  LOCKED_TRACK: 'LOCKED_TRACK',
  LOCKED_CLIP: 'LOCKED_CLIP',
});

export const RESET_BLOCK_REASONS = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_CLIPS: 'INVALID_CLIPS',
  INVALID_CLIP: 'INVALID_CLIP',
  INVALID_TRACKS: 'INVALID_TRACKS',
  INVALID_SELECTION: 'INVALID_SELECTION',
  INVALID_ATTRIBUTES: 'INVALID_ATTRIBUTES',
  EMPTY_ATTRIBUTES: 'EMPTY_ATTRIBUTES',
  UNKNOWN_ATTRIBUTE: 'UNKNOWN_ATTRIBUTE',
  INVALID_VALUE: 'INVALID_VALUE',
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  INVALID_RECIPE: 'INVALID_RECIPE',
  NOTHING_TO_UNDO: 'NOTHING_TO_UNDO',
});

const EPS = 1e-9;
const MIN_SPEED = 0.1;
const MAX_SPEED = 8;
const MIN_VOLUME = 0;
const MAX_VOLUME = 2;

const ATTRIBUTE_ID_SET = new Set(RESET_ATTRIBUTE_IDS);

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}
function isValidId(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) out[key] = cloneValue(value[key]);
    return out;
  }
  return value;
}

function cloneAttributes(attributes) {
  return isPlainObject(attributes) ? cloneValue(attributes) : {};
}

function cloneClip(clip) {
  return { ...clip, attributes: cloneAttributes(clip.attributes) };
}

function cloneClips(clips) {
  return clips.map(cloneClip);
}

function blocked(code, message, details = {}) {
  return Object.freeze({ code, message, ...details });
}

function zeroSummary() {
  return Object.freeze({
    clipCount: 0,
    attributeCount: 0,
    entryCount: 0,
    skippedCount: 0,
  });
}

function blockedResult(code, message, details = {}) {
  return {
    ok: false,
    status: 'blocked',
    blocked: blocked(code, message, details),
    preview: null,
    summary: zeroSummary(),
    skipped: [],
    duplicates: { clipIds: [], attributes: [] },
  };
}

function approxEqualNumber(a, b) {
  return Math.abs(a - b) <= EPS;
}

function valuesEqual(attribute, a, b) {
  if (attribute === 'position') {
    return approxEqualNumber(a.x, b.x) && approxEqualNumber(a.y, b.y);
  }
  if (attribute === 'size') {
    return approxEqualNumber(a.width, b.width) && approxEqualNumber(a.height, b.height);
  }
  return approxEqualNumber(a, b);
}

// Returns a normalized copy of `value` for `attribute`, or null when invalid.
export function normalizeAttributeValue(attribute, value) {
  if (!ATTRIBUTE_ID_SET.has(attribute)) return null;
  if (attribute === 'position') {
    if (!isPlainObject(value)) return null;
    if (!isFiniteNumber(value.x) || !isFiniteNumber(value.y)) return null;
    return { x: value.x, y: value.y };
  }
  if (attribute === 'size') {
    if (!isPlainObject(value)) return null;
    if (
      !isFiniteNumber(value.width) ||
      !isFiniteNumber(value.height) ||
      value.width <= 0 ||
      value.height <= 0
    ) {
      return null;
    }
    return { width: value.width, height: value.height };
  }
  if (!isFiniteNumber(value)) return null;
  if (attribute === 'rotation') return value;
  if (attribute === 'opacity') {
    return value >= -EPS && value <= 1 + EPS ? value : null;
  }
  if (attribute === 'speed') {
    return value >= MIN_SPEED - EPS && value <= MAX_SPEED + EPS ? value : null;
  }
  if (attribute === 'volume') {
    return value >= MIN_VOLUME - EPS && value <= MAX_VOLUME + EPS ? value : null;
  }
  return null;
}

export function getDefaultAttributeValue(attribute) {
  if (!ATTRIBUTE_ID_SET.has(attribute)) return undefined;
  return cloneValue(RESET_ATTRIBUTE_DEFAULTS[attribute]);
}

export function isAttributeDefault(attribute, value) {
  if (!ATTRIBUTE_ID_SET.has(attribute)) return false;
  const normalized = normalizeAttributeValue(attribute, value);
  if (normalized === null) return false;
  return valuesEqual(attribute, normalized, RESET_ATTRIBUTE_DEFAULTS[attribute]);
}

function validateTracks(input) {
  const locked = new Set();
  if (input.tracks !== undefined) {
    if (!Array.isArray(input.tracks)) {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_TRACKS,
        'tracks must be an array of { id, locked }',
      ) };
    }
    for (let i = 0; i < input.tracks.length; i += 1) {
      const raw = input.tracks[i];
      if (!isPlainObject(raw) || !isValidId(raw.id)) {
        return { ok: false, result: blockedResult(
          RESET_BLOCK_REASONS.INVALID_TRACKS,
          `track at index ${i} must be an object with a valid id`,
          { index: i },
        ) };
      }
      if (raw.locked !== undefined && typeof raw.locked !== 'boolean') {
        return { ok: false, result: blockedResult(
          RESET_BLOCK_REASONS.INVALID_TRACKS,
          `track ${String(raw.id)} locked must be a boolean`,
          { trackId: raw.id },
        ) };
      }
      if (raw.locked === true) locked.add(raw.id);
    }
  }
  if (input.lockedTrackIds !== undefined) {
    if (!Array.isArray(input.lockedTrackIds)) {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_TRACKS,
        'lockedTrackIds must be an array',
      ) };
    }
    for (const id of input.lockedTrackIds) {
      if (!isValidId(id)) {
        return { ok: false, result: blockedResult(
          RESET_BLOCK_REASONS.INVALID_TRACKS,
          'lockedTrackIds entries must be valid ids',
        ) };
      }
      locked.add(id);
    }
  }
  return { ok: true, locked };
}

function validateClips(clips) {
  if (!Array.isArray(clips)) {
    return { ok: false, result: blockedResult(
      RESET_BLOCK_REASONS.INVALID_CLIPS,
      'clips must be an array',
    ) };
  }
  const map = new Map();
  for (let i = 0; i < clips.length; i += 1) {
    const raw = clips[i];
    if (!isPlainObject(raw) || !isValidId(raw.id)) {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_CLIP,
        `clip at index ${i} must be an object with a valid id`,
        { index: i },
      ) };
    }
    if (map.has(raw.id)) {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_CLIP,
        `duplicate clip id in clips: ${String(raw.id)}`,
        { clipId: raw.id },
      ) };
    }
    if (raw.trackId !== undefined && raw.trackId !== null && !isValidId(raw.trackId)) {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_CLIP,
        `clip ${String(raw.id)} trackId must be a valid id or null`,
        { clipId: raw.id },
      ) };
    }
    if (raw.locked !== undefined && typeof raw.locked !== 'boolean') {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_CLIP,
        `clip ${String(raw.id)} locked must be a boolean`,
        { clipId: raw.id },
      ) };
    }
    if (raw.active !== undefined && typeof raw.active !== 'boolean') {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_CLIP,
        `clip ${String(raw.id)} active must be a boolean`,
        { clipId: raw.id },
      ) };
    }
    if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_CLIP,
        `clip ${String(raw.id)} enabled must be a boolean`,
        { clipId: raw.id },
      ) };
    }
    if (raw.attributes !== undefined && !isPlainObject(raw.attributes)) {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_CLIP,
        `clip ${String(raw.id)} attributes must be a plain object`,
        { clipId: raw.id },
      ) };
    }
    map.set(raw.id, raw);
  }
  return { ok: true, map };
}

function resolveAttributes(input) {
  if (input.attributes === undefined) {
    return { ok: true, attributes: [...RESET_ATTRIBUTE_IDS], duplicates: [] };
  }
  if (!Array.isArray(input.attributes)) {
    return { ok: false, result: blockedResult(
      RESET_BLOCK_REASONS.INVALID_ATTRIBUTES,
      'attributes must be an array of attribute ids',
    ) };
  }
  if (input.attributes.length === 0) {
    return { ok: false, result: blockedResult(
      RESET_BLOCK_REASONS.EMPTY_ATTRIBUTES,
      'attributes must contain at least one attribute id',
    ) };
  }
  const seen = new Set();
  const duplicates = new Set();
  const attributes = [];
  for (let i = 0; i < input.attributes.length; i += 1) {
    const id = input.attributes[i];
    if (typeof id !== 'string') {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_ATTRIBUTES,
        `attribute at index ${i} must be a string`,
        { index: i },
      ) };
    }
    if (!ATTRIBUTE_ID_SET.has(id)) {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.UNKNOWN_ATTRIBUTE,
        `unknown attribute: ${id}`,
        { attribute: id },
      ) };
    }
    if (seen.has(id)) {
      duplicates.add(id);
      continue;
    }
    seen.add(id);
    attributes.push(id);
  }
  return { ok: true, attributes, duplicates: [...duplicates] };
}

function resolveSelection(input) {
  if (!Array.isArray(input.selectedClipIds) || input.selectedClipIds.length === 0) {
    return { ok: false, result: blockedResult(
      RESET_BLOCK_REASONS.INVALID_SELECTION,
      'selectedClipIds must be a non-empty array of clip ids',
    ) };
  }
  const seen = new Set();
  const duplicates = new Set();
  const selectedClipIds = [];
  for (let i = 0; i < input.selectedClipIds.length; i += 1) {
    const id = input.selectedClipIds[i];
    if (!isValidId(id)) {
      return { ok: false, result: blockedResult(
        RESET_BLOCK_REASONS.INVALID_SELECTION,
        `selectedClipIds entry at index ${i} must be a valid id`,
        { index: i },
      ) };
    }
    if (seen.has(id)) {
      duplicates.add(id);
      continue;
    }
    seen.add(id);
    selectedClipIds.push(id);
  }
  return { ok: true, selectedClipIds, duplicates: [...duplicates] };
}

function isClipActive(raw) {
  if (raw.active !== undefined) return raw.active;
  if (raw.enabled !== undefined) return raw.enabled;
  return true;
}

// Core pure plan used by both preview and execution.
function computePlan(input) {
  if (!isPlainObject(input)) {
    return blockedResult(
      RESET_BLOCK_REASONS.INVALID_INPUT,
      'input must be a plain object',
    );
  }

  const clipsCheck = validateClips(input.clips);
  if (!clipsCheck.ok) return clipsCheck.result;
  const clipMap = clipsCheck.map;

  const tracksCheck = validateTracks(input);
  if (!tracksCheck.ok) return tracksCheck.result;
  const lockedTrackIds = tracksCheck.locked;

  const selectionCheck = resolveSelection(input);
  if (!selectionCheck.ok) return selectionCheck.result;
  const { selectedClipIds, duplicates: duplicateClipIds } = selectionCheck;

  const attributesCheck = resolveAttributes(input);
  if (!attributesCheck.ok) return attributesCheck.result;
  const { attributes, duplicates: duplicateAttributes } = attributesCheck;

  const skipped = [];
  const changedClips = [];
  const defaultOnlyClips = [];
  const changes = [];
  const changedByClip = new Map();
  const perAttributeCount = new Map(attributes.map((id) => [id, 0]));
  const attributeOrder = new Map(attributes.map((id, index) => [id, index]));

  for (const clipId of selectedClipIds) {
    const raw = clipMap.get(clipId);
    if (!raw) {
      skipped.push({
        clipId,
        trackId: null,
        reason: RESET_SKIP_REASONS.CLIP_NOT_FOUND,
      });
      continue;
    }
    const trackId = raw.trackId === undefined ? null : raw.trackId;
    if (!isClipActive(raw)) {
      skipped.push({
        clipId,
        trackId,
        reason: RESET_SKIP_REASONS.INACTIVE_CLIP,
      });
      continue;
    }
    if (trackId !== null && lockedTrackIds.has(trackId)) {
      skipped.push({
        clipId,
        trackId,
        reason: RESET_SKIP_REASONS.LOCKED_TRACK,
      });
      continue;
    }
    if (raw.locked === true) {
      skipped.push({
        clipId,
        trackId,
        reason: RESET_SKIP_REASONS.LOCKED_CLIP,
      });
      continue;
    }

    const rawAttributes = isPlainObject(raw.attributes) ? raw.attributes : {};
    const clipChanges = [];
    const unchangedAttributes = [];

    for (const attribute of attributes) {
      const hasValue = Object.prototype.hasOwnProperty.call(rawAttributes, attribute);
      const rawValue = hasValue ? rawAttributes[attribute] : undefined;
      const currentValue =
        rawValue === undefined ? cloneValue(RESET_ATTRIBUTE_DEFAULTS[attribute]) : rawValue;
      const normalized = normalizeAttributeValue(attribute, currentValue);
      if (normalized === null) {
        return blockedResult(
          RESET_BLOCK_REASONS.INVALID_VALUE,
          `clip ${String(clipId)} has invalid value for ${attribute}`,
          { clipId, attribute, value: cloneValue(currentValue) },
        );
      }
      if (valuesEqual(attribute, normalized, RESET_ATTRIBUTE_DEFAULTS[attribute])) {
        unchangedAttributes.push(attribute);
        continue;
      }
      const change = {
        clipId,
        trackId,
        attribute,
        icon: RESET_ATTRIBUTE_ICONS[attribute],
        from: cloneValue(normalized),
        to: cloneValue(RESET_ATTRIBUTE_DEFAULTS[attribute]),
      };
      clipChanges.push(change);
      changes.push(change);
      perAttributeCount.set(attribute, perAttributeCount.get(attribute) + 1);
    }

    if (clipChanges.length > 0) {
      changedClips.push({
        clipId,
        trackId,
        changes: clipChanges.map((change) => ({
          attribute: change.attribute,
          icon: change.icon,
          from: cloneValue(change.from),
          to: cloneValue(change.to),
        })),
        unchangedAttributes,
      });
      changedByClip.set(clipId, clipChanges);
    } else {
      defaultOnlyClips.push({
        clipId,
        trackId,
        unchangedAttributes,
      });
    }
  }

  const changedAttributeIds = attributes.filter(
    (id) => perAttributeCount.get(id) > 0,
  );
  const entryCount = changes.length;
  const summary = Object.freeze({
    clipCount: changedClips.length,
    attributeCount: changedAttributeIds.length,
    entryCount,
    skippedCount: skipped.length,
  });

  const preview = {
    clips: changedClips,
    defaultOnlyClips,
    attributes: attributes
      .slice()
      .sort((a, b) => attributeOrder.get(a) - attributeOrder.get(b))
      .map((id) => ({
        id,
        icon: RESET_ATTRIBUTE_ICONS[id],
        selected: true,
        default: cloneValue(RESET_ATTRIBUTE_DEFAULTS[id]),
        changedClipCount: perAttributeCount.get(id),
      })),
    changedAttributeIds,
  };

  return {
    ok: true,
    status: entryCount > 0 ? 'ready' : 'noop',
    blocked: null,
    attributes,
    selectedClipIds,
    duplicates: {
      clipIds: duplicateClipIds,
      attributes: duplicateAttributes,
    },
    skipped,
    preview,
    summary,
    changes,
    changedByClip,
  };
}

// Preview-only calculation (no state change). Shares computePlan with execute.
export function planClipAttributeReset(input) {
  const plan = computePlan(input);
  if (!plan.ok) return plan;
  return {
    ok: true,
    status: plan.status,
    blocked: null,
    selectedClipIds: plan.selectedClipIds,
    attributes: plan.attributes,
    duplicates: plan.duplicates,
    skipped: plan.skipped,
    preview: plan.preview,
    summary: plan.summary,
  };
}

export const previewClipAttributeReset = planClipAttributeReset;

// Executes the reset and returns the new clips plus per-clip before-value
// snapshots for undo and a flat change list.
export function executeClipAttributeReset(input) {
  const plan = computePlan(input);
  if (!plan.ok) return plan;

  const sourceClips = input.clips;
  if (plan.status === 'noop') {
    return {
      ok: true,
      status: 'noop',
      blocked: null,
      selectedClipIds: plan.selectedClipIds,
      attributes: plan.attributes,
      duplicates: plan.duplicates,
      skipped: plan.skipped,
      preview: plan.preview,
      summary: plan.summary,
      snapshot: [],
      changes: [],
      clips: cloneClips(sourceClips),
    };
  }

  const snapshotByClip = new Map();
  for (const [clipId, clipChanges] of plan.changedByClip.entries()) {
    const rawClip = sourceClips.find((clip) => clip.id === clipId);
    const trackId = rawClip && rawClip.trackId !== undefined ? rawClip.trackId : null;
    const before = {};
    for (const change of clipChanges) {
      before[change.attribute] = cloneValue(change.from);
    }
    snapshotByClip.set(clipId, { clipId, trackId, before });
  }

  const nextClips = sourceClips.map((clip) => {
    const clipChanges = plan.changedByClip.get(clip.id);
    if (!clipChanges) return cloneClip(clip);
    const nextAttributes = cloneAttributes(clip.attributes);
    for (const change of clipChanges) {
      nextAttributes[change.attribute] = cloneValue(change.to);
    }
    return { ...clip, attributes: nextAttributes };
  });

  const snapshot = plan.selectedClipIds
    .filter((clipId) => snapshotByClip.has(clipId))
    .map((clipId) => {
      const entry = snapshotByClip.get(clipId);
      return { clipId: entry.clipId, trackId: entry.trackId, before: cloneValue(entry.before) };
    });

  const changes = plan.changes.map((change) => ({
    clipId: change.clipId,
    trackId: change.trackId,
    attribute: change.attribute,
    icon: change.icon,
    from: cloneValue(change.from),
    to: cloneValue(change.to),
  }));

  return {
    ok: true,
    status: 'applied',
    blocked: null,
    selectedClipIds: plan.selectedClipIds,
    attributes: plan.attributes,
    duplicates: plan.duplicates,
    skipped: plan.skipped,
    preview: plan.preview,
    summary: plan.summary,
    snapshot,
    changes,
    clips: nextClips,
  };
}

export const applyClipAttributeReset = executeClipAttributeReset;

// Restores previous values from an execution snapshot (LIFO-friendly: caller
// decides which snapshot entry to pass). Input clips are not mutated.
export function undoClipAttributeReset(clips, snapshot) {
  if (!Array.isArray(clips)) {
    return blockedResult(
      RESET_BLOCK_REASONS.INVALID_CLIPS,
      'clips must be an array',
    );
  }
  if (!Array.isArray(snapshot)) {
    return blockedResult(
      RESET_BLOCK_REASONS.INVALID_INPUT,
      'snapshot must be an array',
    );
  }
  if (snapshot.length === 0) {
    return blockedResult(
      RESET_BLOCK_REASONS.NOTHING_TO_UNDO,
      'snapshot is empty',
    );
  }

  const clipMap = new Map();
  for (const clip of clips) {
    if (isPlainObject(clip) && isValidId(clip.id)) clipMap.set(clip.id, clip);
  }

  const restoreByClip = new Map();
  const skipped = [];
  for (let i = 0; i < snapshot.length; i += 1) {
    const entry = snapshot[i];
    if (!isPlainObject(entry) || !isValidId(entry.clipId) || !isPlainObject(entry.before)) {
      return blockedResult(
        RESET_BLOCK_REASONS.INVALID_INPUT,
        `snapshot entry at index ${i} must be { clipId, before }`,
        { index: i },
      );
    }
    if (!clipMap.has(entry.clipId)) {
      skipped.push({
        clipId: entry.clipId,
        trackId: entry.trackId === undefined ? null : entry.trackId,
        reason: RESET_SKIP_REASONS.CLIP_NOT_FOUND,
      });
      continue;
    }
    const restored = {};
    for (const [attribute, value] of Object.entries(entry.before)) {
      if (!ATTRIBUTE_ID_SET.has(attribute)) {
        return blockedResult(
          RESET_BLOCK_REASONS.UNKNOWN_ATTRIBUTE,
          `unknown attribute in snapshot: ${attribute}`,
          { clipId: entry.clipId, attribute },
        );
      }
      const normalized = normalizeAttributeValue(attribute, value);
      if (normalized === null) {
        return blockedResult(
          RESET_BLOCK_REASONS.INVALID_VALUE,
          `snapshot has invalid value for ${attribute} on clip ${String(entry.clipId)}`,
          { clipId: entry.clipId, attribute },
        );
      }
      restored[attribute] = cloneValue(normalized);
    }
    restoreByClip.set(entry.clipId, restored);
  }

  const nextClips = clips.map((clip) => {
    if (!isPlainObject(clip)) return clip;
    const restored = restoreByClip.get(clip.id);
    if (!restored) return cloneClip(clip);
    const nextAttributes = cloneAttributes(clip.attributes);
    for (const [attribute, value] of Object.entries(restored)) {
      nextAttributes[attribute] = cloneValue(value);
    }
    return { ...clip, attributes: nextAttributes };
  });

  const restored = [];
  for (const [clipId, attributes] of restoreByClip.entries()) {
    restored.push({ clipId, attributes: cloneValue(attributes) });
  }

  return {
    ok: true,
    status: restored.length > 0 ? 'undone' : 'noop',
    blocked: null,
    clips: nextClips,
    restored,
    skipped,
  };
}

// AI / API recipe runner: sequential reset/undo steps over the same clips.
// steps: [{ type: 'reset', selectedClipIds?, clipIds?, attributes? }, { type: 'undo' }]
export function runClipAttributeResetRecipe(clips, steps, options = {}) {
  if (!Array.isArray(steps) || steps.length === 0) {
    return blockedResult(
      RESET_BLOCK_REASONS.INVALID_RECIPE,
      'recipe steps must be a non-empty array',
    );
  }
  if (!Array.isArray(clips)) {
    return blockedResult(
      RESET_BLOCK_REASONS.INVALID_CLIPS,
      'clips must be an array',
    );
  }
  const baseOptions = isPlainObject(options) ? options : {};
  const tracks = baseOptions.tracks;
  const lockedTrackIds = baseOptions.lockedTrackIds;

  let currentClips = cloneClips(clips);
  const undoStack = [];
  const stepResults = [];
  let ok = true;

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (!isPlainObject(step)) {
      return blockedResult(
        RESET_BLOCK_REASONS.INVALID_RECIPE,
        `recipe step at index ${i} must be a plain object`,
        { index: i },
      );
    }
    const type = step.type === undefined ? 'reset' : step.type;
    if (type === 'reset') {
      const selection = step.selectedClipIds !== undefined
        ? step.selectedClipIds
        : step.clipIds;
      const input = {
        clips: currentClips,
        selectedClipIds: selection,
        attributes: step.attributes,
      };
      if (tracks !== undefined) input.tracks = tracks;
      if (lockedTrackIds !== undefined) input.lockedTrackIds = lockedTrackIds;
      if (step.tracks !== undefined) input.tracks = step.tracks;
      if (step.lockedTrackIds !== undefined) input.lockedTrackIds = step.lockedTrackIds;

      const result = executeClipAttributeReset(input);
      if (!result.ok) {
        ok = false;
        stepResults.push({ index: i, type, ok: false, status: 'blocked', blocked: result.blocked });
        continue;
      }
      if (result.status === 'applied') {
        currentClips = result.clips;
        undoStack.push(result.snapshot);
      }
      stepResults.push({
        index: i,
        type,
        ok: true,
        status: result.status,
        blocked: null,
        summary: result.summary,
        skipped: result.skipped,
        duplicates: result.duplicates,
        snapshot: result.snapshot,
        changes: result.changes,
      });
      continue;
    }
    if (type === 'undo') {
      if (undoStack.length === 0) {
        ok = false;
        stepResults.push({
          index: i,
          type,
          ok: false,
          status: 'blocked',
          blocked: blocked(
            RESET_BLOCK_REASONS.NOTHING_TO_UNDO,
            'no reset step to undo',
          ),
        });
        continue;
      }
      const snapshot = undoStack.pop();
      const result = undoClipAttributeReset(currentClips, snapshot);
      if (!result.ok) {
        ok = false;
        stepResults.push({ index: i, type, ok: false, status: 'blocked', blocked: result.blocked });
        continue;
      }
      currentClips = result.clips;
      stepResults.push({
        index: i,
        type,
        ok: true,
        status: result.status,
        blocked: null,
        restored: result.restored,
        skipped: result.skipped,
      });
      continue;
    }
    return blockedResult(
      RESET_BLOCK_REASONS.UNKNOWN_COMMAND,
      `unknown recipe step type: ${String(type)}`,
      { index: i, type },
    );
  }

  return {
    ok,
    status: ok ? 'applied' : 'blocked',
    blocked: null,
    steps: stepResults,
    clips: currentClips,
    undoDepth: undoStack.length,
  };
}
