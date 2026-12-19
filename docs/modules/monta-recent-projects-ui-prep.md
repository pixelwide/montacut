# monta-recent-projects-ui-prep 통합 메모

DOM·저장소 의존 없는 순수 모듈 `monta-recent-projects-ui-prep.mjs`. 본체 수정 없음, 연결 지점만 정리.

## 본체 연결 지점

1. **프로젝트 열기 성공 시**: 저장된 JSON을 `loadRecentProjects(raw)`로 읽고 → `addRecentProject(list, path)` → `serializeRecentProjects` 결과를 기존 설정 저장소(localStorage/설정 파일)에 문자열 1개로 저장.
2. **최근 프로젝트 패널 렌더**: `listRecentProjects(list, { query, exists })` 결과를 그대로 렌더.
   - 각 행: `name`, `path`, `favorite`(고정 표시), `missing`(누락 배지).
   - 고정 버튼 → `toggleFavorite(list, path)` → 직렬화 저장.
   - 제거 버튼 → `removeRecentProject(list, path)` → 직렬화 저장.
   - 검색 입력 → `listRecentProjects(list, { query, exists })` 재호출(저장 불필요).
   - "누락 항목 정리" 버튼 → `pruneMissingProjects(list, { exists })` → `list` 저장, `removed` 토스트 표시.
3. **AI API·레시피**: `runRecentProjectsCommand(state, command, { exists })` 하나로 동일 연산 지시.
   명령 형태 `{ type, path?, query? }`, `type`은 `RECENT_PROJECT_COMMAND_TYPES`.
   반환 `{ ok, list, result?, error? }` — `ok:false`면 `error`를 그대로 사용자/모델에 전달하고 `list`는 유지.

## 공개 API

| 함수 | 입력 | 출력 |
| --- | --- | --- |
| `PLATFORM` | - | 플랫폼 경계(경로 정규화/비교키/basename/존재 확인) |
| `MAX_RECENT_PROJECTS` | - | `20` |
| `mergeRecentProjects(input)` | 임의 값 | 정규화·중복 병합(고정 OR)·개수 제한된 새 목록 |
| `addRecentProject(list, path)` | 목록, 경로 | 새 목록(중복 맨 앞 이동, 고정 유지, 빈 경로 무시) |
| `setFavorite(list, path, bool)` / `toggleFavorite(list, path)` | 목록, 경로 | 새 목록 |
| `removeRecentProject(list, path)` | 목록, 경로 | 새 목록 |
| `sortRecentProjects(list)` | 목록 | 고정 먼저 + 각 그룹 최근순 |
| `listRecentProjects(list, { query, exists })` | 목록, 옵션 | `{ path, favorite, name, missing }[]` (검색 필터 적용) |
| `pruneMissingProjects(list, { exists })` | 목록, 옵션 | `{ list, removed }` |
| `serializeRecentProjects(list)` | 목록 | JSON 문자열 |
| `deserializeRecentProjects(raw)` | 문자열 | 목록, 잘못된 입력은 예외로 거부 |
| `loadRecentProjects(raw)` | 임의 값 | 실패 시 `[]` 폴백 |
| `runRecentProjectsCommand(state, cmd, opts)` | 목록, 명령 | `{ ok, list, result?, error? }` |

## 플랫폼 경계 (맥 기준)

- `PLATFORM` 객체 한 곳에만 플랫폼 의존 코드를 둔다. 다른 OS 대응 시 이 객체 교체.
- `PLATFORM.normalize`: trim + 후행 구분자 제거, 빈 값은 `null`.
- `PLATFORM.caseSensitive`: `darwin`(맥 기본 대소문자 무시)과 `win32`는 `false`, 그 외 `true`. 목록 비교·중복 판정은 `PLATFORM.key` 사용.
- `PLATFORM.basename`: `/`와 `\` 모두 구분자로 처리(검색의 "이름" 매칭용).
- `PLATFORM.exists`: Node `fs.existsSync` 기본값. 테스트/브라우저에서는 `options.exists`로 주입(미주입 시 기본값 사용, `false`면 누락 검사 생략).
- 맥 전용/의존 지점: `PLATFORM.caseSensitive`(darwin), `PLATFORM.exists`(Node fs). 인코더·단축키 의존 코드는 없음.
- 경로는 원문 표시용으로 보존하며 소문자화는 비교 키에만 적용한다.

## 주의점

- 모든 함수는 입력 배열을 변경하지 않고 새 배열/객체를 반환한다.
- 배열 순서가 곧 최근순(별도 타임스탬프 없음). `sortRecentProjects`는 표시 전용이며 저장 순서를 바꾸지 않는다.
- 20개 초과 시 오래된 비고정부터 제거, 전부 고정이면 가장 오래된 항목 제거. 방금 연 항목은 보존.
- `pruneMissingProjects`는 고정 항목이라도 누락이면 제거한다.
- `deserializeRecentProjects`는 레거시 문자열 배열도 허용하나, 비배열·비문자열 favorite·빈 경로는 예외로 거부한다.
