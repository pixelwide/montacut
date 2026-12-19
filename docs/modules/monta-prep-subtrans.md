# INTEGRATION — 몬타컷 자막 번역 확장률·표시 시간 정합 검사기 통합 준비

원본 `~/cb-work/montacut-subtitle-translation-expansion-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-subtrans/`)에 본체 `scripts/subtitle/` 통합용 JS(ESM) 준비본을 만들었습니다.
본체 main 은 직접 수정·커밋하지 않았습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/subtitle/`)

- `scripts/subtitle/rules.mjs` — `EPS`, 기본 규칙 상수, `Cue`, `Rules`(검증 포함), `target_lang`, `rules_from_dict`, `cues_from_dicts`
- `scripts/subtitle/report.mjs` — `Finding`, `Report`(`errors`/`warnings`/`ok`, `to_dict()`)
- `scripts/subtitle/checks.mjs` — 판정 규칙 본체: `count_chars`, `normalize_number`, `extract_numbers`, `extract_units`, `extract_proper_nouns`, `check_expansion`, `check_timing`, `check_lines`, `check_entities`, `check_timeline`, `check_cues`
- `scripts/subtitle/index.mjs` — 공개 API 재수출
- `scripts/subtitle/cli.mjs` — JSON CLI (`main(argv, io)`), 종료 코드 0/1/2

### 검증·참고 자료 (이 폴더 기준)

- `test/helpers.mjs` — 테스트용 합성 큐 헬퍼(`makeCue`, `codes`)
- `test/expansion.test.mjs` — 확장률·글자 수 (11개: 원본 6 + 보강 5)
- `test/timing.test.mjs` — 표시 시간·CPS·규칙 검증 (11개: 원본 5 + 보강 6)
- `test/lines.test.mjs` — 줄 수·줄 길이·줄바꿈 (15개: 원본 4 + 보강 11)
- `test/entities.test.mjs` — 숫자·단위·고유명사 (14개: 원본 4 + 보강 10)
- `test/timeline.test.mjs` — 구간 겹침·간격 (11개: 원본 3 + 보강 8)
- `test/report.test.mjs` — 리포트 직렬화·딕셔너리 파싱 (9개: 원본 2 + 보강 7)
- `test/cli.test.mjs` — CLI 종료 코드·오류·서브프로세스 (6개: 원본 1 + 보강 5)
- `package.json` — ESM 설정 및 `test`/`check` 스크립트
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 5개(`scripts/subtitle/*.mjs`) → 본체 `scripts/subtitle/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 테스트 import 가 `../scripts/subtitle/...` 상대 경로이므로 테스트와 `scripts/subtitle/` 의 상대 위치를 유지해야 합니다.
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인. `scripts` 예시:
  - `"test": "node --test"`
  - `"check": "node scripts/subtitle/cli.mjs"`
- CLI 사용법: `node scripts/subtitle/cli.mjs <cues.json>` (error 있으면 종료 코드 1, 사용법/입력 오류 2)

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **78 tests / 78 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
  - `test/*.test.mjs` 의 실제 테스트 케이스는 **77개**(원본 25개 1:1 대응 + 보강 52개)이며,
    `node --test` 는 `test/helpers.mjs` 도 파일 단위 통과 1건으로 집계해 78으로 표시됩니다.
  - 케이스만 세려면 `node --test test/*.test.mjs` → **77 pass / 0 fail**
- 원본 Python 테스트도 확인: `python3 -m unittest -v test_subtitle_checker.py` → **25 tests / OK**
- 원본 25개 테스트 대응:
  - `TestExpansion` 6개 → `test/expansion.test.mjs` (같은 테스트 이름 유지)
  - `TestTiming` 5개 → `test/timing.test.mjs`
  - `TestLines` 4개 → `test/lines.test.mjs`
  - `TestEntities` 4개 → `test/entities.test.mjs`
  - `TestTimeline` 3개 → `test/timeline.test.mjs`
  - `TestReportAndIO` 3개 → `test/report.test.mjs`(2개) + `test/cli.test.mjs`(1개)
- 동등성 추가 확인(로컬 차등 검증): 합성 큐 14개 코퍼스에서 Python 원본과 JS 준비본의
  `ok`, `error_count`, `warning_count`, 모든 finding 의 `code`/`severity`/`cue_id`/`details` 가
  26건 전부 일치했습니다(아래 "원본과 달라진 점"의 줄바꿈 오탐 수정 케이스 제외).
- CLI 스모크 확인:
  - 정상 JSON 입력 → `{"ok": true, ...}` 출력, 종료 코드 0
  - 인자 없음 → stderr 사용법 출력, 종료 코드 2
  - 파일 없음/JSON 파싱 오류/규칙 검증 오류 → stderr 메시지, 종료 코드 2

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
  (ASCII 경계 검사에 lookbehind, 유니코드 숫자에 `\p{Nd}` 를 사용하므로 Node 20+ 를 가정합니다.)
- 공개 API 이름·필드명·사유 코드·심각도·임계값·JSON 키(`ok`, `error_count`, `warning_count`,
  `findings`, `code`, `severity`, `cue_id`, `message`, `details`)는 원본과 동일하게 유지했습니다.
  Python snake_case 이름을 그대로 사용합니다(`count_chars`, `check_cues`, `lang_pair`, `proper_nouns` 등).
- 생성자는 JS 관례에 맞춰 객체 인자를 받습니다:
  `new Cue({ id, start, end, source, target, lang_pair })`, `new Rules({ cps_limit: ... })`,
  `new Finding({ code, severity, cue_id, message, details })`, `new Report(findings)`.
- `main(argv, io)` 는 테스트를 위해 `io.stdout`/`io.stderr`(`{ write(s) }`)를 주입할 수 있습니다.
  기본값은 `process.stdout`/`process.stderr` 이며 반환값은 종료 코드입니다.
- 파일 시스템 접근은 CLI 의 입력 JSON 읽기뿐이며, 검사 로직은 순수 함수입니다. 외부 네트워크·인증·결제·
  개인정보 없이 합성 데이터만 사용합니다.
- 원본의 한계를 그대로 유지했습니다:
  - `UNIT_RE` 자체는 대소문자 구분 매칭입니다. `mL`/`ml`, `°C`/`℃` 처럼 목록에 있는 표기만 인식하고
    `10 KM`, `20 ML` 처럼 목록에 없는 대문자 표기는 단위로 추출되지 않아 누락 경고가 날 수 있습니다
    (매칭된 단위만 소문자로 비교).
  - `expansion_ranges` 는 `lang_pair` 문자열을 그대로 조회하므로 `"ko -> ja"` 처럼 화살표 주변에
    공백이 있으면 기본 범위로 폴백합니다.
  - 한국어 조사가 공백 없이 붙은 분리(`사과\n를먹었다`)는 경고하지 않습니다.
  - 고유명사 추출은 라틴 문자 기반이며, 한글 고유명사는 `Rules.proper_nouns` 에 명시해야 합니다.
    문장 첫머리(문자열 시작 또는 `. ! ? " '` 뒤)의 일반 대문자 단어는 고유명사로 보지 않습니다.
  - SRT/VTT 파서, 프레임 정밀도, 렌더링 폭(픽셀)은 다루지 않습니다.
- 테스트는 `import.meta.url` 기준 상대 경로를 사용하므로 어느 디렉터리에서 실행해도 동작합니다.
  단, 테스트와 `scripts/subtitle/` 의 상대 위치(`../scripts/subtitle/`)는 유지해야 합니다.

## 원본과 달라진 점

1. **경로·확장자·모듈 분리**
   - 단일 `subtitle_checker.py` 를 `scripts/subtitle/*.mjs` 5개 모듈로 분리하고 상대 import 를 `.mjs` 로 정리했습니다.
   - `test_subtitle_checker.py` 를 `node:test` 기반 `test/*.test.mjs` 로 옮겼습니다.
   - `package.json` 을 ESM(`"type": "module"`)으로 추가했습니다.
   - CLI 사용법 문구의 경로를 `node scripts/subtitle/cli.mjs <cues.json>` 로 변경했습니다.

2. **버그 수정 — 첫 줄 조사·접속사 오탐**
   - 원본 `check_lines` 는 1번째 줄에도 `_line_break_token` 을 적용해, 줄바꿈이 전혀 없는 큐의 첫 줄이
     `그리고`, `를` 등으로 시작하면 `LINE_BREAK_BEFORE_FUNCTION_WORD` 경고
     (`1번째 줄이 '그리고' 앞에서 분리되었습니다.`)를 냈습니다.
     이는 "다음 줄이 조사·접속사 앞에서 분리된 경우"라는 규칙 설명과 맞지 않는 오탐입니다.
   - JS 준비본은 2번째 줄부터만 줄바꿈 토큰을 검사하도록 수정했습니다.
     영향 범위: 첫 줄이 금지 토큰으로 시작하는 큐에서 해당 경고 1건이 사라짐. 그 외 판정은 동일합니다.
   - 관련 테스트: `test/lines.test.mjs` 의
     `first line starting with conjunction or particle is not flagged (bug fix)`.

3. **규칙·입력 검증 강화 (원본은 암묵 통과/예외)**
   - `Rules.validate()`: `expansion_ranges`/`default_expansion_range` 값이 길이 2의 숫자 배열이 아니거나
     `NaN` 인 경우에도 `Error` 를 던집니다(원본은 언패킹 오류 또는 비교가 조용히 통과).
     숫자 필드의 `NaN` 도 오류로 처리합니다. `Infinity` 는 원본처럼 허용됩니다.
   - `cues_from_dicts()`: 필수 필드(`id`,`start`,`end`,`source`,`target`) 누락, 비객체 항목,
     숫자로 변환 불가한 `start`/`end` 를 명확한 메시지의 `Error` 로 처리합니다.
   - `Rules` 생성 시 배열/딕셔너리 기본값을 복제해 인스턴스 간 공유 변이를 막았습니다.
   - 원본의 `ValueError` 는 JS `Error` 로 대응됩니다(메시지 문구는 대부분 동일).

4. **CLI 오류 처리**
   - 원본은 인자 없음만 종료 코드 2이고, 파일 없음/JSON 오류는 예외 트레이스백(종료 코드 1)이었습니다.
   - JS CLI 는 파일 읽기·JSON 파싱·스키마·규칙 검증 오류를 stderr 메시지와 함께 **종료 코드 2** 로 처리합니다.
     정상 통과 0, error 판정 1 은 동일합니다.
   - `main` 이 스트림을 주입받을 수 있고 종료 코드를 반환합니다(원본은 stdout 리다이렉트로 테스트).

5. **유니코드·문자열 동등성 처리**
   - Python `\d` 와 동등하게 유니코드 십진 숫자(`\p{Nd}`)를 인식하고, 정규화 시 ASCII 숫자로 변환합니다
     (예: `１,２００` → `1200`). `str.isdigit()`/`int()` 대응.
   - 글자 수는 UTF-16 코드 유닛이 아니라 코드 포인트 수로 셉니다(Python `len` 대응, 예: 이모지 1자).
   - `str.splitlines()` 의 유니코드 줄 경계(`\r\n`, `\r`, `\v`, `\f`, `\x1c`~`\x1e`, `\x85`, `\u2028`, `\u2029`)와
     끝 줄바꿈 뒤 빈 줄 없음 동작을 재현했습니다.
   - 정렬은 Python `sorted()` 와 같은 코드 포인트 순서 비교를 사용합니다.
   - `target_lang` 은 첫 `->` 이후 전체를 취합니다(Python `split("->", 1)` 대응).

6. **표시상 미세 차이 (판정 결과에는 영향 없음)**
   - `details.ratio`/`cps`/`overlap`/`gap` 의 4자리 반올림은 JS `Math.round` 기반이라 Python 의
     반올림-짝수(banker's rounding)와 정확히 절반인 극단값에서 1e-4 단위로 다를 수 있습니다.
   - 메시지 문자열의 숫자 표기가 다를 수 있습니다(예: Python `17.0` vs JS `17`).
   - JSON 직렬화는 `JSON.stringify(..., null, 2)` 를 사용하며 `ensure_ascii=False` 와 같이 한글을 이스케이프하지
     않습니다. 숫자 `17.0` 은 `17` 로 출력됩니다. 키 구조와 값의 의미는 동일합니다.
   - 테스트 개수는 원본 25개 + 보강 52개 = 77개(파일 단위 집계 포함 78개)입니다.
