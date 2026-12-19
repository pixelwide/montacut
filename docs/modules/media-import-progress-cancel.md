# 통합 메모 (media-import-progress-cancel)

DOM·I/O 의존 없는 순수 ESM 모듈: `src/modules/media-import-progress-cancel.mjs`
본체에서는 UI 상태 → 모듈 호출 → 결과 렌더 순서로만 연결한다.

## 본체 연결 지점

1. **가져오기 시작**: 파일 목록을 `createImportState(files)`로 정규화(빈 목록·음수 바이트·중복 파일 방어). 각 파일은 `pending`으로 시작.
2. **파일별 실행 루프**: `startFileImport` → 복사 중 `updateFileImportProgress` → `advanceFileImport`(복사→분석→완료). 실패 시 `failFileImport`, 재시도 버튼은 `retryFileImport`.
3. **진행률 UI**: `computeImportProgress(state)`로 전체 진행률(`basis: bytes | count | indeterminate`, `percent: number | null`), `buildImportView(state)`로 파일별 `icon`/`shortLabel`/`tone`, 전체 `phase`, 버튼 가능 여부(`actions`)를 그린다.
4. **취소/재개**: 취소 버튼 → `requestImportCancel`(대기 파일 즉시 취소, 완료 파일 유지). 진행 중 파일은 실제 복사/분석 안전 지점에서 `markImportSafePoint` 또는 다음 `advanceFileImport` 호출 시 취소된다. 재개 전 `buildResumePlan`으로 완료 파일 건너뛰기 목록을 확인하고 `resumeImport`로 취소 파일만 `pending`으로 되돌린다.
5. **실패 안내**: `classifyImportFailure(error, { platform, path })` → `unreadable | unsupported | disk_full | unknown`, `retryable`, `messageKey`, `actionKey`, `icon`, `shortLabel` 결정. UI는 `getFailureGuidance(category)` 문구를 그대로 사용.
6. **AI/API·레시피**: `applyImportCommand(state, { op, ... })` 또는 `runImportRecipe(filesOrState, commands)` 사용. 명령: `start`, `progress`, `safePoint`, `advance`, `fail`, `retry`, `cancel`, `resume`.
7. **플랫폼 경계**: `MEDIA_IMPORT_PLATFORM`(darwin) 한곳에 대소문자 무시 경로 비교(`pathKey`)와 미디어 확장자 목록(`MEDIA_IMPORT_SUPPORTED_EXTENSIONS`)을 둔다. `options.platform`으로 어댑터 교체 가능하며 Windows/Linux 어댑터는 아직 없다.

## API

| 함수/상수 | 결과 |
| --- | --- |
| `validateImportFiles(files, options?)` / `normalizeImportFiles(files, options?)` | 검증 결과 `{ ok, errors, files }` / 정규화 배열(오류 시 `MediaImportInputError.code`) |
| `createImportState(files, options?)` | `{ version, platform, files, cancelRequested }` (동결·불변) |
| `startFileImport` / `updateFileImportProgress` / `markImportSafePoint` / `advanceFileImport` / `failFileImport` / `retryFileImport` | 새 상태 반환, 잘못된 전이는 `MediaImportStateError.code` |
| `requestImportCancel` / `resumeImport` / `buildResumePlan` | 취소 상태 / 재개 상태 / `{ skipCompletedIds, resumeIds, retryableFailedIds, blockedFailedIds, remainingCount }` |
| `computeImportProgress(state)` | `{ basis, determinate, indeterminate, percent, completedBytes, totalBytes, completedFiles, totalFiles, activeFiles, pendingFiles, failedFiles, canceledFiles }` |
| `buildImportView(state)` | `{ phase, progress, summary, files[], actions, resumePlan }` |
| `classifyImportFailure(error, options?)` / `getFailureGuidance(category)` | 분류·재시도 가능 여부·아이콘/짧은 문구/i18n 키 |
| `applyImportCommand(state, command, options?)` / `runImportRecipe(input, commands, options?)` | AI/API·레시피용 동일 판정 |
| 상수 | `MEDIA_IMPORT_FILE_STATUS`, `MEDIA_IMPORT_FILE_STATUSES`, `MEDIA_IMPORT_FAILURE_CATEGORY`, `MEDIA_IMPORT_FAILURE_GUIDANCE`, `MEDIA_IMPORT_FILE_STATUS_META`, `MEDIA_IMPORT_PHASES`, `MEDIA_IMPORT_COMMANDS`, `MEDIA_IMPORT_PLATFORM`, `MEDIA_IMPORT_MAC_ONLY` |

## 주의점

- `failFileImport`는 오류에 경로가 없으면 해당 파일 경로 확장자로 `unsupported`를 자동 판정한다.
- 전체 진행률은 모든 파일 크기가 알려지고 합계 > 0이면 `bytes`, 아니면 `count`, 파일이 없으면 `indeterminate`(`percent: null`).
- `resumeImport`는 진행 중 파일이 남아 있으면 `IMPORT_ACTIVE`로 거부한다(안전 지점 확인 후 호출).
- 검증: `node --test src/modules/media-import-progress-cancel.test.mjs` → 24 pass / 0 fail.
