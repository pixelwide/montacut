# 몬타컷 W68 인수·반려 해소 검증 (아스트라71 W69)

- 작업 위치: `~/montacut-publish` / 증거 `evidence/wedding-w69/**`
- 대상 커밋(HEAD): `abb8b8bf9b7e18cdc594923965aa5ab24a185944` (반려 항목 최소 수정 `b3cae7a` + 실 MV 프리뷰 클리핑 수정 `abb8b8b`; W69 제품 코드 변경 0건, 증거만 추가)
- 번들: `~/montacut-publish/dist/mac/Montacut.app` (HEAD에서 release 재빌드·재패키징)
  - binary SHA-256 `d53a6a93cdc04a49b7b4d92e9b20f4512361a3e5520c31a4e771374f83263b8f` / dist index SHA-256 `2d0127cd5e6254f864fa464e48f9e2a6f45e9c7483fb91c638d13e8e5fc1c559`
- 작성자: `pixelwide` / 합성 샘플만(고객 자료 0건) / 민감정보 0건
- 최종 판정: **인수(최종 인수 1/15 성립)** — W68 반려 사유 전부 해소 + 필수 기준 전부 충족 + 독립 재현 PASS. 실 Neon 최종·사장님 직접/시각 확인은 기존 PENDING 분리.

## 1. W68 반려 사유와 해소 증거

| # | 반려 사유(아스트라70/W68 강제 판정) | 해소 커밋·최소 수정 | 검증 증거 | 판정 |
|---:|---|---|---|---|
| 1 | 승인 컷 교체가 새 asset `source_start`가 아니라 기존 클립 `src_range.start` 유지 (Luna 중요) | `b3cae7a`: `server.rs` `sync_workflow_cuts_to_timeline`가 새 asset `source_start` 기준 + 자산 길이 부족 시 실패 | `git show b3cae7a`; GPT Luna 재검수 `MERGE_OK` (1 RESOLVED); W69 실앱 링크 26/26 PASS | **해소** |
| 2 | 승인/폴백 매핑·파일 검증·교체·실패 롤백 통합 테스트 누락 (Luna 중요) | `b3cae7a`: `workflow_cut_sync_tests`(approved/fallback/missing·invalid/short/rollback/idempotent) + engine `manual_batch` 4 tests | GPT Luna `MERGE_OK` (2 RESOLVED); desktop 전체 **155 passed / 0 failed** | **해소** |
| 3 | `keyColor` 비ASCII 바이트 슬라이싱 패닉 (Sol 중요) | `b3cae7a`: `decoder.rs`/`visualizer_host.rs`/`subtitle_png.rs` ASCII 16진수 가드 + 회귀 테스트 | GPT Luna `MERGE_OK` (3 RESOLVED); desktop 전체 테스트 PASS | **해소** |
| 4 | `pan` 필터 문법 오류 `c0=...:c1=...` (Sol 중요) | `b3cae7a`: Rust+JS `pan=stereo\|c0=...*c0\|c1=...*c1` + 테스트 + `scripts/verify-effect-audio.mjs` | GPT Luna `MERGE_OK` (4 RESOLVED); fast lane ffmpeg pan exit 0, JS 7/7 | **해소** |
| 5 | `pitchSpeed` 48000Hz 하드코딩으로 44100Hz 음정·위치 오류 (Sol 중요) | `b3cae7a`: 시퀀스 샘플레이트 전달(Rust+JS) + 44.1kHz 회귀 테스트 | GPT Luna `MERGE_OK` (5 RESOLVED); fast lane ffmpeg 44.1kHz 실측 0.9737s·약 879.1Hz | **해소** |
| 6 | (GPT fast C 레인 실 MV 완주에서 추가 발견) 마스터 삽입 후 프리뷰 피크 1.733 > 1.0 클리핑 | `abb8b8b`: 프리뷰 믹스 피크 0.99 천장 + `audio_out` 콜백 ±1.0 클램프 + 테스트 | GPT `MERGE_OK`(경미 1건은 amend로 테스트 보강); desktop 전체 테스트 PASS; W69 재생 `pcm_peak=0.98999995` | **해소** |

- fast 실앱 완주 기록의 `build.gitCommit=343ca70`은 통합 전 cherry-pick SHA이며, `343ca70^{tree}` = `b3cae7a^{tree}` = `52ec2c228379e851cbf1ba563554f6c317566db3`로 코드 트리가 동일하다(현재 저장소 이력에는 `b3cae7a`로 단일 커밋).
- 반려 사유 원문 근거: `gpt-fast/reviews/luna-f16abaf-merge-blocked.txt`, `gpt-fast/reviews/sol-f16abaf-audit-4candidates.txt`, `gpt-fast/reviews/luna-b3cae7a-merge-ok.txt`, `gpt-fast/reviews/gpt-abb8b8b-preview-merge-ok.txt`.

## 2. 재사용 증거 (반복 검수 금지 준수)

| 기존 증거 | 결과 | W69에서의 사용 |
|---|---|---|
| W68 자막 번인 수정 run-1/run-2 (`evidence/wedding-w68/run-1,2/verify.json`) | 각 **28/28 PASS**, 기본 23/23 유지, 자막 10/10, MP4 SHA `85409e05…` 동일 | 재실행 없이 기준선 인용 |
| W68-link (`evidence/wedding-w68-link/run-1/verify.json`, `f16abaf`) | **34/34 PASS**, 자막 10/10, 싱크 0.0ms, 재출력 2회 | 재실행 없이 기준선 인용 |
| GPT fast C 레인 실앱 완주 (`gpt-fast/walkthrough-verification.json`, tree `343ca70`=`b3cae7a`) | **18/18 PASS** (가져오기→재생→컷→디테치→정렬 0f→저장·재개 2회→MP4 외부 재생→JSON 열기) | 재실행 없이 인용 |
| GPT fast C 레인 실 MV 완주 (`gpt-fast/mv-walkthrough/verification.json`, `b3cae7a`) | **16/16 PASS**, 30s MP4 디코딩, 저장·재개 일치, 프리뷰 클리핑 결함 발견(1.733) | 결함 항목 근거로 인용 |
| D67 배포본·W67 P1 반복 벤치 | 기존 기록 유지 | 재실행 없음 |

## 3. W69 독립 재현 (현재 HEAD `abb8b8b` 번들, W68 하네스 그대로)

- 명령: `W68LINK_RUN_ID=run-1 node evidence/wedding-w69/verify.mjs`
- 하네스: `evidence/wedding-w68-link/verify.mjs`와 SHA 동일(`harness-sha.txt`), 변경 0건.
- 결과: **34/34 PASS**, `pageErrors=[]`, 실패 0 (`gate/run-1.log`, `run-1/verify.json`)

| 필수 기준 | 실측 결과 |
|---|---|
| 가져오기→재생→편집→사운드 정렬 | UI 파일 가져오기 rev 0→1, 재생 `running=true`·`pcm_peak=0.98999995`, 컷/편집·정렬 probe 60→48f, **alignErrorFrames=0**, unplaced 0 |
| 생성→검수→편집→최종 연결 | 승인/폴백 26/26 타임라인 일치, 최종 MP4 S02/S03/S04 프레임이 선택 파일과 일치(거리 9.22/8.06/15.59 vs 원본 90.43/98.49/108.27), **누락 컷 0** |
| 수동 개입 | **0건** (`manualInterventions=[]`) |
| 자막 10/10·가독성 | **10/10 번인 PASS**, 고유 마스크 해시 10개, 바운딩 박스 x 721~1199 / y 803~845 (15% 세이프존 내), 첫 자막 전/마지막 후 흰색 픽셀 0 |
| 최종 MP4 | 1920×1080 · 24/1fps · 3384f · 141.000s · H.264/AAC 48k stereo · 11,640,294B · SHA-256 `dc1bd1cf00f3f10c420bb7fc94b4cdfd5c613b9b8722550e34dd3b8546c65fe9`; ffmpeg decode/afplay/ffplay PASS |
| 반복 출력 2회 | 1차 **150,724ms**, 2차 **148,969ms**, 타임아웃 0, 2차 SHA 동일(`dc1bd1cf00f3f10c420bb7fc94b4cdfd5c613b9b8722550e34dd3b8546c65fe9`) |
| 출력 싱크 | 8kHz PCM 5창(2/5/8/70/130s) lagSamples 전부 0, **최대오차 0ms**, lagFrames 0, corr 0.99971~0.99997 |
| 저장·재개 | `.tmp` 0·JSON 전건 파싱, 재시작 후 자막 10·승인 26·S03 v2·S04 fallback·마감/납품 유지, 링크 26/26 |
| 기본 회귀 | W68 기본 23/23·자막 28/28·연결 34/34 유지 |

## 4. 검사·검수

| 항목 | 결과 | 로그·증거 |
|---|---|---|
| desktop 전체 `cargo test --locked --offline --manifest-path desktop/Cargo.toml` | **155 passed / 0 failed** | `gate/desktop-tests.log` |
| 실앱 독립 재현 | **34/34 PASS** | `gate/run-1.log`, `run-1/verify.json` |
| GPT fast C 레인 테스트·ffmpeg 실측 | Rust 13+15, JS 7, ffmpeg pan/44.1kHz 2건 PASS | `gpt-fast/reviews/*`, 커밋 `b3cae7a` |
| 민감정보 제한 패턴 스캔 | 0건 | `sensitive-scan.txt` |
| GPT Luna·Sol 본검수 | (하단 검수 섹션) | `gpt-review/luna-last.txt`, `gpt-review/sol-last.txt` |
| 디자인 판정(Neon) | proxy PASS, 실 Neon 최종 PENDING 분리 | `neon-judgment.json` |

## 5. 검수·디자인

- GPT `gpt-6-luna`(실앱·회귀) / `gpt-6-sol`(출력·인수) read-only, GLM·Z.AI 미사용.
  - **Luna 최종 재검수: 조건부 PASS, 미해결 중요/치명 0건** — 반려 5건·클리핑·34/34·자막 10/10·누락/개입 0·싱크 0ms·재출력 SHA 동일·저장/재개·desktop 155/155 확인. `sensitive-scan.txt` 존재(hits=0), `run/**` 제외 명시. 1/15 기술 인수 조건부 가능(실 Neon 최종·사장님 확인 PENDING).
  - **Sol 최종 검수: 기술 인수 PASS, push 조건부, 미해결 치명·중요 0건** — 반려 5건·클리핑·재현 34/34·자막 10/10·싱크 0ms·동일 SHA·재사용 증거 확인. W69 증거 미추적 상태 해소(커밋·push) 후 게이트 통과.
  - 원문: `gpt-review/luna-last.txt`, `gpt-review/sol-last.txt`, `gpt-review/*-review.log`.
- Neon CLI 부재로 W68/W69 프레임·자막 실측 기반 대리 판정(PASS proxy). 실 Neon 최종·사장님 시각/직접 확인은 PENDING으로 분리.
- dirty 귀속 분리: 기존 미추적 `evidence/wedding-w5/run/`, `evidence/wedding-w66/run/`, `scripts/fix-waveform-import/waveform-evidence.json`은 이번 커밋 제외.

## 6. 재실행

```bash
cd ~/montacut-publish
W68LINK_RUN_ID=run-1 node evidence/wedding-w69/verify.mjs
```
