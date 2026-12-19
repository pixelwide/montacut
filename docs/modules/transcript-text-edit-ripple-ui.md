# transcript-text-edit-ripple-ui 통합 가이드

작업 위치: `cb-work/monta-transcript-text-edit-ripple-ui-prep` (맥2 독립 작업, 본체 `main` 수정·병합·push 없음). 통합 저장소 `src/modules/` 기준 상대 import로 동작한다.

DOM·프레임워크·플랫폼 API 의존 없는 순수 ESM 상태 모듈. 실제 전사·미디어 디코딩·렌더·프로젝트 파일 쓰기는 하지 않고,
문장/단어 토큰과 타임라인 클립을 매핑해 선택 → 삭제 계획 → 리플 적용/동반 요소 이동·제거 → 스냅샷 복원/개별 복원까지만 다룬다.
시간 단위는 모두 정수 `ms`(호스트 타임라인 틱)이며 반열린 구간 `[start, end)`을 사용한다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/transcript-text-edit-ripple-ui.mjs` | 대본 텍스트 편집·문장 삭제 리플 UI 상태 모듈 + AI 레시피/MCP 순수 경계 |
| `tests/transcript-text-edit-ripple-ui.test.mjs` | `node --test` 단위 테스트 29개 |
| `tests/node-test.log` | `node --test` 전원 통과 실행 증거 |
| `src/modules/silence-trim-ui.mjs` | 기존 본체 모듈 재사용 스냅샷(본체 `scripts/silence-trim-ui/`와 바이트 동일) |
| `src/modules/range-lift-extract-ui.mjs` | 기존 본체 모듈 재사용 스냅샷(본체 `scripts/range-lift-extract-ui/`와 바이트 동일) |
| `src/modules/subtitle-edit-ui.mjs` | 기존 본체 모듈 재사용 스냅샷(본체 `scripts/subtitle-edit-ui/`와 바이트 동일) |
| `package.json` | `type: module`, `npm test` = `node --test tests/*.test.mjs` |

## 기존 모듈 재사용 (중복 구현 없음)

- **무음 컷(구간 병합·유지 매핑)**: `src/modules/silence-trim-ui.mjs`의 `createState`/`setSelected`/`applyTrim`을
  그대로 import 해 선택 토큰 구간을 병합하고 삭제 구간(`removed`)·유지 구간(`kept`)·삭제 길이(`saved`)를 산출한다.
  구간 병합·클램프 로직을 새로 만들지 않는다.
- **리플 트림/구간 삭제**: `src/modules/range-lift-extract-ui.mjs`의 `extractRange`를 그대로 import 해
  각 병합 삭제 구간마다 클립 분할·트림·제거·뒤 클립 리플 이동을 순차 적용한다.
  클립 id/메타 보존, 분할 조각 id(`${id}~splitN`) 생성도 기존 모듈 결과를 신뢰한다.
- **자막 큐 모델**: `src/modules/subtitle-edit-ui.mjs`의 `createCue`로 자막 큐를 정규화한다.
  자막 타이밍 시프트/검증 자체(예: `validateTimeline`, `shiftAllTimes`)는 기존 자막 모듈 책임이며,
  이 모듈은 삭제 구간에 따른 자막 trim/remove/keep 동반 정책만 계산한다.
- **역할 경계**
  - `silence-trim-ui`: 오디오 무음 후보 감지·트림 전용. 이 모듈은 대본 토큰 선택 구간 병합에만 재사용한다.
  - `range-lift-extract-ui`: 단일/다중 트랙 클립 구간 리플 삭제 엔진. 이 모듈은 대본 토큰 선택과
    자막·마커·키프레임 동반 정책, 삭제 기록/복원, UI 뷰, AI/MCP 경계를 담당한다.
  - `subtitle-edit-ui`: 자막 큐 목록 편집 전용. 이 모듈은 자막을 삭제 리플에 동반 이동/제거만 한다.
  - `script-align`: 문장-클립 태그/길이 기반 배정 검사 전용. 이 모듈은 시간 구간 기반 편집 전용으로 겹치지 않는다.
- 세 스냅샷은 본체 동일 경로 파일과 `cmp` 바이트 동일이다. 본체 반영 시
  `scripts/transcript-text-edit-ripple-ui/` 같은 단일 폴더로 옮기면 상대 import를 그대로 쓸 수 있게
  재사용 스냅샷 3개를 함께 두거나, 본체 `src/modules/` 규칙에 맞춰 나란히 배치한다.

## 본체 연결 지점

1. **전사/정렬 어댑터 → 상태 생성**
   - 호스트의 전사 결과를 `createTranscriptEditState({ sentences, tracks, subtitles, markers, keyframes, policies })`로 주입한다.
   - `sentences`: `[{ id, text, start?, end?, words: [{ id, text, start, end }] }]`.
     문장 `start/end`가 없으면 하위 단어 min/max로 계산한다.
   - 또는 flat `tokens: [{ id, kind: 'sentence'|'word', text, start, end, sentenceId? }]`, flat `words` 입력도 지원한다.
   - 타임라인은 `tracks: [{ id, locked?, clips: [{ id, start, end, locked?, ...meta }] }]` 또는
     `clips: [{ id, trackId, start, duration|end, locked? }]`를 받는다. 클립의 기존 메타 필드는 보존된다.
   - 자막은 `{ id, startMs, endMs, text, speaker?, styleRef? }`(또는 `start`/`end` 별칭)를 넘긴다.
   - 마커는 `{ id, time, label? }`, 키프레임은 `{ id, clipId, time, property?, value? }`(타임라인 ms 기준)를 넘긴다.
2. **대본 패널 렌더링**
   - `mapTranscriptTokensToClips(state)`로 토큰별 겹침 클립 id/구간을 얻어 단어/문장 하이라이트에 쓴다.
   - `buildTranscriptEditView(state)` 결과 하나만 그린다. `tokenRows`, `selection`, `deletionRows`, `plan`,
     `iconActions`, `policyIcons`, `summary`, `shortcuts`를 포함하며 아이콘 중심 액션(`scissors`, `undo-2`, `x`, `rotate-ccw`)만 노출한다.
3. **선택 UI**
   - 문장/단어 클릭: `selectTranscriptToken` / `selectTranscriptSentence`
   - 드래그 연속 선택: `selectTranscriptRange(state, fromTokenId, toTokenId)`
   - Ctrl/Shift 비연속 선택: `selectTranscriptTokens(state, ids, { mode: 'add'|'remove'|'toggle'|'replace' })`
   - 선택 해제: `clearTranscriptSelection(state)` / `getTranscriptSelectionRanges(state)`
4. **삭제 버튼/미리보기**
   - `planTranscriptDelete(state)` → 잘릴 클립(`clips[].cutRanges`), 남는 조각(`clips[].after`/`remainingFragments`),
     리플 이동량(`ripple.shifts`, `clips[].rippleShift`), 동반 요소 변경(`companions.*.changes`), 차단 사유(`blockedReasons`)를 반환한다.
   - `plan.ok === false`면 `plan.code`/`plan.blockedReasons`로 잠금 차단 토스트·아이콘 배지를 표시하고 상태는 바꾸지 않는다.
   - 실제 적용: `applyTranscriptDelete(state)` → `{ ok, state, plan, deletion }`. 성공 시 `state.deletions`에 스냅샷 기록이 쌓인다.
5. **되돌리기/삭제 목록 개별 복원**
   - 마지막 삭제 되돌리기: `undoTranscriptDelete(state)` (스냅샷 복원 + 마지막 기록 제거).
   - 삭제 구간 목록에서 특정 항목 복원: `restoreTranscriptDeletion(state, deletionId)`.
     대상 삭제 이전 스냅샷을 복원한 뒤, 그 이후 삭제들을 원래 토큰 id 기준으로 다시 적용해 타임라인을 재구성한다.
   - 호스트 전체 Undo/Redo 스택 연동용: `createTranscriptSnapshot(state)` / `restoreTranscriptSnapshot(state, snapshot)`.
6. **타임라인/스토어 반영**
   - 반환된 `state.tracks`, `state.tokens`, `state.subtitles`, `state.markers`, `state.keyframes`, `state.duration`을
     각 스토어에 반영한다. 입력 상태는 절대 변형하지 않는다(불변).
   - 기존 `history-panel`에는 `{ label, kind: 'transcript-delete', meta: { deletionId, deletedDuration } }` 형태로 기록하면 된다.
7. **저장/복원**
   - `serializeTranscriptEditState(state)` → JSON 문자열, `deserializeTranscriptEditState(json)` → 상태 또는 `null`.
8. **AI 레시피/MCP**
   - `runTranscriptEditRecipe(state, recipe)` (배열/`{steps}`/JSON 문자열, `op` 또는 `type`).
   - `executeTranscriptEditCommand(state, command)` 공통 명령 디스패처.
   - `handleTranscriptMcpCall(state, { name, arguments })` 및 `TRANSCRIPT_MCP_TOOL_NAMES`.
   - 도구 이름: `transcript.select_tokens`, `transcript.select_range`, `transcript.plan_delete`,
     `transcript.delete_selection`, `transcript.undo_delete`, `transcript.restore_deletion`,
     `transcript.set_policies`, `transcript.get_view`, `transcript.command`.
   - 반환 형태: `{ ok, status: 'ok'|'blocked', state, blocked, reason, result }` — UI 클릭과 AI/MCP가 같은 함수를 공유한다.

## 데이터 계약

```js
// state
{
  version: 1,
  kind: 'transcript-text-edit-ripple',
  duration: 4000,                 // 정수 ms
  tokens: [{ id, kind: 'sentence'|'word', text, start, end, sentenceId }],
  tracks: [{ id, locked, clips: [{ id, trackId, start, end, locked, ...meta }] }],
  subtitles: [{ id, startMs, endMs, text, speaker, styleRef, selected, editing }],
  markers: [{ id, time, ... }],
  keyframes: [{ id, clipId, time, ... }],
  policies: { subtitles: 'trim', markers: 'remove', keyframes: 'ripple', lockedPolicy: 'reject' },
  selectedTokenIds: [],
  deletions: [{
    id: 'del-1', label, tokenIds, ranges: [{ start, end, duration }],
    deletedDuration, removedTokens, removedText,
    snapshot: { duration, tokens, tracks, subtitles, markers, keyframes, policies },
    policies,
  }],
  nextDeletionId: 2,
  revision: 1,
}

// planTranscriptDelete 결과 (성공)
{
  ok: true, status: 'ready', code: null, blockedReasons: [],
  selectedTokenIds, deletedTokenIds, removedTokens, removedText,
  ranges: [{ start, end, duration }], deletedDuration, beforeDuration, afterDuration,
  clips: [{
    clipId, trackId, locked,
    action: 'removed'|'trimmed'|'split'|'shifted'|'unchanged'|'locked-skipped',
    before: { start, end },
    after: [{ id, trackId, start, end }], fragments: [...],
    cutRanges: [{ start, end, duration }],
    rippleShift,
  }],
  remainingFragments: [{ clipId, originalClipId, trackId, start, end }],
  ripple: { totalDeleted, shifts: [{ clipId, originalClipId, trackId, delta, from, to, range }] },
  skippedLocks: [...],
  companions: {
    subtitles: { policy, items, changes: { removed, trimmed, split, shifted, unchanged } },
    markers:   { policy, items, changes: { removed, moved, unchanged } },
    keyframes: { policy, items, changes: { removed, moved, unchanged } },
  },
  next: { duration, tokens, tracks, subtitles, markers, keyframes, policies },
}
```

- 실패 계획은 `{ ok:false, status:'blocked', code, blockedReasons, ranges, deletedDuration, next:null }` 형태다.
- `clips[].rippleShift`는 남은 첫 조각 시작의 순이동량(뒤 클립은 음수), `ripple.shifts`는 실제로 리플 이동된 클립별 이동 기록이다.
- `remainingFragments`는 삭제 구간에 잘린 클립의 남는 조각만 담는다.

## 상태 전이

```
createTranscriptEditState
  ├─ selectTranscriptToken / selectTranscriptSentence / selectTranscriptTokens / selectTranscriptRange / clearTranscriptSelection
  │     └─ selectedTokenIds 갱신 (비연속 선택 시 구간 병합은 plan 단계에서 silence-trim-ui 재사용)
  ├─ setTranscriptPolicies ─────────────▶ 동반 정책/잠금 정책 변경
  ├─ planTranscriptDelete ──────────────▶ 잘릴 클립·남는 조각·리플 이동량·동반 변경·차단 사유(상태 불변)
  ├─ applyTranscriptDelete ─────────────▶ 토큰/클립/자막/마커/키프레임/길이 갱신 + deletions 스냅샷 추가
  ├─ undoTranscriptDelete ──────────────▶ 마지막 삭제 스냅샷 복원 + deletions에서 제거
  ├─ restoreTranscriptDeletion(id) ─────▶ 해당 삭제 이전 스냅샷 복원 후 이후 삭제 재적용
  ├─ createTranscriptSnapshot / restoreTranscriptSnapshot
  ├─ serializeTranscriptEditState / deserializeTranscriptEditState
  ├─ buildTranscriptEditView ───────────▶ 아이콘 중심 UI 뷰
  └─ executeTranscriptEditCommand / runTranscriptEditRecipe / handleTranscriptMcpCall
```

### 동반 이동/제거 정책

| 대상 | 정책 | 동작 |
| --- | --- | --- |
| 자막 | `trim`(기본) | 삭제 구간을 빼고 남는 구간으로 자름. 중간 삭제로 2조각이면 `${id}~splitN`로 분할(텍스트는 복제). 뒤 자막은 리플 이동. |
| 자막 | `remove` | 삭제 구간과 겹치는 자막은 통째로 제거, 뒤 자막은 리플 이동. |
| 자막 | `keep` | 자막 시각/내용을 그대로 둠. |
| 마커 | `remove`(기본) | `[start,end)` 안의 마커 제거, 뒤 마커는 리플 이동. |
| 마커 | `clamp` | 삭제 구간 안의 마커를 삭제 시작점으로 클램프, 뒤 마커는 리플 이동. |
| 마커 | `keep` | 마커 시각을 그대로 둠. |
| 키프레임 | `ripple`(기본) | 삭제 구간 안의 키프레임 제거, 남은 키프레임은 리플 이동. 삭제된 클립의 키프레임 제거, 분할된 클립은 조각 id로 재매핑. |
| 키프레임 | `clamp` | 삭제 구간 안의 키프레임을 삭제 시작점으로 클램프, 삭제된 클립의 키프레임은 제거. |
| 키프레임 | `keep` | 키프레임을 그대로 둠. |

### 잠금 차단 사유

- 삭제 구간과 겹치거나 리플 이동될 위치에 잠긴 트랙/클립이 있으면 기본(`lockedPolicy: 'reject'`)은 상태를 바꾸지 않고
  `ok:false`와 `blockedReasons`를 반환한다.
  - `LOCKED_TRACK`: `{ code, trackId, clipId, range, message }`
  - `LOCKED_CLIP`: `{ code, trackId, clipId, range, message }`
- `lockedPolicy: 'skip'`이면 잠긴 트랙/클립을 그대로 두고 나머지만 리플 삭제한다(`clips[].action === 'locked-skipped'`, `skippedLocks`에 기록).
  이 경우 잠긴 클립과 이동한 클립이 겹칠 수 있으므로 호스트에서 겹침 표시가 필요하다.
- 기타 차단/오류 코드: `NO_TOKENS`, `NO_SELECTION`, `DELETION_NOT_FOUND`, `NOTHING_TO_UNDO`,
  `UNKNOWN_TOKEN`, `INVALID_POLICY`, `INVALID_STATE`, `INVALID_RECIPE`, `UNKNOWN_COMMAND`, `EXTRACTION_FAILED`.

## AI 레시피/MCP 예시

```js
// UI 클릭과 동일한 순수 함수 경계
let state = createTranscriptEditState(input);
state = selectTranscriptRange(state, 'w3', 'w5'); // 선택 함수는 새 상태를 직접 반환

const recipe = [
  { op: 'selectTokens', tokenIds: ['w3', 'w5'] },
  { op: 'planDelete' },
  { op: 'deleteSelection' },
  { op: 'undoDelete' },
];
const run = runTranscriptEditRecipe(state, recipe);

const mcp = handleTranscriptMcpCall(state, {
  name: 'transcript.delete_selection',
  arguments: { tokenIds: ['w3', 'w5'] },
});
```

- `runTranscriptEditRecipe`는 실패한 단계에서 `{ ok:false, state, reason, failedStepIndex }`를 반환한다.
- `handleTranscriptMcpCall`은 `{ name, arguments }`(또는 `tool`/`params`)를 받아 `executeTranscriptEditCommand`와 동일한 결과를 반환한다.

## 플랫폼 원칙

- 개발 기준은 맥이다. 플랫폼 의존 값은 `TRANSCRIPT_PLATFORM_BOUNDARY` 한곳에 모았다.
  - `primary: 'mac'`, `macOnly: ['shortcutLabels']`
  - 맥 단축키 라벨(`⌫`, `⌘Z`, `⇧⌘Z`, `⇧클릭`)은 `shortcutLabels.mac`에만 둔다.
  - `getTranscriptPlatformAdapter(platform)`는 `mac`/`darwin`만 라벨을 반환하고 Windows(`win32`)·Linux(`linux`)는 `null`이다.
- Windows/Linux 빌드·테스트는 이번 작업 범위에서 수행하지 않았다.

## 디자인 원칙

- `buildTranscriptEditView`는 아이콘 중심 뷰를 제공한다. 텍스트 위주 화면을 만들지 않고
  `iconActions`(`scissors`, `undo-2`, `x`), `policyIcons`(`captions`, `flag`, `diamond`, `lock`), `deletionRows[].icon`(`rotate-ccw`)로
  캡컷·파이널컷처럼 삭제/되돌리기/복원 흐름이 한눈에 보이게 한다.

## export 이름 충돌 확인

- 모듈 export 41개(이름은 모두 `TRANSCRIPT_*`, `*Transcript*`, `createTranscript*` 접두/포함 패턴).
- 본체 `scripts/**/*.mjs`의 모든 `export` 식별자와 비교 결과 **충돌 0건**, 모듈 내부 중복 0건.
- 재사용 스냅샷 모듈(`silence-trim-ui`, `range-lift-extract-ui`, `subtitle-edit-ui`)은 re-export하지 않고 import만 하므로
  `createState`, `extractRange`, `createCue` 같은 일반 이름이 이 모듈 export로 새로 나오지 않는다.

## GLM 사후 검수 대상 표시

- 검수 경로: **OpenCode Go 경유 GLM (`opencode-go/glm-5.3-flash`)**. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 `main` 병합·push 금지.
- 검수 대상 표시:
  - [ ] `src/modules/transcript-text-edit-ripple-ui.mjs` 전체 (특히 `planTranscriptDelete`, `applyTranscriptDelete`, `restoreTranscriptDeletion`, 잠금 차단/`lockedPolicy:'skip'`)
  - [ ] `tests/transcript-text-edit-ripple-ui.test.mjs` 29개 테스트와 `tests/node-test.log` 증거
  - [ ] 재사용 스냅샷 3개(`silence-trim-ui.mjs`, `range-lift-extract-ui.mjs`, `subtitle-edit-ui.mjs`)의 본체 바이트 동일성
  - [ ] `INTEGRATION.md`의 본체 연결 지점·상태 전이·정책/차단 사유·플랫폼 경계·디자인 원칙
  - [ ] 개인 절대 경로 미포함, export 이름 충돌 0건

## 테스트

- 실행 명령: `node --test tests/*.test.mjs` (또는 `npm test`)
- 결과: **29개 통과 / 0 실패** (`tests/node-test.log`에 전체 출력 보관)
- 주요 검증: 토큰/클립 정규화·매핑, 연속/비연속 선택, 단일/다중 구간 삭제 계획, 클립 trim/split/shift,
  리플 이동량, 잠긴 트랙/클립 차단과 skip, 자막/마커/키프레임 정책, 스냅샷 되돌리기, 삭제 목록 개별 복원(이후 삭제 재적용),
  직렬화 왕복, 레시피/MCP 호출, 아이콘 뷰, 플랫폼 경계, 입력 불변.

## 주의점/한계

- 실제 전사(Whisper 등)·미디어 디코딩·렌더는 하지 않는다. 호스트 어댑터가 전사 토큰과 클립/자막/마커/키프레임을 정수 ms로 변환해 넘긴다.
- 자막 `trim` 분할은 텍스트를 조각마다 복제한다. 실제 화면에서는 호스트가 줄바꿈/단어 분배를 다시 계산해야 한다.
- 키프레임 `time`은 타임라인 ms 기준으로 다룬다. 클립 로컬 오프셋을 쓰는 호스트는 어댑터에서 변환한다.
- 개별 복원은 대상 삭제 이전 스냅샷을 복원한 뒤 이후 삭제들을 토큰 id 기준으로 재적용한다. 삭제 이후에 호스트가 토큰 id를 바꾸거나 외부에서 타임라인을 편집하면 재적용 결과가 달라질 수 있다.
- `lockedPolicy: 'skip'`은 잠긴 클립을 제자리에 두므로 다른 클립과 겹칠 수 있다.
