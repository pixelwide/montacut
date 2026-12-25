# 몬타컷 L67 다국어 출시 준비 인수 (아스트라72차)

- 작업 위치: `~/montacut-publish` / 증거 `evidence/astra72-l67/**`
- 작성자: `pixelwide` / 기준 HEAD `8e6712a` (main 최신, 변경분은 아직 커밋 전)
- 범위: 기존 i18n(ko/en)에 일본어 추가, 기기 언어 자동 감지, 첫 실행 선택 화면 3개 언어, 핵심 편집 흐름(상단 도구모음·워크플로 리본·하단 상태바)·출력·설정(키맵/파일관리/프록시)·단축키 도움말·시작(/reference) 3개 언어화. 신규 모듈·검사기 프로토타입 없음.
- 미추적 기존 산출 3건(`evidence/wedding-w5/run/`, `evidence/wedding-w66/run/`, `scripts/fix-waveform-import/waveform-evidence.json`)은 이전 차수 산출로 이번 커밋에서 제외.

## 1. 항목별 판정 — 앱 내부

| # | 항목 | 판정 | 실측 근거 |
|---:|---|---|---|
| A1 | 첫 실행 언어 선택(ko/en/ja) | **PASS** | `verification.json.firstRun.options` 3개, `start-language-select.png` |
| A2 | 기기 언어 자동 감지(ko/en/ja) | **PASS** | `verification.json.detection`: ko-KR→ko, en-US→en, ja-JP→ja, `docLang` 일치, 감지 문구 표시, `screen.visible=true`·감지된 옵션 표시·overflow 0, `start-language-select-ja-detected.png` |
| A3 | 설정 변경(우상단 토글 3개 언어 순환) | **PASS** | ko→en→ja→ko 전환 시 `stored`/`docLang`/`data-language` 일치, 언어별 `editor-*.png` |
| A4 | 재실행 유지(저장 언어 복원) | **PASS** | `persistence.en/ja`: reload 후 첫 실행 화면 미표시, `stored=en/ja`, `docLang=en/ja` |
| A5 | 시작 화면(`/reference`) 번역 | **PASS** | `verification.json.reference`: ko/en/ja 모두 오버플로 0, en/ja 한글 0(ja는 가나만), `reference-*.png` |
| A6 | 핵심 편집 흐름(도구모음·리본·상태바) 번역 | **PASS** | 3개 언어 `toolbar`/`ribbon`/`statusbar`: en/ja 한글 0, 잘림 0, 가로 오버플로 0 (`editor-*.png`) |
| A7 | 출력 모달 번역 | **PASS** | `ExportModal` ja 사전 추가, `summarizeExportChecks` ja, 3개 언어 `exportModal`: en/ja 한글 0, 잘림/오버플로 0 (`export-*.png`) |
| A8 | 설정(키맵·파일관리·프록시) 번역 | **PASS** | 3개 언어 `keymapModal`/`storageModal`/`proxyModal`: en/ja 한글 0, 잘림/오버플로 0 (`settings-*.png`) |
| A9 | 단축키 도움말 번역 | **PASS** | 40개 동작 `labelJa`+설명·그룹 ja, 3개 언어 `shortcutHelp`: en/ja 한글 0, 잘림/오버플로 0 (`shortcut-help-*.png`) |
| A10 | 긴 문자열 잘림 | **PASS(측정 범위)** | `verification.json.summary.scopes.*.clipped=[]`(숨김 텍스트 `sr-only` 제외, 원본 목록에도 명시), `overflow=false`; 프록시 모달 가로 오버플로는 CSS `min-width:0`/`overflow-wrap`로 수정 |
| A11 | 편집 보조 패널 전체 번역(MediaBin·Inspector·Timeline·Viewer·후보검토·사람확인·보드·열기 대화상자) | **FAIL(출시 차단)** | 이번 최소 인수 범위 밖. 해당 패널에 한국어 하드코딩이 남아 있어 en/ja에서 일부 한국어가 보임 |

## 2. 항목별 판정 — 스토어/배포 리스팅

| # | 항목 | 판정 | 실측 근거 |
|---:|---|---|---|
| S1 | 저장소 내 리스팅 메타데이터 다국어 | **PASS** | `docs/store-listing.json`: ko/en/ja `title`·`shortDescription`·`fullDescription`·`releaseNotes` 모두 존재, JSON 파싱 확인 |
| S2 | 지원 범위와 리스팅 문구 일치 | **PASS** | `supportedUiLanguages: ["ko","en","ja"]`, 첫 실행 감지·선택·토글 설명이 실제 동작과 일치. 전체 패널 번역 전이므로 설명 문구를 "core editing UI"로 명시해 범위 일치 |
| S3 | README 다국어 지원 안내 | **PASS** | README에 `## Languages` 추가(ko/en/ja 지원, 첫 실행 감지·선택, 리스팅 파일 링크) |
| S4 | 릴리스 노트 다국어 | **PASS** | `docs/store-listing.json` `channels.macos.releaseNotes` ko/en/ja |
| S5 | 실제 스토어 채널/제출 패킷 연결 | **PENDING** | `release.yaml` 없음, 스토어 콘솔 등록·제출 패킷·실기기 스토어 표시는 별도 작업 |

## 3. 출시 차단 목록

1. **편집 보조 패널 미번역(치명, 앱 내부)**: `MediaBin.svelte`, `InspectorPanel.svelte`, `TimelineDom.svelte`, `ViewerPanel.svelte`, `CandidateReviewPanel.svelte`, `HumanCheckDrawer.svelte`, `WorkflowBoard.svelte`, `WeddingBoard.svelte`, `ProjectOpenDialog.svelte`, `AudioAlignModal.svelte`, `ConflictModal.svelte` 등은 여전히 한국어 하드코딩. en/ja 사용 시 편집 화면 일부가 한국어로 보임.
2. **스토어 채널 메타데이터 미연결(PENDING)**: `release.yaml` 및 실제 스토어 제출 패킷/콘솔 입력은 미작성.
3. (참고) macOS 데스크톱 앱 번들(`dist/mac`)은 이번 웹 빌드 변경분을 포함해 재패키징 필요.

## 4. 변경 파일

- i18n 코어: `src/lib/i18n.ts`, `src/lib/i18n.test.ts`, `src/components/LanguageSelect.svelte`, `src/components/LanguageToggleButton.svelte`, `src/App.svelte`
- 편집/출력/설정/도움말: `src/components/editor/EditorShell.svelte`, `EditorStatusBar.svelte`, `WorkflowRibbon.svelte`, `ExportModal.svelte`, `KeymapSettingsModal.svelte`, `StorageSettingsModal.svelte`, `ProxySettingsModal.svelte`, `ShortcutHelpOverlay.svelte`, `src/lib/editor/shortcutHelp.ts`, `keymapPresets.ts`, `u08Export.ts`
- 프록시/비율: `src/modules/proxy-status-icon-ui.mjs`, `src/modules/monta-auto-proxy-settings.mjs`, `src/modules/monta-aspect-ratio-icon-popup-ui-prep.mjs`
- 리스팅/문서: `docs/store-listing.json`, `README.md`
- 계약 테스트 갱신: `tests/p13-language-integrate-neon.test.mjs`, `tests/p14-export-modal-neon.test.mjs`

## 5. 전수 테스트·검사

- `npm run check`: 0 errors (17 warnings, 기존) — 원시 로그 `evidence/astra72-l67/check.log`
- `npm test`: gate selfcheck PASS, vitest 28 files / 180 tests PASS, node 7002 tests PASS — 원시 로그 `evidence/astra72-l67/test-results.log`
- `npm run build:web`: PASS — 원시 로그 `evidence/astra72-l67/build.log`
- 실앱 증거: `evidence/astra72-l67/verification.json`(스크린샷 목록 23개, `summary.scopes`에 언어별·화면별 한글/가나/오버플로/잘림(sr-only 제외) 기록), 스크린샷 23장, 4.9MB

## 6. GPT 본검수 (Luna·Sol, read-only, GLM/Z.AI 미사용)

| 검수자 | 판정 | 미해결 중요 | 요지 |
|---|---|---:|---|
| Luna `gpt-6-luna` | 조건부 PASS | 1건(보조 패널 미번역) | 첫 실행·감지·전환·유지 PASS, 핵심 화면 측정 범위 PASS, 리스팅·테스트·최소 수정 조건부 PASS. 전체 편집 UI 기준 출시는 보완 필요 |
| Sol `gpt-6-sol` | 보완 필요(핵심 범위 PASS) | 치명 1건(보조 패널) + 중요 2건(채널/제출, 네이티브 재패키징·기기 검증) | 언어 동작·핵심 화면·검증 로그·최소 수정 PASS, 리스팅 초안 PASS, 스토어 채널 PENDING |

- 원문: `evidence/astra72-l67/gpt-review/luna-review.log`, `sol-review.log`.
- 결론: 이번 최소 인수 범위(핵심 화면 3개 언어 + 리스팅 초안)는 증거·검수 확보. 전체 앱 다국어 출시 게이트는 보조 패널 번역·스토어 채널 연결·네이티브 재패키징 후 통과 가능.
