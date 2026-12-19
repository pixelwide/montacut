import test from "node:test";
import assert from "node:assert/strict";
import {
  scoreClip,
  rankClips,
  computeDiversityPenalty,
  jaccardSimilarity,
} from "../../src/modules/monta-prep-rank/scripts/rank/ranking.mjs";
import { WEIGHTS, round6 } from "../../src/modules/monta-prep-rank/scripts/rank/constants.mjs";
import { makeClip, makeSegment } from "./helpers.mjs";

test("태그 일치도는 요구 태그 대비 일치 비율로 계산된다", () => {
  const clip = makeClip({ tags: ["바다", "노을"] });
  const segment = makeSegment({ requiredTags: ["바다", "도시"] });
  const score = scoreClip(clip, segment);
  assert.equal(score.breakdown.tagMatch.raw, 0.5);
  assert.equal(score.breakdown.tagMatch.contribution, 0.25);
  assert.deepEqual(score.matchedTags, ["바다"]);
  assert.deepEqual(score.missingTags, ["도시"]);
});

test("요구 태그가 비어 있으면 태그 일치도는 1이다", () => {
  const score = scoreClip(makeClip({ tags: [] }), makeSegment({ requiredTags: [] }));
  assert.equal(score.breakdown.tagMatch.raw, 1);
  assert.equal(score.breakdown.tagMatch.contribution, WEIGHTS.tagMatch);
});

test("품질 점수는 가중치 0.2로 기여한다", () => {
  const score = scoreClip(makeClip({ quality: 0.8 }), makeSegment());
  assert.equal(score.breakdown.quality.raw, 0.8);
  assert.equal(score.breakdown.quality.contribution, 0.16);
});

test("길이 적합도는 희망 길이와의 차이로 계산된다", () => {
  const clip = makeClip({ startMs: 0, endMs: 3000 });
  const score = scoreClip(clip, makeSegment({ desiredDurationMs: 4000 }));
  assert.equal(score.durationMs, 3000);
  assert.equal(score.breakdown.lengthFit.raw, 0.75);
  assert.equal(score.breakdown.lengthFit.contribution, 0.1125);
});

test("희망 길이가 없으면 길이 적합도는 1이다", () => {
  const segment = makeSegment();
  delete segment.desiredDurationMs;
  const score = scoreClip(makeClip({ startMs: 0, endMs: 1000 }), segment);
  assert.equal(score.breakdown.lengthFit.raw, 1);
  assert.equal(score.breakdown.lengthFit.contribution, 0.15);
});

test("인접 클립과 장소만 같으면 중복 페널티는 0.5다", () => {
  const clip = makeClip({ place: "해변", people: [] });
  const neighbor = makeClip({ id: "n", place: "해변", people: [] });
  assert.equal(computeDiversityPenalty(clip, [neighbor]), 0.5);
});

test("인물 자카드 유사도가 부분 겹치면 페널티가 비례한다", () => {
  const clip = makeClip({ place: "산", people: ["a", "b"] });
  const neighbor = makeClip({ id: "n", place: "도시", people: ["b", "c"] });
  assert.equal(jaccardSimilarity(clip.people, neighbor.people), 1 / 3);
  assert.equal(computeDiversityPenalty(clip, [neighbor]), 0.166667);
});

test("장소와 인물이 모두 같으면 중복 페널티는 최대 1이다", () => {
  const clip = makeClip({ place: "해변", people: ["민수"] });
  const neighbor = makeClip({ id: "n", place: "해변", people: ["민수"] });
  assert.equal(computeDiversityPenalty(clip, [neighbor]), 1);
  assert.equal(computeDiversityPenalty(clip, []), 0);
});

test("같은 입력이면 항상 같은 순위를 낸다", () => {
  const clips = [
    makeClip({ id: "clip-c", quality: 0.7, tags: ["바다"] }),
    makeClip({ id: "clip-a", quality: 0.9, tags: ["바다", "노을"] }),
    makeClip({ id: "clip-b", quality: 0.8, tags: ["바다"] }),
  ];
  const first = rankClips(clips, makeSegment({ requiredTags: ["바다", "노을"] }));
  const second = rankClips(clips, makeSegment({ requiredTags: ["바다", "노을"] }));
  assert.deepEqual(first, second);
});

test("동점은 클립 ID 사전순으로 정렬한다", () => {
  const clips = [
    makeClip({ id: "clip-b" }),
    makeClip({ id: "clip-a" }),
    makeClip({ id: "clip-c" }),
  ];
  const ranked = rankClips(clips, makeSegment());
  assert.deepEqual(
    ranked.map((entry) => entry.clipId),
    ["clip-a", "clip-b", "clip-c"]
  );
  assert.deepEqual(
    ranked.map((entry) => entry.rank),
    [1, 2, 3]
  );
});

test("중복 페널티가 순위를 역전시킨다", () => {
  const neighbor = makeClip({ id: "prev", place: "해변", people: ["민수"] });
  const high = makeClip({
    id: "high",
    place: "해변",
    people: ["민수"],
    quality: 0.95,
  });
  const alt = makeClip({
    id: "alt",
    place: "산",
    people: ["지영"],
    quality: 0.7,
  });

  const withoutNeighbor = rankClips([high, alt], makeSegment());
  assert.equal(withoutNeighbor[0].clipId, "high");

  const withNeighbor = rankClips([high, alt], makeSegment(), { neighbors: [neighbor] });
  assert.equal(withNeighbor[0].clipId, "alt");
  assert.ok(withNeighbor[0].totalScore > withNeighbor[1].totalScore);
});

test("점수 내역 기여도의 합이 총점과 일치한다", () => {
  const clip = makeClip({ tags: ["바다"], quality: 0.63 });
  const neighbor = makeClip({ id: "n", place: "해변", people: ["민수"] });
  const score = scoreClip(clip, makeSegment({ requiredTags: ["바다", "노을"] }), {
    neighbors: [neighbor],
  });
  const b = score.breakdown;
  const sum = Math.round(
    (b.tagMatch.contribution +
      b.quality.contribution +
      b.lengthFit.contribution +
      b.diversityPenalty.contribution) *
      1e6
  ) / 1e6;
  assert.equal(score.totalScore, sum);
  assert.equal(b.diversityPenalty.contribution < 0, true);
});

test("랭킹 함수는 입력 배열을 변경하지 않는다", () => {
  const clips = [makeClip({ id: "clip-b" }), makeClip({ id: "clip-a" })];
  const snapshot = JSON.stringify(clips);
  rankClips(clips, makeSegment());
  assert.equal(JSON.stringify(clips), snapshot);
});

test("품질 점수는 직접 호출 시에도 0~1로 제한된다", () => {
  const high = scoreClip(makeClip({ quality: 1.5 }), makeSegment());
  const low = scoreClip(makeClip({ quality: -0.2 }), makeSegment());
  assert.equal(high.breakdown.quality.raw, 1);
  assert.equal(low.breakdown.quality.raw, 0);
});

test("인물이 양쪽 다 비면 자카드 유사도는 0이다", () => {
  assert.equal(jaccardSimilarity([], []), 0);
});

test("인접 클립 목록에 null이 섞여도 중복 페널티 계산이 안전하다", () => {
  const clip = makeClip({ place: "해변", people: ["민수"] });
  assert.equal(computeDiversityPenalty(clip, [null]), 0);
});

test("반올림 결과는 음의 0을 만들지 않는다", () => {
  const value = round6(-0.0000001);
  assert.equal(value, 0);
  assert.equal(Object.is(value, -0), false);
});
