# 몬타컷 사운드 비주얼라이저 (p63)

사장님 지시(2026-12-24 08:31~08:35 KST): 기존 파이썬판 `FastSoundVisualizer`의
FFT 분석·주파수 밴드 진폭·투명 배경 이퀄라이저 바 WebM·바 개수/색상/피크 홀드
아이디어를 몬타컷 전용으로 재설계하고, 스타일·속도·편의성·편집 용이성(미리보기
마우스 이동·크기 조절)을 갖춘 킬러 기능으로 키운다.

## 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/fft-analysis.mjs` | p62 공통 FFT 분석 엔진. `spectrumBars()`(로그 간격 스펙트럼 바) 추가 — 비주얼라이저·비트검출·EQ가 같은 분석 캐시를 공유 |
| `src/modules/sound-visualizer.mjs` | 순수 모듈: 옵션/레시피 정규화, 스무딩·피크 홀드 시퀀스, 5개 스타일 캔버스/래스터 렌더러, 미리보기 rect 이동·리사이즈, 설정 저장, AI/API 레시피 |
| `src/components/editor/VisualizerPanel.svelte` | 인스펙터 마커 탭 내 비주얼라이저 설정 패널(스타일·바 개수·반응 속도·감도·발광·색상·피크 홀드·위치/크기·클립 생성) |
| `src/components/editor/ViewerPanel.svelte` | 미리보기 위 투명 캔버스 오버레이. 마우스 드래그로 위치 이동, 4개 모서리 핸들로 크기 조절, `비주얼` 토글 |
| `src/components/editor/EditorShell.svelte` | 미리보기 오디오(`/api/audio/preview_wav`)를 브라우저에서 디코드해 p62 `analyzeAudio`+`spectrumBars` 실행, 시퀀스 생성, 클립 생성 API 호출 |
| `src/components/editor/TimelineDom.svelte` | 타임라인 눈금자에 비트 틱·에너지 리본 표시 |
| `desktop/src/visualizer_host.rs` | Rust 엔진: p62 계약과 동일한 FFT(48k/2048/512/Hann, 30Hz~16kHz 로그 바), 스무딩·피크 홀드, RGBA 래스터라이즈, VP9 알파 WebM 인코딩 |
| `desktop/src/decoder.rs` | `video_overlay` 트랙의 알파 WebM을 libvpx-vp9로 RGBA 디코드해 프리뷰에 알파 합성 |
| `engine/crates/montacut-media/src/{recipe,render}.rs` | `RenderPlan.overlay_segments`로 MP4 출력에도 알파 WebM 오버레이 합성 |
| `desktop/src/server.rs` | `/api/visualizer/analyze`, `/api/visualizer/render`, `/api/visualizer/recipe` |

## 스타일·옵션

- 스타일: `bars`(이퀄라이저 바), `mirror`(중앙 미러 바), `waveform`(파형), `radial`(원형/타원 스펙트럼), `dots`(도트 매트릭스)
- 바 개수 4~256(UI 8~128, 기본 48), 반응 속도 0.1~4×, 감도 0.1~4×, 발광 0~1
- 피크 홀드 on/off + 홀드 시간 0~3000ms(기본 700ms)
- 주/보조/피크 색상, 투명도 0.05~1
- 위치·크기 `rect {x,y,w,h}` 0..1 정규화 — 미리보기에서 직접 드래그/리사이즈하거나 패널 슬라이더로 수치 조절
- 설정은 `localStorage` 키 `montacut-sound-visualizer`에 저장

## 동작

1. **미리보기 표시**: 프로젝트 오디오 믹스 WAV를 브라우저에서 디코드 → p62 `analyzeAudio` → `spectrumBars` → `buildVisualizerSequence`(출력 fps) → 재생 위치의 프레임을 투명 캔버스에 렌더.
2. **타임라인 비트·에너지 비주얼**: 같은 시퀀스의 에너지 값과 `detectBeats` 비트 시각을 타임라인 눈금자에 리본/틱으로 표시.
3. **투명 클립 생성**: `/api/visualizer/render`가 Rust 엔진에서 같은 계약으로 프레임을 래스터화하고 VP9 알파(`yuva420p`, `alpha_mode=1`) WebM을 생성. 미디어로 가져와 `video_overlay` 트랙에 클립으로 배치한다(실행 취소 가능).
4. **프리뷰/출력 합성**: 프리뷰는 RGBA 알파 합성, MP4 출력은 `overlay_segments` 필터 체인으로 합성한다. 생성된 클립이 재생 중이면 미리보기 라이브 캔버스는 편집용 외곽선만 표시한다.
5. **AI 자율 편집**: 아래 레시피 JSON으로 API 호출만으로 클립 생성·타임라인 배치가 가능하다.

## API 레시피

`POST /api/visualizer/render` (별칭 `POST /api/visualizer/recipe`)

```json
{
  "kind": "montacut.sound-visualizer",
  "version": 1,
  "asset_id": "ast_stage",
  "style": "radial",
  "options": {
    "style": "radial",
    "barCount": 64,
    "reactionSpeed": 1.5,
    "sensitivity": 1.2,
    "peakHold": true,
    "peakHoldMs": 500,
    "primaryColor": "#00f5d4",
    "secondaryColor": "#ff4fd8",
    "peakColor": "#ffffff",
    "glow": 0.7,
    "rect": { "x": 0.26, "y": 0.52, "w": 0.48, "h": 0.42 }
  },
  "timeline_start_frame": 0,
  "duration_sec": 3,
  "width": 640,
  "height": 360,
  "fps": 30,
  "add_to_timeline": true
}
```

응답에는 `clip_id`, `new_asset_id`, `track_id`, `rel_path`, `webm_sha256`, `webm_bytes`,
`width/height/fps/frame_count`, `analysis_ms/render_ms/encode_ms/total_ms`,
`bpm/beat_count/shares`, `project/view_state/hashes`가 포함된다. `add_to_timeline:false`면
파일 생성만 하고 프로젝트는 바꾸지 않는다. `multi_mouse` 옵션도 그대로 전달된다.

`POST /api/visualizer/analyze`는 같은 p62 계약의 분석 요약(BPM·비트 수·프레임 수·대역 비율·타이밍)을
반환한다.

## 검증

- 순수 모듈: `tests/sound-visualizer.test.mjs` (스펙트럼 분리, 스무딩/피크 홀드, 5개 스타일 투명 래스터, rect 이동/리사이즈, 레시피)
- UI 배선: `tests/monta-visualizer-ui.test.mjs`
- Rust 단위: `desktop/src/visualizer_host.rs` (`cargo test --lib visualizer_host`)
- 실앱 전후 캡처·API/출력 실측: `evidence/monta-visualizer/verify.mjs`, `verify.json`
- 스타일 5종 컨택트 시트: `evidence/monta-visualizer/styles-preview.mjs`, `styles-contact-sheet.png`
