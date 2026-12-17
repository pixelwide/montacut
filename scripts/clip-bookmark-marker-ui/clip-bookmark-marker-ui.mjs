// Pure timeline bookmark/marker model for MontaCut (no DOM, no I/O).
// Position unit: same numeric unit as the host timeline (recommended: ms).

export const SCHEMA_VERSION = 1;
export const MAX_NOTE_LENGTH = 200;

export const MARKER_COLOR_PRESETS = Object.freeze([
  Object.freeze({ id: 'yellow', label: '노랑', hex: '#f5c518' }),
  Object.freeze({ id: 'green', label: '초록', hex: '#34c759' }),
  Object.freeze({ id: 'blue', label: '파랑', hex: '#0a84ff' }),
  Object.freeze({ id: 'pink', label: '분홍', hex: '#ff375f' }),
  Object.freeze({ id: 'purple', label: '보라', hex: '#bf5af2' }),
  Object.freeze({ id: 'red', label: '빨강', hex: '#ff453a' }),
]);
export const MARKER_COLORS = Object.freeze(MARKER_COLOR_PRESETS.map((p) => p.id));
export const DEFAULT_MARKER_COLOR = 'yellow';

let idSeq = 0;
const nextId = () => `mk_${++idSeq}`;

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

export function clampPosition(value) {
  return isFiniteNumber(value) ? Math.max(0, value) : 0;
}

export function normalizeColor(color) {
  return MARKER_COLORS.includes(color) ? color : DEFAULT_MARKER_COLOR;
}

export function getColorPreset(color) {
  const id = normalizeColor(color);
  return MARKER_COLOR_PRESETS.find((p) => p.id === id);
}

export function normalizeNote(note) {
  if (typeof note !== 'string') return '';
  const trimmed = note.trim();
  return trimmed.length > MAX_NOTE_LENGTH ? trimmed.slice(0, MAX_NOTE_LENGTH) : trimmed;
}

export function validateRange(start, end) {
  if (!isFiniteNumber(start) || !isFiniteNumber(end)) {
    return { valid: false, reason: 'non-finite' };
  }
  if (end <= start) return { valid: false, reason: 'end<=start' };
  return { valid: true };
}

export function isRangeMarker(marker) {
  return Boolean(marker) && isFiniteNumber(marker.end) && marker.end > marker.at;
}

export function createMarker(input = {}) {
  const at = clampPosition(input.at);
  const hasEnd = input.end !== undefined && input.end !== null;
  const end = hasEnd ? clampPosition(input.end) : undefined;
  if (hasEnd && !(end > at)) {
    throw new RangeError('range marker requires end > at');
  }
  const id =
    typeof input.id === 'string' && input.id.trim() ? input.id.trim() : nextId();
  const marker = {
    id,
    at,
    color: normalizeColor(input.color),
    note: normalizeNote(input.note),
  };
  if (hasEnd) marker.end = end;
  return marker;
}

function compareMarkers(a, b) {
  if (a.at !== b.at) return a.at - b.at;
  const aEnd = a.end ?? a.at;
  const bEnd = b.end ?? b.at;
  if (aEnd !== bEnd) return aEnd - bEnd;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortMarkers(markers) {
  return [...markers].sort(compareMarkers);
}

export function markersOverlap(a, b) {
  const aRange = isRangeMarker(a);
  const bRange = isRangeMarker(b);
  const aEnd = aRange ? a.end : a.at;
  const bEnd = bRange ? b.end : b.at;
  if (aRange && bRange) return a.at < bEnd && b.at < aEnd;
  if (aRange) return b.at >= a.at && b.at < aEnd;
  if (bRange) return a.at >= b.at && a.at < bEnd;
  return a.at === b.at;
}

export function findOverlaps(markers, candidate, { excludeId } = {}) {
  return markers.filter(
    (m) => m.id !== excludeId && m.id !== candidate.id && markersOverlap(m, candidate),
  );
}

export function canPlaceMarker(markers, candidate, { allowOverlap = true, excludeId } = {}) {
  const overlaps = findOverlaps(markers, candidate, { excludeId });
  return { ok: allowOverlap || overlaps.length === 0, overlaps };
}

export function addMarker(markers, input, { allowOverlap = true } = {}) {
  const marker = createMarker(input);
  const exists = markers.some((m) => m.id === marker.id);
  if (exists) {
    const explicitId = typeof input.id === 'string' && input.id.trim();
    if (explicitId) throw new Error(`duplicate marker id: ${marker.id}`);
    do {
      marker.id = nextId();
    } while (markers.some((m) => m.id === marker.id));
  }
  const check = canPlaceMarker(markers, marker, { allowOverlap });
  if (!check.ok) throw new RangeError('marker overlaps an existing marker');
  return { markers: sortMarkers([...markers, marker]), marker };
}

export function moveMarker(markers, id, at) {
  const index = markers.findIndex((m) => m.id === id);
  if (index === -1) throw new RangeError(`unknown marker: ${id}`);
  const prev = markers[index];
  const nextAt = clampPosition(at);
  const next = { ...prev, at: nextAt };
  if (isRangeMarker(prev)) next.end = nextAt + (prev.end - prev.at);
  const updated = [...markers];
  updated[index] = next;
  return { markers: sortMarkers(updated), marker: next };
}

export function resizeRange(markers, id, end) {
  const index = markers.findIndex((m) => m.id === id);
  if (index === -1) throw new RangeError(`unknown marker: ${id}`);
  const prev = markers[index];
  if (!isRangeMarker(prev)) throw new RangeError(`not a range marker: ${id}`);
  const nextEnd = clampPosition(end);
  if (!(nextEnd > prev.at)) throw new RangeError('range marker requires end > at');
  const next = { ...prev, end: nextEnd };
  const updated = [...markers];
  updated[index] = next;
  return { markers: sortMarkers(updated), marker: next };
}

export function updateMarker(markers, id, patch = {}) {
  const index = markers.findIndex((m) => m.id === id);
  if (index === -1) throw new RangeError(`unknown marker: ${id}`);
  const prev = markers[index];
  const next = {
    ...prev,
    color: patch.color === undefined ? prev.color : normalizeColor(patch.color),
    note: patch.note === undefined ? prev.note : normalizeNote(patch.note),
  };
  const updated = [...markers];
  updated[index] = next;
  return { markers: sortMarkers(updated), marker: next };
}

export function removeMarker(markers, id) {
  const next = markers.filter((m) => m.id !== id);
  return next.length === markers.length ? markers : next;
}

export function findNextMarker(markers, from, { inclusive = false } = {}) {
  const t = clampPosition(from);
  const sorted = sortMarkers(markers);
  return sorted.find((m) => (inclusive ? m.at >= t : m.at > t)) ?? null;
}

export function findPreviousMarker(markers, from, { inclusive = false } = {}) {
  const t = clampPosition(from);
  const sorted = sortMarkers(markers);
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const m = sorted[i];
    if (inclusive ? m.at <= t : m.at < t) return m;
  }
  return null;
}

export function serializeMarkers(markers) {
  const payload = {
    version: SCHEMA_VERSION,
    markers: sortMarkers(markers).map((m) => ({ ...m })),
  };
  return JSON.stringify(payload);
}

export function deserializeMarkers(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return [];
    }
  }
  const raw = Array.isArray(data) ? data : data && data.markers;
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || !isFiniteNumber(item.at)) continue;
    let id =
      typeof item.id === 'string' && item.id.trim() ? item.id.trim() : nextId();
    while (seen.has(id)) id = nextId();
    seen.add(id);
    const at = clampPosition(item.at);
    let end;
    if (isFiniteNumber(item.end)) {
      const candidateEnd = clampPosition(item.end);
      if (candidateEnd > at) end = candidateEnd;
    }
    const marker = {
      id,
      at,
      color: normalizeColor(item.color),
      note: normalizeNote(item.note),
    };
    if (end !== undefined) marker.end = end;
    out.push(marker);
  }
  return sortMarkers(out);
}
