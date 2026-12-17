/**
 * 컷 후보·장면 판정에 사용하는 한국어 사유 코드 카탈로그.
 * 모든 사유는 코드 + 한국어 라벨 + 설명(detail) 형태로 출력된다.
 */
export const REASON_CATALOG = Object.freeze({
  CUT_HIST_SPIKE: {
    label: '히스토그램 급변',
    description: '인접 프레임 간 히스토그램 거리가 크게 증가했습니다.',
  },
  CUT_MOTION_SPIKE: {
    label: '모션 급증',
    description: '인접 프레임 간 모션량이 크게 증가했습니다.',
  },
  CUT_AUDIO_TRANSIENT: {
    label: '오디오 에너지 급변',
    description: '인접 프레임 간 오디오 에너지 변화가 컸습니다.',
  },
  CUT_PRESENCE_CHANGE: {
    label: '얼굴/객체 존재 변화',
    description: '얼굴 또는 객체 존재 여부가 바뀌었습니다.',
  },
  CUT_COMBINED_SIGNAL: {
    label: '복합 신호 컷',
    description: '단일 지표가 두드러지지 않지만 복합 점수가 기준을 넘었습니다.',
  },
  TRANSITION_DISSOLVE: {
    label: '디졸브 구간 병합',
    description: '여러 프레임에 걸친 완만한 변화를 하나의 전환 컷으로 병합했습니다.',
  },
  TRANSITION_FADE: {
    label: '페이드 구간 병합',
    description: '페이드 아웃/인 구간을 하나의 전환 컷으로 병합했습니다.',
  },
  TRANSITION_FALSE_POSITIVE: {
    label: '전환 구간 내 오검출 억제',
    description: '페이드/디졸브 구간 안의 약한 피크를 컷으로 세지 않고 억제했습니다.',
  },
  MERGED_CLOSE_CUTS: {
    label: '근접 컷 병합',
    description: '병합 허용 간격 안에 있는 컷 후보를 하나로 합쳤습니다.',
  },
  SHORT_SCENE_MERGED: {
    label: '최소 길이 미만 장면 병합',
    description: '최소 장면 길이보다 짧은 장면을 인접 장면과 병합했습니다.',
  },
  MAX_LENGTH_SPLIT: {
    label: '최대 길이 초과 분할',
    description: '최대 장면 길이를 넘은 장면을 내부 지점에서 분할했습니다.',
  },
  SILENCE_ALIGNED: {
    label: '무음 경계 정렬',
    description: '컷 후보를 가까운 무음 구간 경계에 맞춰 정렬했습니다.',
  },
  BELOW_THRESHOLD: {
    label: '컷 점수 기준 미달',
    description: '컷 후보 피크이지만 수용 임계값에 미치지 못했습니다.',
  },
  CLIP_EDGE: {
    label: '클립 경계 겹침',
    description: '클립의 시작 또는 끝과 겹치는 컷 후보라 장면 분할에서 제외했습니다.',
  },
  SHORT_CLIP: {
    label: '클립이 최소 장면 길이보다 짧음',
    description: '전체 클립 길이가 최소 장면 길이보다 짧아 단일 장면으로 유지했습니다.',
  },
  UNDER_MIN_AFTER_MAX_SPLIT: {
    label: '최대 길이 분할 후 최소 길이 미달',
    description: '최대 길이 분할 결과가 최소 장면 길이보다 짧아졌습니다.',
  },
  OVERSEGMENTATION: {
    label: '과분할 경고',
    description: '컷 후보 밀도가 높아 장면이 과하게 쪼개질 수 있습니다.',
  },
});

export function makeReason(code, detail) {
  const entry = REASON_CATALOG[code];
  if (!entry) {
    throw new Error(`알 수 없는 사유 코드: ${code}`);
  }
  return {
    code,
    label: entry.label,
    detail: detail ?? entry.description,
  };
}

export function reasonCodes(reasons) {
  return (reasons ?? []).map((r) => r.code);
}

export function hasReason(reasons, code) {
  return (reasons ?? []).some((r) => r.code === code);
}
