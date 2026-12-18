# 연결 지점 — monta-render-frame-drop-report-ui-prep

DOM·FS·인코더 의존 없는 순수 ESM 모듈. 본체 수정 없이 import만으로 연결한다.

## 본체 연결 지점
- 렌더 완료/중간 점검 직후: 출력 프레임 메타(`{ frame, timestampMs }[]`)를 모아 `buildFrameDropReport({ frames, fps?, toleranceMs?, criticalMissingFrames?, criticalDuplicateFrames? })` 호출.
- 결과 패널/API 응답: 반환된 `report.segments`(구간별 누락·중복·역전)와 `report.decision`/`report.rerenderRecommended`를 표시. 저장·전송은 `serializeReport(report)` JSON 사용.
- 저장본 복원·검증: `parseReport(json)` — 손상/버전 불일치 시 `FrameReportError.code`로 구분.
- AI API·레시피: `describeOperations()`로 op 스키마 노출, `applyRecipe(state, [{ op: 'inspect'|'serialize'|'parse'|'reset', ... }])`로 동일 연산 순차 실행.

## 공개 API
- 상수: `SCHEMA_VERSION`, `ISSUE_KINDS`, `SEVERITIES`, `DECISIONS`, `DEFAULT_CONFIG`, `OPERATIONS`, `PLATFORM`
- `buildFrameDropReport(input)` → 동결 리포트 `{ schemaVersion, config, frameCount, uniqueFrameCount, maxFrame, segments, summary, decision, rerenderRecommended }`
- `assertReport(report)`, `serializeReport(report)`, `parseReport(json)`
- `describeOperations()`, `applyRecipe(initial, recipe)`
- 오류: `FrameReportError` (`INVALID_INPUT`, `INVALID_FRAMES`, `INVALID_FRAME`, `INVALID_TIMESTAMP`, `INVALID_CONFIG`, `INVALID_REPORT`, `INVALID_JSON`, `INVALID_RECIPE`, `UNKNOWN_OP`)

## 판정 규칙
- 입력: `frames` 항목 `{ frame: 0 이상 정수, timestampMs: 0 이상 유한수 }`, `fps > 0`, `toleranceMs >= 0`, 임계치는 1 이상 정수.
- 누락: 0..maxFrame 범위에서 관측되지 않은 프레임을 연속 구간으로 병합. `frameCount >= criticalMissingFrames`면 `critical`.
- 중복: 같은 `frame`의 초과 등장을 연속 프레임 구간으로 병합. `extraCount >= criticalDuplicateFrames`면 `critical`.
- 역전: 직전 프레임 대비 타임스탬프 하락이 `toleranceMs` 초과일 때만 감지, 연속 역전 병합, 항상 `critical`.
- 결정: 이슈 없음 `ok`, warning만 `review`, critical 존재 `rerender`(`rerenderRecommended: true`).

## 플랫폼 경계
- 경로·인코더·단축키 의존 없음(맥 기준 개발, 타 OS 동일 동작). `PLATFORM`에 `platformDependent: false` 표시.
