# clip-replace-take-ui 통합 가이드

DOM·프레임워크·플랫폼 API 의존 없는 순수 ESM 상태 모듈. 실제 미디어 디코딩·렌더·프로젝트 파일 쓰기는 하지 않고,
교체 대상 선택 → 후보 테이크 판정 → 인·아웃/길이 정책 → 승계 토글 → 교체 계획/적용/되돌리기까지만 다룬다.
본체 `main`은 수정·병합·push하지 않았다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/clip-replace-take-ui.mjs` | 클립 일괄 교체(테이크 교체) UI 상태 모듈 + AI 레시피/MCP 순수 경계 |
| `tests/clip-replace-take-ui.test.mjs` | `node --test` 단위 테스트 30개 전원 통과 |
| `src/modules/clip-duplicate-array-ui.mjs` | 기존 본체 모듈 재사용(통합 저장소에 이미 존재하는 파일과 바이트 동일, 중복 추가 없음) |
| `src/modules/media-relink-ui.mjs` | 기존 본체 모듈 재사용(통합 저장소에 이미 존재하는 파일과 바이트 동일, 중복 추가 없음) |

## 기존 모듈 재사용 (중복 구현 없음)

- **클립 기본 형식 검증**: `src/modules/clip-duplicate-array-ui.mjs`의 `validateClip`을 그대로 import해
  `id`/`trackId`/`start`/`duration` 검증을 재사용한다. 같은 클립 형식 검사를 새로 만들지 않는다.
- **프로젝트 차단 사유·경로 처리**: `src/modules/media-relink-ui.mjs`의 `getBlockedReason`으로
  잠긴 프로젝트(`project-locked`)·읽기 전용(`project-read-only`)을 판정하고, `normalizePath`/`basenameOf`로
  후보 테이크 경로 표시명을 정규화한다. 미디어 재연결 자체(오프라인 항목 매칭/점수/폴더 매핑)는 중복 구현하지 않는다.
- **역할 경계**:
  - `media-relink-ui`: 오프라인 미디어 파일 경로 재연결 전용. 이 모듈은 온라인 클립의 소스/테이크 교체 전용.
  - `clip-duplicate-array-ui`: 클립 복제·배치·충돌 회피 전용. 이 모듈은 기존 클립 자리/길이를 유지한 교체 전용.
  - `sourceEditIntents.ts`의 `ReplaceSelectedSameLength`(ACT-16): 단일 클립 동일길이 교체 intent 빌더.
    이 모듈은 단일/같은 소스 일괄 선택, 후보 판정, 정책, 승계 토글, 계획/되돌리기 상태를 담당하고
    최종 적용 시 기존 intent/명령 경로로 넘긴다(중복 실행 로직 없음).
- 통합 저장소 `src/modules/`에 `clip-duplicate-array-ui.mjs`·`media-relink-ui.mjs`가 이미 있으므로 별도 스냅샷을
  추가하지 않고 상대 import(`./clip-duplicate-array-ui.mjs`, `./media-relink-ui.mjs`)를 그대로 사용한다.
  두 파일은 원본 준비 폴더 스냅샷과 바이트 동일이며 import 경로 조정도 필요 없다.

## 데이터 계약 (호스트 어댑터에서 프레임 단위로 전달)

```js
// clip: 본체 JsonClip을 호스트 어댑터에서 변환해 전달
{
  id: 'clip-1',            // = clip_id
  trackId: 'v1',           // = track_id
  start: 120,              // = tl_range.start 프레임
  duration: 90,            // = tl_range.end - tl_range.start 프레임
  sourceId: 'asset-a',     // = asset_id
  sourceIn: 30,            // = src_range.start 프레임
  sourceOut: 120,          // = src_range.end 프레임
  locked: false,           // 선택: 클립 잠금
  trackLocked: false,      // 선택: 트랙 잠금
  effects: { /* ... */ },  // 선택: 승계 대상 효과 데이터
  keyframes: [/* ... */],  // 선택: 승계 대상 키프레임
  subtitles: [/* ... */],  // 선택: 승계 대상 자막
}

// candidate: 후보 테이크(소스/미디어 에셋)
{
  id: 'take-1',
  name: 'Take 1',          // 생략 시 path의 basename 또는 id
  path: 'media/take_1.mov',// 선택
  sourceId: 'asset-b',     // 생략 시 assetId/asset_id/id
  duration: 120,           // 소스 전체 길이 (프레임)
  inPoint: 0,              // 후보 인 포인트 (프레임)
  outPoint: 120,           // 후보 아웃 포인트 (프레임, <= duration)
}

// state
{
  version: 1,
  kind: 'clip-replace-take',
  project: { locked: false, readOnly: false },
  clips: [/* normalized clip */],
  candidates: [/* normalized candidate */],
  selectionMode: 'single' | 'same-source',
  selectedTargetIds: ['clip-1'],
  selectedCandidateId: 'take-1' | null,
  policies: { shortPolicy: 'freeze' | 'trim' | 'reject', longPolicy: 'trim' | 'reject' },
  inherit: { effects: true, keyframes: true, subtitles: true },
  plan: null | { /* buildClipReplacePlan 결과 */ },
  applied: null | { candidateId, entries, skipped, appliedRevision },
  undo: null | { version, kind: 'clip-replace-take-undo', entries: [{ id, clip }], candidateId },
  revision: 0,
}
```

- 길이 판정은 `candidate.outPoint - candidate.inPoint`(가용 길이)와 대상 클립 `duration`(필요 길이)의 차이로 계산한다.
- 후보 인 포인트는 `sourceIn`으로 보존되고, 아웃 포인트는 정책에 따라 `sourceIn + 필요 길이`(트림) 또는
  후보 `outPoint`(정지프레임)로 산출된다.
- **부족(short) 정책**
  - `freeze`(기본): 타임라인 시작·길이를 유지하고 마지막 프레임을 `freezeFrames`만큼 정지프레임으로 채운다.
  - `trim`: 타임라인 시작은 유지하고 클립 길이를 가용 길이로 줄인다(`timelineDuration = availableDuration`).
  - `reject`: `source-too-short`로 대상별 차단한다.
- **초과(long) 정책**
  - `trim`(기본): 타임라인 길이를 유지하고 소스 아웃 포인트만 필요 길이로 자른다.
  - `reject`: `source-too-long`으로 차단한다.
- 모든 상태/계획/뷰는 동결(frozen)된 새 객체이며 입력을 변경하지 않는다. JSON 직렬화 가능.

## 상태 전이

```
createClipReplaceState
  ├─ selectClipReplaceTarget(id|null) ─────────────▶ selectionMode 'single'
  ├─ selectSameSourceClipReplaceTargets(ref) ─────▶ selectionMode 'same-source' (같은 sourceId 일괄)
  ├─ setClipReplaceCandidates / setClipReplaceClips ─▶ 후보·클립 갱신(계획 무효화)
  ├─ selectClipReplaceCandidate(id|null) ──────────▶ 후보 선택
  ├─ setClipReplacePolicies / setClipReplaceInherit / toggleClipReplaceInherit
  │                                                  └▶ 정책·승계 토글(계획 무효화)
  ├─ evaluateTakeCandidateForTarget / List ────────▶ 길이 exact/short/long 판정(부작용 없음)
  ├─ buildClipReplacePlan ─────────────────────────▶ 대상별 applicable/blocked + replacedClip
  ├─ applyClipReplacePlan ─────────────────────────▶ state.clips 교체 + state.applied + state.undo 스냅샷
  └─ undoClipReplace ──────────────────────────────▶ 스냅샷으로 state.clips 복원, applied/undo 해제
```

- 선택·후보·정책·승계·클립이 바뀌면 `plan`은 `null`로 무효화된다. `applied`/`undo`는 다음 적용/되돌리기까지 유지된다.
- `applyClipReplacePlan`은 적용 가능한 대상만 교체하고 차단 대상은 `skipped`에 사유와 함께 남긴다.
  적용 가능 대상이 없으면 상태를 바꾸지 않고 `{ ok:false, reason }`을 반환한다.
- `undoClipReplace`는 적용 직전 대상 클립 스냅샷을 그대로 복원한다. 스냅샷이 없으면 `nothing-to-undo`.
- 클립 `id`/`trackId`/`start`는 유지된다. `sourceId`/`sourceIn`/`sourceOut`/`duration`/`freezeFrames`/`takeId`가
  교체 결과로 갱신되고, 승계 토글에 따라 `effects`/`keyframes`/`subtitles`가 유지되거나 비워진다.

### 오류/차단 코드

- 계획/명령 차단 사유: `no-targets`, `target-not-found`, `target-invalid`, `target-locked`, `no-candidate`,
  `candidate-not-found`, `candidate-invalid`, `source-too-short`, `source-too-long`, `project-locked`,
  `project-read-only`, `no-applicable-targets`, `nothing-to-undo`
- 명령/레시피 오류: `invalid-command`, `invalid-clips`, `invalid-candidates`, `invalid-policy`,
  `invalid-inherit`, `invalid-state`, `invalid-recipe`, `unknown-command`
- 잘못된 클립/후보/정책/승계 값은 상태 전이 함수에서 `TypeError`/`RangeError`를 던지고, 명령 경계에서 차단 결과로 변환된다.

## 공개 API 요약

- 상수: `CLIP_REPLACE_TAKE_VERSION`, `CLIP_REPLACE_TAKE_KIND`, `CLIP_REPLACE_PLAN_KIND`,
  `CLIP_REPLACE_UNDO_KIND`, `CLIP_REPLACE_SELECTION_MODES`, `CLIP_REPLACE_SHORT_POLICIES`,
  `CLIP_REPLACE_LONG_POLICIES`, `CLIP_REPLACE_INHERIT_KEYS`, `CLIP_REPLACE_LENGTH_STATUSES`,
  `CLIP_REPLACE_BLOCK_REASONS`, `CLIP_REPLACE_DEFAULT_OPTIONS`
- 정규화: `normalizeClipReplaceClip`, `normalizeTakeCandidate`, `normalizeClipReplaceState`
- 생성/선택/설정: `createClipReplaceState`, `selectClipReplaceTarget`, `selectSameSourceClipReplaceTargets`,
  `setClipReplaceClips`, `setClipReplaceCandidates`, `selectClipReplaceCandidate`,
  `setClipReplacePolicies`, `setClipReplaceInherit`, `toggleClipReplaceInherit`
- 판정/계획/적용/되돌리기: `evaluateTakeCandidateForTarget`, `evaluateTakeCandidateList`,
  `buildClipReplacePlan`, `applyClipReplacePlan`, `undoClipReplace`
- 아이콘 중심 뷰: `buildClipReplaceTakeView` → `targetRows`, `candidateRows`(`badgeIcon`: `check`/`scissors`/
  `snowflake`/`ban`), `toggles`(`sparkles`/`diamond`/`captions`), `policyIcons`, `iconActions`(`replace`/`undo`/`list-checks`),
  `summary`(`statusIcon`, 개수). 텍스트 목록 위주 화면 없이 아이콘·배지 중심으로 렌더한다.
- 저장/복원: `serializeClipReplaceState`, `deserializeClipReplaceState`(손상 JSON·버전·kind·undo 형식 불일치 시 `null`)
- AI 레시피/MCP: `executeClipReplaceCommand(state, command)`, `runClipReplaceRecipe(state, recipeOrJson)`
  - command: `selectTarget`, `selectSameSource`, `setClips`, `setCandidates`, `selectCandidate`,
    `setPolicy`/`setPolicies`, `setInherit`, `toggleInherit`, `evaluate`, `plan`, `apply`, `undo`, `view`,
    `serialize`, `deserialize`
  - 결과: `{ ok, status: 'ok'|'blocked', state, blocked, reason, result }`. 차단 시 원본 state 유지.
  - recipe: command 배열 / `{ steps }` / JSON 문자열. `step.optional === true`만 건너뛰고 첫 실패에서 중단.

## 본체 연결 지점

1. **타임라인 클립 선택/컨텍스트 메뉴 (`src/components/editor/TimelineDom.svelte`, `EditorShell.svelte`)**
   - 단일 교체: 클립 선택 → `selectClipReplaceTarget(clipId)`.
   - 같은 소스 일괄 교체: `selectSameSourceClipReplaceTargets(clipId)`로 같은 `asset_id` 클립을 한 번에 선택.
   - 기존 `ACT-16`(동일길이 교체)은 단일 대상 빠른 실행으로 유지하고, 일괄 교체는 같은 계획 결과를 순회해
     대상별 `ReplaceSelectedSameLength` intent를 생성하는 호스트 어댑터로 연결한다.
2. **미디어 빈/테이크 목록 (`MediaBin.svelte`, 소스 모니터)**
   - 후보는 `setClipReplaceCandidates(candidates)`로 전달. `evaluateTakeCandidateList`/`buildClipReplaceTakeView`의
     `candidateRows[].badgeIcon`으로 길이 부족·초과·차단을 아이콘 배지로 표시한다.
   - 후보 선택은 `selectClipReplaceCandidate(candidateId)`.
3. **교체 정책·승계 토글 (InspectorPanel 또는 아이콘 툴바)**
   - 짧은 테이크 정책은 `setClipReplacePolicies({ shortPolicy })`(아이콘: `snowflake`/`scissors`/`ban`),
     효과·키프레임·자막 승계는 `toggleClipReplaceInherit(key)`로 연결한다.
4. **적용/되돌리기**
   - `applyClipReplacePlan(state)` 결과의 `replacements`(교체된 클립)와 `skipped`(차단 사유)를 기존 프로젝트
     명령/히스토리 계층에 전달한다. 적용 전 스냅샷은 `state.undo`에 있으므로 UI 되돌리기는 `undoClipReplace(state)`를
     호출하고 복원된 `restored` 클립을 프로젝트에 반영한다.
   - 실제 렌더/디코딩/파일 쓰기는 하지 않는다.
5. **호스트 어댑터 (프레임 변환)**
   - `JsonClip.tl_range`/`src_range` → `start`/`duration`/`sourceIn`/`sourceOut` 프레임 변환은 기존
     `src/lib/editor/sourceEditIntents.ts`의 `rationalTimeToFrame` 경로를 재사용한다(새 시간 변환 구현 없음).
   - `asset_id` → `sourceId`, `clip_id` → `id`, `track_id` → `trackId`로 매핑한다.
6. **AI/API·MCP**
   - UI와 같은 순수 함수를 호출한다. MCP 도구는 `serializeClipReplaceState` JSON 문자열을 주고받고
     `executeClipReplaceCommand`/`runClipReplaceRecipe`로 상태 전이를 실행하면 된다.

## export 이름 충돌 확인

- 통합 저장소 `src/index.mjs`의 `clipReplaceTake` 네임스페이스 신규 1개 추가. 기존 257개 네임스페이스와 충돌 없음.
- 모듈 공개 export 33개는 기존 `clip-duplicate-array-ui`·`media-relink-ui`의 export를 재수출하지 않고
  내부 import만 하므로 이름 충돌 없음.

## 플랫폼 경계 (맥 기준)

- OS 분기·경로 API·인코더·단축키·파일 시스템 접근 없음. 맥 전용 코드 없음.
- 경로 문자열 정규화는 기존 `media-relink-ui`의 `normalizePath`를 재사용하며, 실제 파일 접근/표시는 호스트 계층에 둔다.
- Windows·Linux 빌드/테스트는 이번 범위에서 수행하지 않는다.

## 테스트 증거

- 실행: 통합 저장소 루트에서 `node --test` 및 `node --test tests/clip-replace-take-ui.test.mjs`
- 결과: 모듈 자체 테스트 30/30 통과, `tests/index.test.mjs` 네임스페이스 테스트 포함 전체 통과
  (`EXIT:0` 증거는 `INTEGRATION-REPORT.md` 참고)
- 범위: 상수/기본값, 클립·후보 정규화 검증, 단일/같은 소스 선택(잠금 제외 옵션 포함), 후보/정책/승계 설정,
  exact/short/long 판정과 3종 부족 정책·2종 초과 정책, 인 포인트 보존, 프로젝트 잠김/읽기전용·대상 잠금 차단,
  승계 토글, 부분 적용/스킵, 되돌리기 스냅샷 복원, 직렬화 왕복·손상 입력, 명령/레시피(JSON·optional·중단),
  아이콘 중심 뷰, 입력 불변성·결정성.

## GLM 사후 검수 대상 표시

> **GLM 사후 검수 대상** — OpenCode Go 경유 `opencode-go/glm-5.3-flash`로 검수한다.
> Z.AI GLM Coding Plan 경로는 사용하지 않는다. GLM 통과 전 `main` 병합·push 금지.

검수 초점:
1. 같은 길이·같은 위치 유지 규칙과 `shortPolicy`(`trim`/`freeze`/`reject`)·`longPolicy`(`trim`/`reject`) 의미 일관성
2. 후보 인·아웃 포인트(`inPoint`/`outPoint`) 보존 및 `freezeFrames` 산출 정확성
3. 효과·키프레임·자막 승계 토글이 계획/적용 결과에 반영되고 되돌리기로 원복되는지
4. 같은 소스 일괄 선택과 잠긴 대상 부분 적용/차단 사유 처리
5. `undo` 스냅샷 직렬화 왕복과 손상 입력 방어
6. AI 레시피/MCP 명령 경계의 차단 시 상태 불변성
7. 기존 `clip-duplicate-array-ui`/`media-relink-ui` 재사용 및 중복 구현 여부
