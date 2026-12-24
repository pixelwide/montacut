# 몬타컷 접근성·국제화 점검 문서

- 점검 대상: `/Volumes/HDD1/AI-Work/projects/montacut-worktrees/cb-a11y` (`par/cb-a11y`, 기준 커밋 `ef7d71a`)
- 점검 기준: 현재 워크트리의 화면 코드(`src/App.svelte`, `src/components/editor/*.svelte`), `src/app.css`, `index.html`, 화면에 문자열을 공급하는 UI 라이브러리(`src/lib/editor/*.ts`), `docs/USER-GUIDE.md`
- 성격: **정적 소스 점검과 CSS 색상값 계산 기준**이다. 실제 브라우저·스크린리더·키보드 실조작·실기기(Windows/Linux 포함)·색상 측정기 검증은 하지 않았으므로 해당 항목은 "미확인"으로 표시한다. 코드는 수정하지 않고 제안만 기록한다.
- 대비 계산: CSS에 적힌 불투명 hex 색상만 WCAG 2.x 상대휘도 공식으로 계산했다. 반투명 오버레이·그라디언트·이미지·포커스 링 두께의 실측은 제외(미확인)다.

## 1. 요약

| 우선순위 | 핵심 문제 | 대표 근거 |
| --- | --- | --- |
| **P0** | 전역 단축키가 포커스된 버튼의 Space 활성화를 가로챔 / 키맵에 있던 ACT-14~16은 구현 연결 완료(사람 확인 대기: 실사용감) / 자막 Cmd+Enter 확정 힌트와 구현 불일치 — **구현 완료(사람 확인 대기: 실사용감)** (인터랙티브 요소 Space/Enter 양보 `shortcutFocusGuard.ts`, 자막 `Cmd/Ctrl+Enter` 확정 연결) | `EditorShell.svelte`, `shortcutFocusGuard.ts`, `keymapPresets.ts`, `sourceEditIntents.ts`, `InspectorPanel.svelte` |
| **P0** | 타임라인 클립·트랙 헤더·눈금자가 키보드로 선택/조작 불가(`tabindex="-1"`, 빈 `onkeydown`) — **구현 완료(사람 확인 대기: 실사용감)** (클립 방향키/Home/End 선택, `aria-label`·`aria-pressed`, 트랙 헤더·눈금자 키보드 경로, 순수 함수 `timelineKeyboardNav.ts`) | `TimelineDom.svelte`, `timelineKeyboardNav.ts` |
| **P0** | 모달의 접근 가능한 이름·초기 포커스·포커스 트랩·Esc 닫기 부재, 배경 단축키 차단 부재 — **구현 완료(사람 확인 대기: 실사용감)** (`modalA11y.ts`, Export/Keymap/HumanCheck/Conflict 모달, `EditorShell` 모달 열림 중 전역 단축키 차단) | `ExportModal.svelte:99`, `KeymapSettingsModal.svelte:96`, `HumanCheckDrawer.svelte:198`, `EditorShell.svelte:993` |
| **P0** | 전역 `:focus-visible` 스타일 없음, `textarea`/타임라인은 `outline:none`에 약한 자체 링만 있음 — **구현 완료(사람 확인 대기: 실사용감)** (`app.css` 전역 링, `textarea`/`.tl-viewport` 보정) | `app.css:1`, `TimelineDom.svelte:1019-1022` |
| **P0** | 모바일 확대 금지(`user-scalable=no`), 편집기 고정 100vw/100vh·overflow hidden, 좁은 화면 대응 없음 — **구현 완료(사람 확인 대기: 실사용감)** (viewport 확대 허용, 1100px 이하 3열 작업 영역 축소·하단 도구 2단 재배치, 720px 이하 편집기 세로 스택·패널 내부 스크롤·타임라인 최소 높이 유지) | `index.html:5`, `EditorShell.svelte:1422-1431`, `EditorShell.svelte` `@media (max-width: 1100px)` / `@media (max-width: 720px)` |
| **P1** | 라이트/다크 테마 소형 텍스트 다수 WCAG AA 미달(2.52~3.87 등), 10~11px 남발, 비활성 opacity로 대비 저하 | `app.css:1`, 각 컴포넌트 `<style>` |
| **P1** | i18n 계층 없음. 화면·UI 라이브러리에 한국어 하드코딩 392개 라인 | 5장 목록 |
| **P1** | 타임코드가 정수 FPS 반올림·NDF 고정, 날짜 `toLocaleString('ko-KR')` 하드코딩, 숫자/단위 표기 비일관 | `timelineMath.ts:22-32`, `App.svelte:189` |
| **P2** | RTL 미지원(방향 속성·논리 CSS·혼합 문자열 격리 없음), 방향성 아이콘 하드코딩 | 7장 |
| **P2** | 비동기 상태 알림(`role=status`/`aria-live`) 부재, 탭/토글 ARIA 상태 부재, 랜드마크/헤딩/동적 alt 보완 필요 | `EditorShell.svelte:1064`, `HumanCheckDrawer.svelte:207-246` |

## 2. 키보드만으로 가능한 조작

### 2.1 전역 단축키 구조

- `EditorShell.svelte:1047`의 `<svelte:window onkeydown={handleWindowKeydown} />`가 모든 키다운을 받고, `matchAction(ev, effectiveKeymap, hostOs)`로 동작을 찾으면 `ev.preventDefault()` 후 `executeAction(action)`을 실행한다(`EditorShell.svelte:986-1033`).
- 텍스트 입력(`INPUT`/`TEXTAREA`/`SELECT`/contenteditable)에 포커스가 있으면 IME 가드가 `Esc`(블러), `Cmd/Ctrl+Enter`(확정), 그 외 단축키 무시로 분기한다(`imeGuard.ts`, `EditorShell.svelte`).
- 포커스된 인터랙티브 요소(`BUTTON`/`A`/`INPUT`/`TEXTAREA`/`SELECT`/`SUMMARY`/contenteditable, `role="button"`·`link`·`checkbox`·`slider` 등)에서 발생한 `Space`/`Enter`는 순수 함수 `shouldDeferShortcutToInteractiveTarget`(`src/lib/editor/shortcutFocusGuard.ts`)이 전역 단축키 처리 전에 양보한다. 타임라인 뷰포트(`role="application"`)와 일반 컨테이너에서는 기존 전역 단축키가 그대로 동작한다.
- 모달(Conflict/Keymap/Export/HumanCheck)이 하나라도 열려 있으면 창 단축키 핸들러가 즉시 반환해 배경 단축키를 차단한다. Esc 닫기와 모달 내부 입력은 `modalA11y`와 네이티브 컨트롤로 동작한다(`EditorShell.svelte`).

### 2.2 조작별 판정

| 조작 | 키보드만 가능? | 근거/제약 |
| --- | --- | --- |
| 재생/정지, J/K/L, ±1f, ±5f, 컷 이동, In/Out, 플레이헤드 분할, 삭제(비리플/리플), 트림/롤 ±1f, 스냅, 줌, Undo/Redo, 저장, HARD_LOCK 토글, 다음/이전 마커, A/B/원안 전환 | 가능(설정 키맵 기준) | `EditorShell.svelte:753-965`; 키맵 UI는 `KeymapSettingsModal.svelte`. 단, 아래 예외 있음. |
| 삽입(ACT-14), 덮어쓰기(ACT-15), 동일길이 교체(ACT-16) 단축키 | **가능(구현 완료 · 사람 확인 대기: 실사용감)** | `executeAction`에 `ACT-14/15/16` case를 연결하고 상단 툴바에 소스 에셋 선택 컨트롤을 추가했다(`EditorShell.svelte`). 인텐트 조립은 순수 함수 `buildSourceEditIntent`(`src/lib/editor/sourceEditIntents.ts`)로 분리했고 Vitest 단위 테스트가 있다. 소스 미선택·대상 클립 없음·길이 미상은 상태 배너로 안내한다. 실제 키 조작감은 사람 확인 대기다. |
| 타임라인 클립 선택/해제 | **구현 완료(사람 확인 대기: 실사용감)** | 타임라인 뷰포트에 포커스하면 방향키로 같은 트랙 좌/우 이웃, 위/아래 트랙의 시간 겹침 클립을 선택 이동하고 Home/End로 처음/끝 클립으로 이동한다(`timelineKeyboardNav.ts` 순수 함수 + Vitest). 선택 클립은 roving `tabindex=0`으로 Tab 도달 가능하고 `aria-label`(이름·트랙·시작·길이)과 `aria-pressed` 선택 상태를 제공한다. Enter/Space로도 선택하며, Shift+방향키는 기존 전역 ±5f 단축키에 양보한다. 마우스 선택·드래그·레이저 동작은 유지한다. 실제 키보드 조작감은 사람 확인 대기다. |
| 트랙 선택 | **구현 완료(사람 확인 대기: 실사용감)** | `.track-header`가 `role="button" tabindex="0"`, `aria-label`(트랙 id·종류), `aria-pressed`(활성 트랙)를 갖고 Enter/Space로 선택한다(`TimelineDom.svelte`). |
| 눈금자 스크럽/탐색 | **구현 완료(사람 확인 대기: 실사용감)** | 눈금자 `.ruler-lane`이 `role="slider" tabindex="0"`, `aria-label="플레이헤드 위치"`, `aria-valuetext`(타임코드)를 갖고 Arrow ±1f, PageUp/PageDown ±1초, Home/End로 플레이헤드를 이동한다(`TimelineDom.svelte`). 포인터 스크럽은 유지한다. |
| 클립 에지 트림/롤 드래그 | **대체 가능(간접)** | `.edge-handle`/`.roll-handle`은 `onpointerdown` 전용(`TimelineDom.svelte:763-796`). 키보드로는 ACT-19~22의 ±1f 트림/롤만 가능. |
| 면도날 임의 위치 분할 | **대체 가능(간접)** | `handleClipClick`의 포인터 좌표 기반 분할(`TimelineDom.svelte:338-369`). 키보드로는 ACT-11 플레이헤드 분할만 가능. |
| 소스함 자산 선택/삽입/덮어쓰기/교체 | 가능 | 자산 카드가 `<button>`(`MediaBin.svelte:197-220`), 삽입/덮어쓰기/교체 버튼 존재(`MediaBin.svelte:240-251`). 드래그&드롭 배치(`MediaBin.svelte:199-216`, `TimelineDom.svelte:678-679`)는 포인터 전용. |
| 마커/보컬 앵커/반전점 선택·이동 | 가능(접근성 이름 취약) | `<button>`이지만 표시 내용이 `◆/◇`, `●`, `⚑` 기호뿐이고 `title`에 설명(`TimelineDom.svelte:621-667`). 스크린리더 접근 이름이 기호만 읽힐 가능성 있음(미확인). |
| 자막 선택 | 가능 | 자막 박스가 `<button>`(`TimelineDom.svelte:724-734`). |
| 모달 닫기 | **구현 완료(사람 확인 대기: 실사용감)** | 공통 `modalA11y` 액션이 모든 모달(Export/Keymap/HumanCheck/Conflict)에서 Esc 닫기 콜백을 실행한다. Keymap 캡처 입력의 Esc는 기존대로 캡처만 취소한다(`stopPropagation`). ConflictModal은 기존 선택/재생헤드/타임라인 포커스 복원 흐름을 유지한다. |
| 모달 열기 후 조작 | **구현 완료(사람 확인 대기: 실사용감)** | `modalA11y`가 열릴 때 첫 포커스 가능 요소(또는 지정 요소)로 이동, Tab/Shift+Tab 트랩, 닫힐 때 열기 전 포커스 복원을 수행한다. 모든 모달이 열린 동안 `EditorShell` 전역 단축키 핸들러가 배경 조작을 차단한다. |
| 키맵 새 단축키 캡처 | 부분 | "변경" 클릭 시 캡처 `<input>`이 나타나지만 `autofocus`/프로그램적 포커스 이동이 없다(`KeymapSettingsModal.svelte:145-176`). 키보드 사용자는 입력으로 직접 Tab/Shift+Tab 해야 한다. |
| 자막 `Cmd/Ctrl+Enter` 확정 | **구현 완료(사람 확인 대기: 실사용감)** | 자막 textarea placeholder가 `Cmd/Ctrl+Enter 확정 / Esc 블러`를 안내하고, textarea `onkeydown`에서 Cmd 또는 Ctrl+Enter(IME 조합 중 제외)로 `saveSubtitle()`을 호출해 `UpdateSubtitle`을 전송한다(`InspectorPanel.svelte`). |
| 포커스된 버튼의 Space 활성화 | **구현 완료(사람 확인 대기: 실사용감)** | `shouldDeferShortcutToInteractiveTarget`이 포커스된 인터랙티브 요소의 Space/Enter를 전역 단축키보다 먼저 양보해 네이티브 버튼/링크 활성화와 텍스트 입력을 보존한다(`shortcutFocusGuard.ts`). 인터랙티브 요소가 아닌 타임라인 뷰포트·일반 영역에서는 Space가 ACT-01(재생/일시정지)로 그대로 동작하고, 타임라인 클립·트랙 헤더의 로컬 Enter/Space 선택과도 충돌하지 않는다. |
| 모달/드로어 탭 전환 | 가능 | HumanCheckDrawer 탭은 `<button>`(`HumanCheckDrawer.svelte:207-246`)이나 ARIA 탭 패턴은 아님. |
| 마그네틱 전환 확인 | 부분 | 확인 바는 버튼이지만 열릴 때 포커스 이동이 없고, Esc로 취소되지 않는다(`TimelineDom.svelte:558-570`; AUX-ESC는 conflict/keymap/drag만 처리 `EditorShell.svelte:940-958`). |

### 2.3 키보드 관련 추가 관찰

- 텍스트 입력 안에서는 `Esc`가 입력을 블러하고 타임라인에 포커스를 준다(`EditorShell.svelte:1015-1017`). 이는 키보드 사용자에게 유용하지만, 자막 입력 중 `Esc`가 편집 취소인지 블러인지 문서화가 필요하다.
- `handleWindowKeydown`은 `ev.target`이 `<select>`일 때 단축키를 무시하므로 드롭다운 조작은 보존된다(`imeGuard.ts:95-100`, `137-140`).
- 키맵 프리셋의 ACT-16(Resolve) 표기 불일치는 `docs/USER-GUIDE.md` 6장에 이미 사람 확인 대기로 기록되어 있다. 이 감사에서도 코드상 `keymapPresets.ts`와 `scripts/keymap/presets/resolve.json`의 정본 정리가 필요하다고만 제안한다(실제 파일 대조는 본 감사 범위 밖, 미확인).
- 키보드 단축키 도움말/전체 목록은 키맵 모달에서만 확인 가능하고, 모달 밖 툴바에는 일부만 표시된다. 화면 읽기/발견성 개선 여지가 있다.

## 3. 포커스 표시와 포커스 관리

### 3.1 포커스 표시

- **전역 `:focus-visible` 스타일 — 구현 완료(사람 확인 대기: 실사용감).** `src/app.css`에 라이트 테마 `var(--green)` 기반, 다크 `.editor-root`에서 밝은 링으로 전환되는 `:focus-visible` 2px outline + offset을 추가했다. `textarea:focus-visible`와 `.tl-viewport:focus-visible`도 자체 링/아웃라인이 보이도록 보정했다.
- 편집기 다크 테마에서 `.tl-viewport`는 `outline:none`이고 `:focus`에 `inset 0 0 0 1px #3b82f6`만 적용한다(`TimelineDom.svelte:1019-1022`). 1px inset는 얇고, `:focus-visible` 대신 `:focus`라 마우스 클릭에도 표시된다.
- 그 외 `<button>`, `<input>`, `<select>`, `<a>`, 체크박스, 마커 핀은 브라우저 기본 포커스 링에 의존한다. 다크 배경에서 브라우저/엔진별 기본 링 색·가시성이 달라 일관성이 없다. 클립(`.clip-box`), 트랙 헤더(`.track-header`), 눈금자(`.ruler-lane`)는 이제 키보드 포커스가 가능하며 전역 `:focus-visible` 링을 바탕으로 컨테이너 잘림을 피하는 inset 보정(`outline-offset: -2px`)을 적용했다 — **구현 완료(사람 확인 대기: 실사용감)**.
- `textarea` 외에 `outline`을 제거한 입력/버튼은 없지만, 컴포넌트별 `<style>`에서 `input`/`select` 테두리만 지정하고 포커스 스타일은 없다(예: `MediaBin.svelte:331-340`, `InspectorPanel.svelte:549-557`, `ShortsMixPanel.svelte:456-464`).
- **미확인:** 실제 macOS WKWebView/Windows WebView2/Linux WebKitGTK에서 기본 포커스 링의 가시성·대비는 실측하지 않았다.

### 3.2 포커스 순서·복원

- 열려 있는 모달/드로어(ConflictModal, ExportModal, KeymapSettingsModal, HumanCheckDrawer)는 `role="dialog" aria-modal="true"`에 공통 `modalA11y` 액션을 적용해 초기 포커스 이동·Tab/Shift+Tab 트랩·Esc 닫기·열기 전 포커스 복원을 수행한다 — **구현 완료(사람 확인 대기: 실사용감)**. 별도 배경 `inert` 속성은 사용하지 않고 트랩과 전역 단축키 차단으로 배경 조작을 막는다.
- 접근 가능한 이름 — **구현 완료(사람 확인 대기: 실사용감):** ConflictModal `aria-labelledby="conflict-title"` 유지, ExportModal `export-modal-title`, KeymapSettingsModal `keymap-modal-title`, HumanCheckDrawer `human-check-title`을 각 제목과 연결했다.
- 닫을 때 포커스는 타임라인(`timelineFocusEl`)으로 복원된다(`EditorShell.svelte:423`, `1198`, `1335`, `1347`, `1399`). 이는 "복원" 요구에는 맞지만, 모달을 연 버튼으로 돌아가는 것이 아니라 항상 타임라인으로 간다는 점을 설계 의도로 확인해야 한다.
- CandidateReviewPanel은 모달이 아닌 섹션형 드로어이며, 열기 시 포커스 이동이 없고 닫기(`접기`) 시 타임라인으로 포커스를 준다(`EditorShell.svelte:1198`). 툴바의 후보 검토 버튼에는 `aria-expanded`/`aria-controls`가 없다(`EditorShell.svelte:1089-1093`).
- Viewer A/B 버튼은 활성 상태를 `class:active`로만 표시하고 `aria-pressed`가 없다(`ViewerPanel.svelte:104-118`).
- HumanCheckDrawer 탭은 `role="tablist"/"tab"/"tabpanel"`, `aria-selected` 없이 `class:active`만 사용한다(`HumanCheckDrawer.svelte:207-246`).
- 모달 배경 클릭 닫기는 구현되어 있지 않다(포커스 관리에는 문제 없으나 동작 일관성 확인 필요).

### 3.3 스크린리더 알림/접근성 이름

- `statusBanner`는 일반 `<div class="status-text">`로 `role="status"`/`aria-live`가 없다(`EditorShell.svelte:1064`). 저장·거부·충돌·재연결 등 비동기 결과가 스크린리더에 자동 알림되지 않는다.
- `mixMessage`(`ShortsMixPanel.svelte:386`), 자막 검사 결과 `subCheck`(`InspectorPanel.svelte:350-363`), `exportStatus`/`l2MatrixStatus`(`HumanCheckDrawer.svelte:301-302`, `429-431`), `imeStatusText`(`HumanCheckDrawer.svelte:364`)도 라이브 영역이 아니다.
- `App.svelte`의 오프라인 배너(`role="status"`), 저장 메시지(`role="status"`), 손상 저장 경고(`role="alert"`), ExportModal 오류(`role="alert"`)는 알림 역할이 있다(`App.svelte:154`, `190-191`, `ExportModal.svelte:170`).
- `ViewerPanel`의 프리뷰 `<img alt="Preview Frame">`은 고정 영어 alt이며 현재 프레임/타임코드를 반영하지 않는다(`ViewerPanel.svelte:142-146`). 인접 배지에 프레임/타임코드가 있으므로 이미지를 장식 처리하거나 동적 alt를 주는 선택지가 있다.
- 타임라인 오버레이 범례는 `aria-hidden="true"`로 후보 오버레이 요약이 AT에서 숨겨진다(`TimelineDom.svelte:525`). 오버레이 그래픽 자체도 `aria-hidden`(`TimelineDom.svelte:810-922`)이라 스크린리더는 오버레이의 허용 구간/번들/diff 정보를 얻지 못한다.
- 화면 랜드마크: 편집기의 ViewerPanel/TimelineDom/MediaBin/InspectorPanel/CandidateReviewPanel은 `<section>`/`<aside>`이지만 대부분 접근 가능한 이름(`aria-label`/`aria-labelledby`)이 없고 헤딩이 `h3/h4`로 시작한다(`ViewerPanel.svelte:76`, `TimelineDom.svelte:460`, `MediaBin.svelte:164`, `InspectorPanel.svelte:264`, `CandidateReviewPanel.svelte:98`). 키보드 단축키 안내도 텍스트로 노출되지만 구조화된 도움말은 없다.

## 4. 색 대비

계산식: WCAG 2.x sRGB 상대휘도, 불투명 색상 조합만 계산. 반투명/그라디언트/포커스 링 실측은 미확인.

### 4.1 AA 미달 또는 주의 (일반 텍스트 기준 4.5:1, 큰 텍스트 3:1)

| 위치 | 전경 / 배경 | 계산 대비 | 비고 |
| --- | --- | --- | --- |
| `app.css:1` `.eyebrow` | `#738276` / `#f4f6f2` | **3.73** | 10px 대문자성 라벨, 4.5 미달 |
| `app.css:1` `.save-status` | `#78837b` / `#f1f3f0` | **3.53** | 11px, 미달 |
| `app.css:1` `.timestamp` | `#829087` / `#ffffff` | **3.34** | 11px, 미달 |
| `app.css:1` `.footnote` | `#89938b` / `#f4f6f2` | **2.92** | 11px, 미달 |
| `app.css:1` `.info-grid article span` | `#829087` / `#f4f6f2` | **3.07** | 10px, 미달 |
| `app.css:1` `textarea::placeholder` | `#9aa49d` / `#fcfdfb` | **2.52** | placeholder, 미달 |
| `app.css:1` `.lede` (`--muted`) | `#68746d` / `#f4f6f2` | **4.48** | 4.5 경계 미달(15px) |
| `app.css:1` `.life-status` | `#65756a` / `#f4f6f2` | **4.48** | 10px, 경계 미달 |
| `app.css:1` `.content h1 span` | `#6d8570` / `#f4f6f2` | 3.69 | 큰 텍스트(3:1)는 통과하나 작은 크기로 쓰면 미달 |
| `app.css:1` `.wordmark span` | `#a5ba6b` / `#f4f6f2` | **1.96** | 장식 점(`·`)이지만 `aria-hidden` 아님 |
| `TimelineDom.svelte:1050` `.th-kind`/`.sub-info` | `#64748b` / `#141b27` | **3.63** | 10px, 미달 |
| `InspectorPanel.svelte:565` `.empty` | `#64748b` / `#101520` | **3.84** | 11px, 미달 |
| `MediaBin.svelte:416` `.sha` | `#64748b` / `#141923` | **3.70** | 10px, 미달 |
| `ShortsMixPanel.svelte:514` `.muted-note` | `#64748b` / `#0e1420` | **3.87** | 11px, 미달 |
| `EditorShell.svelte:1495` `.tbtn:disabled` (opacity .4) | 유효 전경 ≈ `#666c76` / 유효 배경 ≈ `#18202f` | **≈3.14** | 비활성 컨트롤은 WCAG 예외이나 가독성 낮음 |
| `app.css:1` `.primary:disabled` (opacity .45) | 유효 전경/배경 블렌드 | **≈2.57** | 동일 |
| `CandidateReviewPanel.svelte:531` `.mini:disabled` 등 (opacity .45) | 유효 전경/배경 블렌드 | **≈3.61** | 동일 |
| `MediaBin.svelte:361` `.asset-card.quarantined` (opacity .72) | 유효 블렌드 | ≈7.40 | 통과(참고) |

### 4.2 통과 예시와 추가 관찰

- 다크 편집기 주 텍스트(`#e2e8f0`/`#0b0f17` ≈15.56), 상태 텍스트(`#93c5fd`/`#131924` ≈9.77), 툴바 버튼(≈11.84), 배지(≈9.85~12.03), 주요 버튼(≈6.70)은 통과한다.
- 라이트 화면의 `.primary`(≈8.25), `.secondary`(≈8.53), `.danger`(≈5.54), `.warning`(≈7.48), `.offline`(≈5.82)은 통과한다.
- **색만으로 구분되는 정보:** 타임라인 마커에서 beat `human_verified` 여부는 같은 `◆/◇` 기호에 색만 다르고(`TimelineDom.svelte:1134-1139`), vocal anchor의 human 여부도 같은 `●`에 색만 다르다(`TimelineDom.svelte:1140-1145`). `title`이 있지만 시각적으로는 색 의존이다. 선택 클립은 노란 링(`TimelineDom.svelte:1166-1168`), 활성 트랙은 옅은 배경(`TimelineDom.svelte:1029-1031`)으로 표시되며 텍스트/아이콘 보조 표시가 없다.
- **글자 크기:** 편집기 전반에 9~11px 텍스트가 많다(배지, 툴바 버튼, 타임라인 틱, 라벨, 해시). 라이트 화면도 10~11px 라벨이 다수다. 200% 확대 시 고정 레이아웃/overflow hidden 때문에 잘림 가능성(미확인).
- **미확인:** 반투명 오버레이(예: `.section-band` rgba, `.tl-overlay-*`, `.ov-tag` rgba), 그라디언트/패턴 위 텍스트의 실제 렌더링 대비는 측정하지 않았다.

## 5. 하드코딩 한국어 문자열 목록 (파일·줄)

- i18n 라이브러리/메시지 카탈로그/로케일 전환 코드가 없다. `index.html:2`는 `<html lang="ko">` 고정이며 모든 UI 문구가 Svelte 템플릿과 TS 모듈에 인라인이다.
- 아래 목록은 테스트 파일을 제외하고 한국어가 포함된 **소스 라인**을 파일별로 전부 나열한 것이다. Svelte/App 화면 파일 293개 라인 + UI 문자열을 공급하는 라이브러리 99개 라인 = **392개 라인**이다(한 라인에 여러 문자열이 있을 수 있음). `docs/USER-GUIDE.md`의 한국어는 UI 코드가 아니므로 목록에서 제외했다.
- `keymapPresets.ts`의 `labelKo`, `u10Review.ts`/`u11Shorts.ts`/`u12Level2.ts`의 체크 제목·요약·안내, `u07Runner.ts`의 상태 문자열, `hostPlatform.ts`의 백엔드 라벨은 화면에 그대로 노출되므로 포함했다.

### 화면/앱

#### `src/App.svelte` (31개 라인)

- L34 — `failure = error instanceof Error ? error.message : '저장소에 접근할 수 없습니다.';`
- L79 — `message = '기기에 저장했습니다.';`
- L82 — `failure = error instanceof Error ? error.message : '저장하지 못했습니다.';`
- L90 — `if (!failure) message = stored.status === 'valid' ? '저장된 내용을 복원했습니다.' : '복원할 저장 내용이 없습니다.';`
- L97 — `message = '손상된 데이터를 지웠습니다.';`
- L99 — `failure = error instanceof Error ? error.message : '데이터를 지우지 못했습니다.';`
- L146 — `<button class="quiet" onclick={openEditor}>← 에디터로</button>`
- L147 — `<span class="life-status">{runtime.activity === 'active' ? '실행 중' : '일시 정지'}</span>`
- L149 — `<button class="quiet" onclick={() => navigate(route === 'settings' ? '/' : '/settings')}>{route === 'settings' ? '저장 화면' : '환경 정보'}</button>`
- L154 — `<aside class="offline" role="status">인터넷 연결이 없습니다. 이 예제의 로컬 저장과 복원은 계속 사용할 수 있습니다.</aside>`
- L160 — `<h1 id="error-title">저장소를 사용할 수 없습니다.</h1>`
- L161 — `<p class="muted">기기 저장 영역이 거부했거나 공간이 부족할 수 있습니다. 다시 시도해 주세요.</p>`
- L163 — `<div class="actions"><button class="primary" onclick={() => { refresh(); if (!failure) navigate('/'); }}>다시 시도</button><button class="secondary" onclick={() ...`
- L168 — `<h1 id="settings-title">실행 환경</h1>`
- L169 — `<p class="lede">같은 화면과 데이터 코드를 웹, 앱인토스, 네이티브 컨테이너에서 재사용합니다.</p>`
- L171 — `<article><span>화면 프레임워크</span><strong>Svelte 5 · TypeScript</strong></article>`
- L172 — `<article><span>개발 서버 / 빌드</span><strong>Vite</strong></article>`
- L173 — `<article><span>저장 위치</span><strong>이 기기의 브라우저 저장소</strong></article>`
- L174 — `<article><span>연결된 서비스</span><strong>없음</strong></article>`
- L176 — `<button class="back-link" onclick={() => navigate('/')}>← 저장 화면으로</button>`
- L181 — `<h1 id="home-title">저장하고,<br /><span>다시 이어가세요.</span></h1>`
- L182 — `<p class="lede">네 플랫폼에서 공통으로 쓸 수 있는 로컬 저장과 화면 이동을 확인합니다.</p>`
- L184 — `<section class="editor" aria-label="로컬 저장 예제">`
- L185 — `<div class="editor-heading"><div><span class="eyebrow">LOCAL SNAPSHOT</span><h2>메모</h2></div><span class:good={stored.status === 'valid'} class:bad={stored.s...`
- L186 — `<label for="note">이 기기에 남길 내용</label>`
- L187 — `<textarea id="note" bind:value={draft} rows="4" placeholder="다음에 이어서 볼 내용을 적어 두세요." disabled={stored.status === 'corrupt'}></textarea>`
- L188 — `<div class="actions"><button class="primary" onclick={save} disabled={stored.status === 'corrupt'}>저장하기</button><button class="secondary" onclick={restore}>복...`
- L189 — `{#if stored.status === 'valid'}<p class="timestamp">마지막 저장 · {new Date(stored.value.savedAt).toLocaleString('ko-KR')}</p>{/if}`
- L190 — `{#if stored.status === 'corrupt'}<div class="warning" role="alert"><strong>저장 파일을 읽을 수 없습니다.</strong><p>원본을 보존하고 있어요. 파일을 내려받거나, 확인한 뒤 직접 지울 수 있습니다.</p><div ...`
- L194 — `<div class="route-card"><div><span class="eyebrow">NAVIGATION</span><strong>주소를 바꾸고 뒤로 가기를 지원합니다.</strong></div><button class="arrow" aria-label="환경 정보 열기" o...`
- L195 — `<div class="footnote"><span class="dot"></span>데이터는 이 기기에만 저장됩니다.</div>`

### 편집기 셸

#### `src/components/editor/EditorShell.svelte` (46개 라인)

- L83 — `let statusBanner = $state<string>('데스크톱 호스트 연결 중...');`
- L165 — `statusBanner = ˋ로드 완료 · ${data.project.project_id} · rev=${data.project.current_rev}ˋ;`
- L223 — `loadError = err instanceof Error ? err.message : '데스크톱 호스트(/api/bootstrap)에 연결할 수 없습니다.';`
- L224 — `statusBanner = '호스트 미연결 (/reference 에서 U01 셸 열기 가능)';`
- L300 — `statusBanner = 'U08 후렴 E2E 자동 검증 실행 중...';`
- L307 — `statusBanner = err instanceof Error ? err.message : 'U08 Chorus E2E 실패';`
- L375 — `statusBanner = ˋ거부: ${resp.outcome.Rejected.diagnostics[0]?.diagnostic.primary_code ?? 'CONFLICT'} (6종 상태 불변)ˋ;`
- L380 — `statusBanner = ˋ검토 대기: ${resp.outcome.ReviewPending.reason}ˋ;`
- L384 — `statusBanner = ˋ커밋 rev=${resp.outcome.Committed.rev} · core=${resp.engine_core_ms.toFixed(2)}msˋ;`
- L424 — `statusBanner = 'IR-09 충돌 모달 닫힘 · 선택/재생헤드/타임라인 포커스 복원';`
- L432 — `statusBanner = err instanceof Error ? err.message : '명령 실행 실패';`
- L441 — `statusBanner = err instanceof Error ? err.message : '키보드 명령 실패';`
- L450 — `statusBanner = err instanceof Error ? err.message : '포인터 명령 실패';`
- L498 — `statusBanner = ˋ세대 저장 완료 (gen-${res.generation})ˋ;`
- L573 — `statusBanner = ˋ고정 A/B 전환: ${branchId ?? '원안'} (개정 변경 0 · playhead=${playheadFrame}f 유지)ˋ;`
- L596 — `statusBanner = ˋSolver 완료 (${resp.outcome}) · 후보 ${resp.solver_summary.branch_ids.length}개ˋ;`
- L603 — `statusBanner = err instanceof Error ? err.message : '후보 생성 실패';`
- L616 — `statusBanner = ˋMV-R1 검토 팩 로드 완료 (개정 변경 0)ˋ;`
- L623 — `statusBanner = err instanceof Error ? err.message : 'MV-R1 팩 로드 실패';`
- L639 — `statusBanner = ˋ현재 개정 기준 재비교 완료 (${resp.outcome} · 후보 ${resp.solver_summary.branch_ids.length}개)ˋ;`
- L646 — `statusBanner = err instanceof Error ? err.message : '재비교 실패';`
- L660 — `statusBanner = ˋDiff 시뮬레이션: ${diff.outcome_kind} (허용 외 diff=${diff.diff_report?.invariants_check.outside_allowed_range_frame_diffs ?? 0})ˋ;`
- L662 — `statusBanner = err instanceof Error ? err.message : 'Diff 시뮬레이션 실패';`
- L698 — `statusBanner = ˋ후보 번들 적용 완료 rev=${resp.rev} (AI_GUARD 잠금 등록됨)ˋ;`
- L710 — `statusBanner = ˋ${resp.outcome_kind}: ${resp.conflict_code ?? 'CONFLICT'} (6종 상태 불변)ˋ;`
- L713 — `statusBanner = err instanceof Error ? err.message : '후보 적용 실패';`
- L925 — `reason: '단축키 Mod+L HARD_LOCK',`
- L962 — `statusBanner = '단일 해(SingleSolution) — 대체 후보 B 없음';`
- L1038 — `statusBanner = ˋ키맵 저장 완료 (${PRESET_LABELS[preset]} · 충돌 0)ˋ;`
- L1040 — `statusBanner = ˋ메모리 키맵 전환됨 (${PRESET_LABELS[preset]})ˋ;`
- L1056 — `{boot.dirty ? '미저장 변경 있음' : '저장 동기화됨'}`
- L1074 — `<button type="button" class="tbtn primary" onclick={handleSave}>저장 ({hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)</button>`
- L1081 — `로컬 출력`
- L1084 — `키맵: {PRESET_LABELS[activePreset]}`
- L1092 — `후보 검토 (U10{reviewState && reviewState.branches.length > 0 ? ˋ · ${reviewState.branches.length}ˋ : ''})`
- L1095 — `H-01~04 대기 · 시편`
- L1126 — `statusBanner = dryRun ? ˋDry-Run 재연결 검사 완료 (${assetId})ˋ : ˋ원본 재연결 커밋 완료 (${assetId})ˋ;`
- L1128 — `statusBanner = err instanceof Error ? err.message : '재연결 거부';`
- L1236 — `statusBanner = ˋ후보 거부 기록 완료 (${branchId} · state_hash 불변)ˋ;`
- L1351 — `? ˋ로컬 출력 완료 (${res.compare_mode} · diff=${res.master_pcm_max_abs_diff ?? '-'})ˋ`
- L1352 — `: ˋ로컬 출력 차단/실패ˋ;`
- L1394 — `statusBanner = err instanceof Error ? err.message : '시편 로드 실패';`
- L1404 — `<h2>Montacut 수동 편집기 호스트 대기 중</h2>`
- L1406 — `이 화면은 Rust <code>montacut_desktop</code> 실창 호스트(ˋdesktop/ˋ)와 HTTP/WS로 연결되어 동작합니다.`
- L1412 — `<span>현재 {formatTimecode(0, { num: 30, den: 1 })}</span>`
- L1414 — `U01 /reference 화면 보기`

### 소스함·뷰어·인스펙터

#### `src/components/editor/MediaBin.svelte` (13개 라인)

- L166 — `<h3>소스함 (Media Bin)</h3>`
- L174 — `placeholder="자산 ID / 경로 검색..."`
- L179 — `<option value="all">모든 역할</option>`
- L185 — `<option value="all">모든 풀</option>`
- L241 — `<button type="button" class="btn" onclick={triggerInsert}>삽입</button>`
- L242 — `<button type="button" class="btn" onclick={triggerOverwrite}>덮어쓰기</button>`
- L249 — `동일길이 교체`
- L255 — `<span>풀 상태: {selectedAsset.pool_status} ({selectedAsset.quarantine_reason ?? '제한'})</span>`
- L261 — `active_valid 명시 승격`
- L268 — `<div class="relink-warn">상태 경고: {selectedAsset.status}</div>`
- L273 — `placeholder="media_root 기준 상대 경로"`
- L281 — `Dry-Run 검사`
- L288 — `원본 재연결`

#### `src/components/editor/ViewerPanel.svelte` (11개 라인)

- L81 — `<span class="badge shorts">9:16 세로 쇼츠</span>`
- L94 — `{detachedVisible ? (hostOs === 'macos' ? '분리 Metal 창 숨기기' : '분리 미리보기 창 숨기기') : '뷰어 창 열기'}`
- L96 — `<button type="button" class="btn" onclick={onFocusMain}>주 창 포커스</button>`
- L110 — `title={slotDisabled ? 'SingleSolution: 대체 후보 B가 없습니다' : slot.label}`
- L120 — `{previewWarning ? previewWarning : '시험용 읽기 전용 전환 · 개정 변경 0'}`
- L128 — `{hostOs === 'macos' ? '분리 Metal 미리보기 창 활성' : '분리 미리보기 창 활성'}`
- L131 — `{previewBackend} 실창에서 {seq.width}×{seq.height} 캔버스를 출력 중입니다. (Esc: 주 창 포커스 복귀)`
- L154 — `<button type="button" class="btn" onclick={() => onTransport('prev_cut')}>|◀ 컷 (↑)</button>`
- L170 — `{isPlaying ? '❚❚ 일시정지 (Space)' : '▶ 재생 (Space)'}`
- L181 — `<button type="button" class="btn" onclick={() => onTransport('next_cut')}>컷 ▶| (↓)</button>`
- L189 — `<label><input type="checkbox" checked={showSubtitles} onchange={() => onToggleOverlay('sub')} /> 자막</label>`

#### `src/components/editor/InspectorPanel.svelte` (35개 라인)

- L126 — `reason: '수동 인스펙터 HARD_LOCK 지정',`
- L162 — `reason: '수동 인스펙터 AI_GUARD 설정',`
- L195 — `text: subTextDraft.trim() || '새 한글 자막',`
- L220 — `onStatusError?.(err instanceof Error ? err.message : '자막 검사 실패');`
- L266 — `<h3>인스펙터 · 잠금 · 자막</h3>`
- L268 — `{preRenderGate.ok ? '출력 준비 PASS' : '출력 차단'}`
- L274 — `<strong>사전 렌더 게이트 진단:</strong>`
- L282 — `<h4>선택 클립 & 보호 잠금</h4>`
- L285 — `<div class="kv"><span>트랙 / 자산</span><code>{primaryClip.track_id} / {primaryClip.asset_id}</code></div>`
- L286 — `<div class="kv"><span>TL 범위</span><code>[{primaryClip.tl_range.start.num}, {primaryClip.tl_range.end.num})</code></div>`
- L287 — `<div class="kv"><span>내장 오디오</span><code>{primaryClip.audio_link.muted ? 'muted=true' : 'active'}</code></div>`
- L290 — `<button type="button" class="btn danger" onclick={applyHardLock}>HARD_LOCK 설정</button>`
- L291 — `<button type="button" class="btn guard" onclick={applyAiGuard}>AI_GUARD 설정</button>`
- L305 — `<button type="button" class="btn" onclick={() => unlockHard(lk.lock_id)}>해제</button>`
- L312 — `<div class="empty">타임라인에서 클립을 선택하세요.</div>`
- L327 — `<h4>한글 자막 인라인 편집 (IME 3중 보호)</h4>`
- L328 — `<button type="button" class="btn" onclick={addSubtitleAtPlayhead}>+ 새 자막</button>`
- L331 — `<div class="kv"><span>자막 ID</span><code>{selectedSubtitle.subtitle_id}</code></div>`
- L333 — `<label>시작(f) <input type="number" bind:value={subStartDraft} min="0" /></label>`
- L334 — `<label>끝(f) <input type="number" bind:value={subEndDraft} min="1" /></label>`
- L342 — `placeholder="한글 자막 입력 (Cmd+Enter 확정 / Esc 블러)"`
- L345 — `<button type="button" class="btn primary" onclick={saveSubtitle}>자막 적용 (UpdateSubtitle)</button>`
- L346 — `<button type="button" class="btn" onclick={inspectSubtitleLayout}>줄수/Safe Area 검사</button>`
- L347 — `<button type="button" class="btn danger" onclick={deleteSelectedSubtitle}>삭제</button>`
- L355 — `<strong>{subCheck.line_count}줄</strong> · {subCheck.box_w}×{subCheck.box_h}px`
- L358 — `차단 사유: line={subCheck.line_count}, clipped={subCheck.clipped}, safe={subCheck.out_of_safe_area}, missing={subCheck.missing_glyph_count}`
- L367 — `<div class="empty">프로젝트에 자막 항목이 없습니다. 상단 [+ 새 자막]으로 추가하세요.</div>`
- L373 — `<h4>마커 · 보컬 앵커</h4>`
- L374 — `<button type="button" class="btn" onclick={addBeatAtPlayhead}>+ 현재 헤드 마커</button>`
- L379 — `<label>프레임 <input type="number" bind:value={beatFrameDraft} min="0" /></label>`
- L381 — `유형`
- L390 — `<input type="checkbox" bind:checked={beatCutIntentDraft} /> cut_intent 활성화`
- L393 — `<button type="button" class="btn" onclick={saveBeatMove}>마커 저장/이동</button>`
- L394 — `<button type="button" class="btn danger" onclick={deleteBeat}>마커 삭제</button>`
- L409 — `사람 검증`

### 타임라인

#### `src/components/editor/TimelineDom.svelte` (24개 라인)

- L468 — `선택 도구`
- L476 — `면도날 도구`
- L479 — `스냅 {snapEnabled ? 'ON' : 'OFF'}`
- L501 — `줌 -`
- L519 — `줌 +`
- L528 — `후보 오버레이 (읽기 전용 · {overlayModel.hypothesisLabel}{overlayModel.stale ? ' · STALE' : ''})`
- L530 — `<span class="ov-pill bundle">번들 {overlayModel.summary.bundleCount}</span>`
- L531 — `<span class="ov-pill diff">Diff 구간 {overlayModel.summary.diffOpCount}</span>`
- L533 — `<span class="ov-pill split">분할 +{overlayModel.summary.splitMarkerCount}</span>`
- L536 — `<span class="ov-pill removed">경계 제거 {overlayModel.summary.removedBoundaryCount}</span>`
- L539 — `<span class="ov-pill pred-ai">예고 AI_GUARD {overlayModel.summary.predictedAiGuardCount}</span>`
- L543 — `허용 외 diff={overlayModel.outsideAllowedDiffs}`
- L547 — `<span class="ov-pill base">원안 (Orig · 읽기 전용 잠금 표시)</span>`
- L561 — `트랙 <code>{magneticPreview.trackId}</code> magnetic_mode →`
- L562 — `<strong>{magneticPreview.nextEnabled ? 'ON' : 'OFF'}</strong> 확인`
- L563 — `(잠금 영향 {magneticPreview.plan.lock_impacts.length}건 · 리플 이동 {magneticPreview.plan.ripple_shifts.length}건)`
- L566 — `<button type="button" class="tbtn active" onclick={confirmMagneticToggle}>전환 확정</button>`
- L567 — `<button type="button" class="tbtn" onclick={() => (magneticPreview = null)}>취소</button>`
- L583 — `<strong>마커 · 눈금자</strong>`
- L661 — `title={ˋ반전점 ${rev.point_id} @ ${rev.first_frame_time.num}fˋ}`
- L696 — `<span class="badge blocked" title="가이드 트랙 출력 차단">가이드 출력차단</span>`
- L794 — `title="롤 편집 드래그"`
- L828 — `<span class="ov-tag">허용 [{ar.startFrame},{ar.endFrame})</span>`
- L922 — `<span class="ov-tag">🛡 예고 {pal.strength}</span>`

### 후보 검토·충돌·출력·키맵·사람확인·쇼츠

#### `src/components/editor/CandidateReviewPanel.svelte` (38개 라인)

- L100 — `<strong>후보 비교 · 부분 적용 검토 (U10)</strong>`
- L107 — `<span class="pill warn">SingleSolution (B 비활성)</span>`
- L116 — `후보 생성 (Solve)`
- L119 — `MV-R1 팩 로드`
- L129 — `현재 개정 기준 재비교`
- L132 — `<button type="button" class="rbtn" onclick={onClose}>접기</button>`
- L141 — `? '규칙셋 검증 실패 (RulesetLintFailed)'`
- L142 — `: '적합한 AI 후보 없음 (NoSolution)'}`
- L145 — `프로젝트 무변경 ({noSolutionView.projectMutated ? 'CHANGED' : '0 mutation'})`
- L148 — `<span class="pill warn">제외 소스 {noSolutionView.excludedSourcesCount}건</span>`
- L154 — `<span>주요 사유 코드:</span>`
- L161 — `<span>충돌 잠금:</span>`
- L180 — `{#if ec.shortageFrames !== null} (부족 {ec.shortageFrames}f){/if}`
- L188 — `<strong>완화 제안 · 수동 대안:</strong>`
- L206 — `<strong>단일 해 사유 (B 비활성):</strong> {singleSolutionBlockers.join(' · ')}`
- L213 — `<strong>기준안 대비 후보 비교 (BaselineComparison)</strong>`
- L215 — `{baselineView.aiBeatsBaseline ? 'AI 후보 우위' : '기준안 동등/우위'}`
- L222 — `<th>안</th>`
- L223 — `<th>적합</th>`
- L224 — `<th>잠금위반</th>`
- L225 — `<th>보컬(&lt;=2f)</th>`
- L226 — `<th>비트(&lt;=1f)</th>`
- L227 — `<th>다양성</th>`
- L228 — `<th>컷/연속반복</th>`
- L328 — `분할 경계: {bnd.requires_split_at.map((t) => ˋ${t.num}fˋ).join(', ')}`
- L333 — `적용 시 자동 잠금: {bnd.auto_locks_on_accept.map((l) => ˋ${l.lock_id}(${l.strength})ˋ).join(', ')}`
- L338 — `&lt;=3f 짧은 조각: {bnd.new_short_fragments_le_3f.map((r) => ˋ[${r.start.num},${r.end.num})ˋ).join(', ')}`
- L343 — `의존 번들 미선택: {missingPartners.join(', ')}`
- L352 — `함께 선택`
- L364 — `<strong>&lt;=3f 플래시 조각 확인 필요</strong>`
- L373 — `<span>[{fr.start.num}, {fr.end.num}) ({fr.end.num - fr.start.num}f) 허용 확인</span>`
- L382 — `<span>시뮬레이션 판정</span>`
- L387 — `<span>허용 범위 외 프레임 diff</span>`
- L393 — `<span>금지 레일 누출</span>`
- L416 — `Diff 시뮬레이션`
- L425 — `선택 번들 적용 (Apply · {selectedBundleIds.length})`
- L434 — `후보 전체 거부`
- L442 — `후보 브런치가 없습니다. <strong>후보 생성 (Solve)</strong> 또는 <strong>MV-R1 팩 로드</strong>를 눌러 읽기 전용 A/B 검토를 시작하세요.`

#### `src/components/editor/ConflictModal.svelte` (5개 라인)

- L45 — `{kind === 'ReviewPending' ? '검토 대기 (ReviewPending)' : '편집 거부 · 보호 충돌 진단 (IR-09)'}`
- L47 — `<span class="immutable-badge">6종 상태 불변 · rev/hash 변경 0</span>`
- L110 — `&lt;=3f 플래시 허용 후 적용 ({pendingFlashRanges.map((r) => ˋ${r.start.num}..${r.end.num}fˋ).join(', ')})`
- L121 — `현재 개정 기준 재비교`
- L125 — `닫기 (Esc · 포커스/선택 복원)`

#### `src/components/editor/ExportModal.svelte` (16개 라인)

- L79 — `errText = data.error ?? (data.blocked ? 'Pre-Render Gate 차단됨 (0 bytes)' : '출력 실패');`
- L84 — `errText = err instanceof Error ? err.message : '로컬 출력 요청 실패';`
- L101 — `<h3>로컬 출력 (Desktop Local Render & Dual Verify) · {projectId}</h3>`
- L102 — `<button type="button" class="close-btn" onclick={onClose} disabled={running}>닫기</button>`
- L126 — `<span>비교 모드</span>`
- L128 — `<option value="sw-bitexact">SwBitExact (MP4/WAV 비트 동일 + Decode)</option>`
- L129 — `<option value="hw-decode-exact">HwDecodeExact (HW 인코드 + Decode Framemd5)</option>`
- L134 — `<span>인코드 프리셋</span>`
- L136 — `<option value="medium">medium (U05/U08 정본 기준)</option>`
- L143 — `<span>출력 경로 (캐시/허용 작업 루트 하위만 허용)</span>`
- L144 — `<input type="text" bind:value={outDir} disabled={running} placeholder="기본 renders 디렉터리 사용" />`
- L149 — `<label><input type="checkbox" bind:checked={dualVerify} disabled={running} /> Run A/B 이중 검증 (verify_render_pair)</label>`
- L150 — `<label><input type="checkbox" bind:checked={comparePreview} disabled={running} /> 프리뷰↔출력 0f 컷 경계 대조</label>`
- L151 — `<label><input type="checkbox" bind:checked={verifyReplay} disabled={running} /> 레시피 재실행 해시 검증</label>`
- L162 — `{running ? ˋ출력·검증 실행 중... (${jobStatus?.elapsed_ms ?? 0}ms)ˋ : '출력 실행'}`
- L165 — `<span class="block-hint">Pre-Render Gate 차단 상태에서는 출력이 비활성화됩니다.</span>`

#### `src/components/editor/KeymapSettingsModal.svelte` (16개 라인)

- L71 — `? ˋOS 예약 키 금지: ${formatBindingBadge(candidate, hostOs)}ˋ`
- L72 — `: ˋ충돌 차단 (${formatBindingBadge(candidate, hostOs)}): ${c.actionIds.join(', ')}ˋ;`
- L99 — `<h3>단축키 프리셋 & 커스텀 매핑 (ˋmontacut.keymap.v1ˋ)</h3>`
- L101 — `DR-01 불변: 프리셋 전환은 바인딩만 바꾸며 magnetic_mode(OFF)와 비리플 삭제(ACT-17)를 변경하지 않습니다.`
- L122 — `<span>충돌 {conflicts.length}건 감지 — 저장 차단됨</span>`
- L124 — `<span>충돌 0건 검증 통과 ({ACTION_CATALOG.length}개 동작)</span>`
- L133 — `<th>동작</th>`
- L134 — `<th>대응 코어 명령</th>`
- L135 — `<th>물리 키 바인딩</th>`
- L136 — `<th>작업</th>`
- L150 — `value="새 단축키 입력 (Esc 취소)..."`
- L167 — `변경`
- L175 — `기본복원`
- L194 — `모든 커스텀 초기화`
- L197 — `<button type="button" class="small-btn" onclick={onClose}>취소</button>`
- L204 — `keymap.user.json 저장`

#### `src/components/editor/HumanCheckDrawer.svelte` (41개 라인)

- L83 — `let windowProbeResult = $state('프로브 미실행');`
- L105 — `imeStatusText = imeCheck.isComposing ? 'COMPOSING (단축키 차단 중)' : 'IDLE';`
- L113 — `windowProbeResult = err instanceof Error ? err.message : '프로브 실패';`
- L124 — `exportStatus = ˋU07 저장 완료 (${res.overall_status}): ${res.json_path}ˋ;`
- L126 — `exportStatus = err instanceof Error ? err.message : '내보내기 실패';`
- L137 — `exportStatus = ˋU08 M-01~M-05 저장 완료 (${res.overall_status}): ${res.json_path}ˋ;`
- L139 — `exportStatus = err instanceof Error ? err.message : 'U08 내보내기 실패';`
- L150 — `exportStatus = ˋU10 C-01~02 · R-01~03 저장 완료 (${res.overall_status}): ${res.json_path}ˋ;`
- L152 — `exportStatus = err instanceof Error ? err.message : 'U10 내보내기 실패';`
- L163 — `exportStatus = ˋU11b S-01~S-05 저장 완료 (${res.overall_status}): ${res.json_path}ˋ;`
- L165 — `exportStatus = err instanceof Error ? err.message : 'U11 내보내기 실패';`
- L174 — `l2MatrixStatus = ˋ8행 판정표 동기화 (${res.schema_version})ˋ;`
- L178 — `l2MatrixStatus = err instanceof Error ? ˋ로컬 기본표 사용: ${err.message}ˋ : '로컬 기본표 사용';`
- L189 — `exportStatus = ˋL2 23건 통합 저장 완료 (${res.overall_status}): ${res.json_path}ˋ;`
- L191 — `exportStatus = err instanceof Error ? err.message : 'U12 내보내기 실패';`
- L200 — `<h3>사람 판정 지원 패키지 (ˋPENDING_HUMAN_CHECKˋ) & 실창 확인 도우미</h3>`
- L201 — `<button type="button" class="close-btn" onclick={onClose}>닫기</button>`
- L244 — `L2 통합 ({resolvedU12Checks.length})`
- L248 — `H-01 ~ H-04, M-01 ~ M-05, C-01 ~ C-02, R-01 ~ R-03, S-01 ~ S-05, L2-01 ~ L2-04 (총 23건)은 자동화로 통과(PASS)를 대체·위장하지 않습니다. 아래 보조 도구를 사용해 실제 맥 실창에서 확인한 뒤 기록 양식을 저장하세요.`
- L298 — `<span>Level 2 종합 판정: <strong data-testid="l2-overall-status">{l2OverallStatus}</strong></span>`
- L300 — `8행 판정표 새로고침`
- L310 — `<th>축</th>`
- L314 — `<th>판정</th>`
- L345 — `<div class="card-title">H-01 · 리타임/립싱크 + 한글 IME 3중 가드 확인</div>`
- L350 — `placeholder="한글 조합 중 Space/J/K/L/B 누수 여부 입력..."`
- L354 — `imeStatusText = 'COMPOSING (단축키 차단 중)';`
- L364 — `IME: <strong>{imeStatusText}</strong> · 가드 누수: <strong>{imeLeakCount}</strong>건`
- L369 — `<div class="card-title">H-02 · 다해상도 실창 가독성 & 90% Safe Area</div>`
- L371 — `<button type="button" onclick={probeWindow}>해상도·스케일 프로브</button>`
- L375 — `<button type="button" onclick={() => void sendWindowAction('resize')}>표준 크기 복원</button>`
- L381 — `<div class="card-title">H-03 · 실제 작업감 & 60초 A/V 기준 재생</div>`
- L384 — `{isPlaying ? '기준 재생 정지' : '60초 기준 재생 시작'}`
- L386 — `<button type="button" onclick={() => void toggleDetachedWindow(true)}>{hostOs === 'macos' ? '분리 Metal 창 보이기' : '분리 미리보기 창 보이기'}</button>`
- L394 — `<div class="card-title">H-04 · MV/Shorts 종횡비 & 크롭/레터박스 시편 전환</div>`
- L401 — `<div class="card-meta">현재 시편: <strong>{sequenceKind.toUpperCase()}</strong></div>`
- L408 — `placeholder="확인자 관찰 메모 (사람 확인 전까지 상태는 항상 PENDING_HUMAN_CHECK로 저장됨)"`
- L413 — `U07 H-01~04 저장 (PENDING_HUMAN_CHECK)`
- L416 — `U08 M-01~05 저장 (PENDING_HUMAN_CHECK)`
- L419 — `U10 C-01~02 · R-01~03 저장 (PENDING_HUMAN_CHECK)`
- L422 — `U11b S-01~05 저장 (PENDING_HUMAN_CHECK)`
- L425 — `L2 23건 통합 저장 (PENDING_HUMAN_CHECK)`

#### `src/components/editor/ShortsMixPanel.svelte` (17개 라인)

- L136 — `mixMessage = ˋ9:16 Transform 커밋 완료 (${activeVideoClip.clip_id})ˋ;`
- L139 — `const msg = err instanceof Error ? err.message : 'Transform 적용 실패';`
- L200 — `if (kind === 'audio_dialogue') return '대화 (Dialogue)';`
- L201 — `if (kind === 'audio_sfx') return '효과음 (SFX)';`
- L202 — `if (kind === 'audio_bgm') return '배경음 (BGM)';`
- L234 — `mixMessage = ˋ오디오 믹스 커밋 완료 (${clip.clip_id})ˋ;`
- L237 — `const msg = err instanceof Error ? err.message : '오디오 믹스 적용 실패';`
- L248 — `<h4>9:16 리프레임 (SetClipTransform)</h4>`
- L257 — `Fit (1.0x 레터박스)`
- L305 — `Transform 적용`
- L308 — `<div class="muted-note">V1 비디오 클립이 없습니다.</div>`
- L314 — `<h4>쇼츠 오디오 믹스 (Dialogue · SFX · BGM)</h4>`
- L315 — `<span class="role-pill">3트랙</span>`
- L320 — `가이드 트랙(VocalGuide/MrGuide) 및 원본 비디오 임베드 오디오는 믹스·렌더 출력에서 항상 차단됩니다.`
- L325 — `<div class="muted-note">편집 가능한 대화/SFX/BGM 클립이 없습니다.</div>`
- L369 — `음소거 ({(draft.gainMilliDb / 1000).toFixed(1)} dB)`
- L377 — `믹스 적용`

### UI 문자열 라이브러리

#### `src/lib/editor/keymapPresets.ts` (37개 라인)

- L59 — `{ id: 'ACT-01', group: 'P', labelKo: '재생 / 일시정지', coreCommandLabel: 'Transport(LForward/KStop)' },`
- L60 — `{ id: 'ACT-02', group: 'P', labelKo: '역방향 재생', coreCommandLabel: 'Transport(JReverse)' },`
- L61 — `{ id: 'ACT-03', group: 'P', labelKo: '정지', coreCommandLabel: 'Transport(KStop)' },`
- L62 — `{ id: 'ACT-04', group: 'P', labelKo: '정방향 재생', coreCommandLabel: 'Transport(LForward)' },`
- L63 — `{ id: 'ACT-05', group: 'P', labelKo: '이전 1프레임', coreCommandLabel: 'Transport(StepFrames(-1))' },`
- L64 — `{ id: 'ACT-06', group: 'P', labelKo: '다음 1프레임', coreCommandLabel: 'Transport(StepFrames(+1))' },`
- L65 — `{ id: 'ACT-07', group: 'P', labelKo: '이전 편집점 점프', coreCommandLabel: 'Transport(PrevCut)' },`
- L66 — `{ id: 'ACT-08', group: 'P', labelKo: '다음 편집점 점프', coreCommandLabel: 'Transport(NextCut)' },`
- L67 — `{ id: 'ACT-09', group: 'P', labelKo: '시작점(In) 지정', coreCommandLabel: 'SetInPoint(playhead)' },`
- L68 — `{ id: 'ACT-10', group: 'P', labelKo: '끝점(Out) 지정', coreCommandLabel: 'SetOutPoint(playhead)' },`
- L69 — `{ id: 'ACT-11', group: 'E', labelKo: '플레이헤드 분할', coreCommandLabel: 'SplitAtPlayhead' },`
- L70 — `{ id: 'ACT-12', group: 'E', labelKo: '선택 도구', coreCommandLabel: 'ToolMode::Select' },`
- L71 — `{ id: 'ACT-13', group: 'E', labelKo: '면도날 도구', coreCommandLabel: 'ToolMode::Razor' },`
- L72 — `{ id: 'ACT-14', group: 'E', labelKo: '삽입 편집 (Insert)', coreCommandLabel: 'InsertRange' },`
- L73 — `{ id: 'ACT-15', group: 'E', labelKo: '덮어쓰기 편집 (Overwrite)', coreCommandLabel: 'OverwriteRange' },`
- L74 — `{ id: 'ACT-16', group: 'E', labelKo: '동일길이 교체 (Replace)', coreCommandLabel: 'ReplaceSelectedSameLength' },`
- L75 — `{ id: 'ACT-17', group: 'E', labelKo: '삭제 (비리플·갭 유지)', coreCommandLabel: 'DeleteSelected { ripple: false }', preservesNonRippleDelete: true },`
- L76 — `{ id: 'ACT-18', group: 'E', labelKo: '리플 삭제 (명시 선택)', coreCommandLabel: 'DeleteSelected { ripple: true }' },`
- L77 — `{ id: 'ACT-19', group: 'E', labelKo: '에지 -1f 트림', coreCommandLabel: 'NudgeTrimEdge(-1, ripple:false)' },`
- L78 — `{ id: 'ACT-20', group: 'E', labelKo: '에지 +1f 트림', coreCommandLabel: 'NudgeTrimEdge(+1, ripple:false)' },`
- L79 — `{ id: 'ACT-21', group: 'E', labelKo: '인접 경계 롤 -1f', coreCommandLabel: 'NudgeRoll(-1)' },`
- L80 — `{ id: 'ACT-22', group: 'E', labelKo: '인접 경계 롤 +1f', coreCommandLabel: 'NudgeRoll(+1)' },`
- L81 — `{ id: 'ACT-23', group: 'E', labelKo: '스냅 토글', coreCommandLabel: 'ToggleSnap(!snap)' },`
- L82 — `{ id: 'ACT-24', group: 'V', labelKo: '타임라인 줌 인', coreCommandLabel: 'ZoomIn' },`
- L83 — `{ id: 'ACT-25', group: 'V', labelKo: '타임라인 줌 아웃', coreCommandLabel: 'ZoomOut' },`
- L84 — `{ id: 'ACT-26', group: 'V', labelKo: '실행 취소 (Undo)', coreCommandLabel: 'Session::undo' },`
- L85 — `{ id: 'ACT-27', group: 'V', labelKo: '다시 실행 (Redo)', coreCommandLabel: 'Session::redo' },`
- L86 — `{ id: 'ACT-28', group: 'V', labelKo: '프로젝트 저장', coreCommandLabel: 'ProjectStore::save_generation' },`
- L87 — `{ id: 'ACT-29', group: 'M', labelKo: '선택 클립 HARD_LOCK 잠금/해제', coreCommandLabel: 'LockHard / UnlockHard' },`
- L88 — `{ id: 'ACT-30', group: 'M', labelKo: '다음 마커 이동', coreCommandLabel: 'JumpNextMarker' },`
- L89 — `{ id: 'AUX-ESC', group: 'AUX', labelKo: '드래그 취소 / 모달 닫기', coreCommandLabel: 'CancelDraft / CloseModal' },`
- L90 — `{ id: 'AUX-STEP5L', group: 'AUX', labelKo: '이전 5프레임', coreCommandLabel: 'Transport(StepFrames(-5))' },`
- L91 — `{ id: 'AUX-STEP5R', group: 'AUX', labelKo: '다음 5프레임', coreCommandLabel: 'Transport(StepFrames(+5))' },`
- L92 — `{ id: 'AUX-PREVMARKER', group: 'AUX', labelKo: '이전 마커 이동', coreCommandLabel: 'JumpPrevMarker' },`
- L93 — `{ id: 'REV-ORIG', group: 'REV', labelKo: '고정 A/B: 원안 (읽기 전용)', coreCommandLabel: 'SelectPreviewBranch(null)' },`
- L94 — `{ id: 'REV-A', group: 'REV', labelKo: '고정 A/B: 후보 A (읽기 전용)', coreCommandLabel: 'SelectPreviewBranch(A)' },`
- L95 — `{ id: 'REV-B', group: 'REV', labelKo: '고정 A/B: 후보 B (읽기 전용)', coreCommandLabel: 'SelectPreviewBranch(B)' },`

#### `src/lib/editor/keymap.ts` (1개 라인)

- L63 — `if (!b) return '미할당';`

#### `src/lib/editor/u10Review.ts` (17개 라인)

- L132 — `if (isStale) summary = '타임라인 개정 변경으로 후보가 오래되었습니다 (재비교 필요)';`
- L133 — `else if (isFlash) summary = '<=3f 짧은 플래시 조각이 감지되어 명시 확인이 필요합니다';`
- L134 — `else if (isDependent) summary = '인접 경계 의존 번들이 함께 선택되어야 적용 가능합니다';`
- L135 — `else if (isLock) summary = 'HARD_LOCK 또는 보호 잠금 범위와 충돌하여 거부되었습니다';`
- L143 — `title: '후보 비교(Orig / Option A / Option B) 전환 시 재생·오디오 드리프트 및 프리뷰 정확성 체감',`
- L148 — `title: '부분 적용(번들 선택)·Undo/Redo·재열기 후 타임라인/Diff 일치 체감',`
- L153 — `title: 'AI_GUARD 자동 잠금 보호 및 수동 해제/재편집 UX 납득성',`
- L158 — `title: 'ReviewPending(<=3f 플래시 확인) 및 ConflictModal 닫힘 후 포커스/선택/B-trim/Undo 복구감',`
- L163 — `title: '실제 하트투파트 후렴 2차 수정 E2E 적용·보컬/비트 싱크 체감',`
- L260 — `ˋ잠금 충돌(${violatedLockIds.join(', ')}): 허용 구간을 잠금 밖으로 조정하거나 해당 잠금을 해제한 뒤 재탐색하세요.ˋ`
- L266 — `'소스 길이 부족: 더 긴 유효 테이크를 풀에 추가하거나 허용 구간 분할 길이를 조정하세요.'`
- L272 — `'규칙셋 진단 항목을 수정한 뒤 다시 후보 생성(Solve)을 실행하세요.'`
- L278 — `ˋ제외된 소스 ${summary.excluded_sources.length}건(격리/미사용)을 확인하거나 유효 테이크로 대체하세요.ˋ`
- L284 — `'허용 범위(allowed_ranges)를 넓히거나 타임라인에서 직접 수동 트림/롤/분할로 편집하세요.'`
- L346 — `rows.push(buildBaselineRow('branch_a', '후보 A', report.branch_a));`
- L349 — `rows.push(buildBaselineRow('branch_b', '후보 B', report.branch_b));`
- L351 — `rows.push(buildBaselineRow('d_beat_role_only', '기준안 (D_beat_role_only)', report.d_beat_role_only));`

#### `src/lib/editor/u11Shorts.ts` (8개 라인)

- L81 — `return { ok: false, reason: '게인은 -60.0dB ~ +24.0dB 범위여야 합니다.' };`
- L84 — `return { ok: false, reason: '페이드 프레임은 0 이상이어야 합니다.' };`
- L87 — `return { ok: false, reason: '페이드 인+아웃 길이가 클립 길이를 초과합니다.' };`
- L112 — `title: '실제 낙원당구장 쇼츠 원본 1개 스튜디오 스테이징 및 9:16 리프레임 시각 구도 확인',`
- L117 — `title: '한글 자막 줄바꿈·Safe Area 여백·가독성·IME 입력 실감 확인',`
- L122 — `title: '대화/효과음/BGM 다중 트랙 믹싱 밸런스·페이드 청취 및 가이드 미노출 확인',`
- L127 — `title: '프리뷰 vs 실렌더 9:16 결과물(SwBitExact/HwDecodeExact) 컷 전환 0f 체감 동기 확인',`
- L132 — `title: 'LOCK-05 상대 타이밍 보호 규칙 체감 및 수동 Undo/Redo 복원 확인',`

#### `src/lib/editor/u12Level2.ts` (31개 라인)

- L69 — `{ id: 'H-01', group: 'U07', title: '리타임·립싱크 보컬/안무 인지 정합성 확인', status: 'PENDING_HUMAN_CHECK' },`
- L70 — `{ id: 'H-02', group: 'U07', title: '다해상도 실창 가독성 및 90% Safe Area 여백 확인', status: 'PENDING_HUMAN_CHECK' },`
- L71 — `{ id: 'H-03', group: 'U07', title: '실제 편집 작업 중 키보드/마우스 조작감 확인', status: 'PENDING_HUMAN_CHECK' },`
- L72 — `{ id: 'H-04', group: 'U07', title: 'Shorts/MV 다화면 종횡비 크롭·레터박스 정책 확인', status: 'PENDING_HUMAN_CHECK' },`
- L76 — `{ id: 'M-01', group: 'U08', title: '46컷 풀 인제스트·640px 이하 프록시·서브롤/블라인드 격리·무단 리타임 없음', status: 'PENDING_HUMAN_CHECK' },`
- L77 — `{ id: 'M-02', group: 'U08', title: '비트/보컬 앵커 립싱크·가창 체감(후렴 30초, A01~A10)', status: 'PENDING_HUMAN_CHECK' },`
- L78 — `{ id: 'M-03', group: 'U08', title: '한글 IME 입력 중 타임라인 단축키 오동작 없음 확인', status: 'PENDING_HUMAN_CHECK' },`
- L79 — `{ id: 'M-04', group: 'U08', title: '타임라인 마우스 드래그/트림/리플/줌 조작감 실물 확인', status: 'PENDING_HUMAN_CHECK' },`
- L80 — `{ id: 'M-05', group: 'U08', title: '마스터 오디오 vs 믹싱 출력 위상/립싱크 청취 확인', status: 'PENDING_HUMAN_CHECK' },`
- L84 — `{ id: 'C-01', group: 'U10', title: '후보 비교(Orig / Option A / Option B) 전환 시 재생·오디오 드리프트 및 프리뷰 정확성 체감', status: 'PENDING_HUMAN_CHECK' },`
- L85 — `{ id: 'C-02', group: 'U10', title: '부분 적용(번들 선택)·Undo/Redo·재열기 후 타임라인/Diff 일치 체감', status: 'PENDING_HUMAN_CHECK' },`
- L86 — `{ id: 'R-01', group: 'U10', title: 'AI_GUARD 자동 잠금 보호 및 수동 해제/재편집 UX 납득성', status: 'PENDING_HUMAN_CHECK' },`
- L87 — `{ id: 'R-02', group: 'U10', title: 'ReviewPending(<=3f 플래시 확인) 및 ConflictModal 닫힘 후 포커스/선택/B-trim/Undo 복구감', status: 'PENDING_HUMAN_CHECK' },`
- L88 — `{ id: 'R-03', group: 'U10', title: '실제 하트투파트 후렴 2차 수정 E2E 적용·보컬/비트 싱크 체감', status: 'PENDING_HUMAN_CHECK' },`
- L92 — `{ id: 'S-01', group: 'U11', title: '실제 낙원당구장 쇼츠 원본 1개 스튜디오 스테이징 및 9:16 리프레임 시각 구도 확인', status: 'PENDING_HUMAN_CHECK' },`
- L93 — `{ id: 'S-02', group: 'U11', title: '한글 자막 줄바꿈·Safe Area 여백·가독성·IME 입력 실감 확인', status: 'PENDING_HUMAN_CHECK' },`
- L94 — `{ id: 'S-03', group: 'U11', title: '대화/효과음/BGM 다중 트랙 믹싱 밸런스·페이드 청취 및 가이드 미노출 확인', status: 'PENDING_HUMAN_CHECK' },`
- L95 — `{ id: 'S-04', group: 'U11', title: '프리뷰 vs 실렌더 9:16 결과물(SwBitExact/HwDecodeExact) 컷 전환 0f 체감 동기 확인', status: 'PENDING_HUMAN_CHECK' },`
- L96 — `{ id: 'S-05', group: 'U11', title: 'LOCK-05 상대 타이밍 보호 규칙 체감 및 수동 Undo/Redo 복원 확인', status: 'PENDING_HUMAN_CHECK' },`
- L100 — `{ id: 'L2-01', group: 'L2', title: 'HTP 후렴 2차(U10-A08) + 전곡(U12-R01) 결과물 리듬/싱크/보컬 정합 실물 확인', status: 'PENDING_HUMAN_CHECK' },`
- L101 — `{ id: 'L2-02', group: 'L2', title: '낙원당구장 실물 쇼츠(U12-R02) 9:16 자막/음성/리액션/리타임 품질 실물 확인', status: 'PENDING_HUMAN_CHECK' },`
- L102 — `{ id: 'L2-03', group: 'L2', title: '규격서 이식 결과(U12-R03)의 창작 의도 부합성 및 NEEDS_HUMAN_PICK 수용성 확인', status: 'PENDING_HUMAN_CHECK' },`
- L103 — `{ id: 'L2-04', group: 'L2', title: '"다음 실제 MV·쇼츠 편집을 이 앱으로 끝까지 진행할 수 있는가?" 최종 Go/No-Go 서명', status: 'PENDING_HUMAN_CHECK' },`
- L153 — `name: '장기 타임라인 안정성',`
- L161 — `name: '성능·동시 부하 천장',`
- L169 — `name: '크래시/손상/이관 복구',`
- L177 — `name: '오프라인 이식성',`
- L185 — `name: '규칙/규격서 교차 작품 일반화',`
- L193 — `name: '실편집 기능 완결성',`
- L201 — `name: '회귀 100% 무결성',`
- L209 — `name: '실사용 완료 서명',`

#### `src/lib/editor/hostPlatform.ts` (1개 라인)

- L77 — `return hostOs === 'macos' ? 'CAMetalLayer' : '분리 미리보기 표면';`

#### `src/lib/editor/u07Runner.ts` (4개 라인)

- L114 — `cb.onStatus('U07b 자동 하네스: 10종 키/마우스 대조 (KP-01~KP-10) 시작...');`
- L276 — `ˋU07b parity_and_ux20 완료 (ok=${coreReport.ok && mvX4LiveOk && shortsBlkOk}, machine=${machineTag})ˋ,`
- L386 — `cb.onStatus(ˋU07b 부하 계측: ${runLabel} 실행 중...ˋ);`
- L565 — `cb.onStatus(ˋU07b 400/500컷 부하 계측 완료 (machine=${machineTag})ˋ);`

## 6. 날짜·숫자·타임코드 표기

| 위치 | 현재 표기 | 문제/제안 |
| --- | --- | --- |
| `src/lib/editor/timelineMath.ts:22-32` `formatTimecode` | `HH:MM:SS:FF`, 시간 2자리 zero-pad, `Math.round(fpsToFloat(fps))`로 정수 FPS 간주, 항상 NDF, 음수는 0으로 클램프 | 23.976/29.97 같은 비정수 FPS를 24/30으로 반올림해 실제 시간과 드리프트. 드롭프레임/NDF 정책, 100시간 이상 자릿수, 소수 FPS 처리 결정 필요. 표시용 타임코드와 내부 프레임 번호 분리 권장. |
| `ViewerPanel.svelte:82-86` | `F:{padStart(5)}` 원시 프레임 + `formatTimecode` + `fpsToFloat(...).toFixed(den===1?0:2)` | 소수점이 항상 `.`(로케일 무시), 29.97 표시와 `formatTimecode`의 30fps 계산이 불일치. 프레임/타임코드에 `dir="ltr"` 격리 필요. |
| `ViewerPanel.svelte:87-91` | `I:{num} / O:{num}` | 프레임 단위/범위 표기가 `f` 접미사와 혼용. `aria-valuetext`·로컬라이즈된 단위 필요. |
| `App.svelte:189` | `new Date(stored.value.savedAt).toLocaleString('ko-KR')` | 로케일 `ko-KR` 하드코딩, 옵션 미지정으로 브라우저마다 표시 형식이 달라짐, 시간대 표시 없음. `Intl.DateTimeFormat(locale, options)` + `<time datetime>` 권장. 저장값 `savedAt`은 ISO UTC(`App.svelte:76`). |
| `MediaBin.svelte:218` | `formatTimecode(asset.duration.num, fps)` | 위 타임코드 이슈 공유. 자산 길이 라벨에 단위/접근 이름 보완 필요. |
| `TimelineDom.svelte:600` | 눈금자 틱 `formatTimecode(f, fps)` | 위 타임코드 이슈 공유. 타임라인은 RTL에서도 LTR 시간축으로 고정 필요. |
| `EditorShell.svelte:1412` | 오프라인 카드에 `현재 {formatTimecode(0, {num:30,den:1})}` | 하드코딩 30fps·0프레임 표시. 프로젝트/로케일 무관한 placeholder 성격. |
| `CandidateReviewPanel.svelte`, `ConflictModal.svelte`, `InspectorPanel.svelte`, `TimelineDom.svelte`, `ShortsMixPanel.svelte` | `[start,end)`, `@{n}f`, `{n}f`, `..{n}f`, `<=3f`, `+{n}f`, `0f`, `diff=`, `rev=`, `audit:`, `state_hash=` | ASCII 반열린 구간/단위가 로케일·RTL과 무관하게 하드코딩. 숫자 천단위 구분 없음. 기술 토큰/구간은 `<bdi dir="ltr">` 또는 CSS `unicode-bidi: isolate`로 격리 필요. |
| `EditorShell.svelte:384` | `core=${resp.engine_core_ms.toFixed(2)}ms` | 소수점 `.` 고정, 단위 공백 없음. |
| `ShortsMixPanel.svelte:369` | `(draft.gainMilliDb / 1000).toFixed(1)} dB` | 소수점 `.` 고정, 값/단위 표기 로케일화 필요. |
| `HumanCheckDrawer.svelte:115` | `scale=${rep.scale_factor.toFixed(2)}` | 소수점 `.` 고정. |
| `ExportModal.svelte:162`, 결과 그리드 | `elapsed_ms`/`ms`, `String(boolean)`로 `true`/`false` 노출, snake_case 필드명 그대로 표시 | 개발자용 키 이름·불리언 문자열이 UI에 그대로 노출. 사용자용 라벨/로컬라이즈된 예/아니오 필요. |
| `app.css:1` | `toLocaleString` 외 숫자 포맷 없음 | 개수/카운트/배지 숫자는 `Intl.NumberFormat(locale)` 일관 적용 제안. |

## 7. RTL 고려 사항

- **문서 방향 없음:** `index.html:2`에 `dir` 속성이 없고, `src/` 전체에 `dir=`/`direction:` 사용이 없다. RTL 로케일을 추가하면 문서 기본 방향이 LTR로 남거나, 브라우저 기본에 맡겨 컴포넌트별로 깨질 수 있다.
- **물리 CSS 남용:** `left`/`right` 절대 위치(`TimelineDom.svelte` 눈금자·클립·오버레이·플레이헤드), `border-right`(MediaBin)/`border-left`(Inspector), `margin-left`(예: CandidateReviewPanel `.status-tag`, `.inline-btn`), `text-align: left`(KeymapSettingsModal 테이블, CandidateReviewPanel 테이블 등), `transform: translateX(-50%)`(마커 핀), `grid-template-columns: 280px 1fr 310px`(EditorShell `.upper-row`), `padding: 28px 64px 52px`(app.css) 등이 모두 물리 방향이다. 논리 속성(`margin-inline`, `border-inline`, `inset-inline-start`, `text-align: start`)으로 바꾸지 않으면 RTL에서 패널 테두리/정렬/아이콘이 어색해진다.
- **타임라인 시간축:** 타임라인은 시간 진행 방향이 있는 UI이므로 RTL에서도 왼쪽→오른쪽(LTR)으로 고정하는 것이 일반적이다. 현재는 문서 방향을 상속하며 `overflow-x: hidden` + 수동 `scrollPx` 휠 스크롤(`TimelineDom.svelte:404-441`)이라 RTL에서 스크롤/좌표 해석이 달라질 수 있다. 타임라인·타임코드·프레임 범위에는 명시적 `dir="ltr"`이 필요하다.
- **방향성 문자/아이콘:** `← 에디터로`(`App.svelte:146`), `↗`(`App.svelte:194`), `|◀ 컷 (↑)`, `-1f (←)`, `+1f (→)`, `컷 ▶| (↓)`(`ViewerPanel.svelte:154-181`), `Zoom -/+`, 키 배지의 `←/→/↑/↓/⌫`(`keymap.ts:63-86`)가 방향을 하드코딩한다. RTL에서는 미러링/의미 보존 정책을 정해야 한다(키 이름 화살표는 물리 키 방향이라 유지, 내비게이션 화살표는 미러링 등).
- **혼합 문자열 격리:** `rev=`, `state_hash`, `[start,end)`, `<=3f`, 파일 경로, `Cmd+`, `U10`, `H-01` 같은 LTR 토큰이 한국어 문장 안에 섞인다. RTL 문단에서 순서가 뒤집히지 않도록 `<bdi>`/`dir="ltr"` 격리가 필요하다. 반대로 사용자 입력(`App.svelte:187` 메모 textarea, `InspectorPanel.svelte:337-343` 자막 textarea, `HumanCheckDrawer.svelte:405-409` 메모, `MediaBin.svelte:171-175` 검색, `MediaBin.svelte:269-274` 재연결 경로)에는 `dir="auto"`가 없다.
- **번역 문자열 길이/고정 폭:** 상태 배너 `white-space: nowrap; text-overflow: ellipsis`(`EditorShell.svelte:1470-1475`), intent pill `max-width: 420px`(`CandidateReviewPanel.svelte:484-488`), 트랙 헤더 190px 고정(`TimelineDom.svelte:1033`), 280/310px 패널 폭, 10~11px 버튼은 영어/독일어 등으로 번역 시 잘림 위험이 크다. RTL뿐 아니라 일반 i18n에서도 유연한 폭/줄바꿈이 필요하다.
- **표/폼 방향:** `KeymapSettingsModal` 테이블 `text-align: left`(`KeymapSettingsModal.svelte:291-295`), `CandidateReviewPanel` 기준안 표 `text-align: left`(`CandidateReviewPanel.svelte:716-718`), `HumanCheckDrawer` L2 표 `text-align: left`(`HumanCheckDrawer.svelte:558-562`) 등은 RTL에서 start 정렬이 필요하다.

## 8. 우선순위별 개선 제안 (코드 수정 없이 제안)

### P0 — 키보드/스크린리더 기본 사용성

1. **전역 단축키와 네이티브 컨트롤 충돌 제거 — 구현 완료(사람 확인 대기: 실사용감):** 순수 함수 `shouldDeferShortcutToInteractiveTarget`(`src/lib/editor/shortcutFocusGuard.ts`)과 Vitest 단위 테스트로 `BUTTON`/`A`/`INPUT`/`TEXTAREA`/`SELECT`/`SUMMARY`/contenteditable 및 `role="button"`·`link`·`checkbox`·`slider` 등 상호작용 요소에 포커스가 있을 때 Space/Enter를 전역 단축키가 가로채지 않게 했다. 타임라인 뷰포트·일반 영역에서는 기존 Space 재생 등 전역 단축키가 그대로 동작한다. 모달이 열려 있으면 배경 단축키를 차단한다. 키맵에 있던 ACT-14/15/16은 `executeAction`에 연결 완료했고(구현 완료 · 사람 확인 대기: 실사용감), 소스 에셋 선택 컨트롤과 순수 인텐트 조립(`src/lib/editor/sourceEditIntents.ts`)을 사용한다. 자막 확정은 `Cmd/Ctrl+Enter`를 실제 `UpdateSubtitle` 저장에 연결하고 힌트 문구를 일치시켰다(`InspectorPanel.svelte`). 실제 키보드·스크린리더 조작감은 사람 확인 대기다.
2. **타임라인 키보드 조작성 확보 — 구현 완료(사람 확인 대기: 실사용감):** 클립은 타임라인 뷰포트 포커스에서 방향키(좌/우 같은 트랙 이웃, 상/하 시간 겹침 클립)·Home/End 선택 이동과 roving `tabindex`, `aria-label`(이름·트랙·시작·길이), `aria-pressed`를 제공하고 Enter/Space로 선택한다. 순수 이동 판정은 `src/lib/editor/timelineKeyboardNav.ts`와 Vitest 단위 테스트로 분리했다. 트랙 헤더는 `tabindex=0`+`aria-label`/`aria-pressed`+Enter/Space, 눈금자 slider는 `tabindex=0`+`aria-label`/`aria-valuetext`+Arrow/Page/Home/End를 지원한다. 남은 선택 보강: 마커 핀 `aria-label`, 클립 에지/롤 핸들 직접 키보드 조작(현재 ACT-19~22로 간접 대체), 면도날 임의 위치 분할, 실제 스크린리더·키보드 실조작 확인.
3. **모달 접근성 일괄 보강 — 구현 완료(사람 확인 대기: 실사용감):** 공통 `src/lib/editor/modalA11y.ts`(순수 포커스 가능 요소 수집 + Svelte 액션)를 Export/Keymap/HumanCheck/Conflict 모달에 적용했다. `aria-labelledby`, 열 때 초기 포커스, Tab/Shift+Tab 트랩, 모든 모달의 Esc 닫기, 닫힐 때 열기 전 포커스 복원, 모달 열림 중 `EditorShell` 배경 단축키 차단을 구현했다. 남은 선택 보강(별도 항목): 키맵 "변경" 시 캡처 입력 자동 포커스, HumanCheck 탭 `tablist/tab/tabpanel`+`aria-selected`, A/B/토글 `aria-pressed`/`aria-expanded`.
4. **포커스 링 일관화 — 구현 완료(사람 확인 대기: 실사용감):** `src/app.css`에 전역 `:focus-visible` 2px outline + offset을 추가하고(라이트 `var(--green)`, 다크 `.editor-root` 밝은 링), `textarea:focus-visible`와 `.tl-viewport:focus-visible`에 자체 링을 보정했다. 다크/라이트 양쪽 실제 가시성은 사람 확인 대기다.
5. **확대/좁은 화면 대응 — 구현 완료(사람 확인 대기: 실사용감):** `index.html`의 viewport에서 `maximum-scale=1, user-scalable=no`를 제거해 핀치 확대를 허용했다. `EditorShell.svelte`에 `@media (max-width: 1100px)`를 추가해 900×700 같은 작은 데스크톱 창에서는 3열 작업 영역(200px / 가변 / 240px)과 타임라인을 첫 화면에 유지하고, `@media (max-width: 720px)`에서만 편집기 높이를 자동으로 늘리고(`100%`/`min-height:100vh`, 세로 스크롤 허용) 소스함·뷰어·인스펙터를 세로로 스택한다. 좁은 화면의 하단 상태·편집 도구는 `EditorStatusBar.svelte`에서 2단으로 재배치하고 타임라인은 최소 높이(320px, 뷰포트 240px)와 기존 가로 스크롤을 유지한다. 데스크톱 3열 레이아웃과 기존 CSS 변수·클래스는 변경하지 않았다. 실제 모바일/좁은 창에서의 스크롤·확대·터치 조작감은 사람 확인 대기다. (H-02 실창 확인과 별개)

### P1 — 대비·i18n·표기 체계

6. **대비 보정:** 라이트 테마 `.eyebrow`, `.save-status`, `.timestamp`, `.footnote`, `.info-span`, `placeholder`, `--muted`/`.life-status`를 4.5:1 이상으로 조정하고, 다크 테마의 `#64748b` 소형 텍스트(트랙 종류/해시/빈 상태/뮤트 노트)를 밝히거나 크기를 키운다. disabled opacity는 색 토큰으로 대체 검토. 마커의 human/verified 구분은 색 외 모양/아이콘/텍스트 배지 추가.
7. **i18n 기반 도입:** 화면·UI 라이브러리의 한국어 문자열을 키 기반 메시지 카탈로그로 추출하고, 로케일 감지·전환과 `<html lang/dir>` 갱신을 추가한다. 날짜는 `Intl.DateTimeFormat(locale, options)`(+`<time datetime>`), 숫자는 `Intl.NumberFormat(locale)`, 시간/용량 단위는 로케일 메시지로 처리한다. 사용자 입력에는 `dir="auto"`, 기술 토큰/타임코드/프레임 범위에는 `dir="ltr"`/`<bdi>`를 적용한다.
8. **타임코드/프레임 표기 정본화:** 비정수 FPS와 드롭프레임/NDF 정책을 정하고 `formatTimecode`를 합리적으로 재설계한다(또는 명시적 NDF 정책 문서화). 원시 프레임(`F:`)과 타임코드를 구분하고, 100시간 이상/음수/프레임 범위 표기 규칙을 통일한다.
9. **RTL 대응:** 문서/컴포넌트 `dir` 전략을 정하고, 타임라인·타임코드·키 배지·표는 LTR/논리 속성 정책을 적용한다. 물리 `left/right`를 논리 속성으로 전환하고 방향성 아이콘 미러링 정책을 정한다. 번역 문자열 잘림을 막기 위해 고정 폭/nowrap을 점검한다.

### P2 — 구조·발견성·검증

10. **비동기 알림과 의미 구조:** `statusBanner` 및 각 상태 메시지에 `role="status"`/`aria-live="polite"`(오류는 alert)를 적용하고, Viewer/Timeline/MediaBin/Inspector/CandidateReview 섹션에 접근 가능한 이름/헤딩을 부여한다. 프리뷰 `alt`를 동적 타임코드 포함 또는 장식 처리로 정리하고, 오버레이 요약(`aria-hidden`)의 텍스트 대안을 제공한다.
11. **단축키 발견성/도움말:** 전체 단축키 목록을 여는 명시적 도움말(`?` 등)과 툴바 상태를 제공하고, 모달/드로어 트리거에 `aria-haspopup`/`aria-expanded`를 연결한다.
12. **자동/수동 검증 추가:** axe 등 정적 접근성 검사(가능하면 CI), 키보드만으로 주요 시나리오(클립 선택→분할→트림→후보 적용→출력) 통과 체크리스트, 스크린리더(NVDA/VoiceOver) 실측, 200% 확대/모바일 폭, RTL 의사 로케일 렌더 확인. 이 감사에서는 모두 미확인이다.

## 9. 미확인 항목

- 실제 스크린리더(VoiceOver/NVDA) 읽기 순서·접근 이름·라이브 알림 동작.
- 실제 브라우저(특히 macOS WKWebView, Windows WebView2, Linux WebKitGTK)의 기본 포커스 링 가시성과 키보드 Space/Enter 동작.
- 반투명 오버레이/그라디언트/이미지 위 실제 색 대비와 색각 이상 시뮬레이션.
- 200% 확대, 모바일/좁은 창, 다해상도에서 레이아웃 잘림.
- 각 OS IME(한글 조합·고스트 키) 실동작.
- RTL 의사 로케일(예: 아랍어)에서의 실제 레이아웃/타임라인/혼합 문자열 렌더링.
- `scripts/keymap/presets/resolve.json`과 런타임 `keymapPresets.ts`의 ACT-16 정본 일치 여부(문서상 불일치 기록만 확인).
