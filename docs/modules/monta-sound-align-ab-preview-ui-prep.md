# 통합 메모 — monta-sound-align-ab-preview-ui-prep

DOM·I/O·플랫폼 의존 없는 순수 ESM 모듈. 본체 수정 없이 import만으로 연결한다.
사운드 위치 정렬 단계에서 **적용 전(before) / 적용 후(after) 위치를 토글해 미리듣기 비교**하고,
일괄 정렬 결과를 클립별로 수락/거절(거절 시 원래 위치 복원)하는 상태 모델이다.

## 파일
- `src/modules/monta-sound-align-ab-preview-ui-prep.mjs` — 순수 상태 전이·뷰 모델·직렬화·AI 명령/레시피
- `src/modules/monta-sound-align-ab-preview-ui-prep.test.mjs` — `node --test` 테스트 12개
- `package.json` — `type: module`, `npm test` = `node --test`

모든 변경 함수는 입력을 변경하지 않고 새 동결 상태를 반환한다. UI와 AI/API는 같은
`executeAbCommand` / `runAbRecipe` / 상태 전이 함수를 사용한다.

## 상태 형태
```js
{
  version: 1,
  activeSide: 'before',            // before | after
  playheadMs: 2500,                // 타임라인 절대 재생헤드(ms)
  clips: [{
    clipId: 'c1',
    trackId: 't1',                 // 없으면 null
    originalStartMs: 1000,         // 원래 위치
    alignedStartMs: 1600,          // 정렬 결과 위치
    durationMs: 2000,              // 선택(기본 0)
    deltaMs: 600,                  // alignedStartMs - originalStartMs (표시용, 자동 계산)
    decision: 'pending',           // pending | accepted | rejected
  }],
}
```
`deltaMs`는 입력으로 넣지 않아도 정규화 시 계산된다(소수점 3자리 반올림).

## 공개 API
- 상수: `AB_PREVIEW_SCHEMA_VERSION`(1), `AB_RECIPE_VERSION`(1), `AB_SIDES`(`before|after`),
  `AB_DECISIONS`(`pending|accepted|rejected`), `DEFAULT_SIDE`(`before`), `AB_ICONS`(아이콘 키)
- 생성/정규화: `createAbPreviewState({ clips, activeSide?, playheadMs? })`, `normalizeAbPreviewState(state)`
- 조회: `getClip(state, clipId)`, `getClipComparison(state, clipId)`, `getClipComparisons(state)`
  - 각 행: `{ clipId, trackId, originalStartMs, alignedStartMs, deltaMs, effectiveStartMs, appliedDeltaMs, decision, restored, changed }`
- 전후 토글·재생헤드: `setActiveSide(state, side)`, `toggleActiveSide(state)`, `setPlayhead(state, playheadMs)`
  - 토글은 `activeSide`만 바꾸며 `playheadMs`를 그대로 유지한다.
- 클립별 수락/거절: `acceptClip(state, clipId)`, `rejectClip(state, clipId)`,
  `acceptAllClips(state)`, `rejectAllClips(state)`, `resetDecisions(state)`
  - 거절(`rejected`) 시 `after` 쪽 `effectiveStartMs`가 `originalStartMs`로 복원된다(`appliedDeltaMs = 0`).
  - `before` 쪽은 결정과 무관하게 항상 `originalStartMs`를 표시한다.
- 집계/확정: `getAbPreviewSummary(state)`, `getAlignResult(state)`
  - `getAbPreviewSummary`: `{ total, pending, accepted, rejected, movedClips, appliedMoves, restoredClips }`
  - `getAlignResult`: `clips[{ clipId, trackId, startMs, originalStartMs, alignedStartMs, deltaMs, appliedDeltaMs, decision, restored }]`,
    `acceptedClipIds`, `rejectedClipIds`, `pendingClipIds`. `startMs`는 거절이면 원래 위치, 수락·미결이면 정렬 위치.
- 아이콘 중심 UI 모델: `getAbPreviewModel(state)`
  - `toggle: { activeSide, nextSide, icon, labels: { before: '전', after: '후' } }`
  - `clips[].badge.icon` — `AB_ICONS.RESTORED`(거절 복원) / `MOVED`(이동) / `UNCHANGED`(변화 없음)
  - `clips[].actions.accept.icon`(`check`), `clips[].actions.reject.icon`(`x`)
- 직렬화: `serializeAbPreviewState(state)` ↔ `parseAbPreviewState(jsonOrObject)`
- AI/API: `executeAbCommand(state, command)`, `runAbRecipe(state, recipe)`

### command
```js
{ type: 'toggleSide' }
{ type: 'setSide', side: 'before' | 'after' }
{ type: 'setPlayhead', playheadMs }
{ type: 'accept', clipId }
{ type: 'reject', clipId }
{ type: 'acceptAll' }
{ type: 'rejectAll' }
{ type: 'resetDecisions' }
```

### 레시피 예시
```json
{
  "version": 1,
  "steps": [
    { "type": "setPlayhead", "playheadMs": 777 },
    { "type": "toggleSide" },
    { "type": "reject", "clipId": "c1" },
    { "type": "accept", "clipId": "c2" },
    { "type": "setSide", "side": "before" },
    { "type": "toggleSide" }
  ]
}
```
`runAbRecipe`는 객체, `steps` 배열, JSON 문자열을 모두 받는다. 각 step은 `executeAbCommand`와 동일하다.

## 본체 연결 지점
1. **정렬 결과 진입 (사운드 위치 정렬 단계)**
   - 일괄 정렬 계산 직후 클립별 `{ clipId, trackId, originalStartMs, alignedStartMs, durationMs }`를 모아
     `createAbPreviewState({ clips, activeSide: 'before', playheadMs: 현재_재생헤드 })`로 상태를 만든다.
   - 이후 모든 UI/AI 조작은 이 상태를 반환값으로 교체한다.
2. **전/후 미리듣기 토글 (뷰어·타임라인 미리보기)**
   - 토글 버튼은 `toggleActiveSide(state)` 또는 `executeAbCommand(state, { type: 'toggleSide' })`를 호출한다.
   - `getClipComparisons(state)`의 `effectiveStartMs`로 임시 타임라인/파형 고스트를 그리고,
     재생기는 `state.playheadMs`를 그대로 사용한다. 토글 전후 `playheadMs`는 변하지 않는다.
   - 오디오 재생 위치 시크가 필요하면 `state.activeSide`와 `state.playheadMs`를 그대로 넘긴다.
     (실제 시크/오디오 엔진 호출은 호스트 어댑터 책임)
3. **클립별 수락/거절 UI (아이콘 중심)**
   - 각 클립 행은 `getClipComparisons(state)`의 원래 위치(`originalStartMs`)·정렬 위치(`alignedStartMs`)·
     이동량(`deltaMs`)·유효 위치(`effectiveStartMs`)를 표시한다.
   - 수락 아이콘 → `acceptClip(state, clipId)`, 거절 아이콘 → `rejectClip(state, clipId)`.
   - 거절 즉시 `after` 쪽 `effectiveStartMs`가 원래 위치로 복원되고 배지는 `AB_ICONS.RESTORED`가 된다.
   - 일괄 버튼은 `acceptAllClips` / `rejectAllClips` / `resetDecisions`.
4. **정렬 확정·타임라인 반영**
   - 확정 버튼은 `getAlignResult(state)`의 `clips[].startMs`를 타임라인 클립 시작 위치로 커밋한다.
     거절 클립은 `originalStartMs`, 수락·미결 클립은 `alignedStartMs`가 들어간다.
   - `getAbPreviewSummary(state)`의 `pending`/`accepted`/`rejected`로 확정 가능 여부·배지 수를 표시한다.
5. **저장/복원·세션 재개**
   - 프로젝트/세션 저장 시 `serializeAbPreviewState(state)` JSON을 보관하고 복원 시 `parseAbPreviewState`.
   - 손상 JSON(`SyntaxError`)·버전 불일치(`RangeError`)는 호스트가 기본 상태/재정렬로 폴백한다.
6. **AI/API·레시피**
   - API 요청은 `executeAbCommand(state, command)`, 다단계 지시는 `runAbRecipe(state, recipe)`로 실행한다.
   - 응답에는 `serializeAbPreviewState(result)`와 `getAbPreviewSummary(result)`를 실어 UI와 동일 상태를 공유한다.

## 오류 계약
- `TypeError`: 필수 필드 누락·타입 불일치·state/command/recipe 형태 오류
- `RangeError`: 범위 위반(음수 시작/재생헤드, NaN/Infinity), 중복 `clipId`, 알 수 없는 `clipId`/side/decision/version/command
- `SyntaxError`: 손상된 JSON 문자열

## export 이름 충돌 확인
- 파일 경로 `src/modules/monta-sound-align-ab-preview-ui-prep.mjs`는 최신 통합 배치(AV, `src/modules/` 70개)와 겹치지 않는다.
- 통합 네임스페이스 `soundAlignAbPreview`는 기존 70개 네임스페이스에 없다.
- 공개 export 26개 중 기존 통합 모듈과 동일한 식별자는 `acceptClip`(soundAlignLowConfidenceReview),
  `getClip`(clipSpeedRipplePush), `setPlayhead`(sourceMonitorInoutInsert) 3개다.
  본체 통합은 모듈별 네임스페이스 export(`export * as soundAlignAbPreview`)이므로 top-level 충돌은 없고,
  같은 스코프에 평면 import할 경우에만 위 3개를 별칭 처리하면 된다.

## 플랫폼 경계 (맥 기준)
- 이 모듈에는 경로·인코더·단축키·OS 분기 등 **플랫폼 의존 코드가 없다. 맥 전용 부분은 없음.**
- 시간 단위는 ms, 상태는 플레인 JSON이라 macOS/Windows/Linux 어댑터에서 동일하게 동작한다.
- 아이콘 세트 매핑(`AB_ICONS` → 실제 아이콘), 오디오 시크/재생 엔진, ms 표시 포맷은 호스트 어댑터 계층에 둔다.

## 테스트 증거
- 실행: `node --test` (작업 루트, Node v26.8.1)
- 결과: `tests 12`, `pass 12`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`, `EXIT:0`
- 범위: 초기 상태/불변·동결, 클립별 원래·정렬·이동량·유효 위치, 전후 토글 재생헤드 유지,
  클립별 수락/거절 및 거절 시 원래 위치 복원, 일괄 수락/거절/초기화·요약, 확정 배치,
  아이콘 중심 UI 모델, AI 명령·레시피(객체/JSON/배열), 직렬화 왕복, 입력 검증, 원본 불변성.
