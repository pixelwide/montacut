import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../src/modules/monta-auto-proxy-settings.mjs';

test('defaults enable automatic 540p immediate generation with 4GB cache cap', () => {
  assert.deepEqual(m.DEFAULT_PROXY_SETTINGS, {
    auto_generate: true,
    resolution: '540p',
    generate_timing: 'immediate',
    cache_dir: '',
    cache_limit_mb: 4096,
  });
  assert.deepEqual(m.PROXY_RESOLUTIONS.map((r) => r.id), ['1/2', '1/4', '960p', '540p']);
  assert.deepEqual(m.PROXY_TIMINGS.map((t) => t.id), ['immediate', 'idle', 'manual']);
});

test('normalizeProxySettings clamps cache limit and falls back on invalid values', () => {
  assert.deepEqual(m.normalizeProxySettings({
    auto_generate: false,
    resolution: '1/4',
    generate_timing: 'idle',
    cache_dir: '  /tmp/proxies  ',
    cache_limit_mb: 5,
  }), {
    auto_generate: false,
    resolution: '1/4',
    generate_timing: 'idle',
    cache_dir: '/tmp/proxies',
    cache_limit_mb: 64,
  });
  assert.equal(m.normalizeProxySettings({ resolution: '4k', generate_timing: 'later' }).resolution, '540p');
  assert.equal(m.normalizeProxySettings({ generate_timing: 'later' }).generate_timing, 'immediate');
  assert.equal(m.normalizeProxySettings({ cache_limit_mb: 9_999_999 }).cache_limit_mb, 1_048_576);
  assert.equal(m.normalizeProxySettings({ auto_generate: undefined }).auto_generate, true);
});

test('settings round-trip through localStorage text and survive corruption', () => {
  const s = m.normalizeProxySettings({ resolution: '960p', generate_timing: 'manual', cache_limit_mb: 512 });
  assert.deepEqual(m.deserializeProxySettings(m.serializeProxySettings(s)), s);
  assert.deepEqual(m.deserializeProxySettings('not-json'), { ...m.DEFAULT_PROXY_SETTINGS });
});

test('computeProxyTargetSize matches server presets and stays even', () => {
  assert.deepEqual(m.computeProxyTargetSize(1920, 1080, '1/2'), { width: 960, height: 540, scale: 0.5, resolution: '1/2' });
  assert.deepEqual(m.computeProxyTargetSize(1920, 1080, '1/4'), { width: 480, height: 270, scale: 0.25, resolution: '1/4' });
  assert.deepEqual(m.computeProxyTargetSize(1920, 1080, '540p'), { width: 960, height: 540, scale: 0.5, resolution: '540p' });
  assert.deepEqual(m.computeProxyTargetSize(1920, 1080, '960p'), { width: 1706, height: 960, scale: 960 / 1080, resolution: '960p' });
  const small = m.computeProxyTargetSize(1280, 720, '960p');
  assert.equal(small.width, 1280);
  assert.equal(small.height, 720);
  for (const preset of ['1/2', '1/4', '960p', '540p']) {
    const out = m.computeProxyTargetSize(1081, 607, preset);
    assert.equal(out.width % 2, 0);
    assert.equal(out.height % 2, 0);
  }
});

test('planProxyPriority puts active playhead overlap clips first, then nearby', () => {
  const project = {
    assets: [
      { asset_id: 'far', media_kind: 'video' },
      { asset_id: 'near', media_kind: 'video' },
      { asset_id: 'active_light', media_kind: 'video' },
      { asset_id: 'active_heavy', media_kind: 'video' },
      { asset_id: 'audio', media_kind: 'audio' },
    ],
    timeline: {
      tracks: [
        { track_id: 'v1', kind: 'video_primary', muted: false },
        { track_id: 'v2', kind: 'video_overlay', muted: false },
        { track_id: 'v3', kind: 'video_overlay', muted: false },
        { track_id: 'a1', kind: 'audio_master', muted: false },
      ],
      clips: [
        { track_id: 'v1', asset_id: 'active_heavy', tl_range: { start: { num: 0 }, end: { num: 300 } } },
        { track_id: 'v2', asset_id: 'active_heavy', tl_range: { start: { num: 0 }, end: { num: 300 } } },
        { track_id: 'v3', asset_id: 'active_heavy', tl_range: { start: { num: 0 }, end: { num: 300 } } },
        { track_id: 'v1', asset_id: 'active_light', tl_range: { start: { num: 100 }, end: { num: 200 } } },
        { track_id: 'v2', asset_id: 'near', tl_range: { start: { num: 250 }, end: { num: 400 } } },
        { track_id: 'v3', asset_id: 'far', tl_range: { start: { num: 900 }, end: { num: 1000 } } },
      ],
    },
  };
  assert.deepEqual(m.planProxyPriority(project, 120), ['active_heavy', 'active_light', 'near', 'far']);
  assert.deepEqual(m.planProxyPriority(project, 120, ['near', 'far']), ['near', 'far']);
});

test('summarizeProxyStatus and labels expose progress and cache usage', () => {
  const s = m.summarizeProxyStatus({
    playing: true,
    summary: {
      total: 4, ready: 2, pending: 1, generating: 1, failed: 0,
      cache_bytes: 12 * 1024 * 1024, cache_limit_bytes: 1024 * 1024 * 1024,
    },
  });
  assert.equal(s.percent, 50);
  assert.equal(s.headline, '프록시 생성 중 2/4');
  assert.equal(s.cacheUsedLabel, '12.0 MB / 1.00 GB');
  assert.equal(s.throttled, false);
  assert.equal(m.statusLabel('done'), '준비됨');
  assert.equal(m.statusLabel('generating'), '생성 중');
});
