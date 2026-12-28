import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('M-02: inspector uses five fixed horizontal tabs in the required order', () => {
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  const order = [...inspector.matchAll(/\{ id: '(clip|audio|effects|subtitle|marker)', label: '([^']+)'/g)].map(
    (m) => [m[1], m[2]],
  );
  assert.deepEqual(order, [
    ['clip', '클립'],
    ['audio', '오디오'],
    ['effects', '색감·효과'],
    ['subtitle', '자막'],
    ['marker', '마커'],
  ]);
  assert.match(inspector, /role="tablist"/);
  assert.match(inspector, /role="tab"/);
  assert.match(inspector, /aria-selected=\{activeTab === tab\.id\}/);
  assert.match(inspector, /data-testid={`inspector-tab-\$\{tab\.id\}`}/);
  assert.match(inspector, /data-testid="inspector-panel-clip"/);
  assert.match(inspector, /data-testid="inspector-panel-audio"/);
  assert.match(inspector, /data-testid="inspector-panel-effects"/);
  assert.match(inspector, /data-testid="inspector-panel-subtitle"/);
  assert.match(inspector, /data-testid="inspector-panel-marker"/);
});

test('§3 layout stability: fixed tab bar/body geometry and internal scrolling prevent CLS', () => {
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.match(inspector, /\.inspector-tabs\s*\{[\s\S]*?display:\s*flex/);
  assert.match(inspector, /\.inspector-tab\s*\{[\s\S]*?min-width:\s*max-content/);
  assert.match(inspector, /\.inspector-tabs\s*\{[\s\S]*?height:\s*32px/);
  assert.match(inspector, /\.inspector-tab\s*\{[\s\S]*?height:\s*26px/);
  assert.match(inspector, /\.inspector-tab-body\s*\{[\s\S]*?flex:\s*1 1 0%;[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*scroll;[\s\S]*?scrollbar-gutter:\s*stable;/);
  assert.match(inspector, /\.tab-panel\s*\{[\s\S]*?min-height:\s*max-content;/);
  assert.match(inspector, /\.inspector\s*\{[\s\S]*?overflow:\s*hidden;/);
});

test('§3 selection display rules: selected object switches to its tab; source block hidden when unselected', () => {
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.match(inspector, /const clipId = selectedClipIds\[0\] \?\? null;[\s\S]*?activeTab = 'clip'/);
  assert.match(inspector, /if \(selectedSubtitleId && selectedSubtitleId !== prevSubtitleId\) activeTab = 'subtitle'/);
  assert.match(inspector, /if \(selectedBeatId && selectedBeatId !== prevBeatId\) activeTab = 'marker'/);
  assert.match(inspector, /\{#if primaryClip && sourceAssetId\}[\s\S]*?data-testid="inspector-source-summary"/);
});

test('M-02: fake rainbow/gradient effect preview is removed', () => {
  const effects = read('src/components/editor/EffectsPanel.svelte');
  assert.ok(!effects.includes('effect-preview'));
  assert.ok(!effects.includes('linear-gradient'));
  assert.ok(!effects.includes('class="preview"'));
  assert.ok(effects.includes('<h4>효과 · 색감</h4>'));
});

test('M-02: raw code strings are replaced with user language and icons', () => {
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  const template = inspector.slice(inspector.indexOf('<aside'), inspector.indexOf('</aside>'));
  assert.ok(!template.includes('muted=true'));
  assert.ok(!template.includes('HARD_LOCK 설정'));
  assert.ok(!template.includes('HARD_LOCK 보호'));
  assert.ok(!template.includes('AI_GUARD 설정'));
  assert.ok(!/>\s*HARD_LOCK\s*</.test(template));
  assert.ok(!/>\s*AI_GUARD\s*</.test(template));
  assert.ok(!template.includes('policy='));
  assert.ok(!template.includes('tol='));
  assert.ok(!template.includes('UpdateSubtitle'));
  assert.ok(template.includes('하드 잠금'));
  assert.ok(template.includes('AI 보호'));
  assert.ok(template.includes('음소거'));
  assert.ok(template.includes('소리 켜짐'));
  assert.match(template, /<EditorIcon name="lock"/);
  assert.match(template, /<EditorIcon name="shield"/);
  assert.ok(template.includes("'mute'"));
  assert.ok(template.includes("'volume'"));
  const icon = read('src/components/editor/EditorIcon.svelte');
  for (const name of ['clip', 'audio', 'effects', 'subtitle', 'marker', 'lock', 'shield', 'volume', 'mute']) {
    assert.ok(icon.includes(`'${name}'`), `missing icon ${name}`);
    assert.ok(icon.includes(`name === '${name}'`), `missing icon path ${name}`);
  }
});
