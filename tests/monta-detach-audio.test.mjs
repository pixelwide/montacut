import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('timeline context menu and shortcuts expose detach and reattach audio', () => {
  const timeline = read('src/components/editor/TimelineDom.svelte');
  const shell = read('src/components/editor/EditorShell.svelte');
  const keymap = read('src/lib/editor/keymapPresets.ts');
  const help = read('src/lib/editor/shortcutHelp.ts');
  const api = read('src/lib/editor/api.ts');
  assert.match(timeline, /data-testid="timeline-detach-audio-menu-item"/);
  assert.match(timeline, /data-testid="timeline-reattach-audio-menu-item"/);
  assert.match(timeline, /onDetachAudio\?\.\(ids\)/);
  assert.match(timeline, /onReattachAudio\?\.\(ids\)/);
  assert.match(timeline, /isDetachedAudioClip/);
  assert.match(timeline, /data-testid=\{`clip-detached-audio-badge-\$\{clip\.clip_id\}`\}/);
  assert.match(shell, /import \{[\s\S]*editAudioDetach/);
  assert.match(shell, /case 'ACT-33'/);
  assert.match(shell, /case 'ACT-34'/);
  assert.match(shell, /runAudioDetachAction\('detach'/);
  assert.match(shell, /runAudioDetachAction\('reattach'/);
  assert.match(keymap, /id: 'ACT-33'/);
  assert.match(keymap, /id: 'ACT-34'/);
  assert.match(keymap, /'ACT-33': k\('KeyA', \{ alt: true \}\)/);
  assert.match(keymap, /'ACT-34': k\('KeyA', \{ alt: true, shift: true \}\)/);
  assert.match(help, /'ACT-33'/);
  assert.match(help, /'ACT-34'/);
  assert.match(api, /\/api\/audio\/detach/);
  for (const preset of ['fcp', 'premiere', 'resolve', 'capcut']) {
    const doc = JSON.parse(read(`scripts/keymap/presets/${preset}.json`));
    assert.ok(doc.bindings.some((b) => b.id === 'ACT-33' && b.combo === 'Alt+A'));
    assert.ok(doc.bindings.some((b) => b.id === 'ACT-34' && b.combo === 'Alt+Shift+A'));
  }
});

test('inspector exposes per-clip audio volume and mute controls', () => {
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.match(inspector, /data-testid="inspector-audio-volume"/);
  assert.match(inspector, /data-testid="inspector-audio-volume-slider"/);
  assert.match(inspector, /data-testid="inspector-audio-volume-input"/);
  assert.match(inspector, /data-testid="inspector-audio-mute-btn"/);
  assert.match(inspector, /SetClipAudioMix:/);
  assert.match(inspector, /gain_milli_db: Math\.round\(db \* 1000\)/);
});

test('engine and desktop expose atomic detach/reattach commands and audio API recipe', () => {
  const command = read('engine/crates/montacut-core/src/command.rs');
  const manual = read('engine/crates/montacut-core/src/manual.rs');
  const recipe = read('engine/crates/montacut-media/src/recipe.rs');
  const renderHost = read('desktop/src/render_host.rs');
  const decoder = read('desktop/src/decoder.rs');
  const host = read('desktop/src/audio_detach_host.rs');
  const server = read('desktop/src/server.rs');
  assert.match(command, /DetachAudio \{[\s\S]*?clip_ids: Vec<Id>/);
  assert.match(command, /ReattachAudio \{[\s\S]*?clip_ids: Vec<Id>/);
  assert.match(manual, /ManualCommand::DetachAudio \{/);
  assert.match(manual, /ManualCommand::ReattachAudio \{/);
  assert.match(manual, /linked_audio_clip_id: Some\(orig\.clip_id\.clone\(\)\)/);
  assert.match(manual, /audio\.track_id = chosen_track/);
  assert.match(recipe, /fn clip_has_export_audio/);
  assert.match(recipe, /is_audio_kind\(track\.kind\) \|\| policy\.embedded_audio_allowed/);
  assert.match(renderHost, /is_audio_kind\(track\.kind\)[\s\S]*?return !clip\.audio_link\.muted/);
  assert.match(decoder, /is_audio_kind\(track\.kind\)/);
  assert.match(host, /ManualCommand::DetachAudio/);
  assert.match(host, /ManualCommand::ReattachAudio/);
  assert.match(host, /pub fn detached_pairs/);
  assert.match(server, /\.route\("\/api\/audio\/detach", post\(api_audio_detach\)\)/);
  assert.match(server, /execute_audio_detach/);
});
