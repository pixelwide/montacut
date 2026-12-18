# 연결 지점 · API

파일: `monta-autobackup-restore-point-ui-prep.mjs` (DOM·Node 전용 API 의존 없음, 순수 ESM)
검증: `node --test` (8개 테스트 전원 통과, 모듈 176줄·테스트 133줄)

## 복구 지점 레코드
```json
{ "id": "rp-1735689600000", "createdAt": "2025-01-01T00:00:00.000Z",
  "reason": "auto save", "summary": "컷 2개 추가, 1개 삭제",
  "pinned": false, "revision": "rev-1" }
```
- `createdAt`: 타임존 포함 ISO-8601 문자열(내부에서 UTC ISO로 정규화)
- `reason`·`summary`: 비어 있지 않은 문자열(시각·사유·변경 요약)
- `pinned`: 불리언(기본 `false`), 상한 정리에서 항상 보존
- `revision`: 비어 있지 않은 문자열 또는 `null`(기본 `null`, 복구 전 보존 판정에 사용)
- `id`: 추가 시 생략하면 `rp-<epoch ms>`로 자동 생성. 서로 다른 시각의 같은 id는 거부
- 같은 시각(instant)의 중복 지점은 하나로 병합(id 사전순 작은 쪽 기준, `pinned`는 OR)

## 공개 API
| 함수 | 입력 | 출력 |
| --- | --- | --- |
| `normalizeRestorePoints(list)` | 지점 배열 | 검증·중복 시각 병합·최신순 정렬 배열 |
| `planRetention(list, { limit = 10 })` | 배열, 상한 | `{ limit, points, removed }` (고정 지점 보존, `removed`는 오래된 순) |
| `addRestorePoint(list, point, { limit = 10 })` | 배열, 새 지점 | `{ point, points, removed }` (병합 후 상한 정리) |
| `listRestorePoints(list, { query?, pinnedOnly?, from?, to?, sort? })` | 배열, 검색 조건 | 필터·정렬된 배열 (`sort`: `newest` 기본 / `oldest`) |
| `planRestore(list, { restorePointId, current?, platform? })` | 배열, 대상 id, 현재 상태 | `{ platform, target, mustPreserve, preserveReason, preserveRequest, restoreCommand, commands }` |
| `stringifyRestorePoints(list)` / `parseRestorePoints(json)` | 배열 / JSON 문자열 | JSON 문자열 / 정규화 배열 |
| `runOperation(op, payload)` | op 이름, JSON payload | JSON 직렬화 가능 결과 |
| `runInstruction(json)` | `{"op":...,"payload":...}` JSON 문자열 | `runOperation` 결과 |

`op`: `listRestorePoints` · `addRestorePoint` · `planRetention` · `planRestore` · `stringifyRestorePoints` · `parseRestorePoints`

## 복구 전 자동 보존 판정 규칙
`current = { dirty?: boolean, revision?: string | null }` (기본 `dirty=false`, `revision=null`)
- `!dirty` 이고 `current.revision`과 `target.revision`이 모두 문자열이며 같을 때만 `mustPreserve = false`
- 그 외(변경 있음, 리비전 다름, 리비전 미상)는 `mustPreserve = true`
- 보존 시 `preserveReason = "auto-before-restore:<id>"`, `preserveRequest = { reason, name, path }`
- `commands`: 보존 필요 시 `[백업 명령, 복구 명령]`, 불필요 시 `[복구 명령]`
- 모듈은 판정·계획만 수행하며 실제 백업/복구 실행은 UI·실행기가 담당

## 연결 지점
1. **복구 지점 목록 UI**: `runOperation('listRestorePoints', { points, query, pinnedOnly, from, to, sort })` 결과를 시각·사유·변경 요약·고정 여부 목록에 바인딩.
2. **자동백업 추가**: `addRestorePoint`(또는 `runOperation('addRestorePoint', ...)`) 호출 후 반환된 `points`를 저장하고 `removed`를 정리 안내에 표시(모듈은 후보 계산만, 삭제는 실행기 담당).
3. **복구 버튼**: `planRestore`의 `mustPreserve`로 보존 확인 UI를 띄우고 `commands`를 순서대로 실행. `preserveRequest.path`는 플랫폼 어댑터가 계산.
4. **AI API·레시피**: `runInstruction(JSON.stringify({ op, payload }))` 또는 `runOperation(op, payload)`로 조회·추가·복구 지시. 입출력 모두 JSON 왕복 가능.

## 플랫폼 경계 (맥 기준)
- 플랫폼 의존 코드(백업 경로, 경로 구분자, 셸 인용, 복구 단축키)는 `PLATFORMS` 한 곳에만 모음.
- 기본값 `darwin`(맥 기준, 테스트됨). `linux`/`win32`는 미검증 스텁이며 `PLATFORMS[platform]` 교체로 확장.
- 맥 전용·미검증 항목은 `MAC_ONLY` 배열에 표시. Windows·Linux 빌드/테스트는 현재 범위 밖.
- 잘못된 입력(비배열, 잘못된 날짜·빈 사유/요약, 비불리언 `pinned`, 잘못된 `revision`, 중복 id, 음수/비정수 `limit`, 미존재 지점, 알 수 없는 platform/op, 깨진 JSON)은 `TypeError`로 거부.
