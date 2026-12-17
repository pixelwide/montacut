# INTEGRATION — transition-duration-drag-ui

DOM 의존 없는 순수 모듈. 본체에서는 상태 보관/렌더만 붙이고 계산은 전부 이 모듈에 위임한다.

## 연결 지점

1. **드래그 핸들 `pointermove`**
   - `const next = dragDuration(state, e.movementX ?? dx, { snap })`
   - `state`는 `{ duration, leftClipDuration, rightClipDuration, pxPerSecond, boundaryOffset, mode, snap, snapThreshold }`.
   - `next.duration`, `next.boundaryOffset`을 상태에 반영, `next.status`/`next.warnings`로 경고 UI 표시.
   - `movementX` 대신 누적 `dx`를 넘겨도 동일(px 단위, `pxPerSecond`로 초 환산).
2. **프리셋 버튼 (0.25/0.5/1/2초)**
   - `applyPreset(state, 0.5)` — 미지원 값은 `RangeError`.
3. **겹침 보정 모드 토글**
   - `state.mode`: `'split'` | `'fixed-left'` | `'fixed-right'`.
4. **저장/복원**
   - `serializeState(state)` → 문자열, `deserializeState(json)` → 정규화 상태.
   - 복원 후 반드시 `resolveOverlap(state)`로 클램프 결과를 UI에 반영.

## API 요약

| 함수 | 반환 |
| --- | --- |
| `secondsFromDrag(deltaPx, pxPerSecond)` | 초(=`deltaPx / pxPerSecond`) |
| `snapDuration(duration, threshold)` | 프리셋 근접 시 스냅 값 |
| `maxDurationFor(L, R, offset)` | `max(0, min(L-offset, R+offset))` |
| `resolveOverlap(state)` | `{ duration, boundaryOffset, leftUsed, rightUsed, leftRemaining, rightRemaining, maxDuration, clamped, corrected, status, warnings }` |
| `dragDuration(state, deltaPx, opts)` | `resolveOverlap` 결과 + `snapped` |
| `applyPreset(state, preset)` | `resolveOverlap` 결과 + `snapped` |
| `serializeState` / `deserializeState` | JSON 문자열 / 정규화 상태 |

상수: `PRESET_DURATIONS`, `MIN_DURATION`(0.05s), `SNAP_THRESHOLD`(0.08s), `CORRECTION_MODES`.

## 모델/주의점

- 겹침 소비량: `leftUsed = duration + boundaryOffset`, `rightUsed = duration - boundaryOffset`. 즉 기본(offset 0)에서 양쪽 클립이 각각 `duration`만큼 필요 → 최대 `min(L, R)`.
- `boundaryOffset`은 `[-duration, duration]`으로 정규화된다.
- 보정 모드: `split`은 duration을 양쪽 대칭 축소, `fixed-left`는 왼쪽 사용량 유지 후 오른쪽/길이 축소, `fixed-right`는 반대.
- `status`: `ok` | `warning`(보정/클램프/스냅/최소미달) | `blocked`(클립 길이 0, `duration=0`).
- `warnings`: `overlap-corrected`, `clamped-max`, `clamped-min`, `snapped`, `zero-clip-length`.
- 최소 지속시간은 `min(MIN_DURATION, min(L, R))` — 아주 짧은 클립에서도 0으로 붕괴하지 않음.
- UI 렌더는 `leftRemaining`/`rightRemaining`으로 겹침 여유를 표시하고, `status==='blocked'`면 드래그 비활성화 권장.
- 테스트: `node --test transition-duration-drag-ui.test.mjs`.
