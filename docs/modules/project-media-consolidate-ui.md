# project-media-consolidate-ui 통합 노트

DOM·fs·네트워크 의존 없는 순수 ESM 모듈. 실제 복사/이동은 하지 않고 "사용 미디어 모으기" 계획만 계산한다.

## 1. 본체 연결 지점

| 본체 영역 | 호출 API | 비고 |
|---|---|---|
| 프로젝트 사용 미디어 집계 | `classifyMedia({ media, usages })` | 타임라인 클립/구간을 `usages`로 전달. 같은 경로 중복 참조는 자동 합침 |
| "사용 미디어 모으기" 다이얼로그 | `createConsolidationPlan({ media, usages, options })` | `files[]`(대상 이름·포함 용량), `unused[]`, `totals` 표시 |
| 대상 폴더/파일명 충돌 처리 | `resolveUniqueFolderName`, `resolveUniqueName`, `allocateUniqueNames` | 폴더는 끝에 ` (n)`, 파일은 확장자 앞에 ` (n)` |
| 사용 구간 잘라내기 옵션 | `computeEffectiveSegments(segments, { durationMs, handleMs })` | 핸들 포함 병합 구간·길이 계산. 계획에서는 `options.mode:'trim'` |
| 계획 저장/복원·AI 지시 | `serializePlan`, `deserializePlan`, `runConsolidateRecipe` | 버전 `PLAN_VERSION=1` JSON, 레시피 `action` 지원 |

## 2. 핵심 API

- `normalizePath(path)` → POSIX 스타일 경로 정규화(`\`→`/`, `//`·`./`·끝 `/` 제거).
- `classifyMedia({ media, usages })` → `{ used, unused, duplicatesMerged, totals }`
  - 미디어: `{ id?, path?, name?, sizeBytes?, durationMs?, hash?, used?, segments? }`
  - `used`: `used:true`, `segments` 존재, 또는 `usages`에 `mediaId` 참조가 있을 때.
  - 중복 합치기 키: 정규화 경로 → (경로 없으면) 소문자 해시 → (둘 다 없으면) `id`.
  - `totals`: `inputMediaCount, fileCount, usedFileCount, unusedFileCount, duplicateReferencesMerged, totalBytes, usedBytes, unusedBytes`.
- `computeEffectiveSegments(segments, { durationMs, handleMs })` → `{ segments, totalMs, handleMs }`
  - `handleMs`(여유 구간) 음수/비숫자 → 0, 구간은 `[0, durationMs]`로 클램프, 겹침/인접 구간 병합.
- `createConsolidationPlan({ media, usages, options })` → `{ targetFolder, mode, handleMs, files, unused, totals }`
  - `options`: `targetFolder`(기본 `consolidated-media`), `existingFolders`, `mode`(`copy`|`trim`), `handleMs`.
  - `files[]`: `{ id, sourcePath, targetName, sizeBytes, durationMs, segments, includedMs, includedBytes, mergedIds }`.
  - `trim` 모드: 구간이 있는 파일만 잘라내고 `includedBytes = round(sizeBytes * totalMs / durationMs)`. 구간 없는 `used` 파일은 원본 전체.
  - `totals`에 `includedMs`, `includedBytes`가 추가된다.
- `serializePlan(plan)` → JSON 문자열(`version` 포함) / `deserializePlan(json|object)` → plan. 버전 불일치 시 `UNSUPPORTED_PLAN_VERSION`.
- `runConsolidateRecipe(recipe)` → `action: plan | classify | names | trim | serialize | deserialize`.

## 3. 통합 시 주의점

- 입력 객체는 변경하지 않는다. 결과는 새 객체/배열이며, `media` 순서와 무관하게 `path || name`, `id` 사전순으로 정렬된다.
- 파일명 충돌 비교는 대소문자를 무시한다(macOS/Windows 대비). `a.mp4`와 `A.MP4`는 충돌로 처리된다.
- `files[].segments`는 `trim` 모드에서만 채워진다(`copy` 모드는 빈 배열).
- 미디어 0개/경로 없는 항목 허용. 경로 없는 항목은 이름이 `media-<id>`로 폴백되고 서로 합쳐지지 않는다(같은 해시 제외).
- 실제 파일 복사·미디어 재연결·아카이브 준비는 이 모듈 범위 밖이다. `files[]`를 그대로 실행 계층에 넘긴다.
