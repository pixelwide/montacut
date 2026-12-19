// clip-rename.mjs — 타임라인 클립 이름 일괄 변경 (순수 함수, 파일·네트워크 접근 없음)
//
// planClipRenames(clips, options) 로 변경 계획을 만들고(미리보기),
// applyClipRenames(clips, plan) 로 새 클립 배열을 얻는다. 입력은 바꾸지 않는다.

const FORBIDDEN = /[/\\:*?"<>|\u0000-\u001f\u007f]/g;
const TOKEN = /\{([^{}]+)\}/g;
export const FALLBACK_NAME = "untitled";

function fail(message) {
  throw new TypeError(`clip-rename: ${message}`);
}

/** 파일시스템 안전 이름으로 정리한다. 한글 등 유니코드는 유지한다. */
export function sanitizeClipName(name) {
  if (typeof name !== "string") fail(`name must be a string, got ${typeof name}`);
  const cleaned = name
    .normalize("NFC")
    .replace(/[\t\n\v\f\r]/g, " ")
    .replace(FORBIDDEN, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "");
  return cleaned === "" ? FALLBACK_NAME : cleaned;
}

function validateClips(clips) {
  if (!Array.isArray(clips)) fail(`clips must be an array, got ${typeof clips}`);
  const ids = new Set();
  clips.forEach((clip, i) => {
    if (clip === null || typeof clip !== "object") fail(`clips[${i}] must be an object`);
    if (typeof clip.id !== "string" && typeof clip.id !== "number") {
      fail(`clips[${i}].id must be a string or number`);
    }
    if (typeof clip.name !== "string") fail(`clips[${i}].name must be a string`);
    if (ids.has(clip.id)) fail(`duplicate clip id: ${String(clip.id)}`);
    ids.add(clip.id);
  });
  return ids;
}

function validateOptions(options, ids) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    fail("options must be an object");
  }
  const o = {
    pattern: null, prefix: "", suffix: "", find: null, replace: "",
    startIndex: 1, step: 1, orderBy: "input", selectedIds: null, dedupe: true,
    ...options,
  };
  for (const key of ["pattern", "prefix", "suffix", "find", "replace"]) {
    if (o[key] !== null && typeof o[key] !== "string") fail(`${key} must be a string`);
  }
  if (!Number.isInteger(o.startIndex) || o.startIndex < 0) {
    fail("startIndex must be a non-negative integer");
  }
  if (!Number.isInteger(o.step) || o.step < 1) fail("step must be a positive integer");
  if (o.orderBy !== "input" && o.orderBy !== "start") {
    fail('orderBy must be "input" or "start"');
  }
  if (typeof o.dedupe !== "boolean") fail("dedupe must be a boolean");
  if (o.selectedIds !== null) {
    if (!Array.isArray(o.selectedIds)) fail("selectedIds must be an array or null");
    for (const id of o.selectedIds) {
      if (!ids.has(id)) fail(`selectedIds contains unknown id: ${String(id)}`);
    }
    o.selectedIds = new Set(o.selectedIds);
  }
  return o;
}

function renderPattern(pattern, clip, baseName, index) {
  return pattern.replace(TOKEN, (whole, token) => {
    if (token === "name" || token === "original") return baseName;
    if (token === "track") return typeof clip.track === "string" ? clip.track : "";
    if (token === "index") return String(index);
    const padded = /^index:0?([1-6])$/.exec(token);
    if (padded) return String(index).padStart(Number(padded[1]), "0");
    fail(`unknown pattern token: {${token}}`);
    return whole;
  });
}

function candidateName(clip, o, index) {
  let base = clip.name;
  if (o.find) base = base.split(o.find).join(o.replace ?? "");
  const rendered = o.pattern
    ? renderPattern(o.pattern, clip, base, index)
    : `${o.prefix ?? ""}${base}${o.suffix ?? ""}`;
  return sanitizeClipName(rendered);
}

/**
 * 일괄 변경 계획을 만든다. 반환: 입력 순서대로 { id, from, to, changed }[].
 * options: pattern("{name} {index:03}" 등 토큰 {name} {index} {index:N} {track}),
 * prefix/suffix(pattern 없을 때), find/replace(문자열 전체 치환, pattern보다 먼저),
 * startIndex/step, orderBy("input"|"start": start 오름차순으로 번호 부여),
 * selectedIds(지정 시 그 클립만 변경, 나머지는 이름 예약), dedupe(기본 true,
 * 대소문자 무시 중복에 " (2)" 접미사).
 */
export function planClipRenames(clips, options = {}) {
  const ids = validateClips(clips);
  const o = validateOptions(options, ids);
  const selected = (clip) => o.selectedIds === null || o.selectedIds.has(clip.id);

  // 번호 부여 순서: orderBy=start면 start 오름차순(동률이면 입력 순서).
  const order = clips.map((clip, i) => i);
  if (o.orderBy === "start") {
    for (const clip of clips) {
      if (selected(clip) && typeof clip.start !== "number") {
        fail(`orderBy "start" needs numeric start on clip ${String(clip.id)}`);
      }
    }
    order.sort((a, b) => (clips[a].start ?? 0) - (clips[b].start ?? 0) || a - b);
  }

  const key = (name) => name.normalize("NFC").toLowerCase();
  const used = new Set();
  if (o.dedupe) {
    for (const clip of clips) if (!selected(clip)) used.add(key(clip.name));
  }

  const plan = new Array(clips.length);
  let index = o.startIndex;
  for (const i of order) {
    const clip = clips[i];
    if (!selected(clip)) {
      plan[i] = { id: clip.id, from: clip.name, to: clip.name, changed: false };
      continue;
    }
    let to = candidateName(clip, o, index);
    index += o.step;
    if (o.dedupe) {
      let n = 2;
      const base = to;
      while (used.has(key(to))) to = `${base} (${n++})`;
      used.add(key(to));
    }
    plan[i] = { id: clip.id, from: clip.name, to, changed: to !== clip.name };
  }
  return plan;
}

/** 계획을 적용한 새 클립 배열을 반환한다. 계획과 클립 id가 어긋나면 던진다. */
export function applyClipRenames(clips, plan) {
  validateClips(clips);
  if (!Array.isArray(plan) || plan.length !== clips.length) {
    fail("plan must be an array with one entry per clip");
  }
  return clips.map((clip, i) => {
    const entry = plan[i];
    if (!entry || entry.id !== clip.id || typeof entry.to !== "string") {
      fail(`plan[${i}] does not match clip ${String(clip.id)}`);
    }
    return { ...clip, name: entry.to };
  });
}

/** 계획 요약: { total, changed, unchanged }. */
export function summarizePlan(plan) {
  if (!Array.isArray(plan)) fail("plan must be an array");
  const changed = plan.filter((entry) => entry && entry.changed).length;
  return { total: plan.length, changed, unchanged: plan.length - changed };
}
