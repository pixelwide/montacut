import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as proxy from '../src/modules/monta-auto-proxy-settings.mjs';

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const between = (src, start, end) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  assert.ok(j > i, `missing ${end}`);
  return src.slice(i, j);
};

test('H88 Sol-3: dirty proxy settings survive polling and are saved before generate', () => {
  assert.equal(typeof proxy.proxySettingsDirty, 'function');
  const base = { auto_generate: true, resolution: '540p', generate_timing: 'immediate', cache_dir: '', cache_limit_mb: 4096 };
  assert.equal(proxy.proxySettingsDirty(base, { ...base }), false);
  assert.equal(proxy.proxySettingsDirty({ ...base, resolution: '1/4' }, base), true);
  assert.equal(proxy.proxySettingsDirty({ ...base, cache_limit_mb: 64 }, base), true);
  const nonDefault = { ...base, resolution: '1/4' };
  assert.equal(proxy.proxySettingsDirty(base, nonDefault), true);
  assert.equal(
    proxy.proxySettingsDirty(base, proxy.serializeProxySettings(nonDefault)),
    true,
    'serialized baseline must still detect a change back to defaults',
  );

  const modal = read('src/components/editor/ProxySettingsModal.svelte');
  assert.match(
    modal,
    /let settingsBaseline = \$state<ProxySettingsDto>\(\{ \.\.\.DEFAULT_PROXY_SETTINGS \}\)/,
  );
  const sync = between(modal, 'function syncSettingsFromStatus', 'async function refresh');
  assert.match(sync, /proxySettingsDirty\(settings, settingsBaseline\)/);
  assert.match(
    sync,
    /if \(!force && proxySettingsDirty\(settings, settingsBaseline\)\) return;/,
  );
  assert.doesNotMatch(sync, /settingsLoaded\s*&&/);
  const refresh = between(modal, 'async function refresh', 'function stopPolling');
  assert.match(refresh, /syncSettingsFromStatus\(next\)/);
  const gen = between(modal, 'async function generateNow', 'async function cleanup');
  assert.match(gen, /if \(proxySettingsDirty\(settings, settingsBaseline\)\)/);
  assert.match(gen, /await saveProxySettings\(/);
  assert.ok(gen.indexOf('await saveProxySettings(') < gen.indexOf('await generateProxies('));
  assert.match(gen, /summary\.total === 0/);
});
