import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveViewPlan,
  compareEvents,
  normalizeEventType,
  runSamples,
  SYNTHETIC_SAMPLES,
  DEFAULT_POLICY,
} from '../src/modules/ai-live-view-plan.mjs';

const approx = (actual, expected, eps = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected}`);
};

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  } else if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

const baseInput = () => ({
  projectId: 'proj-1',
  clips: [
    { id: 'c1', label: '오프닝', startSec: 0, durationSec: 10 },
    { id: 'c2', label: '본문', startSec: 10, durationSec: 10 },
    { id: 'c3', label: '엔딩', startSec: 20, durationSec: 5 },
  ],
  events: [
    { id: 'e1', type: 'clip.select', atSec: 1, clipId: 'c1' },
    { id: 'e2', type: 'clip.select', atSec: 2, clipId: 'c2', speed: 2 },
    { id: 'e3', type: 'trim', atSec: 3, clipId: 'c2', inSec: 2, outSec: 8 },
    { id: 'e4', type: 'transition', atSec: 4, fromClipId: 'c1', toClipId: 'c2', kind: 'dissolve', durationSec: 1 },
    { id: 'e5', type: 'transition', atSec: 5, fromClipId: 'c2', toClipId: 'c3', kind: 'cut' },
    { id: 'e6', type: 'subtitle', atSec: 6, startSec: 1, endSec: 4, text: '안녕하세요' },
    { id: 'e7', type: 'color', atSec: 7, clipId: 'c1', preset: 'warm', adjustments: { exposure: 0.2, contrast: 0.1 } },
    { id: 'e8', type: 'color', atSec: 8, clipId: 'c1', adjustments: { contrast: 0.3 } },
  ],
});

test('정상 전체 편집 흐름을 재생 순서·배율·하이라이트로 변환한다', () => {
  const plan = buildLiveViewPlan(baseInput());
  assert.equal(plan.ok, true);
  assert.equal(plan.status, '통과');
  assert.deepEqual(plan.reasonCodes, []);
  assert.deepEqual(plan.playback.clipOrder, ['c1', 'c2', 'c3']);

  const [s1, s2, s3] = plan.playback.order;
  assert.equal(s1.order, 1);
  approx(s1.durationSec, 10);
  assert.equal(s1.speed, 1);

  assert.equal(s2.order, 2);
  approx(s2.sourceDurationSec, 6);
  approx(s2.durationSec, 3);
  assert.equal(s2.speed, 2);
  assert.equal(s2.trimEventId, 'e3');
  approx(s2.startSec, 10);
  approx(s2.endSec, 13);

  approx(s3.durationSec, 5);
  approx(plan.playback.totalDurationSec, 18);

  // 색보정은 정렬된 이벤트 순서대로 병합되고 마지막 값이 이긴다.
  assert.equal(s1.color.preset, 'warm');
  assert.deepEqual(s1.color.adjustments, { contrast: 0.3, exposure: 0.2 });
  assert.deepEqual(s1.color.eventIds, ['e7', 'e8']);

  // 배율 요약
  assert.deepEqual(plan.speed.unique, [1, 2]);
  assert.equal(plan.speed.multipliers.length, 3);
  assert.equal(plan.speed.multipliers[1].clipId, 'c2');
  approx(plan.speed.weightedAverage, 21 / 18);

  // 전환: 경계 중심 창, 컷은 길이 0
  assert.equal(plan.transitions.length, 2);
  const dissolve = plan.transitions[0];
  assert.equal(dissolve.kind, 'dissolve');
  approx(dissolve.atSec, 10);
  approx(dissolve.startSec, 9.5);
  approx(dissolve.endSec, 10.5);
  assert.equal(s1.transitionOut.eventId, 'e4');
  assert.equal(s2.transitionIn.eventId, 'e4');
  const cut = plan.transitions[1];
  assert.equal(cut.kind, 'cut');
  assert.equal(cut.durationSec, 0);
  approx(cut.atSec, 13);
  approx(cut.startSec, 13);
  approx(cut.endSec, 13);

  // 자막은 재생 타임라인 기준으로 클립에 연결된다.
  assert.equal(plan.subtitles.length, 1);
  assert.equal(plan.subtitles[0].clipId, 'c1');
  assert.equal(plan.subtitles[0].text, '안녕하세요');

  // 하이라이트 종류가 모두 표현된다.
  const kinds = new Set(plan.highlights.map((h) => h.kind));
  assert.deepEqual([...kinds].sort(), ['clip', 'color', 'subtitle', 'transition', 'trim']);
  assert.ok(plan.highlights.every((h) => h.endSec >= h.startSec));
  assert.ok(plan.highlights.every((h) => typeof h.eventId === 'string'));
});

test('하이라이트는 재생 시각·우선순위·종류·ID 순으로 결정적으로 정렬된다', () => {
  const plan = buildLiveViewPlan(baseInput());
  const sorted = [...plan.highlights].sort((a, b) =>
    a.startSec - b.startSec ||
    a.endSec - b.endSec ||
    b.priority - a.priority ||
    a.eventId.localeCompare(b.eventId)
  );
  assert.deepEqual(
    plan.highlights.map((h) => h.eventId),
    sorted.map((h) => h.eventId)
  );
  // 같은 클립 구간을 가리키는 클립 선택/자르기/색보정은 우선순위와 종류로 갈린다.
  const c1Highlights = plan.highlights.filter((h) => h.clipId === 'c1');
  assert.equal(c1Highlights[0].kind, 'color');
  assert.ok(c1Highlights.findIndex((h) => h.kind === 'clip') > 0);
});

test('입력 배열 순서를 바꿔도 결과가 완전히 동일하다(결정적 순서)', () => {
  const input = baseInput();
  const permuted = {
    ...input,
    clips: [...input.clips].reverse(),
    events: [
      ...input.events.slice(4).reverse(),
      ...input.events.slice(0, 4).reverse(),
    ],
  };
  const a = buildLiveViewPlan(input);
  const b = buildLiveViewPlan(permuted);
  assert.deepEqual(a, b);
  assert.deepEqual(a, buildLiveViewPlan(input));
});

test('같은 atSec 이벤트는 sequence → 유형 → ID 순으로 정렬된다', () => {
  const input = {
    clips: [{ id: 'c1', startSec: 0, durationSec: 10 }],
    events: [
      { id: 'z-color', type: 'color', atSec: 2, clipId: 'c1', preset: 'cool' },
      { id: 'a-select', type: 'clip.select', atSec: 2, clipId: 'c1' },
      { id: 'm-sub', type: 'subtitle', atSec: 2, startSec: 0, endSec: 1, text: '자막' },
      { id: 'seq-2', type: 'color', atSec: 1, sequence: 2, clipId: 'c1', lut: 'b' },
      { id: 'seq-1', type: 'color', atSec: 1, sequence: 1, clipId: 'c1', lut: 'a' },
    ],
  };
  const plan = buildLiveViewPlan(input);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.eventOrder, ['seq-1', 'seq-2', 'a-select', 'm-sub', 'z-color']);
  // 마지막 색보정이 이긴다.
  assert.equal(plan.playback.order[0].color.lut, 'b');
  assert.equal(plan.playback.order[0].color.preset, 'cool');
});

test('compareEvents와 normalizeEventType가 결정적이다', () => {
  const a = { id: 'b', type: 'trim', atSec: 1 };
  const b = { id: 'a', type: 'trim', atSec: 1 };
  assert.ok(compareEvents(a, b) > 0);
  assert.ok(compareEvents(b, a) < 0);
  assert.equal(compareEvents(a, { ...a }), 0);
  assert.equal(normalizeEventType('Clip Select'), 'clip.select');
  assert.equal(normalizeEventType('클립 선택'), 'clip.select');
  assert.equal(normalizeEventType('자르기'), 'trim');
  assert.equal(normalizeEventType('색보정'), 'color');
  assert.equal(normalizeEventType('알수없음'), null);
});

test('같은 클립에 자르기가 여러 번 오면 마지막 자르기가 이긴다', () => {
  const input = {
    clips: [{ id: 'c1', startSec: 0, durationSec: 20 }],
    events: [
      { id: 't1', type: 'trim', atSec: 1, clipId: 'c1', inSec: 0, outSec: 10 },
      { id: 't2', type: 'trim', atSec: 2, clipId: 'c1', inSec: 4, outSec: 12 },
    ],
  };
  const plan = buildLiveViewPlan(input);
  assert.equal(plan.ok, true);
  const seg = plan.playback.order[0];
  assert.equal(seg.sourceInSec, 4);
  assert.equal(seg.sourceOutSec, 12);
  approx(seg.durationSec, 8);
  assert.equal(seg.trimEventId, 't2');
  assert.equal(plan.highlights.filter((h) => h.kind === 'trim').length, 2);
});

test('클립 선택의 배율이 적용되고 허용 범위를 검증한다', () => {
  const input = {
    clips: [{ id: 'c1', startSec: 0, durationSec: 10 }],
    events: [
      { id: 's1', type: 'clip.select', atSec: 0, clipId: 'c1', speed: 0.5 },
      { id: 's2', type: 'clip.select', atSec: 1, clipId: 'c1', speed: 2 },
    ],
  };
  const plan = buildLiveViewPlan(input);
  assert.equal(plan.ok, true);
  const seg = plan.playback.order[0];
  assert.equal(seg.speed, 2);
  approx(seg.durationSec, 5);
  approx(plan.speed.weightedAverage, 2);

  const bad = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 10 }],
    events: [{ id: 's1', type: 'clip.select', clipId: 'c1', speed: 10 }],
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.reasonCodes.includes('배율_범위_초과'));
});

test('전환 검증: 인접하지 않으면 오류, 길면 오류, 중복이면 오류', () => {
  const clips = [
    { id: 'c1', startSec: 0, durationSec: 5 },
    { id: 'c2', startSec: 5, durationSec: 5 },
    { id: 'c3', startSec: 10, durationSec: 5 },
  ];
  const nonAdjacent = buildLiveViewPlan({
    clips,
    events: [{ id: 'e1', type: 'transition', fromClipId: 'c1', toClipId: 'c3', durationSec: 0.5 }],
  });
  assert.equal(nonAdjacent.ok, false);
  assert.deepEqual(nonAdjacent.reasonCodes, ['전환_인접_오류']);

  const tooLong = buildLiveViewPlan({
    clips,
    events: [{ id: 'e1', type: 'transition', fromClipId: 'c1', toClipId: 'c2', durationSec: 5.1 }],
  });
  assert.equal(tooLong.ok, false);
  assert.deepEqual(tooLong.reasonCodes, ['전환_길이_초과']);

  const duplicate = buildLiveViewPlan({
    clips,
    events: [
      { id: 'e1', type: 'transition', fromClipId: 'c1', toClipId: 'c2', durationSec: 0.5 },
      { id: 'e2', type: 'transition', fromClipId: 'c1', toClipId: 'c2', durationSec: 1 },
    ],
  });
  assert.equal(duplicate.ok, false);
  assert.deepEqual(duplicate.reasonCodes, ['전환_중복']);
});

test('자막은 재생 타임라인 경계에 맞춰 클립에 연결되고 범위를 검증한다', () => {
  const clips = [
    { id: 'c1', startSec: 0, durationSec: 5 },
    { id: 'c2', startSec: 5, durationSec: 5 },
  ];
  const boundary = buildLiveViewPlan({
    clips,
    events: [{ id: 'sub1', type: 'subtitle', startSec: 5, endSec: 6, text: '경계 자막' }],
  });
  assert.equal(boundary.ok, true);
  assert.equal(boundary.subtitles[0].clipId, 'c2');

  const outside = buildLiveViewPlan({
    clips,
    events: [{ id: 'sub1', type: 'subtitle', startSec: 9, endSec: 11, text: '넘침' }],
  });
  assert.equal(outside.ok, false);
  assert.deepEqual(outside.reasonCodes, ['자막_범위_초과']);

  const startOutside = buildLiveViewPlan({
    clips,
    events: [{ id: 'sub1', type: 'subtitle', startSec: 10, endSec: 11, text: '시작 넘침' }],
  });
  assert.equal(startOutside.ok, false);
  assert.deepEqual(startOutside.reasonCodes, ['자막_범위_초과']);

  // 허용 오차 안의 끝 초과는 경고 후 보정된다.
  const clamped = buildLiveViewPlan({
    clips,
    events: [{ id: 'sub1', type: 'subtitle', startSec: 8, endSec: 10 + 5e-7, text: '보정' }],
  });
  assert.equal(clamped.ok, true);
  assert.equal(clamped.status, '경고');
  assert.deepEqual(clamped.reasonCodes, ['자막_범위_보정']);
  approx(clamped.subtitles[0].endSec, 10);
});

test('자막은 atSec+durationSec 또는 startSec/endSec 별칭을 지원한다', () => {
  const plan = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 10 }],
    events: [
      { id: 's1', type: 'subtitle', atSec: 2, durationSec: 3, text: '구간 자막' },
    ],
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.subtitles[0].startSec, 2);
  assert.equal(plan.subtitles[0].endSec, 5);
});

test('색보정은 클립별·전역으로 병합되고 빈 설정은 오류다', () => {
  const input = {
    clips: [{ id: 'c1', startSec: 0, durationSec: 5 }],
    events: [
      { id: 'g1', type: 'color', lut: 'cinematic', adjustments: { contrast: 0.2 } },
      { id: 'g2', type: 'color', adjustments: { saturation: 0.1 } },
      { id: 'c1g', type: 'color', clipId: 'c1', preset: 'neutral', params: { exposure: -0.1 } },
    ],
  };
  const plan = buildLiveViewPlan(input);
  assert.equal(plan.ok, true);
  assert.equal(plan.globalColor.lut, 'cinematic');
  assert.deepEqual(plan.globalColor.adjustments, { contrast: 0.2, saturation: 0.1 });
  assert.deepEqual(plan.globalColor.eventIds, ['g1', 'g2']);
  assert.equal(plan.playback.order[0].color.preset, 'neutral');
  assert.deepEqual(plan.playback.order[0].color.adjustments, { exposure: -0.1 });
  assert.equal(plan.colorGrades.length, 3);
  const globalHighlight = plan.highlights.find((h) => h.eventId === 'g1');
  assert.equal(globalHighlight.targetType, 'global');
  assert.equal(globalHighlight.startSec, 0);
  assert.equal(globalHighlight.endSec, 5);

  const empty = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 5 }],
    events: [{ id: 'bad', type: 'color', clipId: 'c1' }],
  });
  assert.equal(empty.ok, false);
  assert.deepEqual(empty.reasonCodes, ['색보정_설정_오류']);
});

test('이벤트가 없으면 클립 타임라인 순서대로 재생 계획을 만든다', () => {
  const plan = buildLiveViewPlan({
    clips: [
      { id: 'b', startSec: 10, durationSec: 2 },
      { id: 'a', startSec: 0, durationSec: 3 },
    ],
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.playback.clipOrder, ['a', 'b']);
  assert.deepEqual(plan.highlights, []);
  approx(plan.playback.totalDurationSec, 5);
});

test('입력 검증 오류를 결정적으로 보고한다', () => {
  assert.deepEqual(buildLiveViewPlan(null).reasonCodes, ['빈_입력']);
  assert.deepEqual(buildLiveViewPlan({ clips: [] }).reasonCodes, ['클립_없음']);

  const duplicateClip = buildLiveViewPlan({
    clips: [
      { id: 'c1', startSec: 0, durationSec: 5 },
      { id: 'c1', startSec: 5, durationSec: 5 },
    ],
  });
  assert.equal(duplicateClip.ok, false);
  assert.ok(duplicateClip.reasonCodes.includes('클립_ID_중복'));

  const duplicateEvent = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 5 }],
    events: [
      { id: 'e1', type: 'clip.select', clipId: 'c1' },
      { id: 'e1', type: 'clip.select', clipId: 'c1' },
    ],
  });
  assert.equal(duplicateEvent.ok, false);
  assert.ok(duplicateEvent.reasonCodes.includes('이벤트_ID_중복'));

  const unknownType = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 5 }],
    events: [{ id: 'e1', type: 'zoom', clipId: 'c1' }],
  });
  assert.deepEqual(unknownType.reasonCodes, ['이벤트_유형_오류']);

  const missingRef = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 5 }],
    events: [{ id: 'e1', type: 'clip.select', clipId: 'nope' }],
  });
  assert.deepEqual(missingRef.reasonCodes, ['클립_참조_오류']);

  const badTrim = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 5 }],
    events: [{ id: 'e1', type: 'trim', clipId: 'c1', inSec: 4, outSec: 2 }],
  });
  assert.deepEqual(badTrim.reasonCodes, ['자르기_범위_오류']);

  const badTrimOver = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 5 }],
    events: [{ id: 'e1', type: 'trim', clipId: 'c1', inSec: 1, outSec: 6 }],
  });
  assert.deepEqual(badTrimOver.reasonCodes, ['자르기_범위_오류']);

  const badSubtitle = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 5 }],
    events: [{ id: 'e1', type: 'subtitle', startSec: 3, endSec: 2, text: '역순' }],
  });
  assert.deepEqual(badSubtitle.reasonCodes, ['자막_시간_오류']);

  const badPolicy = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 5 }],
    policy: { minSpeed: 2, maxSpeed: 1 },
  });
  assert.equal(badPolicy.ok, false);
  assert.ok(badPolicy.reasonCodes.includes('정책_설정_오류'));
});

test('입력을 변경하지 않고 결과는 JSON 직렬화 가능하다', () => {
  const input = deepFreeze(baseInput());
  const plan = buildLiveViewPlan(input);
  assert.equal(plan.ok, true);
  const roundTrip = JSON.parse(JSON.stringify(plan));
  assert.deepEqual(roundTrip, plan);
  assert.equal(input.events[0].id, 'e1');
});

test('한국어·레거시 이벤트 유형 별칭과 자르기 별칭을 지원한다', () => {
  const plan = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 10 }],
    events: [
      { id: 'e1', type: '클립 선택', clipId: 'c1' },
      { id: 'e2', type: '자르기', clipId: 'c1', startSec: 1, endSec: 5 },
      { id: 'e3', type: '전환', from: 'c1', to: 'c1', kind: 'cut' },
    ],
  });
  // from/to가 같은 클립이면 전환 참조 오류
  assert.deepEqual(plan.reasonCodes, ['전환_참조_오류']);

  const okPlan = buildLiveViewPlan({
    clips: [{ id: 'c1', startSec: 0, durationSec: 10 }],
    events: [
      { id: 'e1', type: '클립 선택', clipId: 'c1' },
      { id: 'e2', type: '자르기', clipId: 'c1', startSec: 1, endSec: 5 },
    ],
  });
  assert.equal(okPlan.ok, true);
  approx(okPlan.playback.totalDurationSec, 4);
  assert.equal(okPlan.playback.order[0].sourceInSec, 1);
  assert.equal(okPlan.playback.order[0].sourceOutSec, 5);
});

test('정책 기본값과 합성 샘플이 기대대로 동작한다', () => {
  assert.equal(DEFAULT_POLICY.defaultSpeed, 1);
  assert.ok(DEFAULT_POLICY.minSpeed < DEFAULT_POLICY.maxSpeed);

  const results = runSamples();
  assert.equal(results.length, SYNTHETIC_SAMPLES.length);
  const byName = Object.fromEntries(results.map((r) => [r.name, r]));
  assert.equal(byName['전체-편집-흐름'].ok, true);
  assert.equal(byName['전체-편집-흐름'].status, '통과');
  assert.equal(byName['동시각-정렬'].ok, true);
  assert.deepEqual(byName['동시각-정렬'].clipOrder, ['a', 'b']);
  assert.equal(byName['자르기-배속'].ok, true);
  approx(byName['자르기-배속'].totalDurationSec, 3);
  assert.equal(byName['자막-끝-보정'].status, '경고');
  assert.deepEqual(byName['자막-끝-보정'].reasonCodes, ['자막_범위_보정']);
  assert.equal(byName['참조-오류'].ok, false);
  assert.deepEqual(byName['참조-오류'].reasonCodes, ['클립_참조_오류']);

  // 샘플을 두 번 실행해도 완전히 같은 요약을 낸다.
  assert.deepEqual(runSamples(), results);
});
