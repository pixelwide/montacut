import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('B-04: short windows compact the success result card above the footer without changing 1480x920 defaults', () => {
  const modal = read('src/components/editor/ExportModal.svelte');
  assert.match(modal, /@media \(max-height: 760px\)/);
  const compact = modal.slice(
    modal.indexOf('@media (max-height: 760px)'),
    modal.indexOf('@media (max-width: 720px)')
  );
  for (const selector of [
    '.modal-head', '.modal-body', '.modal-footer', '.result-card',
    '.result-summary', '.result-metrics', '.export-checks',
  ]) {
    assert.ok(compact.includes(selector), `compact rules missing ${selector}`);
  }
  // Existing 1480x920 baseline still uses the original modal max-height/width.
  assert.match(modal, /width:\s*min\(900px,\s*94vw\)/);
  assert.match(modal, /max-height:\s*88vh/);
});
