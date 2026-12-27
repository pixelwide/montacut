import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('track headers expose icon-only solo and mute toggles with tooltips', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const icon = read('src/components/editor/EditorIcon.svelte');
  assert.match(tl, /data-testid=\{`track-solo-toggle-\$\{track\.track_id\}`\}[\s\S]*?<EditorIcon name="solo"/);
  assert.match(tl, /data-testid=\{`track-mute-toggle-\$\{track\.track_id\}`\}[\s\S]*?<EditorIcon name="mute"/);
  assert.ok(tl.includes('title={tr(`트랙 솔로 (S) — ${track.solo ? \'켜짐\' : \'꺼짐\'}`'));
  assert.ok(tl.includes('title={tr(`트랙 뮤트 (M) — ${track.muted ? \'켜짐\' : \'꺼짐\'}`'));
  assert.match(tl, /SetTrackSolo:\s*\{[\s\S]*?track_id: track\.track_id/);
  assert.match(tl, /SetTrackMuted:\s*\{[\s\S]*?track_id: track\.track_id/);
  assert.ok(icon.includes("'solo'"));
  assert.ok(icon.includes("name === 'solo'"));
});

test('track solo field is part of IR, editor types, hashes, and API recipes', () => {
  const irTypes = read('src/lib/ir/types.ts');
  const editorTypes = read('src/lib/editor/types.ts');
  const hashes = read('src/lib/ir/hashes.ts');
  const api = read('src/lib/editor/api.ts');
  const server = read('desktop/src/server.rs');
  assert.match(irTypes, /muted: S\.bool,\s*solo: S\.withDefault\(S\.bool, false\),\s*export_enabled: S\.bool/);
  assert.match(editorTypes, /muted: boolean;\s*solo: boolean;\s*export_enabled: boolean;/);
  assert.match(hashes, /muted: t\.muted,\s*solo: t\.solo,/);
  assert.match(api, /\/api\/tracks\/control/);
  assert.match(server, /\.route\("\/api\/tracks\/control", post\(api_track_control\)\)/);
});

test('engine filters track output through mute/solo effective state', () => {
  const model = read('engine/crates/montacut-ir/src/model.rs');
  const recipe = read('engine/crates/montacut-media/src/recipe.rs');
  const decoder = read('desktop/src/decoder.rs');
  const renderHost = read('desktop/src/render_host.rs');
  assert.match(model, /pub fn is_output_active\(&self, any_solo: bool\) -> bool/);
  assert.ok(recipe.includes('t.is_output_active(any_solo)'));
  assert.ok(decoder.includes('track.is_output_active(any_solo)'));
  assert.ok(renderHost.includes('track.is_output_active(project.timeline.any_solo())'));
});
