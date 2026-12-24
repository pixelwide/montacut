import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('InspectorPanel preserves null is_downbeat when saving beat markers', () => {
  const src = read('src/components/editor/InspectorPanel.svelte');
  assert.match(src, /let beatDownbeatDraft = \$state<boolean \| null>\(null\)/);
  assert.match(src, /beatDownbeatDraft = selectedBeat\.is_downbeat;/);
  assert.match(src, /checked=\{beatDownbeatDraft === true\}/);
  assert.match(src, /is_downbeat: beatDownbeatDraft,/);
});

test('InspectorPanel does not replace auto markers when beat sync toggle is off', () => {
  const src = read('src/components/editor/InspectorPanel.svelte');
  assert.match(
    src,
    /\.\.\.\(beatSyncEnabled \? \[\{ op: 'apply_markers', replace_auto: true \}\] : \[\]\)/
  );
});

test('CandidateReviewPanel defaults beat sync off and omits energy when disabled', () => {
  const src = read('src/components/editor/CandidateReviewPanel.svelte');
  assert.match(src, /let beatSyncSolve = \$state\(false\)/);
  assert.match(src, /\.\.\.\(beatSyncSolve \? \{ energy_strength: energyStrengthSolve \/ 100 \} : \{\}\)/);
  assert.match(src, /disabled=\{!beatSyncSolve\}/);
});

test('REPORT beat-edit merge and push record is consistent', () => {
  const report = read('REPORT.md');
  const idx = report.indexOf('몬타컷 비트 편집점 자동 설정');
  assert.ok(idx >= 0);
  const section = report.slice(idx, report.indexOf('몬타컷 svelte-check 오류 64건', idx));
  assert.match(section, /main 병합: `--no-ff` merge commit `69b8464`/);
  assert.match(section, /후속 보정: `4671c3c`.*`0b4a125`/);
  assert.match(section, /7d2f77d\.\.4671c3c main -> main/);
  assert.doesNotMatch(section, /push 결과 기록 예정/);
});
