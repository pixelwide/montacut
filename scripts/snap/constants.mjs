export const TRACK_KINDS = Object.freeze(['video', 'audio', 'subtitle']);

export const POLICIES = Object.freeze(['reject', 'push', 'trim-neighbor']);

export const MIN_CLIP_DURATION_MS = 100;

export const SNAP_REASON_LABELS = Object.freeze({
  playhead: '플레이헤드',
  marker: '마커',
  'clip-start': '클립 경계',
  'clip-end': '클립 경계',
  zero: '0 지점',
});

export const SNAP_PRIORITY = Object.freeze({
  playhead: 0,
  marker: 1,
  'clip-start': 2,
  'clip-end': 2,
  zero: 3,
});

export const POLICY_DESCRIPTIONS = Object.freeze({
  reject: {
    label: 'reject (거부)',
    behavior: '이동 후 같은 트랙 클립과 겹치면 이동을 거부하고 겹친 클립 id를 반환한다.',
    rejectCondition: '겹치는 클립이 하나라도 있으면 거부',
  },
  push: {
    label: 'push (밀어내기)',
    behavior: '겹치는 뒤 클립들을 최소 이동으로 오른쪽으로 밀어내고 연쇄 겹침도 함께 해결한다.',
    rejectCondition: '밀어내야 하는 클립이 locked이면 거부',
  },
  'trim-neighbor': {
    label: 'trim-neighbor (이웃 트림)',
    behavior: '겹치는 왼쪽 이웃의 끝 또는 오른쪽 이웃의 시작을 잘라 맞춘다.',
    rejectCondition: '트림 후 남는 길이가 최소 100ms 미만이거나 이웃이 locked이면 거부',
  },
});
