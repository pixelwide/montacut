# INTEGRATION — 몬타컷 오디오 크로스페이드 곡선 모듈 통합 준비

원본 `~/cb-work/montacut-audio-crossfade-curve-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-crossfade/`)에 본체 `scripts/audio/` 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/audio/`)

- `scripts/audio/crossfade-check.mjs` — 크로스페이드 곡선·등파워·구간·게인 범위 검사 로직 전체
  - `DEFAULT_OPTIONS`, `CODES`, `generateCurvePair`, `buildSyntheticPlan`, `checkCrossfadePlan`
  - 원본 `src/crossfade-check.mjs` 를 본체 패턴(`scripts/<dir>/*.mjs`, ESM)에 맞춰 옮김
  - 판정 로직과 기본 임계값은 원본과 동일하게 유지

### 검증·참고 자료 (이 폴더 기준)

- `test/crossfade-check.test.mjs` — 원본 테스트 27건 유지 + 경계·오류 보강 20건 (총 47건)
- `package.json` — ESM 설정, `test` 스크립트
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **47 tests / 47 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
  - 원본 27건 + 보강 20건
- 원본 테스트 27건은 import 경로만 `../scripts/audio/crossfade-check.mjs` 로 바꿔 그대로 통과시켜
  정상·경계·오류 판정과 임계값이 동일함을 확인했습니다.
- 버그 수정은 아래 "원본과 달라진 점"에 적은 비정상/경계 입력 경로에만 영향을 주며,
  정상 입력의 판정 코드·임계값·메트릭은 바뀌지 않습니다.

## 통합 시 복사 위치

- 구현 모듈: `scripts/audio/crossfade-check.mjs` → 본체 `scripts/audio/crossfade-check.mjs`
- 테스트를 함께 넣을 경우: `test/crossfade-check.test.mjs` → 본체 테스트 디렉터리(예: `test/`)
  - 테스트의 import 경로 `../scripts/audio/crossfade-check.mjs` 는 `test/` 가 본체 루트 바로 아래일 때 맞습니다.
  - 본체 테스트 디렉터리 구조가 다르면 import 경로만 조정하세요.
- 본체 `package.json` 은 덮어쓰지 말고 테스트 스크립트만 기존 `node --test` 를 사용하세요.
- `index.mjs` 는 이번 준비본에 포함하지 않았습니다. 같은 `scripts/audio/` 를 쓰는 다른 준비본과
  파일명이 겹치지 않게 하기 위함입니다. 통합 재수출이 필요하면 기존 `index.mjs` 에 아래를 추가하세요:
  ```js
  export {
    DEFAULT_OPTIONS,
    CODES,
    generateCurvePair,
    buildSyntheticPlan,
    checkCrossfadePlan,
  } from './crossfade-check.mjs';
  ```

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 파일명 `crossfade-check.mjs` 는 오디오 크로스페이드 곡선 검사 전용입니다. 본체 `scripts/audio/` 에
  동일 파일명이 이미 있다면 복사 전에 확인하세요.
- 공개 API 와 기본 임계값은 원본과 동일하게 유지했습니다:
  - `DEFAULT_OPTIONS`: `equalPowerWarnTolerance 0.005`, `equalPowerErrorTolerance 0.02`,
    `gainMin 0`, `gainMax 1`, `gainTolerance 1e-9`, `endpointTolerance 0.02`, `regionToleranceSec 1e-9`
  - 사유 코드 `CODES` 25개(원본과 동일)
  - 진입점 `checkCrossfadePlan(plan, options)`, 합성 곡선 `generateCurvePair(type, sampleCount)`,
    합성 계획 `buildSyntheticPlan(specs, planOptions)`
  - 입력/출력 계약(순수 함수, 입력 비변경, 동일 입력 동일 결과)과 반환 구조 유지
- 등파워 검사는 게인 적용 전 원곡선의 `curveIn² + curveOut² = 1` 만 봅니다. 게인은 범위 검사와
  유효 게인 메트릭에만 반영됩니다(원본 동작 유지).
- 곡선 길이와 `durationSec` 은 `round(durationSec * sampleRate)` 로 대조합니다. 타임라인 시작
  오프셋의 샘플 정렬은 검사하지 않습니다(원본 동작 유지).
- 구간 겹침 충돌(`CROSSFADE_REGION_OVERLAP`)은 같은 클립 ID를 공유하는 두 크로스페이드 사이에서만
  탐지하며 양쪽 항목에 기록합니다(원본 동작 유지).
- 경고/오류 임계값은 경험적 기본값입니다. 실제 마스터링 기준과 다를 수 있습니다.
- 합성 수치만 다루며 실제 오디오 파형 분석·렌더링이나 외부 네트워크 호출은 하지 않습니다.

## 원본과 달라진 점

1. **구조·경로·확장자 정리**
   - 원본 `src/crossfade-check.mjs` → `scripts/audio/crossfade-check.mjs`
   - 테스트 `test/crossfade-check.test.mjs` 는 위치는 같고 import 경로를 본체 패턴에 맞춤
   - `package.json` 신규 작성 (`montacut-audio-crossfade-check`, `type: module`, `engines.node >= 20`, `test`)
   - 판정 로직·사유 코드·기본 임계값·반환 구조는 원본과 동일

2. **버그 수정 (비정상/경계 입력 경로만 영향)**
   - **옵션 병합에서 `undefined` 값이 기본값을 덮어쓰던 문제**:
     원본은 `{ ...DEFAULT_OPTIONS, ...options }` 라서 `{ gainMax: undefined }` 같은 옵션이 들어오면
     `opts.gainMax` 가 `undefined` 가 되고, 비교식이 `NaN` 이 되어 게인 범위 검사가 조용히 꺼졌습니다.
     이제 객체 옵션 중 값이 `undefined` 인 항목은 건너뛰고 기본값을 유지합니다.
     또한 `null`·배열·문자열 같은 비객체 옵션은 무시하고 기본값을 사용합니다.
   - **곡선 길이가 다를 때 끝점 검사가 잘못된 인덱스를 보던 문제**:
     원본은 `pairedCount = min(curveIn.length, curveOut.length)` 의 마지막 인덱스로 두 곡선의 끝점을
     검사해서, 길이가 다르면 긴 쪽의 실제 마지막 샘플이 아닌 중간 샘플을 끝점으로 오판해
     `FADE_ENDPOINT_OFF` 가 잘못 나올 수 있었습니다.
     이제 각 곡선 배열의 실제 첫/마지막 샘플을 검사합니다.
   - **예상 샘플 수 오버플로 처리**:
     원본은 `Math.round(durationSec * sampleRate)` 가 `Infinity` 여도 `INVALID_DURATION` 을 내지 않고
     `expectedSampleCount: Infinity` 를 남겼습니다.
     이제 유한하지 않은 예상 샘플 수도 `INVALID_DURATION` 으로 처리하고,
     `metrics.expectedSampleCount` 는 `null`, `CURVE_DURATION_MISMATCH` 는 생략합니다.
   - 위 수정으로 인한 판정 코드·임계값 변경은 없으며, 정상 입력의 결과는 원본과 동일합니다.

3. **테스트 보강 (20건 추가, 총 47건)**
   - `generateCurvePair` 1샘플 중간값·비정수/음수/NaN/Infinity 인자 거부, smoothstep 대칭·끝점
   - 비객체 plan 값(undefined/null/배열/문자열/숫자/불리언)의 `INVALID_PLAN` 및 요약 0건
   - 잘못된 클립 항목 6종(null/배열/빈 id/음수 시작/0 길이/Infinity 길이)
   - 비객체 크로스페이드 항목의 항목 단위 `INVALID_PLAN`·대체 id, 잘못된 id·비문자열 클립 참조
   - NaN/Infinity/음수 구간·0 길이, 예상 샘플 수 오버플로(`INVALID_DURATION`)
   - 등파워 경고/오류 임계값의 strict `>` 경계, 게인 허용 오차 경계, 0 게인 유효성
   - 끝점 허용 오차 경계, 길이 불일치 시 각 곡선 자체 끝점 사용 회귀 검증
   - `undefined` 옵션 값 기본값 복귀 회귀 검증, 비객체 옵션 무시
   - 클립을 공유하지 않는 동일 시각 구간 비충돌, 공유 클립 3중 겹침의 3쌍(6건) 충돌 보고
   - Infinity·희소 배열 구멍의 `CURVE_NON_FINITE`, 오류/경고 plan의 비변경·결정성
