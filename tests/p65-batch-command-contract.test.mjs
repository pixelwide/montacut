import test from 'node:test';
import assert from 'node:assert/strict';
import {
  P65_ERROR_CODES,
  SCHEMA_VERSION,
  buildP65BatchCall,
  deserializeP65BatchCommand,
  invokeP65BatchCall,
  normalizeP65BatchCommand,
  restoreP65BatchSnapshot,
  saveP65BatchSnapshot,
  serializeP65BatchCommand,
} from '../src/modules/p65-batch-command-contract.mjs';

const command = (overrides = {}) => ({
  version: SCHEMA_VERSION,
  commandId: 'cmd_p65_1',
  batch: { id: 'batch_p65_1', area: { unit: 'normalized', x: 0.1, y: 0.2, w: 0.5, h: 0.4 } },
  source: { assetId: 'ast_v1', srcRange: { start: 0, end: 90 } },
  timeRange: { startFrame: 30, endFrame: 120 },
  crop: { top: 0.05, right: 0.1, bottom: 0.05, left: 0.1 },
  layers: [
    { id: 'l2', type: 'subtitle', order: 1, enabled: true, params: { text: 'hi' } },
    { id: 'l1', type: 'video', order: 0, enabled: true, params: {} },
  ],
  save: { mode: 'apply', store: 'project', restoreKey: 'p65/batch-1' },
  ...overrides,
});

test('p65 공통 배치 명령 스키마: 영역·소스·시간구간·크롭·레이어 순서 정규화', () => {
  const n = normalizeP65BatchCommand(command());
  assert.deepEqual(n.batch.area, { unit: 'normalized', x: 0.1, y: 0.2, w: 0.5, h: 0.4 });
  assert.deepEqual(n.source.srcRange, { start: 0, end: 90 });
  assert.deepEqual(n.timeRange, { startFrame: 30, endFrame: 120 });
  assert.deepEqual(n.crop, { top: 0.05, right: 0.1, bottom: 0.05, left: 0.1 });
  assert.deepEqual(n.layers.map((l) => [l.id, l.order]), [['l1', 0], ['l2', 1]]);
  assert.equal(n.save.restoreKey, 'p65/batch-1');

  const pixel = normalizeP65BatchCommand(command({
    batch: { id: 'b2', area: { unit: 'pixel', x: 10, y: 20, w: 320, h: 180 } },
  }));
  assert.equal(pixel.batch.area.unit, 'pixel');

  const bad = [
    [() => normalizeP65BatchCommand(null), P65_ERROR_CODES.PAYLOAD_INVALID],
    [() => normalizeP65BatchCommand(command({ version: 9 })), P65_ERROR_CODES.PAYLOAD_INVALID],
    [() => normalizeP65BatchCommand(command({ batch: { id: 'b', area: { x: 0.8, y: 0, w: 0.5, h: 0.2 } } })), P65_ERROR_CODES.AREA_INVALID],
    [() => normalizeP65BatchCommand(command({ source: { assetId: '', srcRange: { start: 0, end: 10 } } })), P65_ERROR_CODES.SOURCE_INVALID],
    [() => normalizeP65BatchCommand(command({ source: { assetId: 'a', srcRange: { start: 10, end: 10 } } })), P65_ERROR_CODES.SOURCE_INVALID],
    [() => normalizeP65BatchCommand(command({ timeRange: { startFrame: 50, endFrame: 20 } })), P65_ERROR_CODES.RANGE_INVALID],
    [() => normalizeP65BatchCommand(command({ crop: { top: 0.6, right: 0.1, bottom: 0.5, left: 0.1 } })), P65_ERROR_CODES.CROP_INVALID],
    [() => normalizeP65BatchCommand(command({ crop: { top: -0.1, right: 0, bottom: 0, left: 0 } })), P65_ERROR_CODES.CROP_INVALID],
    [() => normalizeP65BatchCommand(command({ layers: [{ id: 'a', type: 'video', order: 1, params: {} }] })), P65_ERROR_CODES.LAYER_INVALID],
    [() => normalizeP65BatchCommand(command({ layers: [{ id: 'a', type: 'video', order: 0, params: {} }, { id: 'a', type: 'text', order: 1, params: {} }] })), P65_ERROR_CODES.LAYER_INVALID],
    [() => normalizeP65BatchCommand(command({ save: { mode: 'overwrite', store: 'project' } })), P65_ERROR_CODES.SAVE_RESTORE_INVALID],
  ];
  for (const [fn, code] of bad) {
    assert.throws(fn, (e) => e.code === code);
  }
});

test('p65 직렬화·저장/복원 왕복과 결정성', () => {
  const a = normalizeP65BatchCommand(command());
  const b = normalizeP65BatchCommand(command({ layers: [...command().layers].reverse() }));
  assert.equal(serializeP65BatchCommand(a), serializeP65BatchCommand(b));
  assert.deepEqual(deserializeP65BatchCommand(serializeP65BatchCommand(a)), a);
  const saved = saveP65BatchSnapshot(a, 1700000000);
  const restored = restoreP65BatchSnapshot(saved);
  assert.equal(restored.key, 'p65/batch-1');
  assert.equal(restored.savedAt, 1700000000);
  assert.deepEqual(restored.command, a);
  assert.equal(saveP65BatchSnapshot(a, 1700000000), saved, 'deterministic snapshot');
  assert.throws(() => restoreP65BatchSnapshot('{bad'), (e) => e.code === P65_ERROR_CODES.SAVE_RESTORE_INVALID);
});

test('p65 API/MCP 호출 봉투와 호출 테스트: transport 실패와 계약 실패 분리', async () => {
  const apiCall = buildP65BatchCall('api', command());
  assert.equal(apiCall.method, 'POST');
  assert.equal(apiCall.path, '/api/session/edit');
  assert.equal(apiCall.payload.P65BatchEdit.commandId, 'cmd_p65_1');
  const mcpCall = buildP65BatchCall('mcp', command());
  assert.equal(mcpCall.method, 'tools/call');
  assert.equal(mcpCall.tool, 'montacut.batch_edit');
  assert.deepEqual(mcpCall.payload, apiCall.payload.P65BatchEdit);
  assert.throws(() => buildP65BatchCall('grpc', command()), (e) => e.code === P65_ERROR_CODES.TRANSPORT_UNSUPPORTED);
  assert.throws(() => buildP65BatchCall('api', command({ timeRange: { startFrame: 9, endFrame: 1 } })), (e) => e.code === P65_ERROR_CODES.RANGE_INVALID);

  const seen = [];
  const adapter = async (call) => {
    seen.push(call);
    return { ok: true, applied: 1, transport: call.transport };
  };
  const apiRes = await invokeP65BatchCall('api', command(), adapter);
  const mcpRes = await invokeP65BatchCall('mcp', command(), adapter);
  assert.equal(apiRes.response.ok, true);
  assert.equal(mcpRes.response.ok, true);
  assert.deepEqual(seen.map((c) => c.transport), ['api', 'mcp']);
  assert.deepEqual(seen[0].payload.P65BatchEdit, seen[1].payload);

  await assert.rejects(
    () => invokeP65BatchCall('api', command(), async () => { throw new Error('ECONNREFUSED'); }),
    (e) => e.code === P65_ERROR_CODES.TRANSPORT_CALL_FAILED && e.transport === 'api',
  );
  await assert.rejects(
    () => invokeP65BatchCall('mcp', command(), async () => ({ ok: false })),
    (e) => e.code === P65_ERROR_CODES.TRANSPORT_CALL_FAILED && e.transport === 'mcp',
  );
  await assert.rejects(
    () => invokeP65BatchCall('mcp', command({ crop: { top: 2, right: 0, bottom: 0, left: 0 } }), adapter),
    (e) => e.code === P65_ERROR_CODES.CROP_INVALID,
  );
});
