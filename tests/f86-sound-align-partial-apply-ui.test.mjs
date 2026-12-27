import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const shell = fs.readFileSync(new URL('../src/components/editor/EditorShell.svelte', import.meta.url), 'utf8');

test('sound align UI counts and undoes only successful clip moves', () => {
  assert.match(shell, /classifyAlignMoveOutcome\(a\.clipId, resp\.outcome(?:, [^)]+)?\)/);
  assert.match(shell, /if \(result\.status === 'applied'\) nextUndoState\.push\(fromState\)/);
  assert.match(shell, /buildAppliedAlignUndo\(alignPlan, moveOutcomes, nextUndoState\)/);
  assert.match(shell, /formatAlignApplySummary\(\{/);
  assert.doesNotMatch(shell, /statusBanner = `사운드 위치 정렬 적용: \$\{alignPlan\.assignments\.length\}/);
});

test('sound align UI preserves earlier success on thrown move and keeps failed undo targets', () => {
  assert.match(shell, /classifyAlignMoveException\(a\.clipId, e\)/);
  assert.match(shell, /alignUndoState = nextUndoState;/);
  assert.match(shell, /classifyAlignMoveException\(u\.clipId, e\)/);
  assert.match(shell, /formatAlignUndoSummary\(\{/);
  assert.match(shell, /remainingRecords\.length === 0/);
  assert.match(shell, /target_time: makeRationalTime\(u\.fromFrame, fps\)/);
});

test('sound align modal still renders unplaced clip reasons and candidates', () => {
  const modal = fs.readFileSync(new URL('../src/components/editor/AudioAlignModal.svelte', import.meta.url), 'utf8');
  assert.match(modal, /\{clipLabel\(u\.clipId\)\} 미배치 — \{u\.reason\}/);
  assert.match(modal, /u\.candidates\.map/);
});
