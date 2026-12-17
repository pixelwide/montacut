/**
 * monta-cut project media consolidate UI core (pure, DOM-free, AI/API friendly).
 * "사용된 미디어만 한 폴더로 모으기" 계획/목록 연산만 다룬다. 실제 파일 복사/이동 없음.
 * 미디어: { id?, path?, name?, sizeBytes?, durationMs?, hash?, used?, segments? }
 * 사용 구간(usages): [{ mediaId, startMs, endMs }] / 모든 함수는 순수, 입력 불변.
 */
export const PLAN_VERSION = 1;
export const CONSOLIDATE_MODES = Object.freeze({ COPY: 'copy', TRIM: 'trim' });
export const MEDIA_STATUS = Object.freeze({ USED: 'used', UNUSED: 'unused' });

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const nonNegNum = (v) => (isNum(v) && v >= 0 ? v : null);
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function normalizePath(value) {
  const raw = text(value);
  return raw ? raw.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '') : '';
}
const basename = (path) => (path.lastIndexOf('/') >= 0 ? path.slice(path.lastIndexOf('/') + 1) : path);
const sanitizePart = (value, fallback) => {
  const cleaned = (text(value) ?? fallback).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return cleaned || fallback;
};
function splitName(name) {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? { base: name, ext: '' } : { base: name.slice(0, dot), ext: name.slice(dot) };
}
function normalizeItem(input, index) {
  const id = input?.id ?? `media-${index + 1}`;
  const path = normalizePath(input?.path);
  return {
    id, path,
    name: text(input?.name) ?? (path ? basename(path) : null) ?? `media-${id}`,
    sizeBytes: nonNegNum(input?.sizeBytes) ?? 0,
    durationMs: nonNegNum(input?.durationMs),
    hash: text(input?.hash)?.toLowerCase() ?? null,
    used: input?.used === true,
    segments: Array.isArray(input?.segments)
      ? input.segments.map((s) => ({ startMs: s?.startMs, endMs: s?.endMs }))
      : [],
  };
}

/** 사용/미사용 분류 + 같은 파일(같은 경로, 경로 없으면 같은 해시) 중복 참조 합치기. */
export function classifyMedia({ media = [], usages = [] } = {}) {
  const usageById = new Map();
  for (const u of Array.isArray(usages) ? usages : []) {
    const id = u?.mediaId ?? u?.id;
    if (id == null) continue;
    if (!usageById.has(id)) usageById.set(id, []);
    usageById.get(id).push({ startMs: u.startMs, endMs: u.endMs });
  }
  const byKey = new Map();
  const entries = [];
  const list = Array.isArray(media) ? media : [];
  list.forEach((raw, index) => {
    const item = normalizeItem(raw, index);
    const segments = [...item.segments, ...(usageById.get(item.id) ?? [])];
    const used = item.used || segments.length > 0;
    const key = item.path ? `path:${item.path}` : item.hash ? `hash:${item.hash}` : `id:${item.id}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.mergedIds.push(item.id);
      existing.segments.push(...segments);
      existing.used = existing.used || used;
      existing.sizeBytes = existing.sizeBytes || item.sizeBytes;
      existing.durationMs ??= item.durationMs;
      existing.hash ??= item.hash;
      existing.path ||= item.path;
      existing.name ||= item.name;
      return;
    }
    const entry = { ...item, used, segments, mergedIds: [] };
    byKey.set(key, entry);
    entries.push(entry);
  });
  entries.sort((a, b) =>
    (a.path || a.name).localeCompare(b.path || b.name) || String(a.id).localeCompare(String(b.id)));
  const used = [];
  const unused = [];
  const totals = {
    inputMediaCount: list.length, fileCount: entries.length,
    usedFileCount: 0, unusedFileCount: 0,
    duplicateReferencesMerged: list.length - entries.length,
    totalBytes: 0, usedBytes: 0, unusedBytes: 0,
  };
  for (const entry of entries) {
    totals.totalBytes += entry.sizeBytes;
    const status = entry.used ? MEDIA_STATUS.USED : MEDIA_STATUS.UNUSED;
    (entry.used ? used : unused).push({ ...entry, status });
    if (entry.used) {
      totals.usedFileCount += 1;
      totals.usedBytes += entry.sizeBytes;
    } else {
      totals.unusedFileCount += 1;
      totals.unusedBytes += entry.sizeBytes;
    }
  }
  return { used, unused, duplicatesMerged: totals.duplicateReferencesMerged, totals };
}

function toTakenSet(taken) {
  const set = new Set();
  for (const t of taken ?? []) {
    const norm = text(t)?.toLowerCase();
    if (norm) set.add(norm);
  }
  return set;
}

/** 파일명 충돌 규칙: "name.ext" -> "name (1).ext", "name (2).ext" ... (대소문자 무시). */
export function resolveUniqueName(desiredName, taken) {
  const takenSet = taken instanceof Set ? taken : toTakenSet(taken);
  const name = sanitizePart(desiredName, 'untitled');
  if (!takenSet.has(name.toLowerCase())) return name;
  const { base, ext } = splitName(name);
  let n = 1;
  while (takenSet.has(`${base} (${n})${ext}`.toLowerCase())) n += 1;
  return `${base} (${n})${ext}`;
}

/** 폴더명 충돌 규칙: 확장자 분리 없이 끝에 " (1)" 번호를 붙인다. */
export function resolveUniqueFolderName(desiredName, taken) {
  const takenSet = taken instanceof Set ? taken : toTakenSet(taken);
  const name = sanitizePart(desiredName, 'consolidated-media');
  if (!takenSet.has(name.toLowerCase())) return name;
  let n = 1;
  while (takenSet.has(`${name} (${n})`.toLowerCase())) n += 1;
  return `${name} (${n})`;
}

/** 원하는 이름 목록에 충돌 번호를 결정적으로 부여한다. */
export function allocateUniqueNames(names = []) {
  const taken = new Set();
  const out = [];
  for (const name of Array.isArray(names) ? names : []) {
    const unique = resolveUniqueName(name, taken);
    taken.add(unique.toLowerCase());
    out.push(unique);
  }
  return out;
}

/** 사용 구간 병합 + 여유 구간(핸들) 포함 길이 계산. durationMs가 있으면 [0, durationMs]로 자른다. */
export function computeEffectiveSegments(segments = [], { durationMs = null, handleMs = 0 } = {}) {
  const handle = isNum(handleMs) && handleMs > 0 ? handleMs : 0;
  const duration = isNum(durationMs) && durationMs > 0 ? durationMs : null;
  const ranges = [];
  for (const seg of Array.isArray(segments) ? segments : []) {
    if (!seg || !isNum(seg.startMs) || !isNum(seg.endMs) || seg.endMs <= seg.startMs) continue;
    const start = Math.max(0, seg.startMs - handle);
    const end = duration == null ? seg.endMs + handle : Math.min(duration, seg.endMs + handle);
    if (end > start) ranges.push({ startMs: start, endMs: end });
  }
  ranges.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.startMs <= last.endMs) last.endMs = Math.max(last.endMs, range.endMs);
    else merged.push({ ...range });
  }
  const totalMs = merged.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
  return { segments: merged, totalMs, handleMs: handle };
}

/** 사용 미디어만 모으는 계획 생성 (복사/이동 없음). */
export function createConsolidationPlan({ media = [], usages = [], options = {} } = {}) {
  const mode = options.mode === CONSOLIDATE_MODES.TRIM ? CONSOLIDATE_MODES.TRIM : CONSOLIDATE_MODES.COPY;
  const handleMs = isNum(options.handleMs) && options.handleMs > 0 ? options.handleMs : 0;
  const targetFolder = resolveUniqueFolderName(
    options.targetFolder ?? 'consolidated-media', options.existingFolders ?? []);
  const classified = classifyMedia({ media, usages });
  const taken = new Set();
  let includedBytes = 0;
  let includedMs = 0;
  const files = classified.used.map((entry) => {
    const desired = sanitizePart(entry.path ? basename(entry.path) : entry.name, `media-${entry.id}`);
    const targetName = resolveUniqueName(desired, taken);
    taken.add(targetName.toLowerCase());
    const trim = computeEffectiveSegments(entry.segments, { durationMs: entry.durationMs, handleMs });
    const trimApplied = mode === CONSOLIDATE_MODES.TRIM && entry.segments.length > 0;
    const entryMs = trimApplied ? trim.totalMs : entry.durationMs;
    const entryBytes =
      trimApplied && entry.durationMs
        ? Math.round((entry.sizeBytes * trim.totalMs) / entry.durationMs)
        : entry.sizeBytes;
    includedMs += entryMs ?? 0;
    includedBytes += entryBytes;
    return {
      id: entry.id, sourcePath: entry.path, targetName,
      sizeBytes: entry.sizeBytes, durationMs: entry.durationMs,
      segments: trimApplied ? trim.segments : [],
      includedMs: entryMs, includedBytes: entryBytes, mergedIds: [...entry.mergedIds],
    };
  });
  const unused = classified.unused.map((entry) => ({
    id: entry.id, sourcePath: entry.path, name: entry.name,
    sizeBytes: entry.sizeBytes, durationMs: entry.durationMs, mergedIds: [...entry.mergedIds],
  }));
  return {
    targetFolder, mode, handleMs, files, unused,
    totals: { ...classified.totals, includedBytes, includedMs },
  };
}

export function serializePlan(plan) {
  return JSON.stringify({ version: PLAN_VERSION, ...plan });
}
export function deserializePlan(input) {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  if (!data || typeof data !== 'object' || data.version !== PLAN_VERSION) {
    throw new Error('UNSUPPORTED_PLAN_VERSION');
  }
  const { version, ...plan } = data;
  return plan;
}

/** AI/API 레시피 실행: action = plan | classify | names | trim | serialize | deserialize */
export function runConsolidateRecipe(recipe = {}) {
  const action = recipe?.action ?? 'plan';
  switch (action) {
    case 'plan': return createConsolidationPlan(recipe);
    case 'classify': return classifyMedia(recipe);
    case 'names':
      return {
        names: allocateUniqueNames(recipe.names ?? []),
        folderName: resolveUniqueFolderName(
          recipe.folderName ?? 'consolidated-media', recipe.existingFolders ?? []),
      };
    case 'trim': return computeEffectiveSegments(recipe.segments ?? [], recipe);
    case 'serialize': return { json: serializePlan(recipe.plan) };
    case 'deserialize': return { plan: deserializePlan(recipe.json ?? recipe.plan) };
    default: throw new Error(`UNKNOWN_ACTION: ${action}`);
  }
}
