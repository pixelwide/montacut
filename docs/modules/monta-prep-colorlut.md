# INTEGRATION — 몬타컷 LUT 적용 계획 모듈 통합 준비

원본 `~/cb-work/cb-montacolorlut/` 은 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-colorlut/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/color/`)

- `scripts/color/lut-rules.mjs` — 기본 규칙, 단계/상태/우선순위 라벨, 사유 코드 정의, 규칙 병합
- `scripts/color/lut-inspector.mjs` — 단일/전체 클립 검사, 중복 식별자 처리, 마크다운 렌더링
- `scripts/color/lut-index.mjs` — 공개 API 재수출

### 검증·참고 자료 (이 폴더 기준)

- `test/lut-inspector.test.mjs` — `node --test` 단위 테스트 64개
- `samples/clips.json` — 원본 합성 클립 19건 (통과 3 / 경고 4 / 차단 12)
- `samples/run-sample.mjs` — 합성 샘플 검사 후 마크다운 출력
- `package.json` — ESM 설정, `test`/`sample` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **64 tests / 64 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
  - 원본 52건 유지 + 경계·오류 케이스 12건 보강
- 샘플 스모크 확인:
  - `node samples/run-sample.mjs` → 전체 19건 / 통과 3 / 경고 4 / 차단 12, 마크다운 정상 출력

## 통합 시 복사 위치

- 구현 모듈 3개(`scripts/color/lut-*.mjs`) → 본체 `scripts/color/` 로 복사
- 테스트를 함께 넣을 경우 `test/lut-inspector.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
- 샘플을 함께 넣을 경우 `samples/clips.json`, `samples/run-sample.mjs` → 본체 `samples/` 로 복사
- 기존 본체 통합 색공간·감마 모듈(`scripts/color/` 의 `constants.mjs`, `normalize.mjs`,
  `analyzer.mjs`, `report.mjs`, `index.mjs`, `cli.mjs`)과 파일명이 겹치지 않도록 모두 `lut-` 접두사를 사용했습니다.
- 테스트는 `import.meta.url` 기준 상대 경로(`../scripts/color/lut-index.mjs`, `../samples/clips.json`)를
  사용하므로 `test/` 와 `scripts/color/`, `samples/` 의 상대 위치를 유지해야 합니다.
- 본체 `package.json` 은 덮어쓰지 말고 `test` 스크립트가 `node --test` 인지 확인만 하면 됩니다.
  (샘플 스크립트가 필요하면 `"sample": "node samples/run-sample.mjs"` 를 참고)

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 판정 로직과 임계값(지원 색공간, LUT 강도 허용 범위 0~1, 규칙 상한 0.85, 고강도 기준 0.7,
  색온도 2500~9000K, 노출 EV -6~+6, 필수 단계 순서/필수 단계, 순서 역전 기본 차단)은 원본과 동일합니다.
- 공개 API(`index` 의 `DEFAULT_RULES`, `PRIORITY_LABELS`, `REASON_DEFINITIONS`, `STATUS_LABELS`,
  `STEP_LABELS`, `STEP_NAMES`, `mergeRules`, `inspectClip`, `inspectClips`, `renderMarkdown`)는
  원본과 동일한 이름·시그니처를 유지했습니다.
- `inspectClip` 의 `duplicateIds` 는 호출자가 넘기며, 전체 목록 검사는 `inspectClips` 를 사용합니다.
- `skinToneProtect` 는 원본과 동일하게 `true` 일 때만 보호로 인정합니다(문자열 `'true'` 등은 경고).
- 합성 데이터만 사용하며 외부 네트워크·인증·결제·개인정보는 사용하지 않습니다.
- 원본의 한계는 그대로 유지됩니다: 합성 메타데이터 기반 정적 검사이며 실제 픽셀 색 변환·LUT 파일
  유효성은 검증하지 않습니다. 결과는 검수용 제안입니다.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/rules.js` → `scripts/color/lut-rules.mjs`
   - `src/inspector.js` → `scripts/color/lut-inspector.mjs` (`./lut-rules.mjs` import)
   - `src/index.js` → `scripts/color/lut-index.mjs`
   - `test/inspector.test.js` → `test/lut-inspector.test.mjs` (import 경로 `.mjs` 로 변경)
   - `samples/run-sample.js` → `samples/run-sample.mjs` (import 경로 변경)
   - `package.json` 에 `engines.node >= 20`, `sample` 스크립트 경로 갱신
2. **버그 수정 (판정 임계값·규칙은 유지)**
   - `inspectClips`: 희소 배열 `clips` 에서 `map`/`filter` 가 빈 슬롯을 건너뛰어
     `summary.total` 과 실제 판정 수가 어긋나고 `renderMarkdown` 이 `undefined` 클립에서
     예외를 내던 문제를 `Array.from` 으로 수정했습니다.
   - `inspectSteps`: 희소 배열 `steps` 의 빈 슬롯을 `every`/`filter` 가 건너뛰어
     `INVALID_STEPS` 없이 통과하던 문제를 조밀 배열 변환 후 검사하도록 수정했습니다.
   - `formatStep`: `STEP_LABELS` 조회가 프로토타입 키(`constructor`, `toString` 등)를
     반환해 사유 메시지에 함수 문자열이 섞이던 문제를 `Object.hasOwn` 검사로 수정했습니다.
     `makeReason` 의 사유 코드 조회도 같은 방식으로 보강했습니다.
   - `inspectClips` 보고서의 `rules` 스냅샷에 빠져 있던 `lutIntensityRange` 를 추가했습니다.
   - `STEP_ORDER_INVERTED` 메시지가 실제 배치 순서와 반대로 설명하던 문구를
     실제 순서(예: "LUT 적용(lut)가 노출 보정(exposure)보다 먼저 배치되었습니다")를
     설명하도록 수정했습니다. 판정과 `meta.pairs` 구조는 동일합니다.
3. **테스트 보강 (12건 추가, 52 → 64)**
   - 희소 `clips` 배열 집계·마크다운, 보고서 `lutIntensityRange` 스냅샷
   - 프로토타입 키 단계 이름, 순서 역전 메시지, 희소/공백 `steps` 항목
   - `NaN`/`Infinity` 입력, 배열 클립, `skinToneProtect` 엄격 boolean
   - 마크다운 줄바꿈 이스케이프, `inspectClip` 부분 규칙 직접 전달, 추가 규칙 오류 입력
