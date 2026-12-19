# INTEGRATION — 몬타컷 색상 범위·legal range 모듈 통합 준비

원본 `~/cb-work/montacut-legal-range-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-legalrange/`)에 본체 `scripts/color/` 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/color/`)

- `scripts/color/legal-range.mjs` — 순수 함수 `inspectExport(clip, preset)`, `normalizeRange`, `normalizeColorSpace`, 사유 코드 카탈로그 `CODES`
- `scripts/color/legal-range-cli.mjs` — JSON stdin/파일 입력 → 보고서 JSON 출력 CLI

### 검증 자료 (이 폴더 기준)

- `test/legal-range.test.mjs` — 원본 단위 테스트 20건 (import 경로만 조정)
- `test/legal-range-edge.test.mjs` — 경계·오류·CLI 테스트 17건 보강
- `package.json` — ESM 설정, `exports`, `test`/`check` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **37 tests / 37 pass / 0 fail** (Node v26.8.1, 외부 의존성 0)
  - 원본 20건 + 경계·오류 테스트 17건
- CLI는 테스트에서 함께 검증:
  - 정상 입력 → 종료 코드 0
  - 오류 판정 입력 → 종료 코드 1
  - 잘못된 JSON·비객체 JSON·없는 입력 파일 → 종료 코드 2

## 통합 시 복사 위치

- `scripts/color/legal-range.mjs` → 본체 `scripts/color/legal-range.mjs`
- `scripts/color/legal-range-cli.mjs` → 본체 `scripts/color/legal-range-cli.mjs`
  - 기존 본체 `scripts/color/cli.mjs`(색공간 모듈 CLI)와 충돌하지 않도록 파일명을 분리했습니다.
- 테스트를 함께 넣을 경우 `test/legal-range*.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
- 본체 `scripts/color/index.mjs` 를 덮어쓰지 말고, 필요하면 아래 재수출만 추가:
  ```js
  export {
    inspectExport,
    normalizeRange,
    normalizeColorSpace,
    CODES,
  } from './legal-range.mjs';
  ```
- 본체 `package.json` 은 덮어쓰지 말고 테스트는 기존과 같이 `node --test` 를 사용합니다.

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API 이름과 시그니처(`inspectExport`, `normalizeRange`, `normalizeColorSpace`, `CODES`)는 원본과 동일합니다.
- 판정 임계값·심각도·사유 코드 목록은 원본과 동일하게 유지했습니다(아래 버그 수정 2건 제외).
- 테스트는 상대 import(`../scripts/color/legal-range.mjs`)를 사용하므로 이 폴더 구조 그대로 실행 가능합니다.
- 합성 메타데이터만 다루며 실제 컨테이너/코덱 파싱, 네트워크, 파일 삭제는 없습니다.
- 원본의 한계를 그대로 유지했습니다:
  - 트랜스코드 시 범위·색공간 변환 필터가 적용된다고 가정(`info`만 기록)
  - `tagWrite: "auto"` 출력 태그 추정은 단순 규칙(무변환=소스 태그 유지, 트랜스코드=목표 range 기록)
  - 지원 색공간은 `bt709`/`bt601`/`bt2020`/`srgb` 한정, HDR 전용 메타데이터 미지원
  - `bt709`/`bt2020` 의 primaries·matrix 차이는 구분하지 않음
  - `preset.targetColorSpace` 미인식 문자열은 `unknown` 으로 간주해 색공간 불일치를 판정하지 않음
  - `preset.bitDepth` 는 정수일 때만 비트심도 불일치를 경고(문자열 `"10"` 등은 미검사)
  - `clip.containerRangeFlag` 미인식 문자열은 `unknown` 으로 간주해 모순 판정을 하지 않음
  - `clip.bitDepth` 유효 범위는 1~16 정수

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/legal-range.mjs` → `scripts/color/legal-range.mjs`
   - `cli.mjs` → `scripts/color/legal-range-cli.mjs` (기존 본체 `scripts/color/cli.mjs` 와 충돌 방지)
   - `test/legal-range.test.mjs` 의 import 경로를 `../scripts/color/legal-range.mjs` 로 변경
   - `package.json` name·exports·scripts·engines 를 통합 준비본 형식으로 갱신
   - 판정 로직·임계값·`CODES` 심각도는 동일
2. **버그 수정**
   - `RANGE_MATCH` 오탐 수정: 원본은 `outputRange` 가 `full`/`legal` 이고 태그가 있으면
     소스와 출력 range가 달라도(트랜스코드로 `full↔legal` 변경, 또는 소스 range가 `unknown`)
     "소스와 출력 range 동일" info 를 남겼습니다. 이제 `outputRange === clipRange` 일 때만
     `RANGE_MATCH` 를 추가합니다.
     - 예: `full` 소스 → `legal` 프리셋 트랜스코드는 `RANGE_CONVERSION_ON_TRANSCODE` 만 남고
       `RANGE_MATCH` 는 남지 않습니다.
     - 예: `unknown` 소스 → `legal` 프리셋 트랜스코드는 `RANGE_TAG_MISSING` 만 남고
       `RANGE_MATCH` 는 남지 않습니다.
   - `inspectExport(null, null)` / 비객체 인자 방어: 원본은 `clip` 또는 `preset` 이 `null` 이면
     프로퍼티 접근에서 예외가 났습니다. 이제 객체가 아닌 인자는 `{}` 로 처리합니다.
   - CLI 입력 오류 처리: 원본은 잘못된 JSON·없는 파일에서 예외 스택과 종료 코드 1이었습니다.
     이제 한국어 `입력 오류:` 메시지와 종료 코드 2를 반환합니다. 정상 0 / 오류 판정 1은 동일합니다.
3. **테스트 보강 (17건 추가)**
   - 인자 누락·`null`·비객체 입력 안전성
   - range/색공간 전체 별칭·비문자열 경계
   - 비트심도 1/16 유효, 0/17/소수/문자열/NaN 무효, `preset.bitDepth` 정수 여부·트랜스코드 경계
   - 트랜스코드 범위 변경·`unknown` 소스에서 `RANGE_MATCH` 미생성(버그 수정 회귀 방지)
   - `containerRangeFlag` 별칭·불일치·무효 문자열 경계
   - `conversion`/`tagWrite` 별칭·불리언·공백·미인식 처리
   - 프리셋 목표 range 미지정/unknown/auto/무효 값 경계
   - full/legal 출력 미태그 오류·경고 조합
   - 색공간 미지원·공백 누락·숫자 코드·대소문자, `targetColorSpace` 미인식 동작 고정
   - `rangeChanged` 계산 경계, `CODES` 카탈로그 유효성
   - CLI 정상 0 / 오류 1 / 잘못된 입력 2 종료 코드
