# INTEGRATION — 몬타컷 오디오 피치 보존 모듈 통합 준비

원본 `~/cb-work/montacut-audio-pitch-preserve-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-pitchpreserve/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/audio/`)

- `scripts/audio/pitch-plan.mjs` — 피치 보존 계획 정합 검사 로직, 기본 정책, 합성 샘플 7건, JSON CLI 출력
- `scripts/audio/index.mjs` — 공개 API 재수출 (통합용 진입점)

### 검증·참고 자료 (이 폴더 기준)

- `test/pitch-plan.test.mjs` — 원본 29건 유지 + 경계·오류 19건 보강
- `package.json` — ESM 설정, `test`/`samples`/`check` 스크립트
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **48 tests / 48 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 29건에서 경계·오류 테스트 19건 보강
- CLI 스모크 확인:
  - `node scripts/audio/pitch-plan.mjs` → 합성 샘플 7건 JSON 출력, 종료 코드 0
- 원본과 판정 동일성 확인:
  - 기존 29건 테스트를 import 경로만 바꿔 그대로 통과시켜 정상·경계·오류 판정과 임계값이 동일함을 확인했습니다.

## 통합 시 복사 위치

- 구현 모듈 2개(`scripts/audio/pitch-plan.mjs`, `scripts/audio/index.mjs`) → 본체 `scripts/audio/` 로 복사
- 테스트를 함께 넣을 경우 `test/pitch-plan.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 단, 테스트의 import 경로(`../scripts/audio/pitch-plan.mjs`)는 본체 디렉터리 구조에 맞게 확인하세요.
- 본체 `package.json` 은 덮어쓰지 말고 `scripts` 의 `check`/`samples` 경로만 참고:
  - `"check": "node scripts/audio/pitch-plan.mjs"`
  - 테스트는 기존과 같이 `node --test`

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 파일명 `pitch-plan.mjs` 는 피치 보존 전용으로, 기존 오디오 모듈(크로스페이드·디더·노이즈게이트·리샘플 등)과 겹치지 않는 이름입니다. 본체 `scripts/audio/` 에 동일 파일명이 이미 있다면 복사 전에 확인하세요.
- 공개 API(`checkPitchPlan`, `validateInput`, `runSamples`, `SYNTHETIC_SAMPLES`)와 기본 정책값
  (`minSpeed 0.5`, `maxSpeed 2`, `extremeSpeedThreshold 1.75`, `lengthToleranceSec 0.001`)은 원본과 동일하게 유지했습니다.
  - 추가로 `DEFAULT_POLICY` 를 named export 로 공개합니다(원본은 내부 상수).
- 입력/출력 계약은 원본과 동일합니다:
  - 입력 `{ clip: { durationSec, sampleRate, channels, outputDurationSec? }, speed, preservePitch, policy? }`
  - 출력 길이 = `durationSec / speed`, 샘플 수는 `Math.max(1, Math.round(...))`
  - 피치 보존 꺼짐 반음 이동 = `12 * Math.log2(speed)`
  - 상태 우선순위 오류 > 경고 > 통과, 사유 코드는 한국어
- 모듈 파일을 직접 실행하면 합성 샘플 JSON을 표준출력으로 내보냅니다(원본 CLI 동작 유지). 본체에서 CLI를 별도로 둘 경우 이 블록을 분리해도 됩니다.
- 합성 수치만 다루며 실제 오디오 디코딩·타임스트레치·렌더링이나 외부 네트워크 호출은 하지 않습니다.
- 원본의 한계는 그대로 유지됩니다: 실제 처리 품질·코덱 지연·샘플레이트 변환·다중 클립/타임라인 정합은 미검사, 측정 출력 길이는 입력으로 받은 값만 비교, 피치 이동량은 단순 배속 가정의 이론값, 극단 배율은 단순 임계값 경고.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `pitch-plan.js` → `scripts/audio/pitch-plan.mjs` (파일명 유지, 위치 이동 및 확장자 변경)
   - `pitch-plan.test.js` → `test/pitch-plan.test.mjs`, import 경로를 `../scripts/audio/pitch-plan.mjs` 로 변경
   - `scripts/audio/index.mjs` 공개 API 재수출 추가
   - `package.json` 신규 작성 (`montacut-audio-pitch-plan`, `type: module`, `engines.node >= 20`, `test`/`samples`/`check`)
2. **버그 수정**
   - `validateInput`: `clip` 이 배열일 때 객체로 통과해 필드 오류만 쏟아지던 문제를 `클립_누락` 오류로 처리하도록 수정했습니다.
   - `checkPitchPlan`: 아주 작은 배율(예: `speed: 1e-308`)로 `durationSec / speed` 가 `Infinity` 가 되면
     `lengthErrorSec` 이 `NaN` 이 되어 오차 비교를 통과하던 문제를 수정했습니다. 이제 `출력_길이_오류`
     오류를 내고 `outputDurationSec`/`outputSamples` 는 `null` 로 반환합니다.
   - 그 외 정상·경계 판정 로직과 임계값은 원본 그대로 유지했습니다.
3. **테스트 보강 (19건 추가)**
   - 비객체·배열 입력, 배열 `clip`, `clip` 필드 비유한값/음수
   - 측정 출력 길이 NaN/음수/0, 배율 NaN·Infinity·문자열·음수
   - 정책 null·배열·원시값 및 각 정책 필드 경계 위반, 정책 부분 지정 시 기본값 병합
   - 허용 오차 0 및 정확히 경계 일치/초과, 극단 배율 임계값 경계(일치·안쪽)
   - 비유한 출력 길이 오류, 아주 짧은 클립의 최소 1샘플, 알 수 없는 추가 필드 무시
   - `index.mjs` 재수출 동작, CLI JSON 출력·종료 코드 0
