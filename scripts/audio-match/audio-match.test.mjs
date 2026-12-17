import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envelopeFromPcm, matchEnvelope, matchClipToSoundtrack, batchAlignClips } from './audio-match.mjs';

// 결정적 의사난수(테스트 고정)
function rng(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }
function makeTrack(sec = 60, hop = 0.01, seed = 42) {
  const r = rng(seed); const values = [];
  for (let i = 0; i < sec / hop; i++) values.push(0.2 + 0.6 * Math.abs(Math.sin(i / 37)) * r());
  return { values, hopSec: hop };
}

test('5초 클립 위치를 정확히 찾는다', () => {
  const track = makeTrack();
  const clip = { values: track.values.slice(1234, 1734), hopSec: 0.01 };
  const r = matchEnvelope(clip, track);
  assert.equal(r.best.startSec, 12.34);
  assert.equal(r.confidence, 'high');
  assert.equal(r.placed, true);
});

test('길이 제한 없음: 20초 클립도 찾는다', () => {
  const track = makeTrack(90);
  const clip = { values: track.values.slice(3000, 5000), hopSec: 0.01 };
  assert.equal(matchEnvelope(clip, track).best.startSec, 30);
});

test('짧은 클립은 임계값이 더 엄격하다', () => {
  const track = makeTrack();
  const short = matchEnvelope({ values: track.values.slice(100, 200), hopSec: 0.01 }, track);
  const long = matchEnvelope({ values: track.values.slice(100, 1100), hopSec: 0.01 }, track);
  assert.ok(short.threshold > long.threshold);
});

test('무관한 클립은 낮은 신뢰도+후보 제시', () => {
  const track = makeTrack(60, 0.01, 1);
  const other = makeTrack(60, 0.01, 999);
  const r = matchEnvelope({ values: other.values.slice(0, 500), hopSec: 0.01 }, track);
  assert.notEqual(r.confidence, 'high');
  assert.ok(r.candidates.length >= 1);
});

test('PCM 입력 매칭', () => {
  const sr = 8000; const r = rng(7);
  const track = Array.from({ length: sr * 20 }, (_, i) => Math.sin(i / 50) * r());
  const clip = track.slice(sr * 7, sr * 12);
  const res = matchClipToSoundtrack(clip, track, sr);
  assert.ok(Math.abs(res.best.startSec - 7) <= 0.02, `start=${res.best.startSec}`);
});

test('일괄 정렬: 겹침 테이크 묶음+트랙 분리+미배치', () => {
  const track = makeTrack(60);
  const clips = [
    { id: 'a', envelope: { values: track.values.slice(1000, 1500), hopSec: 0.01 } },
    { id: 'b', envelope: { values: track.values.slice(1100, 1600), hopSec: 0.01 } },
    { id: 'c', envelope: { values: track.values.slice(3000, 3500), hopSec: 0.01 } },
    { id: 'x', envelope: { values: makeTrack(60, 0.01, 555).values.slice(0, 500), hopSec: 0.01 } },
  ];
  const report = batchAlignClips(clips, track);
  assert.equal(report.summary.placed, 3);
  assert.equal(report.summary.unplaced, 1);
  assert.ok(report.takeGroups.some((g) => g.clipIds.includes('a') && g.clipIds.includes('b')));
  assert.ok(report.summary.tracks >= 2);
  // 결정적 재현
  assert.deepEqual(batchAlignClips(clips, track), report);
});

test('엔벨로프 추출', () => {
  const env = envelopeFromPcm(new Float32Array(8000).fill(0.5), 8000, 0.01);
  assert.equal(env.values.length, 100);
  assert.ok(Math.abs(env.values[0] - 0.5) < 1e-6);
});

import { selectMasterTrack, previewBatchAlign } from './audio-match.mjs';
test('마스터 트랙: 핀 우선, 없으면 가장 긴 오디오', () => {
  assert.equal(selectMasterTrack([{ id: 'a', durationSec: 10 }, { id: 'b', durationSec: 30 }]).trackId, 'b');
  assert.equal(selectMasterTrack([{ id: 'a', durationSec: 10, pinned: true }, { id: 'b', durationSec: 30 }]).trackId, 'a');
});
test('미리보기 dryRun', () => {
  const track = makeTrack(30);
  const p = previewBatchAlign([{ id: 'a', envelope: { values: track.values.slice(500, 1000), hopSec: 0.01 } }], track);
  assert.equal(p.dryRun, true); assert.equal(p.placedCount, 1); assert.equal(p.newTrackCount, 1);
});

import { verifyBatchRecipe } from './audio-match.mjs';
test('반복 후렴 모호성 가드 + 프레임 스냅 + 레시피 검증', () => {
  const base = makeTrack(30);
  const repeated = { values: [...base.values, ...base.values], hopSec: 0.01 };
  const clip = { values: base.values.slice(500, 1000), hopSec: 0.01 };
  const report = batchAlignClips([{ id: 'a', envelope: clip }], repeated, { fps: 30 });
  assert.equal(report.summary.placed, 0);
  assert.equal(report.results[0].reason, 'AMBIGUOUS_REPEAT');
  const ok = batchAlignClips([{ id: 'a', envelope: clip }], base, { fps: 30 });
  assert.equal(ok.assignments[0].startFrame, 150);
  assert.equal(verifyBatchRecipe(ok, [{ id: 'a', envelope: clip }], base, { fps: 30 }), true);
});
