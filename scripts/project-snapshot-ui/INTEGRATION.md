# project-snapshot-ui 통합 메모

순수 ESM 모듈(`project-snapshot-ui.mjs`)로 DOM/저장소 의존이 없다. 본체에서는 상태 보관과 렌더링만 연결한다.

## 본체 연결 지점
- 스냅샷 목록 렌더: `sortSnapshots` / `groupSnapshotsByDate` 결과를 그대로 그림.
- 이름 변경 입력: `renameSnapshot(snapshots, id, name)` → 반환 목록을 상태에 반영.
- 고정 버튼: `togglePin(snapshots, id)` (또는 `pinned` 명시값).
- 자동 스냅샷 저장 직후: `computeAutoCleanupCandidates(snapshots, { maxAutoSnapshots })`의 `removeCandidates`만 실제 삭제 파이프라인에 전달. 이 모듈은 삭제하지 않음.
- 복원 지점 클릭: `selectRestorePoint(state, id, currentStats, { targetStats?, now?, cooldownMs?, enabled?, lastAutoSnapshotAt? })` 호출 후 `restorePreview.diff` / `restorePreview.autoSnapshot.required`를 표시. 선택 해제는 `id = null`.
- 상태 영속화: `serializeState` / `deserializeState` (version 1). 로드 실패는 `SnapshotError.code`로 분기.

## API 요약
- 스냅샷 스키마: `{ id, kind: 'manual'|'auto', name, createdAt(ms|ISO), sizeBytes, pinned, stats?: { clipCount, durationMs } }`
- 목록 연산: `normalizeSnapshot`, `addSnapshot`, `sortSnapshots`, `groupSnapshotsByDate`, `renameSnapshot`, `togglePin`, `computeAutoCleanupCandidates`
- 복원 미리보기: `summarizeRestoreDiff`, `shouldAutoSnapshotBeforeRestore`, `createSnapshotState`, `selectRestorePoint`
- 직렬화: `serializeState`, `deserializeState`
- 오류: `SnapshotError` + `code` (`INVALID_TIME`, `INVALID_SIZE`, `INVALID_NAME`, `DUPLICATE_ID`, `DUPLICATE_NAME`, `NOT_FOUND`, `INVALID_STATE`, `INVALID_VERSION`, `INVALID_JSON` 등)

## 주의점
- 모든 연산은 불변(새 배열/객체 반환). 원본 상태를 직접 수정하지 않는다.
- 날짜 그룹 키는 UTC `YYYY-MM-DD` 기준이다. 로컬 날짜 표시가 필요하면 표시 레이어에서 변환할 것.
- `diff` 부호는 `current - target` (양수 = 현재가 스냅샷보다 큼/많음).
- `computeAutoCleanupCandidates`의 상한은 **고정되지 않은 자동 스냅샷 수** 기준이며, 고정 자동·수동 스냅샷은 후보에서 제외된다.
- `selectRestorePoint`는 `targetStats` 미지정 시 스냅샷의 `stats`를 쓰고, 둘 다 없으면 `{ clipCount: 0, durationMs: 0 }`로 계산한다. 정확한 차이 표시를 위해 스냅샷 생성 시 `stats`를 저장하거나 `targetStats`를 넘길 것.
- `shouldAutoSnapshotBeforeRestore`는 `cooldownMs` 내 자동 스냅샷이 있으면 `required: false, reason: 'cooldown'`을 반환한다.
