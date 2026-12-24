# p78 전후비교 미리보기 기존구현 통합검증·연결 마감

- 기준 main SHA(착수): `8ce4e91c03c49ea40739ad2054ae8cbdc3dee758` (`fix(p65): align auto-edit contract parity and record walkthrough regression`)
- 작업 범위: 기존 p78 전후 분할 미리보기 전용 구현의 실앱 미리보기 흐름 연결 마감만 수행. 신규 독립 모듈 없음. 2분할/PIP/3분할 구현 없음(hold 유지).
- 선행 확인(p65/p94): `docs/P65-AUTOEDIT-CONTRACT.md`, `evidence/p65-autoedit-contract/verify.json` 20/20 PASS, `evidence/p65-review-regression/verification.json` 18/18 PASS. 차단 결함 없음.

## 1. 기존 구현 위치·연결 상태 실측

| 항목 | 기존 구현 위치 | 착수 시 상태 | 마감 후 |
|---|---|---|---|
| UI 진입점 | `src/components/editor/ViewerPanel.svelte` (`previewSplit`, `onTogglePreviewSplit`, `onPreviewSplitRatioChange` props) | **미연결**: props가 URL에만 쓰이고 클릭/드래그 UI 없음 | 상단 `전후비교` 토글 + `좌우`/`상하` 방향 버튼 + 분할선 드래그/방향키 + `적용 전`/`적용 후` 라벨 연결 |
| 미리보기 렌더 | `ViewerPanel.svelte` `buildPreviewPngUrl({ split })` → `src/lib/editor/api.ts` `previewSplitQuery` → `desktop/src/server.rs` `/api/preview/frame.png` → `desktop/src/preview_split.rs` `compose_split_frame` | 연결됨(서버 before/after 합성) | 유지 + 오버레이를 실제 표시 이미지(content rect)에 정렬해 분할선/라벨/드래그 비율 일치 |
| 단축키 | `EditorShell.svelte` `Shift+\` 전역 keydown 토글 | 연결됨(off↔left_right) | 유지 + `ShortcutHelpOverlay.svelte`에 `Shift+\` 표기 추가 |
| 메뉴 | `EditorShell.svelte` 더보기 메뉴 | 미노출 | `more-menu-preview-split` 항목 추가(켜기/끄기) |
| API | `desktop/src/server.rs` `GET/POST /api/preview/split`, `src/lib/editor/api.ts` `fetchPreviewSplitState`/`setPreviewSplit` | 연결됨 | 유지(상태 왕복·명시 쿼리·before/after 렌더 실증) |
| MCP | `desktop/src/server.rs` `/api/mcp/tools/call` | `montacut.auto_edit`만 등록, `montacut.preview_split` 미노출 | 범위 밖 유지(400 `AUTO_EDIT_TRANSPORT_UNSUPPORTED` 기록) |
| 레시피 | p65 `montacut.auto-edit` 스키마 | split 필드 없음 | 스키마 무변경, `/api/preview/split`는 자동화/레시피에서 직접 호출 가능 |

## 2. 최소 수정 파일

- `src/components/editor/ViewerPanel.svelte`: 전후비교 토글·방향 버튼·분할선 드래그/키보드·적용 전/후 라벨·오버레이 content rect 정렬.
- `src/components/editor/EditorShell.svelte`: 방향 변경 콜백 전달, 더보기 메뉴 진입점, 비율 변경 상태 배너 갱신.
- `src/components/editor/ShortcutHelpOverlay.svelte`: `Shift+\` 전후 비교 단축키 안내.

## 3. 실증 (합성 소재, 실앱 UI + 렌더 픽셀 검증)

- 재현: `node evidence/p78-preview-compare/verify.mjs`
- 결과: `evidence/p78-preview-compare/verify.json` **11/11 PASS**
- 합성 소재: 320×180 30fps 3초 단색 클립(`0xB43C3C`) + `color` brightness 0.35 효과 스택(적용 전 RGB ≈ 184,73,67 / 적용 후 RGB ≈ 255,162,156), 3초 사인 마스터 오디오. MV 제작 파일 수정 0건.
- 검증 항목:
  - API `/api/preview/split` off/left_right 0.35/top_bottom 0.40 상태 왕복 + `preview_only:true`.
  - 서버 렌더 PNG: 좌우/상하 모두 before/after 픽셀 차이 89, 앰버 분할선 실측 35.2%·40.3%, off는 분할선 0.
  - 실앱 UI: 토글 클릭 → `split_mode=left_right&split_ratio=0.5` PNG 로드·라벨/상태/localStorage 확인, 방향 전환 `top_bottom`, 분할선 드래그 30% 반영, `Shift+\` 토글, 더보기 메뉴 토글.
  - 오버레이-실제 이미지 정렬 오차 ≤ 1px, 드래그 후 DOM 분할선 비율 0.301 vs 요청 0.30.
  - 미리보기 전용: 프로젝트 파일 SHA/rev 불변, `/api/render/local` MP4 프레임은 균일 after 색(분할선 0, 좌우 diff 0).
- 스크린샷/렌더: `01-ui-initial-off.png`, `02-ui-split-left-right.png`, `03-ui-left-right-render.png`, `04-ui-split-top-bottom.png`, `05-ui-top-bottom-render.png`, `06-ui-split-dragged.png`, `07-ui-dragged-render.png`, `08-ui-final-off.png`, `render-api-*.png`.

## 4. 게이트 결과

| 게이트 | 결과 | 증거 |
|---|---|---|
| 전수 테스트 | PASS: Vitest 27 files / 176 tests, Node 6948 tests (fail 0) | `npm-test.txt` |
| 타입/체크 | PASS: `npm run check` 0 errors (기존 경고 14) | `check.txt` |
| 웹 빌드 | PASS: `npm run build:web` | `verify.json` `build.distIndexSha256` |
| 민감정보 | PASS: email/phone/rrn/token/ipv4/home path 0 | `sensitive-scan.txt` |
| 작성자 | pixelwide | 커밋 author |
