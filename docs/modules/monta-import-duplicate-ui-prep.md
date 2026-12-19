# 통합 메모 (monta-import-duplicate-ui-prep)

DOM·저장소·플랫폼 I/O 의존 없는 순수 ESM 모듈. 맥 기준 Node에서 그대로 import 한다.
본체 수정·커밋은 하지 않았고, 모듈(177줄)·테스트(140줄)만 산출했다.

## 중복 판정 규칙
- 미디어 파일 항목: `{ id, path, size, mtimeMs }`
  - `id`: 비어 있지 않은 문자열(기존·신규 각각 유일, 신규 id는 기존 id와 충돌 불가)
  - `path`: 비어 있지 않은 문자열, `size`/`mtimeMs`: 0 이상 정수
- 중복 키 = `normalizePath(path) + size + mtimeMs` 세 값이 모두 같을 때만 중복(`status: 'duplicate'`).
  같은 경로라도 크기나 수정시각이 다르면 다른 파일(`new`)로 판정한다.
- 클립 항목: `{ id, mediaId }`, `mediaId`는 기존 미디어 id를 참조해야 하며 id는 유일해야 한다.
- 같은 신규 배치 안의 정규화 경로 중복은 거부한다(선택 결과 모호성 방지).

## 플랫폼 경계 (맥 기준)
- `PLATFORM_RULES` + `normalizePath(path, platform = 'darwin')` 한곳에 모았다.
- `darwin` 규칙: Unicode NFC, 대소문자 무시(소문자화), `\`→`/`, 연속 `/` 축소, 루트 제외 끝 `/` 제거.
- `PLATFORM_RULES.darwin.baseline === true`로 맥 기준임을 표시한다. Windows/Linux는 지금 빌드·테스트하지 않으며, 추가 시 이 표에 규칙만 더한다.
- 경로 인코딩·단축키 등 다른 플랫폼 의존 처리는 본체 어댑터 경계 뒤에 둔다.

## 연결 지점
- 가져오기 준비 화면: `classifyImport({ incoming, existing, clips, platform? })` 결과 `items`의 `status`/`existingId`를 표시.
- 중복 선택 UI: `createImportState(input)`로 상태 생성 → 항목별 `setChoice(state, itemId, choice)`, 일괄 적용 `setAllChoices(state, choice)`.
- 확인 버튼: `getMissingChoices(state)`가 빈 배열일 때만 활성화하고 `buildPlan(state)` 실행.
- 미디어 풀/타임라인 반영: `plan.operations`를 순서대로 처리하고 `plan.media`, `plan.clips`로 상태 교체.
- AI API·레시피: `executeCommand(state, { op: 'set-choice' | 'set-all', ... })` 또는 `runRecipe(input, commands)`.
  명령 메타데이터는 `COMMANDS`에서 노출한다.
- 저장/복원·undo 스냅샷: `serializeImportState(state)` ↔ `deserializeImportState(json)`.

## API
| 함수/상수 | 결과 |
| --- | --- |
| `normalizePath(path, platform?)` | 플랫폼 규칙 적용 경로 문자열 |
| `classifyImport(input)` | `{ platform, items: [{ id, status: 'duplicate'|'new', existingId, key }] }` |
| `createImportState(input)` | `{ version, platform, existing, incoming, clips, choices }` (`choices`는 중복만 `null` 초기화) |
| `setChoice(state, itemId, choice)` | 새 상태(불변). 중복 항목만 허용, choice는 `skip`/`replace`/`keep-both` |
| `setAllChoices(state, choice)` | 모든 중복 항목에 일괄 choice 적용한 새 상태 |
| `getMissingChoices(state)` | 아직 선택 안 된 중복 incoming id 목록 |
| `buildPlan(state)` | 미선택이 있으면 오류. `{ operations, media, clips, preservedReferences, danglingClipIds }` |
| `executeCommand(state, command)` | `set-choice { itemId, choice }` / `set-all { choice }` 적용 |
| `runRecipe(input, commands)` | 명령 배열 적용 후 `{ state, plan }` 반환(레시피는 모든 중복 선택 완료 필요) |
| `serializeImportState` / `deserializeImportState` | JSON 왕복, 상태 전체 재검증 |
| 상수 | `STATE_VERSION`(1), `CHOICES`, `COMMANDS`, `PLATFORM_RULES` |

## 결정 및 교체 시 참조 유지
- `skip`: 기존 유지, 신규 가져오기 안 함.
- `replace`: 기존 미디어 id를 유지한 채 `path/size/mtimeMs`만 신규 값으로 갱신한다.
  따라서 타임라인 클립의 `mediaId`를 바꾸지 않고 참조가 그대로 유지된다.
  replace 연산에 `preserveReferences: true`, `referenceCount`, `clipIds`를 담고,
  참조가 있으면 `preservedReferences: [{ existingId, incomingId, clipIds }]`에 기록한다.
  `danglingClipIds`는 참조가 끊긴 클립 목록이며 정상 replace에서는 비어 있다.
- `keep-both`: 기존 유지 + 신규 incoming id로 미디어 풀에 추가(`keep-both` 연산).
- `new`: 그대로 `import` 연산으로 추가.

## 검증·오류
- 잘못된 입력(필드 누락·타입·음수/비정수·중복 id·경로·미지원 플랫폼·알 수 없는 클립 참조)과
  변조된 직렬화 상태(버전·choices 불일치·잘못된 choice·파일 필드)는 `TypeError`로 거부한다.
- 모든 갱신 함수는 입력 상태/배열을 변형하지 않고 새 객체를 반환한다.
- 테스트: `node --test monta-import-duplicate-ui-prep.test.mjs` (9개 전원 통과).
