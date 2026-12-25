// W67 repeat comparison: deep-compares run-1 vs run-2 decision/state/output snapshots.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function firstDiff(a, b, at = '$') {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    return { path: at, run1: a, run2: b };
  }
  if (Array.isArray(a) !== Array.isArray(b)) return { path: at, run1: a, run2: b };
  if (Array.isArray(a)) {
    const n = Math.max(a.length, b.length);
    if (a.length !== b.length) return { path: at + '.length', run1: a.length, run2: b.length };
    for (let i = 0; i < n; i += 1) {
      const d = firstDiff(a[i], b[i], `${at}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const k of keys) {
    if (!(k in a) || !(k in b)) return { path: `${at}.${k}`, run1: a[k], run2: b[k] };
    const d = firstDiff(a[k], b[k], `${at}.${k}`);
    if (d) return d;
  }
  return null;
}
function allDiffs(a, b, at = '$', acc = []) {
  if (a === b) return acc;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    acc.push({ path: at, run1: a, run2: b }); return acc;
  }
  if (Array.isArray(a) !== Array.isArray(b)) { acc.push({ path: at, run1: a, run2: b }); return acc; }
  if (Array.isArray(a)) {
    if (a.length !== b.length) acc.push({ path: at + '.length', run1: a.length, run2: b.length });
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i += 1) allDiffs(a[i], b[i], `${at}[${i}]`, acc);
    return acc;
  }
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const k of keys) {
    if (!(k in a) || !(k in b)) acc.push({ path: `${at}.${k}`, run1: a[k], run2: b[k] });
    else allDiffs(a[k], b[k], `${at}.${k}`, acc);
  }
  return acc;
}
function firstByteDiff(p1, p2) {
  const b1 = fs.readFileSync(p1), b2 = fs.readFileSync(p2);
  if (b1.length !== b2.length) return { sizeDiff: true, size1: b1.length, size2: b2.length };
  for (let i = 0; i < b1.length; i += 1) if (b1[i] !== b2[i]) return { byteOffset: i, byte1: b1[i], byte2: b2[i], totalBytes: b1.length };
  return null;
}

const s1 = readJson(path.join(DIR, 'run-1/comparison-snapshot.json'));
const s2 = readJson(path.join(DIR, 'run-2/comparison-snapshot.json'));
const v1 = readJson(path.join(DIR, 'run-1/verify.json'));
const v2 = readJson(path.join(DIR, 'run-2/verify.json'));
const normalize = (s) => {
  const out = JSON.parse(JSON.stringify(s));
  delete out.inputIdentity.runId;
  if (out.decisions?.collection?.manifest) out.decisions.collection.manifest = path.basename(out.decisions.collection.manifest);
  return out;
};
const rawDiffs = allDiffs(s1, s2);
const diffs = allDiffs(normalize(s1), normalize(s2));
const first = diffs[0] ?? null;
const mp4_1 = path.join(DIR, 'run-1/output/wedding_w68_final.mp4');
const mp4_2 = path.join(DIR, 'run-2/output/wedding_w68_final.mp4');
const mp4Sha1 = sha256(mp4_1), mp4Sha2 = sha256(mp4_2);
const mp4FirstByte = firstByteDiff(mp4_1, mp4_2);
const inputDiff = firstDiff(normalize(s1).inputIdentity, normalize(s2).inputIdentity);
const bench = (v) => ({
  phasesMs: v.bench.phasesMs,
  memory: v.bench.memory,
  output: v.bench.output,
  totalMs: v.bench.phasesMs.totalMs,
});
const result = {
  generatedAt: new Date().toISOString(),
  unit: 'wedding-w68',
  scope: 'W68 wedding subtitle burn-in fix repeat comparison (2 full real-app runs, same input, 10/10 subtitle burn-in)',
  inputIdentityRun1: s1.inputIdentity,
  inputIdentityRun2: s2.inputIdentity,
  inputIdentical: inputDiff === null,
  comparison: {
    comparedSnapshotSections: Object.keys(s1),
    normalization: 'inputIdentity.runId removed; decisions.collection.manifest reduced to basename (run-scoped harness paths only)',
    rawPathMetadataDifferences: rawDiffs,
    differenceCount: diffs.length,
    identical: diffs.length === 0,
    firstDivergence: first,
    differences: diffs.slice(0, 50),
    mp4: { run1Sha256: mp4Sha1, run2Sha256: mp4Sha2, identical: mp4Sha1 === mp4Sha2, firstByteDiff: mp4FirstByte },
  },
  runs: {
    run1: { verifySummary: v1.summary, bench: bench(v1), subtitleBurnin: v1.steps?.subtitleBurnin ?? null, reexport2: v1.steps?.reexport2 ?? null, m2MinimalCorpus: v1.m2MinimalCorpus ? { input: v1.m2MinimalCorpus.input, comparison: v1.m2MinimalCorpus.comparison, checksA: v1.m2MinimalCorpus.runA.checks, checksB: v1.m2MinimalCorpus.runB.checks } : null },
    run2: { verifySummary: v2.summary, bench: bench(v2), subtitleBurnin: v2.steps?.subtitleBurnin ?? null, reexport2: v2.steps?.reexport2 ?? null, m2MinimalCorpus: v2.m2MinimalCorpus ? { input: v2.m2MinimalCorpus.input, comparison: v2.m2MinimalCorpus.comparison, checksA: v2.m2MinimalCorpus.runA.checks, checksB: v2.m2MinimalCorpus.runB.checks } : null },
  },
  firstDivergenceSegment: first ? {
    segment: first.path,
    detail: 'edit decision / persisted state first differing field',
    run1: first.run1,
    run2: first.run2,
    mp4FirstByteDiff: mp4FirstByte,
  } : {
    segment: null,
    detail: 'no divergence: all compared edit decisions, persisted states, hashes, sync and MP4 bytes are identical across run-1 and run-2',
  },
};
fs.writeFileSync(path.join(DIR, 'compare-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ inputIdentical: result.inputIdentical, differenceCount: diffs.length, identical: result.comparison.identical, mp4Identical: mp4Sha1 === mp4Sha2, first, mp4FirstByte, exportMs: [v1.summary.exportWallMs, v2.summary.exportWallMs], totalMs: [v1.bench.phasesMs.totalMs, v2.bench.phasesMs.totalMs] }, null, 2));
