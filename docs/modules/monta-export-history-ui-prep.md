# 연동 지점

`monta-export-history-ui-prep.mjs`는 DOM·Node·플랫폼 API가 없는 순수 모듈이다.

- 이력 상태: `createHistory({ maxItems, entries })` → `{ version: 1, maxItems, entries }` (최신순, 중복 병합, 상한 유지)
- 내보내기 완료/실패 기록: `recordExport(history, { preset, outputPath, status: 'done'|'failed', durationMs, completedAt, error?, count? })`
  - 같은 `preset` + `outputPath`는 기존 id를 유지한 채 최신 상태로 병합되고 `count`가 증가한다.
- UI 목록: `listHistory(history, { status?, exists? })`
  - `exists(path) => boolean`을 주입하면 각 항목에 `fileExists`, `missingFile`이 채워진다. 미주입 시 `fileExists: null`.
- 다시 내보내기: `retryCommand(entry)` 또는 `retryFailed(history)` → `{ action: 'export', preset, outputPath, overwrite, retry, sourceId }`
  - 실제 실행기는 이 descriptor를 받아 프리셋·경로·인코더를 해석한다(경로/인코더 차이는 실행기 경계에 둔다).
- 저장/복원: `serializeHistory` / `deserializeHistory` (JSON 문자열, 왕복 동일, 잘못된 입력은 `TypeError`)
- AI API·레시피: `runHistoryOperation(history, { type: 'list'|'record'|'retry'|'retryFailed'|'serialize'|'deserialize', ...op })`
  - `OPERATION_TYPES`로 허용 연산 목록을 노출한다. 각 연산은 위 직접 호출과 동일 결과를 반환한다.

UI 연결: 목록 렌더링은 `listHistory` 결과만 사용하고, 실패 필터는 `status: 'failed'`, 파일 없음 배지는 `missingFile`을 사용한다. 다시 내보내기 버튼은 `retryCommand` 결과를 실행기 어댑터에 넘긴다. 완료/실패 이벤트는 `recordExport`로 기록한다.
