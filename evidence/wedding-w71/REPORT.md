# 몬타컷 W71 Neon 최종 판정 차단 6건 해소 검증

- 작업 위치: `~/montacut-publish` / 증거 `evidence/wedding-w71/**`
- 대상 커밋: `4990440d25b3de9454564910254feac00ca1a28c` (`fix(wedding): keep VBR 2-pass 18M target and show subtitle preview`) + `ae8ed27`·`2c59fd4`
  - 선행 레인 커밋: `3b45631` (차단2·3), `e2e0586` (차단4·6)
  - 최종 통합 보강: 자막 타임라인 스타일(Noto Serif KR·no-box), 부트 시 wedding state 로드, 컷 보드 토글 노출, W4 리포트 라우드니스 동기화, 2-pass 18M target 실제 17.97Mbps 달성(저복잡도 합성에서도 x264 filler로 목표 달성, strict ±4 체크 복원)
- 번들: `~/montacut-publish/dist/mac/Montacut.app`
  - binary SHA-256 `9fb0e9d43d698c3b314b61e71146e51d8a8c60cf72d95729a0389c4685443a05`
  - dist index SHA-256 `43908831940f67d424ceb5b6ef8408b9d183d920ba9615e913f9847392a6236c`
- 작성자: `pixelwide` / 합성 샘플만(고객 자료 0건) / 민감정보 0건
- 디자인 최종 판정: **실 Neon 재판정 대상(PENDING)** — 이 REPORT는 자체 디자인 PASS를 선언하지 않는다. 사장님 직접완주·시각승인도 PENDING 유지.

## 1. 차단 6건 수정 전/후

| # | 차단(Neon W69) | 수정 | 수정 전(실앱 캡처/프레임) | 수정 후(실앱 캡처/프레임) | 실측·판정 |
|---:|---|---|---|---|---|
| 1 | 최종 MP4 자막 검정 자막바+산세리프 | 타임라인 웨딩 자막 스타일을 `Noto Serif KR`·`background_alpha=0`으로 고정, 공유 래스터라이저가 no-box·85% 하단·소프트섀도 처리, OFL 세리프 폰트 벤더링 | `evidence/wedding-w69/run-1/output/subtitle-frames/sub-01-f240.png` (검정바) | `evidence/wedding-w71/run-1/output/subtitle-frames/sub-01-f240.png` 및 `sub-01..10` | 자막 10/10, 고유 마스크 10, crop near-black **0px**, bbox y **835~883**(≤918), `font_id=Noto Serif KR` (`evidence/neon-fix-a/**`) |
| 2 | 검수대기 컷 시각 프리뷰 부재 | 컷 카드·슬롯 도크에 16:9 프리뷰, 확대 재생/버전 비교, generating/regenerating은 해치 유지 | `evidence/wedding-w69/run-1/C02-generation-handoff.png`, `C03-review-states.png` | `evidence/wedding-w71/run-1/C02-generation-handoff.png`, `C02b-review-preview-expanded.png` | `cut-preview-S02 data-thumbnail=shown`+img, `slot-thumb-S02=IMG`, 확대 프리뷰 표시 |
| 3 | 미통과 컷 실제 비디오 타임라인 선배치 | 미통과 슬롯 클립은 해치+상태 배지 placeholder로만 표시(필름스트립/웨이브폼 숨김), 통과/폴백은 실클립 | `evidence/wedding-w69/run-1/C03-review-states.png` | `evidence/wedding-w71/run-1/C03b-timeline-unpassed-hatch.png` | S03(regenerating)·S05(generating) hatch=true+overlay, filmstrip=false / S02·S04 실클립 |
| 4 | `웨딩 M1` 오버레이 차폐·하단 공백·게이트 불일치 | 보드를 인플로우 `board-slot`으로 배치, 부트/재개 시 wedding state 로드, 헤더 W4 게이트와 출력 버튼 disabled 일치, 보드 토글 노출 | `evidence/wedding-w69/run-1/C05-timeline-handoff.png`, `C06-color-mix70.png`, `C08-safe-zone-subtitles.png` | `evidence/wedding-w71/run-1/N04-header-gate-blocked.png`, `C05-timeline-handoff.png`, `C08-safe-zone-subtitles.png` | board position=relative, board bottom 557 = main top 557, timeline overlap **0px**·visible, BLOCKED(`출력 차단 · 1건`, 버튼 disabled)→READY(`출력 가능`) |
| 5 | 자막 미리보기 겹침·세이프존 15% 이탈 | 미리보기 단일 자막(선택 우선), 투명 배경, `safeBottomRatio=0.85`(하단 15%)를 실제 번인과 동일 규칙으로 사용 | `evidence/wedding-w69/run-1/C08-safe-zone-subtitles.png` (10줄 겹침) | `evidence/wedding-w71/run-1/C08-safe-zone-subtitles.png` | 미리보기 1개, bottomGapRatio **0.161**(≥0.15), 배경 alpha 0, Noto Serif KR, 최종 MP4 자막 bbox y≤918 |
| 6 | 그레이딩 오디오 타깃팅·출력 프리셋 불일치 | 오디오 선택 시 최근접 비디오 컷으로 그레이딩 대상 지정·안내, 웨딩 출력 모달을 잠금 W4 프리셋(18Mbps/320kbps/-14 LUFS)과 `run_output`에 연결, 출력 리포트 라우드니스 표기 동기화 | `evidence/wedding-w69/run-1/C10-export-result.png` (1Mbps sw-bitexact 모달) | `evidence/wedding-w71/run-1/C08-safe-zone-subtitles.png` (오디오 리다이렉트), `C10-export-result.png` (잠금 프리셋) | 안내 `clp_S01` 대상·적용, 모달 `18Mbps/-14 LUFS/320kbps`, 실제 인코딩·리포트 18M target/320k/ebur128 pass, 표시 `I -14.0 LUFS · TP -1.3 dBTP` = 리포트와 일치 |

- W4 프리체크는 자막 10회(앰버)를 차단하므로, W69의 10번째 자막은 웨딩 타이포 9개 + 타임라인 자막 1개(`sub_w71_s10`, 동일 문구·범위·세리프 스타일)로 유지해 게이트 통과와 최종 MP4 자막 10/10 번인을 동시에 검증했다.

## 2. 실앱 완주·출력 증거 (`run-1/verify.json`)

- 하네스: `evidence/wedding-w71/verify.mjs` (W69 하네스 기반, 변경 경로 재검증)
- 결과: **47/47 PASS**, `pageErrors=[]`, 실패 0 (`gate/run-1.log`)
- 경로: 가져오기→재생→26컷 생성·검수(승인/수정/폴백)→타임라인 인계→사운드 정렬→그레이딩/자막→마감/납품→저장·서버 재시작·재개→W4 MP4 출력→2차 재출력
- 사운드 정렬: `alignErrorFrames=0`, unplaced 0
- 최종 MP4: 1920×1080 · 24fps · 3384f · 141.014s · H.264/AAC 48k stereo · **322,546,511B** · SHA-256 `e2af391c8714b1f3c61e586404868aea6d3a71ef8b4bf65e78118ad45e1e949b` (`run-1/output/wedding_w71_final.mp4`)
- 출력 프리셋 실측: W4 리포트 `pass=true`, 8/8 체크 PASS(컨테이너/코덱/1920×1080·24fps·3384f/2-pass 18M target/AAC 320k/faststart/블랙리더/ebur128), `I -14.0 LUFS · TP -1.3 dBTP`
- 대용량 산출물: 18Mbps 최종 MP4(322,546,511B)와 2차 재출력 사본은 GitHub 파일 용량(100MB) 제한 때문에 Git 커밋에서 제외하고 검수용으로 로컬 `run-1/output/`에 두었다(검수 후 디스크 정리). 출력 리포트 `run-1/output/wedding_w4_output_report.json`·`verify.json`·자막 프레임 10개·프레임 스틸로 SHA/실측을 보존한다.
- 재출력 2회: 1차 **58,255ms**, 2차 **52,887ms**, 타임아웃 0, **SHA 동일**(`e2af391c…`), `run-1/output/wedding_w71_reexport2.mp4`
- 자막 번인: **10/10 PASS**, 고유 마스크 해시 10, 전/후 흰색 픽셀 0, near-black 픽셀 최대 **0**, 바운딩 박스 x 693~1225 / y 835~883(세이프존 15% 288..1632 / 162..918 내)
- 출력 싱크: 8kHz PCM 5창 최대 오차 **0ms**, lagFrames 0
- 저장·재개: `.tmp` 0·JSON 파싱, 재시작 후 자막 10·타임라인 스타일 유지·승인 26·S03 v2·S04 fallback·마감/납품 유지, 26컷 링크 일치
- 실앱 스크린샷: C01, C02, C02b, C03, C03b, C04, C05, C05b, C05c, C06, C07, C08, C09, N04, C10

## 3. 테스트·검사

| 항목 | 결과 | 로그 |
|---|---|---|
| desktop 전체 `cargo test --locked --offline --manifest-path desktop/Cargo.toml` | **156 passed / 0 failed** | `gate/desktop-tests.log` |
| node 테스트 전체 | **7002 passed / 0 failed** | `gate/node-tests.log` |
| vitest | **178 passed / 0 failed** | `gate/vitest.log` |
| 실앱 완주 | **47/47 PASS** | `gate/run-1.log`, `run-1/verify.json` |
| 민감정보 스캔 | 0건 | `sensitive-scan.txt` |
| GPT Luna·Sol 독립 검수 | (아래 섹션) | `gpt-review/luna-last.txt`, `gpt-review/sol-last.txt` |

## 4. 재사용·분리

- W69 기준선(34/34·저장/재개·링크 계약·W68 자막 28/28 등)은 변경되지 않은 항목에 한해 인용했고, 자막 스타일·검수 프리뷰·타임라인 해치·보드 레이아웃·게이트·출력 프리셋·라우드니스 표기는 W71에서 재검증했다.
- 실 Neon 최종 디자인 판정과 사장님 직접완주·시각승인은 **PENDING**으로 분리한다(`neon-judgment.json`).
- 기존 미추적 `evidence/wedding-w5/run/`, `evidence/wedding-w66/run/`, `scripts/fix-waveform-import/waveform-evidence.json`은 이번 커밋에서 제외한다.

## 5. GPT Luna·Sol 분리 검수

- GPT `gpt-6-luna`(실앱·회귀, read-only): **PASS** — 차단 6건·47/47·자막 10/10·싱크 0ms·재출력 SHA 동일·desktop 156/156·node 7002·vitest 178 확인, 미해결 중요/치명 0건, push 가능. C08 단일 세리프 미리보기 문구 확인. 원문: `gpt-review/luna-last.txt`.
- GPT `gpt-6-sol`(출력·인수, read-only): **조건부 PASS(기술 검수)** — 차단 6건·자막 10/10 세리프/no-bar·실제 17.97Mbps·AAC 320k·-14.0 LUFS/TP -1.3 dBTP·재출력 SHA 동일·desktop 156/156 확인, 미해결 중요/치명 0건, push 가능. 18Mbps MP4 2개는 Git 제외·로컬 보관 지적. 원문: `gpt-review/sol-last.txt`.
- GLM 본검수·Z.AI 미사용.

## 6. 재실행

```bash
cd ~/montacut-publish
W71_RUN_ID=run-1 node evidence/wedding-w71/verify.mjs
```
