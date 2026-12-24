import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_EDIT_ERROR_CODES,
  AUTO_EDIT_RECIPE_KIND,
  AUTO_EDIT_RECIPE_VERSION,
  P65_ERROR_CODES,
  buildAutoEditCall,
  invokeAutoEditCall,
  normalizeAutoEditRecipe,
  normalizeP65Layout,
  runAutoEditRecipe,
  validateAutoEditResult,
} from '../src/modules/p65-batch-command-contract.mjs';

const layout = {
  area: { unit: 'normalized', x: 0, y: 0, w: 1, h: 1 },
  crop: { top: 0, right: 0, bottom: 0, left: 0 },
  layers: [{ id: 'video', type: 'video', order: 0, enabled: true, params: {} }],
};

const recipe = (overrides = {}) => ({
  version: AUTO_EDIT_RECIPE_VERSION,
  kind: AUTO_EDIT_RECIPE_KIND,
  recipeId: 'autoedit_p65_1',
  clips: [
    { clipId: 'clp_a', assetId: 'ast_a', srcRange: { start: 0, end: 75 } },
    { clipId: 'clp_b', assetId: 'ast_b', srcRange: { start: 0, end: 75 } },
  ],
  sound: { assetId: 'ast_master', role: 'master_audio' },
  rules: { placement: 'sequential', startFrame: 0, gapFrames: 0, soundAlign: true, layout },
  render: { enabled: true, preset: 'medium', outDir: null, exportSettings: null },
  ...overrides,
});

const okResult = (overrides = {}) => ({
  ok: true,
  recipeId: 'autoedit_p65_1',
  applied: ['insert_clip:clp_a', 'insert_clip:clp_b'],
  placements: [
    { clipId: 'clp_a', trackId: 'trk_v1', startFrame: 75, endFrame: 150, aligned: true },
    { clipId: 'clp_b', trackId: 'trk_v1', startFrame: 180, endFrame: 255, aligned: true },
  ],
  soundAlign: { applied: true, moved: 2, unplaced: 0 },
  render: { ok: true, run_a_mp4: '/tmp/out.mp4' },
  ...overrides,
});

test('auto-edit recipe: 클립 목록·사운드·배치 규칙 정규화와 공통 레이아웃 재사용', () => {
  const norm = normalizeAutoEditRecipe(recipe());
  assert.equal(norm.version, 1);
  assert.equal(norm.kind, AUTO_EDIT_RECIPE_KIND);
  assert.equal(norm.clips.length, 2);
  assert.deepEqual(norm.clips[0].srcRange, { start: 0, end: 75 });
  assert.deepEqual(norm.sound, { assetId: 'ast_master', clipId: null, role: 'master_audio' });
  assert.equal(norm.rules.placement, 'sequential');
  assert.equal(norm.rules.soundAlign, true);
  assert.deepEqual(norm.rules.layout, normalizeP65Layout(layout));
  assert.equal(norm.render.enabled, true);

  const defaulted = normalizeAutoEditRecipe(recipe({ rules: {}, render: undefined }));
  assert.deepEqual(defaulted.rules.layout, normalizeP65Layout(undefined));
  assert.equal(defaulted.rules.placement, 'sequential');
  assert.equal(defaulted.render.enabled, false);

  const bad = [
    [() => normalizeAutoEditRecipe(null), AUTO_EDIT_ERROR_CODES.PAYLOAD_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ version: 2 })), AUTO_EDIT_ERROR_CODES.PAYLOAD_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ clips: [] })), AUTO_EDIT_ERROR_CODES.CLIP_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ clips: [{ assetId: 'a', srcRange: { start: 9, end: 9 } }] })), AUTO_EDIT_ERROR_CODES.CLIP_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ clips: [{ clipId: 'c', assetId: 'a', srcRange: { start: 0, end: 1 } }, { clipId: 'c', assetId: 'b', srcRange: { start: 0, end: 1 } }] })), AUTO_EDIT_ERROR_CODES.CLIP_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ sound: {} })), AUTO_EDIT_ERROR_CODES.SOUND_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ rules: { placement: 'grid' } })), AUTO_EDIT_ERROR_CODES.RULES_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ rules: { startFrame: -1 } })), AUTO_EDIT_ERROR_CODES.RULES_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ rules: { layout: { area: { unit: 'normalized', x: 0.8, y: 0, w: 0.5, h: 0.2 } } } })), P65_ERROR_CODES.AREA_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ render: { enabled: true, preset: '' } })), AUTO_EDIT_ERROR_CODES.RENDER_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ render: { enabled: 'yes' } })), AUTO_EDIT_ERROR_CODES.RENDER_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ sound: { assetId: 'm', role: ' ' } })), AUTO_EDIT_ERROR_CODES.SOUND_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ recipeId: ' ' })), AUTO_EDIT_ERROR_CODES.PAYLOAD_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ rules: { soundAlign: 'yes' } })), AUTO_EDIT_ERROR_CODES.RULES_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ rules: { layout: { area: { w: 1, h: 1 } } } })), P65_ERROR_CODES.AREA_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ rules: { layout: { crop: { top: 0.1 } } } })), P65_ERROR_CODES.CROP_INVALID],
    [() => normalizeAutoEditRecipe(recipe({ rules: { layout: { layers: [{ id: 'video', type: 'video', order: 0, params: 3 }] } } })), P65_ERROR_CODES.LAYER_INVALID],
  ];
  for (const [fn, code] of bad) {
    assert.throws(fn, (e) => e.code === code);
  }
  assert.throws(
    () => normalizeAutoEditRecipe(recipe({ rules: { layout: { crop: { top: 0.1 } } } })),
    (e) => e.code === P65_ERROR_CODES.CROP_INVALID && e.path === '$.rules.layout.crop.right',
  );
  assert.throws(
    () => normalizeAutoEditRecipe(recipe({ rules: { layout: { layers: [{ id: 'video', type: 'video', order: 0, params: 3 }] } } })),
    (e) => e.code === P65_ERROR_CODES.LAYER_INVALID && e.path === '$.rules.layout.layers[0].params',
  );
  assert.throws(
    () => normalizeAutoEditRecipe(recipe({ rules: { layout: { area: { w: 1, h: 1 } } } })),
    (e) => e.code === P65_ERROR_CODES.AREA_INVALID && e.path === '$.rules.layout.area.x',
  );
});

test('auto-edit API/MCP/레시피 공통 호출 봉투와 결과·오류 계약', async () => {
  const api = buildAutoEditCall('api', recipe());
  const mcp = buildAutoEditCall('mcp', recipe());
  const rec = buildAutoEditCall('recipe', recipe());
  assert.equal(api.method, 'POST');
  assert.equal(api.path, '/api/autoedit/recipe');
  assert.equal(mcp.method, 'tools/call');
  assert.equal(mcp.tool, 'montacut.auto_edit');
  assert.equal(rec.method, 'apply');
  assert.deepEqual(mcp.payload, api.payload);
  assert.deepEqual(rec.payload, api.payload);
  assert.throws(() => buildAutoEditCall('grpc', recipe()), (e) => e.code === AUTO_EDIT_ERROR_CODES.TRANSPORT_UNSUPPORTED);

  const seen = [];
  const adapter = async (call) => {
    seen.push(call);
    return okResult({ recipeId: call.payload.recipeId });
  };
  const apiRes = await invokeAutoEditCall('api', recipe(), adapter);
  const mcpRes = await invokeAutoEditCall('mcp', recipe(), adapter);
  const recRes = await runAutoEditRecipe(recipe(), adapter);
  assert.equal(apiRes.response.ok, true);
  assert.equal(mcpRes.response.placements.length, 2);
  assert.equal(recRes.response.render.ok, true);
  assert.deepEqual(seen.map((c) => c.transport), ['api', 'mcp', 'recipe']);
  assert.deepEqual(seen[0].payload, seen[1].payload);
  assert.deepEqual(seen[1].payload, seen[2].payload);

  await assert.rejects(
    () => invokeAutoEditCall('api', recipe(), async () => { throw new Error('ECONNREFUSED'); }),
    (e) => e.code === AUTO_EDIT_ERROR_CODES.TRANSPORT_CALL_FAILED && e.transport === 'api',
  );
  await assert.rejects(
    () => invokeAutoEditCall('mcp', recipe(), async () => ({ ok: false, code: AUTO_EDIT_ERROR_CODES.CLIP_INVALID, message: 'bad clip', path: '$.clips[0]' })),
    (e) => e.code === AUTO_EDIT_ERROR_CODES.CLIP_INVALID && e.path === '$.clips[0]',
  );
  assert.throws(() => validateAutoEditResult(okResult({ placements: [{ clipId: 'c' }] })), (e) => e.code === AUTO_EDIT_ERROR_CODES.RESULT_INVALID);
  assert.throws(() => validateAutoEditResult(okResult({ render: { ok: false } })), (e) => e.code === AUTO_EDIT_ERROR_CODES.RESULT_INVALID);
});
