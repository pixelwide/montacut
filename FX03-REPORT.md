# FX03 기본 연산 P0-A (색·질감) 보고서

## 기준 / 범위

- 카탈로그 정본: 작업 폴더 `effect-primitive-catalog-20261227.md` P0 1~5(색·질감) 범위.
- 기준: 최초 구현은 `facb791` 기준, 통합 후보는 원격 main `bc7b0a2` 위 단일 커밋 (아래 통합 절 참조).
- 웨딩 파일(`src/modules/montacut-wedding*.mjs`, `WeddingBoard.svelte` 등) 수정 없음.
- 기존 누적 `REPORT.md`는 건드리지 않고 이 파일을 새로 작성함.

## 구현 내용

### 1. grain 확장 (size·roughness·luma/chroma 분리 + 시드 고정)

- `src/modules/fx03-primitives.mjs`에 grain 스키마(강도·크기·거칠기·휘도/색도 비율·시드)를 정의하고
  `effect-stack.mjs`의 grain 레이어에 연결했다.
- 확장 파라미터가 있는 grain은 `geq` 픽셀 식으로 결정적 난수를 생성한다. 시드·프레임·픽셀 좌표·크기 셀·
  거칠기·휘도/색도 비율이 모두 식에 반영되며, 같은 시드·프레임은 같은 결과를 재현한다.
- 시드는 레이어 `params.seed`에 저장되고 JSON 왕복 후에도 유지된다. FX01 레지스트리 인스턴스 시드는
  grain 레이어 `params.seed`로 주입되어 레지스트리 경로에서도 동일하게 재현된다.
- 기존 strength만 있는 레이어는 기존 `noise=alls=...:allf=t` 경로를 유지해 호환성을 보존했다.

### 2. lift/gamma/gain + curves 제어점

- `liftGammaGain` 레이어: R/G/B별 lift·gamma·gain(스칼라·배열 별칭 지원)을 `colorbalance` shadows/midtones/highlights로
  컴파일하고, 미리보기 Rust는 FFmpeg `get_component` 공식을 그대로 포팅해 픽셀 단위로 같은 결과를 낸다.
- `curves` 레이어: master/red/green/blue 제어점(0..1)을 `curves=...:interp=pchip`로 컴파일하고,
  미리보기 Rust는 FFmpeg `interpolate_pchip` 알고리즘을 포팅한 256-entry LUT로 같은 변환을 수행한다.

### 3. halation 할레이션 · 4. glow 글로우

- 두 연산 모두 `threshold`·`radius`·`strength`(+ halation `color`) 파라미터를 갖는다.
- 출력은 `format=gbrp`에서 밝은 영역 추출(`lutrgb`) → `gblur` → `blend=all_mode=screen` 합성으로
  다중 입력 필터 프래그먼트를 생성한다. `render.rs`가 클립별 복합 필터 프래그먼트를 필터그래프에 연결한다.
- 미리보기 Rust는 밝기 임계값 추출, FFmpeg `gblur` IIR 가우시안(2패스·postscale 결합), screen 합성 공식을
  동일하게 구현해 프레임 비교 테스트에서 FFmpeg 출력과 일치함을 검증했다.

### 5. vignette 확장 (midpoint·roundness·feather)

- `vignette` 레이어에 `amount`·`midpoint`·`roundness`·`feather` 스키마를 추가했다.
- 확장 파라미터가 있으면 `geq` 공간 식으로 거리 차수(roundness)·내부 반경(midpoint)·페더 전이(feather)를
  계산하고, 미리보기 Rust가 같은 식을 수행한다. 기존 `angle`만 있는 레이어는 `vignette=angle=...` 경로를 유지한다.

### 6. 파라미터 스키마 · 다국어 · UI · 레지스트리

- `FX03_PRIMITIVE_SCHEMAS`에 6개 연산의 범위·기본값·step·ko/en/ja 라벨을 정의했고, `src/index.mjs`에
  `fx03Primitives` 네임스페이스로 공개했다.
- `EffectsPanel.svelte`가 스키마 기반으로 숫자·정수·컬러·커브 제어점 입력을 렌더링하며 한국어/영어/일본어
  라벨을 현재 언어에 맞춰 표시한다. `data-testid="fx03-param-<layer>-<param>"`를 제공한다.
- FX01 레지스트리에 grain/lift-gamma-gain/curves/halation/glow/vignette 내장 정의를 등록하고,
  레지스트리 스키마에 `points`·`color` 타입 검증을 추가했다.

### 7. 미리보기 · 출력 일치 (FFmpeg/Rust)

- `engine/crates/montacut-media/src/fx03.rs`에 미리보기/테스트 공용 픽셀 구현을 추가하고
  `desktop/src/decoder.rs` 미리보기 효과 스택에서 호출한다.
- `effect_render.rs`와 `effect-stack.mjs`가 같은 파라미터에서 같은 FFmpeg 필터 문자열을 생성한다.
- `tests/fx03_primitives.rs`가 연산별로 FFmpeg 필터 출력 프레임과 Rust 미리보기 프레임을 비교한다:
  - lift/gamma/gain: max diff ≤ 3, mean ≤ 1.0
  - curves: max diff ≤ 2, mean ≤ 0.8
  - halation/glow: max diff ≤ 8, mean ≤ 1.5
  - vignette 확장: max diff ≤ 2, mean ≤ 0.8
  - grain 확장: max diff ≤ 2, mean ≤ 0.5, 같은 시드·프레임 재현 및 다른 시드/프레임 변화 확인
  - 6개 연산을 모두 넣은 복합 스택을 실제 `render_project_local_with_effects`로 MP4 렌더해 기준선 대비 변화 확인
- `desktop/src/decoder.rs` 단위 테스트에서 6개 연산 미리보기의 결정성과 grain 시드·프레임 재현을 확인했다.

## 검증 결과

- Node 단위/전수 테스트: **7,059/7,059 통과** (`node --test "tests/**/*.test.mjs" "tests/**/*.test.js"`),
  신규 `tests/fx03-primitives.test.mjs` 8/8 포함.
- Vitest: **29 files / 187 tests 통과**.
- `npm run check`(svelte-check + tsc): **오류 0건**, 기존 경고 20건.
- `npm run build:web`: **성공**.
- Rust `montacut-media` 단위 테스트: **66/66 통과** (신규 FX03 필터 계획 테스트 포함).
- Rust `montacut-media` FX03 프레임 비교 통합 테스트: **6/6 통과**.
- Rust engine workspace 전체 테스트: **전부 통과** (property_10k, exchange, 렌더 통합 포함).
- Rust `desktop` lib 테스트: **180/180 통과** (신규 미리보기 FX03 테스트 포함).
- 테스트 환경 참고: 외장 볼륨 여유 부족과 번들 폰트 경로 때문에
  `MONTACUT_RUNTIME_CACHE`, `MONTACUT_U05_CACHE`, `MONTACUT_WEDDING_FONT_DIR`를 임시 경로/저장소 폰트로 지정해 실행했다.
  코드 변경은 아님.
- 민감정보 스캔: 변경 파일 전체 **0건** (통합 후보 기준 재스캔 결과는 아래 통합 절 참조).
- `npm run gate:selfcheck`: **PASS** (vitest=187, node=7059, commits=1/1, placeholder scan PASS).

## 제한 / 참고

- 실제 앱 화면 캡처 기반의 웨딩 대표 룩 게이트는 이 작업 범위에서 수행하지 않았고, 프레임 비교·렌더 통합 테스트로
  미리보기/출력 일치를 검증했다.
- grain 확장은 결정적 픽셀 식(`geq`)을 사용해 시드·크기·거칠기·휘도/색도 분리를 정확히 재현한다.
  기존 strength-only grain은 빠른 `noise` 필터 경로를 유지한다.
- `main` 병합과 `push`는 수행하지 않았다.

## 병합차단 중요 2건 수정 (2026-12-28, 9c2654b 위 후속 커밋)

Luna 최종 분리 검수(2026-12-28 00:04)의 중요 지적 2건을 해소했다. 경미 항목(clamp, 0크기/0강도
프리뷰·출력 parity)은 변경하지 않았고 기존 테스트도 그대로 통과한다.

### 1. 기본값 경로 불일치 해소 — 단일 정본

- **정본값**: grain `seed` = **1**, vignette `amount` = **0.5**.
  - grain `seed=1`: FX03 이전부터 직접 추가 레이어 템플릿이 사용하던 기본값이며 기존 프로젝트·직접 추가
    동작을 보존한다. schema(`0`)와 레지스트리(`0`)가 어긋나 있던 것을 정본 `1`로 맞췄다.
  - vignette `amount=0.5`: 직접 추가 템플릿, FX03 스키마, 미리보기/출력 렌더 기본값이 모두 `0.5`이고
    레지스트리 내장 정의만 `0.45`로 어긋나 있었으므로 `0.5`를 정본으로 삼았다. 기존 저장된 명시적
    `0.45`는 덮지 않고 보존한다.
- **단일 정본 구현**:
  - `src/modules/fx03-primitives.mjs`: `FX03_PRIMITIVE_SCHEMAS`를 유일한 기본값 정본으로 두고
    `fx03DefaultParams()`를 추가했다. grain seed 기본값을 `1`로 수정했다.
  - `src/modules/effect-stack.mjs`: FX03 6개 `EFFECT_TEMPLATES` 파라미터를 `fx03DefaultParams()`로
    생성하고, 필터 기본값도 schema 상수를 사용한다.
  - `src/modules/effect-registry.mjs`: FX03 내장 정의 파라미터 전체를 `fx03RegistryParameters()`로
    schema에서 파생한다. grain seed는 `1`, vignette amount는 `0.5`가 된다.
  - seed 우선순위: **명시한 레이어/레지스트리 파라미터 값(0 포함) → 생략 시 유효한 FX01 인스턴스 시드
    → 기본값 1**. JS 필터(`layerSeed`), 레지스트리(`providedParameters` 보존), Rust
    (`effect_render.rs::layer_seed`), UI(`EffectsPanel.svelte`)에 동일하게 적용했다. FX01 인스턴스 시드
    `0`은 기존 계약대로 미지정으로 보고 기본값 `1`을 쓰며, 비영 시드는 생략 파라미터에만 적용한다.
  - `src/components/editor/EffectsPanel.svelte`: 등록 효과 추가 시 `seed: 0` 고정 전달을 제거하고,
    seed UI fallback도 공유 schema 기본값을 사용한다.
  - `engine/crates/montacut-media/src/effect_render.rs`: grain seed 생략 기본값 `1`, vignette amount
    기본값 `0.5`(기존과 동일)로 JS 정본과 일치시켰다.
- **해소 테스트**:
  - `tests/fx03-primitives.test.mjs`
    - `FX03 defaults are identical across schema, templates, registry, and recipe/API paths`
    - `FX03 grain seed priority keeps explicit values and FX01 instance seeds distinct`
    - `FX03 vignette amount defaults to 0.5 and preserves explicit 0.45 across paths`
  - `engine/crates/montacut-media/src/effect_render.rs` 단위 테스트
    - `fx03_grain_seed_and_vignette_defaults_match_shared_schema`

### 2. 커브 정밀도 손실 해소

- **원인**: export 필터 문자열이 좌표를 소수점 4자리(`effect_render.rs:curve_points_string`)로,
  편집 UI 표시가 3자리(`EffectsPanel.svelte:pointsText`의 `toFixed(3)`)로, JS 필터도 4자리
  (`effect-stack.mjs`의 `fx4`)로 반올림해 미세 제어점이 재편집·렌더에서 달라질 수 있었다.
- **수정**:
  - `engine/crates/montacut-media/src/effect_render.rs`: `curve_coord_string()`으로 f64의 왕복 보존
    십진 표현을 사용(지수 표기 없음)하도록 변경.
  - `src/modules/fx03-primitives.mjs`: `formatCurveCoord()` 추가(지수 표기도 일반 십진으로 전개).
  - `src/modules/effect-stack.mjs`: `curvePointsString()`이 `formatCurveCoord()`를 사용.
  - `src/components/editor/EffectsPanel.svelte`: `pointsText()`의 `toFixed(3)` 제거, `formatCurveCoord()` 사용.
- **해소 테스트**:
  - `tests/fx03-primitives.test.mjs`
    - `FX03 micro curve points preserve precision across UI text, JSON, and filter roundtrips`
    - 기존 `FX03 lift/gamma/gain and curves filters carry control values deterministically` 출력 규칙 갱신
  - `engine/crates/montacut-media/src/effect_render.rs` 단위 테스트
    - `fx03_curve_filter_preserves_micro_point_precision`
  - `engine/crates/montacut-media/tests/fx03_primitives.rs` 프레임 비교 테스트
    - `fx03_curves_micro_points_preserve_precision_and_parity` (미세 점 필터 문자열 보존 + FFmpeg 출력 vs
      Rust 미리보기 max diff ≤ 2, mean ≤ 0.8)

### 수정 파일

- `src/modules/fx03-primitives.mjs`
- `src/modules/effect-stack.mjs`
- `src/modules/effect-registry.mjs`
- `src/components/editor/EffectsPanel.svelte`
- `engine/crates/montacut-media/src/effect_render.rs`
- `engine/crates/montacut-media/tests/fx03_primitives.rs`
- `tests/fx03-primitives.test.mjs`
- `FX03-REPORT.md`

### 전수 검증 결과 (실행 원본 로그)

- Node 전수 테스트: **7,063/7,063 통과** (`node --test "tests/**/*.test.mjs" "tests/**/*.test.js"`)
- Vitest: **29 files / 187 tests 통과**
- `npm run check`: **오류 0건**, 기존 경고 20건
- `npm run build:web`: **성공**
- Rust engine workspace 전체 테스트: **전부 통과** (property_10k, exchange, 렌더 통합 포함)
- Rust `montacut-media` 단위 테스트: **68/68 통과** (신규 기본값·미세 커브 테스트 포함)
- Rust FX03 프레임 비교 통합 테스트: **7/7 통과** (기존 6개 + 미세 커브 parity 1개)
- Rust `desktop` lib 테스트: **180/180 통과** (`--locked`, `desktop/Cargo.lock` 변경 없음)
- 테스트 환경 참고: 로컬 Cargo target(`.build-cache/cargo-target`)과
  임시 캐시를 사용했고, homebrew PATH,
  `MONTACUT_WEDDING_FONT_DIR=<repo>/assets/fonts`를 지정했다. 코드 변경은 아님.
- `npm run gate:selfcheck`:
  - 수정 작업 트리(커밋 전, HEAD=9c2654b): **PASS** (`commits=1/1`, placeholder scan PASS)
  - 후속 수정 커밋 포함 최종 HEAD: **batch limit만 `commits=2/1`로 FAIL** (요구사항대로 9c2654b 위에
    새 커밋을 쌓아 생기는 카운트이며 테스트 수·placeholder scan 등 나머지 항목은 PASS)
- 민감정보 스캔: 변경 파일 전체 **0건**

## 통합 후보 (2026-12-28, 아스트라97 P99)

- FX03 체인(9c2654b→63fc9ef→a94175f)을 원격 main `bc7b0a2` 위로 리베이스한 뒤
  단일 후보 커밋으로 squash했다. 공통 변경 파일 0개라 충돌은 없었다.
  squash로 중간 커밋의 로컬 경로가 병합 이력에 남지 않으며, 민감정보 스캔
  요약 파일은 후보에서 제거했다.
- GPT Luna 분리검수 1차 NO-GO(치명0·중요4·경미1) 처리:
  1. 두 점 커브: 발행 필터는 `curves=...:interp=pchip`이며 FFmpeg pchip은
     두 점 커브를 구간 밖으로 외삽한다(실측 master `0.25/0.2 0.75/0.8` →
     0→0, 63→50, 192→204, 255→255. natural 보간만 끝값으로 채운다).
     미리보기는 원래 외삽으로 pchip과 일치했고, 내부 두 점 parity 테스트
     (`fx03_curves_two_interior_points_match_ffmpeg_pchip`)로 고정했다.
  2. 그레인 기본값: preset이 없으면 스키마 기본 강도 0.2를 JS 필터·Rust
     출력·데스크톱 미리보기 세 경로 모두 적용한다. 명시 preset
     (off/subtle/editorial)은 기존 동작을 유지한다. JS·Rust 테스트로 고정.
  3. 로컬 경로·evidence 경로: squash 단일 커밋 + 스캔 요약 파일 제거 +
     보고서 경로 참조 제거로 해소.
  4. 민감정보 스캔: 통합 후보 변경 파일 16개와 단일 커밋 이력 전체를
     재스캔해 개인 계정명·개인 메일·절대 로컬 경로·비밀 패턴 **0건**
     (작성자·커미터는 pixelwide noreply).
- 통합본 전수 검증 (2026-12-28 재실행, 위 역사 수치 대체):
  - `npm run check`: 오류 0건, 기존 경고 20건
  - `npm run build:web`: 성공
  - Vitest: 29 files / 191 tests 통과
  - Node 전수: 7,064/7,064 통과 (신규 그레인 기본값 테스트 포함)
  - `npm run test:scripts`: 6,796/6,796 통과
  - Rust engine workspace (`--locked`): 285 통과, 0 실패
    (FX03 프레임 비교 8/8, 내부 두 점 커브 parity 포함)
  - Rust desktop (`--locked`): 217 통과, 0 실패
- 대표 필름 룩 실앱 검증(통합본 바이너리, 6연산 커브 포함):
  미리보기 변화량 25.1883, MP4 변화량 24.8257, 미리보기↔MP4 프레임
  meanAbsDiff 9.7262/max 32(무효과 기준선 8.9065/26), MP4 60프레임 전체
  디코드·재생 일치, 저장/재개 파라미터 동일·재출력 MP4 해시 동일.
