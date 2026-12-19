# 몬타컷 자동저장·복구 스냅샷 무결성 검사기 통합 준비본

의존성 없는 Node.js ESM 순수 모듈입니다. 합성 메타데이터만으로 자동저장 스냅샷의 무결성을 검사하고, 복구 후보 순위·제외 사유·경고·보관 정책(최근 N개 유지 및 시간 간격 솎기)을 계산해 JSON 복구 계획과 마크다운 요약을 출력합니다.

> 실제 미디어 파일이나 프로젝트 데이터에는 접근하지 않으며, 결과는 검수 후 반영하기 위한 제안입니다.

## 요구 사항

- Node.js 18 이상 (Node 26에서 검증)
- 추가 의존성 없음

## 사용법

### CLI

```bash
# JSON 복구 계획 출력 (기본 형식)
node scripts/autosave/cli.mjs samples/autosave/normal.json

# 마크다운 요약 출력
node scripts/autosave/cli.mjs samples/autosave/latest-corrupt-fallback.json --format markdown

# 표준입력 사용
cat samples/autosave/empty-list.json | node scripts/autosave/cli.mjs - --format json

# 파일로 저장
node scripts/autosave/cli.mjs samples/autosave/retention-thinning.json --format markdown --out plan.md

# 도움말
node scripts/autosave/cli.mjs --help
```

옵션:

| 옵션 | 설명 |
| --- | --- |
| `--format json\|markdown` | 출력 형식 (기본값 `json`) |
| `--out <file>` | 출력 파일 경로 (미지정 시 표준출력) |
| `--help`, `-h` | 사용법 표시 |

종료 코드: 성공 `0`, 파일 읽기/JSON 파싱/입력 검증 실패 `1`.

### 모듈 API

```js
import { buildRecoveryPlan, renderMarkdown } from './scripts/autosave/index.mjs';

const plan = buildRecoveryPlan({
  projectId: 'my-project',
  lastManualSaveRevision: 10,
  supportedSchemaVersions: [1, 2],
  policy: { keepRecent: 5, minIntervalMinutes: 30 },
  snapshots: [
    {
      id: 'autosave-1',
      createdAt: '2026-12-16T09:00:00Z',
      projectRevision: 9,
      schemaVersion: 2,
      checksumMatches: true,
      sizeBytes: 120000,
      referencedMediaCount: 3,
      missingMediaCount: 0,
    },
  ],
});

const markdown = renderMarkdown(plan);
```

내보내는 함수: `normalizeInput`, `evaluateSnapshots`, `applyRetention`, `compareRecency`, `buildRecoveryPlan`, `renderMarkdown`, `parseIsoTimestamp`.

## 입력 구조

입력은 다음 두 형식 중 하나입니다.

1. 스냅샷 배열
2. 설정 객체

```json
{
  "projectId": "synthetic-normal",
  "lastManualSaveRevision": 10,
  "supportedSchemaVersions": [1, 2],
  "policy": { "keepRecent": 5, "minIntervalMinutes": 30 },
  "snapshots": [
    {
      "id": "normal-001",
      "createdAt": "2026-12-16T09:00:00Z",
      "projectRevision": 8,
      "schemaVersion": 2,
      "checksumMatches": true,
      "sizeBytes": 120000,
      "referencedMediaCount": 3,
      "missingMediaCount": 0,
      "lastManualSaveRevision": 8,
      "corrupted": false
    }
  ]
}
```

### 최상위 필드

| 필드 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `snapshots` | 예(객체 형식) | - | 스냅샷 배열. 배열 형식 입력에서는 입력 자체가 목록 |
| `projectId` | 아니오 | `null` | 문자열 프로젝트 식별자 |
| `lastManualSaveRevision` | 아니오 | `null` | 프로젝트 전역 마지막 수동 저장 리비전 (0 이상 정수 또는 `null`) |
| `supportedSchemaVersions` | 아니오 | `[1, 2]` | 지원 스키마 버전의 비어 있지 않은 정수 배열 |
| `policy.keepRecent` | 아니오 | `5` | 최근 유지 개수 (1 이상 정수) |
| `policy.minIntervalMinutes` | 아니오 | `30` | 솎기 최소 시간 간격(분, 0 이상 유한 숫자) |

### 스냅샷 필드

| 필드 | 필수 | 형식 | 설명 |
| --- | --- | --- | --- |
| `id` | 예 | 비어 있지 않은 문자열 | 스냅샷 식별자 |
| `createdAt` | 예 | ISO 8601 시각 문자열 | 예: `2026-12-16T09:00:00Z`, `...+09:00` |
| `projectRevision` | 예 | 0 이상 정수 | 프로젝트 리비전 |
| `schemaVersion` | 예 | 1 이상 정수 | 스냅샷 스키마 버전 |
| `checksumMatches` | 예 | 불리언 | 체크섬 일치 여부 |
| `sizeBytes` | 예 | 1 이상 정수 | 스냅샷 크기(바이트) |
| `referencedMediaCount` | 예 | 0 이상 정수 | 참조 미디어 수 |
| `missingMediaCount` | 예 | 0 이상 정수 | 누락 미디어 수 (`referencedMediaCount` 이하) |
| `lastManualSaveRevision` | 아니오 | 0 이상 정수 또는 `null` | 스냅샷별 수동 저장 리비전. 전역 값을 덮어씀 |
| `corrupted` | 아니오 | 불리언 | `true`이면 구조 손상으로 제외 |

최상위 구조·정책 오류는 예외를 던집니다. 개별 스냅샷의 필드 누락·형식 오류는 예외를 던지지 않고 해당 스냅샷을 `구조_손상`으로 제외합니다.

## 판정 규칙

### 제외 사유 (오류)

아래 중 하나라도 해당하면 복구 후보에서 제외되며 스냅샷 상태는 `오류`입니다.

| 사유 코드 | 조건 |
| --- | --- |
| `구조_손상` | 필수 필드 누락/형식 오류, `id` 누락, `createdAt` 비 ISO 형식, `sizeBytes <= 0`, `missingMediaCount > referencedMediaCount`, `corrupted: true`, 비객체 항목 등 |
| `체크섬_불일치` | `checksumMatches === false` |
| `스키마_비호환` | `schemaVersion`이 `supportedSchemaVersions`에 없음 |
| `미디어_누락` | `missingMediaCount > 0` |

여러 사유가 동시에 있으면 모두 누적합니다.

### 경고 (제외하지 않음)

| 사유 코드 | 조건 |
| --- | --- |
| `수동저장보다_오래됨` | `projectRevision <` 유효한 마지막 수동 저장 리비전(스냅샷별 값 우선, 없으면 전역 값) |
| `리비전_역행` | 입력 순서상 직전 비교 가능한 스냅샷보다 `projectRevision`이 낮음 |
| `시각_역행` | 입력 순서상 직전 비교 가능한 스냅샷보다 `createdAt`이 이전 |
| `중복_ID` | 같은 `id`가 앞에 이미 존재 |

입력 순서를 자동저장 생성 순서로 간주해 역행을 검사합니다. 시각/리비전이 유효한 스냅샷만 비교 대상에 포함되며, 제외된 스냅샷도 비교 사슬에 포함됩니다.

### 복구 후보 순위

- 제외 사유가 없는 정상 스냅샷만 후보가 됩니다.
- 정렬: `createdAt` 내림차순 → `projectRevision` 내림차순 → 입력 인덱스 오름차순.
- 1순위를 `recommended`로 추천하며 사유 코드는 `최신_정상본`, 나머지는 `차순위_정상본`입니다.
- 경고가 있어도 후보에서 제외되지 않습니다.

### 보관 정책

1. 정상 스냅샷을 최신순(위 정렬과 동일)으로 정렬합니다.
2. 최신 `keepRecent`개를 `최근_N개_유지`로 유지합니다.
3. 남은 정상 스냅샷은 직전에 유지된 스냅샷과의 시간 차이가 `minIntervalMinutes` 이상이면 `시간간격_유지`로 유지하고 기준 시각을 갱신합니다.
4. 간격에 미달하면 `시간간격_미충족_삭제`로 삭제 후보가 됩니다.
5. 제외된 스냅샷은 항상 `손상본_삭제`(및 원래 제외 사유 코드)로 삭제 후보가 됩니다.

### 전체 상태

- `오류`: 복구 후보가 하나도 없음(빈 목록 포함). 빈 목록은 `notices`에 `빈_목록`을 기록합니다.
- `경고`: 후보가 있으나 제외 스냅샷·경고·알림이 하나 이상 있음.
- `통과`: 후보가 있고 제외·경고·알림이 없음.

## 출력 구조 (JSON)

```json
{
  "projectId": "synthetic-normal",
  "status": "통과",
  "summary": {
    "total": 3,
    "healthyCount": 3,
    "excludedCount": 0,
    "candidateCount": 3,
    "warningCount": 0,
    "recommendedId": "normal-003",
    "recommendedRevision": 10,
    "recommendedCreatedAt": "2026-12-16T09:20:00Z",
    "status": "통과",
    "manualSave": {
      "lastManualSaveRevision": 10,
      "manualSaveIsNewerThanRecommended": false,
      "olderCandidateCount": 0
    }
  },
  "recommended": {
    "rank": 1,
    "index": 2,
    "id": "normal-003",
    "createdAt": "2026-12-16T09:20:00Z",
    "projectRevision": 10,
    "schemaVersion": 2,
    "sizeBytes": 126000,
    "referencedMediaCount": 3,
    "missingMediaCount": 0,
    "reasonCodes": ["최신_정상본"],
    "reasonMessages": ["정상 스냅샷 중 가장 최신입니다."],
    "warningCodes": [],
    "warningMessages": []
  },
  "candidates": [],
  "excluded": [{ "index": 0, "id": "snap-1", "codes": [], "messages": [] }],
  "warnings": [{ "index": 0, "id": "snap-1", "code": "...", "message": "..." }],
  "anomalies": {
    "revisionRegressions": [{ "index": 0, "id": "snap-1", "message": "..." }],
    "timeRegressions": []
  },
  "retention": {
    "policy": { "keepRecent": 5, "minIntervalMinutes": 30 },
    "keep": [{ "index": 0, "id": "snap-1", "createdAt": "...", "projectRevision": 1, "reasonCodes": ["최근_N개_유지"], "reasonMessages": ["..."] }],
    "delete": []
  },
  "classifications": [{ "index": 0, "id": "snap-1", "status": "통과", "codes": [], "messages": [] }],
  "notices": []
}
```

- `recommended`는 `candidates[0]` 또는 `null`입니다.
- `classifications[].status`는 스냅샷별로 `통과` / `경고` / `오류` 중 하나입니다.
- 마크다운 요약은 위 JSON을 바탕으로 요약·후보 순위·제외 목록·경고/이상·수동 저장 비교·보관 정책·스냅샷별 분류 표를 출력합니다.

## 합성 샘플

`samples/autosave/`에 10건의 합성 시나리오가 있습니다.

| 파일 | 시나리오 |
| --- | --- |
| `normal.json` | 정상 스냅샷, 통과 |
| `latest-corrupt-fallback.json` | 최신 손상 후 차순위 복구 |
| `all-corrupt.json` | 전부 손상, 추천 없음 |
| `schema-incompatible.json` | 스키마 비호환 제외 |
| `revision-regression.json` | 리비전 역행 검출 |
| `retention-thinning.json` | 보관 정책 최근 N개·시간 간격 솎기 |
| `empty-list.json` | 빈 목록 |
| `manual-save-newer.json` | 수동 저장이 자동저장보다 최신 |
| `time-regression.json` | 시각 역행 검출 |
| `missing-media.json` | 참조 미디어 누락 제외 |

## 테스트

```bash
node --test
# 또는
npm test
```

`node --test` 단위 테스트만 사용하며, 현재 123개 테스트가 모두 통과합니다. (원본 99건 + 통합 경계·회귀 24건)

## 한계

- 합성 메타데이터 기반 프로토타입이며 실제 파일 내용·체크섬을 직접 계산하지 않습니다. `checksumMatches`, `sizeBytes` 등은 입력으로 주어지는 값으로 가정합니다.
- 손상 판정은 필드 형식 검사와 `corrupted` 플래그에 의존하며, 스냅샷 내부 페이로드 구조를 검증하지 않습니다.
- 시각·리비전 역행은 입력 배열 순서를 생성 순서로 간주해 검사합니다. 입력 순서가 보장되지 않으면 결과가 달라질 수 있습니다.
- 수동 저장본 자체는 스냅샷 목록에 포함되지 않으며, 리비전 비교 경고만 제공합니다.
- 보관 정책은 순수 함수로 계산된 삭제 후보이며 실제 파일 삭제를 수행하지 않습니다.
- 시간대는 ISO 8601 오프셋을 포함해 절대 시각으로 비교하지만, 표시 문자열은 입력값을 그대로 유지합니다.
- 대용량 목록 최적화나 영속 저장소 연동은 범위에 포함하지 않습니다.
