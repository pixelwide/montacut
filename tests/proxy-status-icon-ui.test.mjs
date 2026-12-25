import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../src/modules/proxy-status-icon-ui.mjs';

test('프록시 4상태는 서로 다른 아이콘·라벨·툴팁을 가진다', () => {
  const proxy = m.deriveProxyAssetDisplay({ status: 'done', progress: 1 });
  const generating = m.deriveProxyAssetDisplay({ status: 'generating', progress: 0.42 });
  const original = m.deriveProxyAssetDisplay({ status: 'failed', progress: 0.3 });
  const none = m.deriveProxyAssetDisplay(null);

  assert.deepEqual(
    [proxy.state, generating.state, original.state, none.state],
    ['proxy', 'generating', 'original', 'none'],
  );
  assert.deepEqual(
    [proxy.icon, generating.icon, original.icon, none.icon],
    ['proxy-use', 'proxy-generating', 'proxy-original', 'proxy-none'],
  );
  assert.equal(new Set([proxy.icon, generating.icon, original.icon, none.icon]).size, 4);
  assert.equal(proxy.label, '프록시 사용 중');
  assert.equal(original.label, '원본');
  assert.equal(generating.label, '생성 중');
  assert.equal(none.label, '없음');
  assert.match(proxy.tooltip, /프록시 사용 중/);
  assert.match(original.tooltip, /원본으로 재생/);
  assert.match(generating.tooltip, /42%/);
  assert.match(none.tooltip, /프록시 없음/);
});

test('생성 대기·진행률·원본 강제 상태를 안전하게 파생한다', () => {
  const pending = m.deriveProxyAssetDisplay({ status: 'pending', progress: 0 });
  assert.equal(pending.state, 'generating');
  assert.equal(pending.label, '생성 대기');
  assert.equal(pending.progressPercent, 0);
  assert.match(pending.tooltip, /생성 대기/);

  const clamped = m.deriveProxyAssetDisplay({ status: 'generating', progress: 2.7 });
  assert.equal(clamped.progress, 1);
  assert.equal(clamped.progressPercent, 100);

  const off = m.deriveProxyAssetDisplay({ status: 'done' }, { useProxy: false });
  assert.equal(off.state, 'original');
  assert.equal(off.icon, 'proxy-original');
  assert.match(off.tooltip, /프록시 사용 꺼짐/);
});

test('하단 상태 요약은 선택 자산 우선, 없으면 전체 상태를 사용한다', () => {
  const project = {
    assets: [
      { asset_id: 'v1', media_kind: 'video' },
      { asset_id: 'v2', media_kind: 'video' },
      { asset_id: 'a1', media_kind: 'audio' },
    ],
  };
  const payload = {
    assets: [
      { asset_id: 'v1', status: 'done', progress: 1 },
      { asset_id: 'v2', status: 'generating', progress: 0.5 },
    ],
    summary: { total: 2, ready: 1, generating: 1, pending: 0, failed: 0 },
  };
  const global = m.summarizeProxyIconStatus(payload, { project });
  assert.equal(global.state, 'generating');
  assert.match(global.tooltip, /1\/2/);
  assert.match(global.tooltip, /50%/);

  const selectedDone = m.summarizeProxyIconStatus(payload, { project, selectedAssetIds: ['v1'] });
  assert.equal(selectedDone.state, 'proxy');
  assert.match(selectedDone.tooltip, /프록시 사용 중/);

  const selectedGen = m.summarizeProxyIconStatus(payload, { project, selectedAssetIds: ['v2'] });
  assert.equal(selectedGen.state, 'generating');

  const selectedMixed = m.summarizeProxyIconStatus(payload, { project, selectedAssetIds: ['v1', 'v2'] });
  assert.equal(selectedMixed.state, 'generating');

  const noVideo = m.summarizeProxyIconStatus({ assets: [], summary: { total: 0 } }, {
    project: { assets: [{ asset_id: 'a1', media_kind: 'audio' }] },
  });
  assert.equal(noVideo.state, 'none');
});

test('전체 완료는 프록시 사용 중, 실패만 있으면 원본으로 표시한다', () => {
  const project = { assets: [{ asset_id: 'v1', media_kind: 'video' }, { asset_id: 'v2', media_kind: 'video' }] };
  const allReady = m.summarizeProxyIconStatus({
    assets: [{ asset_id: 'v1', status: 'done' }, { asset_id: 'v2', status: 'done' }],
    summary: { total: 2, ready: 2, generating: 0, pending: 0, failed: 0 },
  }, { project });
  assert.equal(allReady.state, 'proxy');
  assert.match(allReady.tooltip, /2\/2/);

  const failed = m.summarizeProxyIconStatus({
    assets: [{ asset_id: 'v1', status: 'failed' }, { asset_id: 'v2', status: 'failed' }],
    summary: { total: 2, ready: 0, generating: 0, pending: 0, failed: 2 },
  }, { project });
  assert.equal(failed.state, 'original');
  assert.match(failed.tooltip, /실패 2건/);
});
