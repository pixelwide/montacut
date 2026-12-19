# INTEGRATION — 몬타컷 프레임레이트 변환·풀다운 패턴 모듈 통합 준비

원본 `~/cb-work/montacut-framerate-pulldown-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-framerate/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/framerate/`)

- `scripts/framerate/framerate-check.mjs` — fps/패턴 파서, 변환 매핑(nearest/blend/optical-flow/pulldown), 케이던스·저더·중복/누락 판정 (순수 함수, 외부 의존성 0)
- `scripts/framerate/index.mjs` — 공개 API 재수출 (`CONVERSIONS`, `PATTERN_PRESETS`, `parseFps`, `parsePattern`, `analyzeConversion`)

### 검증·참고 자료 (이 폴더 기준)

- `test/framerate-check.test.mjs` — `node:test` 테스트 43개
- `README.md` — 사용법·패턴 표기·사유 코드·한계 (경로 갱신)
- `package.json` — ESM 설정 및 `test` 스크립트
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 2개(`scripts/framerate/*.mjs`) → 본체 `scripts/framerate/` 로 복사
- 테스트를 함께 넣을 경우 `test/framerate-check.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 테스트의 import 경로가 `../scripts/framerate/framerate-check.mjs`, `../scripts/framerate/index.mjs` 이므로
    본체에서도 테스트와 `scripts/framerate/` 의 상대 위치를 유지해야 합니다.
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인
- 테스트는 기존과 같이 `node --test` 로 실행

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **43 tests / 43 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 테스트 27건 유지 + 경계·오류 테스트 16건 보강

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API(`CONVERSIONS`, `PATTERN_PRESETS`, `parseFps`, `parsePattern`, `analyzeConversion`)와 반환 구조·사유 코드·판정 임계값은 원본과 동일하게 유지했습니다.
- `PATTERN_PRESETS` 는 원본과 같이 객체만 동결된 얕은 freeze 이며 각 카운트 배열은 동결되지 않았습니다. 호출자가 `PATTERN_PRESETS['2:3']` 배열을 직접 변경하지 않도록 주의하세요(`parsePattern` 반환값은 복사본).
- 파일 시스템·외부 네트워크를 사용하지 않는 순수 함수 모듈이며 합성 입력만 사용합니다.
- `mapping[]` 은 출력 프레임 수에 비례해 메모리를 사용하고, 저더 세그먼트는 최대 20개로 절단됩니다(원본과 동일).
- 원본의 한계는 그대로 유지됩니다: 수학적 모델이며 실제 영상 픽셀·필드 인터레이스·모션 추정 품질 미검사, `pulldown` 은 프레임 단위 반복 모델(필드 케이던스 미표현), `nearest` 0.5 타이브레이크 half-up 고정, 저더 위험은 휴리스틱, 0.5~1000fps 범위 밖과 음수/비정수 프레임 수는 오류.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `framerate-check.js` → `scripts/framerate/framerate-check.mjs`
   - `framerate-check.test.js` → `test/framerate-check.test.mjs`
   - 테스트 import 를 `../scripts/framerate/framerate-check.mjs` 로 변경하고 `scripts/framerate/index.mjs` 재수출 테스트 추가
   - `package.json` 에 `exports`, `engines.node >= 20`, `description` 추가 (`test` 는 `node --test` 유지)
   - `README.md` 파일 경로·실행 경로 갱신
2. **버그 수정**
   - `parsePattern`: 패턴 프리셋 조회가 프로토타입 키(`constructor`, `toString`, `__proto__` 등)를 반환해 `.slice()` 에서 `TypeError` 가 나던 문제를 `Object.hasOwn` 검사로 수정했습니다. 이제 코드가 붙은 `INVALID_PATTERN` 을 던집니다.
   - `parsePattern`: 배열 패턴의 희소 배열(빈 슬롯)을 `some`/`reduce` 가 건너뛰어 검증을 통과하고, `pulldown` 매핑에서 반복 횟수가 `undefined` 가 되던 문제를 `Array.from` 으로 복사해 빈 슬롯을 `undefined` 로 검증하도록 수정했습니다.
   - `parseFps`: fps 별칭 조회도 `Object.hasOwn` 검사로 바꿔 프로토타입 키가 별칭으로 오인되지 않게 했습니다(결과 코드는 동일하게 `INVALID_FPS`).
3. **테스트 보강 (16건 추가)**
   - fps 범위 경계(0.5/1000 포함, 밖 오류), 분수 약분, 숫자 별칭(23.98), 공백 문자열, 프로토타입 키
   - 패턴 프리셋 프로토타입 키·희소 배열 오류, 프리셋 배열 불변성(반환 복사본)
   - 프레임 수 오버라이드 오류(0/음수/소수/문자열/null), duration 오류(0/음수/NaN/Infinity/문자열/null)
   - sourceFps·timelineFps 동시 오류 수집, 비객체 입력
   - 음수/패턴 길이 초과 phase 정규화, 0 반복 패턴의 프레임 누락, 단일 소스 프레임 풀다운
   - 명시적 출력 프레임 수 ±1 꼬리 경고/2 이상 불일치 오류, `FRAME_SKIPPED` 상세 목록 20개 절단
   - 동결 배열 패턴 불변성, blend/optical-flow 동일 fps 항등, `index.mjs` 공개 API 재수출
