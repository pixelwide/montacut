# 몬타컷 트랙 영역 선택 편집 보고서

- 작업: 맥2 / 브랜치 `feat/monta-range-select` / 기준 main `99b3680` (main 직접 수정·push 없음)
- 지시: "클립 편집 영역에서 선택을 트랙 영역에서도 가능하게 해야해. 마우스로 빠르게 선택영역을 골라서 편집가능해야한다."
- 작업 위치: `~/cb-work/monta-range-select`

## 1. 구현 내용

### 트랙 영역 마우스 구간 선택 + 하이라이트/프레임 표시
- 타임라인 각 트랙 하단에 구간 레일(`range-rail-<track_id>`)을 두고 좌우 드래그로 시간 구간을 선택한다. 눈금자(ruler) 드래그와 클립 위 `Shift`+드래그도 같은 구간 선택으로 동작하며, 일반 클립 클릭/이동·트림·롤 편집은 기존 그대로 유지된다.
- 선택 구간은 눈금자와 모든 트랙에 노란 하이라이트 밴드로 표시하고, 시작·끝 프레임(`F:start`, `F:end`)과 길이(`Nf · N.NNs`)를 함께 표시한다. 뷰어 배지에도 `구간 F:start–end`를 노출한다.
- 구간은 `SessionViewState.range_selection`(반열림 `[start,end)`)에 저장되고 `in_point`/`out_point`와 동기화된다. 원자적 `SessionViewIntent::SetRange`를 추가해 드래그·해제 시 중간 상태가 깨지지 않는다.
- 클립 선택(`selected_clip_ids`)과 구간 선택은 서로 독립적으로 공존한다.

### 선택 구간 편집
- 구간 툴바에서 **분할**(구간 경계에서 모든 트랙 클립 자르기), **삭제(갭)**, **리플 삭제**, **복사**, **붙여넣기**를 실행한다.
- **속도**(`SetClipSpeed`, 소스 범위/타임라인 길이 재계산, 리플 지원), **볼륨**(`SetClipAudioMix`), **투명도/변형**(`SetClipTransform`), **효과·필름 후처리**(스타일 레시피)를 구간 내 클립에 일괄 적용한다. 효과 레시피는 기존 `montacut-effect-recipes` 저장소와 렌더 요청에 그대로 연결된다.
- **구간 출력**: `export` 연산으로 `export_range`를 만들고 출력 모달에 선택 구간을 표시하며, `/api/render/local`의 `range_start_frame`/`range_end_frame`으로 구간만 잘라 실제 렌더한다.
- 구간 삭제는 전용 `ManualCommand::RangeDelete`로 처리해 갭 유지/리플 삭제 모두 기존 연속 VideoPrimary 불변식에 막히지 않게 했다.

### 키보드
- `I`/`O`: 기존 시작점/끝점 지정이 `range_selection`까지 갱신된다.
- `Esc`: 구간 선택을 먼저 해제한다(모달/드래그 취소보다 우선).
- `←/→`: 구간 전체 미세 이동(1f, `Shift`=5f), `Alt+←/→` 시작 경계, `Shift+←/→` 끝 경계 미세 조정.

### AI API / 레시피
- `POST /api/range/edit` 추가: `{ range: { start_frame, end_frame }, operations: [...] }`로 `split`/`delete`/`copy`/`paste`/`batch`/`export`를 순서대로 실행하고 `project`·`view_state`·`clipboard`·`effect_recipes`·`export_range`를 반환한다.
- 순수 오프라인 레시피 모듈 `src/modules/monta-range-select-edit.mjs`를 추가해 `src/index.mjs`(`rangeSelectEdit`)로 노출하고, UI 타입 헬퍼 `src/lib/editor/rangeSelection.ts`를 추가했다.
- 문서: `docs/RANGE-SELECT.md`(조작·레시피 스키마).

## 2. 실제 클립 검증 증거

테스트 소재는 `~/cb-work/mv-test-media/clips/part-167/`의 1920x1080·24fps·159f MP4 1개와 `master.wav`만 사용했다(임시 미디어 루트에 복사, 프로젝트 24fps·159f, 트랙 video_primary + audio_master).

### API/레시피 실동작 (headless 데스크톱 호스트 + 실제 클립/마스터 WAV)
| 단계 | 결과 |
|---|---|
| 초기 부트스트랩 | 클립 2개(`clp_real_video` [0,159), `clp_real_audio` [0,159)), Pre-Render Gate PASS |
| `SetRange` [20,120) / 해제 | `range_selection`·`in_point`·`out_point` 모두 20/120 설정, 해제 시 null |
| `copy` [20,60) | 클립보드 2클립(비디오+마스터 오디오), 각 40f |
| `paste` at 100 | `clp_range_*` 2클립이 [100,140)에 생성, 기존 클립은 [0,100)·[140,159)로 분할 |
| `split` [60,100) | 비디오·오디오 클립 모두 60f 경계에서 분할 |
| `delete` [60,100) gap | 구간 클립 제거, [60,100) 갭 유지 |
| `batch` [100,140) | 속도 0.5x(1/2), 볼륨 -600 milli-dB, 투명도 850000, 스타일 `필름` 0.8 → 클립 반영 + `effect_recipes` 2건 |
| `export` [100,140) | `export_range` 100..140 (40f) |
| `delete` [100,140) ripple | 구간 삭제 후 뒤 클립이 [140,159)→[100,119)로 당겨짐 |
| 프리뷰 PNG | 10f·110f 모두 PNG 200, 서로 다른 해시(2.63MB / 2.50MB) |
| 구간 실제 출력 | 640x360·24fps MP4 40프레임(1.666667s, 309,074 bytes), WAV 1.666667s(320,044 bytes), `ok=true`, 오류 0 |

### 실제 브라우저 UI 조작 (앱 일체형 UI + headless 호스트)
- 트랙 구간 레일을 마우스로 40px→120px 드래그: `timeline-range-selection` `start=20`, `end=60`, 요약 `F:20 → F:60 (40f · 1.67s)`, 시작/끝 라벨 `F:20`/`F:60`, 트랙 하이라이트 밴드 2개, 구간 툴바 표시 확인.
- 화살표 `→`: 구간 `21 → 61`로 1f 미세 이동 확인.
- `Esc`: 하이라이트/툴바 사라지고 힌트 표시 확인.
- `I` → 눈금자 클릭(60f) → `O`: 구간 `0 → 60` 생성, 뷰어 배지 `I:0 / O:60`·`구간 F:0–60` 확인.
- UI **분할** 클릭: `구간 편집 완료 (split · 2단계 · rev=2)`, 클립 4개 표시 확인.
- UI **복사** 클릭: `구간 복사 완료 (2클립)`, 붙여넣기 버튼 활성화 확인.

## 3. 테스트·게이트

- `npm run check`: **0 errors** (경고 10).
- `npx vitest run src`: **142 passed / 0 failed** (22 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,409 passed / 0 failed** (신규 `tests/monta-range-select-edit.test.mjs` 4건, `tests/range-select-ui.test.mjs` 2건 포함).
- `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **53 passed / 0 failed** (lib 36 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 테스트 통과, `htp_46cuts_readonly`는 별도 실행 **1/1 passed**.
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **12Gi** (≥6Gi).
