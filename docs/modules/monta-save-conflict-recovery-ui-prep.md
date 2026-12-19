# INTEGRATION

Pure ESM module: `monta-save-conflict-recovery-ui-prep.mjs` (no DOM, no Node imports, no IO).

## 연결 지점

- **파일 열기/저장 직후**: 프로젝트 파일의 `hash`와 `modifiedAt`을 `createSnapshot()`으로 기록해 `base`로 보관.
- **저장 직전 / 포커스 복귀 시**: 현재 에디터 버퍼 해시를 `createLocalState()`, 디스크에서 다시 읽은 `hash`/`modifiedAt`을 스냅샷으로 만들어 `detectConflict({ base, disk, local })` 호출.
- **충돌 UI**: `status === 'conflict'`일 때만 `keep-mine` / `use-disk` / `save-copy` 선택지를 노출. 선택 결과를 `planRecovery({ detection, choice, copyPath })`에 넘겨 받은 `action`(`write-file` | `load-file`)과 `target`(`project-file` | `copy`)대로 어댑터가 실제 IO 수행.
- **상태 저장/복원**: `serializeState` / `deserializeState`로 `{ base, disk, local }` 왕복. 잘못된 JSON·버전·필드 누락은 `TypeError`로 거부.
- **AI API·레시피**: `runOperation(name, payload)` 또는 `OPERATIONS` 맵으로 동일 연산 지시.
  - `detect-conflict`: `{ base, disk, local }`
  - `plan-recovery`: `{ detection, choice, copyPath? }`
  - `serialize-state`: `{ base, disk, local }`
  - `deserialize-state`: `{ json }`

## 경계 (플랫폼 의존 코드는 밖에)

- 해시 계산(에디터 버퍼/파일 내용 → 해시 문자열)은 호출부 어댑터에서 수행.
- 파일 읽기/쓰기, `modifiedAt` 취득, 사본 경로(`copyPath`) 생성은 호출부(맥 기준 경로 처리)에서 수행.
- 모듈은 해시 문자열과 숫자 시각만 비교하므로 경로·인코더·단축키 차이와 무관.
