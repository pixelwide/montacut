// 합성 메타데이터 샘플 8건. 실제 오디오/개인 데이터 없음.

export const SAMPLES = [
  {
    id: 'normal',
    name: '정상 구성',
    description: '스테레오 트랙 2개가 서브믹스를 거쳐 마스터로 정상 라우팅되며 클리핑 여유가 있다.',
    tracks: [
      { id: 't_vocal', name: '보컬', channels: 2, gainDb: -10, pan: 0, solo: false, mute: false },
      { id: 't_guitar', name: '기타', channels: 2, gainDb: -10, pan: -0.2, solo: false, mute: false },
    ],
    buses: [
      { id: 'music', name: '뮤직 서브믹스', type: 'submix', channels: 2, gainDb: 0, solo: false, mute: false },
      { id: 'master', name: '마스터', type: 'master', channels: 2, gainDb: 0, solo: false, mute: false },
    ],
    routes: [
      { from: 't_vocal', to: 'music', mode: 'post', gainDb: 0 },
      { from: 't_guitar', to: 'music', mode: 'post', gainDb: 0 },
      { from: 'music', to: 'master', mode: 'post', gainDb: 0 },
    ],
  },
  {
    id: 'cycle',
    name: '순환 라우팅',
    description: 'busA → busB → busA 순환 엣지가 존재한다.',
    tracks: [{ id: 't1', name: '트랙 1', channels: 2, gainDb: -12, pan: 0, solo: false, mute: false }],
    buses: [
      { id: 'busA', name: '버스 A', type: 'submix', channels: 2, gainDb: 0, solo: false, mute: false },
      { id: 'busB', name: '버스 B', type: 'submix', channels: 2, gainDb: 0, solo: false, mute: false },
      { id: 'master', name: '마스터', type: 'master', channels: 2, gainDb: 0, solo: false, mute: false },
    ],
    routes: [
      { from: 't1', to: 'busA', mode: 'post', gainDb: 0 },
      { from: 'busA', to: 'busB', mode: 'post', gainDb: 0 },
      { from: 'busB', to: 'busA', mode: 'post', gainDb: 0 },
      { from: 'busA', to: 'master', mode: 'post', gainDb: 0 },
    ],
  },
  {
    id: 'master-unreachable',
    name: '마스터 미도달',
    description: '트랙 하나는 마스터와 끊긴 서브믹스로 가고, 다른 트랙은 라우팅이 없다.',
    tracks: [
      { id: 't1', name: '트랙 1', channels: 2, gainDb: -12, pan: 0, solo: false, mute: false },
      { id: 't2', name: '트랙 2', channels: 2, gainDb: -12, pan: 0, solo: false, mute: false },
    ],
    buses: [
      { id: 'island', name: '고립 서브믹스', type: 'submix', channels: 2, gainDb: 0, solo: false, mute: false },
      { id: 'master', name: '마스터', type: 'master', channels: 2, gainDb: 0, solo: false, mute: false },
    ],
    routes: [{ from: 't1', to: 'island', mode: 'post', gainDb: 0 }],
  },
  {
    id: 'channel-mismatch',
    name: '채널 불일치',
    description: '스테레오→모노 불일치와 모노→스테레오 업믹스가 함께 존재한다.',
    tracks: [
      { id: 't_stereo', name: '스테레오 트랙', channels: 2, gainDb: -12, pan: 0, solo: false, mute: false },
      { id: 't_mono', name: '모노 트랙', channels: 1, gainDb: -12, pan: 0, solo: false, mute: false },
    ],
    buses: [
      { id: 'mono_bus', name: '모노 서브믹스', type: 'submix', channels: 1, gainDb: 0, solo: false, mute: false },
      { id: 'master', name: '스테레오 마스터', type: 'master', channels: 2, gainDb: 0, solo: false, mute: false },
    ],
    routes: [
      { from: 't_stereo', to: 'mono_bus', mode: 'post', gainDb: 0 },
      { from: 't_mono', to: 'master', mode: 'post', gainDb: 0 },
      { from: 'mono_bus', to: 'master', mode: 'post', gainDb: 0 },
    ],
  },
  {
    id: 'solo-priority',
    name: '솔로 우선',
    description: '솔로 트랙만 들리고, 솔로+뮤트 트랙은 솔로가 뮤트를 우선한다.',
    tracks: [
      { id: 't_lead', name: '리드', channels: 2, gainDb: -12, pan: 0, solo: true, mute: false },
      { id: 't_pad', name: '패드', channels: 2, gainDb: -12, pan: 0, solo: false, mute: false },
      { id: 't_bg', name: '백그라운드', channels: 2, gainDb: -12, pan: 0, solo: true, mute: true },
    ],
    buses: [{ id: 'master', name: '마스터', type: 'master', channels: 2, gainDb: 0, solo: false, mute: false }],
    routes: [
      { from: 't_lead', to: 'master', mode: 'post', gainDb: 0 },
      { from: 't_pad', to: 'master', mode: 'post', gainDb: 0 },
      { from: 't_bg', to: 'master', mode: 'post', gainDb: 0 },
    ],
  },
  {
    id: 'mute-prefader',
    name: '뮤트 + 프리페이더',
    description: '뮤트된 트랙도 프리페이더 센드로는 마스터에 도달하지만 포스트페이더 센드는 차단된다.',
    tracks: [
      { id: 't_drum', name: '드럼', channels: 2, gainDb: -6, pan: 0, solo: false, mute: true },
      { id: 't_bass', name: '베이스', channels: 2, gainDb: -6, pan: 0, solo: false, mute: true },
      { id: 't_keys', name: '키보드', channels: 2, gainDb: -12, pan: 0, solo: false, mute: false },
    ],
    buses: [{ id: 'master', name: '마스터', type: 'master', channels: 2, gainDb: 0, solo: false, mute: false }],
    routes: [
      { from: 't_drum', to: 'master', mode: 'pre', gainDb: -6 },
      { from: 't_drum', to: 'master', mode: 'post', gainDb: 0 },
      { from: 't_bass', to: 'master', mode: 'post', gainDb: 0 },
      { from: 't_keys', to: 'master', mode: 'post', gainDb: 0 },
    ],
  },
  {
    id: 'clipping-risk',
    name: '클리핑 위험',
    description: '0 dBFS 트랙 3개가 선형 합산되어 마스터 피크가 3.0이 된다.',
    tracks: [
      { id: 't1', name: '트랙 1', channels: 2, gainDb: 0, pan: 0, solo: false, mute: false },
      { id: 't2', name: '트랙 2', channels: 2, gainDb: 0, pan: 0, solo: false, mute: false },
      { id: 't3', name: '트랙 3', channels: 2, gainDb: 0, pan: 0, solo: false, mute: false },
    ],
    buses: [{ id: 'master', name: '마스터', type: 'master', channels: 2, gainDb: 0, solo: false, mute: false }],
    routes: [
      { from: 't1', to: 'master', mode: 'post', gainDb: 0 },
      { from: 't2', to: 'master', mode: 'post', gainDb: 0 },
      { from: 't3', to: 'master', mode: 'post', gainDb: 0 },
    ],
  },
  {
    id: 'empty-routing',
    name: '빈 라우팅',
    description: '트랙과 마스터 버스는 있지만 라우팅 엣지가 하나도 없다.',
    tracks: [
      { id: 't1', name: '트랙 1', channels: 2, gainDb: -12, pan: 0, solo: false, mute: false },
      { id: 't2', name: '트랙 2', channels: 2, gainDb: -12, pan: 0, solo: false, mute: false },
    ],
    buses: [{ id: 'master', name: '마스터', type: 'master', channels: 2, gainDb: 0, solo: false, mute: false }],
    routes: [],
  },
];

export function getSample(id) {
  return SAMPLES.find((sample) => sample.id === id) || null;
}
