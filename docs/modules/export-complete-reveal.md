# export-complete-reveal 통합 안내

DOM·fs·타이머·플랫폼 API 의존 없는 순수 ESM 모듈. 내보내기 완료/실패/취소 후 결과 파일 열기·폴더 보기·다시 내보내기 안내 상태를 계산한다. 실제 파일 열기·삭제·인코딩은 호스트 몫이다.

## 산출물

- `src/modules/export-complete-reveal.mjs` — 순수 판정·상태·동작 계획·직렬화·AI 레시피 연산
- `src/modules/export-complete-reveal.test.mjs` — `node --test` 13개 테스트 전원 통과
- `support/node-test-output.txt` — 통과 출력 증거 (`13 pass / 0 fail`)
- `INTEGRATION.md` — 이 문서

실행: 작업 루트에서 `node --test`

## API

| 함수/상수 | 용도 |
| --- | --- |
| `assessExportCompletion(event)` | 완료/실패 판정 + 요약 + 아이콘 동작(`actions`) + 안내(`notice`) 생성 |
| `applyExportCompleteEvent(state, event)` | 완료 알림 중복 방지. 같은 `noticeKey` 재발생 시 `notice.show=false`, `notice.duplicate=true` |
| `createExportCompleteState()` | 알림 이력 추적 초기 상태 |
| `planRevealActions(assessment, { platform })` | 플랫폼별 열기/폴더 보기/다시 내보내기 동작 계획(명령은 데이터로만 반환) |
| `summarizeExportCompletion(state)` | UI/AI용 요약(`status`, `sizeText`, `durationText`, 가능 동작, `retryable`, `requires`, `partialHandling`) |
| `serializeExportCompleteState` / `deserializeExportCompleteState` | JSON 왕복, 잘못된 입력·알 수 없는 상태는 `TypeError` |
| `validateExportCompleteState(state)` | 상태 검증 |
| `formatExportBytes` / `formatExportDuration` | `1.5MB` / `1:05` 형식 |
| `listRevealPlatforms()` | 맥(`darwin`) 우선 플랫폼 목록 |
| `describeExportCompleteOperations()` / `runExportCompleteOperation(state, op)` | AI API·레시피 진입점. `op.type`: `assess`, `notify`, `plan`, `summarize`, `serialize`, `deserialize` |

### 입력 `event`

```js
{
  exportId: 'sunday-export-1',          // 필수, 비어있지 않은 문자열
  outcome: 'success' | 'failure',       // 필수
  outputPath: '/out/final.mp4',         // 필수
  platform: 'darwin',                   // 선택, 기본 darwin
  // outcome === 'success'
  file: { exists: true, sizeBytes: 1572864, durationSec: 65.4 }, // exists:false면 이동/삭제 안내
  // file: { exists: false, movedTo: '/archive/final.mp4' }       // movedTo 있으면 '이동됨', 없으면 '삭제됨'
  // outcome === 'failure'
  failureKind: 'encode_failed' | 'disk_full' | 'cancelled',
  partialFile: { exists: true, path: '/out/final.mp4', sizeBytes: 512 }, // 선택
}
```

### 판정 결과

| 상황 | `status` | 동작 가능 | `retryable` / `requires` | 부분 파일 |
| --- | --- | --- | --- | --- |
| 성공 + 파일 존재 | `completed` | 열기·폴더 보기·다시 내보내기 | `false` / `null` | — |
| 성공 + 이동 | `missing` (`missingReason: 'moved'`) | 다시 내보내기(주 동작) | `false` / `null` | — |
| 성공 + 삭제 | `missing` (`missingReason: 'deleted'`) | 다시 내보내기(주 동작) | `false` / `null` | — |
| 인코딩 실패 | `failed_encode` | 다시 내보내기 | `true` / `retry` | 있으면 `delete_before_retry` |
| 디스크 부족 | `failed_disk_full` | 다시 내보내기 | `true` / `free_space` | 있으면 `delete_before_retry` |
| 취소 | `cancelled` | 다시 내보내기 | `true` / `restart` | 있으면 `delete_before_retry` |

- 잘못된 입력(경로 없음, 음수 크기/길이, 알 수 없는 outcome/failureKind/status/platform)은 `TypeError`.
- `actions` 각 항목: `{ id, icon, label, available, primary, command?, args?, reason? }`.
  아이콘 id는 `play`(열기) · `folder`(폴더 보기) · `refresh`(다시 내보내기), 문구는 짧은 라벨만 둔다.

## 본체 연결 지점

기준 본체: `monta-media-manager` (읽기만 함, 수정·병합·push 없음). 모듈 파일을 본체 `src/modules/export-complete-reveal.mjs`로 복사해 사용한다.

| 본체 영역 | 파일 | 연결 방법 |
| --- | --- | --- |
| 렌더 완료/실패 수신 | `src/components/editor/ExportModal.svelte` `runLocalRender()` | `result = data` 직후 `exportId`(예: 프로젝트+시작시각), `outcome: data.ok ? 'success' : 'failure'`, `outputPath: data.run_a_mp4`, `file: { exists, sizeBytes, durationSec }`(호스트 파일 확인 결과)로 `applyExportCompleteEvent(exportState, event)` 호출. 실패는 `errText`/`data.error`·`diagnostics`로 `failureKind` 매핑(디스크 부족 문구 → `disk_full`, 취소 → `cancelled`, 그 외 → `encode_failed`). |
| 완료 안내 UI | `ExportModal.svelte` `result-box` | `state.notice.show`일 때만 `notice.title`/`notice.message` 배지 표시. `state.actions` 중 `available`인 버튼만 아이콘+짧은 라벨로 렌더, `primary`를 강조. 비활성 사유는 `reason`. |
| 열기/폴더 보기 실행 | `ExportModal.svelte` 버튼 핸들러 또는 기존 열기 어댑터 | `action.command`/`action.args`를 실행 어댑터에 전달. 파일 존재 재확인 후 없으면 `file.exists:false` 이벤트로 재판정해 `missing` 안내와 다시 내보내기 버튼으로 전환. |
| 다시 내보내기 | `ExportModal.svelte` `runLocalRender()` | `reexport` 동작은 기존 렌더 요청을 재호출. `partial.handling === 'delete_before_retry'`면 `partial.path` 정리를 호스트에 요청한 뒤 시작. |
| 중복 알림 방지 | `EditorShell.svelte` 또는 완료 배너 | `exportState`를 유지하고 매 이벤트를 `applyExportCompleteEvent`로 통과시켜 같은 완료 알림이 두 번 뜨지 않게 한다. 재개 시 `serializeExportCompleteState`/`deserializeExportCompleteState`로 이력 복원. |
| AI API·레시피 | 기존 `/api/*` 호출 경로 | `describeExportCompleteOperations()`로 op 스키마 노출, `runExportCompleteOperation(state, op)`로 `assess`/`notify`/`plan`/`summarize`/`serialize`/`deserialize` 실행. `assess`·`summarize` 결과가 UI 판정과 동일하다. |

## 플랫폼 원칙

- 개발 기준은 macOS. Windows·Linux 빌드/테스트는 하지 않았다.
- 플랫폼 의존 명령은 `REVEAL_PLATFORMS` 한 곳에만 있고 `REVEAL_PLATFORM_ORDER`는 `darwin`을 먼저 둔다.
  - `darwin`: 열기 `open <path>`, 폴더 `open -R <path>`
  - `win32`: `cmd /c start "" <path>`, `explorer /select,<path>`
  - `linux`: `xdg-open <path>`, `xdg-open <dir>`
- 경로 구분자·인코더·단축키·실제 실행은 호스트 어댑터 경계 뒤에 둔다.

## 이름 충돌 확인

본체·통합 배치의 `src/modules` export와 대조해 충돌 없음(`formatExportBytes`, `formatExportDuration`, `validateExportCompleteState` 등 고유 이름 사용).
