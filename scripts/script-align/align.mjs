/**
 * 후보 클립 점수 계산과 결정적 자동 배정.
 * 동점(점수 반올림 기준 동일)은 항상 id 오름차순으로 깬다.
 */

import { round6 } from './schema.mjs';

export const SCORE_WEIGHTS = Object.freeze({
  tag: 0.45,
  quality: 0.35,
  fit: 0.2,
});

function compareId(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** 문장 키워드 중 클립 하나가 커버하는 비율 (0..1). 문장 태그가 없으면 1. */
export function tagMatchScore(clip, sentence) {
  if (sentence.tags.length === 0) return 1;
  const clipTags = new Set(clip.tags);
  let matched = 0;
  for (const tag of sentence.tags) {
    if (clipTags.has(tag)) matched += 1;
  }
  return matched / sentence.tags.length;
}

/** 배정된 클립들의 태그 합집합이 문장 키워드를 커버하는 비율 (0..1). */
export function sentenceTagScore(sentence, clips) {
  if (sentence.tags.length === 0) return 1;
  const covered = new Set();
  for (const clip of clips) {
    for (const tag of clip.tags) covered.add(tag);
  }
  let matched = 0;
  for (const tag of sentence.tags) {
    if (covered.has(tag)) matched += 1;
  }
  return matched / sentence.tags.length;
}

/** 남은 길이에 대한 적합도 (0..1). */
export function fitScore(clip, sentence, remainingSec) {
  if (sentence.durationSec <= 0) return 1;
  const diff = Math.abs(clip.durationSec - remainingSec);
  return 1 - Math.min(1, diff / sentence.durationSec);
}

export function scoreClip(clip, sentence, remainingSec) {
  const tag = tagMatchScore(clip, sentence);
  const quality = clip.quality;
  const fit = fitScore(clip, sentence, remainingSec);
  const raw =
    tag * SCORE_WEIGHTS.tag +
    quality * SCORE_WEIGHTS.quality +
    fit * SCORE_WEIGHTS.fit;
  return {
    clipId: clip.id,
    score: round6(raw),
    tagScore: round6(tag),
    quality: round6(quality),
    fitScore: round6(fit),
  };
}

/** 점수 내림차순, 동점 시 id 오름차순. */
export function compareScored(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  return compareId(a.clipId, b.clipId);
}

export function sortSentencesDeterministically(sentences) {
  return [...sentences].sort((a, b) => {
    if (a.startSec !== b.startSec) return a.startSec - b.startSec;
    return compareId(a.id, b.id);
  });
}

export function sortClipsById(clips) {
  return [...clips].sort((a, b) => compareId(a.id, b.id));
}

/**
 * 결정적 자동 배정.
 * 1) preferLocked이면 잠금 클립을 먼저 배정해 보존한다.
 * 2) 문장별로 최소 클립 수·허용 오차 하한을 만족할 때까지 점수 최고 클립을 고른다.
 * 3) 같은 클립은 한 번만 배정한다.
 */
export function autoAssign(sentences, clips, policy) {
  const orderedSentences = sortSentencesDeterministically(sentences);
  const orderedClips = sortClipsById(clips);
  const clipById = new Map(orderedClips.map((clip) => [clip.id, clip]));
  const assignments = new Map(orderedSentences.map((s) => [s.id, []]));
  const used = new Set();

  const assignedDuration = (sentenceId) => {
    let total = 0;
    for (const clipId of assignments.get(sentenceId)) {
      total += clipById.get(clipId).durationSec;
    }
    return total;
  };

  if (policy.preferLocked) {
    const lockedClips = orderedClips
      .filter((clip) => clip.locked)
      .sort((a, b) => {
        if (b.quality !== a.quality) return b.quality - a.quality;
        return compareId(a.id, b.id);
      });

    for (const clip of lockedClips) {
      let best = null;
      for (const sentence of orderedSentences) {
        const current = assignments.get(sentence.id);
        if (current.length >= policy.maxClipsPerSentence) continue;
        const remaining = sentence.durationSec - assignedDuration(sentence.id);
        const scored = scoreClip(clip, sentence, remaining);
        if (
          best === null ||
          scored.score > best.scored.score ||
          (scored.score === best.scored.score &&
            compareId(sentence.id, best.sentence.id) < 0)
        ) {
          best = { sentence, scored };
        }
      }
      if (best) {
        assignments.get(best.sentence.id).push(clip.id);
        used.add(clip.id);
      }
    }
  }

  for (const sentence of orderedSentences) {
    const current = assignments.get(sentence.id);
    while (current.length < policy.maxClipsPerSentence) {
      const total = assignedDuration(sentence.id);
      const lowerBound = sentence.durationSec * (1 - policy.lengthToleranceRatio);
      if (current.length >= policy.minClipsPerSentence && total >= lowerBound - 1e-9) {
        break;
      }
      const remaining = sentence.durationSec - total;
      let best = null;
      for (const clip of orderedClips) {
        if (used.has(clip.id)) continue;
        const scored = scoreClip(clip, sentence, remaining);
        if (best === null || compareScored(scored, best.scored) < 0) {
          best = { clip, scored };
        }
      }
      if (!best) break;
      current.push(best.clip.id);
      used.add(best.clip.id);
    }
  }

  const unassignedClipIds = orderedClips
    .filter((clip) => !used.has(clip.id))
    .map((clip) => clip.id);

  return { assignments, unassignedClipIds };
}
