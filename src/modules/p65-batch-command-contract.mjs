// @ts-nocheck
// p65 공통 배치 명령 최소 계약 — API/MCP 공통 호출 스키마와 저장/복원 규약.
// 실패 원인 분리: transport(api|mcp) 오류와 payload 계약 오류를 서로 다른 코드로 반환한다.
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
export function normalizeBatchArea(area) {
  if (!isObj(area)) throw fail(P65_ERROR_CODES.AREA_INVALID, 'area object required', '$.batch.area');
  const unit = area.unit ?? 'normalized';
  if (unit !== 'normalized' && unit !== 'pixel') throw fail(P65_ERROR_CODES.AREA_INVALID, `unknown unit: ${String(unit)}`, '$.batch.area.unit');
  const x = reqNum(area.x, P65_ERROR_CODES.AREA_INVALID, '$.batch.area.x');
  const y = reqNum(area.y, P65_ERROR_CODES.AREA_INVALID, '$.batch.area.y');
  const w = reqNum(area.w, P65_ERROR_CODES.AREA_INVALID, '$.batch.area.w');
  const h = reqNum(area.h, P65_ERROR_CODES.AREA_INVALID, '$.batch.area.h');
  if (w <= 0 || h <= 0) throw fail(P65_ERROR_CODES.AREA_INVALID, 'w/h must be > 0', '$.batch.area');
  if (unit === 'normalized' && (x < 0 || y < 0 || x + w > 1 + 1e-9 || y + h > 1 + 1e-9)) {
    throw fail(P65_ERROR_CODES.AREA_INVALID, 'normalized area must stay inside 0..1', '$.batch.area');
  }
  if (unit === 'pixel' && (x < 0 || y < 0)) throw fail(P65_ERROR_CODES.AREA_INVALID, 'pixel x/y must be >= 0', '$.batch.area');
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
export function normalizeCrop(crop) {
  if (!isObj(crop)) throw fail(P65_ERROR_CODES.CROP_INVALID, 'crop object required', '$.crop');
  const out = {};
  for (const k of ['top', 'right', 'bottom', 'left']) {
    const v = reqNum(crop[k], P65_ERROR_CODES.CROP_INVALID, `$.crop.${k}`);
    if (v < 0 || v > 1) throw fail(P65_ERROR_CODES.CROP_INVALID, `${k} must be within 0..1`, `$.crop.${k}`);
    out[k] = v;
  }
  if (out.top + out.bottom >= 1 || out.left + out.right >= 1) {
    throw fail(P65_ERROR_CODES.CROP_INVALID, 'crop leaves no visible area', '$.crop');
  }
  return Object.freeze(out);
}

/** 레이어 순서: order는 0부터 연속·중복 없음, 배열은 order 오름차순으로 정규화. */
export function normalizeLayers(layers) {
  if (!Array.isArray(layers)) throw fail(P65_ERROR_CODES.LAYER_INVALID, 'layers array required', '$.layers');
  const seen = new Set();
  const normalized = layers.map((layer, i) => {
    if (!isObj(layer)) throw fail(P65_ERROR_CODES.LAYER_INVALID, 'layer object required', `$.layers[${i}]`);
    const id = reqStr(layer.id, P65_ERROR_CODES.LAYER_INVALID, `$.layers[${i}].id`);
    if (seen.has(id)) throw fail(P65_ERROR_CODES.LAYER_INVALID, `duplicate layer id: ${id}`, `$.layers[${i}].id`);
    seen.add(id);
    const type = reqStr(layer.type, P65_ERROR_CODES.LAYER_INVALID, `$.layers[${i}].type`);
    const order = reqNum(layer.order, P65_ERROR_CODES.LAYER_INVALID, `$.layers[${i}].order`);
    if (!Number.isInteger(order) || order < 0) throw fail(P65_ERROR_CODES.LAYER_INVALID, 'order must be a non-negative integer', `$.layers[${i}].order`);
    if (!isObj(layer.params ?? {})) throw fail(P65_ERROR_CODES.LAYER_INVALID, 'params must be an object', `$.layers[${i}].params`);
    return Object.freeze({
      id, type, order,
      enabled: layer.enabled !== false,
      params: Object.freeze({ ...(layer.params ?? {}) }),
    });
  }).sort((a, b) => a.order - b.order);
  normalized.forEach((layer, index) => {
    if (layer.order !== index) {
      throw fail(P65_ERROR_CODES.LAYER_INVALID, `layer orders must be contiguous from 0 (got ${normalized.map((l) => l.order).join(',')})`, '$.layers');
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
