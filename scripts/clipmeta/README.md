# 몬타컷 클립 메타데이터·태그 검색 인덱스 검사기 프로토타입

의존성 없는 Node ESM 순수 모듈로 만든 오프라인 편집기 클립 메타데이터·태그 검색 인덱스 검사기다.
합성 클립 데이터만 사용하며 실제 미디어 파일에 접근하지 않는다. 결과는 검수 후 반영되는 제안용이다.

## 실행 방법

```bash
# 전체 단위 테스트 (node:test)
node --test

# 내장 합성 샘플 전체를 마크다운 + JSON으로 출력
node src/cli.js

# 마크다운 요약만 출력
node src/cli.js --format md

# JSON만 출력
node src/cli.js --format json

# 특정 샘플만 실행
node src/cli.js --format md --sample index-stale-mismatch

# 외부 샘플 파일 사용 (배열 또는 { "samples": [...] } 형식)
node src/cli.js --file path/to/samples.json --format json
```

Node.js 20+ (개발 검증: v26.8.1)에서 동작하며 외부 패키지는 사용하지 않는다.

## 파일 구조

| 경로 | 역할 |
| --- | --- |
| `package.json` | ESM 패키지 설정 및 `test`/`report` 스크립트 |
| `src/normalize.js` | 텍스트/태그/색상 라벨 정규화, 한글 자모 합성 |
| `src/validate.js` | 클립 메타데이터 검증, 인덱스 구축, 판정 집계 |
| `src/index-ops.js` | 인덱스 삭제/이름 변경, 원본 대비 정합성 검사 |
| `src/query.js` | 검색 질의 정규화, 필터링, 안정 정렬 |
| `src/report.js` | 시나리오 실행, JSON/마크다운 리포트 생성 |
| `src/cli.js` | 샘플 파일 실행 CLI |
| `data/samples.json` | 합성 샘플 12건 |
| `test/*.test.js` | 단위 테스트 70개 |

## 입력 구조

### 클립 목록

```json
{
  "clips": [
    {
      "id": "c1",
      "name": "여행 브이로그 컷",
      "tags": ["여행", "브이로그", "한글 자막"],
      "rating": 4.5,
      "colorLabel": "blue",
      "shotDate": "2025-03-12",
      "durationSec": 42.5,
      "used": false
    }
  ]
}
```

| 필드 | 기대 형식 | 검증 규칙 |
| --- | --- | --- |
| `id` | 비어 있지 않은 문자열 | 누락/공백/비문자열 → `MISSING_ID` 오류, 중복 → `DUPLICATE_ID` 오류(첫 항목만 인덱스 유지) |
| `name` | 문자열 | 비어 있으면 `INVALID_NAME` 경고 |
| `tags` | 문자열 배열 | 비배열 → `INVALID_TAGS` 경고, 빈 태그 → `EMPTY_TAG` 경고, 정규화 후 중복 → `DUPLICATE_TAG` 경고 |
| `rating` | 0~5 유한수 | 범위 밖/비숫자 → `INVALID_RATING` 오류, 인덱스 값은 `null` |
| `colorLabel` | `none`, `red`, `orange`, `yellow`, `green`, `blue`, `purple` | 미지정 → `none`, 알 수 없는 값 → `UNKNOWN_COLOR_LABEL` 경고 |
| `shotDate` | `YYYY-MM-DD` 실제 달력 날짜 | 형식/존재하지 않는 날짜 → `INVALID_DATE` 오류, 인덱스 값은 `null` |
| `durationSec` | 0 이상 유한수 | 범위 밖/비숫자 → `INVALID_DURATION` 오류, 인덱스 값은 `null` |
| `used` | 불리언 | 비불리언 → `INVALID_USED` 경고, `false`로 처리 |

### 검색 질의

```json
{
  "keyword": "카페",
  "tagsAll": ["카페", "한글 자막"],
  "tagsAny": ["바다", "인터뷰"],
  "ratingMin": 4,
  "colorLabel": "blue",
  "dateFrom": "2025-03-01",
  "dateTo": "2025-04-30",
  "unusedOnly": true,
  "sortBy": "name",
  "sortDir": "asc"
}
```

- 모든 필드는 선택 사항이며, 생략하면 제약 없음/기본 정렬(`name`, `asc`)로 동작한다.
- `tagsAll`은 AND, `tagsAny`는 OR 조건이다. 둘 다 지정하면 모두 만족해야 한다.
- `ratingMin`, `dateFrom`/`dateTo`는 양끝 포함이다.
- `sortBy`: `name`, `rating`, `shotDate`, `durationSec`, `id`.
- `sortDir`: `asc`, `desc`.

### 시나리오 샘플 구조 (`data/samples.json`)

```json
{
  "samples": [
    {
      "id": "index-stale-mismatch",
      "title": "인덱스 갱신 불일치",
      "description": "...",
      "clips": [ /* 인덱스 구축 시점의 클립 */ ],
      "indexOps": [ { "op": "remove", "id": "c3" }, { "op": "rename", "id": "c1", "name": "새 이름" } ],
      "sourceOps": [ { "op": "remove", "id": "c3" } ],
      "query": { "keyword": "브이로그" },
      "expectResultIds": ["c1"],
      "expectOverallStatus": "error",
      "expectFreshnessCodes": ["STALE_INDEX_ENTRY", "INDEX_FIELD_MISMATCH"]
    }
  ]
}
```

- `indexOps`는 검색 인덱스에만, `sourceOps`는 원본 클립 목록에만 적용된다.
- 두 목록이 어긋나면 정합성 검사에서 오래된 항목/누락/필드 불일치를 검출한다.

## 판정 규칙

### 정규화

- 텍스트: Unicode NFC, 소문자화, 연속 공백 1칸 축소, 앞뒤 공백 제거.
- 태그: 위 규칙 + 선행 `#` 제거. 한글 자모 분리 입력(NFD 및 호환 자모 `ㅎㅏㄴㄱㅡㄹ`)은 음절로 합성한 뒤 비교한다.
- 태그 배열: 빈 값 제거, 정규화 기준 중복 제거(첫 순서 유지).
- 색상 라벨: 소문자화 및 공백 정리.

### 검색 매칭

- `keyword`: 정규화된 이름 또는 임의의 태그에 부분 문자열로 포함되면 일치.
- `tagsAll`: 정규화된 모든 태그를 정확히 보유.
- `tagsAny`: 정규화된 태그 중 하나 이상 보유.
- `ratingMin`: 인덱스 평점이 숫자이고 하한 이상(평점 오류로 `null`인 항목은 제외).
- `colorLabel`: 정규화된 라벨과 정확히 일치.
- 기간: `shotDate`가 `dateFrom` 이상 `dateTo` 이하(날짜 오류로 `null`인 항목은 제외).
- `unusedOnly`: `used === false`인 항목만.

### 정렬 안정성

- 1차 키는 `sortBy`/`sortDir`를 따른다.
- `null` 값(검증 오류로 비어 있는 평점/날짜/길이)은 정렬 방향과 무관하게 항상 뒤로 보낸다.
- 1차 키가 같으면 항상 `id` 오름차순(코드 포인트 비교)으로 결정해 입력 순서와 무관하게 결과가 안정적이다.
- 문자열 비교는 로캘 의존 없는 코드 포인트 비교를 사용한다.

### 오류/경고/통과 분류

| 상태 | 의미 |
| --- | --- |
| `error` | 오류 이슈가 1건 이상 |
| `warning` | 오류는 없고 경고 이슈가 1건 이상 |
| `pass` | 오류/경고 없음 |

- 인덱스 구축 결과는 클립별 `clipResults[].status`와 전체 `verdict`를 함께 제공한다.
- 질의 오류(예: 평점 범위 밖, 뒤집힌 기간)는 `error`, 알 수 없는 정렬 옵션이나 타입 불일치는 `warning`으로 기록하고 기본값으로 계속 동작한다.
- 뒤집힌 기간(`dateFrom > dateTo`)은 오류를 기록하고 기간 필터를 해제한다.
- 인덱스 정합성:
  - 삭제된 클립이 인덱스에 남음 → `STALE_INDEX_ENTRY` (error)
  - 원본에 있으나 인덱스에 없음 → `MISSING_INDEX_ENTRY` (error)
  - 인덱스 내 중복 id → `DUPLICATE_INDEX_ENTRY` (error)
  - 이름/태그/평점/라벨/촬영일/길이/사용여부 불일치 → `INDEX_FIELD_MISMATCH` (warning, `fields`에 불일치 필드 목록)

### 주요 사유 코드

| 코드 | 심각도 | 설명 |
| --- | --- | --- |
| `INVALID_CLIPS` | error | 클립 목록이 배열이 아님 |
| `INVALID_CLIP` | error | 클립 항목이 객체가 아님 |
| `MISSING_ID` | error | id 누락/비문자열/공백 |
| `DUPLICATE_ID` | error | 중복 id (첫 항목만 유지) |
| `INVALID_NAME` | warning/error | 이름 누락(경고), 인덱스 이름 변경 시 빈 이름(오류) |
| `INVALID_TAGS` | warning | 태그가 배열이 아님 |
| `EMPTY_TAG` | warning | 빈 태그 |
| `DUPLICATE_TAG` | warning | 정규화 후 중복 태그 |
| `INVALID_RATING` | error | 평점이 0~5 숫자가 아님 |
| `UNKNOWN_COLOR_LABEL` | warning | 허용되지 않은 색상 라벨 |
| `INVALID_DATE` | error | 촬영일이 실제 `YYYY-MM-DD`가 아님 |
| `INVALID_DURATION` | error | 길이가 0 이상 숫자가 아님 |
| `INVALID_USED` | warning | 사용 여부가 불리언이 아님 |
| `INDEX_ENTRY_NOT_FOUND` | warning | 갱신 대상 id가 인덱스에 없음 |
| `STALE_INDEX_ENTRY` | error | 삭제된 클립이 인덱스에 잔존 |
| `MISSING_INDEX_ENTRY` | error | 원본 클립이 인덱스에 누락 |
| `DUPLICATE_INDEX_ENTRY` | error | 인덱스 내 중복 id |
| `INDEX_FIELD_MISMATCH` | warning | 인덱스 항목 필드가 원본과 불일치 |
| `INVALID_QUERY` | warning | 질의가 객체가 아님 |
| `INVALID_QUERY_KEYWORD` | warning | 키워드가 문자열이 아님 |
| `INVALID_QUERY_TAGS` | warning | 질의 태그가 배열이 아님 |
| `EMPTY_QUERY_TAG` | warning | 질의 태그가 빈 값 |
| `INVALID_QUERY_RATING` | error | 평점 하한이 0~5 숫자가 아님 |
| `INVALID_QUERY_COLOR_LABEL` | warning | 질의 라벨이 문자열이 아님 |
| `UNKNOWN_QUERY_COLOR_LABEL` | warning | 알 수 없는 질의 라벨 |
| `INVALID_QUERY_DATE` | error | 질의 날짜 형식 오류 |
| `INVALID_DATE_RANGE` | error | 시작일이 종료일보다 늦음 |
| `INVALID_QUERY_UNUSED` | warning | `unusedOnly`가 불리언이 아님 |
| `UNKNOWN_SORT_KEY` | warning | 알 수 없는 정렬 키 (기본 `name`) |
| `UNKNOWN_SORT_DIR` | warning | 알 수 없는 정렬 방향 (기본 `asc`) |

## 출력 구조

### JSON 리포트

```json
{
  "summary": { "scenarioCount": 12, "pass": 9, "warning": 0, "error": 3 },
  "scenarios": [
    {
      "scenarioId": "basic-keyword",
      "title": "기본 키워드 검색",
      "description": "...",
      "index": {
        "entryCount": 10,
        "entries": [ /* 정규화된 인덱스 항목 */ ],
        "issues": [],
        "clipResults": [ /* 클립별 상태와 이슈 */ ],
        "verdict": { "status": "pass", "counts": { "pass": 10, "warning": 0, "error": 0 } }
      },
      "indexOpsIssues": [],
      "freshness": {
        "issues": [],
        "verdict": { "status": "pass", "counts": { "pass": 0, "warning": 0, "error": 0 } },
        "checkedClips": 10,
        "checkedEntries": 10
      },
      "query": {
        "normalized": { /* 정규화된 질의 */ },
        "issues": [],
        "verdict": { "status": "pass", "counts": { "pass": 2, "warning": 0, "error": 0 } },
        "totalIndexed": 10
      },
      "results": [ /* id, name, tags, rating, colorLabel, shotDate, durationSec, used */ ],
      "resultIds": ["c7", "c2"],
      "overallVerdict": { "status": "pass", "counts": { "pass": 14, "warning": 0, "error": 0 } }
    }
  ]
}
```

### 마크다운 요약

- 전체 시나리오 요약 표(시나리오 id, 제목, 종합 판정, 인덱스 항목 수, 검색 결과 수, 결과 id)
- 시나리오별 종합 판정, 결과 id, 인덱스 구축/갱신/정합성/질의 이슈 목록(한국어 메시지와 사유 코드)

## 샘플 12건

| id | 내용 |
| --- | --- |
| `basic-keyword` | 기본 키워드 검색 |
| `tag-and` | 태그 AND 검색 |
| `tag-or` | 태그 OR 검색 |
| `rating-label` | 평점·라벨 조합 |
| `date-range` | 기간 필터 |
| `unused-only` | 미사용만 검색 |
| `normalized-tag` | 한글 자모 분리 입력 정규화 매칭 |
| `index-stale-mismatch` | 삭제·이름 변경 후 인덱스 갱신 불일치 검출 |
| `index-sync-ok` | 인덱스 갱신 정합 통과 |
| `sort-stability` | 평점 동률 안정 정렬 |
| `validation-errors` | 중복 id·빈 태그·잘못된 평점/날짜 검출 |
| `query-issues` | 잘못된 질의 옵션 검증 |

## 한계

- 실제 미디어 파일, 썸네일, 코덱, 타임라인 편집 상태는 다루지 않는 메타데이터 전용 프로토타입이다.
- 인덱스는 메모리 내 배열 기반이며 영속화(파일/DB)나 증분 색인 최적화는 없다.
- 태그 매칭은 정규화 후 완전 일치(`tagsAll`/`tagsAny`)와 부분 문자열(`keyword`)만 지원하며 형태소 분석, 유의어, 초성 검색은 지원하지 않는다.
- 한글 자모 합성은 호환 자모(ㄱ~ㅎ, ㅏ~ㅣ) 조합을 대상으로 하며, 겹모음/겹받침 조합 규칙은 NFC 합성에 의존한다.
- 문자열 정렬은 로캘 규칙(한글 가나다 정렬 등)이 아닌 코드 포인트 비교이므로 운영체제/로캘에 따라 기대 순서가 다를 수 있다.
- 샘플과 테스트 데이터는 모두 합성 데이터이며 실제 프로젝트나 미디어에 접근하지 않는다.
