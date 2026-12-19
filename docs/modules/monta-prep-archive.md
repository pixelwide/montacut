# INTEGRATION — 몬타컷 프로젝트 아카이브 매니페스트 모듈 통합 준비

원본 `~/cb-work/montacut-archive-manifest/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-archive/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/archive/`)

- `scripts/archive/schema.mjs` — 입력 스키마 검증, 경로 검증, 설정 기본값 병합, 한국어 오류 메시지
- `scripts/archive/inspect.mjs` — 검사 규칙·판정, 누락·손상·고아 목록, 종류별 요약
- `scripts/archive/report.mjs` — 마크다운 리포트(`toMarkdown`), JSON 결과(`toJson`)
- `scripts/archive/index.mjs` — 공개 API 재수출

### 검증·참고 자료 (이 폴더 기준)

- `test/fixtures.mjs` — 테스트용 합성 입력 헬퍼(sha256/항목/스냅샷 생성)
- `test/schema.test.mjs` — 스키마·경로·설정 검증 테스트
- `test/inspect.test.mjs` — 규칙별 양성/음성·경계값 테스트
- `test/report.test.mjs` — 마크다운/JSON 리포트 테스트
- `test/samples.test.mjs` — 합성 샘플 3건 기대 결과 테스트
- `samples/normal.json` — 정상 샘플
- `samples/missing-corrupt.json` — 누락·손상 샘플
- `samples/orphan-broken.json` — 고아·참조 깨짐 샘플
- `README.md` — 규칙·등급·한계·실프로젝트 대조 절차
- `package.json` — ESM 설정 및 `test` 스크립트
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 4개(`scripts/archive/*.mjs`) → 본체 `scripts/archive/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
- 샘플을 함께 넣을 경우 `samples/*.json` → 본체 샘플 디렉터리(예: `samples/`)로 복사
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인
- 테스트는 기존과 같이 `node --test` 로 실행

## 테스트 결과

- 실행 명령: `node --test`
- 결과: **84 tests / 84 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 69건(테스트 함수 68 + `test/fixtures.mjs` 1)에서 경계·오류 테스트 15건 보강

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API(`KINDS`, `SHA256_RE`, `DEFAULT_CONFIG`, `validatePath`, `validateManifest`,
  `validateSnapshots`, `validateConfig`, `validateInput`, `inspect`, `toMarkdown`, `toJson`)는
  원본과 동일하게 유지했습니다.
- 파일 시스템을 읽지 않고 외부 네트워크도 호출하지 않습니다. 입력은 합성 JSON/스냅샷 배열뿐입니다.
- 테스트와 `samples/` 는 같은 상대 위치(`test/` 와 `samples/`)에 있어야 `samples.test.mjs` 가 동작합니다.
- 원본의 한계는 그대로 유지됩니다: 스냅샷을 신뢰, 경로 정규화/대소문자 처리 없음, 심볼릭 링크·권한·타임스탬프 미검사,
  참조 대상은 매니페스트 존재 여부만 확인, 고아 캐시 제외는 접두사 기반, 대용량 성능 미고려.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/*.js` → `scripts/archive/*.mjs`
   - `test/*.js` → `test/*.mjs`
   - 모든 상대 import 를 `.mjs` 로 변경 (`../src/...` → `../scripts/archive/...`)
   - `package.json` 에 `engines.node >= 20` 추가, `README.md` 의 파일 경로·사용 예 import 경로 갱신
2. **버그 수정**
   - `validateManifest` / `validateSnapshots` / `refs` 검증을 `forEach` 에서 인덱스 `for` 루프로 변경:
     희소 배열(빈 슬롯)이 검증을 통과하던 문제를 수정해 `INVALID_ENTRY` / `INVALID_SNAPSHOT` / `INVALID_PATH` 로 검출합니다.
     비객체 항목을 만났을 때 루프를 중단하지 않고 `continue` 로 다음 항목 검증을 계속합니다.
   - `validatePath` 의 제어 문자 검사에 DEL(`\u007f`)을 추가했습니다.
   - `validateInput` 의 비객체 입력 오류 경로에서 기본 설정의 `ignoreOrphanPrefixes` 배열을 복사해
     `DEFAULT_CONFIG` 의 동결된 배열과 공유하지 않도록 수정했습니다(호출자가 결과 설정을 변경해도 기본값 불변).
3. **테스트 보강 (15건 추가)**
   - 스냅샷 비객체 항목, DEL 제어 문자, 희소 매니페스트/스냅샷/refs, 비객체 항목 다수 수집,
     잘못된 입력의 기본 설정 배열 독립성, `ignoreOrphanPrefixes` 비문자열 항목
   - 비캐시 선택 항목 누락 경고, 고아 무시 접두사 정확 일치, 다중 스키마 오류 집계,
     스키마 오류 시 목록 비움, 손상된 참조 대상의 `BROKEN_REF` 미발생, 깨진 미디어 참조 프록시 복합 이슈,
     손상 사유 중복 방지
   - 제외 고아 파일 마크다운 섹션, 차단·경고 결과 JSON 라운드트립
