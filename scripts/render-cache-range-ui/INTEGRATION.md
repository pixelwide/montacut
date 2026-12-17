# INTEGRATION — render-cache-range-ui

순수 모듈(`render-cache-range-ui.mjs`)이며 DOM·Node 전용 API에 의존하지 않는다. 본체에서는 타임라인 상태에서 파생된 캐시 구간만 이 모듈로 관리한다.

## 본체 연결 지점

| 지점 | 호출 | 비고 |
|---|---|---|
| 타임라인 렌더(캐시 막대) | `applyCacheCommand(state, {type:'inspect'})` 또는 `normalizeRanges` | 반환 `ranges`를 픽셀 좌표로 스케일해 막대 렌더. `ratio`로 진행률 표시 |
| 렌더 완료 | `applyCacheCommand(state, {type:'add', range})` | 겹침·인접 구간 자동 병합 |
| 클립 이동/트림/효과 변경 | `applyCacheCommand(state, {type:'invalidate', edit})` | `edit` 형식은 `CACHE_RANGE_RECIPE.editTypes` 참고 |
| 해상도/품질 변경 | `invalidate`에 `{type:'resolution'}` / `{type:'quality'}` | `fullInvalidation:true`, `remaining:[]` |
| 저장/복원 | `serializeCacheState` / `deserializeCacheState` | `version:1` JSON. 복원 시 자동 정규화 |
| AI/도구 호출 | `CACHE_RANGE_RECIPE` + `applyCacheCommand` | 명령 타입: `add`, `split`, `invalidate`, `inspect`, `serialize` |

## 상태 형식

```js
{ totalDuration: number /* seconds */, ranges: [{ start, end }] /* half-open [start,end) */ }
```

- 모든 구간은 `[0, totalDuration]`으로 클램프되고, 길이 0·범위 밖 구간은 버려진다.
- 음수 시작은 0으로 클램프, `start > end`는 스왑된다.
- `move`/`trim`은 `from/to` 또는 `before/after`를 받아 양쪽 footprint 합집합을 무효화한다.
- `effect`는 `range`(또는 `from/to`)만 무효화한다.
- `splitAt` 결과는 잘린 조각을 유지하지만, 다음 `add`/`normalize` 호출 시 인접 구간으로 재병합된다. 영구 분할 표시가 필요하면 호출 측에서 별도 마커를 둔다.
- 상태는 불변으로 다룬다. `applyCacheCommand`는 새 `{state, result}`를 반환하며 입력을 변경하지 않는다.

## 주의점

- 시간 단위는 초(seconds), 구간은 반열린 `[start, end)`이다. UI 픽셀 변환은 호출 측 책임.
- `totalDuration <= 0`이면 모든 구간이 빈 배열이 된다.
- 알 수 없는 `edit.type`/`command.type`은 `TypeError`를 던지므로 UI에서 사용자 입력을 검증할 것.
- 내보내기 큐·프록시 미디어 상태는 이 모듈 범위 밖이다. 캐시 구간 연산 결과만 소비한다.
