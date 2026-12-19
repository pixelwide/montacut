# clip-audio-detach-relink 통합 메모

순수 ES 모듈(`clip-audio-detach-relink.mjs`)이며 DOM·Node·플랫폼 API에 의존하지 않는다. 타임라인 UI와 AI API/레시피가 같은 판정 함수를 호출한다. 본체 연결 시 `src/modules/clip-audio-detach-relink.mjs`로 복사하고, 내보내기 이름 충돌은 없다(본체 `scripts/`, `src/`에서 14개 export 모두 0건 확인).

## 데이터 계약

```js
project = {
  tracks: [{ id, kind: 'video' | 'audio', locked? }],
  clips: [{
    id, trackId, start, duration, sourceOffset, // sourceIn 별칭 허용
    hasAudio, audioMuted?, kind?: 'video' | 'audio', locked?,
    detachedFrom?, detachedAudioId?, audioDetached?
  }]
}
```

- 분리된 쌍: `audio.detachedFrom === original.id` 또는 `original.detachedAudioId === audio.id`
- 고아: 한쪽만 남아 참조 대상이 없는 경우 (`audio-orphan` / `original-orphan`)
- 모든 함수는 입력을 변경하지 않고 새 객체를 반환한다.

## 연결 지점

- **분리 버튼 활성화**: `canDetachAudio(project, clipId)` → `{ canDetach, reason }`
  - 방어 사유: `NO_AUDIO`, `AUDIO_ONLY_CLIP`, `ALREADY_DETACHED`, `TRACK_LOCKED`, `CLIP_LOCKED`, `CLIP_NOT_FOUND`, `TRACK_NOT_FOUND`
- **분리 실행 계획**: `planDetachAudio(project, { clipId, preferredTrackId?, newTrackId? })`
  - `audioClip`은 원본과 같은 `start`·`duration`·`sourceOffset` 유지
  - 트랙 선택 `trackChoice.strategy`: `preferred-track` → `empty-track`(빈 오디오 트랙 우선) → `free-track` → `new-track`(겹치면 새 트랙 제안, `suggestedTrack` 반환)
  - 원본 패치 `originalPatch = { audioMuted: true, detachedAudioId }` 적용
- **분리 상태 배지**: `computeClipBadges(project, { tolerance? })` → `[{ clipId, icon, state }]`
  - 아이콘 전용: `detach`(정상 분리) / `detach-warning`(구간 어긋남) / `unlink`(고아)
- **재연결 판정**: `evaluateRelink(project, target, { tolerance = 0.05, anchor = 'video' })`
  - `status`: `aligned` | `misaligned` | `orphan` | `not-detached`
  - `deltas = audio - original` (`start`, `duration`, `sourceOffset`)
  - 어긋나면 `realign = { anchor, clipId, role, patch, delta }`로 재정렬 패치 계산 (기본은 영상 기준으로 오디오를 맞춤, `anchor: 'audio'`면 반대)
  - 한쪽 삭제 시 `status: 'orphan'`, `reason: MISSING_ORIGINAL | MISSING_AUDIO`, `orphanKind`
- **재연결 실행**: `planRelink(...)` → `{ removeClipIds, patches, realign, needsRealign }`, `applyRelinkPlan(project, plan)`로 새 프로젝트 반환
- **AI/API 레시피**: `runDetachRelinkRecipe(project, { action, ... })`
  - action: `can-detach`, `plan-detach`, `find-pairs`, `evaluate-relink`, `plan-relink`, `apply-relink`, `clip-badges`

## API 요약

- 상수: `AUDIO_DETACH_REASONS`, `RELINK_STATUS`, `RELINK_REASONS`, `BADGE_ICONS`, `DEFAULT_RELINK_TOLERANCE`, `RECIPE_ACTIONS`
- 판정/계획: `canDetachAudio`, `planDetachAudio`, `findDetachedPairs`, `evaluateRelink`, `planRelink`, `applyRelinkPlan`, `computeClipBadges`, `runDetachRelinkRecipe`

## 주의점

- 잘못된 입력은 `Error.code`로 구분한다: `INVALID_PROJECT`, `INVALID_CLIP_ID`, `INVALID_OPTIONS`, `INVALID_PREFERRED_TRACK`, `INVALID_NEW_TRACK_ID`, `INVALID_TARGET`, `INVALID_TOLERANCE`, `INVALID_ANCHOR`, `INVALID_RECIPE`, `UNKNOWN_ACTION`, `INVALID_PLAN`.
- 허용 오차 기본값은 `0.05`초이며 `tolerance: 0`으로 정확 일치만 허용할 수 있다.
- 새 오디오 클립 id는 `detached-audio-<원본id>`(+충돌 시 `-2`, `-3`…)로 결정적이다. 새 트랙 id는 `audio-new-<n>`이며 `newTrackId`로 지정할 수 있다.
- `planDetachAudio`는 계획만 만들고 프로젝트를 적용하지 않는다. 본체에서 `audioClip` 추가와 `originalPatch` 적용을 수행한다.
- 테스트: `node --test clip-audio-detach-relink.test.mjs` (23개 전원 통과).
