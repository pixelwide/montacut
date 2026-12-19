# 내보내기 구간 선택 모듈 통합 메모

대상: `export-range-ui.mjs` (순수 ESM, DOM/브라우저 의존 없음, 시간 단위 초)

## 본체 연결 지점
- 타임라인 로드/길이 변경 → `createState({ timelineDuration })` 또는 `setTimelineDuration(state, duration)`
- 재생헤드 이동/인·아웃 버튼 → `setInFromPlayhead` / `setOutFromPlayhead`
- 마커에서 인/아웃 → `setInFromMarker` / `setOutFromMarker`
- 클립 선택 → `setRangeFromClip(state, { start, end })`
- 모드 UI(전체/선택/사용자) → `setMode(state, 'full' | 'selection' | 'custom')`, 표시값은 `getEffectiveRange(state)`
- "현재 구간 추가" → `addCurrentRange(state)`, 목록 UI는 `ranges`, `getTotalDuration(state)`
- 목록 조작 → `addRange`, `removeRange`, `moveRange`, `mergeOverlaps`
- 저장/복원(AI 레시피 포함) → `serialize(state)` / `deserialize(jsonOrObject)`

## API 요약
- 상태: `{ version, timelineDuration, mode, points:{in,out}, selectionRange, ranges:[{id,name,start,end}], nextId }` (모든 연산은 새 객체 반환, 원본 불변)
- 조회: `getEffectiveRange`, `getRangeDuration`, `getTotalDuration`, `formatTime`, `autoRangeName`
- 상수: `MODES`, `MIN_RANGE_DURATION`(0.1초)

## 주의점
- 모든 좌표는 초 단위. 음수/NaN/Infinity/숫자 아닌 값은 `RangeError` throw → UI에서 입력 검증 또는 try/catch.
- 인>아웃은 스왑으로 교정, 타임라인 밖은 클램프, 빈 구간은 목록 추가 시 무시, 인/아웃 최소 길이 0.1초 보장.
- 겹치거나 맞닿은 구간은 추가/역직렬화 시 자동 병합(앞선 구간의 id·name 유지). 순서 변경은 병합하지 않음.
- `selection` 모드에서 선택 클립이 없으면 `points`로 폴백. `full` 모드는 저장된 points를 건드리지 않음.
- 출력 형식·해상도 설정, 실제 인코딩/큐 실행, 구간 들어내기·추출 로직은 이 모듈 범위 밖 — `getEffectiveRange`/`ranges` 결과를 그대로 전달.
- `deserialize`는 경계값을 교정하지만 손상 JSON·잘못된 스키마는 `RangeError`. 직렬화 `version: 1` 유지.
