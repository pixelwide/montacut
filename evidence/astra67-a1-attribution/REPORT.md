# 몬타컷 A167 A1 Aspect Profile 귀속·A2 해제 판정 (아스트라67차)

- 작업 위치: `~/cb-work/monta-astra67-a1-attribution`
- 작성 기준: 2026-12-26 05:56 KST (40분 상한 내)
- 작성자: `pixelwide`
- 기준 HEAD: `7aeff81f6d5ca5b7cbb23ab89b451e98a9e13b27` = `origin/main`
- 검증 번들: `~/montacut-publish/dist/mac/Montacut.app` · binary SHA-256 `d53a6a93cdc04a49b7b4d92e9b20f4512361a3e5520c31a4e771374f83263b8f` · dist index SHA-256 `2d0127cd5e6254f864fa464e48f9e2a6f45e9c7483fb91c638d13e8e5fc1c559`
- 범위: 기존 구현 귀속·실앱 확인·기존 편집 회귀·A2 해제 판정·다국어 상태 분리. **제품 소스 변경 0, 신규 모듈 0, A2~A4 구현 0.** 증거 수집용 기존 번들·fixture·Chrome/CDP 흐름 재사용(합성 fixture만 사용, 비밀·개인정보 0).

## 0. 판정 요약

| 항목 | 판정 | 요지 |
|---|---|---|
| A1 귀속 | **A1a 연결 완료 / A1b 미연결** | A1a(화면비 팝업→시퀀스 포맷 저장·미리보기·출력)는 main에 연결되어 실앱 확인 완료. A1b(`monta-project-canvas-resize-reframe-ui-prep.mjs`)는 순수 모듈·테스트·문서만 있고 본체 UI/저장/출력 미연결 |
| 비율별 실앱 | **PASS 6/6** | 16:9·9:16·1:1·4:5·21:9·2.39:1 모두 실제 UI 팝업 선택→시퀀스 저장→미리보기 프레임→출력 모달 기본값 확인. 1:1·4:5는 실제 MP4 출력·디코딩까지 PASS, 4:5는 저장·재시작 재개까지 PASS |
| 기존 편집 회귀 | **PASS** | 기존 18/18 실앱 완주 45,482ms PASS(가져오기→재생→컷→디태치→정렬→마커/멀티마우스→화면비→저장/재개 2회→MP4→JSON 열기). `npm test` Vitest 178/178 + Node 6,999/6,999, `npm run check` 오류 0, A1 관련 단위 31/31 |
| A2(`0d3a8e79`) 해제 | **불가(hold 유지)** | A1b 미연결로 A1 전체 인수 전이며, `0d3a8e79`는 로컬 git 객체 부재·원격 refs에서도 확인되지 않아 A2 귀속·검증 자체가 불가 |
| 앱 내부 언어 | **부분 구현(ko/en)** | 첫 실행 언어 선택·토글·저장·English 출력 모달은 현재 번들 실앱 PASS. 화면비 팝업은 English에서도 한국어 고정(`ViewerPanel.svelte:458 language:'ko'`), 상태 배너 등 한국어 하드코딩 잔존 |
| 스토어 리스팅 | **미준비(PENDING)** | `release.yaml` 없음, 리스팅 문구·이미지·로케일·제출 패킷 없음. `project.yaml`은 web만 desired, ONE store는 관리 문서만 존재 |

## 1. A1 Aspect Profile 귀속표

| 구분 | 커밋 | 파일 | 적용 범위 | 검증 상태 |
|---|---|---|---|---|
| A1a 순수 모듈 | `2c93081` (2026-12-24) | `src/modules/monta-aspect-ratio-icon-popup-ui-prep.mjs`, `tests/monta-aspect-ratio-icon-popup-ui-prep.test.mjs`, `src/index.mjs` | 프리셋 6종(16:9/9:16/1:1/4:5/21:9/2.39:1), 짝수 해상도, 미리보기 프레임, fit/fill/keep-ratio 데이터, 직렬화/스냅샷, AI 레시피 | 단위 테스트 PASS. UI는 비율·해상도·미리보기·출력 기본값 부분만 사용 |
| A1a 기준선 수정 | `a7d5c71` (2026-12-24) | 같은 모듈 | 비율 변경 기준 `base`를 `cur.width`→`max(cur.width, cur.height)`로 수정(GPT 지적) | 회귀 PASS |
| A1a 본체 연결 | `36ad06b` (2026-12-24) | `src/components/editor/ViewerPanel.svelte`, `EditorShell.svelte`, `ExportModal.svelte`; `engine/crates/montacut-core/src/{command,manual,impact,session}.rs` + `tests/sequence_format.rs`; `desktop/src/project_host.rs`; `engine/crates/montacut-media/src/effect_render.rs`; `src/lib/editor/{effectPlan.ts,effectPlan.test.ts,types.ts}`; `src/modules/output-format-settings.mjs`; `tests/aspect-ratio-integration.test.mjs`; `evidence/aspect-p65/**` | 팝업 클릭→`SetSequenceFormat` 커밋→시퀀스 `aspect_ratio/width/height` 저장→미리보기 프레임·스테이지 반영→출력 모달 기본 비율/해상도 연동. 같은 커밋에 p65 배치 계약(`p65-batch-command-contract.mjs`)이 함께 들어가 있어 A1 귀속은 aspect 관련 파일로 한정 | 실앱 6비율 PASS, `aspect-p65` 10/10 PASS |
| A1a 출력 저장 허용목록 수정 | `146dcc2` (2026-12-25) | `src/components/editor/ExportModal.svelte`, `tests/aspect-ratio-integration.test.mjs` | 저장된 출력 비율 허용목록을 3종(`16:9/9:16/1:1`)에서 6종 전체 `ASPECT_PRESETS`로 확장 | 통합 테스트 PASS, 실앱 6비율 출력 모달 PASS |
| A1b 캔버스 리사이즈/리프레임 순수 모듈 | `3941047` (2026-12-19, batch AP) | `src/modules/monta-project-canvas-resize-reframe-ui-prep.mjs`, `tests/monta-project-canvas-resize-reframe-ui-prep.test.mjs`, `docs/modules/monta-project-canvas-resize-reframe-ui-prep.md`, `src/index.mjs` | 캔버스 프리셋·클립 rect 재배치(keep-ratio/fit/fill)·자막/텍스트 안전 여백·undo 직렬화·AI 레시피 | 순수 모듈 테스트 PASS. **본체 컴포넌트 import 0건 → UI/저장/출력 미연결** |
| 관련(별도) 클립 크롭 비율 잠금 | `6fea33f` 추가 / `b72d5d7` 연결 (2026-12-25) | `src/modules/monta-clip-crop-aspect-lock-ui-prep.mjs`, `src/components/editor/ClipCropPanel.svelte`, `tests/monta-clip-crop-aspect-lock-ui-prep.test.mjs` | 클립 크롭 패널의 종횡비 잠금(프로젝트 캔버스 A1과 별개 기능) | 단위·연결 테스트 PASS. A1 프로젝트 캔버스 귀속과 분리 기록 |

- A1a에서 **본체에 실제 연결된 것**: 비율 선택, 프로젝트 시퀀스 해상도/비율 저장·재개, 미리보기 프레임/스테이지, 출력 모달 기본 비율·해상도, 엔진 `SetSequenceFormat` 명령.
- A1a 모듈에 있으나 **본체 UI에 연결되지 않은 것**: 클립별 fit/fill/keep-ratio 선택 UI, `runAspectRecipe` AI 레시피 호출 경로(컴포넌트 사용 0건).
- A1b는 `src/index.mjs` 공개 export와 자체 테스트만 존재하며 `src/components`·`src/lib`에서 import 0건.

## 2. 비율별 실앱 결과

증거: `evidence/ratio-realapp/verification.json` (14/14 checks PASS, 오류 0), 스크린샷 `evidence/ratio-realapp/ratio-*.png`, `export-modal-*.png`, `export-result-*.png`. 기존 번들 단독 실행(`BUNDLE_ONLY`, `--dist-dir` 미사용), 합성 fixture(초기 320×180) 사용.

| 비율 | 기대 해상도(긴 변 320 기준) | 시퀀스 저장 | 미리보기 프레임/스테이지 | 출력 모달 기본값 | 실제 MP4 출력 | 판정 |
|---|---|---|---|---|---|---|
| 16:9 | 320×180 | 320×180 `16:9` | 320×180, `data-frame-aspect=16:9` | `16:9` / 320×180 | 기존 W66·D67 1920×1080 실앱 MP4 PASS 재사용 | **PASS** |
| 9:16 | 180×320 | 180×320 `9:16` | 180×320, `data-frame-aspect=9:16` | `9:16` / 180×320 | 이번 회귀 실앱 180×320 H.264/AAC, SHA `03793745…92721e`, 저장/재개 2회 PASS | **PASS** |
| 1:1 | 320×320 | 320×320 `1:1` | 320×320, `data-frame-aspect=1:1` | `1:1` / 320×320 | 실제 UI 출력 320×320, 24fps, 180f, H.264/AAC 48k stereo, 디코딩 PASS, SHA `4b985182…6354e` | **PASS** |
| 4:5 | 256×320 | 256×320 `4:5` | 256×320, `data-frame-aspect=4:5` | `4:5` / 256×320 | 실제 UI 출력 256×320, 24fps, 180f, H.264/AAC 48k stereo, 디코딩 PASS, SHA `1fff816f…1db635c` | **PASS** |
| 21:9 | 320×138 | 320×138 `21:9` | 320×138, `data-frame-aspect=21:9` | `21:9` / 320×138 | (출력 모달 기본값까지 확인) | **PASS** |
| 2.39:1 | 320×134 | 320×134 `2.39:1` | 320×134, `data-frame-aspect=2.39:1` | `2.39:1` / 320×134 | (출력 모달 기본값까지 확인) | **PASS** |

- 4:5에서 UI 저장→스냅샷 시퀀스 `4:5 / 256×320` 확인, 서버 재시작 후 bootstrap도 `4:5 / 256×320` 복원 PASS.
- 팝업 항목 6종·현재 선택 체크·트리거 타이틀(`화면 비율 · 4:5 (256×320)` 등) 모두 실제 UI에서 확인.
- 기존 9:16 증거(`evidence/aspect-p65` 10/10, `evidence/astra56-main-regression`, `evidence/delivery-d67/bundle-run` 18/18)와 16:9 웨딩 1920×1080 MP4(`evidence/delivery-d67`, `evidence/wedding-w66`)를 재사용했다.
- 실제 MP4 출력 확인 범위: 이번 단위에서 1:1·4:5를 새로 출력했고, 기존 회귀에서 9:16, 기존 웨딩 증거에서 16:9를 확인했다. 21:9·2.39:1은 팝업 선택→시퀀스 저장→미리보기→출력 모달 기본값까지 확인(별도 MP4 출력은 이번 범위 외).
- 화면 캡처는 치수·프레임 비율 기술 검증용이며 디자인/시각 품질 판정은 하지 않는다(Neon 판정 필요 시 별도).

## 3. 기존 편집 회귀 결과

| 검사 | 명령/대상 | 결과 |
|---|---|---|
| 기존 실앱 완주 | `MONTACUT_SOAK_BUNDLE_ONLY=1 node scripts/bundle-e2e-walkthrough.mjs` (현재 HEAD·현재 번들) | **18/18 PASS**, 45,482ms, 가져오기·재생·컷·디태치·정렬·마커·멀티마우스·화면비(9:16)·저장/재개 2회·MP4 180×320·JSON 열기 전부 PASS (`evidence/baseline-walkthrough/verification.json`) |
| A1 관련 단위 | `node --test tests/monta-aspect-ratio-icon-popup-ui-prep.test.mjs tests/aspect-ratio-integration.test.mjs tests/monta-project-canvas-resize-reframe-ui-prep.test.mjs tests/monta-clip-crop-aspect-lock-ui-prep.test.mjs` | **31/31 PASS** |
| 정적 검사 | `npm run check` | **오류 0** (경고 17, 기존 경고) |
| 전체 테스트 | `npm test` | gate:selfcheck PASS, Vitest **178/178**, Node **6,999/6,999**, 실패 0 (`evidence/regression/npm-test.log`) |

- 제품 소스 diff 0(`git status` 기준 기존 미추적 산출 3건 외 변경 없음), `Cargo.lock` 변경 없음.

## 4. A2(`0d3a8e79`) 해제 여부 판정

**판정: 해제 불가 — A2~A4 hold 유지.**

| 근거 | 실측 |
|---|---|
| A1 전체 인수 상태 | A1a는 실앱 6비율·저장/재개·출력까지 확인됐으나, A1b(`monta-project-canvas-resize-reframe-ui-prep.mjs`)가 본체 UI/저장/출력에 미연결. A1a 모듈의 fit/fill/클립별 선택/AI 레시피도 UI 미연결 |
| A2 커밋 객체 | `git cat-file -t 0d3a8e79` 실패(로컬 객체 없음, `evidence/git-facts.txt`). `git ls-remote origin`은 `main`/`gpt/gate-selfcheck`/`perf/monta-import-speed` 3개 브랜치만 존재, `git fsck --no-reflogs --unreachable`에도 없음. 원격의 모든 도달 불가 객체 부재까지 증명한 것은 아님 |
| A2 검증 증거 | `0d3a8e79` diff·테스트·실앱 증거가 없어 A2 내용 자체를 귀속·검증할 수 없음 |

**미충족 조건(해제 전 필요한 것):**
1. A1b `monta-project-canvas-resize-reframe-ui-prep.mjs`의 본체 연결(캔버스 비율 변경 UI·프로젝트 저장/재개·출력 반영)과 그 실앱 증거. (A1a의 fit/fill·클립별 모드·AI 레시피 연결도 A1 범위에 포함하면 함께 필요)
2. A1 인수 확정 기록(누가 어떤 범위를 A1로 인수하는지 — A1a만인지 A1a+A1b인지). A1a만으로 한정하면 이번 비율별 실앱 증거로 A1a 기술 근거는 충족.
3. A2 커밋 `0d3a8e79`의 실제 SHA 확인(저장소에 존재하는 커밋으로 정정 또는 해당 커밋 포함)과 diff·테스트·실앱 증거.

- 보조 판단: A1을 A1a만으로 협의하면 A2 해제의 남은 차단 사유는 `0d3a8e79` 객체 부재 단독이다. 다만 현 지시서의 A1(Aspect Profile)에는 A1b가 포함되어 있으므로 **현 시점 A2 해제 불가**로 판정한다.

## 5. 다국어 출시 준비 상태 (분리 기록)

### 5.1 앱 내부 언어 — 부분 구현(ko/en)

증거: `evidence/i18n-status/i18n-status.json` (현재 HEAD·현재 번들 실앱), `evidence/p13-language-integrate/verification.json`(과거 기준), 소스.

| 항목 | 상태 | 근거 |
|---|---|---|
| 첫 실행 언어 선택(한국어/English) | **PASS** | 현재 번들 실앱에서 `language-select-screen` 표시, 두 선택지 확인 |
| 언어 토글·저장·document.lang | **PASS** | English 선택 시 `montacut.language.v1=en`, `html lang=en`, `EN → 한국어` 토글, 한국어 복귀 시 `ko` |
| 출력 모달 English | **PASS** | English 출력 모달 한글 0건, 비율 옵션 6종 영문 라벨(`16:9 Landscape` 등) |
| 화면비 팝업 English | **미완** | English에서도 팝업 제목 `화면 비율`, 항목 `▭ 16:9 가로` 등 한국어 고정 (`ViewerPanel.svelte:458 buildAspectPopupModel(..., { language: 'ko' })`) |
| 기타 UI 문구 | **미완** | 상태 배너 `로드 완료 · 미리보기 준비됨` 등 한국어 잔존, `InspectorPanel.svelte:586 language:'ko'`, 전면 i18n 카탈로그 없음(문자열 인라인) |
| 종합 | **부분 구현** | ko/en 셸·출력 모달·단축키 도움말은 동작하나 전 화면 다국어 완료 아님. 실 스토어 출시 전 English 잔존 한글 정리 필요 |

### 5.2 스토어 리스팅 — 미준비(PENDING)

| 항목 | 상태 | 근거 |
|---|---|---|
| 채널 선언 | 미준비 | `release.yaml` 없음, `project.yaml`은 `web.desired: true`, `toss/android/ios.desired: false` |
| ONE store 준비 | 문서만 존재 | `docs/onestore-release.md`는 준비 안내만 있고 계정·SDK·서명키·제출 패킷 없음 |
| 리스팅 문구·이미지·로케일 | 미준비 | 저장소에 스토어 리스팅 카피/스크린샷/로케일 산출물 없음 |
| 체크리스트 | 대기 | `docs/RELEASE-CHECKLIST.md` C-03/C-05/C-07/C-09 대기 |
| 종합 | **PENDING** | 앱 내부 언어와 별개로 스토어 리스팅은 아직 착수 전 |

## 6. 완료 증거 위치

- `REPORT.md` (본 보고서)
- `evidence/attribution.json` (A1 커밋·파일·적용 범위 귀속표)
- `evidence/ratio-realapp/verification.json` + 스크린샷·실제 출력 MP4(1:1, 4:5) + `ratio-realapp.log`
- `evidence/baseline-walkthrough/verification.json` + `baseline-walkthrough.log` (기존 편집 18/18 회귀)
- `evidence/regression/` (`check.log`, `npm-test.log`, `regression-summary.json`, `targeted-aspect-tests.log`)
- `evidence/i18n-status/i18n-status.json` + `i18n-status.log`
- `evidence/a2-release-decision.json`
- `evidence/git-facts.txt` (HEAD·origin/main·ls-remote·`0d3a8e79` cat-file/fsck·컴포넌트 import 0건 실측)
- `evidence/sensitive-scan.txt`

## 7. GPT 본검수 결과 (Luna·Sol, read-only, GLM/Z.AI 미사용)

| 검수자 | 1차 판정 | 요지 |
|---|---|---|
| Luna `gpt-6-luna` | 조건부/보완 필요 | A1a 실앱·회귀 PASS, A2 hold 타당. 단위 산출물 결함 0이나 A2 해제 차단 사유 4건(A1b 미연결, A1a 일부 기능 미연결, A1 범위 인수 미확정, A2 SHA/증거 부재)을 미해결 중요로 분류. 검수 결과란 공백 지적 |
| Sol `gpt-6-sol` | 조건부 | A1a 귀속·비율별 실앱·회귀·다국어 분리 PASS, A2 hold PASS. 제품 회귀 중요·치명 0건, 게이트 차단 중요 2건(A1b 미연결, A2 커밋 미확인). 검수 결과 보고서 반영 후 증거 커밋·push 가능, A2 해제 승인 불가 |

- 원문: `evidence/gpt-review/luna-review.log`, `evidence/gpt-review/sol-review.log`, `evidence/gpt-review/luna-rereview.log`.
- 구분: **이번 단위 산출물(보고서·증거)의 오류/결함은 0건**이고, 위 4건/2건은 모두 보고서에 기록한 **A2 해제 미충족 조건**이다. GPT 지적에 따라 본 절과 `evidence/git-facts.txt`를 보완했다.
- Luna 재검수: 단위 산출물 **중요 0건 / 치명 0건**, A2 해제 미충족 조건은 산출물 결함과 별개 4건, A2는 **보완 필요 / hold 유지**. 재검수 결과 반영 후 증거 문서 커밋·push 가능.
- Sol 판정: 제품 회귀 중요·치명 0건, A2 hold 타당. 검수 결과 보고서 반영 후 증거 문서 커밋·push 가능, A2 해제 승인 불가.
- Sol 재검수: 단위 산출물 **중요 0건 / 치명 0건**, 비율 14/14·회귀 18/18 일치, A2 hold 유지. `a2-release-decision.json`의 원격 부재 단정을 "원격 refs에서 확인되지 않음"으로 수정 후 커밋·push 가능.

## 8. 게시

- 게시 대상: `evidence/astra67-a1-attribution/**` (증거·문서만, 제품 소스 변경 0). 작성자 `pixelwide`, 검수 통과 후 `origin/main`에 커밋·push.
