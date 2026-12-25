# 몬타컷 웨딩 실앱 완주 (아스트라66차 W66)

- 작업 위치: `~/cb-work/monta-astra66-wedding-walkthrough` / 게시 저장소 `~/montacut-publish`
- 작성 기준: 2026-12-25, 50분 상한(초과: 자막 번인 재검증 시도 1회 900s 타임아웃, 미충족 명시)
- 원격 main: `3531765a4bc21969ed46c67ffe6551cd4ffbbb72`, 작성자 `pixelwide`
- 번들: `~/montacut-publish/dist/mac/Montacut.app`
  - binary SHA-256 `d039f3511cc80bdd722f0c37164c4690bcb8984bc573e80851d32aec5005208e`
  - dist index SHA-256 `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37`
  - 런타임 바인딩: dist/web는 `14631a0` 런타임, `14631a0..3531765`는 gate 스크립트 2파일만 변경. 이번 단위 코드 수정은 Finder 무인자 실행 1건.
- 고객 자료 0건(합성 웨딩 샘플), 신규 독립 모듈·새 검사기 프로토타입 0건(기존 W5 `verify.mjs` 하네스 재사용·확장).

## 1. 단계별 검증표 (실앱 23/23 PASS, pageErrors=0)

| 단계 | 결과 | 실측·증거 |
|---|---|---|
| 가져오기 | PASS | MediaBin UI 파일 input으로 합성 웨딩 영상 1개 추가: 자산 +1, rev 0→1, DOM 카드 생성 (`steps.import`) |
| 재생 | PASS | detached playback running=true, backend=coreaudio_hardware, pcm_rms 0.0422 (`steps.playback`) |
| 생성 영상 인계 | PASS | 26컷 생성 요청/완료 모의 인계: 25 review_pending + 1 generating + queue 1 (`steps.generationHandoff`, C02) |
| 검수·선별 | PASS | approved(S02)·regenerating(S03)·fallback(S04)·generating(S05) 공존, S03 결함칩+메모 수정 루프 v2 (`steps.review`, C03/C04) |
| 타임라인 인계 | PASS | 26/26 placed, handoff `fcp.handoff.json`, hatch 0 (`timeline-handoff-all-26-placed`, C05) |
| 편집·그레이딩 | PASS | 컬러 Mix70/흑백 Mix100 3단 고정 블록, 15% 세이프존(1344×756), 자막 10회 앰버, 검정 자막바 차단 (`steps.w3`, C06~C08) |
| 사운드 정렬 | PASS | probe 60→48f, alignErrorFrames **0**, unplaced 0 (`steps.soundAlign`, C05b/C05c) |
| 마감·납품 | PASS | 사람 마감 확정·사람 납품 완료, 26컷 승인 (`finalize-deliver-human-gates`) |
| 저장 원자성 | PASS | store `.tmp` 잔여 0, snapshot 4세대+wedding/workflow sidecar JSON 전건 파싱, snapshotClips 28 (`steps.saveAtomicity`) |
| 저장·재개 | PASS | 서버 재시작 후 project state_hash/rev/clips/assets/효과/정렬 동일, wedding 26슬롯·자막 10·마감/납품·S03 v2·S04 fallback 유지 (`restart-resume-*`, C09) |
| MP4 출력 | PASS | 1920×1080, 24/1fps, 3384f, 141.000s, H.264/AAC 48k stereo, 6,201,965B, SHA-256 `6c7c9b3b952536f926a08d398a53bf2c9159dffc34c548f246775243bc75471c`, export 112,355ms (`steps.finalExport`, C10) |
| 출력 디코딩·외부 재생 | PASS | ffmpeg decode(-f null) PASS, afplay PASS, ffplay audio/video PASS, 1s/140s 블랙리더·5s/70s/136s 콘텐츠 프레임 확인 |
| Finder 실행 | PASS(수정 후) | `evidence/wedding-w66/finder-launch.txt`: `osascript Finder open` 무인자 실행, pid 생성·Foreground, 종료 후 0 |
| 싱크(ms) | PASS | 출력 MP4 vs 141s 마스터 WAV, 8kHz PCM 5창(2/5/8s ±50ms, 70/130s ±2.25ms 비모호): lagSamples 전부 0, **최대오차 0.0ms**, lagFrames 0, corr 0.99971~0.99997 |

- 캡처: `C01`~`C10` + `C05b-align-modal.png`, `C05c-after-align.png` (모두 1920×1080 실앱).
- 산출물: `evidence/wedding-w66/output/wedding_w5_final.mp4`(W5 파일명 유지), `verify.json`, `verify.mjs`, `wedding-sample-manifest.json`, `persisted/`.

## 2. 코드 수정 (1파일, Finder 무인자 실행 결함)

- 결함: Finder/LaunchServices가 cwd `/`로 앱을 띄우면 `fixtures/synthetic/exchange/mv_v0.project.json` 상대 경로를 찾지 못해 `initialize ServerState: no --project or --store-dir provided and fallback fixture not found` panic.
- 수정: `desktop/src/bin/montacut_desktop.rs` — `--project`/`--store-dir` 없이 실행 시 실행 파일 조상에서 fallback fixture를 찾아 cwd를 저장소 루트로 이동. 명시 인자 실행 경로는 불변.
- 검증: release 재빌드 후 번들 재패키징, 실앱 23/23 재수행, Finder 무인자 실행 성공. Sol 지적(다른 CLI 플래그의 상대 경로 영향)은 조건을 `--project`/`--store-dir` 부재로 한정해 잔여 보통 지적으로 기록.

## 3. A1(Aspect Profile) 적용 범위와 실제 결과 분리

| 구분 | 적용 범위 | 실제 결과 |
|---|---|---|
| A1a 화면비 팝업 | 16:9/9:16/1:1/4:5 프리셋, 미리보기·저장/재개·출력 해상도 반영 | main에 연결됨. 동일 번들 기존 18/18(`aspectPopupDisplayAndEdit`, 180×320 9:16) 증거 존재. **W66 웨딩 완주는 16:9 1920×1080 고정으로 수행, 화면비 변경 미적용** |
| A1b 캔버스 리사이즈·리프레임 prep | `monta-project-canvas-resize-reframe-ui-prep.mjs` 순수 모듈(keep-ratio/fit/fill, safe margins, undo) | 커밋 `3941047` 존재. **본체 UI/저장/출력 미연결, W66에서 미사용** |
| A2~A4 | 연속 구현 금지 | **구현 0건** |

## 4. Neon·GPT 검수

- Neon: CLI 부재로 `evidence/wedding-w66/neon-judgment.json` 대리 판정(화면 구성·자막·전환·웨딩 완성도 4개 차원 PASS, proxy). **실 Neon 최종 판정은 PENDING**(대리 판정 승격 금지).
- GPT 본검수(GLM/Z.AI 미사용, read-only):
  - Luna `gpt-6-luna`: **조건부 PASS**, 미해결 중요 0건 (`gpt-review/luna-review.log`). 생성=모의 인계, Neon/사장님 미결로 최종 인수 게이트는 보류.
  - Sol `gpt-6-sol`: 1차 **보완 필요**, 미해결 중요 1건 — 저장된 웨딩 자막 10개와 달리 최종 MP4는 프로젝트 자막 없음으로 출력되어 자막 번인 미입증. `gpt-review/REVIEW-ADDENDUM.md`로 범위 분리 후 재검수도 **보완 필요(중요 1건 유지)** (`gpt-review/sol-rereview.log`).
  - 자막 번인 보완 시도: 기존 `/api/text-clips/recipe`로 10개 자막 투영 후 재출력 시도했으나 900s 타임아웃(출력 단계 정지), 23/23 기존 실행 증거로 복원. **최종 MP4 자막 번인은 미충족으로 분리**.
- 사장님 직접완주·시각 승인: **PENDING**.

## 5. 수직완료 1/15 인정 여부

- **기술 기준 1/15 조건부 인정 가능**: 현재 main + W4 반영 번들에서 웨딩 전체 흐름 23/23 PASS, 실제 141s MP4·디코딩·외부 재생, 저장 원자성·재개 편집 상태, 사운드 정렬 0f·출력 싱크 0.0ms, Finder 무인자 실행까지 확인.
- **최종 인수 완료(15건) 승격 불가**: Sol 미해결 중요 1건(최종 MP4 웨딩 자막 번인 미포함), 실 Neon 최종·사장님 직접완주/시각 PENDING. 50분 상한 초과 및 자막 번인 재출력 타임아웃을 미충족으로 명시한다.

## 6. 완료 증거 위치

`REPORT.md`, `verify.json`, `verify.mjs`, `wedding-sample-manifest.json`, `neon-judgment.json`, `finder-launch.txt`, `C01~C10*.png`, `output/wedding_w5_final.mp4`, `persisted/`, `gpt-review/**`, `REVIEW-BRIEF.md`.
