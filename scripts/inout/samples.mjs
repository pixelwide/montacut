// 합성 샘플 타임라인 (실제 미디어 파일 접근 없음)
// 모든 구간은 반개구간 [start, end): 시작 포함, 끝 제외.

function fullCoverTrack(type, id, totalFrames, extra = {}) {
  return {
    id,
    type,
    clips: [{ id: `${id}-1`, start: 0, end: totalFrames, ...extra }],
  };
}

export const SAMPLES = [
  {
    id: 'normal-inout',
    description: '정상 인/아웃: 모든 트랙이 구간을 정확히 덮는 통과 사례',
    fps: 30,
    totalFrames: 900,
    mode: 'inout',
    inFrame: 120,
    outFrame: 300,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      {
        id: 'v1',
        type: 'video',
        clips: [
          { id: 'v-1', start: 0, end: 450 },
          { id: 'v-2', start: 450, end: 900 },
        ],
      },
      {
        id: 'a1',
        type: 'audio',
        clips: [
          { id: 'a-1', start: 0, end: 450 },
          { id: 'a-2', start: 450, end: 900 },
        ],
      },
      {
        id: 's1',
        type: 'subtitle',
        clips: [{ id: 's-1', start: 120, end: 300 }],
      },
    ],
  },
  {
    id: 'inverted-inout',
    description: '인아웃 역전: 인 프레임이 아웃 프레임보다 큰 오류 사례',
    fps: 30,
    totalFrames: 900,
    mode: 'inout',
    inFrame: 420,
    outFrame: 300,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      fullCoverTrack('video', 'v1', 900),
      fullCoverTrack('audio', 'a1', 900),
      {
        id: 's1',
        type: 'subtitle',
        clips: [{ id: 's-1', start: 300, end: 420 }],
      },
    ],
  },
  {
    id: 'selection-partial-overlap',
    description: '선택 부분 겹침: 선택 클립이 인/아웃 구간에 일부만 포함되어 잘림',
    fps: 30,
    totalFrames: 1200,
    mode: 'selection',
    inFrame: 200,
    outFrame: 600,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: ['v-2'],
    tracks: [
      {
        id: 'v1',
        type: 'video',
        clips: [
          { id: 'v-1', start: 0, end: 300 },
          { id: 'v-2', start: 150, end: 500 },
          { id: 'v-3', start: 500, end: 900 },
          { id: 'v-4', start: 900, end: 1200 },
        ],
      },
      fullCoverTrack('audio', 'a1', 1200),
      {
        id: 's1',
        type: 'subtitle',
        clips: [{ id: 's-1', start: 200, end: 600 }],
      },
    ],
  },
  {
    id: 'empty-segment',
    description: '빈 구간: 내보내기 구간에 영상과 오디오가 비어 있는 경고 사례',
    fps: 30,
    totalFrames: 900,
    mode: 'inout',
    inFrame: 500,
    outFrame: 700,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      {
        id: 'v1',
        type: 'video',
        clips: [
          { id: 'v-1', start: 0, end: 400 },
          { id: 'v-2', start: 750, end: 900 },
        ],
      },
      {
        id: 'a1',
        type: 'audio',
        clips: [{ id: 'a-1', start: 0, end: 400 }],
      },
      {
        id: 's1',
        type: 'subtitle',
        clips: [{ id: 's-1', start: 500, end: 700 }],
      },
    ],
  },
  {
    id: 'handle-boundary-exceed',
    description: '핸들 경계 초과: 시작 핸들이 타임라인 앞 경계를 넘어 잘림',
    fps: 30,
    totalFrames: 600,
    mode: 'inout',
    inFrame: 20,
    outFrame: 100,
    handleFrames: 30,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      fullCoverTrack('video', 'v1', 600),
      fullCoverTrack('audio', 'a1', 600),
      fullCoverTrack('subtitle', 's1', 600),
    ],
  },
  {
    id: 'subtitle-misaligned',
    description: '자막 어긋남: 자막 클립이 내보내기 구간 앞뒤로 비어 있음',
    fps: 30,
    totalFrames: 900,
    mode: 'inout',
    inFrame: 120,
    outFrame: 300,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      fullCoverTrack('video', 'v1', 900),
      fullCoverTrack('audio', 'a1', 900),
      {
        id: 's1',
        type: 'subtitle',
        clips: [{ id: 's-1', start: 150, end: 260 }],
      },
    ],
  },
  {
    id: 'full-mode',
    description: '전체 모드: 인/아웃을 무시하고 타임라인 전체를 내보내는 통과 사례',
    fps: 24,
    totalFrames: 720,
    mode: 'full',
    inFrame: 100,
    outFrame: 200,
    handleFrames: 12,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      {
        id: 'v1',
        type: 'video',
        clips: [
          { id: 'v-1', start: 0, end: 360 },
          { id: 'v-2', start: 360, end: 720 },
        ],
      },
      fullCoverTrack('audio', 'a1', 720),
      fullCoverTrack('subtitle', 's1', 720),
    ],
  },
  {
    id: 'frame-boundary',
    description: '프레임 경계: 인접 클립과 반개구간 [100, 200) 경계 일관성 통과 사례',
    fps: 30,
    totalFrames: 300,
    mode: 'inout',
    inFrame: 100,
    outFrame: 200,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      {
        id: 'v1',
        type: 'video',
        clips: [
          { id: 'v-1', start: 0, end: 100 },
          { id: 'v-2', start: 100, end: 200 },
          { id: 'v-3', start: 200, end: 300 },
        ],
      },
      fullCoverTrack('audio', 'a1', 300),
      {
        id: 's1',
        type: 'subtitle',
        clips: [{ id: 's-1', start: 100, end: 200 }],
      },
    ],
  },
  {
    id: 'out-of-range',
    description: '범위 이탈: 아웃 프레임이 타임라인 길이를 초과하는 오류 사례',
    fps: 30,
    totalFrames: 500,
    mode: 'inout',
    inFrame: 100,
    outFrame: 700,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      fullCoverTrack('video', 'v1', 500),
      fullCoverTrack('audio', 'a1', 500),
      fullCoverTrack('subtitle', 's1', 500),
    ],
  },
  {
    id: 'silence-only',
    description: '무음 구간: 오디오 클립은 있으나 모두 무음 플래그인 경고 사례',
    fps: 30,
    totalFrames: 900,
    mode: 'inout',
    inFrame: 100,
    outFrame: 300,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      fullCoverTrack('video', 'v1', 900),
      fullCoverTrack('audio', 'a1', 900, { silent: true }),
      fullCoverTrack('subtitle', 's1', 900),
    ],
  },
  {
    id: 'no-selected-clips',
    description: '선택 클립 없음: 선택 모드에서 선택 목록이 비어 있는 오류 사례',
    fps: 30,
    totalFrames: 600,
    mode: 'selection',
    inFrame: 0,
    outFrame: 600,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      fullCoverTrack('video', 'v1', 600),
      fullCoverTrack('audio', 'a1', 600),
      fullCoverTrack('subtitle', 's1', 600),
    ],
  },
  {
    id: 'audio-misaligned',
    description: '오디오 어긋남: 오디오 클립이 구간 중간에 끊겨 비어 있음',
    fps: 30,
    totalFrames: 900,
    mode: 'inout',
    inFrame: 100,
    outFrame: 400,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      fullCoverTrack('video', 'v1', 900),
      {
        id: 'a1',
        type: 'audio',
        clips: [{ id: 'a-1', start: 0, end: 200 }],
      },
      fullCoverTrack('subtitle', 's1', 900),
    ],
  },
];

export const SAMPLE_IDS = Object.freeze(SAMPLES.map((s) => s.id));

export function getSample(id) {
  const sample = SAMPLES.find((s) => s.id === id);
  if (!sample) throw new Error(`알 수 없는 샘플 ID: ${id}`);
  return structuredClone(sample);
}
