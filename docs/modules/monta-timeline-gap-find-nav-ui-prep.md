# MontaCut 타임라인 갭 찾기/이동 연동 메모

## 파일
- `monta-timeline-gap-find-nav-ui-prep.mjs`: DOM·플랫폼 의존 없는 순수 모듈
- `monta-timeline-gap-find-nav-ui-prep.test.mjs`: `node --test` 테스트

## 연결 지점
- 타임라인 UI: 클립 배열을 `{ tracks: [{ id, clips: [{ start, end }] }] }`(ms)로 전달하고 반환 갭/이동 위치를 플레이헤드·마커 표시에 사용.
- AI API/레시피: `runOperation(command)` 하나로 동일 연산 실행. 명령은 `serializeCommand`/`deserializeCommand`로 JSON 왕복(버전 `COMMAND_VERSION`).

## 공개 API
- `findGaps(timeline, { minGapMs })`: 트랙별 클립 사이 갭 목록 `[{ trackId, start, end, duration }]`. 겹침·맞닿은 클립은 병합, `minGapMs` 이상만 반환.
- `navigateGaps(gaps, playhead, { direction: 'next'|'prev', wrap=true })`: 시작 기준 다음/이전 갭으로 이동. `{ gap, position: gap.start }` 또는 `null`. `wrap=false`면 끝에서 `null`. 갭 내부에서 `prev`는 현재 갭 시작으로 이동.
- `nextGap` / `prevGap`: 위 함수의 방향 고정 래퍼.
- `describeGap(gap)`: `startLabel`/`endLabel`/`durationLabel`(`mm:ss.SSS`, 1시간 이상 `h:mm:ss.SSS`) 포함 표시값.
- `runOperation(command)`: `op` = `findGaps` | `nextGap` | `prevGap` | `describeGap`. `nextGap`/`prevGap`은 `gaps` 또는 `timeline`(+`minGapMs`) 입력 허용.
- 검증 실패는 `TypeError`/`RangeError`/`Error`로 즉시 거부.

## 레시피 명령 예시
```json
{"v":1,"op":"nextGap","timeline":{"tracks":[]},"minGapMs":100,"playhead":12000,"wrap":true}
```
