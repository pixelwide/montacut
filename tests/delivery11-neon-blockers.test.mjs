import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('delivery11: export result shows a user file name, no debug strings', () => {
  const modal = read('src/components/editor/ExportModal.svelte');
  assert.ok(!modal.includes('mode={result.compare_mode}'));
  assert.ok(!modal.includes('elapsed={result.elapsed_ms}'));
  assert.ok(!modal.includes('QA 상세 로그'));
  assert.ok(!modal.includes('LOCAL EXPORT'));
  assert.match(modal, /data-testid="export-output-path">\{outputFileName\}/);
  const renderHost = read('desktop/src/render_host.rs');
  assert.match(renderHost, /montacut-export\.\{out_ext\}/);
  assert.ok(!renderHost.includes('format!("{mode_tag}_a.{out_ext}")'));
});

test('delivery11: effects panel hides internal type keys and preset versions', () => {
  const panel = read('src/components/editor/EffectsPanel.svelte');
  assert.ok(!panel.includes('JSON 효과 적용'));
  assert.ok(!panel.includes('{item.name} · {item.version}'));
  assert.ok(!panel.includes('<code>{layer.type}</code>'));
  assert.match(panel, /data-testid="effect-registry-apply"/);
});

test('delivery11: source pickers use user role labels, role first', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /\{assetRoleLabel\(asset\.role, language\)\} · \{assetDisplayNames/);
  assert.ok(!shell.includes('· {asset.role}</option>'));
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.match(inspector, /\{mediaKindLabel\(sourceAsset\.media_kind, language\)\} · \{assetRoleLabel\(sourceAsset\.role, language\)\}/);
  assert.ok(!inspector.includes('· {asset.role}</option>'));
  const bin = read('src/components/editor/MediaBin.svelte');
  assert.ok(!bin.includes('{asset.pool_status}'));
});

test('delivery11: side panels scroll to their bottom items', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /grid-template-rows:\s*minmax\(290px,\s*52%\)\s*1fr/);
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.match(inspector, /\.inspector-tab-body[\s\S]*?overflow-y:\s*scroll/);
  assert.match(inspector, /\.inspector-tab-body\s*\{[\s\S]*?flex:\s*1 1 0%[\s\S]*?min-height:\s*0/);
  assert.match(inspector, /\.tab-panel\s*\{[\s\S]*?min-height:\s*max-content/);
  assert.match(inspector, /\.tab-panel > :global\(\*\) \{\s*flex-shrink:\s*0;/);
  const bin = read('src/components/editor/MediaBin.svelte');
  assert.match(bin, /\.source-inspector > \* \{\s*flex-shrink:\s*0;/);
  assert.match(bin, /\.source-inspector\s*\{[\s\S]*?flex:\s*1 1 200px[\s\S]*?min-height:\s*0[\s\S]*?overflow-y:\s*scroll/);
});
