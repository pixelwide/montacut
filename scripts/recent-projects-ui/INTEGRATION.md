# recent-projects-ui 통합 메모

DOM·저장소 의존 없는 순수 모듈(`recent-projects-ui.mjs`). 본체 수정은 하지 않았고, 연결 지점만 정리한다.

## 본체 연결 지점

1. **프로젝트 열기 성공 시** (`openProject` / 최근 파일 로드 경로)
   - 저장된 JSON을 `deserializeRecentProjects(raw)`로 읽고
   - `addRecentProject(list, projectPath)` 결과를 `serializeRecentProjects`로 저장
2. **최근 프로젝트 패널 렌더링**
   - `getVisibleRecentProjects(raw)` 결과를 그대로 렌더 (즐겨찾기 먼저, 최근순)
   - 각 행의 즐겨찾기 버튼 → `toggleFavorite(list, path)` → 직렬화 저장
   - 각 행의 제거 버튼 → `removeRecentProject(list, path)` → 직렬화 저장
3. **저장 키/위치**는 본체의 기존 설정 저장소(localStorage 또는 설정 파일)를 그대로 사용.
   값은 문자열(JSON) 하나로 저장.

## 공개 API

| 함수 | 입력 | 출력 |
| --- | --- | --- |
| `addRecentProject(list, path)` | 목록, 경로 | 새 목록 (중복 맨 앞 이동, 빈 경로 무시, 20개 제한) |
| `toggleFavorite(list, path)` | 목록, 경로 | 새 목록 |
| `removeRecentProject(list, path)` | 목록, 경로 | 새 목록 |
| `sortRecentProjects(list)` | 목록 | 즐겨찾기 먼저 + 최근순 정렬된 새 목록 |
| `serializeRecentProjects(list)` | 목록 | JSON 문자열 |
| `deserializeRecentProjects(raw)` | 문자열/null | 정리된 목록, 실패 시 `[]` |
| `getVisibleRecentProjects(raw)` | 문자열/null | 역직렬화 + 정렬된 표시용 목록 |
| `sanitizeRecentProjects(input)` | 임의 값 | 중복 제거·정규화·개수 제한된 목록 |
| `normalizePath(value)` | 임의 값 | trim된 경로 또는 `null` |
| `MAX_RECENT_PROJECTS` | - | `20` |

## 주의점

- 모든 함수는 입력 배열을 변경하지 않고 새 배열/객체를 반환한다(불변).
- 항목 형태는 `{ path, favorite }`. 배열 순서가 곧 최근순이며 별도 타임스탬프는 저장하지 않는다.
- 경로 비교는 trim 후 정확 일치 기준(대소문자/심볼릭링크 정규화 없음). 필요하면 호출부에서 정규화해 넘길 것.
- 손상된 JSON, 비배열, 빈 경로, 잘못된 타입은 모두 안전하게 무시/폴백한다.
- 20개 초과 시 오래된 비즐겨찾기부터 제거하고, 전부 즐겨찾기면 가장 오래된 항목을 제거한다.
- `deserializeRecentProjects`는 레거시 문자열 배열도 허용한다.
