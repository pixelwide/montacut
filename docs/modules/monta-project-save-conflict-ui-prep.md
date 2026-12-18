# 연결 지점 · API

파일: `monta-project-save-conflict-ui-prep.mjs` (DOM·Node 전용 API 의존 없는 순수 ESM, 테스트: `monta-project-save-conflict-ui-prep.test.mjs`, `node --test` 전원 통과)

## 입력 레코드
```json
// baseline (파일을 열었을 때의 기준 스냅샷)
{ "hash": "sha256:...", "modifiedAt": 1730000000000 }
// disk (저장 직전 디스크 재확인 결과, 삭제됐으면 null)
{ "hash": "sha256:...", "modifiedAt": 1730000001000 }
```
- `hash`: 비어 있지 않은 문자열(해시 알고리즘은 호출부 결정)
- `modifiedAt`: 0 이상 유한 수(ms 등 단위 무관)
- `disk: null` = 외부에서 삭제됨
- `dirty`: 미저장 로컬 변경 유무(불리언, 기본 false)

## 충돌 분류 (`detectConflict`)
| kind | 조건 | conflict |
| --- | --- | --- |
| `same` | 디스크 해시가 기준과 같음(수정시각만 달라도 `timestampChanged: true`) | false |
| `external-modified` | 디스크 해시가 기준과 다름 | true |
| `external-deleted` | 디스크 파일 없음(`disk: null`) | true |

## 선택지와 기본 권고
- `CHOICES`: `overwrite`(덮어쓰기) · `save-copy`(사본 저장) · `reload`(다시 불러오기)
- `listChoices(kind)`: `external-deleted`에서는 `reload` 불가(파일이 없음) → `['overwrite','save-copy']`, 그 외 3개 모두 유효
- 기본 권고(`planDecision`의 `recommended`, `choice` 생략 시 사용):
  - `same`: dirty면 `overwrite`, 아니면 `reload`
  - `external-modified`: dirty면 `save-copy`, 아니면 `reload`
  - `external-deleted`: `overwrite`(파일 재생성)

## 공개 API
| 함수 | 입력 | 출력 |
| --- | --- | --- |
| `createBaseline(input)` | 기준 스냅샷 | 검증·동결된 기준 객체 |
| `detectConflict({ baseline, disk, dirty? })` | 기준·디스크·dirty | `{ kind, conflict, dirty, timestampChanged, baselineHash, diskHash }` |
| `listChoices(kind)` | 충돌 종류 | 유효 선택지 배열 |
| `planDecision({ baseline, disk, dirty?, choice?, copyPath?, projectPath?, platform? })` | 위 입력 + 선택 | `{ ...detection, availableChoices, recommended, choice, action, target, source, ... }` |
| `serializeState({ baseline, disk, dirty? })` / `deserializeState(json)` | 상태 / JSON 문자열 | 버전 1 JSON 문자열 / 상태 객체 |
| `runOperation(op, payload)` | op 이름, JSON payload | JSON 직렬화 가능 결과 |
| `runInstruction(json)` | `{"op":...,"payload":...}` JSON 문자열 | `runOperation` 결과 |

`OPERATIONS`: `detect-conflict` · `list-choices` · `plan-decision` · `serialize-state` · `deserialize-state`

## 선택 → 다음 동작
- `overwrite`: `{ action: 'write-file', target: 'project-file', source: 'local', overwrite: true }`
- `reload`: `{ action: 'load-file', target: 'project-file', source: 'disk', replaceBuffer: true, discardLocal: dirty }`
- `save-copy`: `{ action: 'write-file', target: 'copy', source: 'local', overwrite: false, platform, copyPath }`
  - `copyPath` 직접 지정 또는 `projectPath`로 기본 사본 경로 생성(`demo.monta` → `demo copy.monta`)

## 연결 지점
1. **프로젝트 열기/저장 직후**: 파일 `hash`·`modifiedAt`을 `createBaseline()`으로 보관.
2. **저장 직전 / 포커스 복귀 시**: 디스크를 다시 읽어 `detectConflict({ baseline, disk, dirty })` 호출. `conflict === true`일 때만 충돌 UI 표시.
3. **충돌 다이얼로그**: `planDecision()`의 `availableChoices`로 버튼을 그리고 `recommended`를 기본 포커스로. 사용자가 고른 `choice`로 다시 `planDecision()`을 호출해 `action`·`target`·`copyPath`대로 어댑터가 실제 IO 수행.
4. **상태 저장/복원**: `serializeState`/`deserializeState`로 `{ baseline, disk, dirty }` 왕복. 잘못된 JSON·버전·필드는 `TypeError`.
5. **AI API·레시피**: `runOperation(op, payload)` 또는 `runInstruction(JSON.stringify({ op, payload }))`로 UI와 동일 연산 지시.

## 플랫폼 경계 (맥 기준)
- 플랫폼 의존 코드는 `PLATFORMS` 한 곳에 모음(경로 구분자·사본 경로 생성). 기본값 `darwin`(테스트됨).
- `linux`/`win32` 항목은 미검증 스텁이며 `PLATFORMS[platform]` 교체로 확장.
- 맥 전용/미검증 항목은 `MAC_ONLY` 배열에 표시.
- 해시 계산, `modifiedAt` 취득, 파일 읽기/쓰기, 포커스 이벤트, 단축키는 호출부 어댑터 경계 밖에 둔다(모듈은 해시 문자열·숫자만 비교).
- 잘못된 입력(비객체, 빈 해시, 음수/비유한 시각, 잘못된 dirty, 유효하지 않은 선택지·경로·플랫폼, 알 수 없는 op)은 `TypeError`로 거부.
