# 자석 스냅 통합 가이드

`magnetic-snap.mjs`는 DOM/프레임워크 의존성이 없는 순수 ES 모듈이다. 시간 단위는 초, 줌은 `px/sec`, 가이드 좌표는 타임라인 콘텐츠 기준 px다.

## 본체 연결 지점

| 시점 | 호출 | 비고 |
|---|---|---|
| 클립 드래그 시작 (`pointerdown`) | `snap.start({ time, zoom, candidates })` | 반환된 `time`으로 드래그 시작 시간 확정 |
| 드래그 이동 (`pointermove`) | `snap.move({ time, zoom, candidates, altKey })` | 반환된 `time`을 클립 위치에 적용, `guide`로 가이드라인 표시 |
| 드래그 종료 (`pointerup`) | `snap.end({ time, zoom, candidates, altKey })` | 최종 시간 확정 후 내부 상태 초기화 |
| 취소 (`pointercancel`, `blur`, `Escape`) | `snap.cancel()` | 상태만 초기화, 시간은 호출자가 유지 |

- `zoom`: 타임라인 스토어의 현재 `pxPerSecond`를 그대로 전달.
- `candidates`: 플레이헤드, 각 클립의 `clip-start`/`clip-end`, 마커를 `{ kind, time, id? }` 배열로 전달. 매 이동마다 최신 목록을 넘긴다.
- `altKey`: `PointerEvent.altKey`(또는 `Meta`/`Shift` 정책에 맞춘 값)를 그대로 전달.
- 가이드라인 렌더: `result.guide`가 있으면 `guide.x`에 세로선을 그리고 `guide.kind`/`guide.id`로 색상·라벨을 구분. `guide.x`는 콘텐츠 좌표이므로 뷰포트 표시 시 스크롤 오프셋을 더한다.
- AI/API에서 단발 판정이 필요하면 상태 없이 `resolveSnap({ time, zoom, candidates, altKey, activeSnap })`만 호출한다.

## API 요약

```js
import { createMagneticSnap, resolveSnap } from './magnetic-snap.mjs';

const snap = createMagneticSnap({
  thresholdPx: 8,          // 부착 임계(px)
  releaseThresholdPx: 14,  // 해제 임계(px), 부착 임계 이상으로 보정됨
  zoom: 100,               // 기본 px/sec
});

const r = snap.move({ time: 12.03, zoom: 120, candidates, altKey: false });
// r.time       최종 적용 시간(초)
// r.snapped    스냅 여부
// r.kind       'playhead' | 'clip-start' | 'clip-end' | 'marker' | null
// r.candidate  스냅된 후보 객체 또는 null
// r.guide      { x, time, kind, id, offsetPx, distancePx, distanceSec, candidate } | null
// r.reason     'attached' | 'sticky' | 'disabled' | 'none'
// r.activeSnap 다음 판정에 넘길 히스테리시스 상태
```

`resolveSnap`은 동일 입력에 항상 같은 결과를 내는 순수 함수다. 동률 시 `playhead > clip-start > clip-end > marker` 순이며, 같은 종류면 `id` 사전순, 그다음 입력 순서로 결정한다.

## 통합 시 주의점

1. **단위 일치**: `time`/후보 `time`은 초, `zoom`은 `px/sec`여야 한다. 밀리초나 `px/frame`을 넘기면 임계 환산이 틀어진다.
2. **줌 방어**: 음수·0·NaN·Infinity 줌은 기본값(`100`)으로 대체된다. 0에 가까운 극단 줌은 호출자에서 최소 줌을 보장하는 것이 좋다.
3. **후보 id**: 마커·클립 후보에 안정적인 `id`를 넣으면 후보 시간이 바뀌어도 히스테리시스가 같은 후보를 추적한다. `id`가 없으면 `kind + time`으로 식별한다.
4. **드래그 중인 클립 자신의 시작/끝**: 스냅 대상에 포함할지 정책을 정하고, 보통은 제외해 자기 자신에 붙는 현상을 막는다.
5. **종료 처리**: `pointerup`뿐 아니라 `pointercancel`/윈도우 blur에서도 `cancel()` 또는 `end()`를 호출해 상태가 남지 않게 한다.
6. **Alt 해제**: `altKey: true`인 프레임은 `activeSnap`이 비워지므로, Alt를 떼면 새 부착 판정이 일어난다(직전 히스테리시스 유지 안 함).
7. **불변성**: 반환된 `candidate`/`guide`는 복사본이지만, 후보 배열은 매 호출마다 새 최신 상태로 넘기는 것을 권장한다.
