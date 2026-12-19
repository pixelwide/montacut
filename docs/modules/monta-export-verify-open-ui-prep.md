# 연동 지점

`monta-export-verify-open-ui-prep.mjs`는 DOM·Node·플랫폼 API가 없는 순수 모듈이다.
플랫폼 의존 코드는 `PLATFORMS` 한 곳에만 있으며 `PLATFORM_ORDER`는 맥(`darwin`)을 먼저 둔다.

- 검증: `verifyExportFile({ outputPath, actual: { exists, sizeBytes, durationSec }, expected: { sizeBytes?, durationSec?, sizeToleranceRatio?, durationToleranceSec? } })`
  - 반환 `{ outputPath, status: 'ok'|'warn'|'fail', statusLabel, checks: [{ id: 'exists'|'size'|'duration', status, detail }] }`
  - 크기/재생시간 허용 오차 이내 `ok`, 완화 구간 `warn`, 초과·없음·0바이트 `fail`. 잘못된 입력은 `TypeError`.
- 동작 계획: `planOpenActions(verification, { platform = 'darwin', playable = true })`
  - 반환 `{ platform, platformLabel, actions: [{ id: 'openFolder'|'play'|'copyPath', label, available, command?, args?, stdin?, reason? }] }`
  - 파일 없음 → `openFolder`/`play` 불가(`reason: '파일 없음'`), `playable: false` → `play` 불가, `copyPath`는 항상 가능.
  - 명령은 `{ command, args, stdin? }` 형태다. 실제 실행은 실행기 어댑터가 담당하고 경로 인용·인코더 차이는 그 경계에 둔다.
  - 플랫폼 목록: `listPlatforms()` → `[{ id, label, primary }]` (mac 최우선, win32/linux 포함).
- 통합 보고서: `buildVerifyOpenReport({ outputPath, actual, expected, platform?, playable? })`
  - `{ version: 1, outputPath, platform, verification, plan }`
- 저장/복원: `serializeReport(report)` / `deserializeReport(json)` (왕복 동일, 잘못된 입력은 `TypeError`)
- 요약: `summarizeReport(report)` → `{ status, statusLabel, platform, canOpenFolder, canPlay, canCopyPath }`
- AI API·레시피: `runVerifyOpenOperation(report, { type, ...op })`
  - `OPERATION_TYPES = ['verify', 'plan', 'serialize', 'deserialize', 'summarize']`
  - 각 연산은 위 직접 호출과 동일 결과를 반환한다(`verify`는 `actual`/`expected` 재검증, `plan`은 플랫폼/playable 재계획).

UI 연결: 내보내기 완료 화면은 `buildVerifyOpenReport` 결과의 `verification.status`·`checks`로 배지/문구를 표시하고, `plan.actions`의 `available`인 버튼만 활성화해 `command`/`args`/`stdin`을 실행기 어댑터에 넘긴다. 버튼 비활성 사유는 `reason`을 그대로 노출한다.
