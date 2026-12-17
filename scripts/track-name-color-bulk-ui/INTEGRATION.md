# 통합 지점 (track-name-color-bulk-ui)

DOM·프레임워크 의존 없는 순수 모듈. 트랙 단위 `name`/`color`만 다루며 헤더·높이/접기·클립 색상 레이블은 건드리지 않는다.

## API
- `buildName(rule, index, originalName?)` — 접두사/접미사/번호(`{n}`, `{name}` 토큰, `numbering:false` 가능), `start`/`digits` 검증.
- `previewBulkEdit(tracks, operation)` → `{ items, summary, missingIds }` — 적용 전 미리보기. 각 item: `{ id, before, after, proposed, changed, ok, error }`, error: `empty-name` | `duplicate-name` | `no-restore-entry`.
- `applyBulkEdit(tracks, operation)` → `{ tracks, inverse, report }` — 부분 적용. `report.appliedIds/failedIds/missingIds/summary`. 원본 배열/객체 불변.
- `findNameIssues(tracks)` → `{ emptyIds, duplicates }` — 현재 트랙 이름 빈값/중복 판정.
- `serializeState(state)` / `deserializeState(json)` — `{ version:1, tracks, operation }` 왕복. 잘못된 JSON/버전/연산은 throw.
- `validateOperation(operation)` — 연산 사전 검증.
- `DEFAULT_PALETTE`, `STATE_VERSION` 상수.

## operation 형태
- `{ type:'nameRule', rule:{ prefix?, suffix?, start?, digits?, numbering? }, targetIds? }`
- `{ type:'palette', palette:string[], startIndex?, targetIds? }`
- `{ type:'color', color:'#rgb|#rrggbb', targetIds? }`
- `{ type:'restore', entries:[{ id, name, color }] }` — `applyBulkEdit`의 `inverse`를 그대로 넣어 되돌리기.

`targetIds` 생략 시 전체 트랙. 없는 id는 `missingIds`로 보고.

## 본체 연결 지점
- 일괄 편집 패널: 입력 변경 시 `previewBulkEdit`로 목록 갱신, 적용 시 `applyBulkEdit` 결과의 `tracks`를 트랙 스토어에 반영하고 `inverse`를 undo 스택에 push.
- AI/레시피: `deserializeState`로 계획을 읽고 `applyBulkEdit` 실행, `serializeState`로 저장·전달.
- 이름 중복은 대상 트랙 순서대로 먼저 온 트랙이 승리하고 뒤 트랙이 `duplicate-name`으로 실패한다. `restore`는 정확한 복원을 위해 중복/빈 이름 검사를 건너뛴다.
- 색상은 hex 문자열 검증만 수행하며 팔레트는 호출자가 주입한다.
