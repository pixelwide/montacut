# 연결 지점 (Integration)

순수 모듈: `monta-preview-adaptive-quality-ui-prep.mjs` (DOM/전역 의존 없음).

## 연결 지점
- **재생 루프**: 프레임 통계 집계 후 `reportMetrics(state, { dropRate, nowMs })` 호출 → 반환된 `state.scale`을 미리보기 렌더러 해상도 배율(1·1/2·1/4)에 적용.
- **UI 수동 토글**: `setManualScale(state, scale)` / `setMode(state, 'auto' | 'manual', scale?)`.
- **내보내기 시작/종료**: `applyCommand(state, buildExportCommand(state))`로 원본 해상도(1) 강제, 종료 시 `applyCommand(state, buildEndExportCommand())`로 이전 배율 복원.
- **상태 저장/복원**: `serializeState(state)` → 저장, `deserializeState(json)` → 복원.
- **AI API·레시피**: `applyCommand(state, command)` 하나로 동일 연산 실행. 명령 예: `{type:'setScale',scale:0.5}`, `{type:'setMode',mode:'auto'}`, `{type:'reportMetrics',dropRate:0.08,nowMs:1000}`, `{type:'export',scale:1,restoreScale:0.5}`, `{type:'endExport'}`.

## 동작 규칙
- 기본 임계: 하향 `dropRate > 0.05`, 상향 `dropRate <= 0.02`, 최소 유지 `2000ms`, 안정 구간 `5000ms` (`createState({config})`로 교체 가능).
- 자동 모드에서 임계 초과 시 한 단계 하향, 안정 구간 + 최소 유지 충족 시 한 단계 상향. 히스테리시스 구간에서는 유지.
- 수동 모드·내보내기 중에는 메트릭이 배율을 바꾸지 않음.
- 잘못된 입력(음수/NaN 드롭률, 0..1 밖, 알 수 없는 배율·모드·명령)은 예외로 거부.
- 플랫폼 의존 요소 없음(맥/윈도우 공통 순수 로직).
