# FX02 LUT(.cube) 적용 완성 보고서

## 기준 / 범위

- 기준: 원격 `pixelwide/montacut` `origin/main` `2278317259ccc0a135c084e16a1a96ce909f9ec9`(FX01 레지스트리·MV01 포함) 위 단일 통합 커밋.
- 브랜치: `feat/monta-astra88-fx02` (main 병합·push 전 통합 후보, 독립 검수 게이트 통과 후 반영).
- 웨딩 파일(`src/modules/montacut-wedding*.mjs`, `WeddingBoard.svelte` 등) 수정 없음.
- 기존 누적 `REPORT.md`는 건드리지 않고 이 파일을 새로 작성함.

## 구현 내용

### 1. 표준 .cube 파서 / 구조화 오류

- `src/modules/lut-cube.mjs` (브라우저·Node 공용, Node 전용 import 없음)와
  `engine/crates/montacut-media/src/lut.rs`에 동일 규격 파서를 구현했다.
- `LUT_1D_SIZE` / `LUT_3D_SIZE`, `DOMAIN_MIN` / `DOMAIN_MAX`, `TITLE`, `#` 주석,
  BOM/CRLF를 처리한다. 1D/3D, 크기 17/33/64를 포함한 일반 규격을 지원한다.
- 3D는 R 최속(red-fastest) 순서와 trilinear 보간, 1D는 채널별 linear 보간을 사용한다.
- 빈 파일, UTF-8 오류, 크기 헤더 누락/혼용/범위 오류, 도메인 오류, 알 수 없는 헤더,
  행 형식/숫자 오류, 엔트리 개수 불일치는 `LutCubeError` / `LutCubeError { code, message, details }`
  구조화 오류로 거부한다. (`LUT_EMPTY_FILE`, `LUT_ENTRY_COUNT_MISMATCH`, `LUT_INVALID_DOMAIN` 등)

### 2. 비파괴 LUT 레이어 · 강도 · 자산 해시 잠금

- 기존 `lut` 비파괴 효과 레이어를 그대로 사용한다. 원본 클립/미디어는 수정하지 않는다.
- 파일을 적용할 때 `.cube` 원문(`params.cube`), SHA-256 자산 해시(`params.hash`),
  파일명(`params.file`), 강도(`params.strength` 0~1), 모드(`color`/`bw`), 규격 메타
  (`dimension`, `size`, `title`)를 레이어 params에 함께 저장한다. 따라서 프로젝트 JSON만으로
  결과가 고정되고 원본 `.cube` 파일이 바뀌거나 사라져도 프로젝트 결과는 변하지 않는다.
- 잠금 해시 불일치는 `LUT_LOCK_HASH_MISMATCH`로 거부한다.
- 미리보기(`desktop/src/decoder.rs` → `montacut_media::lut::apply_lut_params_to_rgb`)는
  잠금된 cube 원문을 직접 trilinear/linear 보간하고 강도를 원본과 선형 혼합한다.
- 출력(`engine/crates/montacut-media/src/effect_render.rs` → `render.rs`)은 잠금 cube의
  강도를 테이블에 baking한 content-addressed `.cube`를 `/tmp/montacut-lut/<hash>-s<0..1000>.cube`에
  물질화해 FFmpeg `lut3d=...:interp=trilinear`(3D) / `lut1d=...:interp=linear`(1D)로 적용한다.
  강도 0이면 필터를 생략하고, 1D/3D 모두 미리보기와 같은 매핑·강도를 사용한다.
- 기존 `params.file`만 있는 레거시 레이어도 계속 동작한다.

### 3. UI · 다국어

- `EffectsPanel.svelte`의 LUT 레이어 파라미터에 `.cube` 파일 선택(`type="file"`),
  강도 슬라이더(0~1, 0.01 step), 모드 선택, 잠금 상태/해시/규격 표시, 구조화 오류 표시를 추가했다.
- 파일 선택 시 브라우저에서 원문 바이트를 읽어 SHA-256 해시를 계산하고 프로젝트에 잠금 저장한다.
- `InspectorPanel.svelte`가 현재 언어를 `EffectsPanel`에 전달하고, LUT UI 문구는
  한국어(기본)·영어·일본어(`ko`/`en`/`ja`) 라벨을 사용한다.

### 4. API · MCP · 레시피 공통 호출

- 공용 실행기: `src/modules/lut-cube.mjs`의 `applyLutToClips`, `setLutStrength`,
  `runLutRecipe`, `applyLutParamsToRgb`, `lutLayerFilters`.
- 서버 공용 실행기(`desktop/src/server.rs`):
  - `GET /api/lut/state`
  - `POST /api/lut/apply` (및 `/api/lut/action`): `validate` / `apply` / `strength` 지원
  - `POST /api/lut/params` (및 `/api/lut/strength`)
  - `POST /api/lut/recipe`: `steps`/`actions` 배열을 동일 실행기로 순차 적용
  - MCP `POST /api/mcp/tools/call`의 `montacut.lut` 도구가 같은 실행기 호출
- `src/lib/editor/api.ts`에 `fetchLutState`, `postLutAction`, `postLutRecipe` 헬퍼를 추가했다.
- API/MCP/레시피 모두 파일 경로 또는 cube 원문을 받아 해시 잠금 후 동일한 `lut` 레이어를 만든다.
  잘못된 cube/강도는 HTTP 400 + 구조화 `code`로 반환한다.

### 5. 테스트용 LUT 샘플과 프레임 비교 증거

- `luts/fx02-warm-film-17.cube`: 따뜻한 필름 톤(그림자 리프트·R 상승·B 하강·S 커브).
- `luts/fx02-cool-17.cube`: 차가운 톤(R 하강·B 상승·쿨 섀도우).
- `scripts/fx02-lut-evidence.mjs`가 원본/적용 프레임 PNG와 `comparison.json`을 생성했다.
- `evidence/fx02-lut/`:
  - `frame-original.png`, `frame-warm-film.png`, `frame-warm-film-50.png`,
    `frame-cool.png`, `frame-cool-50.png`
  - `comparison.json`: 두 샘플 강도 1.0/0.5 및 1D 검증의 Node 미리보기 픽셀 계산 vs
    FFmpeg `lut3d`/`lut1d` 필터 출력 비교. 모든 케이스 `maxAbsDiff=1`(허용 2 이하),
    따뜻한 톤 R-B 증가, 차가운 톤 R-B 감소, 원본 파일 변경 후 잠금 결과 불변(`true`) 확인.
  - `api-smoke.json`: 헤드리스 서버에서 API·MCP·레시피·오류 응답 실측 기록.
  - `sensitive-scan.txt`: 변경 파일 민감정보 패턴 검사 0건.

## 검증 결과 (통합 커밋 기준)

- LUT 단위·FX01 호환 테스트(`tests/lut-cube.test.mjs`): 8/8 통과.
- 전체 Node 테스트: 7,049/7,049 통과 (`node --test "tests/**/*.test.mjs" "tests/**/*.test.js"`).
- Vitest: 29 files / 187 tests 통과.
- `npm run check`(svelte-check + tsc): 오류 0건, 기존 접근성·상태 경고 20건.
- `npm run build:web`: 성공.
- `npm run test:scripts`: 6,796/6,796 통과.
- Rust `engine` `cargo test --workspace --locked --offline`: 전체 통과 (신규 `lut::tests` 2건,
  `effect_render` 잠금 LUT·MV01/FX01 혼합 테스트, `tests/lut_render.rs` 실제 MP4 렌더-미리보기 검증 포함).
- Rust `desktop` `cargo test --locked --offline`: 전체 통과 (`server::tests` 포함).
- 헤드리스 API 스모크: validate/apply/params/state/MCP/recipe 200, 잘못된 cube/강도 400 구조화 코드 확인.
- 실앱 LUT MP4 출력·재생·미리보기/출력 일치·저장/종료/재개·원본 비파괴 증거: `evidence/fx02-lut/e2e.json` 및 `scripts/fx02-lut-e2e.mjs` (아래 통합 절 참조).
- 민감정보 스캔: 최종 커밋 32파일에서 0건(`evidence/fx02-lut/sensitive-scan.txt`).
- `npm run gate:selfcheck`: PASS (vitest=187, node=7049, commits=1/1, placeholder scan PASS).

## 제한 / 참고

- 기존 `EffectRecipe.color.lut` 문자열(레거시 색감 레시피 경로)은 호환성을 위해 유지했고,
  잠금·강도 적용 대상은 효과 스택의 `lut` 레이어다.
- 아래 아스트라88 통합 절에서 게이트 통과 후 `main`에 반영하는 절차를 기록한다.

## 아스트라88 FX01 통합 후 호환성·실앱 검증 (2026-12-27)

- 기준: 원격 `origin/main` `2278317259ccc0a135c084e16a1a96ce909f9ec9`(FX01 레지스트리·MV01 포함). FX02의 4개 커밋을 이 기준 위로 재정렬해 충돌을 해소하고 단일 통합 커밋으로 정리했다.
- FX01 공통 실행 경로 호환성:
  - `EffectsPanel.svelte`·`InspectorPanel.svelte`·`src/index.mjs` 충돌 해소: `registryEnabled`와 `language` prop, JSON 효과 레지스트리 UI와 LUT 파일/강도/잠금 UI 분기를 모두 유지했다.
  - MV01 `mvBeatPunch` 빈 이벤트 분기가 `Result` 반환형과 맞도록 `effect_render.rs`의 `return Ok(Vec::new())`로 수정하고, MV01 + 잠금 LUT + FX01 color 레이어가 같은 클립에서 함께 렌더 계획을 만드는 Rust 테스트를 추가했다.
  - FX01 통합 테스트의 잠금 LUT fixture를 실제 FX02 `lockLut()` 계약(원문 `cube`+SHA-256 `hash`+`strength`)으로 갱신해 레지스트리 적용·복사·병합·프로젝트 JSON 왕복 시 LUT 파라미터와 필터가 보존됨을 검증했다. LUT UI 테스트도 병합된 props를 확인하도록 갱신했다.
  - `engine/crates/montacut-media/tests/lut_render.rs`의 오래된 캐시 키 기대값(`-s750.cube`)을 exact strength bits 키(`s3fe8000000000000`)로 정정했다.
- 실앱 E2E 증거(맥2에서 headless desktop 서버로 직접 실행):
  - `scripts/fx02-lut-e2e.mjs` → `evidence/fx02-lut/e2e.json`, `actual-lut.mp4`, `actual-preview-frame15.png`, `actual-output-frame15.png`.
  - 실제 LUT 적용 MP4 출력(320x180·60f·30fps, h264+aac, 53,807 bytes), ffprobe `nb_read_frames=60`, 전체 ffmpeg 디코드 재생 성공, `replay_matches_run_a=true`.
  - 미리보기/출력 프레임 15 비교 `meanAbsDiff=17.3333`·`maxAbsDiff=18`(기존 verify-export 파이프라인 허용 24/40 이내). 웜 톤 방향성: 기준 R-B 0 → 미리보기 21, 출력 19. 기준선 미리보기/출력 자체 오차는 `meanAbsDiff=13`.
  - 외부 `.cube` 경로로 잠금 적용 후 원본 cube 파일 삭제, 프로젝트 저장(`generation=2`, `dirty=false`) → 서버 프로세스 종료 → 동일 store 디렉터리로 재개 후 LUT `hash`/`strength=0.75`/`cube` 132,777자 유지, FX01 color 레이어 `__fx01.instanceId` 유지, 원본 영상 SHA-256 불변.
- 최종 검증(통합 커밋 기준): Node 7,049/7,049, Vitest 187/187, `npm run check` 오류 0(경고 20), `npm run build:web` 성공, `npm run test:scripts` 6,796/6,796, `npm run gate:selfcheck` PASS(vitest=187 node=7049 commits=1/1 placeholder PASS), engine `cargo test --workspace --locked --offline` 전체 통과, desktop `cargo test --locked --offline` 전체 통과, 민감정보 0건.
- 참고: 위 E2E는 합성 단일 클립 기준이며, 기존 네이티브 미리보기 디코드와 yuv420p MP4 인코드/디코드 사이의 기준선 색 변환 오차는 허용 범위로 기록했다.
