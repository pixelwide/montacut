import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('timeline track area supports range drag, highlight, frame labels, and edit toolbar', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  assert.match(tl, /startRangeDrag/);
  assert.match(tl, /data-testid="timeline-range-selection"/);
  assert.match(tl, /data-testid="range-start-frame"/);
  assert.match(tl, /data-testid="range-end-frame"/);
  assert.match(tl, /range-rail-\$\{track\.track_id\}/);
  assert.match(tl, /data-testid="range-toolbar"/);
  assert.match(tl, /data-testid="range-split-btn"/);
  assert.match(tl, /data-testid="range-delete-btn"/);
  assert.match(tl, /data-testid="range-ripple-delete-btn"/);
  assert.match(tl, /data-testid="range-copy-btn"/);
  assert.match(tl, /data-testid="range-paste-btn"/);
  assert.match(tl, /data-testid="range-speed-input"/);
  assert.match(tl, /data-testid="range-volume-input"/);
  assert.match(tl, /data-testid="range-style-select"/);
  assert.match(tl, /data-testid="range-export-btn"/);
  assert.match(tl, /nudgeRange\(effectiveRange/);
});

test('editor shell wires range recipe API, clipboard, effect recipes, and range export', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /editRange/);
  assert.match(shell, /SetRange:/);
  assert.match(shell, /runRangeAction/);
  assert.match(shell, /applyRangeEffectAssignments/);
  assert.match(shell, /rangeSelection/);
  assert.match(shell, /range=\{exportRange\}/);
  const api = read('src/lib/editor/api.ts');
  assert.match(api, /\/api\/range\/edit/);
  const exportModal = read('src/components/editor/ExportModal.svelte');
  assert.match(exportModal, /range_start_frame/);
  assert.match(exportModal, /range_end_frame/);
  assert.match(exportModal, /data-testid="export-range-note"/);
  const server = read('desktop/src/server.rs');
  assert.match(server, /route\("\/api\/range\/edit"/);
  assert.match(server, /api_range_edit/);
});
