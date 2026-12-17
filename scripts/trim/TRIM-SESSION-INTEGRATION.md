# 통합 가이드 — clip-trim-ripple

## 파일
- `clip-trim-ripple.mjs` — 순수 편집 모듈 (DOM/스토어 의존 없음)
- `clip-trim-ripple.test.mjs` — `node --test clip-trim-ripple.test.mjs` (25개)

## 데이터 계약
```js
{
  fps: 30,
  minClipDuration: 0.1, // 초, 선택. 기본 1프레임
  clips: [{
    id: 'clip-a',
    start: 0,            // 타임라인 시작(초)
    duration: 2,         // 클립 길이(초)
    sourceOffset: 0.5,   // 원본 소스 인점(초)
    sourceDuration: 10   // 원본 소스 전체 길이(초) — 핸들 여유 계산에 필수
  }]
}
```
모든 시간은 프로젝트 fps 기준 프레임 그리드로 스냅된다. 클립은 겹칠 수 없고(인접 허용), `sourceOffset + duration <= sourceDuration`을 만족해야 한다.

## 본체 연결 지점
1. **드래그 시작(pointerdown)**: `createTrimSession(timeline)` → `beginTrim(session, { clipId, edge, mode, delta: 0 })`
2. **드래그 이동(pointermove)**: `updateTrim(session, { delta })` — `delta`는 드래그 시작점 기준 누적 초. 원본 스냅샷에서 매번 재계산하므로 드리프트 없음. 반환된 `session.timeline`으로 미리보기 렌더.
3. **확정(pointerup)**: `commitTrim(session)` → `session.changes`를 스토어에 적용하고 `session.timeline`을 확정 상태로 사용.
4. **취소(Esc/pointercancel)**: `cancelTrim(session)` → `session.timeline`이 원본과 동일하게 복원됨.
5. **AI/API 호출**: `applyTrimCommand(timeline, command)` 한 번으로 시작·적용·확정까지 수행. `session.changes`와 `session.timeline`을 그대로 사용.

## API
- `snapToFrame(seconds, fps)`
- `normalizeTimeline(timeline, options?)` — 검증/프레임 스냅/정렬
- `createTrimSession(timeline, options?)` — 상태: `idle → trimming → committed | cancelled`
- `beginTrim(session, command)` / `updateTrim(session, deltaOrObject)` / `commitTrim(session)` / `cancelTrim(session)`
- `applyTrimCommand(timeline, command, options?)`
- `ClipEditError` — `error.code`로 분기

### command
```js
{ clipId, edge: 'start' | 'end', mode: 'trim' | 'ripple' | 'roll', delta: seconds }
```
- `trim`: 해당 클립만 조정. 시작 트림은 끝점 고정, 종료 트림은 시작점 고정. 이전/다음 클립과 타임라인 0 경계로 클램프.
- `ripple`: `end`는 뒤 클립들을 `delta`만큼, `start`는 뒤 클립들을 `-delta`만큼 일괄 이동. `start`는 클립의 타임라인 시작점과 소스 아웃점을 고정하고 인점/길이만 변경.
- `roll`: 인접한 두 클립 경계를 이동. 왼쪽 클립은 길이/소스 테일, 오른쪽 클립은 시작/길이/소스 인점이 바뀌며 두 클립 길이 합과 오른쪽 끝점은 보존. 인접하지 않으면 `NOT_ADJACENT`.

### commit 결과
`changes`는 실제로 값이 바뀐 클립만 타임라인 순서로 반환한다.
```js
{
  clipId, start, duration, sourceOffset,
  previous: { start, duration, sourceOffset },
  reason: 'edit' | 'ripple-shift' | 'roll'
}
```
`session.requestedDelta`, `session.appliedDelta`, `session.clamped`로 클램프 여부를 UI에 표시할 수 있다.

## 주의점
- `fps`와 `sourceDuration`이 필수다. 원본 소스 길이가 없으면 핸들 여유(확장 가능 범위)를 계산할 수 없다.
- `minClipDuration`은 프레임 수로 올림(`ceil`)되어 보장된다. 타임라인에 이미 더 짧은 클립이 있으면 `CLIP_TOO_SHORT`로 거부된다.
- 모든 편집은 프레임 단위로 클램프된다. `delta`가 프레임 경계와 어긋나면 반올림된다.
- 세션/타임라인 입력은 변경되지 않는다(불변). 반환된 새 세션/타임라인을 사용할 것.
- 상태 전이는 엄격하다: `beginTrim`은 `idle`에서만, `updateTrim`/`commitTrim`/`cancelTrim`은 `trimming`에서만 가능하며 위반 시 `INVALID_STATE`.
- 주요 오류 코드: `INVALID_FPS`, `INVALID_TIMELINE`, `INVALID_CLIP`, `INVALID_CLIP_DURATION`, `INVALID_SOURCE_RANGE`, `OVERLAPPING_CLIPS`, `DUPLICATE_CLIP_ID`, `CLIP_TOO_SHORT`, `CLIP_NOT_FOUND`, `INVALID_COMMAND`, `INVALID_EDGE`, `INVALID_MODE`, `INVALID_DELTA`, `NO_ADJACENT_CLIP`, `NOT_ADJACENT`, `INVALID_STATE`.
- 실행 취소는 `session.originalTimeline`을 히스토리에 저장하거나 `changes[].previous`를 역적용하면 된다.
