# PT01 데이터 기반 타이틀 플레이트 — `wedding.title.classic.v1`

## 1. 설계 원칙 (독자 구현)

- **개념 참고만**: "프레임 번호 입력으로 화면이 결정되는 데이터 템플릿", "미리보기와 출력이 같은 계산 경로를 공유"라는 일반 원리만 참고했다. 외부 프레임워크의 코드·API 이름·컴포넌트 구조·명칭은 차용하지 않았고, 몬타컷 레시피 체계에 맞춰 `titleplate` 도메인과 자체 스키마를 새로 정의했다.
- **단일 계산 경로**: 화면 계산은 Rust 한 곳에서만 수행한다.
  `Frame Evaluator(montacut_media::title_plate::evaluate_title_plate_frame)`
  → `DrawList`
  → `Rasterizer(rasterize_title_plate_draw_list)`
  → `RGBA(render_title_plate_frame_rgba)`
- **미리보기·출력 동일 RGBA**: 데스크톱 미리보기 컴포지터(`desktop/src/decoder.rs`)와 FFmpeg 출력(`montacut-media/src/render.rs`)이 같은 `render_title_plate_frame_rgba()`를 호출한다. CSS 애니메이션·FFmpeg 표현식으로 이중 구현하지 않는다.
- **결정적 렌더링**: 입력은 `plate + frame + canvas + rational fps`뿐이다. 이전 프레임 상태·시스템 시간·난수에 의존하지 않는다. 활성 구간은 반열린 구간 `[startFrame, startFrame + durationFrames)`.
- **기본 비활성화**: 사이드카 `store_dir/title_plate_state.json`이 없거나 활성 플레이트가 없으면 `CompositorContext.title_plate_layer = None`이며 기존 미리보기·출력·웨딩 납품본은 바이트 수준으로 변하지 않는다.
- **기존 접점 최소화**: 명령 등록(`/api/titleplate/*`, MCP `montacut.titleplate`), 프로젝트 진입점(사이드카 로드/저장), 오버레이 합성(미리보기 컴포지터 + FFmpeg 선택 스테이지)만 건드린다. 기존 자막 렌더러·타임라인 구조·FFmpeg 파이프라인은 교체하지 않는다.
- **폰트**: 번들 `assets/fonts/NotoSerifKR-Medium.ttf` 절대 경로 바인딩. 해석 실패 시 오류(무음 대체 금지). `font_resolve::resolve_wedding_font_family("Noto Serif KR", os)`를 사용한다.
- **한국어 우선**:
  - 커플명 의미 단위 줄바꿈: 한 줄 폭(15% 세이프존)을 넘으면 신랑·신부 구분자(`·`, en `&`)를 최우선 분할점으로 사용해 신랑/신부를 각각 행으로 나누고, 한 사람 이름은 그 이름 자체가 단일 행 폭을 넘을 때만 추가 분할한다. 미리보기와 MP4 출력이 같은 Rust 래핑 계산을 공유한다.
  - 어절 단위 줄바꿈, 조사·어미 분리 방지(공백 토큰 보존), 한/일 금칙 처리(leading/trailing forbidden).
  - 자막·타이틀 세이프존 15%(ko), 대비 4.5:1 이상, 세로 9:16 최소 글자 크기(ko 36px, date 28px) 검증(날짜 글꼴 미달도 오류).
  - 한국어 문안 검수 훅(`hooks.copyReview`, checker `montacut.ko.copy_review.v1`)으로 번역투·AI 말투 후보를 입력 단계에서 경고.
  - 언어별 규칙은 데이터(`languagePacks`)로 분리되어 `language` 값 교체만으로 전환된다. 일본어는 금칙 목록과 세로쓰기 수요(`writingModes: ["horizontal","vertical"]`)를 데이터 계약에 포함한다.
- **차별화**:
  - AI 레시피 네이티브: `describe`(스키마 조회) · `validate` · `preview`(RGBA/DrawList 해시) · `hashes`를 API/MCP/레시피가 모두 호출한다.
  - 사운드 위치 정렬 연동 데이터 슬롯: `hooks.sync.beat`(bpm, offsetFrames, markers), `hooks.sync.lyrics`(syllables, highlight, language). PT01은 데이터 계약·검증까지, 구동은 후속.
  - 제작 상태 연결: `hooks.production`(cutState, approval, subtitleCopy, projectId)로 워크플로우 컷 상태·승인·자막 문안을 데이터로 받는다.

## 2. 스키마 (`montacut-titleplate/0.1.0`)

템플릿 1종: `wedding.title.classic.v1`.

- `fields`: `groomName`, `brideName`, `date` (필수, ≤80자, 제어문자 금지)
- `style`: `fontSizePx`(8..240), `color`(`#rrggbb`), `position{x,y}`(0..1 정규화, 블록 중심), `lineSpacingRatio`, `shadowAlpha`, `shadowBlurPx`, `shadowOffsetYPx`, `outlineWidthPx`, `outlineAlpha`, `outlineColor`
- `animation`: `startFrame`(0..1e9), `durationFrames`(1..1024), `fadeInFrames`, `fadeOutFrames`, `moveFromYPx`, `moveOutYPx`, `easing`(`linear`|`ease_out_quad`)
  - 페이드 인: `local < fadeIn` → `alpha = floor(local * 255 / fadeIn)`
  - 페이드 아웃: `local >= duration - fadeOut` → `alpha = floor((duration - local - 1) * 255 / fadeOut)`
  - 수직 이동: 페이드 인 구간에서 `moveFromYPx`에서 0으로 정수 마이크로 픽셀 이징, 페이드 아웃 구간에서 `moveOutYPx`로 이동
  - 예: 150프레임·fade 15/15 기준 프레임 0(alpha 0, dy 24), 7(119), 14(238), 15(255, dy 0), 134(255), 135(238), 142(119), 149(0), 150(비활성)
- `hooks`:
  - `copyReview`: `{enabled, checker, status: not_run|pending|approved|not_required, notes}`
  - `sync`: `{beat:{enabled,bpm,offsetFrames,markers[]}, lyrics:{enabled,language,highlight,syllables[{text,startFrame,endFrame}]}}`
  - `production`: `{cutState, approval, subtitleCopy, projectId}`
- `revision`: 수정마다 증가. `source`: `ui|api|mcp|recipe`

### 검증 규칙 (`validate`)
- 템플릿/언어/필수 필드/폰트 절대 바인딩/글리프 누락 0
- 세이프존: ko 15%, en 10%, ja 12% — 애니메이션 이동(페이드 인/아웃 포함) 전체 구간의 합집합 박스 기준
- 최소 글자 크기: landscape ko 24 / en 20 / ja 22, portrait ko 36 / en 30 / ja 34, portrait date ko 28 / en 22 / ja 24 (오류)
- 대비: WCAG ≥ 4.5 (기본 배경 `#000000` 가정 시 경고, `backgroundHex`로 실제 프레임 배경 지정 가능; 출력 렌더 시 유효 출력 캔버스로 재검증)
- 줄바꿈: ko `eojeol_keep_particle` + 커플명 구분자 우선 분할, en `word` + `&` 우선 분할, ja `kinsoku` + `·` 우선 분할
- 문안 검수 훅 경고, sync 슬롯 형식 검증

## 3. API · MCP · 레시피 계약

| 채널 | 진입점 | 비고 |
|---|---|---|
| API 상태 | `GET /api/titleplate/state` | 카탈로그·플레이트·활성 상태 |
| API 액션 | `POST /api/titleplate/action` | `list`, `describe`, `validate`, `create`, `update`, `remove`, `activate`, `preview`, `hashes`, `render`, `save`, `reopen` |
| API 레시피 | `POST /api/titleplate/recipe` | `{recipeId, steps:[{op, ...}]}` 순차 실행, 각 단계 결과 반환 |
| MCP | `POST /api/mcp/tools/call` `{name:"montacut.titleplate", arguments:{action,...}}` | API 액션과 동일 실행기 |
| UI | `src/components/editor/TitlePlateLibrary.svelte`, `TitlePlateInspector.svelte`, `src/lib/editor/titlePlateStore.svelte.ts` | 기존 3단 편집기 통합: 좌측 텍스트 탭 템플릿 목록·관리, 중앙 ViewerPanel 실영상+15% 세이프존+실시간 타이틀 미리보기, 우측 인스펙터 속성 편집(핵심 6개 컨트롤+접이식 고급 설정, 아이콘 액션, 짧은 한국어 상태 배지) |
| JS 모듈 | `src/modules/montacut-titleplate.mjs` | 스키마·검증·타이밍·레시피 순수 함수(UI/AI 작성용). 폭 추정 기반 검증은 작성 보조이며 저장·미리보기·출력의 권위 검증은 Rust `validate_title_plate` |

### `render` 액션
`{action:"render", outDir?, dualVerify?, verifyReplay?, exportSettings?, rangeStartFrame?, rangeEndFrame?}`.
활성 플레이트가 있으면 `/api/render/local`과 같은 `execute_local_render()` 경로를 사용하며, 출력 파이프라인은 활성 플레이트의 RGBA 프레임을 `render_title_plate_frame_rgba()`로 생성해 raw RGBA FFmpeg 입력으로 합성한다. 같은 디렉터리에 `<mp4>.titleplate.json` 사이드카(프레임별 `rgbaSha256`, `drawListHash`, `alpha`, `offsetYPx`)를 남겨 미리보기 해시와 대조할 수 있다.

## 4. 저장·재열기
- 사이드카: `store_dir/title_plate_state.json` (`montacut-titleplate-sidecar/0.1.0`, 원자적 rename). 프로젝트 JSON 옆에도 미러를 두어 새 store로 프로젝트 파일을 다시 열어도 타이틀 상태를 복원한다. 로드 시 활성 플레이트가 프로젝트 캔버스 검증을 통과하지 못하면 활성 포인터만 해제한다.
- `create/update/remove/activate`가 즉시 저장하고, `POST /api/project/save`도 사이드카를 저장한다.
- 서버 재시작/프로젝트 reopen 시 `ProjectHost`가 사이드카를 읽어 `CompositorContext.title_plate_layer`에 동기화한다.

## 5. PT01 완료 증거
`acceptance/verify-pt01-titleplate.mjs`가 headless 서버 + Chrome CDP로 다음을 기록한다.
- 3단 편집기 통합 UI 생성·수정 캡처, 한국어 긴 이름 의미 단위 줄바꿈 케이스 캡처(실영상 프레임+15% 세이프존+실시간 타이틀 미리보기 포함)
- 1920×1080 30fps 5초 MP4
- 프레임 0·7·14·15·75·134·135·142·149·150 미리보기↔MP4 대조(위치 오차 ≤1px, 시간 오차 0프레임, 타이틀 영역 SSIM ≥0.99)
- 동일 입력 RGBA 해시 일치(미리보기 ↔ 출력 파이프라인 사이드카)
- 저장·재실행·재출력 3회 동일
- 기능 비활성 시 기존 출력 동일
- API·MCP·레시피 각각 실제 생성 성공
