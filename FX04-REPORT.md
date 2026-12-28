# FX04 기본 연산 P0-B (오래된 TV·시간) 보고서

## 기준 / 범위

- 카탈로그 정본: 작업 폴더 `effect-primitive-catalog-20261227.md` P0 6~10(오래된 TV·시간) 범위.
- 기준: 원격 `pixelwide/montacut` `origin/main` 최신 `fbd3171`에서 격리 worktree 생성.
- 브랜치: `feat/monta-fx04-p0b` (main 병합·push 없음).
- 웨딩 파일(`src/modules/montacut-wedding*.mjs`, `WeddingBoard.svelte` 등) 수정 없음.
- 기존 누적 `REPORT.md`는 건드리지 않고 이 파일을 새로 작성함.

## 구현 내용

### 1. scanlines 스캔라인

- `src/modules/fx04-primitives.mjs`에 `spacing`(2~16, 기본 4)·`darkness`(0~1, 기본 0.35)·
  `softness`(0~1, 기본 0.25) 스키마를 정의했다.
- 출력은 `geq` 공간 식으로 행 거리(`mod(Y, spacing)`) 기반 마스크를 계산해 R/G/B를 같은 비율로
  어둡게 한다. `softness`가 클수록 선 가장자리 전이가 부드러워진다.
- 미리보기 Rust(`fx04::apply_scanlines_rgb`)가 같은 식을 픽셀 단위로 수행한다.

### 2. rgbShift RGB 시프트

- `redX/redY/greenX/greenY/blueX/blueY`(-50~50, 정수, 기본값 각 2/0/0/0/-2/0)를 정의했다.
- 출력은 `rgbashift=...:edge=smear`이며, 미리보기 Rust는 채널별 좌표를 경계 클램프(smear)해
  같은 시프트 결과를 낸다. 모든 오프셋이 0이면 필터를 생략한다.

### 3. colorBleed 색번짐

- `blur`(0~12, 기본 4)·`delay`(-24~24, 정수, 기본 2)를 정의했다.
- 밝기(루마)는 원본 그대로 두고 채널별 색차(channel-luma)만 수평 삼각 커널로 흐리게 하며
  `delay`만큼 지연시켜 합성한다. 출력은 `geq` 공간 식으로 생성하고, 미리보기 Rust가 동일한
  가중 합·클램프·절단 규칙을 수행한다. `blur=0`·`delay=0`이면 필터를 생략한다.

### 4. brightnessFlicker 밝기 흔들림 + 5. jitter 지터 (시드 기반 시간 표현식 공통 기반)

- 공통 기반: `fx04SeededPhase`·`fx04TemporalValue`·`fx04TemporalValueExpr`를 JS에,
  `fx04::seeded_phase`·`fx04::temporal_value`를 Rust에 두어 레이어 시드·연산 위상 ID·프레임(`N`)·
  주파수·fps로 결정적 시간 값을 만든다. 같은 시드·프레임은 항상 같은 결과를 재현하고,
  다른 시드/프레임은 값을 바꾼다. 주파수는 Hz 기준이며 fps 미지정 시 30fps를 쓴다.
- `brightnessFlicker`: `amount`(0~1, 기본 0.15)·`frequency`(0.1~30, 기본 4)·`waveform`
  (enum: `sine`/`square`/`random`, 기본 `sine`)·`seed`(0~0xffffffff, 기본 1).
  출력은 `geq` 밝기 배율 식(`1+amount*temporal(N)`), 미리보기 Rust가 같은 값을 계산한다.
- `jitter`: `amplitudeX`(0~50, 기본 4)·`amplitudeY`(0~50, 기본 3)·`frequency`(0.1~30, 기본 4)·
  `seed`(0~0xffffffff, 기본 1). 출력은 `geq` 좌표 샘플링 식으로 정수 픽셀 오프셋을 계산하고
  경계는 클램프(smear)한다. 미리보기 Rust가 같은 오프셋·샘플링을 수행한다.
- 시드 우선순위는 명시한 레이어/레지스트리 파라미터 값(0 포함) → 생략 시 유효한 FX01 인스턴스
  시드 → 기본값 1이며, FX04 레지스트리 정의의 `brightnessFlicker`·`jitter`에도 동일하게 적용했다.

### 6. pixelate 픽셀화

- `blockSize`(1~64, 정수, 기본 8)를 정의했다.
- 출력은 `pixelize=w=..:h=..:mode=avg`이며, 미리보기 Rust는 각 블록의 실제 픽셀 수로 정수 평균을
  내고(경계의 잘린 블록 포함) 같은 결과를 낸다. `blockSize=1`이면 필터를 생략한다.

### 7. 파라미터 스키마 · 다국어 · UI · 레지스트리 · API

- `FX04_PRIMITIVE_SCHEMAS`에 6개 연산의 범위·기본값·step·ko/en/ja 라벨과 파형 enum 선택지를 정의했고,
  `src/index.mjs`에 `fx04Primitives` 네임스페이스로 공개했다.
- `EffectsPanel.svelte`가 FX03/FX04 스키마를 공통으로 읽어 숫자·정수·enum 입력을 렌더링하며
  한국어/영어/일본어 라벨과 기존 `data-testid`를 유지한다.
- FX01 레지스트리에 6개 내장 정의(`montacut.primitive.scanlines`, `rgb-shift`, `color-bleed`,
  `brightness-flicker`, `jitter`, `pixelate`)를 등록하고 enum 파라미터 검증을 지원했다.
- `effect-stack.mjs`·`effect_render.rs`가 같은 파라미터에서 같은 FFmpeg 필터 문자열을 생성한다.

## 검증 결과

- Node 단위/전수 테스트: **7,080/7,080 통과** (`node --test "tests/**/*.test.mjs" "tests/**/*.test.js"`),
  신규 `tests/fx04-primitives.test.mjs` 8/8 포함.
- Vitest: **29 files / 192 tests 통과**.
- `npm run check`(svelte-check + tsc): **오류 0건** (기존 경고 24건).
- `npm run build:web`: **성공**.
- Rust `montacut-media` 단위 테스트: **70/70 통과** (신규 FX04 필터·기본값·시드 우선순위 테스트 포함).
- Rust `montacut-media` FX04 프레임 비교 통합 테스트: **7/7 통과**
  - scanlines: max diff ≤ 2, mean ≤ 0.8
  - rgbShift: max diff ≤ 2, mean ≤ 0.8
  - colorBleed: 기본/최대 blur·delay 모두 max diff ≤ 2, mean ≤ 0.8
  - brightnessFlicker: sine/square/random 파형 프레임별 max diff ≤ 2, mean ≤ 0.8,
    같은 시드·프레임 재현 및 다른 시드/프레임 변화 확인
  - jitter: 프레임별 max diff ≤ 2, mean ≤ 0.8, 같은 시드·프레임 재현 및 다른 시드/프레임 변화 확인
  - pixelate: max diff ≤ 1, mean ≤ 0.5
  - 6개 연산을 모두 넣은 복합 스택을 실제 `render_project_local_with_effects`로 MP4 렌더해 기준선 대비 변화 확인
- Rust engine workspace 전체 테스트(`--locked`): **294 통과, 0 실패** (property_10k·exchange·렌더 통합 포함).
- Rust `desktop` lib 테스트(`--locked`): **183/183 통과**
  (신규 `preview_fx04_primitives_are_deterministic_and_seeded` 포함).
- 테스트 환경 참고: 외부 볼륨 여유 부족으로 `MONTACUT_U05_CACHE`·`MONTACUT_RUNTIME_CACHE`를
  작업용 임시 캐시 경로로 지정해 실행했다. 코드 변경은 아님.
- `npm run gate:selfcheck`: **PASS** (아래 최종 확인 참조).
- 민감정보 스캔: 변경 파일 추가분 전체 **0건** (`evidence/fx04-p0b/sensitive-scan.txt`).

## 제한 / 참고

- scanlines·colorBleed·brightnessFlicker·jitter는 `geq` 픽셀 식을 사용해 미리보기와 출력이 같은 식으로 계산되며
  프레임 비교 기준 max diff ≤ 2 수준으로 일치하지만, 고해상도·긴 클립에서는 필터 연산 비용이 커질 수 있다.
- jitter는 프레임 경계를 검은 여백 대신 경계 픽셀 클램프(smear)로 채운다.
- 웹 CSS 미리보기(`effectStackCssFilter`)는 기존 grain/vignette처럼 새 연산을 근사/생략하며,
  데스크톱 디코더 미리보기와 출력의 일치는 Rust 프레임 비교로 검증했다.
- `main` 병합과 `push`는 수행하지 않았다.
