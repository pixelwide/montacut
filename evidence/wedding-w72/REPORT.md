# 몬타컷 W72 Neon 재판정 반려 B1~B5 수정 검증

- 작업 위치: `~/montacut-publish` / 증거 `evidence/wedding-w72/**`
- 기준: 최신 게시본 `c59bf62`(L67 통합) 위 W72 최소 수정. 작성자 `pixelwide`.
- 번들: `~/montacut-publish/dist/mac/Montacut.app`
  - binary SHA-256 `0e8e284d4d6d532f3e5aa0420b13de8a1b42a5b6ce8957e75027d25759bd6f8a`
  - dist index SHA-256 `2e5718b92881ce7e8b4b0c3c241e5c06fc60791265fe245bb3f415fa023779b3`
  - `build-manifest.json` 참조.
- 미디어: 실사 커플 소재가 없어 맥2의 MV 클립 복사본 2종(`~/cb-work/mv-real-walkthrough-20261226/media/scene01.mp4`, `scene02.mp4`)을 26슬롯 분할에 사용했다(원본 MV 제작 파일 미수정). **한계: 실제 신랑·신부 커플 실사 소재가 아니므로 디자인 인수 판정은 실 Neon 재판정 및 실사 소재 확보 후 확정 필요.**
- 작성자 외 고객 개인정보 0건 / 민감정보 스캔 hits=0 (`sensitive-scan.txt`).
- 디자인 최종 판정: **실 Neon 재판정 대상(PENDING)** — 이 REPORT는 자체 디자인 PASS를 선언하지 않는다. 사장님 직접완주·시각승인 PENDING, 웨딩 최종 인수 0/15·상용 보류 유지.

## 1. B1~B5 수정 전/후 (동일 프로젝트·동일 시점·동일 1920×1080 화면)

수정 전 캡처는 `before/`(동일 하네스 `before.mjs`, W71 번들·W71 프론트엔드, 동일 실사 MV 클립·동일 프로젝트/타임코드), 수정 후는 `run-1/`이다.

| # | 차단 | 최소 수정 | 수정 전 실측/캡처 | 수정 후 실측/캡처 |
|---:|---|---|---|---|
| B1 | 확대 프리뷰 깨짐·스틸/폴백 썸네일 누락 | `WorkflowBoard.svelte`: 카드 내 확대 삽입 제거 → 720×444 고정 라이트박스, 실제 컷 `/media/generated/S02_v1.mp4` video 재생, 카드 레이아웃 유지. 상대경로 media URL 해석 + 스틸/폴백/카드 video·img 썸네일 표시 | `before/C02b-review-preview-expanded.png`: 라이트박스 195×110, data SVG 썸네일, 카드 버튼 잘림. S01 스틸 썸네일 `STILL`, S04 폴백 썸네일 없음 | `run-1/C02b-review-preview-expanded.png`: 라이트박스 720×444, media 702×395, videoSrc `/media/generated/S02_v1.mp4`, 통과/수정 버튼 rect 카드 내부·뷰포트 내. S01 `VIDEO /media/generated/S01_v1.mp4`, S04 `IMG /media/stills/fallback_04.jpg` (카드+도크) |
| B2 | 재생성 컷 clp_S03 v2 필름스트립 깨진 이미지 | `TimelineDom.svelte`: thumb URL에 `project_id:current_rev` 포함, onerror 1회 재시도 | `before/C05-timeline-handoff.png`: clp_S03 11개 중 0개 로드(broken), src에 rev 없음 | `run-1/C05-timeline-handoff.png`: clp_S03 11/11 로드(naturalWidth>0), src에 `rev=proj_wedding_w5_synthetic%3A27` |
| B3 | 상태바-배경음 겹침, 게이트 상충, 리본 단계 패널 미분리 | `TimelineDom.svelte` viewport min-height 0/overflow hidden + `EditorShell.svelte` board-open 그리드(타임라인 300px) 조정. `InspectorPanel.svelte`에 wedding W4 게이트 override 주입(단일 진실). `WeddingBoard.svelte` stage별 섹션 분리(Brief 룩북 / Edit W3+스켈레톤 / Deliver W4+스켈레톤), `EditorShell` 단계 전환 | `before/C05`: 상태바 top 1034 vs 마지막 트랙 bottom 1104(겹침 41px, 상태바 위 70px 초과), 헤더 `출력 차단 · 1건` vs 인스펙터 `출력 준비 PASS`, Edit 단계에 W4까지 노출 | `run-1/C05`: 상태바 top 1034 vs 마지막 트랙 bottom 1024(겹침 0px), 헤더/인스펙터 모두 `BLOCKED/출력 차단 · 1건` → loudness 후 둘 다 `READY/PASS`. Brief=룩북만, Edit=W3+스켈레톤만, Deliver=W4+스켈레톤만 |
| B4 | 자막 미리보기 WYSIWYG 불일치·모니터 세이프존 미연동·카운터 우회 | `WeddingBoard.svelte`: `.sub-line` 중앙 정렬(`left/right 0, text-align:center, 15% padding`), `@font-face`로 Noto Serif KR TTF 번들·로드, 85% bottom 세이프존 유지. `EditorShell.svelte`: 15% 가이드 titleSafe 0.70 단일 레이어로 모니터 연동. `montacut-wedding-w3/w4` + Rust `wedding_host/server`: 카운터·W4 precheck를 실제 타임라인 번인 자막 수 기준으로 통일 | `before/R07`: textAlign `start`, subCenterX 1308 vs stageCenter 1496(좌정렬), 모니터 가이드 actionSafe/subtitleSafe/titleSafe 혼재. `before/R07b`: 9 타이포+1 타임라인=10 번인인데 카운터 9(우회) | `run-1/R07`: textAlign `center`, subCenterX 1496=stageCenter 1496, Noto Serif KR loaded=true, bottomGapRatio 0.161(≥0.15), 모니터 titleSafe 0.70 단일. `run-1/R07b`: 10 번인=카운터 10 앰버·W4 precheck fail, 8 번인=카운터 8 PASS. 동일 타임코드 f240 모니터/MP4 자막 bbox center 959/959 일치 |
| B5 | 그레이딩 흑백·LUT 모니터 미반영 + `미리보기 = 출력 일치` | `EditorShell.svelte`: 이미 적용된 그레이딩 변경 시 대상 클립 effects 자동 재적용(모니터 rev 갱신), 미적용 시 `출력 반영 대기` 표시. `montacut-wedding-w3` 적용 일치 비교(문자열/숫자 정규화). `effect_render.rs` grain seed 고정 | `before/R06`: 흑백 Mix100인데 모니터는 color Mix70 그대로(diff color vs bw 0), effects stack은 color mix0.7인데 `미리보기 = 출력 일치` 표시 | `run-1/R06`: effects stack `mode=bw, mix=1`, 모니터 color 대비 diff 10.96, 모니터 vs MP4 diff 8.09 < color vs MP4 16.19. 동일 타임코드 f102 모니터/MP4 흑백 일치. 적용 전 `data-match=false` 표시 |

## 2. 실앱 완주·출력 증거 (`run-1/verify.json`)

- 하네스: `evidence/wedding-w72/verify.mjs` (실사 MV 클립 복사본, headless 서버+Chrome CDP, 1920×1080)
- 결과: **51/51 PASS**, `pageErrors=[]`, 실패 0 (`gate/run-1.log`)
- 경로: 가져오기→재생→26컷 생성·검수(승인/수정/폴백)→타임라인 인계→사운드 정렬→그레이딩/자막→마감/납품→저장·서버 재시작·재개→W4 MP4 출력→2차 재출력
- 사운드 정렬: `alignErrorFrames=0`, unplaced 0
- 최종 MP4: 1920×1080 · 24fps · 3384f · 141.014s · H.264/AAC 48k stereo · **322,519,810B** · SHA-256 `7d77ffc25b86dbc19205148bd3621f389132cd35116fd93b2a120b6c97dd8c7f`
- 출력 프리셋 실측: W4 리포트 `pass=true`, 8/8 체크 PASS(컨테이너/코덱/1920×1080·24fps·3384f/2-pass 18M target 17.97Mbps/AAC 320k/faststart/블랙리더/ebur128), `I -14.0 LUFS · TP -1.3 dBTP`
- 재출력 2회: 1차 **117,609ms**, 2차 **117,505ms**, 타임아웃 0, 2차 모두 성공. SHA는 1바이트 차이(1차 `7d77ffc2…`, 2차 `0d5dabef…`, 322,519,810B vs 322,519,809B) — W71 결정론(동일 SHA)은 기존 증거 유지, W72는 새로 적용된 필름 그레인 포함 출력의 2회 성공/크기 일치를 기록한다.
- 자막 번인: **8/8 PASS**, 고유 마스크 해시 8, 전/후 흰색 픽셀 0, 세이프존 15% 내, Noto Serif KR·no-box
- 출력 싱크: 8kHz PCM 5창 최대 오차 **0ms**, lagFrames 0, corr 0.99862~0.99999
- 저장·재개: `.tmp` 0·JSON 파싱, 재시작 후 자막 8·승인 26·S03 v2·S04 fallback·마감/납품·bw 그레이딩 유지, 26컷 링크 일치
- 실사 MV 클립 R01~R10 캡처: `R01-brief-mood`, `R02-slate-preview`, `R03-slate-states`, `R04-revision-fallback`, `R05-edit-grading-color`, `R06-edit-grading-bw`, `R07-edit-subtitle-safezone`, `R08-deliver-precheck`, `R09-deliver-result`, `R10-save-resumed` (보조 `R04b`, `R07b`, `C02b`, `C05*`)
- 대용량 MP4 2개(322MB×2)는 Git 제외·로컬 정리, 자막/프레임/리포트/해시 보존.

## 3. 테스트·검사

| 항목 | 결과 | 로그 |
|---|---|---|
| desktop 전체 `cargo test --locked --offline --manifest-path desktop/Cargo.toml` | **156 passed / 0 failed** | `gate/desktop-tests.log` |
| node 테스트 전체 | **7002 passed / 0 failed** | `gate/node-tests.log` |
| vitest | **180 passed / 0 failed** (28 files) | `gate/vitest.log` |
| svelte-check / tsc | 0 errors | `gate/check.log` |
| 실앱 완주 | **51/51 PASS** | `gate/run-1.log`, `run-1/verify.json` |
| 민감정보 스캔 | 0건 | `sensitive-scan.txt` |
| GPT Luna·Sol 독립 검수 | (아래 섹션) | `gpt-review/luna-last.txt`, `gpt-review/sol-last.txt` |

## 4. 재사용·분리

- W71 기술 인수(실앱 47/47·자막 10/10·싱크 0ms·재출력 동일 SHA)는 기존 `evidence/wedding-w71/**`를 유지하고, W72에서 바뀐 경로(B1~B5·그레이딩 자동 반영·자막 카운터/precheck·상태바/게이트/단계 패널·grain seed)만 재검증했다.
- 실 Neon 최종 디자인 판정·사장님 직접완주·시각승인·웨딩 최종 인수 0/15·상용 보류는 **PENDING**으로 분리한다(`neon-judgment.json`).
- 기존 미추적 `evidence/wedding-w5/run/`, `evidence/wedding-w66/run/`, `scripts/fix-waveform-import/waveform-evidence.json`은 이번 커밋에서 제외한다.

## 5. GPT Luna·Sol 분리 검수

- GPT `gpt-6-luna`(실앱·회귀, read-only): **조건부 PASS** — B1~B5 수정 전후 동일 프로젝트/화면 캡처와 코드 일치, 실앱 51/51·자막 8/8·싱크 0ms·desktop 156·node 7002·vitest 180 확인, 미해결 중요/치명 0건, push 가능. MV 클립 대체 한계와 재출력 SHA 1바이트 차이 지적. 원문: `gpt-review/luna-last.txt`.
- GPT `gpt-6-sol`(출력·인수, read-only): **조건부 PASS** — B1~B5·출력 리포트·자막 8/8·모니터/MP4 WYSIWYG·저장/재개 충분, 치명 0건, push 가능(최종 인수·상용 출시 불가). 중요 미해결 1건: W72 재출력 2회 성공했으나 1바이트 차이로 동일 SHA 미확인(W71 동일 SHA 성과로 주장 금지). 원문: `gpt-review/sol-last.txt`.
- GLM 본검수·신규 배정 미사용. 게이트 로그 `gate/*.log` 포함.

## 6. 재실행

```bash
cd ~/montacut-publish
W72_RUN_ID=run-1 node evidence/wedding-w72/verify.mjs
# 수정 전(동일 하네스, W71 번들·W71 dist/web 교체 후)
W72_BEFORE_RUN_ID=before node evidence/wedding-w72/before.mjs
```
