import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { computeSafeAreaRects, createSafeAreaGuideState, getSafeAreaGuideToggleButtons, setSafeAreaGuideRatio } from '../src/modules/preview-safe-area-guide.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workflow = readFileSync(join(root, 'src/components/editor/WorkflowBoard.svelte'), 'utf8');
const wedding = readFileSync(join(root, 'src/components/editor/WeddingBoard.svelte'), 'utf8');
const shell = readFileSync(join(root, 'src/components/editor/EditorShell.svelte'), 'utf8');

test('W73 D1 layout keeps review controls and subtitle preview within compact bounds', () => {
  assert.match(workflow, /\.workflow-board\s*\{[^}]*max-height:\s*min\(72vh,\s*780px\)/s);
  assert.match(workflow, /\.cut-preview\s*\{[^}]*max-height:\s*102px/s);
  assert.match(workflow, /\.defect-chip\s*\{[^}]*font-size:\s*8px/s);
  assert.match(shell, /\.board-slot\.workflow-slot\s*\{[^}]*max-height:\s*min\(45vh,\s*500px\)/s);
  assert.match(shell, /\.workspace-grid\.board-open\s*\{[^}]*grid-template-rows:\s*minmax\(100px,\s*1fr\)\s+minmax\(300px,\s*48%\)/s);
  assert.match(wedding, /\.stage-canvas\s*\{[^}]*max-height:\s*190px/s);
  assert.match(wedding, /\.stage-canvas\s*\{[^}]*margin-inline:\s*auto/s);
  assert.match(wedding, /class="w3-badge" data-amber=\{counter\.amber \? 'true' : 'false'\}/);
  assert.match(wedding, /\.w3-badge\[data-amber='true'\][^{]*\{[^}]*var\(--mc-tungsten-amber/s);
  assert.match(wedding, /\.subtitle-counter\.warn\s*\{[^}]*var\(--mc-tungsten-amber/s);

  const monitorRects = computeSafeAreaRects({ canvas: '16:9' }).rects;
  const defaultTitleButton = getSafeAreaGuideToggleButtons(createSafeAreaGuideState()).find((button) => button.id === 'titleSafe');
  assert.equal(defaultTitleButton.shortLabel, '타이틀 90%');
  assert.equal(defaultTitleButton.label, '타이틀 안전영역');
  const safeZoneState = setSafeAreaGuideRatio(createSafeAreaGuideState(), 'titleSafe', 0.7);
  const safeZoneButton = getSafeAreaGuideToggleButtons(safeZoneState).find((button) => button.id === 'titleSafe');
  assert.equal(safeZoneButton.shortLabel, '세이프존 15%');
  assert.equal(safeZoneButton.label, '세이프존 15% · 각 변 15% 인셋');
  assert.deepEqual(
    [monitorRects.titleSafe.x, monitorRects.titleSafe.y, monitorRects.titleSafe.width, monitorRects.titleSafe.height],
    [96, 54, 1728, 972]
  );
  assert.deepEqual(
    [monitorRects.subtitleSafe.x, monitorRects.subtitleSafe.y, monitorRects.subtitleSafe.width, monitorRects.subtitleSafe.height],
    [96, 54, 1728, 972]
  );
  assert.match(wedding, /left:\s*15%;\s*top:\s*15%;\s*width:\s*70%;\s*height:\s*70%/);
  assert.ok(288 > monitorRects.titleSafe.x, 'Wedding safe zone has a larger 15% inset than monitor title safe 5%');
});
