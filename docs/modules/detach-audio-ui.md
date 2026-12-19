# detach-audio-ui 통합 메모

순수 모듈(`detach-audio-ui.mjs`)로 DOM/에디터 상태에 의존하지 않는다. 본체에서는 타임라인 상태를 아래 형태로 매핑해 호출한다.

```js
project = {
  tracks: [{ id, kind: 'video' | 'audio' }],
  clips: [{ id, trackId, start, duration, hasAudio, audioMuted?, linkGroupId? }],
}
```

## 연결 지점

- 클립 선택 상태 → `clipIds` (영상 클립만 분리 대상)
- "오디오 분리" 버튼 활성화: `canDetachClip(project, clipId)` 또는 `planDetach(project, { clipIds }).ok`
- 분리 실행: `planDetach(project, { clipIds, mode, targetTrackId?, autoPlace? })`
  - `mode`: `mute-original`(원본 음소거) / `remove-original`(원본 오디오 제거) / `keep-link`(원본 음소거 + `linkGroupId` 연결)
  - `targetTrackId`: 선호 오디오 트랙. 겹치면 `autoPlace: true`일 때 다른 오디오 트랙을 순서대로 탐색, `false`면 `track-overlap` 충돌
- 미리보기/충돌 UI: `plan.items`(생성될 오디오 클립 + 원본 패치), `plan.conflicts`(clipId + code)
- 적용: `applyDetach(project, plan)` → 새 project 반환(입력 불변)
- 되돌리기: `plan.inverse`를 보관하고 `undoDetach(appliedProject, plan)` 호출
- API/레시피 저장: `serializePlan(plan)` / `deserializePlan(text)` (schema `monta.detach-audio-plan`, version 1)

## 주의점

- `applyDetach`는 트랙 종류/겹침을 재검증하지 않고 계획을 그대로 적용한다. 계획 이후 타임라인이 바뀌면 `planDetach`를 다시 호출할 것.
- 충돌 코드: `clip-not-found`, `missing-track`, `not-video-track`, `no-audio`, `no-audio-track`, `track-overlap`, `no-available-track`.
- 잘못된 입력은 `Error.code`(`invalid-project`, `invalid-options`, `invalid-mode`, `invalid-target-track`, `invalid-plan`, `invalid-serialized`)로 구분한다.
- `undoDetach`는 생성 클립을 제거하고 원본의 `hasAudio`/`audioMuted`/`linkGroupId`만 복원한다(원본의 다른 필드는 보존).
- 새 오디오 클립 id는 `detached-<원본id>`(+충돌 시 `-2`, `-3`…)로 결정적이며, 본체 id 체계와 다르면 적용 전에 매핑이 필요하다.
- 채널 매핑·J/L 컷·기존 링크 그룹 편집 로직은 이 모듈 범위 밖이다.
