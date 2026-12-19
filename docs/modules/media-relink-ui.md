# media-relink-ui 통합 노트

DOM·fs·네트워크 의존 없는 순수 ESM 모듈. 본체에서는 아래 4개 지점에만 연결하면 된다.

## 1. 본체 연결 지점

| 본체 영역 | 호출 API | 비고 |
|---|---|---|
| 오프라인 미디어 목록 패널 | `createOfflineItem`, `buildRelinkView` | 목록 렌더링 시 `items[].displayStatus`, `displayLabel`, `actions.*`만 사용 |
| 후보 스캔/검색 완료 | `rankCandidates`, `matchItem` | 스캔 결과를 `candidatesByItemId[itemId]`로 전달 |
| "폴더 다시 연결" 피커 | `relinkFolder` / `batchRelink` | 폴더 선택 시 `sourceDir`→`targetDir` 매핑 1건으로 호출 |
| 실행 취소(Undo) | `result.snapshot` + `undoRelink` | 배치 결과의 스냅샷을 undo 스택에 보관, 실행 시 `items` 복원 |

차단 처리: `project: { locked, readOnly }`를 넘기면 `locked` → `LOCKED_PROJECT`, `readOnly` → `READ_ONLY`로 모든 변경 액션이 비활성화되고 배치 결과는 항목별 `failed`로 반환된다.

## 2. 핵심 API

- `createOfflineItem(input)` → 정규화된 항목. 필수: `id`, `originalPath`. 선택: `filename`(경로에서 파생), `sizeBytes`, `durationMs`, `hash`, `status`.
- `rankCandidates(item, candidates, options)` → `{ ranked, eligible, excluded, top, duplicatePaths, duplicateHashes }`
- `matchItem(item, candidates, options)` → `outcome`: `matched | requires_force | no_candidate | below_threshold | force_not_allowed | already_connected | skipped`
- `batchRelink({ items, folderMappings, candidates, project, options })` → `{ results, items, summary, snapshot, blockedReason }`
  - `folderMappings: [{ sourceDir, targetDir, candidates? }]`; `candidates` 생략 시 전역 후보를 `targetDir`로 필터.
  - 같은 `sourceDir`의 오프라인 항목 전체가 자동 매칭 대상. 결과는 항목별 `success | failed | skipped | already_connected` + `reason`.
- `relinkFolder({ items, sourceDir, targetDir, candidates, project, options })` → 위 배치의 단일 폴더 래퍼.
- `buildRelinkView({ items, candidatesByItemId, project, options })` → 항목별 `displayStatus`/`actions`, `progress`(`ratio`=처리됨(connected+skipped)/전체, `connectedRatio`), `snapshot`.
- `createUndoSnapshot(items)` / `undoRelink(items, snapshot)` → 이전 연결 상태 복원.
- `runRelinkRecipe(recipe)` → `action: rank | match | batch | folder | view | undo` JSON 레시피 실행 (AI/CLI 호출용).

## 3. 옵션·규칙 요약

- `options.threshold` 기본 `40`, `options.force` 기본 `false`.
- 점수: 해시 일치 +100 / 불일치 -15, 파일명 exact +40·대소문자 +35·정규화 +30·유사도×20, 크기 일치 +30·불일치 0, 재생길이 일치 +5·불일치 -5.
- 크기 또는 해시 불일치 후보는 `requiresForce: true`. `force: true`로만 연결되며 `warnings`에 `SIZE_MISMATCH`/`HASH_MISMATCH`가 남는다.
- 강제 연결 허용 조건: 파일명이 조금이라도 유사하거나 해시가 일치. 아니면 `FORCE_NOT_ALLOWED`.
- 중복 후보: 같은 경로는 1개로 합치고 `DUPLICATE_CANDIDATE` 경고. 다른 경로 동일 해시/동점 최상위는 `AMBIGUOUS_TOP` 경고 후 경로·id 사전순으로 결정적 선택.
- 입력 객체는 변경하지 않는다(모든 함수 순수). `options.force` 외에는 전역 상태 없음.

## 4. 레시피 예시

```json
{
  "action": "folder",
  "items": [{ "id": "i1", "originalPath": "/old/a.mp4", "sizeBytes": 1000 }],
  "sourceDir": "/old",
  "targetDir": "/new",
  "candidates": [{ "id": "c1", "path": "/new/a.mp4", "sizeBytes": 1000 }],
  "project": { "locked": false, "readOnly": false }
}
```

반환의 `snapshot`을 그대로 `{ "action": "undo", "items": ..., "snapshot": ... }`에 넘기면 되돌리기 완료.
