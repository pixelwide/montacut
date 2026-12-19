import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERSION, REASONS, CHOICE_LABELS, RecoveryPromptError,
  selectRecovery, resolveRecovery, buildBackupPlan, serializeRecovery, deserializeRecovery,
} from '../src/modules/monta-autosave-recovery-prompt-ui-prep.mjs';

const eq = assert.deepEqual;
const rejects = (fn, re) => assert.throws(fn, (e) => e instanceof RecoveryPromptError && (!re || re.test(e.message)));
const a = (over = {}) => ({ savedAtMs: 2000, editCount: 12, version: 1, stats: { clips: 8, durationMs: 120000 }, ...over });
const m = (over = {}) => ({ savedAtMs: 1000, editCount: 5, version: 1, stats: { clips: 6, durationMs: 90000 }, ...over });
const NOW = Date.UTC(2026, 11, 19, 4, 46, 0);

test('missing candidates yield none, labels and constants are exposed', () => {
  const r = selectRecovery({});
  eq([r.version, r.supportedVersion, r.preference], [VERSION, VERSION, 'auto']);
  eq([r.selected, r.recommended, r.selection, r.fallbackFrom], [null, null, 'none', null]);
  eq(r.eligible, []);
  eq([r.candidates.autosave.reason, r.candidates.manual.reason], [REASONS.missing, REASONS.missing]);
  eq(r.diff, { available: false, timeDeltaMs: null, editDelta: null, statsDelta: {}, summary: null });
  eq([CHOICE_LABELS.autosave, CHOICE_LABELS.manual, CHOICE_LABELS.none], ['자동저장본 복구', '마지막 수동 저장본 복구', '복구할 항목 없음']);
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.candidates) && Object.isFrozen(r.diff.statsDelta));
  eq(selectRecovery({ autosave: a(), manual: null }).eligible, ['autosave']);
});
test('corrupt and version-mismatch candidates are excluded', () => {
  const corrupt = selectRecovery({ autosave: a({ corrupt: true }), manual: m() });
  eq([corrupt.candidates.autosave.reason, corrupt.candidates.autosave.eligible], ['corrupt', false]);
  eq([corrupt.eligible, corrupt.recommended, corrupt.selected], [['manual'], 'manual', 'manual']);
  const mismatch = selectRecovery({ autosave: a({ version: 0 }), manual: m({ version: 2 }) }, { supportedVersion: 1 });
  eq([mismatch.eligible, mismatch.recommended, mismatch.selected, mismatch.selection], [[], null, null, 'none']);
  eq(mismatch.candidates.autosave.reason, 'version-mismatch');
  eq(selectRecovery({ autosave: a({ corrupt: true, version: 9 }) }).candidates.autosave.reason, 'corrupt');
  const onlyA = selectRecovery({ autosave: a(), manual: m({ corrupt: true }) });
  eq([onlyA.recommended, onlyA.selected], ['autosave', 'autosave']);
});
test('default selection prefers newer autosave, otherwise manual', () => {
  eq(selectRecovery({ autosave: a(), manual: m() }).recommended, 'autosave');
  eq(selectRecovery({ autosave: a({ savedAtMs: 500 }), manual: m() }).recommended, 'manual');
  const tieTime = selectRecovery({ autosave: a({ savedAtMs: 1000, editCount: 9 }), manual: m({ savedAtMs: 1000, editCount: 5 }) });
  eq(tieTime.recommended, 'autosave');
  const tieAll = selectRecovery({ autosave: a({ savedAtMs: 1000, editCount: 5 }), manual: m({ savedAtMs: 1000, editCount: 5 }) });
  eq([tieAll.recommended, tieAll.selection], ['manual', 'recommended']);
});
test('diff summary reports time, edit and stats deltas', () => {
  const r = selectRecovery({ autosave: a(), manual: m() });
  eq(r.diff.available, true);
  eq([r.diff.timeDeltaMs, r.diff.editDelta], [1000, 7]);
  eq(r.diff.statsDelta, { clips: 2, durationMs: 30000 });
  assert.match(r.diff.summary, /시각 \+1000ms/);
  assert.match(r.diff.summary, /편집 \+7회/);
  assert.match(r.diff.summary, /clips \+2/);
  const neg = selectRecovery({ autosave: a({ savedAtMs: 500, editCount: 2, stats: { clips: 4 } }), manual: m({ stats: { clips: 6, tracks: 2 } }) });
  eq(neg.diff.statsDelta, { clips: -2, tracks: -2 });
  assert.match(neg.diff.summary, /시각 -500ms/);
  assert.match(neg.diff.summary, /tracks -2/);
  eq(selectRecovery({ autosave: a() }).diff.available, false);
  eq(selectRecovery({ autosave: a({ stats: { clips: 8 } }), manual: m({ stats: { clips: 8 } }) }).diff.statsDelta, {});
});
test('resolveRecovery accepts English/Korean directives and falls back when preferred is ineligible', () => {
  eq(resolveRecovery({ autosave: a(), manual: m(), choice: '자동저장' }).selected, 'autosave');
  eq(resolveRecovery({ autosave: a(), manual: m(), choice: '수동저장본' }).selected, 'manual');
  const pref = resolveRecovery({ autosave: a(), manual: m(), choice: 'manual' });
  eq([pref.preference, pref.selected, pref.selection, pref.fallbackFrom], ['manual', 'manual', 'preference', null]);
  const fb = resolveRecovery({ autosave: a({ corrupt: true }), manual: m(), choice: 'autosave' });
  eq([fb.selected, fb.selection, fb.fallbackFrom], ['manual', 'fallback', 'autosave']);
  const auto = resolveRecovery({ autosave: a(), manual: m(), choice: '추천' });
  eq([auto.preference, auto.selection], ['auto', 'recommended']);
  const none = resolveRecovery({ choice: 'manual' });
  eq([none.selected, none.selection, none.fallbackFrom], [null, 'none', null]);
  rejects(() => resolveRecovery('autosave'), /directive/);
  rejects(() => resolveRecovery({ choice: 'turbo' }), /preference/);
});
test('buildBackupPlan preserves original via timestamped portable backup name', () => {
  const p = buildBackupPlan({ filePath: '/Users/me/Movies/project.montacut', nowMs: NOW });
  eq(p.sourceName, 'project.montacut');
  eq(p.backupName, 'project.autosave-recovery-20261219-044600.montacut');
  eq([p.tag, p.stamp, p.recoveredKind, p.preserveOriginal], ['autosave-recovery', '20261219-044600', 'autosave', true]);
  assert.ok(Object.isFrozen(p));
  const win = buildBackupPlan({ fileName: 'C:\\work\\archive.tar.gz', nowMs: NOW, recoveredKind: 'manual' });
  eq([win.sourceName, win.backupName], ['archive.tar.gz', 'archive.tar.manual-recovery-20261219-044600.gz']);
  const hidden = buildBackupPlan({ fileName: '.env', nowMs: NOW });
  eq(hidden.backupName, '.env.autosave-recovery-20261219-044600');
  const col = buildBackupPlan({
    fileName: 'a.montacut', nowMs: NOW,
    existingNames: ['A.AUTOSAVE-RECOVERY-20261219-044600.montacut', 'a.autosave-recovery-20261219-044600-2.montacut'],
  });
  eq(col.backupName, 'a.autosave-recovery-20261219-044600-3.montacut');
  rejects(() => buildBackupPlan({ fileName: '', nowMs: NOW }), /fileName/);
  rejects(() => buildBackupPlan({ fileName: 'bad:name.montacut', nowMs: NOW }), /invalid name/);
  rejects(() => buildBackupPlan({ fileName: '/', nowMs: NOW }), /invalid name/);
  rejects(() => buildBackupPlan({ fileName: 'a.montacut', nowMs: NaN }), /nowMs/);
  rejects(() => buildBackupPlan({ fileName: 'a.montacut', nowMs: 1e20 }), /nowMs/);
  rejects(() => buildBackupPlan({ fileName: 'a.montacut', nowMs: NOW, recoveredKind: 'other' }), /recoveredKind/);
  rejects(() => buildBackupPlan({ fileName: 'a.montacut', nowMs: NOW, existingNames: [1] }), /existingNames/);
  rejects(() => buildBackupPlan(null), /backup input/);
});
test('serializeRecovery/deserializeRecovery round-trips strict state', () => {
  const inputs = [
    { autosave: a(), manual: m() },
    { autosave: a({ corrupt: true }), manual: m({ version: 3 }) },
    { autosave: null, manual: null },
    { autosave: a({ savedAtMs: 300, editCount: 0 }), manual: m() },
  ];
  for (const input of inputs) {
    const r = selectRecovery(input);
    const json = serializeRecovery(r);
    eq(deserializeRecovery(json), r);
    assert.equal(serializeRecovery(deserializeRecovery(json)), json);
  }
  const pref = resolveRecovery({ autosave: a(), manual: m(), choice: 'manual' });
  eq(deserializeRecovery(serializeRecovery(pref)), pref);
  const base = JSON.parse(serializeRecovery(selectRecovery({ autosave: a(), manual: m() })));
  rejects(() => serializeRecovery({}), /result/);
  rejects(() => serializeRecovery(null), /result/);
  rejects(() => deserializeRecovery('{bad'), /parse error/);
  rejects(() => deserializeRecovery('[]'), /must be an object/);
  rejects(() => deserializeRecovery(42), /must be a string/);
  rejects(() => deserializeRecovery(JSON.stringify({ ...base, extra: 1 })), /unknown key/);
  rejects(() => deserializeRecovery(JSON.stringify({ ...base, version: 2 })), /version/);
  rejects(() => deserializeRecovery(JSON.stringify({ ...base, supportedVersion: 1.5 })), /supportedVersion/);
  rejects(() => deserializeRecovery(JSON.stringify({ ...base, preference: 'turbo' })), /preference/);
  rejects(() => deserializeRecovery(JSON.stringify({ ...base, autosave: { ...base.autosave, extra: 1 } })), /autosave\.extra/);
  rejects(() => deserializeRecovery(JSON.stringify({ ...base, autosave: { savedAtMs: 'x' } })), /savedAtMs/);
  rejects(() => deserializeRecovery(JSON.stringify({ ...base, autosave: 'oops' })), /autosave/);
});
test('selectRecovery rejects malformed candidates and options', () => {
  rejects(() => selectRecovery(null), /input/);
  rejects(() => selectRecovery({}, null), /options/);
  rejects(() => selectRecovery({ autosave: 5 }), /autosave/);
  rejects(() => selectRecovery({ autosave: a({ savedAtMs: NaN }) }), /savedAtMs/);
  rejects(() => selectRecovery({ manual: m({ editCount: -1 }) }), /editCount/);
  rejects(() => selectRecovery({ manual: m({ editCount: 1.5 }) }), /editCount/);
  rejects(() => selectRecovery({ manual: m({ version: '1' }) }), /version/);
  rejects(() => selectRecovery({ manual: m({ corrupt: 'yes' }) }), /corrupt/);
  rejects(() => selectRecovery({ manual: m({ stats: { clips: 'many' } }) }), /stats\.clips/);
  rejects(() => selectRecovery({ manual: m({ stats: [] }) }), /stats/);
  rejects(() => selectRecovery({}, { supportedVersion: 1.5 }), /supportedVersion/);
  rejects(() => selectRecovery({ preference: 'nope' }), /preference/);
  rejects(() => selectRecovery({ autosave: a(), manual: m({ savedAtMs: Infinity }) }), /savedAtMs/);
});
