import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../src/modules/monta-proxy-toggle-quality-ui.mjs';

const rejected = (res, state, reason) => {
  assert.equal(res.ok, false);
  assert.equal(res.changed, false);
  if (reason) assert.equal(res.reason, reason);
  assert.deepEqual(res.state, state);
};

const advanceTo = (state, status) => {
  const order = ['none', 'pending', 'generating', 'done'];
  let next = state;
  const from = order.indexOf(next.proxyStatus);
  const to = order.indexOf(status);
  for (let i = from + 1; i <= to; i += 1) {
    next = m.setProxyStatus(next, order[i]).state;
  }
  return next;
};

test('quality options are exactly original, 1/2, 1/4 and reuse existing presets', () => {
  assert.deepEqual(m.QUALITY_IDS, ['original', '1/2', '1/4']);
  assert.deepEqual(m.QUALITY_OPTIONS.map((o) => [o.id, o.label, o.scale]), [
    ['original', '원본', 1],
    ['1/2', '1/2', 0.5],
    ['1/4', '1/4', 0.25],
  ]);
  assert.ok(Object.isFrozen(m.QUALITY_OPTIONS));
  assert.ok(Object.isFrozen(m.QUALITY_OPTIONS[0]));
  assert.deepEqual(m.PROXY_STATUSES, ['none', 'pending', 'generating', 'done', 'failed', 'disconnected']);
  assert.ok(Object.isFrozen(m.PROXY_STATUSES));
});

test('createState defaults and rejects out-of-scope input', () => {
  const s = m.createState();
  assert.deepEqual(s, {
    version: 1,
    useProxy: true,
    quality: '1/2',
    proxyStatus: 'none',
    proxyProgress: 0,
    proxyError: null,
    source: { width: 1920, height: 1080 },
  });
  assert.equal(m.createState({ proxyStatus: 'done' }).proxyProgress, 1);
  const bad = [
    { quality: '1/8' },
    { quality: '1/3' },
    { quality: 2 },
    { proxyStatus: 'draft' },
    { useProxy: 'yes' },
    { proxyProgress: 1.2 },
    { proxyProgress: -0.1 },
    { proxyError: 3 },
    { source: { width: 0, height: 10 } },
    { source: { width: NaN, height: 10 } },
    null,
  ];
  for (const input of bad) assert.throws(() => m.createState(input), RangeError);
});

test('proxy usage toggle off forces effective original and rejects invalid input unchanged', () => {
  let s = m.createState({ quality: '1/4' });
  s = advanceTo(s, 'done');
  assert.equal(m.getEffectiveMode(s), 'proxy');
  const off = m.setUseProxy(s, false);
  assert.equal(off.ok, true);
  assert.equal(off.changed, true);
  assert.equal(off.state.useProxy, false);
  assert.equal(m.getEffectiveMode(off.state), 'original');
  assert.equal(m.getEffectiveQuality(off.state), 'original');
  rejected(m.setUseProxy(s, 'off'), s, 'INVALID_ENABLED');
  assert.equal(m.setUseProxy(s, true).changed, false);
  assert.equal(m.toggleUseProxy(s).state.useProxy, false);
  assert.equal(m.toggleSource(m.toggleSource(s).state).state.useProxy, s.useProxy);
});

test('quality selection accepts original/1/2/1/4 only', () => {
  const s = m.createState();
  for (const quality of ['original', '1/2', '1/4']) {
    const r = m.setQuality(s, quality);
    assert.equal(r.ok, true);
    assert.equal(r.state.quality, quality);
  }
  for (const bad of ['1/8', '1/3', '1', '2/1', 0.5, null, undefined]) {
    rejected(m.setQuality(s, bad), s, 'INVALID_QUALITY');
  }
  assert.equal(m.setQuality(s, '1/2').changed, false);
});

test('proxy status follows existing proxy-media-ui transition table', () => {
  let s = m.createState();
  rejected(m.setProxyStatus(s, 'done'), s, 'ILLEGAL_TRANSITION');
  assert.equal(m.setProxyStatus(s, 'pending').state.proxyStatus, 'pending');
  s = m.setProxyStatus(s, 'pending').state;
  assert.equal(m.setProxyStatus(s, 'pending').changed, false);
  s = m.setProxyStatus(s, 'generating').state;
  const failed = m.setProxyStatus(s, 'failed');
  assert.equal(failed.ok, true);
  assert.equal(failed.state.proxyStatus, 'failed');
  assert.equal(m.setProxyStatus(failed.state, 'pending').state.proxyStatus, 'pending');
  s = m.setProxyStatus(failed.state, 'pending').state;
  s = m.setProxyStatus(s, 'generating').state;
  s = m.setProxyStatus(s, 'done').state;
  assert.equal(s.proxyProgress, 1);
  assert.equal(m.setProxyStatus(s, 'disconnected').state.proxyStatus, 'disconnected');
  assert.equal(m.setProxyStatus(s, 'none').state.proxyStatus, 'none');
  rejected(m.setProxyStatus(s, 'source'), s, 'INVALID_STATUS');
});

test('proxy progress uses existing monotonic 0..1 guard', () => {
  let s = m.createState();
  s = m.setProxyStatus(s, 'pending').state;
  s = m.setProxyStatus(s, 'generating').state;
  const p1 = m.setProxyProgress(s, 0.4);
  assert.equal(p1.ok, true);
  assert.equal(p1.state.proxyProgress, 0.4);
  assert.equal(m.setProxyProgress(p1.state, 0.4).changed, false);
  assert.equal(m.setProxyProgress(p1.state, 0.7).state.proxyProgress, 0.7);
  rejected(m.setProxyProgress(p1.state, 0.3), p1.state, 'PROGRESS_REGRESSION');
  rejected(m.setProxyProgress(p1.state, 1.5), p1.state, 'PROGRESS_OUT_OF_RANGE');
  rejected(m.setProxyProgress(p1.state, '0.5'), p1.state, 'INVALID_PROGRESS');
});

test('proxy size and derived display calculation for original/1/2/1/4', () => {
  assert.deepEqual(m.computeProxySize(1920, 1080, 'original'), { width: 1920, height: 1080, scale: 1 });
  assert.deepEqual(m.computeProxySize(1920, 1080, '1/2'), { width: 960, height: 540, scale: 0.5 });
  assert.deepEqual(m.computeProxySize(1920, 1080, '1/4'), { width: 480, height: 270, scale: 0.25 });
  assert.throws(() => m.computeProxySize(1920, 1080, '1/8'), RangeError);
  assert.throws(() => m.computeProxySize(0, 1080, '1/2'), RangeError);

  const notReady = m.createState({ quality: '1/4' });
  const nv = m.deriveView(notReady);
  assert.equal(nv.mode, 'original');
  assert.equal(nv.effectiveQuality, 'original');
  assert.deepEqual([nv.width, nv.height, nv.sourceLabel, nv.displayText], [1920, 1080, '원본', '원본 (1920x1080)']);
  assert.equal(nv.canSwitchToProxy, false);
  assert.equal(nv.canGenerateProxy, true);

  const ready = advanceTo(notReady, 'done');
  const rv = m.deriveView(ready);
  assert.equal(rv.mode, 'proxy');
  assert.equal(rv.effectiveMode, 'proxy');
  assert.equal(rv.effectiveQuality, '1/4');
  assert.deepEqual([rv.width, rv.height, rv.sourceLabel, rv.displayText], [480, 270, '프록시 1/4', '프록시 1/4 (480x270)']);
  assert.equal(rv.canSwitchToProxy, false);
  assert.equal(rv.canSwitchToOriginal, true);
  assert.equal(rv.canToggleProxy, true);
  assert.equal(rv.statusLabel, '프록시 완료');
  assert.equal(rv.notice, '프록시를 사용할 수 있습니다.');

  const originalSelected = m.deriveView(m.setQuality(ready, 'original').state);
  assert.equal(originalSelected.mode, 'original');
  assert.equal(originalSelected.effectiveQuality, 'original');
  assert.equal(originalSelected.sourceLabel, '원본');
  assert.equal(originalSelected.notice, '원본 화질을 선택했습니다.');
  assert.equal(originalSelected.canToggleProxy, false);
});

test('generation status display covers all proxy states and disabled usage', () => {
  let s = m.createState();
  assert.deepEqual([m.deriveView(s).statusLabel, m.deriveView(s).notice], ['프록시 없음', '프록시가 없어 원본을 재생합니다.']);
  s = m.setProxyStatus(s, 'pending').state;
  assert.deepEqual([m.deriveView(s).statusLabel, m.deriveView(s).notice], ['대기', '프록시 생성을 기다리는 중입니다.']);
  s = m.setProxyStatus(s, 'generating').state;
  s = m.setProxyProgress(s, 0.42).state;
  const gen = m.deriveView(s);
  assert.equal(gen.statusLabel, '생성 중');
  assert.equal(gen.showProgress, true);
  assert.equal(gen.statusProgressPercent, 42);
  assert.equal(gen.notice, '프록시 생성 중이라 원본을 재생합니다.');
  const failed = m.deriveView(m.setProxyStatus(s, 'failed').state);
  assert.equal(failed.statusLabel, '생성 실패');
  assert.equal(failed.notice, '프록시 생성에 실패해 원본을 재생합니다.');
  assert.equal(failed.canGenerateProxy, true);
  s = m.setProxyStatus(s, 'done').state;
  const disconnected = m.deriveView(m.setProxyStatus(s, 'disconnected').state);
  assert.equal(disconnected.statusLabel, '연결 끊김');
  assert.equal(disconnected.mode, 'original');
  assert.equal(disconnected.notice, '프록시 연결이 끊겨 원본을 재생합니다.');
  const disabled = m.deriveView(m.setUseProxy(s, false).state);
  assert.equal(disabled.notice, '프록시 사용이 꺼져 있어 원본을 재생합니다.');
  assert.equal(disabled.mode, 'original');
});

test('source dimensions validated, rounded, and invalid input rejected unchanged', () => {
  const s = m.createState();
  const r = m.setSource(s, 1280.4, 720.6);
  assert.equal(r.ok, true);
  assert.deepEqual(r.state.source, { width: 1280, height: 721 });
  const cases = [
    [0, 720, 'INVALID_WIDTH'],
    [-1, 720, 'INVALID_WIDTH'],
    [NaN, 720, 'INVALID_WIDTH'],
    [1280, 0, 'INVALID_HEIGHT'],
    ['1280', 720, 'INVALID_WIDTH'],
  ];
  for (const [w, h, reason] of cases) rejected(m.setSource(s, w, h), s, reason);
  assert.equal(m.setSource(s, 1920, 1080).changed, false);
});

test('serialize/deserialize round-trip and strict rejection', () => {
  let s = m.createState({ useProxy: true, quality: '1/4', source: { width: 3840, height: 2160 } });
  s = advanceTo(s, 'done');
  const text = m.serialize(s);
  assert.deepEqual(m.deserialize(text), s);
  assert.equal(m.serialize(m.deserialize(text)), text);
  assert.throws(() => m.deserialize('{bad'), RangeError);
  assert.throws(() => m.deserialize(JSON.stringify({ ...s, version: 2 })), RangeError);
  assert.throws(() => m.deserialize(JSON.stringify({ ...s, quality: '1/8' })), RangeError);
  assert.throws(() => m.deserialize(JSON.stringify({ ...s, proxyStatus: 'weird' })), RangeError);
  assert.throws(() => m.deserialize(JSON.stringify({ ...s, proxyProgress: 2 })), RangeError);
  assert.throws(() => m.deserialize(JSON.stringify({ version: 1, useProxy: true })), RangeError);
  assert.throws(() => m.deserialize('[]'), RangeError);
  assert.throws(() => m.deserialize(123), TypeError);
  assert.throws(() => m.serialize({ ...s, quality: '1/3' }), RangeError);
});

test('directives and recipes work for API/AI and fail atomically', () => {
  const s = m.createState();
  const recipe = [
    { type: 'setProxyStatus', status: 'pending' },
    { type: 'setProxyStatus', status: 'generating' },
    { type: 'setProxyProgress', progress: 0.5 },
    { type: 'setProxyStatus', status: 'done' },
    { type: 'setQuality', quality: '1/4' },
  ];
  const res = m.applyRecipe(s, recipe);
  assert.equal(res.ok, true);
  assert.equal(res.changed, true);
  assert.deepEqual(
    [res.state.proxyStatus, res.state.proxyProgress, res.state.quality],
    ['done', 1, '1/4'],
  );
  const unchanged = m.applyRecipe(s, [{ type: 'setQuality', quality: '1/2' }]);
  assert.equal(unchanged.ok, true);
  assert.equal(unchanged.changed, false);
  const atomic = m.applyRecipe(s, [
    { type: 'setProxyStatus', status: 'pending' },
    { type: 'setQuality', quality: '1/8' },
  ]);
  rejected(atomic, s, 'INVALID_QUALITY');
  assert.equal(m.applyDirective(s, { type: 'setRatio', ratio: 'original' }).state.quality, 'original');
  assert.equal(m.applyDirective(s, { type: 'toggleUseProxy' }).state.useProxy, false);
  rejected(m.applyDirective(s, { type: 'setSpeed', value: 2 }), s, 'UNKNOWN_DIRECTIVE');
  assert.equal(m.applyDirective(s, null).reason, 'INVALID_DIRECTIVE');
  assert.equal(m.applyRecipe(s, 'not-array').reason, 'INVALID_RECIPE');
});

test('platform boundary is isolated, frozen, and lists mac-only entries', () => {
  assert.equal(m.PLATFORM_BOUNDARY.platform, 'mac');
  assert.ok(m.PLATFORM_BOUNDARY.macOnly.includes('proxyCacheDir'));
  assert.ok(m.PLATFORM_BOUNDARY.macOnly.includes('toggleSourceShortcut'));
  assert.ok(Object.isFrozen(m.PLATFORM_BOUNDARY));
  assert.ok(Object.isFrozen(m.PLATFORM_BOUNDARY.macOnly));
});

test('default export exposes the complete public API', () => {
  const keys = [
    'createState', 'computeProxySize', 'getEffectiveQuality', 'getEffectiveMode', 'deriveView',
    'setUseProxy', 'toggleUseProxy', 'toggleSource', 'setQuality', 'setProxyStatus',
    'setProxyProgress', 'setSource', 'serialize', 'deserialize', 'applyDirective', 'applyRecipe',
  ];
  for (const key of keys) assert.equal(typeof m.default[key], 'function', key);
});
