# watermark-overlay-ui 통합 메모

DOM/캔버스 의존 없는 순수 모듈. 본체 수정 없음(독립 작업물).

## 본체 연결 지점
- **미리보기/편집 패널**: `normalizeConfig`/`applyPatch`로 상태 보관, `computeLayout`으로 오버레이 사각형·회전·경고를 렌더러에 전달.
- **타임라인/재생 헤드**: `resolveTiming`으로 표시 구간·페이드 확정, `overlayStateAt`으로 현재 `visible`/`alpha` 계산.
- **내보내기 렌더 루프**: 프레임마다 `computeLayout(config, {width,height})` + `overlayStateAt(config, duration, t)`만 호출. 해상도/비율이 바뀌면 레이아웃은 자동 재계산됨.
- **저장/불러오기**: `serializeConfig`/`deserializeConfig`, 프리셋은 `createPresetStore`.
- **실행 취소**: `applyPatch`가 돌려주는 `inverse`를 스택에 저장, 되돌릴 때 `applyPatch(current, inverse)`.

## API 요약
| 함수 | 역할 |
|---|---|
| `normalizeConfig(input)` / `validateConfig(input)` | 기본값 채움·정규화(실패 시 throw) / 오류 목록 반환 |
| `resetConfig()` | 기본값 복제 |
| `normalizeRotation(deg)` | `[0,360)` 정규화 |
| `applyPatch(config, patch)` | 중첩 병합 + `{config, inverse}` 반환 |
| `computeLayout(config, canvasOverride?)` | `rect`(비회전), `bounds`(회전 AABB), `safeRect`, `warnings` |
| `resolveTiming(config, duration)` / `overlayStateAt(config, duration, t)` | 표시 구간·페이드 확정 / `[start,end)` 가시성·알파 |
| `serializeConfig` / `deserializeConfig` | JSON 왕복 |
| `createPresetStore(initial?)` | `save/load/list/has/remove/toJSON` |

## 주의점
- **정책**: 형태·타입·enum·미지 키는 거부(throw `WatermarkValidationError`), 수치 범위 초과는 클램프. `margin`은 ratio 0~0.5, px 0~4096. `widthRatio` 0.01~1, `opacity` 0~1, `safeArea` 각 0~0.5.
- **여백**: 중앙 앵커 축(`center`, `*-center`, `middle-*`의 해당 축)은 여백을 무시. 오버레이는 캔버스 안으로 클램프되며, 회전 AABB 기준으로 `CANVAS_OVERFLOW`/`SAFE_AREA_EXCEEDED` 경고를 낸다.
- **크기**: `widthRatio`는 캔버스 폭 기준, 높이는 `source` 원본 비율 유지(픽셀 반올림).
- **회전**: `rect`는 회전 전 기준, 경고·안전영역 판정은 회전 후 `bounds` 기준.
- **표시 구간**: 종료 시각은 배타적(`t >= end`면 숨김). 페이드 인/아웃은 구간 길이 안으로 클램프되며, `fadeIn + fadeOut <= span`.
- **상태 불변성**: 모든 함수는 새 객체를 반환. `inverse`의 중첩 값은 이전 설정 객체 참조이므로 직접 변형하지 말 것.
- **프리셋**: 저장소는 메모리 내 Map. 영속화는 `toJSON()` 결과를 본체 저장소에 기록하고 `createPresetStore(saved)`로 복원.
- 안전영역 가이드·텍스트·스티커와의 충돌 회피는 본 모듈 범위 밖(좌표/경고만 제공).
