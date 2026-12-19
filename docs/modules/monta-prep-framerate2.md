# INTEGRATION — 프레임레이트 변환·풀다운 패턴 모듈 통합 준비본

원본: `~/cb-work/montacut-framerate-pulldown-20261217/` (읽기만, 수정 없음)
작업 위치: `~/cb-work/monta-prep-framerate2/`

## 파일 목록
- `scripts/framerate/framerate-check.mjs` — 파서 + 변환 매핑 생성 + 케이던스/저더/중복·누락 판정 (순수 함수, 외부 의존성 0, Node ESM)
- `scripts/framerate/framerate-check.test.mjs` — 원본 테스트 이식 (`node:test`, 27개)
- `INTEGRATION.md` — 이 문서

## 테스트 실행 결과
명령:
```bash
cd ~/cb-work/monta-prep-framerate2
node --test scripts/framerate
```

결과: **27 tests / 27 pass / 0 fail** (`node v26.8.1`)
- suites 0, cancelled 0, skipped 0, todo 0

## 통합 시 복사 위치
- `scripts/framerate/framerate-check.mjs` → 본체 `scripts/framerate/framerate-check.mjs`
- `scripts/framerate/framerate-check.test.mjs` → 본체 `scripts/framerate/framerate-check.test.mjs`
- 본체에 `scripts/framerate/` 디렉터리가 없으면 신규 생성.
- 본체 루트에서 `node --test scripts/framerate` 또는 전체 `node --test`로 실행 가능.

## 주의점
- 원본과 동일하게 합성/수학적 모델이며 외부 의존성·네트워크 호출이 없다. `.mjs`이므로 본체 `package.json`의 `"type"` 설정과 무관하게 ESM으로 동작한다.
- 테스트는 `node:test` / `node:assert/strict`만 사용한다. 본체 테스트 러너가 `*.test.mjs`를 자동 탐색하지 않으면 `node --test scripts/framerate/*.test.mjs`로 명시 실행한다.
- `analyzeConversion`은 입력 객체를 변경하지 않으며, `mapping[]`을 프레임 수만큼 반환하므로 긴 타임라인에서는 메모리 사용량이 프레임 수에 비례한다(원본과 동일).
- 원본은 0.5~1000fps 범위 밖, 음수/비정수 프레임 수, 잘못된 패턴을 오류로 처리한다. 판정 로직·임계값·사유 코드는 원본과 동일하게 유지했다.

## 원본과 달라진 점
- 파일 확장자: `.js` → `.mjs` (본체 `scripts/<dir>/*.mjs` 패턴에 맞춤).
- 테스트 import 경로: `./framerate-check.js` → `./framerate-check.mjs` (그 외 테스트 내용·단언 변경 없음, 추가 테스트 없음).
- 구현 로직·임계값·출력 구조·사유 코드: 변경 없음 (원본 파일을 그대로 복사).
- `package.json`/`README.md`/`RESULT.md`는 산출물을 작게 유지하기 위해 이식하지 않았다.
