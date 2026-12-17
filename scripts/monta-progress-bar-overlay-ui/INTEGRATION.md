# MontaCut 진행바 오버레이 UI — 통합 메모

DOM 의존 없는 순수 모듈. 렌더러는 반환된 좌표/색상만 사용한다.

## 연결 지점
- 진행 상태 계산: 플레이어의 `currentTime`, `duration` → `computeProgress()`
- 설정 UI/저장값: `normalizeConfig()`, `serializeOverlayConfig()`, `deserializeOverlayConfig()`
- 구간 마커: 챕터 시각 → `markerFromTime(time, duration, { color, label })`
- 렌더 프레임: `computeOverlayLayout(config, viewport, progress)` 결과로 바/필/마커 표시

## 공개 API (`monta-progress-bar-overlay-ui.mjs`)
- `DEFAULTS` — 기본 설정(동결)
- `clamp01(value)` — [0,1] 클램프, 비유한수 거부
- `computeProgress(current, duration)` — 0..1 비율(경계 클램프, `duration > 0`)
- `normalizeConfig(input)` — 검증·기본값 병합, 동결 객체 반환
- `markerFromTime(time, duration, { color?, label? })` — 마커 생성(비율 클램프)
- `computeOverlayLayout(config, viewport, progress)` — `{ ratio, position, bar, fill, colors, markers }`
  - `bar/fill`: `{ x, y, width, height }` (viewport 내부로 클램프)
  - `markers[]`: `{ ratio, x, y, height, color?, label? }`
- `serializeOverlayConfig(config)` / `deserializeOverlayConfig(json)` — JSON 왕복

## 통합 시 주의점
- 좌표 단위는 CSS px, viewport는 렌더 대상 컨테이너의 실제 크기(0 허용).
- `inset`은 좌우/상하 동일 적용이며 viewport 절반으로 자동 클램프된다.
- `position: 'top' | 'bottom'`, `thickness: 1..64`, `inset: 0..400`, 색상은 `#rgb/#rrggbb/#rrggbbaa`만 허용.
- 마커 `ratio`는 0..1만 허용(범위 밖은 거부), 최대 200개. 렌더 시 `x`는 바 경계로 클램프됨.
- 설정 변경 시 `normalizeConfig`를 다시 통과시키고, 저장은 직렬화 함수를 사용한다.
- 테스트: `node --test monta-progress-bar-overlay-ui.test.mjs`
