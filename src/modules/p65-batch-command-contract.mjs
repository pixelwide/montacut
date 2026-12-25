// @ts-nocheck
// p65 공통 배치 명령 최소 계약 — API/MCP 공통 호출 스키마와 저장/복원 규약.
// 실패 원인 분리: transport(api|mcp) 오류와 payload 계약 오류를 서로 다른 코드로 반환한다.
import { normalizeTextClipRecipe } from './monta-media-tabs-text.mjs';

export const SCHEMA_VERSION = 1;
export const P65_TRANSPORTS = Object.freeze(['api', 'mcp']);
export const P65_ERROR_CODES = Object.freeze({
  TRANSPORT_UNSUPPORTED: 'P65_TRANSPORT_UNSUPPORTED',
  TRANSPORT_CALL_FAILED: 'P65_TRANSPORT_CALL_FAILED',
  PAYLOAD_INVALID: 'P65_PAYLOAD_INVALID',
  RANGE_INVALID: 'P65_RANGE_INVALID',
  AREA_INVALID: 'P65_AREA_INVALID',
  SOURCE_INVALID: 'P65_SOURCE_INVALID',
  CROP_INVALID: 'P65_CROP_INVALID',
  LAYER_INVALID: 'P65_LAYER_INVALID',
  SAVE_RESTORE_INVALID: 'P65_SAVE_RESTORE_INVALID',
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const clean = (n) => (Math.abs(n) < 1e-12 ? 0 : n);
const fail = (code, message, path = '$') => {
  const e = new RangeError(`${code}: ${message} (${path})`);
  e.code = code;
  e.path = path;
  return e;
};
const reqStr = (v, code, path) => {
  if (typeof v !== 'string' || !v.trim()) throw fail(code, 'non-empty string required', path);
  return v.trim();
};
const reqNum = (v, code, path) => {
  if (!isNum(v)) throw fail(code, `finite number required: ${String(v)}`, path);
  return clean(v);
};

/** 배치 영역: 정규화(0..1) 또는 픽셀 사각형. */
export function normalizeBatchArea(area, basePath = '$.batch.area') {
  if (!isObj(area)) throw fail(P65_ERROR_CODES.AREA_INVALID, 'area object required', basePath);
  const unit = area.unit ?? 'normalized';
  if (unit !== 'normalized' && unit !== 'pixel') throw fail(P65_ERROR_CODES.AREA_INVALID, `unknown unit: ${String(unit)}`, `${basePath}.unit`);
  const x = reqNum(area.x, P65_ERROR_CODES.AREA_INVALID, `${basePath}.x`);
  const y = reqNum(area.y, P65_ERROR_CODES.AREA_INVALID, `${basePath}.y`);
  const w = reqNum(area.w, P65_ERROR_CODES.AREA_INVALID, `${basePath}.w`);
  const h = reqNum(area.h, P65_ERROR_CODES.AREA_INVALID, `${basePath}.h`);
  if (w <= 0 || h <= 0) throw fail(P65_ERROR_CODES.AREA_INVALID, 'w/h must be > 0', basePath);
  if (unit === 'normalized' && (x < 0 || y < 0 || x + w > 1 + 1e-9 || y + h > 1 + 1e-9)) {
    throw fail(P65_ERROR_CODES.AREA_INVALID, 'normalized area must stay inside 0..1', basePath);
  }
  if (unit === 'pixel' && (x < 0 || y < 0)) throw fail(P65_ERROR_CODES.AREA_INVALID, 'pixel x/y must be >= 0', basePath);
  return Object.freeze({ unit, x, y, w, h });
}

/** 소스 + 소스 시간구간(프레임, 반열림 [start,end)). */
export function normalizeSource(source) {
  if (!isObj(source)) throw fail(P65_ERROR_CODES.SOURCE_INVALID, 'source object required', '$.source');
  const assetId = reqStr(source.assetId, P65_ERROR_CODES.SOURCE_INVALID, '$.source.assetId');
  if (!isObj(source.srcRange)) throw fail(P65_ERROR_CODES.SOURCE_INVALID, 'srcRange required', '$.source.srcRange');
  const start = reqNum(source.srcRange.start, P65_ERROR_CODES.SOURCE_INVALID, '$.source.srcRange.start');
  const end = reqNum(source.srcRange.end, P65_ERROR_CODES.SOURCE_INVALID, '$.source.srcRange.end');
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) {
    throw fail(P65_ERROR_CODES.SOURCE_INVALID, `invalid source frame range [${start},${end})`, '$.source.srcRange');
  }
  return Object.freeze({ assetId, srcRange: Object.freeze({ start, end }) });
}

/** 타임라인 배치 시간구간(프레임, 반열림 [startFrame,endFrame)). */
export function normalizeTimeRange(range) {
  if (!isObj(range)) throw fail(P65_ERROR_CODES.RANGE_INVALID, 'timeRange object required', '$.timeRange');
  const start = reqNum(range.startFrame, P65_ERROR_CODES.RANGE_INVALID, '$.timeRange.startFrame');
  const end = reqNum(range.endFrame, P65_ERROR_CODES.RANGE_INVALID, '$.timeRange.endFrame');
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) {
    throw fail(P65_ERROR_CODES.RANGE_INVALID, `invalid timeline frame range [${start},${end})`, '$.timeRange');
  }
  return Object.freeze({ startFrame: start, endFrame: end });
}

/** 크롭(정규화 0..1, 마이크로 아님 — 계약 경계는 0..1 비율). */
export function normalizeCrop(crop, basePath = '$.crop') {
  if (!isObj(crop)) throw fail(P65_ERROR_CODES.CROP_INVALID, 'crop object required', basePath);
  const out = {};
  for (const k of ['top', 'right', 'bottom', 'left']) {
    const v = reqNum(crop[k], P65_ERROR_CODES.CROP_INVALID, `${basePath}.${k}`);
    if (v < 0 || v > 1) throw fail(P65_ERROR_CODES.CROP_INVALID, `${k} must be within 0..1`, `${basePath}.${k}`);
    out[k] = v;
  }
  if (out.top + out.bottom >= 1 || out.left + out.right >= 1) {
    throw fail(P65_ERROR_CODES.CROP_INVALID, 'crop leaves no visible area', basePath);
  }
  return Object.freeze(out);
}

/** 레이어 순서: order는 0부터 연속·중복 없음, 배열은 order 오름차순으로 정규화. */
export function normalizeLayers(layers, basePath = '$.layers') {
  if (!Array.isArray(layers)) throw fail(P65_ERROR_CODES.LAYER_INVALID, 'layers array required', basePath);
  const seen = new Set();
  const normalized = layers.map((layer, i) => {
    if (!isObj(layer)) throw fail(P65_ERROR_CODES.LAYER_INVALID, 'layer object required', `${basePath}[${i}]`);
    const id = reqStr(layer.id, P65_ERROR_CODES.LAYER_INVALID, `${basePath}[${i}].id`);
    if (seen.has(id)) throw fail(P65_ERROR_CODES.LAYER_INVALID, `duplicate layer id: ${id}`, `${basePath}[${i}].id`);
    seen.add(id);
    const type = reqStr(layer.type, P65_ERROR_CODES.LAYER_INVALID, `${basePath}[${i}].type`);
    const order = reqNum(layer.order, P65_ERROR_CODES.LAYER_INVALID, `${basePath}[${i}].order`);
    if (!Number.isInteger(order) || order < 0) throw fail(P65_ERROR_CODES.LAYER_INVALID, 'order must be a non-negative integer', `${basePath}[${i}].order`);
    if (!isObj(layer.params ?? {})) throw fail(P65_ERROR_CODES.LAYER_INVALID, 'params must be an object', `${basePath}[${i}].params`);
    return Object.freeze({
      id, type, order,
      enabled: layer.enabled !== false,
      params: Object.freeze({ ...(layer.params ?? {}) }),
    });
  }).sort((a, b) => a.order - b.order);
  normalized.forEach((layer, index) => {
    if (layer.order !== index) {
      throw fail(P65_ERROR_CODES.LAYER_INVALID, `layer orders must be contiguous from 0 (got ${normalized.map((l) => l.order).join(',')})`, basePath);
    }
  });
  return Object.freeze(normalized);
}

/** 공통 배치 명령 정규화. */
export function normalizeP65BatchCommand(input) {
  if (!isObj(input)) throw fail(P65_ERROR_CODES.PAYLOAD_INVALID, 'command object required', '$');
  const version = input.version ?? SCHEMA_VERSION;
  if (version !== SCHEMA_VERSION) throw fail(P65_ERROR_CODES.PAYLOAD_INVALID, `unsupported version: ${String(version)}`, '$.version');
  const commandId = reqStr(input.commandId ?? input.command_id, P65_ERROR_CODES.PAYLOAD_INVALID, '$.commandId');
  if (!isObj(input.batch)) throw fail(P65_ERROR_CODES.PAYLOAD_INVALID, 'batch object required', '$.batch');
  const batchId = reqStr(input.batch.id, P65_ERROR_CODES.PAYLOAD_INVALID, '$.batch.id');
  const saveMode = input.save?.mode ?? 'apply';
  if (saveMode !== 'apply' && saveMode !== 'dry_run') throw fail(P65_ERROR_CODES.SAVE_RESTORE_INVALID, `unknown save.mode: ${String(saveMode)}`, '$.save.mode');
  const store = input.save?.store ?? 'project';
  if (store !== 'project' && store !== 'session') throw fail(P65_ERROR_CODES.SAVE_RESTORE_INVALID, `unknown save.store: ${String(store)}`, '$.save.store');
  const restoreKey = input.save?.restoreKey == null ? null : reqStr(input.save.restoreKey, P65_ERROR_CODES.SAVE_RESTORE_INVALID, '$.save.restoreKey');
  const state = {
    version: SCHEMA_VERSION,
    commandId,
    batch: Object.freeze({ id: batchId, area: normalizeBatchArea(input.batch.area) }),
    source: normalizeSource(input.source),
    timeRange: normalizeTimeRange(input.timeRange),
    crop: normalizeCrop(input.crop),
    layers: normalizeLayers(input.layers),
    save: Object.freeze({ mode: saveMode, store, restoreKey }),
  };
  return Object.freeze(state);
}

export function serializeP65BatchCommand(command) {
  const norm = normalizeP65BatchCommand(command);
  return JSON.stringify(norm);
}

export function deserializeP65BatchCommand(json) {
  if (typeof json !== 'string') throw fail(P65_ERROR_CODES.PAYLOAD_INVALID, 'json string required', '$');
  let data;
  try { data = JSON.parse(json); } catch (e) { throw fail(P65_ERROR_CODES.PAYLOAD_INVALID, `invalid json: ${e.message}`, '$'); }
  return normalizeP65BatchCommand(data);
}

/** 저장/복원 왕복: 정규화된 명령을 저장 키와 함께 스냅샷으로 보관한다. */
export function saveP65BatchSnapshot(command, savedAt = 0) {
  const norm = normalizeP65BatchCommand(command);
  const key = norm.save.restoreKey ?? `${norm.batch.id}:${norm.commandId}`;
  return JSON.stringify({ version: SCHEMA_VERSION, key, savedAt, command: norm });
}

export function restoreP65BatchSnapshot(json) {
  if (typeof json !== 'string') throw fail(P65_ERROR_CODES.SAVE_RESTORE_INVALID, 'snapshot json string required', '$');
  let data;
  try { data = JSON.parse(json); } catch (e) { throw fail(P65_ERROR_CODES.SAVE_RESTORE_INVALID, `invalid snapshot json: ${e.message}`, '$'); }
  if (!isObj(data) || data.version !== SCHEMA_VERSION) throw fail(P65_ERROR_CODES.SAVE_RESTORE_INVALID, 'unsupported snapshot version', '$');
  const key = reqStr(data.key, P65_ERROR_CODES.SAVE_RESTORE_INVALID, '$.key');
  const command = normalizeP65BatchCommand(data.command);
  return Object.freeze({ version: SCHEMA_VERSION, key, savedAt: data.savedAt ?? 0, command });
}

/** API/MCP 공통 호출 봉투 생성(transport별 method/path/tool만 다르고 payload는 동일). */
export function buildP65BatchCall(transport, command) {
  if (!P65_TRANSPORTS.includes(transport)) throw fail(P65_ERROR_CODES.TRANSPORT_UNSUPPORTED, `unsupported transport: ${String(transport)}`, '$.transport');
  const payload = normalizeP65BatchCommand(command);
  if (transport === 'api') {
    return Object.freeze({ transport, method: 'POST', path: '/api/session/edit', payload: Object.freeze({ P65BatchEdit: payload }) });
  }
  return Object.freeze({ transport, method: 'tools/call', tool: 'montacut.batch_edit', payload });
}

/** 호출 테스트용 실행기: transport 실패와 payload 계약 실패를 분리한다. */
export async function invokeP65BatchCall(transport, command, adapter) {
  const call = buildP65BatchCall(transport, command);
  if (typeof adapter !== 'function') throw fail(P65_ERROR_CODES.TRANSPORT_CALL_FAILED, 'adapter function required', '$.adapter');
  let response;
  try {
    response = await adapter(call);
  } catch (e) {
    const err = new Error(`${P65_ERROR_CODES.TRANSPORT_CALL_FAILED}: ${e instanceof Error ? e.message : String(e)}`);
    err.code = P65_ERROR_CODES.TRANSPORT_CALL_FAILED;
    err.transport = transport;
    throw err;
  }
  if (!isObj(response) || response.ok !== true) {
    const err = new Error(`${P65_ERROR_CODES.TRANSPORT_CALL_FAILED}: transport rejected call`);
    err.code = P65_ERROR_CODES.TRANSPORT_CALL_FAILED;
    err.transport = transport;
    throw err;
  }
  return Object.freeze({ transport, call, response });
}

// ── p65 자동편집 레시피·호출 계약 ─────────────────────────────────────────────
// 자동편집 레시피(클립 목록·사운드·배치 규칙)는 공통 레이아웃 정의(normalizeP65Layout)를
// 재사용하고, API/MCP/레시피 세 호출 경로가 동일한 정규화 payload를 소비한다.
export const AUTO_EDIT_RECIPE_KIND = 'montacut.auto-edit';
export const AUTO_EDIT_RECIPE_VERSION = 1;
export const AUTO_EDIT_TRANSPORTS = Object.freeze(['api', 'mcp', 'recipe']);
export const AUTO_EDIT_ERROR_CODES = Object.freeze({
  TRANSPORT_UNSUPPORTED: 'AUTO_EDIT_TRANSPORT_UNSUPPORTED',
  TRANSPORT_CALL_FAILED: 'AUTO_EDIT_TRANSPORT_CALL_FAILED',
  PAYLOAD_INVALID: 'AUTO_EDIT_PAYLOAD_INVALID',
  CLIP_INVALID: 'AUTO_EDIT_CLIP_INVALID',
  TEXT_CLIP_INVALID: 'AUTO_EDIT_TEXT_CLIP_INVALID',
  SOUND_INVALID: 'AUTO_EDIT_SOUND_INVALID',
  RULES_INVALID: 'AUTO_EDIT_RULES_INVALID',
  RENDER_INVALID: 'AUTO_EDIT_RENDER_INVALID',
  EXECUTION_FAILED: 'AUTO_EDIT_EXECUTION_FAILED',
  RESULT_INVALID: 'AUTO_EDIT_RESULT_INVALID',
});
export const AUTO_EDIT_DEFAULT_LAYOUT = Object.freeze({
  area: Object.freeze({ unit: 'normalized', x: 0, y: 0, w: 1, h: 1 }),
  crop: Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 }),
  layers: Object.freeze([
    Object.freeze({ id: 'video', type: 'video', order: 0, enabled: true, params: Object.freeze({}) }),
  ]),
});
const autoFail = (code, message, path = '$') => {
  const e = new RangeError(`${code}: ${message} (${path})`);
  e.code = code;
  e.path = path;
  return e;
};

/** 자동편집·AI API·MCP가 함께 쓰는 단일 공통 레이아웃 정의(p65 배치 스키마 재사용). */
export function normalizeP65Layout(layout) {
  const src = layout == null ? {} : layout;
  if (!isObj(src)) throw fail(P65_ERROR_CODES.PAYLOAD_INVALID, 'layout object required', '$.rules.layout');
  const area = normalizeBatchArea(src.area ?? AUTO_EDIT_DEFAULT_LAYOUT.area, '$.rules.layout.area');
  const crop = normalizeCrop(src.crop ?? AUTO_EDIT_DEFAULT_LAYOUT.crop, '$.rules.layout.crop');
  const layers = normalizeLayers(src.layers ?? AUTO_EDIT_DEFAULT_LAYOUT.layers, '$.rules.layout.layers');
  return Object.freeze({ area, crop, layers });
}

function normalizeAutoEditClips(clips) {
  if (!Array.isArray(clips) || clips.length === 0) {
    throw autoFail(AUTO_EDIT_ERROR_CODES.CLIP_INVALID, 'clips array required', '$.clips');
  }
  const seen = new Set();
  return Object.freeze(clips.map((clip, i) => {
    const path = `$.clips[${i}]`;
    if (!isObj(clip)) throw autoFail(AUTO_EDIT_ERROR_CODES.CLIP_INVALID, 'clip object required', path);
    const assetId = reqStr(clip.assetId ?? clip.asset_id, AUTO_EDIT_ERROR_CODES.CLIP_INVALID, `${path}.assetId`);
    let clipId = null;
    if (clip.clipId != null || clip.clip_id != null) {
      clipId = reqStr(clip.clipId ?? clip.clip_id, AUTO_EDIT_ERROR_CODES.CLIP_INVALID, `${path}.clipId`);
      if (seen.has(clipId)) throw autoFail(AUTO_EDIT_ERROR_CODES.CLIP_INVALID, `duplicate clipId: ${clipId}`, `${path}.clipId`);
      seen.add(clipId);
    }
    const range = clip.srcRange ?? clip.src_range;
    if (!isObj(range)) throw autoFail(AUTO_EDIT_ERROR_CODES.CLIP_INVALID, 'srcRange required', `${path}.srcRange`);
    const start = reqNum(range.start, AUTO_EDIT_ERROR_CODES.CLIP_INVALID, `${path}.srcRange.start`);
    const end = reqNum(range.end, AUTO_EDIT_ERROR_CODES.CLIP_INVALID, `${path}.srcRange.end`);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) {
      throw autoFail(AUTO_EDIT_ERROR_CODES.CLIP_INVALID, `invalid srcRange [${start},${end})`, `${path}.srcRange`);
    }
    const role = clip.role == null ? null : reqStr(clip.role, AUTO_EDIT_ERROR_CODES.CLIP_INVALID, `${path}.role`);
    return Object.freeze({ clipId, assetId, srcRange: Object.freeze({ start, end }), role });
  }));
}

function normalizeAutoEditTextClips(textClips) {
  try {
    return normalizeTextClipRecipe(textClips);
  } catch (e) {
    throw autoFail(
      AUTO_EDIT_ERROR_CODES.TEXT_CLIP_INVALID,
      e instanceof Error ? e.message : String(e),
      '$.textClips',
    );
  }
}

function normalizeAutoEditSound(sound) {
  if (!isObj(sound)) throw autoFail(AUTO_EDIT_ERROR_CODES.SOUND_INVALID, 'sound object required', '$.sound');
  const assetId = sound.assetId ?? sound.asset_id;
  const clipId = sound.clipId ?? sound.clip_id;
  const hasAsset = assetId != null;
  const hasClip = clipId != null;
  if (!hasAsset && !hasClip) throw autoFail(AUTO_EDIT_ERROR_CODES.SOUND_INVALID, 'sound.assetId or sound.clipId required', '$.sound');
  return Object.freeze({
    assetId: hasAsset ? reqStr(assetId, AUTO_EDIT_ERROR_CODES.SOUND_INVALID, '$.sound.assetId') : null,
    clipId: hasClip ? reqStr(clipId, AUTO_EDIT_ERROR_CODES.SOUND_INVALID, '$.sound.clipId') : null,
    role: reqStr(sound.role ?? 'master_audio', AUTO_EDIT_ERROR_CODES.SOUND_INVALID, '$.sound.role'),
  });
}

function normalizeAutoEditRules(rules) {
  const src = rules == null ? {} : rules;
  if (!isObj(src)) throw autoFail(AUTO_EDIT_ERROR_CODES.RULES_INVALID, 'rules object required', '$.rules');
  const placement = src.placement ?? 'sequential';
  if (placement !== 'sequential' && placement !== 'source') {
    throw autoFail(AUTO_EDIT_ERROR_CODES.RULES_INVALID, `unknown placement: ${String(placement)}`, '$.rules.placement');
  }
  const startFrame = reqNum(src.startFrame ?? src.start_frame ?? 0, AUTO_EDIT_ERROR_CODES.RULES_INVALID, '$.rules.startFrame');
  const gapFrames = reqNum(src.gapFrames ?? src.gap_frames ?? 0, AUTO_EDIT_ERROR_CODES.RULES_INVALID, '$.rules.gapFrames');
  if (!Number.isInteger(startFrame) || startFrame < 0) throw autoFail(AUTO_EDIT_ERROR_CODES.RULES_INVALID, 'startFrame must be a non-negative integer', '$.rules.startFrame');
  if (!Number.isInteger(gapFrames) || gapFrames < 0) throw autoFail(AUTO_EDIT_ERROR_CODES.RULES_INVALID, 'gapFrames must be a non-negative integer', '$.rules.gapFrames');
  const soundAlign = src.soundAlign ?? src.sound_align ?? true;
  if (typeof soundAlign !== 'boolean') throw autoFail(AUTO_EDIT_ERROR_CODES.RULES_INVALID, 'soundAlign must be boolean', '$.rules.soundAlign');
  const layout = normalizeP65Layout(src.layout);
  return Object.freeze({ placement, startFrame, gapFrames, soundAlign, layout });
}

function normalizeAutoEditRender(render) {
  const src = render == null ? {} : render;
  if (!isObj(src)) throw autoFail(AUTO_EDIT_ERROR_CODES.RENDER_INVALID, 'render object required', '$.render');
  if (src.enabled != null && typeof src.enabled !== 'boolean') {
    throw autoFail(AUTO_EDIT_ERROR_CODES.RENDER_INVALID, 'enabled must be boolean', '$.render.enabled');
  }
  const enabled = src.enabled === true;
  const preset = reqStr(src.preset ?? 'medium', AUTO_EDIT_ERROR_CODES.RENDER_INVALID, '$.render.preset');
  const outDirRaw = src.outDir ?? src.out_dir;
  const outDir = outDirRaw == null ? null : reqStr(outDirRaw, AUTO_EDIT_ERROR_CODES.RENDER_INVALID, '$.render.outDir');
  const exportSettings = src.exportSettings ?? src.export_settings ?? null;
  if (exportSettings != null && !isObj(exportSettings)) {
    throw autoFail(AUTO_EDIT_ERROR_CODES.RENDER_INVALID, 'exportSettings must be an object', '$.render.exportSettings');
  }
  return Object.freeze({
    enabled,
    preset,
    outDir,
    exportSettings: exportSettings == null ? null : Object.freeze({ ...exportSettings }),
  });
}

/** 자동편집 레시피 정규화(클립 목록·사운드·배치 규칙·렌더 옵션). */
export function normalizeAutoEditRecipe(input) {
  if (!isObj(input)) throw autoFail(AUTO_EDIT_ERROR_CODES.PAYLOAD_INVALID, 'recipe object required', '$');
  const version = input.version ?? AUTO_EDIT_RECIPE_VERSION;
  if (version !== AUTO_EDIT_RECIPE_VERSION) {
    throw autoFail(AUTO_EDIT_ERROR_CODES.PAYLOAD_INVALID, `unsupported version: ${String(version)}`, '$.version');
  }
  const kind = input.kind ?? AUTO_EDIT_RECIPE_KIND;
  if (kind !== AUTO_EDIT_RECIPE_KIND) {
    throw autoFail(AUTO_EDIT_ERROR_CODES.PAYLOAD_INVALID, `unsupported kind: ${String(kind)}`, '$.kind');
  }
  const recipeId = reqStr(input.recipeId ?? input.recipe_id ?? 'autoedit', AUTO_EDIT_ERROR_CODES.PAYLOAD_INVALID, '$.recipeId');
  return Object.freeze({
    version: AUTO_EDIT_RECIPE_VERSION,
    kind: AUTO_EDIT_RECIPE_KIND,
    recipeId,
    clips: normalizeAutoEditClips(input.clips),
    textClips: normalizeAutoEditTextClips(input.textClips ?? input.text_clips),
    sound: normalizeAutoEditSound(input.sound),
    rules: normalizeAutoEditRules(input.rules),
    render: normalizeAutoEditRender(input.render),
  });
}

/** API/MCP/레시피 공통 호출 봉투: transport별 method/path/tool만 다르고 payload는 동일하다. */
export function buildAutoEditCall(transport, recipe) {
  if (!AUTO_EDIT_TRANSPORTS.includes(transport)) {
    throw autoFail(AUTO_EDIT_ERROR_CODES.TRANSPORT_UNSUPPORTED, `unsupported transport: ${String(transport)}`, '$.transport');
  }
  const payload = normalizeAutoEditRecipe(recipe);
  if (transport === 'api') {
    return Object.freeze({ transport, method: 'POST', path: '/api/autoedit/recipe', payload });
  }
  if (transport === 'mcp') {
    return Object.freeze({ transport, method: 'tools/call', tool: 'montacut.auto_edit', payload });
  }
  return Object.freeze({ transport, method: 'apply', kind: AUTO_EDIT_RECIPE_KIND, payload });
}

/** 결과 계약 검증: 성공 결과는 placements/soundAlign/render 필드를 갖춘다. */
export function validateAutoEditResult(result) {
  if (!isObj(result)) throw autoFail(AUTO_EDIT_ERROR_CODES.RESULT_INVALID, 'result object required', '$');
  if (result.ok !== true) {
    throw autoFail(result.code ?? AUTO_EDIT_ERROR_CODES.EXECUTION_FAILED, result.message ?? 'auto edit failed', result.path ?? '$');
  }
  reqStr(result.recipeId, AUTO_EDIT_ERROR_CODES.RESULT_INVALID, '$.recipeId');
  if (!Array.isArray(result.applied)) throw autoFail(AUTO_EDIT_ERROR_CODES.RESULT_INVALID, 'applied array required', '$.applied');
  if (!Array.isArray(result.placements)) throw autoFail(AUTO_EDIT_ERROR_CODES.RESULT_INVALID, 'placements array required', '$.placements');
  for (const [i, p] of result.placements.entries()) {
    const path = `$.placements[${i}]`;
    if (!isObj(p)) throw autoFail(AUTO_EDIT_ERROR_CODES.RESULT_INVALID, 'placement object required', path);
    reqStr(p.clipId, AUTO_EDIT_ERROR_CODES.RESULT_INVALID, `${path}.clipId`);
    reqStr(p.trackId, AUTO_EDIT_ERROR_CODES.RESULT_INVALID, `${path}.trackId`);
    for (const k of ['startFrame', 'endFrame']) {
      if (!Number.isInteger(p[k]) || p[k] < 0) throw autoFail(AUTO_EDIT_ERROR_CODES.RESULT_INVALID, `${k} must be a non-negative integer`, `${path}.${k}`);
    }
  }
  if (!isObj(result.soundAlign)) throw autoFail(AUTO_EDIT_ERROR_CODES.RESULT_INVALID, 'soundAlign object required', '$.soundAlign');
  if (result.render != null) {
    if (!isObj(result.render)) throw autoFail(AUTO_EDIT_ERROR_CODES.RESULT_INVALID, 'render object required', '$.render');
    if (result.render.ok !== true) throw autoFail(AUTO_EDIT_ERROR_CODES.RESULT_INVALID, 'render did not complete', '$.render.ok');
    reqStr(result.render.run_a_mp4, AUTO_EDIT_ERROR_CODES.RESULT_INVALID, '$.render.run_a_mp4');
  }
  return result;
}

/** 호출 실행기: transport 실패와 payload/결과 계약 실패를 분리한다. */
export async function invokeAutoEditCall(transport, recipe, adapter) {
  const call = buildAutoEditCall(transport, recipe);
  if (typeof adapter !== 'function') {
    throw autoFail(AUTO_EDIT_ERROR_CODES.TRANSPORT_CALL_FAILED, 'adapter function required', '$.adapter');
  }
  let response;
  try {
    response = await adapter(call);
  } catch (e) {
    if (e && typeof e.code === 'string' && e.code.startsWith('AUTO_EDIT_')) throw e;
    const err = new Error(`${AUTO_EDIT_ERROR_CODES.TRANSPORT_CALL_FAILED}: ${e instanceof Error ? e.message : String(e)}`);
    err.code = AUTO_EDIT_ERROR_CODES.TRANSPORT_CALL_FAILED;
    err.transport = transport;
    throw err;
  }
  const validated = validateAutoEditResult(response);
  return Object.freeze({ transport, call, response: validated });
}

/** 레시피 경로 실행기(동일 payload를 어댑터에 그대로 전달). */
export function runAutoEditRecipe(recipe, adapter) {
  return invokeAutoEditCall('recipe', recipe, adapter);
}
