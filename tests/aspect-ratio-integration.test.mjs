import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  aspectStateFromProject,
  createAspectState,
  exportSettingsFor,
  previewFrameFor,
  selectAspect,
} from '../src/modules/monta-aspect-ratio-icon-popup-ui-prep.mjs';
import { exportDimensions } from '../src/lib/editor/effectPlan.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('aspect popup is wired into the real editor, project command, and export modal', () => {
  const viewer = read('src/components/editor/ViewerPanel.svelte');
  const shell = read('src/components/editor/EditorShell.svelte');
  const modal = read('src/components/editor/ExportModal.svelte');
  const command = read('engine/crates/montacut-core/src/command.rs');
  const manual = read('engine/crates/montacut-core/src/manual.rs');
  const impact = read('engine/crates/montacut-core/src/impact.rs');

  assert.match(viewer, /data-testid="aspect-popup-trigger"/);
  assert.match(viewer, /data-testid="aspect-popup"/);
  assert.match(viewer, /buildAspectPopupModel/);
  assert.match(viewer, /onSelectAspect\?\.\(aspectId\)/);
  assert.match(viewer, /data-project-aspect=\{seq\.aspect_ratio\}/);
  assert.match(viewer, /data-preview-aspect=\{seq\.aspect_ratio\}/);
  assert.match(shell, /SetSequenceFormat:/);
  assert.match(shell, /onSelectAspect=\{handleSelectAspect\}/);
  assert.match(shell, /projectAspect=\{boot\.project\.timeline\.sequence\.aspect_ratio\}/);
  assert.match(shell, /projectWidth=\{boot\.project\.timeline\.sequence\.width\}/);
  assert.match(shell, /projectHeight=\{boot\.project\.timeline\.sequence\.height\}/);
  assert.match(modal, /data-testid="export-aspect-select"/);
  assert.match(modal, /projectAspectId\(\)/);
  assert.match(modal, /ASPECT_PRESETS\.some\(\(p\) => p\.id === saved\.aspect\)/);
  assert.match(command, /SetSequenceFormat \{[\s\S]*?width: u32,[\s\S]*?height: u32,[\s\S]*?aspect_ratio: String/);
  assert.match(manual, /ManualCommand::SetSequenceFormat \{/);
  assert.match(manual, /after\.timeline\.sequence\.width = \*width/);
  assert.match(manual, /after\.timeline\.sequence\.aspect_ratio = aspect_ratio\.trim\(\)\.to_string\(\)/);
  assert.match(impact, /ManualCommand::SetSequenceFormat \{ \.\. \} => \{\}/);
});

test('selected aspect propagates to preview frame, persisted project, and export dims', () => {
  const project = {
    timeline: { sequence: { width: 1920, height: 1080, aspect_ratio: '16:9', fps: { num: 30, den: 1 } } },
  };
  const base = aspectStateFromProject(project);
  assert.equal(base.aspect, '16:9');
  for (const aspectId of ['9:16', '1:1', '4:5', '21:9', '2.39:1']) {
    const next = selectAspect(base, aspectId);
    const savedProject = {
      timeline: {
        sequence: { width: next.width, height: next.height, aspect_ratio: next.aspect },
      },
    };
    const restored = aspectStateFromProject(savedProject);
    assert.equal(restored.aspect, aspectId);
    assert.equal(restored.width, next.width);
    assert.equal(restored.height, next.height);
    const frame = previewFrameFor(restored.aspect, { width: restored.width, height: restored.height });
    assert.equal(frame.width, restored.width);
    assert.equal(frame.height, restored.height);
    const exportSettings = exportSettingsFor(restored, { fps: 30, bitrateMbps: 16 });
    assert.equal(exportSettings.aspect, aspectId);
    assert.equal(exportSettings.width, restored.width);
    assert.equal(exportSettings.height, restored.height);
    const dims = exportDimensions(restored.aspect, Math.max(restored.width, restored.height));
    assert.equal(dims.width, restored.width);
    assert.equal(dims.height, restored.height);
    assert.equal(dims.width % 2, 0);
    assert.equal(dims.height % 2, 0);
  }
  // Boundary parity: popup resolutionFor and exportDimensions must match for every base.
  for (const base of [360, 640, 1000, 1080, 1280, 1920, 2390]) {
    for (const aspectId of ['16:9', '9:16', '1:1', '4:5', '21:9', '2.39:1']) {
      const next = selectAspect(createAspectState({ aspect: '16:9', base }), aspectId, { base });
      const dims = exportDimensions(aspectId, base);
      assert.deepEqual(dims, { width: next.width, height: next.height }, `${aspectId} @ ${base}`);
    }
  }
});
