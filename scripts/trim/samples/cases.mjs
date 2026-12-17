/**
 * 합성 타임라인 샘플 케이스 모음.
 * 실제 미디어·계정·프로젝트 데이터는 사용하지 않으며, 모든 값은 프레임 단위 정수다.
 * 클립 필드: id, start(타임라인 시작), duration(타임라인/소스 사용 길이),
 *           sourceStart(소스 시작), sourceDuration(소스 전체 길이)
 */
export const sampleCases = [
  {
    id: 'S01',
    title: '리플 확장 적용 — 뒤 클립 이동과 빈틈 보존',
    description: '대상 A를 10프레임 늘리면 뒤의 B, C가 같은 10프레임만큼 이동한다. A→B, B→C의 기존 10프레임 빈틈은 유지된다.',
    clips: [
      { id: 'A', start: 0, duration: 30, sourceStart: 0, sourceDuration: 100 },
      { id: 'B', start: 40, duration: 20, sourceStart: 5, sourceDuration: 80 },
      { id: 'C', start: 70, duration: 25, sourceStart: 10, sourceDuration: 100 },
    ],
    operations: [{ type: 'ripple', clipId: 'A', delta: 10 }],
    options: { minDuration: 10 },
  },
  {
    id: 'S02',
    title: '리플 축소 적용 — 뒤 클립 당기기',
    description: '대상 A를 10프레임 줄이면 뒤의 B, C가 10프레임 앞으로 당겨지고 총 길이가 10프레임 감소한다.',
    clips: [
      { id: 'A', start: 0, duration: 40, sourceStart: 0, sourceDuration: 100 },
      { id: 'B', start: 50, duration: 20, sourceStart: 0, sourceDuration: 60 },
      { id: 'C', start: 80, duration: 20, sourceStart: 0, sourceDuration: 40 },
    ],
    operations: [{ type: 'ripple', clipId: 'A', delta: -10 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S03',
    title: '리플 차단 — 대상 소스 범위 초과',
    description: 'A는 소스 70..100을 사용 중이므로 5프레임 확장 시 소스 끝 105가 소스 길이 100을 넘는다.',
    clips: [
      { id: 'A', start: 0, duration: 30, sourceStart: 70, sourceDuration: 100 },
      { id: 'B', start: 40, duration: 20, sourceStart: 0, sourceDuration: 50 },
    ],
    operations: [{ type: 'ripple', clipId: 'A', delta: 5 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S04',
    title: '리플 차단 — 최소 길이 위반',
    description: '최소 길이 10프레임인데 A를 5프레임 줄이면 7프레임이 되어 차단된다.',
    clips: [
      { id: 'A', start: 0, duration: 12, sourceStart: 0, sourceDuration: 100 },
      { id: 'B', start: 20, duration: 20, sourceStart: 0, sourceDuration: 50 },
    ],
    operations: [{ type: 'ripple', clipId: 'A', delta: -5 }],
    options: { minDuration: 10 },
  },
  {
    id: 'S05',
    title: '리플 확장 적용 — 마지막 클립',
    description: '마지막 클립 C를 10프레임 늘리면 뒤 클립 없이 C의 끝만 늘어나고 총 길이가 10프레임 증가한다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 0, sourceDuration: 50 },
      { id: 'B', start: 20, duration: 15, sourceStart: 0, sourceDuration: 60 },
      { id: 'C', start: 45, duration: 20, sourceStart: 0, sourceDuration: 70 },
    ],
    operations: [{ type: 'ripple', clipId: 'C', delta: 10 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S06',
    title: '롤 적용 — 공유 경계 오른쪽 이동',
    description: 'A와 B의 맞닿은 경계를 +5프레임 이동하면 A는 늘고 B는 줄며, B의 소스 시작도 +5 이동해 소스 끝을 유지한다. 총 길이는 변하지 않는다.',
    clips: [
      { id: 'A', start: 0, duration: 30, sourceStart: 0, sourceDuration: 100 },
      { id: 'B', start: 30, duration: 25, sourceStart: 10, sourceDuration: 80 },
      { id: 'C', start: 70, duration: 20, sourceStart: 0, sourceDuration: 40 },
    ],
    operations: [{ type: 'roll', clipId: 'A', delta: 5 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S07',
    title: '롤 적용 — 공유 경계 왼쪽 이동',
    description: '공유 경계를 -5프레임 이동하면 A는 줄고 B는 늘며, B의 소스 시작은 -5 이동한다. B→C의 15프레임 빈틈은 유지된다.',
    clips: [
      { id: 'A', start: 0, duration: 30, sourceStart: 0, sourceDuration: 100 },
      { id: 'B', start: 30, duration: 25, sourceStart: 10, sourceDuration: 80 },
      { id: 'C', start: 70, duration: 20, sourceStart: 0, sourceDuration: 40 },
    ],
    operations: [{ type: 'roll', clipId: 'A', delta: -5 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S08',
    title: '롤 차단 — 인접 클립 최소 길이 위반',
    description: 'B가 12프레임인데 경계를 +5 이동하면 B가 7프레임이 되어 최소 길이 10프레임을 위반한다.',
    clips: [
      { id: 'A', start: 0, duration: 30, sourceStart: 0, sourceDuration: 100 },
      { id: 'B', start: 30, duration: 12, sourceStart: 0, sourceDuration: 80 },
    ],
    operations: [{ type: 'roll', clipId: 'A', delta: 5 }],
    options: { minDuration: 10 },
  },
  {
    id: 'S09',
    title: '롤 차단 — 대상 소스 범위 초과',
    description: 'A는 소스 80..110을 사용 중이므로 +5 롤 시 소스 끝 115가 소스 길이 110을 넘는다.',
    clips: [
      { id: 'A', start: 0, duration: 30, sourceStart: 80, sourceDuration: 110 },
      { id: 'B', start: 30, duration: 20, sourceStart: 10, sourceDuration: 80 },
    ],
    operations: [{ type: 'roll', clipId: 'A', delta: 5 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S10',
    title: '롤 차단 — 인접 클립 소스 시작이 음수',
    description: 'B의 소스 시작이 3프레임인데 경계를 -5 이동하면 B의 소스 시작이 -2가 된다.',
    clips: [
      { id: 'A', start: 0, duration: 30, sourceStart: 0, sourceDuration: 100 },
      { id: 'B', start: 30, duration: 20, sourceStart: 3, sourceDuration: 50 },
    ],
    operations: [{ type: 'roll', clipId: 'A', delta: -5 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S11',
    title: '롤 차단 — 빈틈 때문에 인접 클립 없음',
    description: 'A 끝 20과 B 시작 30 사이에 10프레임 빈틈이 있어 공유 경계 롤을 할 수 없다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 0, sourceDuration: 50 },
      { id: 'B', start: 30, duration: 20, sourceStart: 0, sourceDuration: 50 },
    ],
    operations: [{ type: 'roll', clipId: 'A', delta: 5 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S12',
    title: '롤 차단 — 마지막 클립에는 뒤 인접 클립 없음',
    description: 'B가 마지막 클립이므로 롤할 바로 뒤 인접 클립이 없다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 0, sourceDuration: 50 },
      { id: 'B', start: 20, duration: 20, sourceStart: 0, sourceDuration: 50 },
    ],
    operations: [{ type: 'roll', clipId: 'B', delta: 5 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S13',
    title: '슬립 적용 — 소스 구간 뒤로 이동',
    description: '타임라인 시작/길이를 유지한 채 A의 소스 시작을 10→25로 +15 이동한다. 소스 끝은 45로 소스 길이 80 이내다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 10, sourceDuration: 80 },
      { id: 'B', start: 20, duration: 20, sourceStart: 0, sourceDuration: 60 },
    ],
    operations: [{ type: 'slip', clipId: 'A', delta: 15 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S14',
    title: '슬립 적용 — 소스 구간 앞으로 이동',
    description: '타임라인은 그대로 두고 A의 소스 시작을 25→15로 -10 이동한다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 25, sourceDuration: 80 },
      { id: 'B', start: 20, duration: 20, sourceStart: 0, sourceDuration: 60 },
    ],
    operations: [{ type: 'slip', clipId: 'A', delta: -10 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S15',
    title: '슬립 차단 — 소스 시작 음수',
    description: 'A의 소스 시작이 5프레임인데 -10 슬립하면 -5가 되어 소스 범위를 벗어난다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 5, sourceDuration: 80 },
      { id: 'B', start: 20, duration: 20, sourceStart: 0, sourceDuration: 60 },
    ],
    operations: [{ type: 'slip', clipId: 'A', delta: -10 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S16',
    title: '슬립 차단 — 소스 끝 초과',
    description: 'A는 소스 60..80을 사용 중이므로 +5 슬립 시 소스 끝 85가 소스 길이 80을 넘는다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 60, sourceDuration: 80 },
      { id: 'B', start: 20, duration: 20, sourceStart: 0, sourceDuration: 60 },
    ],
    operations: [{ type: 'slip', clipId: 'A', delta: 5 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S17',
    title: '차단 — 존재하지 않는 클립',
    description: '대상 클립 Z가 타임라인에 없어 차단되고 타임라인은 그대로다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 10, sourceDuration: 80 },
    ],
    operations: [{ type: 'slip', clipId: 'Z', delta: 5 }],
    options: { minDuration: 5 },
  },
  {
    id: 'S18',
    title: '차단 — 알 수 없는 연산과 잘못된 델타',
    description: '지원하지 않는 연산 종류와 정수가 아닌 델타를 연속으로 시도하며, 두 연산 모두 차단되고 타임라인은 변하지 않는다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 10, sourceDuration: 80 },
    ],
    operations: [
      { type: 'extend', clipId: 'A', delta: 5 },
      { type: 'slip', clipId: 'A', delta: 1.5 },
    ],
    options: { minDuration: 5 },
  },
  {
    id: 'S19',
    title: '복합 시퀀스 — 적용·차단 혼합과 순차 상태',
    description: '리플 확장 → 롤 왼쪽 → 슬립 → 최소 길이 위반 리플 차단 → 마지막 클립 리플 확장 순으로 적용한다. 차단된 연산은 상태를 바꾸지 않는다.',
    clips: [
      { id: 'A', start: 0, duration: 30, sourceStart: 0, sourceDuration: 100 },
      { id: 'B', start: 30, duration: 20, sourceStart: 10, sourceDuration: 70 },
      { id: 'C', start: 60, duration: 20, sourceStart: 0, sourceDuration: 50 },
    ],
    operations: [
      { type: 'ripple', clipId: 'A', delta: 5 },
      { type: 'roll', clipId: 'A', delta: -3 },
      { type: 'slip', clipId: 'B', delta: 5 },
      { type: 'ripple', clipId: 'A', delta: -30 },
      { type: 'ripple', clipId: 'C', delta: 5 },
    ],
    options: { minDuration: 5 },
  },
  {
    id: 'S20',
    title: '변경 없음 — 델타 0 리플',
    description: '델타가 0이면 연산은 적용으로 처리되지만 타임라인 변화는 0이며 사유 코드는 변경없음이다.',
    clips: [
      { id: 'A', start: 0, duration: 20, sourceStart: 0, sourceDuration: 50 },
      { id: 'B', start: 20, duration: 20, sourceStart: 0, sourceDuration: 50 },
    ],
    operations: [{ type: 'ripple', clipId: 'A', delta: 0 }],
    options: { minDuration: 5 },
  },
];
