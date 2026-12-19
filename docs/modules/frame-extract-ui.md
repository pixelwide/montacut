# 프레임 추출 UI 모듈 통합 지점

`frame-extract-ui.mjs`는 DOM·디코딩·파일 I/O가 없는 순수 모듈이다. 본체에서는 UI 입력을 요청 객체로 만들고, 계획을 화면에 표시한 뒤, 실제 디코딩/저장 결과를 상태 전이로 반영한다.

## 연결 순서

1. **요청 생성** — `createExtractRequest(input)` (또는 AI 레시피는 `runExtractRecipe(recipe, { existingNames })`)
   - 입력: `clipId`, `mode('single'|'range')`, `timelineFrame` 또는 `range{startFrame,endFrame,intervalFrames}`, `conversion{timelineFps,sourceFps,sourceOffsetFrames}`, `format('png'|'jpg'|'webp')`, `scale`, `transparent`, `projectName`, `maxFrames`.
   - 검증 실패는 `ExtractError.code`로 분기해 UI 메시지로 표시한다.
2. **계획 확정** — `planExtraction(request, { existingNames })`
   - 반환 `plan.frames[]`: `{ timelineFrame, sourceFrame, filename }`. `truncated`/`totalCandidateFrames`로 상한 절단을 안내한다.
   - 파일명은 여기서 확정되므로 실제 저장 시 `plan.frames[i].filename`을 그대로 사용한다.
3. **작업 상태** — `createJob(request)` 후 `transitionJob(job, action)`
   - `{type:'plan', plan}` → `planned`
   - `{type:'start'}` → `running`
   - 항목마다 `{type:'item', index, ok, error?}` → `running` (성공/실패 기록)
   - `{type:'finish'}` → 전부 성공 시 `done`, 실패 포함 시 `failed`(`PARTIAL_FAILURE`/`ALL_FAILED`)
   - `{type:'fail', error}` → `failed`, `{type:'cancel'}` → `cancelled` (idle/planned/running에서 가능)
   - 결과는 `{ok, job, error?}`. 실패 시 원본 `job`은 변경되지 않는다.
4. **부분 실패 표시** — `summarizeJob(job)`의 `succeededFiles`/`failedItems`로 성공분 보존 내역을 보여준다.

## API 요약

| 함수 | 용도 |
| --- | --- |
| `createExtractRequest(input)` | 요청 검증·정규화 (불변 객체) |
| `planExtraction(request, opts?)` | 단일/구간 프레임·소스 프레임·파일명 계획 |
| `runExtractRecipe(recipe, opts?)` | JSON 레시피(`{type:'frame-extract', request}`) 실행 |
| `buildFilename(args)` | 단건 파일명 산출(충돌 접미사 포함) |
| `timelineToSourceFrame(frame, conversion)` | 타임라인→소스 프레임 환산 |
| `formatTimecode(frame, fps)` | `HH-MM-SS-FF` 타임코드 |
| `createJob` / `transitionJob` / `summarizeJob` | 작업 상태 머신과 요약 |
| `sanitizeProjectName(name)` | 금지 문자 정리, 빈 이름은 `project` |

## 주의점

- `planExtraction`은 파일을 쓰지 않는다. 디코딩 실패·저장 실패는 `item` 액션의 `ok:false`로 전달하고 마지막에 `finish`를 호출한다.
- `existingNames`에 기존 출력 파일명을 넘겨야 재실행 시 덮어쓰기 없이 `-2`, `-3` 접미사가 붙는다(대소문자 무시).
- `finish` 전에 모든 항목을 처리해야 한다(`INCOMPLETE_ITEMS`). 중도 취소는 `cancel`을 사용하고 성공분은 `results`에 남는다.
- `maxFrames` 초과는 오류가 아니라 앞쪽 프레임부터 절단하며 `truncated:true`로 알린다. `range.startFrame` 음수는 0으로 보정, `endFrame < startFrame` 또는 `endFrame < 0`은 `EMPTY_RANGE` 오류다.
- `scale` 허용 범위는 `0.1`~`8`, `jpg`는 `transparent:true` 불가(`TRANSPARENT_NOT_SUPPORTED`).
- 출력 형식 세부 설정 UI·내보내기 큐 UI는 이 모듈 범위 밖이며, `plan.frames`와 상태 머신 결과만 연결하면 된다.
