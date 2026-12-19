# INTEGRATION — 몬타컷 자막 폰트 폴백·글리프 누락 검사기 통합 준비

원본 `~/cb-work/montacut-subtitle-font-glyph-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-fontglyph/`)에 본체 `scripts/subtitle/` 통합용 JS(ESM) 준비본을 만들었습니다.
본체 main 은 직접 수정·커밋하지 않았습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/subtitle/`)

- `scripts/subtitle/glyphcheck.mjs` — 구현 전체 (순수 함수, 외부 의존성 없음)
  - 공개 API: `analyze`(default export 겸용), `checkChain`, `classifyScript`,
    `normalizeFontTable`, `coversRanges`, `CODES`
  - 판정 로직·사유 코드·심각도·기본 임계값(`maxSwitchesPerCue: 2`)은 원본과 동일

### 검증·참고 자료 (이 폴더 기준)

- `test/glyphcheck.test.mjs` — 원본 16건 유지 + 경계·오류 보강 15건 = 31건
- `package.json` — ESM 설정, `test` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **31 tests / 31 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
  - 원본 16건 + 보강 15건
- 원본과 판정 동일성 확인(로컬 차등 검증):
  - 합성 입력 11종 × 옵션 3종(`undefined`, `maxSwitchesPerCue: 0`, `maxSwitchesPerCue: 5`) = **33건**에 대해
    원본 `glyphcheck.mjs` 와 준비본 `scripts/subtitle/glyphcheck.mjs` 의 `analyze()` 결과 JSON 이
    **33건 모두 동일(차이 0)** 했습니다.
  - 따라서 정상·경계 입력에서 판정 로직·임계값·이슈 순서·요약 집계는 원본과 같습니다.
  - 아래 "원본과 달라진 점"의 변경은 비정상 입력 검증과 빈 문자열 폰트 이름 경로에만 영향을 줍니다.

## 통합 시 복사 위치

- 구현 모듈: `scripts/subtitle/glyphcheck.mjs` → 본체 `scripts/subtitle/glyphcheck.mjs`
  - 본체 `scripts/subtitle/` 에 같은 이름의 파일이 이미 있으면 복사 전에 확인하세요.
  - 기존 `scripts/subtitle/index.mjs` 가 있으면 아래를 추가해 재수출할 수 있습니다:
    ```js
    export {
      CODES, analyze, checkChain, classifyScript,
      normalizeFontTable, coversRanges,
    } from './glyphcheck.mjs';
    ```
- 테스트를 함께 넣을 경우: `test/glyphcheck.test.mjs` → 본체 테스트 디렉터리(예: `test/`)
  - 테스트 import 가 `../scripts/subtitle/glyphcheck.mjs` 상대 경로이므로
    `test/` 와 `scripts/subtitle/` 의 상대 위치를 유지해야 합니다.
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인하고, 테스트는 기존과 같이
  `node --test` 로 실행합니다.

## 주의점

### 모듈 계약

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 파일 IO·네트워크·난수·시계를 쓰지 않는 순수 함수입니다. 입력 객체를 변경하지 않으며
  같은 입력에 항상 같은 출력(이슈 순서 포함)을 냅니다.
- 입력은 합성 커버리지 표(`fonts`)와 합성 자막 텍스트(`cues`)뿐입니다.
  실제 폰트 파일(OTF/TTF) 파싱이나 SRT/ASS 파싱은 이 모듈 범위 밖입니다.
- 인덱스(`index`/`start`/`end`)는 UTF-16 코드 단위가 아니라 **코드포인트 인덱스**(`Array.from(text)`)입니다.
  서로게이트 쌍(이모지 등)은 1글자로 셉니다.
- 공백(`\s`)은 중립으로 전환·누락 판정에서 제외되고 앞선 run 에 붙습니다.
  따라서 공백으로 분리된 누락 문자는 별도 `tofuRanges` 로 집계됩니다.
- `scripts`/`mixedScript` 는 `hangul|kana|han|latin` 만 집계합니다(`digit`/`punct`/`other` 제외).
  단, `SCRIPT_FONT_INCONSISTENT` 는 `digit`/`punct` 를 포함한 모든 비중립 문자권을 검사합니다(원본 동작 유지).
- `preferredFor` 순서 검사(`FALLBACK_ORDER`)는 "앞선 폰트가 해당 문자권 범위와 겹치는가"라는
  보수적 근사치이므로 오탐/과소탐지 가능합니다(원본 한계 유지).
- OpenType 셰이핑, 합자, 커닝, 결합 문자, 이모지 ZWJ 시퀀스, Variation Selector, 양방향(bidi)은
  고려하지 않습니다(원본 한계 유지).
- 입력 오류는 `Error` 를 던집니다: 잘못된 hex/역순/범위 초과/다중 하이픈 커버리지,
  `fonts`/폰트 정의/`coverage`/`chars`/`preferredFor` 타입 오류,
  `maxSwitchesPerCue` 가 음수·비정수·`NaN`·`Infinity` 인 경우.

### `media font_resolve` 연계 주의점

본체 미디어 계층의 `font_resolve`(렌더링용 실제 폰트 해석)와 이 검사기를 연결할 때:

1. **이름 정합**: 이 모듈의 `fonts` 키와 `chain` 의 폰트 이름은 `font_resolve` 가 해석하는
   폰트 식별자(패밀리명/논리 이름)와 **같은 문자열**이어야 합니다. 표에만 있고 실제 해석이 안 되는
   이름을 넣으면 `ok: true` 여도 렌더링에서 다른 폰트로 대체될 수 있습니다.
2. **커버리지 표는 호출자가 공급**: 이 모듈은 실제 폰트의 cmap 을 읽지 않습니다. `font_resolve` 가
   해석한 실제 폰트 파일에서 추출한 커버리지(또는 큐레이션한 합성 표)를 `fonts[name].coverage`/`chars`
   로 넘겨야 합니다. `font_resolve` 결과를 이 모듈이 직접 조회하지 않습니다(순수 함수 유지).
3. **순서 일치**: 검사에 쓰는 `chain` 순서는 렌더링 시 `font_resolve` 가 적용할 폴백 순서와
   동일하게 넘기세요. 순서가 다르면 `FALLBACK_ORDER`/`UNREACHABLE_FONT`/`SCRIPT_FONT_INCONSISTENT`
   판정이 실제 렌더링과 어긋납니다.
4. **결과 소비 방식**: `analyze()` 반환값은 진단용입니다. `chain.chain`(중복·미지 제거 후)은
   참고용이며, `font_resolve` 의 해석 결과나 설정을 이 모듈이 역으로 변경하지 않도록
   호출부에서 단방향(해석 결과 → 검사 입력)으로만 연결하세요.
5. **경고/오류 구분**: `ok` 는 `error` 유무만 반영합니다. `FALLBACK_ORDER`·`UNREACHABLE_FONT`·
   `FONT_SWITCH_EXCESSIVE`·`SCRIPT_FONT_INCONSISTENT` 는 `warning` 이므로, 렌더링 차단 여부는
   호출부 정책(`summary.errors`/`summary.warnings`)으로 결정하세요.
6. **자막 텍스트 범위**: 입력 `cues` 는 자막 원문 텍스트여야 합니다. 스타일 태그(`{\an8}` 등)나
   줄바꿈은 공백/문자로 그대로 판정되므로, 필요하면 호출부에서 정규화한 뒤 넘기세요.
7. **폰트 이름으로 빈 문자열 `""` 사용 금지 권장**: 동작은 원본 버그 수정으로 정상 처리되지만
   `font_resolve` 쪽 식별자와 혼동될 수 있으니 비어 있지 않은 이름을 쓰는 것이 안전합니다.

## 원본과 달라진 점

1. **경로·패키지 정리**
   - `glyphcheck.mjs` → `scripts/subtitle/glyphcheck.mjs`
   - `glyphcheck.test.mjs` → `test/glyphcheck.test.mjs` (import 경로 `../scripts/subtitle/glyphcheck.mjs`)
   - `package.json` 추가(ESM, `test` 스크립트, `engines.node >= 20`)
   - 구현 로직은 단일 파일 구조를 그대로 유지했습니다(작게 유지).

2. **버그 수정 — 빈 문자열 폰트 이름이 무시되던 문제**
   - 원본은 전환 판정(`prev.font && curr.font`)과 `SCRIPT_FONT_INCONSISTENT` 수집(`!e.font`)에서
     폰트 이름을 truthy 로 검사해, 이름이 `""` 인 유효 폰트가 `null`(누락)처럼 취급되었습니다.
   - `null` 비교(`!== null` / `=== null`)로 수정해 빈 이름 폰트도 전환·일관성 검사에 포함됩니다.
   - 같은 이유로 `checkChain` 의 `FALLBACK_ORDER` 에서 앞선 폰트 이름이 `""` 이면
     `if (shadowing)` 이 거짓이 되어 경고가 누락되던 문제를 `shadowing !== undefined` 로 수정했습니다.
   - 정상(비어 있지 않은) 폰트 이름 입력의 판정은 바뀌지 않습니다.

3. **입력 검증 강화 (원본은 조용히 통과하거나 모호하게 실패)**
   - `parseRange`:
     - 배열 `[lo, hi]` 의 숫자/hex 끝점에도 정수·`0..0x10FFFF` 범위 검사를 적용했습니다.
       (원본은 숫자 단일 항목만 검사하고 배열·hex 문자열은 범위 초과/음수/소수를 통과시켰습니다.)
     - hex 문자열 코드포인트가 `0x10FFFF` 를 넘으면 `invalid codepoint` 오류를 냅니다.
     - `"0041-005A-0060"` 처럼 하이픈이 2개 이상인 범위 문자열을 `invalid range` 로 거부합니다
       (원본은 세 번째 토큰을 조용히 버렸습니다).
   - `normalizeFontTable`: `fonts`(배열/문자열), 폰트 정의(`null`/배열),
     `coverage`(비배열), `chars`(비문자열), `preferredFor`(비배열) 타입 오류를 `Error` 로 거부합니다.
     `fonts: null`/`undefined` 는 원본처럼 빈 표로 허용합니다.
   - `analyze` 옵션 `maxSwitchesPerCue`: 음수·비정수·`NaN`·`Infinity`·문자열을 `Error` 로 거부합니다.
     `undefined`(또는 옵션 생략/`null`)는 기본값 2로 처리합니다.
     원본은 `{ maxSwitchesPerCue: undefined }` 를 넘기면 임계값이 `undefined` 가 되어 경고가 꺼졌습니다.
   - 유효한 입력의 판정 결과는 원본과 동일합니다(위 차등 검증 33건 차이 0).

4. **테스트 보강 (15건 추가, 총 31건)**
   - 문자권 분류 경계값(범위 시작/끝/인접)
   - 커버리지 파싱 오류(잘못된 hex, 역순, 범위 초과, 다중 하이픈, 배열 잘못된 길이/타입, 정상 경계)
   - 폰트 정의 타입 오류와 `fonts: null` 호환
   - 빈 문자열 폰트 이름 버그 수정 검증(전환·`SCRIPT_FONT_INCONSISTENT`·`FALLBACK_ORDER`)
   - `maxSwitchesPerCue` 검증과 경계값(0, 임계값 동일, 초과, `undefined`/`null` 기본값)
   - 공백으로 분리된 누락 구간의 별도 `tofuRanges`
   - 도달 불가 판정의 앞선 폰트 합집합 인접 구간 병합 / 부분 커버는 도달 불가 아님
   - 미지 폰트만 있는 체인(`UNKNOWN_FONT`, `EMPTY_CHAIN` 아님), 체인 비배열, `analyze()` 기본 입력
   - 숫자·문장부호의 `scripts`/`mixedScript` 제외 및 같은 숫자권 다중 폰트 경고(원본 동작 고정)
   - 큐 항목 누락·비객체 기본값, `chars` 리터럴 비BMP 처리
   - 이슈 순서(체인 이슈 먼저, 큐는 입력 순서)
