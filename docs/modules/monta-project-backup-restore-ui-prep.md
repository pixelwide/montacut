# 연결 지점 · API

파일: `monta-project-backup-restore-ui-prep.mjs` (DOM·Node 전용 API 의존 없음, 순수 ESM)

## 스냅샷 레코드
```json
{ "id": "s1", "createdAt": "2025-01-01T00:00:00Z", "reason": "manual",
  "sizeBytes": 100, "clipCount": 2, "pinned": false }
```
- `createdAt`: 타임존 포함 ISO-8601 문자열(내부에서 UTC ISO로 정규화)
- `sizeBytes`: 0 이상 유한 수, `clipCount`: 0 이상 정수, `pinned`: 불리언(기본 false)

## 공개 API
| 함수 | 입력 | 출력 |
| --- | --- | --- |
| `normalizeSnapshots(list)` | 스냅샷 배열 | 검증·같은 시각 병합·최신순 정렬 배열 |
| `planPrune(list, { keep })` | 배열, 보관 수 | `{ keep, retainedCount, retained, removeCandidates, removeCandidateIds }` |
| `planRestore(list, { snapshotId, platform?, preBackupReason? })` | 배열, 대상 id | `{ platform, target, preBackupCommand, restoreCommand, commands }` |
| `stringifySnapshots(list)` / `parseSnapshots(json)` | 배열 / JSON 문자열 | JSON 문자열 / 정규화 배열 |
| `runOperation(op, payload)` | op 이름, JSON payload | JSON 직렬화 가능 결과 |
| `runInstruction(json)` | `{"op":...,"payload":...}` JSON 문자열 | `runOperation` 결과 |

`op`: `listSnapshots` · `planPrune` · `planRestore` · `stringifySnapshots` · `parseSnapshots`

## 연결 지점
1. **백업 목록 UI**: `runOperation('listSnapshots', { snapshots })` 결과를 최신순 목록(시각·사유·크기·클립 수·핀)에 바인딩.
2. **보관 정리 확인창**: `planPrune`의 `removeCandidates`(오래된 순)만 표시. 실제 삭제는 UI/실행기가 담당(모듈은 후보 계산만).
3. **복원 버튼**: `planRestore`의 `commands`를 순서대로 실행(`[0]` 자동 백업 → `[1]` 복원). 명령 실행기는 `monta project backup` / `monta project restore` CLI에 연결.
4. **AI API·레시피**: `runInstruction(JSON.stringify({ op, payload }))` 또는 `runOperation(op, payload)`로 동일 연산 호출. 입력/출력 모두 JSON 왕복 가능.

## 플랫폼 경계
- 플랫폼 의존 코드는 `PLATFORMS` 한 곳에 모음(셸 인용). 기본값 `darwin`(맥 기준, 테스트됨).
- `linux`/`win32` 인용 규칙은 미검증 스텁이며 `PLATFORMS[platform]` 교체로 확장.
- 맥 전용/미검증 항목은 `MAC_ONLY` 배열에 표시.
- 잘못된 입력(비배열, 잘못된 날짜·음수 크기·비정수 클립 수, 미존재 스냅샷, 알 수 없는 op)은 `TypeError`로 거부.
