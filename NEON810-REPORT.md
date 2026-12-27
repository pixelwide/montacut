# NEON810 공통 BLOCKED 중요 3건 수정 REPORT

- 기준: 원격 `origin/main` `facb791` (착수 시점 확인, FX03 통합 커밋은 main에 미반영 상태)
- 작업 위치: 격리 worktree `~/cb-work/monta-neon810-fixes` (main 병합·push 없음)
- 범위: 편집 화면 공통 BLOCKED 중요 3건만 최소 수정. 신규 모듈 파일 추가 없음(기존 `mediaPreview.ts`·`timelineKeyboardNav.ts`·`u08Export.ts` 확장). PT02·화면분할·MV 제작 파일·`desktop/src/decoder.rs` 미수정.
- 작성자: pixelwide

## 차단 1 — 편집 화면 전역 원시 내부 ID 노출 해소

- 변경 파일:
  - `src/lib/editor/mediaPreview.ts` (표시명 파생: 파일명 기준, 누락 시 순번 폴백, 중복 시 `(2)` 등 고유화)
  - `src/components/editor/InspectorPanel.svelte` (클립/트랙/자산/교체 소스/자막/비트/보컬 앵커/비트 펀치 계획/분석 오디오 선택 표시명화)
  - `src/components/editor/TimelineDom.svelte` (클립 라벨·페이드 핸들 접근성 라벨·잠금 이동 안내·클립 접근성 라벨·비트/앵커/반전점/사용자 마커 툴팁 표시명화)
  - `src/components/editor/EditorStatusBar.svelte` (선택 클립 요약 표시명화)
  - `src/components/editor/MediaBin.svelte` (소스 메타행·미리보기 메타·대상 클립 안내·검색 안내 표시명화, 메타행의 원시 해시 표기 제거)
  - `src/components/editor/EditorShell.svelte` (상단 소스 드롭다운·프로젝트 표시명·재연결/진단/드롭 상태 안내·출력 모달 전달값 표시명화)
  - `src/components/editor/ExportModal.svelte` (헤더 프로젝트 표시명, 진단 대상·자산 표시명)
  - `src/components/editor/ShortsMixPanel.svelte` (쇼츠 클립 표시명)
  - `src/components/editor/ConflictModal.svelte` (진단 대상 소재·충돌 잠금 표시명)
  - `src/components/editor/ProxySettingsModal.svelte` (프록시 자산 목록 표시명)
  - `src/components/editor/AudioAlignModal.svelte` (사운드 정렬 배치/미배치 클립 표시명)
  - `src/components/editor/MultiMouseOverlay.svelte` (다중 마우스 동작 라벨의 클립 표시명)
  - `src/components/editor/CandidateReviewPanel.svelte` (후보 브런치·묶음·잠금 표시명)
  - `src/components/editor/AiLiveOverlay.svelte` (실시간 AI 작업 클립 표시명)
  - `src/components/editor/WeddingBoard.svelte` (웨딩 자막·폴백 후보·슬롯 표시명)
  - `src/components/editor/WorkflowBoard.svelte` (워크플로우 슬롯 표시명)
  - `src/lib/editor/u08Export.ts` (진단 대상 라벨에 표시명 콜백 지원)
  - `src/lib/editor/timelineKeyboardNav.ts` (클립 접근성 라벨에 표시명 라벨 지원)
  - `src/lib/editor/audioAlign.ts` (충돌 안내·정렬 요약 상태 문구에 표시명 콜백 지원)
  - `src/lib/editor/sourceEditIntents.ts` (소스 길이 미상 오류 문구의 자산 표시명화)
- 해소 증거:
  - 캡처: `evidence/neon810/01-initial-1920x1080.png`, `03-clip-selected-1920x1080.png`, `04-inspector-tabs-clip-crop.png`, `05-beat-selected-1920x1080.png`, `07-export-modal-1920x1080.png`, `08-small-1024x768-ko.png`, `09-en-1920x1080.png`, `09-ja-1920x1080.png`, `10-en-1024x768.png`, `10-ja-1024x768.png`
  - 실앱 1920×1080 검증 `evidence/neon810/verification.json`: 초기·클립 선택·비트 선택·출력 모달·영어·일본어 상태 모두 내부 ID 노출 0건(`noIdLeaks: true`), 타임라인 클립 라벨 중복 없음(`clipLabelsUnique: true`), 상단 소스 옵션 ID 미노출(`sourceOptionsNoId: true`)
  - 검증 스크립트: `evidence/neon810/verify.mjs`

## 차단 2 — 타임라인 눈금자 시간코드·비트선 직접 겹침 해소

- 변경 파일: `src/components/editor/TimelineDom.svelte`
  - 눈금자 행 높이 46px→62px, 시간코드(`.tick`) 상단 2px·행간 11px, 비트선(`.vis-beat-tick`)을 별도 하단 레인(상단 17px, 높이 9px)으로 분리, 마커 핀·일시정지 밴드 30px 하향.
  - 마커 핀/구간 선택 레이어는 유지하고 비트·에너지 레이어는 `pointer-events: none` 유지.
- 해소 증거:
  - 캡처: `evidence/neon810/02-ruler-crop.png` (시간코드 행과 비트선 행 분리 판독), `01-initial-1920x1080.png`, `06-range-selected-1920x1080.png`
  - `evidence/neon810/verification.json`: 시간코드·비트선 교차 0건(`tickBeatOverlaps: 0`), 세로 간격 4px(`verticalGapPx: 4`), `rulerSeparated: true`, 범위 선택/해제 성공(`rangeSelected: true`, `rangeCleared: true`), 범위 선택 후 비트 마커 클릭 성공(`markerClickAfterRange: true`)

## 차단 3 — 1920×1080 인스펙터 핵심 탭 라벨 말줄임 해소

- 변경 파일: `src/components/editor/InspectorPanel.svelte`
  - 5개 탭을 고정 균등 5열 + 말줄임 대신 내용 폭 기반 flex(`min-width: max-content`)로 변경, 탭 아이콘 숨김으로 라벨 폭 확보, `overflow: hidden`/`ellipsis` 제거.
  - 탭 라벨 한국어/영어/일본어 유지, 1100px 이하 소형 창에서 폰트·패딩 축소.
- 해소 증거:
  - 캡처: `evidence/neon810/04-inspector-tabs-clip-crop.png`, `08-small-1024x768-ko.png`, `09-en-1920x1080.png`, `09-ja-1920x1080.png`, `10-en-1024x768.png`, `10-ja-1024x768.png`
  - `evidence/neon810/verification.json`: 1920×1080 및 1024×768 × ko/en/ja 총 30개 탭 측정에서 잘림 0건(`tabsAllVisible: true`, `tabsClippedCount: 0`), 탭 클릭 전환 전부 성공(`tabClickAllOk: true`), 키보드 Tab 이동·Space 활성화 성공(`tabKeyboardMove: true`, `tabKeyboardActivate: true`)

## 검증 결과

- `npm run check`: 오류 0건(기존 경고 20건) — `evidence/neon810/check.log`
- `npm run build:web`: 성공 — `evidence/neon810/build-web.log`
- Vitest: 29 files / 191 tests 통과 — `evidence/neon810/vitest.log`
- Node 전수 테스트: 7,051/7,051 통과 — `evidence/neon810/node-tests.log`
- 스크립트 테스트: 6,796/6,796 통과 — `evidence/neon810/script-tests.log`
- `npm run gate:selfcheck`: PASS — `evidence/neon810/gate-selfcheck.log`
- 실앱 1920×1080 검증: `evidence/neon810/verification.json` `allPassed: true` (dist/web 인덱스 해시·실행 바이너리 해시 기록)
- 실제 데스크톱 GUI 창 기동·1920×1080 리사이즈 확인: `evidence/neon810/gui-window.txt` (맥2 콘솔 잠금 상태라 OS 창 픽셀 캡처는 불가하여, 동일 데스크톱 바이너리의 실앱 서버 UI를 1920×1080으로 캡처)
- 민감정보 스캔: 변경 31파일 0건 — `evidence/neon810/sensitive-scan.txt`
- 내부 ID 값 자체는 본 REPORT와 검증 로그에 기재하지 않음.

## GPT Luna·Sol 분리 검수 (맥2 직접 실행)

- 1차 검수에서 지적된 사항 반영: 미디어 패널 메타행 해시 표기 제거, 신규 모듈 파일 제거(기존 `mediaPreview.ts`로 통합), 탭 클릭·키보드 상호작용 및 빌드 해시 실앱 검증 추가, 본 REPORT 작성.
- 재검수 로그: `evidence/neon810/review-luna.log`, `evidence/neon810/review-sol.log`
