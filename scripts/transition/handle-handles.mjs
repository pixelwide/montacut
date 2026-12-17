// 정렬 방식별 핸들 소비량과 최대 트랜지션 길이 제안 계산

import { floorToFrame, roundTo } from './handle-frame.mjs';

export const ALIGNMENTS = Object.freeze(['center', 'start', 'end']);
export const TRANSITION_TYPES = Object.freeze(['cut', 'dissolve', 'wipe', 'dip']);

/**
 * 경계(왼쪽 클립 A의 끝 = 오른쪽 클립 B의 시작) 기준 정렬 방식별 핸들 소비량.
 *
 * - center: 트랜지션 구간 [b - D/2, b + D/2]
 *           A의 뒤 핸들 D/2, B의 앞 핸들 D/2 소비
 * - start : 트랜지션 구간 [b, b + D]
 *           A의 뒤 핸들 D, B의 앞 핸들 0 소비
 * - end   : 트랜지션 구간 [b - D, b]
 *           A의 뒤 핸들 0, B의 앞 핸들 D 소비
 *
 * 두 클립 모두 트랜지션 구간 전체를 덮어야 한다는 편집 모델이다.
 */
export function consumptionForAlignment(alignment, duration) {
  const d = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  switch (alignment) {
    case 'center':
      return { left: d / 2, right: d / 2 };
    case 'start':
      return { left: d, right: 0 };
    case 'end':
      return { left: 0, right: d };
    default:
      return { left: 0, right: 0 };
  }
}

/** 정렬 방식별 트랜지션 타임라인 구간. */
export function transitionInterval(boundaryTime, alignment, duration) {
  const d = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  switch (alignment) {
    case 'center':
      return { start: boundaryTime - d / 2, end: boundaryTime + d / 2 };
    case 'start':
      return { start: boundaryTime, end: boundaryTime + d };
    case 'end':
      return { start: boundaryTime - d, end: boundaryTime };
    default:
      return { start: boundaryTime, end: boundaryTime };
  }
}

/**
 * 핸들·클립 길이·정책을 만족하는 최대 트랜지션 길이 제안(초).
 * 최소 핸들 여유(margin)를 남기는 것을 전제로 하고, 프레임 그리드 아래로 내림한다.
 */
export function suggestMaxDuration({ leftClip, rightClip, alignment, policy }) {
  if (!leftClip || !rightClip || !policy) return 0;
  const margin = policy.minHandleMargin;
  let handleCapacity;
  switch (alignment) {
    case 'center':
      handleCapacity = 2 * Math.min(
        leftClip.handleAfter - margin,
        rightClip.handleBefore - margin,
      );
      break;
    case 'start':
      handleCapacity = leftClip.handleAfter - margin;
      break;
    case 'end':
      handleCapacity = rightClip.handleBefore - margin;
      break;
    default:
      handleCapacity = 0;
  }

  const cap = Math.min(
    handleCapacity,
    leftClip.duration,
    rightClip.duration,
    policy.maxTransitionDuration,
  );
  if (!Number.isFinite(cap) || cap <= 0) return 0;

  const floored = floorToFrame(cap, policy.fps);
  if (floored <= 0) return 0;
  return roundTo(floored);
}
