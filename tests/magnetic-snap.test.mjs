import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ZOOM,
  KIND_PRIORITY,
  SNAP_KINDS,
  createMagneticSnap,
  normalizeZoom,
  pxToTime,
  resolveSnap,
  timeToPx,
} from '../src/modules/magnetic-snap.mjs';

const candidates = [
  { kind: 'playhead', time: 10 },
  { kind: 'clip-start', time: 12, id: 'clip-a' },
  { kind: 'clip-end', time: 14, id: 'clip-a' },
  { kind: 'marker', time: 20, id: 'm1' },
];

test('임계 안의 가장 가까운 후보에 스냅한다', () => {
  const res = resolveSnap({
    time: 12.05,
    zoom: 100,
    thresholdPx: 8,
    candidates,
  });
  assert.equal(res.snapped, true);
  assert.equal(res.kind, 'clip-start');
  assert.equal(res.time, 12);
  assert.equal(res.rawTime, 12.05);
  assert.equal(res.reason, 'attached');
  assert.ok(Math.abs(res.distancePx - 5) < 1e-9);
});

test('임계 밖이면 스냅하지 않고 원래 시간을 유지한다', () => {
  const res = resolveSnap({
    time: 12.2,
    zoom: 100,
    thresholdPx: 8,
    candidates,
  });
  assert.equal(res.snapped, false);
  assert.equal(res.time, 12.2);
  assert.equal(res.kind, null);
  assert.equal(res.candidate, null);
  assert.equal(res.guide, null);
  assert.equal(res.activeSnap, null);
  assert.equal(res.reason, 'none');
});

test('후보가 없으면 스냅하지 않는다', () => {
  const res = resolveSnap({ time: 5, zoom: 100, candidates: [] });
  assert.equal(res.snapped, false);
  assert.equal(res.time, 5);
});

test('여러 후보 중 가장 가까운 후보를 고른다', () => {
  const res = resolveSnap({
    time: 13.97,
    zoom: 100,
    thresholdPx: 10,
    candidates,
  });
  assert.equal(res.snapped, true);
  assert.equal(res.kind, 'clip-end');
  assert.equal(res.time, 14);
});

test('동률이면 playhead > clip-start > clip-end > marker 우선순위를 따른다', () => {
  // time=11 기준으로 10(playhead)과 12(clip-start)가 각각 1초 거리
  const a = resolveSnap({
    time: 11,
    zoom: 100,
    thresholdPx: 200,
    candidates: [
      { kind: 'marker', time: 12, id: 'm' },
      { kind: 'clip-end', time: 12, id: 'e' },
      { kind: 'clip-start', time: 12, id: 's' },
      { kind: 'playhead', time: 10 },
    ],
  });
  assert.equal(a.kind, 'playhead');

  const b = resolveSnap({
    time: 11,
    zoom: 100,
    thresholdPx: 200,
    candidates: [
      { kind: 'marker', time: 12 },
      { kind: 'clip-end', time: 12 },
      { kind: 'clip-start', time: 12 },
    ],
  });
  assert.equal(b.kind, 'clip-start');

  const c = resolveSnap({
    time: 11,
    zoom: 100,
    thresholdPx: 200,
    candidates: [
      { kind: 'marker', time: 12 },
      { kind: 'clip-end', time: 12 },
    ],
  });
  assert.equal(c.kind, 'clip-end');

  assert.ok(KIND_PRIORITY.playhead < KIND_PRIORITY['clip-start']);
  assert.ok(KIND_PRIORITY['clip-start'] < KIND_PRIORITY['clip-end']);
  assert.ok(KIND_PRIORITY['clip-end'] < KIND_PRIORITY.marker);
});

test('같은 종류 동률이면 id 사전순, id도 같으면 입력 순서로 결정한다', () => {
  const byId = resolveSnap({
    time: 5,
    zoom: 100,
    thresholdPx: 200,
    candidates: [
      { kind: 'marker', time: 4, id: 'b' },
      { kind: 'marker', time: 6, id: 'a' },
    ],
  });
  assert.equal(byId.candidate.id, 'a');

  const byOrder = resolveSnap({
    time: 5,
    zoom: 100,
    thresholdPx: 200,
    candidates: [
      { kind: 'marker', time: 4 },
      { kind: 'marker', time: 6 },
    ],
  });
  assert.equal(byOrder.time, 4);
});

test('알 수 없는 종류도 안전하게 처리하고 기본 우선순위는 낮다', () => {
  const res = resolveSnap({
    time: 5,
    zoom: 100,
    thresholdPx: 200,
    candidates: [
      { kind: 'custom', time: 4 },
      { kind: 'marker', time: 6 },
    ],
  });
  assert.equal(res.kind, 'marker');
});

test('커스텀 우선순위로 동률 규칙을 덮어쓸 수 있다', () => {
  const res = resolveSnap({
    time: 5,
    zoom: 100,
    thresholdPx: 200,
    candidates: [
      { kind: 'playhead', time: 4 },
      { kind: 'marker', time: 6 },
    ],
    priority: { marker: 0, playhead: 1 },
  });
  assert.equal(res.kind, 'marker');
});

test('줌(px/sec)에 따라 임계 시간이 환산된다', () => {
  const near = resolveSnap({
    time: 10.06,
    zoom: 100, // 8px = 0.08s
    thresholdPx: 8,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(near.snapped, true);
  assert.ok(Math.abs(near.thresholdSec - 0.08) < 1e-12);

  const far = resolveSnap({
    time: 10.06,
    zoom: 200, // 8px = 0.04s
    thresholdPx: 8,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(far.snapped, false);
  assert.equal(far.time, 10.06);
  assert.equal(far.guide, null);
  assert.ok(Math.abs(far.thresholdSec - 0.04) < 1e-12);

  const boundary = resolveSnap({
    time: 10.04,
    zoom: 200,
    thresholdPx: 8,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(boundary.snapped, true);
});

test('가이드라인은 후보의 화면 좌표와 종류를 반환한다', () => {
  const res = resolveSnap({
    time: 12.03,
    zoom: 150,
    thresholdPx: 10,
    candidates,
  });
  assert.equal(res.snapped, true);
  assert.equal(res.guide.kind, 'clip-start');
  assert.equal(res.guide.id, 'clip-a');
  assert.ok(Math.abs(res.guide.x - 12 * 150) < 1e-9);
  assert.equal(res.guide.time, 12);
  assert.ok(Math.abs(res.guide.offsetPx - (12 - 12.03) * 150) < 1e-9);
  assert.equal(res.guide.candidate.kind, 'clip-start');
});

test('히스테리시스: 부착 후 해제 임계 안에서는 붙어 있는다', () => {
  const attach = resolveSnap({
    time: 10.05,
    zoom: 100,
    thresholdPx: 8,
    releaseThresholdPx: 14,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(attach.snapped, true);
  assert.equal(attach.reason, 'attached');

  // 10px 거리: 부착 임계(8px) 밖이지만 해제 임계(14px) 안
  const sticky = resolveSnap({
    time: 10.1,
    zoom: 100,
    thresholdPx: 8,
    releaseThresholdPx: 14,
    candidates: [{ kind: 'playhead', time: 10 }],
    activeSnap: attach.activeSnap,
  });
  assert.equal(sticky.snapped, true);
  assert.equal(sticky.reason, 'sticky');
  assert.equal(sticky.time, 10);

  // 15px 거리: 해제 임계 밖
  const released = resolveSnap({
    time: 10.15,
    zoom: 100,
    thresholdPx: 8,
    releaseThresholdPx: 14,
    candidates: [{ kind: 'playhead', time: 10 }],
    activeSnap: sticky.activeSnap,
  });
  assert.equal(released.snapped, false);
  assert.equal(released.time, 10.15);
  assert.equal(released.activeSnap, null);
});

test('히스테리시스 중 다른 후보가 더 가까워도 기존 후보를 유지한다', () => {
  const candidatesH = [
    { kind: 'playhead', time: 10 },
    { kind: 'marker', time: 10.12, id: 'm1' },
  ];
  const attach = resolveSnap({
    time: 10.02,
    zoom: 100,
    thresholdPx: 8,
    releaseThresholdPx: 20,
    candidates: candidatesH,
  });
  assert.equal(attach.kind, 'playhead');

  const sticky = resolveSnap({
    time: 10.11,
    zoom: 100,
    thresholdPx: 8,
    releaseThresholdPx: 20,
    candidates: candidatesH,
    activeSnap: attach.activeSnap,
  });
  // marker가 1px로 더 가깝지만 playhead에 11px로 해제 임계 안이라 유지
  assert.equal(sticky.snapped, true);
  assert.equal(sticky.kind, 'playhead');
  assert.equal(sticky.reason, 'sticky');
});

test('히스테리시스 해제 임계도 줌에 따라 시간으로 환산된다', () => {
  const attach = resolveSnap({
    time: 10.01,
    zoom: 100,
    thresholdPx: 8,
    releaseThresholdPx: 14,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  const res = resolveSnap({
    time: 10.1, // 10px at 100px/s, 20px at 200px/s
    zoom: 200,
    thresholdPx: 8,
    releaseThresholdPx: 14,
    candidates: [{ kind: 'playhead', time: 10 }],
    activeSnap: attach.activeSnap,
  });
  assert.equal(res.snapped, false);
  assert.ok(Math.abs(res.releaseThresholdSec - 0.07) < 1e-12);
});

test('해제 임계가 부착 임계보다 작으면 부착 임계로 보정한다', () => {
  const res = resolveSnap({
    time: 5.05,
    zoom: 100,
    thresholdPx: 10,
    releaseThresholdPx: 2,
    candidates: [{ kind: 'playhead', time: 5 }],
  });
  assert.equal(res.thresholdPx, 10);
  assert.equal(res.releaseThresholdPx, 10);
});

test('id가 있는 후보는 시간이 바뀌어도 같은 후보로 히스테리시스를 유지한다', () => {
  const first = resolveSnap({
    time: 10.01,
    zoom: 100,
    thresholdPx: 8,
    releaseThresholdPx: 14,
    candidates: [{ kind: 'marker', time: 10, id: 'm1' }],
  });
  const next = resolveSnap({
    time: 10.06,
    zoom: 100,
    thresholdPx: 8,
    releaseThresholdPx: 14,
    candidates: [{ kind: 'marker', time: 10.05, id: 'm1' }],
    activeSnap: first.activeSnap,
  });
  assert.equal(next.snapped, true);
  assert.equal(next.reason, 'sticky');
  assert.equal(next.time, 10.05);
});

test('Alt 보조키로 스냅을 일시 해제한다', () => {
  const res = resolveSnap({
    time: 10.02,
    zoom: 100,
    thresholdPx: 8,
    candidates: [{ kind: 'playhead', time: 10 }],
    altKey: true,
  });
  assert.equal(res.snapped, false);
  assert.equal(res.disabled, true);
  assert.equal(res.reason, 'disabled');
  assert.equal(res.time, 10.02);
  assert.equal(res.kind, null);
  assert.equal(res.guide, null);
  assert.equal(res.activeSnap, null);
});

test('Alt 해제 후에는 다시 부착된다', () => {
  const disabled = resolveSnap({
    time: 10.02,
    zoom: 100,
    thresholdPx: 8,
    candidates: [{ kind: 'playhead', time: 10 }],
    altKey: true,
  });
  const attached = resolveSnap({
    time: 10.02,
    zoom: 100,
    thresholdPx: 8,
    candidates: [{ kind: 'playhead', time: 10 }],
    altKey: false,
    activeSnap: disabled.activeSnap,
  });
  assert.equal(attached.snapped, true);
  assert.equal(attached.reason, 'attached');
  assert.equal(attached.time, 10);
});

test('잘못된 줌(음수·0·NaN·Infinity)은 기본 줌으로 방어한다', () => {
  for (const zoom of [-100, 0, NaN, Infinity, -Infinity, '100', null, undefined]) {
    assert.equal(normalizeZoom(zoom), DEFAULT_ZOOM);
  }
  assert.equal(normalizeZoom(250), 250);
  assert.equal(normalizeZoom(NaN, 50), 50);

  const res = resolveSnap({
    time: 10.05,
    zoom: -100,
    thresholdPx: 8,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(res.zoom, DEFAULT_ZOOM);
  assert.equal(res.snapped, true);
  assert.ok(res.guide.x >= 0);
});

test('잘못된 시간·임계·후보 입력을 방어한다', () => {
  const res = resolveSnap({
    time: NaN,
    zoom: 100,
    thresholdPx: NaN,
    releaseThresholdPx: -5,
    candidates: 'not-array',
  });
  assert.equal(res.rawTime, 0);
  assert.equal(res.time, 0);
  assert.equal(res.snapped, false);
  assert.equal(res.thresholdPx, 8);
  assert.equal(res.releaseThresholdPx, 14);
});

test('후보 배열의 잘못된 항목은 건너뛴다', () => {
  const res = resolveSnap({
    time: 10.01,
    zoom: 100,
    thresholdPx: 8,
    candidates: [
      null,
      { kind: 'playhead', time: NaN },
      { kind: '', time: 10 },
      { time: 10 },
      { kind: 'playhead', time: 10 },
    ],
  });
  assert.equal(res.snapped, true);
  assert.equal(res.kind, 'playhead');
  assert.equal(res.time, 10);
});

test('음수·NaN 임계는 기본값으로, 0 임계는 정확히 일치할 때만 스냅한다', () => {
  const zero = resolveSnap({
    time: 10,
    zoom: 100,
    thresholdPx: 0,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(zero.snapped, true);

  const zeroMiss = resolveSnap({
    time: 10.001,
    zoom: 100,
    thresholdPx: 0,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(zeroMiss.snapped, false);

  const negative = resolveSnap({
    time: 10.05,
    zoom: 100,
    thresholdPx: -4,
    releaseThresholdPx: NaN,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(negative.thresholdPx, 8);
  assert.equal(negative.releaseThresholdPx, 14);
});

test('resolveSnap은 입력 후보를 변경하지 않는다', () => {
  const input = [
    { kind: 'marker', time: 5, id: 'm1', extra: 'keep' },
  ];
  const snapshot = JSON.parse(JSON.stringify(input));
  const res = resolveSnap({ time: 5.01, zoom: 100, thresholdPx: 8, candidates: input });
  assert.deepEqual(input, snapshot);
  assert.equal(res.candidate.extra, 'keep');
  assert.notEqual(res.candidate, input[0]);
});

test('컨트롤러: start → move → end 상태 전이와 히스테리시스', () => {
  const snap = createMagneticSnap({ zoom: 100, thresholdPx: 8, releaseThresholdPx: 14 });
  const list = [{ kind: 'playhead', time: 10 }];

  const started = snap.start({ time: 10.05, candidates: list });
  assert.equal(started.phase, 'start');
  assert.equal(started.dragging, true);
  assert.equal(started.snapped, true);
  assert.equal(snap.isDragging(), true);

  // move: 부착 임계 밖이지만 해제 임계 안 -> sticky
  const moved = snap.move({ time: 10.1, candidates: list });
  assert.equal(moved.phase, 'move');
  assert.equal(moved.snapped, true);
  assert.equal(moved.reason, 'sticky');
  assert.equal(moved.time, 10);

  // move: 해제 임계 밖 -> 해제
  const released = snap.move({ time: 10.2, candidates: list });
  assert.equal(released.snapped, false);
  assert.equal(released.time, 10.2);
  assert.equal(snap.getState().activeSnap, null);

  // end: 최종 판정 후 상태 초기화
  const ended = snap.end({ time: 10.02, candidates: list });
  assert.equal(ended.phase, 'end');
  assert.equal(ended.dragging, false);
  assert.equal(ended.snapped, true);
  assert.equal(ended.time, 10);
  assert.equal(snap.isDragging(), false);
  assert.equal(snap.getState().activeSnap, null);
});

test('컨트롤러: Alt 입력이 들어오면 스냅 해제, 빠지면 재부착', () => {
  const snap = createMagneticSnap({ thresholdPx: 8, releaseThresholdPx: 14 });
  const list = [{ kind: 'clip-start', time: 4, id: 'c1' }];

  snap.start({ time: 4.02, zoom: 100, candidates: list });
  const alt = snap.move({ time: 4.03, zoom: 100, candidates: list, altKey: true });
  assert.equal(alt.snapped, false);
  assert.equal(alt.disabled, true);
  assert.equal(alt.time, 4.03);

  const back = snap.move({ time: 4.03, zoom: 100, candidates: list, altKey: false });
  assert.equal(back.snapped, true);
  assert.equal(back.reason, 'attached');
  assert.equal(back.time, 4);
});

test('컨트롤러: end 인자 없이 호출해도 안전하고 마지막 결과를 반환한다', () => {
  const snap = createMagneticSnap({ zoom: 100, thresholdPx: 8 });
  snap.start({ time: 1, candidates: [] });
  const last = snap.move({ time: 1.5, candidates: [] });
  const ended = snap.end();
  assert.equal(ended.phase, 'end');
  assert.equal(ended.dragging, false);
  assert.equal(ended.time, last.time);
  assert.equal(snap.isDragging(), false);
});

test('컨트롤러: start 없이 move/end 해도 예외 없이 동작한다', () => {
  const snap = createMagneticSnap();
  const moved = snap.move({ time: 2.01, zoom: 100, candidates: [{ kind: 'playhead', time: 2 }] });
  assert.equal(moved.phase, 'move');
  assert.equal(moved.snapped, true);
  const ended = snap.end();
  assert.equal(ended.phase, 'end');
  const again = snap.end();
  assert.equal(again.phase, 'end');
  assert.equal(snap.isDragging(), false);
});

test('컨트롤러: cancel은 상태를 초기화한다', () => {
  const snap = createMagneticSnap();
  snap.start({ time: 3, candidates: [] });
  const state = snap.cancel();
  assert.equal(state.dragging, false);
  assert.equal(state.activeSnap, null);
  assert.equal(state.lastResult, null);
  assert.equal(snap.isDragging(), false);
});

test('컨트롤러: 호출별 zoom/threshold 덮어쓰기와 잘못된 옵션 방어', () => {
  const snap = createMagneticSnap({
    zoom: -50,
    thresholdPx: NaN,
    releaseThresholdPx: -1,
  });
  const res = snap.start({
    time: 1.05,
    zoom: 100,
    thresholdPx: 8,
    releaseThresholdPx: 14,
    candidates: [{ kind: 'playhead', time: 1 }],
  });
  assert.equal(res.snapped, true);
  assert.equal(res.zoom, 100);
  assert.equal(res.thresholdPx, 8);
  assert.equal(res.releaseThresholdPx, 14);
});

test('컨트롤러: 기본 옵션만으로도 동작하고 음수 줌 옵션은 기본값으로 대체된다', () => {
  const snap = createMagneticSnap({ zoom: -10 });
  const res = snap.start({
    time: 10.05,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(res.zoom, DEFAULT_ZOOM);
  assert.equal(res.snapped, true);
});

test('유틸리티 변환 함수와 상수', () => {
  assert.equal(timeToPx(2, 50), 100);
  assert.equal(pxToTime(100, 50), 2);
  assert.equal(timeToPx(NaN, 50), 0);
  assert.equal(pxToTime(Infinity, 50), 0);
  assert.deepEqual([...SNAP_KINDS], ['playhead', 'clip-start', 'clip-end', 'marker']);
});

test('경계값: 정확히 부착 임계에 있는 후보는 스냅된다', () => {
  const res = resolveSnap({
    time: 10.08,
    zoom: 100,
    thresholdPx: 8,
    candidates: [{ kind: 'playhead', time: 10 }],
  });
  assert.equal(res.snapped, true);
  assert.ok(Math.abs(res.distancePx - 8) < 1e-9);
});
