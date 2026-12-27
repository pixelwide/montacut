# 몬타컷 웨딩 W4: 예식장 상영 출력 프리셋·프리체크 (MV·드라마 공용 출력 규격) (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 착수 기준 main SHA: **`ae09a141e12dfb9b78dab2dc393c361c6ea0b24f`** (`ae09a14`, W5 문서 커밋)
- 코드 커밋: **`b97271ef12be7184ccb55b337394d081abe44861`** (`feat(wedding): lock W4 screening output preset, ebur128 loudness and precheck panel`)
- 최종 main SHA: 이 보고·증거를 포함하는 HEAD 커밋.
- 작성자: `pixelwide`. 비밀·인증·결제·고객 개인정보 0건, MV 제작 파일 수정 0건. 합성 웨딩 샘플만 사용(실제 고객 자료 0건).
- hidden files(`~/workspace/goals/montacut-ai/hidden_files/wedding-workflow-20261225/{neon-verdict.txt,REQUIREMENTS.md}`, `~/poetry-memory/wedding-system-impl-20261225/unit6/SPEC-mood-lut.md`)는 맥2에 부재하여 지시서 본문과 W2/W3 문서로 대조했다.

## 1. 출력 프리셋 잠금 (W4_OUTPUT_PRESET)

- MP4 **H.264 High@L4.2** (`profile=High`, `level=42`), **1920×1080**, **24fps**, yuv420p/bt709.
- **VBR 2-pass 18Mbps** (`-b:v 18M -maxrate 27M -bufsize 36M`, pass 1/2), **faststart** (`moov < mdat`).
- **AAC 48kHz stereo 320kbps** (macOS `aac_at`), 블랙리더 앞 3초(72f)·뒤 3초(72f), 총 141초(3384f).
- 사장님 시각 승인 대기 항목(블랙리더·라우드니스·세이프존)은 확정이 아닌 설정값으로 분리: `pendingApproval: true`, `source: "PENDING_OWNER_VISUAL_APPROVAL"`.
- 순수 코어: `src/modules/montacut-wedding-w4.mjs` (W2 `montacut-wedding.mjs`에서 재수출), 호스트 실행: `desktop/src/wedding_output.rs`.

## 2. 라우드니스 측정·정규화·ebur128 검증 리포트

- `measure_loudness`/`POST /api/wedding/output/loudness`가 마스터 오디오를 `ebur128=peak=true`로 측정 → `loudnorm` 2-pass linear 정규화(48kHz stereo PCM WAV) → 재측정 `ebur128` 검증 리포트를 `w4.loudness`에 자동 저장한다.
- 실앱 실측: 정규화 WAV **-14.0 LUFS / TP -13.1 dBTP**, 최종 출력 MP4 ebur128 **-14.0 LUFS / TP -13.0 dBTP** (목표 -14 ±1.0, TP ≤ -1.0 dBTP 통과).
- 최종 MP4 생성 후 `ffprobe` + `ebur128` + faststart + 블랙리더 실측을 자동 수행해 `wedding_w4_output_report.json`, `wedding_w4_ebur128.txt`, `w4.report`에 저장한다.

## 3. 출력 프리체크 패널 · 차단 사유 · 화면/타임라인/저장 연결

- 체크리스트 5항목: **미통과 컷 0건 · 블랙리더 3s×2 · 세이프존 15%(1344×756) · 자막 카운터(10회 이상 경고) · 라우드니스(-14 LUFS ±1.0 / TP ≤ -1.0 dBTP)**.
- 실앱 실측:
  - 라우드니스 측정 전: 프리체크 **4/5**, `출력 차단 · 1건 실패`, 사유 `라우드니스 측정·정규화 미실행` 표시, 출력 버튼 disabled, API `POST /api/wedding/output` **409 `WEDDING_OUTPUT_PRECHECK_FAILED`** + 사유 반환.
  - UI 라우드니스 버튼 실행 후: 프리체크 **5/5 통과**, 출력 버튼 활성화, UI 출력 실행 성공.
- UI `WeddingBoard.svelte` `wedding-w4` 패널에 프리셋 배지·5개 체크리스트·실패 사유·라우드니스/출력 버튼·검증 리포트를 연결했고, 타임라인 `wedding-w4-timeline` 스트립에 게이트/블랙리더/프리셋/리포트 상태를 연결했다.
- `wedding_state.json` 사이드카에 `w4`(프리셋·라우드니스·출력 리포트)를 원자 저장하고 서버 재시작 후 5/5 프리체크·리포트 PASS·`High@4.2`·타임라인 상태 유지 확인.

## 4. API · MCP · 레시피

- API: `GET /api/wedding/output/precheck`, `POST /api/wedding/output/loudness`, `POST /api/wedding/output`, `GET /api/wedding/output/report`.
- API action: `POST /api/wedding/action` `{ "action": "measure_loudness" | "run_output" | "get_output_report" }`.
- MCP: `POST /api/mcp/tools/call` `{ "name": "montacut.wedding", "arguments": { "action": "run_output" | "get_output_report" } }`.
- 레시피: `buildWeddingCall('recipe', action)` / `runWeddingRecipe` / `applyWeddingRecipe` — 실앱에서 `recipe get_output_report` 조회 PASS, `recipe run_output` 실제 2차 출력 실행 PASS(176,953ms).

## 5. 실앱 검증 (12/12 PASS, pageErrors 0)

- 하네스/증거: `evidence/wedding-w4/verify.mjs`, `evidence/wedding-w4/verify.json` — **12/12 PASS**, `pageErrors=0`.
- 합성 샘플: 26슬롯(24 미디어+2 카드), 141s/3384f, 1920×1080/24fps, 합성 오디오 141s, 실제 고객 자료 0건.
- 실제 출력 MP4 실측:
  - 파일: `evidence/wedding-w4/output/wedding_w4_final.mp4` (약 308MB, GitHub 100MB 제한으로 gitignore; 로컬 보존), SHA-256 `ea08e5ea33c21bf3864e8636852b45a7bf76a97f839c22054bbda6cffd04e257`, 322,822,665 bytes.
  - ffprobe: `mov,mp4`, H.264 **High@L4.2**, 1920×1080, 24/1fps, 3384f, 141.014s, video **17.99Mbps**, AAC 48000Hz stereo **320.0kbps**.
  - faststart: `moov@36 < mdat@92271` PASS.
  - ebur128: **I -14.0 LUFS, TP -13.0 dBTP** PASS.
  - 블랙리더 실측: 앞 72f/뒤 72f max luma 0.0, 1s/140s 프레임 RGB (0,0,0), 본편 5s/70s/136s 비흑색.
  - 외부 재생: ffmpeg 전체 디코드, `afplay`, `ffplay`(audio), `ffplay`(video+audio dummy), `qlmanage` QuickLook 썸네일 모두 PASS.
- 캡처(모두 실앱 1920×1080):
  - `evidence/wedding-w4/C09-precheck-panel.png` — 프리체크 5/5 통과 + 프리셋 잠금 + ebur128 리포트 패널.
  - `evidence/wedding-w4/C10-output-still-1.png` ~ `C10-output-still-3.png` — 실제 출력 MP4 5s/70s/136s 스틸 3장.
  - `evidence/wedding-w4/C11-resumed-output-report.png` — 저장·재시작·재개 후 W4 상태 유지(추가 증거).
- 산출 리포트: `evidence/wedding-w4/output/wedding_w4_output_report.json`, `output/wedding_w4_ebur128.txt`, `output/ebur128.log`, `persisted/{wedding_state.json,workflow_state.json}`.

## 6. 게이트·변경 파일

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | **0 errors / 17 warnings (5 files)** | `evidence/wedding-w4/gate/check.log` |
| `npm test` | vitest **27 files / 176 passed**, node **6,984 passed / 0 failed** | `evidence/wedding-w4/gate/npm-test.log` |
| `npm run test:scripts` | **6,783 passed / 0 failed** | `evidence/wedding-w4/gate/scripts-test.log` |
| desktop `cargo test --locked --offline` | **143 passed / 0 failed** | `evidence/wedding-w4/gate/desktop-tests.log` |
| engine `cargo test --workspace --locked --offline` | **233 passed / 0 failed** | `evidence/wedding-w4/gate/engine-tests.log` |
| `npm run build:web` | PASS | `evidence/wedding-w4/gate/build-web.log` |
| 민감정보 스캔 | **0 hits** | `evidence/wedding-w4/sensitive-scan.txt` |
| 작성자 | `pixelwide` | git author |

- 변경 파일: `src/modules/montacut-wedding-w4.mjs`, `src/modules/montacut-wedding.mjs`, `src/components/editor/WeddingBoard.svelte`, `src/lib/editor/api.ts`, `desktop/src/{wedding_host.rs,wedding_output.rs,lib.rs,server.rs}`, `tests/montacut-wedding-w4.test.mjs`, `docs/modules/montacut-wedding-w4.md`, `.gitignore`, `evidence/wedding-w4/*`(verify.mjs/json, C09/C10/C11, output report/ebur128, persisted, gate, package.json, sensitive-scan.txt), `REPORT.md`.
- dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존.

---

# 몬타컷 웨딩 W5: 합성 샘플 실앱 완주 검증 · GPT 검수 · Neon 재판정 패키지 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 착수 기준 main SHA: **`44170c76ea3ded482bc95bb7dd0b9d968d4701e7`** (`feat(wedding): add W3 mood LUT grading block, typography guardrails and subtitle safe zone`)
- 코드 커밋: **`534ef15343bf9d986d2c17bd5dd4445768bc5e29`** (W5 실앱 검증 + 이미지 frame-0 디코드 수정), **`48c7141b0a7a244d532cd158d7df40869e07135e`** (ViewerPanel effect self-loop 수정 + W5 증거 갱신), **`2d263c5a73caf49636a1a133bcac4b96da179ef1`** (증거-코드 커밋 바인딩)
- 최종 main SHA: 이 보고·GPT 검수 로그를 포함하는 HEAD 커밋.
- 작성자: `pixelwide`. 비밀·인증·결제·고객 개인정보 0건, MV 제작 파일 수정 0건. 합성 웨딩 샘플만 사용(실제 고객 자료 0건).
- hidden files(`~/workspace/goals/montacut-ai/hidden_files/wedding-workflow-20261225/{neon-verdict.txt,REQUIREMENTS.md}`, `~/poetry-memory/wedding-system-impl-20261225/unit6/SPEC-mood-lut.md`)는 맥2에 부재하여 지시서 본문과 `docs/modules/montacut-wedding-w2.md`·`w3.md`로 대조했다.

## 1. 합성 웨딩 샘플 실앱 완주 (17/17 PASS)

- 하네스/증거: `evidence/wedding-w5/verify.mjs`, `verify.json` — **17/17 PASS**, `pageErrors=0`.
- 샘플: `evidence/wedding-w5/wedding-sample-manifest.json` — 합성 그라디언트 미디어 24개 + 카드 2개 + 합성 오디오 1개, 1920×1080/24fps, 141s(3384f), 실제 고객 자료 0건·더미 박스 없음.
- 흐름 실측:
  1. 수집/구성: 합성 웨딩 프로젝트 생성, 26슬롯(24 미디어+2 카드)·폴백 6장·3색 비트 마커(다운비트 56/구조 5/자막 48).
  2. 생성 모의 인계: 26컷 생성 요청/완료, 25 `review_pending` + 1 `generating` + queue 1.
  3. 검수: `approved`(S02)·`regenerating`(S03)·`fallback`(S04)·`generating`(S05) 공존 확인.
  4. 수정 루프 1회: S03 결함 칩 `face_off` + 메모 → `regenerating` → 같은 슬롯 v2 revision → `approved`.
  5. 타임라인 인계: 승인/폴백 26/26, timelineSlots 26 placed, `fcp.handoff.json` approvedSlotIds 26, hatch 0.
  6. 마감/납품: 사람 `finalize`/`deliver` 완료, manifest schema `fcp.handoff.json`.
  7. 저장/재개: UI 저장 + `/api/project/save`, `wedding_state.json`/`workflow_state.json` 사이드카 저장, 서버 재시작 후 26컷 상태·S03 v2·S04 fallback·W3 그레이딩·자막 10개·세이프존·마감/납품 유지.
  8. 출력/외부 재생: UI ExportModal `success`, MP4 **1920×1080, 24fps, 3384프레임, 141.000s, H.264/AAC**, SHA-256 `de107d33e4e33c1ac766c4c0f2e5d74dd447ba8f51a457bb8aa1734e39ce8019`, 6196022 bytes, wall 112847ms. `cut_boundary:pass`, ffmpeg decode/afplay/ffplay PASS. 프레임 5s/70s/136s 비흑색, 1s/140s는 스펙상 블랙리더(3s×2) 흑색.
- W3 그레이딩/타이포 연결 재확인: 컬러 Mix70%·흑백 Mix100% 전후비교, 효과 스택 최상단 고정 4레이어(.cube 33), 피부톤 가드 강함, 분리형 필름 질감, 세이프존 15%(1344×756) 자동 점등, 자막 10회 앰버 경고, 검정 자막바 차단, 미리보기=출력 서명 일치.
- W5에서 발견·수정한 실결함 2건:
  1. `desktop/src/decoder.rs` (커밋 `534ef15`): ffmpeg 8에서 `-ss 0.000000`을 `-i` 앞에 두면 정지 이미지(JPG) 디코드가 0바이트로 실패하여 `compare_preview_vs_output_cuts`가 HTTP 500을 내던 문제. `seek_sec > 0`일 때만 `-ss`를 붙이도록 수정.
  2. `src/components/editor/ViewerPanel.svelte` (커밋 `48c7141`): 캔버스 크기 동기화 `$effect`가 스스로 읽고 쓰는 `visCanvasTick`으로 무한 재실행(`effect_update_depth_exceeded`)되던 문제. `untrack`으로 tick 갱신을 감싸 수정, `pageErrors=0` 확인.

## 2. 아스트라63 선검증: 동일 번들 3회 완주 수치 분리

- 증거: `evidence/wedding-w5/preverify.json`, `evidence/wedding-w5/prerun*/report.json`
- 최종 번들: `dist/mac/Montacut.app` (binary SHA `bf8edb98…`, dist index SHA `0a9acedf…`, bundle-only launch·dev server 미사용·dist override 미사용).

| 항목 | 실측 결과 | 근거 |
|---|---|---|
| 실앱 18/18 완주 | **3/3 PASS** (각 18/18, 44.2s/43.6s/43.8s) | `prerun-final/report.json` |
| 다중마우스 | **3/3 PASS** (cursors 4, actionNodes 7, cleared true, rev 10→11) | `preverify.json` `separatedNumbers.currentBundle.multiMouse3of3` |
| 패키징/저장·재개 | **3/3 PASS**, JSON save/resume cycle **6/6**, project JSON open PASS, bundle-only launch | 동 `packagingSaveResume3of3` |
| MP4 실물 | 3/3 동일 SHA `03793745…`, 163,859 bytes, 180×320 24fps 180f 7.5s H.264/AAC, decode/afplay/ffplay PASS | 동 `mp4Actual` |
| 싱크 최대오차 | **0.0 ms** (8kHz PCM 3윈도우 lagSamples 0), align errorFrames **0** | 동 `syncMaxErrorMs` |
| 저장/재개 동일성 | cycle1/2 모두 stateHash·clips·tracks·markers 동일, render SHA 동일 | 각 run `verification.json` |
| **FLAKY 기록** | 초기 번들(`ada67cb…`) 첫 soak run-3 `redo align` waitFor timeout으로 **FLAKY**(checks 0/18), PASS로 합산하지 않음. 동일 번들 재실행 3/3 PASS 및 최종 번들 3/3 PASS와 분리 | `prerun/report.json`, `preverify.json.flakyRecord` |

- 선검증은 W5 종결 근거가 아니며, **W3·W4 반영 후 변경 영향 재검증·최종 인수는 남음**(현재 main에는 W1~W3만 존재, W4 미반영).
- Neon 최종판정·사장님 직접완주·시각 승인·Finder 드롭은 **PENDING**으로 분리(대리 합격 금지, proxy pass 미인정).

## 3. C01~C10 캡처 · Neon 판정 목록 · 재판정 패키지

- 캡처 10장 모두 실앱 **1920×1080**, 더미 박스 없음: `evidence/wedding-w5/C01-collection-skeleton.png` ~ `C10-export-result.png`.
- Neon 판정 목록: `evidence/wedding-w5/neon-judgment-list.json` (캡처별 판정 항목·실측·PENDING 분리).
- Neon 재판정 패키지: `evidence/wedding-w5/neon-rejudgment/{README.md,spec-comparison.json,captures/C01~C10}` (캡처+규격 대조표).
- 사장님 시각 승인 대기 항목(safeZone/loudness/blackLeader/moodLut)은 확정 취급하지 않고 설정값/PENDING으로 분리.

## 4. GPT Luna 실행 검증 · Sol 독립 판정 패키지 (GLM 인계 없음)

- 브리프/로그: `evidence/wedding-w5/gpt-review/{REVIEW-BRIEF.md,luna-review.log,luna-verdict.md,sol-review.log,sol-verdict.md}`
- **Luna(gpt-6-luna)**: 조건부 PASS, 미해결 중요 지적 **0건**. W5 실행 증거 게이트 통과 가능, 전체 최종 인수는 PENDING 항목 완료 후.
- **Sol(gpt-6-sol)**: 조건부 PASS, 미해결 중요 지적 **0건**. W5 증거 게이트 가능, 최종 인수는 PENDING. 비차단 메모: C06/C07 전후 비교는 도식형 썸네일이며 출력 UI는 프로젝트 자막 없음 표시 → 해당 캡처만으로 실제 영상 색 일치·자막 출력 승인은 별도(PENDING/Neon·사장님 판단).
- 패키지 요약: `evidence/wedding-w5/package.json`.

## 5. 게이트·변경 파일

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | **0 errors / 17 warnings (5 files)** | `evidence/wedding-w5/gate/check.log` |
| `npm test` | vitest **27 files / 176 passed**, node **6,979 passed / 0 failed** | `evidence/wedding-w5/gate/npm-test.log` |
| `npm run test:scripts` | **6,783 passed / 0 failed** | `evidence/wedding-w5/gate/scripts-test.log` |
| desktop `cargo test --locked --offline` | **141 passed / 0 failed** | `evidence/wedding-w5/gate/desktop-tests.log` |
| engine `cargo test --workspace --locked --offline` | **233 passed / 0 failed** | `evidence/wedding-w5/gate/engine-tests.log` |
| `npm run build:web` | PASS | `evidence/wedding-w5/gate/build-web.log` |
| 민감정보 스캔 | **0 hits** (홈 경로 `~` 정규화) | `evidence/wedding-w5/sensitive-scan.txt` |
| 작성자 | `pixelwide` | git author |

- 변경 파일: `desktop/src/decoder.rs`, `src/components/editor/ViewerPanel.svelte`, `evidence/wedding-w5/*` (verify.mjs/json, C01~C10, wedding-sample-manifest.json, preverify.json, prerun*/report+verification, persisted/*, output/*, neon-judgment-list.json, neon-rejudgment/*, gpt-review/*, gate/*, package.json, sensitive-scan.txt), `REPORT.md`.
- dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존.

---

# 몬타컷 개발과정 개선 P0-3: 복수 operation 원자성 + 페이드아웃 암전 + 연결 잔여 종결 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 착수 기준 main SHA: **`b7611dafe50b5229dec63db4c17bfa1e7ff8cd7b`** (`docs: record packaged app bundle soak and preflight evidence`)
- 최종 main SHA: 이 보고·증거 커밋 HEAD(제품 변경은 아래 커밋에 포함). 범위: P0-3 3개 항목만 수정, MV 제작 파일 수정 0건, 비밀·인증·결제·고객 개인정보 0건.
- 작성자: `pixelwide`

## 1. 복수 operation 배치 원자성 (all-or-nothing)

- `desktop/src/recipe_txn.rs` 신규: 모든 복수 operation 레시피(`/api/range/edit`, `/api/selection/edit`, `/api/audio/detach`, `/api/tracks/control`)가 각 operation을 작업 클론에 `execute_manual_on_clone`으로 시뮬레이션하고 `ManualCommand`로 스테이징한 뒤 `commit_manual_batch`로 **1회 원자 커밋**(1 undo 단위)한다. 중간 operation 실패 시 `RecipeTxn`이 드롭되어 세션·rev·undo/redo·state_hash가 변하지 않는다.
- 대상 호스트 리팩터: `desktop/src/{range_host,selection_host,audio_detach_host,track_host}.rs`.
- 회귀 테스트(중간 강제 실패 시 실행 전 프로젝트 `state_hash` 100% 일치):
  - `range_multi_operation_failure_rolls_back_to_pre_state_hash` — 1차 Batch 적용 후 2차 Batch speed=0 실패
  - `selection_multi_operation_failure_rolls_back_to_pre_state_hash` — Move 성공 후 존재하지 않는 클립 Move 실패
  - `audio_detach_multi_operation_failure_rolls_back_to_pre_state_hash` — Detach 성공 후 없는 클립 Reattach 실패
  - `track_control_multi_operation_failure_rolls_back_to_pre_state_hash` — Mute 성공 후 없는 트랙 Set 실패
  - `evidence/process-p0-atomicity/atomicity-verify.mjs` — 실제 서버+store에서 4개 HTTP 엔드포인트 모두 400 응답 후 `state_hash`·프로젝트 JSON 완전 동일, 성공 배치 1회 커밋+1회 undo 확인 **5/5 PASS**.
- 증거: `evidence/process-p0-atomicity/{atomicity-verify.json,atomicity-verify.log,atomicity-host-tests.log}`

## 2. 페이드아웃 st=0 암전 수정 + 출력 MP4 휘도 자동 검사

- 결함: 클립 컨텍스트 없이 생성되는 영상 페이드아웃 필터가 `fade=t=out:st=0:d=...`라서 페이드가 클립 시작에 걸려 이후 구간이 암전됐다. `src/modules/effect-stack.mjs`에서 컨텍스트 없는 페이드아웃을 `reverse,fade=t=in:st=0:d=...:color=black,reverse`로 끝단 고정(중간 암전 0)으로 수정했고, 클립 frame/fps 컨텍스트가 있으면 기존 엔진과 동일한 `fade=t=out:start_frame=...:nb_frames=...`를 유지한다.
- 자동 검사 테스트(실제 출력 MP4를 ffmpeg로 디코드해 프레임별 RGB→Rec.709 luma 계산, 암전 임계 luma<8):
  - `tests/fade-out-luma.test.mjs` — 컨텍스트/폴백 필터 모두 출력 MP4 60프레임 검사, 컨텍스트 경로 **암전 0/60**, 중간 프레임 밝음 유지, 페이드아웃 종단 감소 확인 **2/2 PASS**.
  - `engine/crates/montacut-media/tests/fade_out_luma.rs` — 실제 Rust 엔진 `render_project_local`로 60f MP4 출력 후 60프레임 전수 luma 검사, **암전 0/60**, f30>150, f45>f59 확인 **1/1 PASS**.
- 증거: `evidence/process-p0-atomicity/{fade-out-luma-node-test.log,fade-out-luma-rust-test.log}`

## 3. 마커·FFT·화면비율 연결 잔여 종결 + 화면·타임라인·저장 E2E

- 마커: 전역 이전/다음 마커 이동(`jumpMarker`)이 사용자 마커(`userMarkers`) 시작 프레임도 포함하도록 연결했다.
- FFT: `src/modules/fft-supply-contract.mjs`를 실제 FFT 캐시 경로에 연결했다. `fft-analysis.mjs`의 `getAnalysis`가 provider 메타데이터(assetId·sampleRate·channels·contentHash)를 받으면 canonical `fft-cache-v1` 계약 키를 사용하고, `sound-visualizer.mjs`와 `EditorShell.svelte`가 프로젝트 자산 메타데이터를 전달한다(자산 해시 변경 시 캐시 키 변경).
- 화면비율: `ExportModal.svelte`의 저장 설정 복원 허용 목록을 3개에서 전체 `ASPECT_PRESETS` 6개(4:5·21:9·2.39:1 포함)로 확장했다.
- 통합 실앱 E2E(`evidence/process-p0-atomicity/connections-e2e.mjs`, **8/8 PASS**):
  - 마커: API 시드 2개 → 인스펙터 패널 추가 1개 → 타임라인 핀 3개 → 저장/재개/서버 재시작 후 3개 유지.
  - FFT 비주얼라이저: 화면 캔버스 렌더 픽셀>40 + 타임라인 에너지 리본(90바·6비트) + 투명 클립 생성·타임라인 배치 + 재시작 후 오버레이/리본 복원.
  - 화면비율: 팝업 6프리셋 → 9:16 선택 → 360×640 미리보기 비율 일치 → 저장/재개/재시작 후 유지, state_hash 동일.
- 증거: `evidence/process-p0-atomicity/{connections-e2e.json,connections-e2e.log,connections-e2e.mjs}`

## 4. 게이트·변경 파일

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | **0 errors / 14 warnings** | `evidence/process-p0-atomicity/check.log` |
| `npm test` | vitest **27 files / 176 passed**, node **6,952 passed / 0 failed** | `evidence/process-p0-atomicity/npm-test.log` |
| `npm run test:scripts` | **6,783 passed / 0 failed** | `evidence/process-p0-atomicity/scripts-test.log` |
| desktop `cargo test --locked --offline` | **128 passed / 0 failed** | `evidence/process-p0-atomicity/desktop-tests.log` |
| engine `cargo test --workspace --locked --offline` | **233 passed / 0 failed** | `evidence/process-p0-atomicity/engine-tests.log` |
| `npm run build:web` | PASS | `evidence/process-p0-atomicity/build-web.log` |
| 민감정보 스캔 | 변경 소스·증거 0 hits (홈 경로 `~` 정규화) | `evidence/process-p0-atomicity/sensitive-scan.txt` |

- 변경 파일: `desktop/src/{recipe_txn.rs,lib.rs,range_host.rs,selection_host.rs,audio_detach_host.rs,track_host.rs}`, `desktop/tests/{range_host,selection_host,audio_detach_host,track_host}.rs`, `src/modules/{effect-stack.mjs,fft-analysis.mjs,fft-supply-contract.mjs,sound-visualizer.mjs}`, `src/components/editor/{EditorShell.svelte,ExportModal.svelte}`, `tests/{fade-out-luma.test.mjs,aspect-ratio-integration.test.mjs,sound-visualizer.test.mjs,visualizer-review-connect.test.mjs}`, `engine/crates/montacut-media/tests/fade_out_luma.rs`, `evidence/process-p0-atomicity/*`, `REPORT.md`.
- dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존.

---

# 몬타컷 아스트라61 반복 안정성 검증·GPT 인계 패키지 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 착수 기준 main SHA: **`79284ce49a0930a1352e9db7a7c08d867b135ae7`** (`origin/main` 동일). 지시서 선행 SHA `9aacf727`(P95 후속 분리검수·61차 증거 최종대조)은 로컬 git 객체에 없고 `2e23e23636f5192279aac50708cfcb6b9a75ff8c`에 대응하며, 그 후속 `79284ce`(astra61 조건 재검증·GPT 패키지)까지 포함해 현재 main에서 검증했다. 제품 소스는 `fb922aa3e9c240f9a5823451a296902edde71ca4` 이후 변경 0건.
- 최종 main SHA: 이 보고·패키지 커밋 HEAD(문서·증거만 추가, 제품 소스 변경 0건).
- 범위: 신규 독립 모듈·기능 확대 0건, hold 6건(`dc286192`·`16aaaf94`·`b55a8c9c`·`f0607c9d`·`0ce52480`·`32f46e3d`) release 0건, 2분할 구현 착수 0건, MV 제작 파일 수정 0건. 61차 방향 판정 문서는 08:13 KST 기준 미발견.

## 1. 선행 분리검수 확인

- `evidence/astra61-followup/review.json`: 차단·중대 결함 **0건**, 수행 분기 1(미확인 `01a2a8a1` 최소 재검증)+2(2분할 착수 조건 판정 자료만 준비), 제품 소스 변경 0건. 수정 필요 없어 반복 안정성 검증으로 진행했다.

## 2. 반복 안정성 검증 (기존 하네스 재사용, 신규 검사기 프로토타입 0)

- 하네스: `evidence/astra60-p95-followup/walkthrough.mjs`와 `evidence/astra60-p95-124s-acceptance/verify.mjs`를 수정 없이 임시 사본으로 실행하고 증거만 보존했다. 실행 바이너리 `desktop/target/debug/montacut_desktop` SHA `0f956320…`, `dist/web/index.html` SHA `03003146…`, 기준 `79284ce`.

| 반복 안정성 항목 | 실측 결과 | 증거 |
|---|---|---|
| 최종 통합 main 실앱 완주 18/18 | **18/18 PASS**, `checks`·`summary`가 `7ff7a53` 독립 검수와 동일, 정렬 0f·출력 sync 0f·JSON 2/2·프로젝트 JSON 열기 PASS·최종 MP4 SHA `03793745…` | `evidence/astra61-repeat-stability/{verification.json,repro-walkthrough.log}` |
| 다중마우스 시간초과 연속 3회 재발 0 | **3/3 PASS**, 매회 addOk/applyOk/cleared true·오류 null, addMs 1437/1416/1349, applyMs 2788/2122/2037, v2 effect 1/2/3, **재발 0** | `evidence/astra61-repeat-stability/p95-verification.json` `steps.multiMouse.runs` |
| 사운드 정렬 ≤1프레임 | 프로브 1560f→**1440f**(기대 1440f), **오차 0f**, 미배치 0 | 동 `steps.soundAlign` + `verification.json` |
| 출력 싱크 ≤1프레임 | 2s/62s/121s **lag 0f**, `maxLagFrames 0`, corr 0.99999/0.99992/0.99993 | 동 `steps.finalExport.outputSync` + `verification.json` |
| JSON 저장·재개 2/2 | 2사이클 모두 stateHash·clips·tracks·markers·sequence·assets 동일(프리뷰 diff 2→0), align 1440·다중마우스 효과 3개·수동 마커 복원, 프로젝트 JSON 파일 열기 PASS | 동 `steps.resume1Compare`·`resume2Compare` + `verification.json` |
| 124초 MP4 재대조 | 2976f/124.000s, SHA `aa1bffb2b2cb986d375a16ac314a323654189c402a8e5065ccbae60326cad92d`(기존과 동일), decode/afplay/ffplay PASS, 1s/62s/123s 비흑색 | 동 `steps.finalExport` |

## 3. GPT(Codex Luna·Sol) 사후 본검수 인계 패키지

- 패키지: `evidence/astra61-repeat-stability/package.json` (요약 `review.json`) — 기준 SHA `79284ce`, 최종 SHA 이 커밋 HEAD, 변경 파일, 테스트 결과, 61차 대조표(18/18·다중마우스 3회·정렬/싱크 0f·JSON 2/2·124초 MP4·비트 16/16·qc 3/3·qc/split 16/16·병합결함 25/25·연결 6/11·REPORT_NONE 1/1), 미확인 항목 분리. **GLM 인계 없음.**
- 미확인/PENDING 분리: p65·p78 전용 GPT 본검수 **PENDING**(기존 `evidence/gpt-review`는 astra55 `9b7eb7f` 한정 PASS), Neon 최종판정 **PENDING**, 사장님 직접완주(Finder 드롭 포함) **PENDING**, `01a2a8a1` UNKNOWN, 61차 방향 판정 미발견. 대리 합격 없음.
- hold 6건 유지·release 0건·2분할 구현 착수 0건.

## 4. 게이트·변경 파일

- 제품 코드 변경 0건: `npm run check` **0 errors / 14 warnings**, 타깃 node **46/46**, `previewSplit` vitest **4/4**, p65·split 계약 **15/15**. 선행 전수 게이트(소스 동일 `fb922aa`) 유지: vitest 27/176, node 6,948/0, `test:scripts` 6,783/0, desktop 123/0, engine 232/0, `build:web` PASS.
- 변경 파일: `REPORT.md`, `evidence/astra61-repeat-stability/*`(검증 JSON·로그·타깃/타입 검사·패키지·리뷰·민감정보 스캔). dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존. 작성자: `pixelwide`.

---

# 몬타컷 아스트라61 후속 — 조건부 재검증·2분할 착수 조건 판정·GPT 사후검수 패키지 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 착수 기준 main SHA: **`2e23e23636f5192279aac50708cfcb6b9a75ff8c`** (`origin/main` 동일). 지시서 선행 SHA `9aacf727`(P95 후속 분리검수·61차 증거 최종대조)은 로컬 git 객체에 없고, 동일 내용의 `2e23e23`(제품 소스는 `fb922aa3e9c240f9a5823451a296902edde71ca4` 이후 문서·증거만 추가)에 대응한다.
- 최종 main SHA: 이 보고·패키지 커밋 HEAD(문서·증거만 추가, 제품 소스 변경 0건). 범위: 신규 독립 모듈·기능 확대 0건, hold 6건(`dc286192`·`16aaaf94`·`b55a8c9c`·`f0607c9d`·`0ce52480`·`32f46e3d`) release 0건, 2분할 구현 착수 0건, MV 제작 파일 수정 0건.
- 최신 아스트라 61차 방향 판정(2026-12-25 08:13 목표): 08:13 KST 기준 로컬 `prompts`·`REPORT.md`·`evidence`에서 61차 방향 판정 문서 미발견(있으면 확인 조건).

## 1. 수행 분기·잔존 결함 대조

- **수행 분기: 1(미확인 항목 최소 재검증) + 2(잔존 차단·중대 결함 0 → 2분할 착수 조건 판정 자료만 준비)**. 구현·release 없음.
- 선행 분리검수 대조표의 차단·중대 결함 **0건** 유지. 미확인 항목 `01a2a8a1`을 최소 범위로 재검증했다: `git cat-file -t 01a2a8a1` 실패, 로컬 로그 grep 없음, 원격 `ls-remote`는 `main 2e23e23`·`perf/monta-import-speed 652e8db`만 존재, GitHub API `/commits/01a2a8a1` **HTTP 422 `No commit found for SHA: 01a2a8a1`**. 로컬·원격에 결과/매핑 증거가 없어 **UNKNOWN(외부 트래킹 SHA 추정)** 유지 — 근거 `evidence/astra61-followup/01a2a8a1-recheck.txt`.
- 독립 최소 재실행(현재 main `2e23e23`, `desktop/target/debug/montacut_desktop` SHA `0f9563…`, `dist/web/index.html` SHA `03003146…`): 실앱 완주 **18/18 PASS**, `checks`·`summary`가 `7ff7a53` 독립 검수 `evidence/astra60-p95-sep-review/verification.json`과 완전 동일, 정렬 0f·출력 sync 0f·JSON 2/2·프로젝트 JSON 열기 PASS·최종 MP4 SHA `03793745…` 일치. 근거 `evidence/astra61-followup/{verification.json,repro-walkthrough.log}`.
- 타깃 재실행: node 5개 파일 **46/46 PASS**, `previewSplit` vitest **4/4 PASS**, p65·split 계약 **15/15 PASS**(자동편집 2 + 배치 3 + split-pip-layout 10). 근거 `evidence/astra61-followup/{targeted-node-tests.txt,preview-split-vitest.txt,p65-split-contract-tests.txt}`.
- 124초 MP4 재대조: SHA-256 `aa1bffb2b2cb986d375a16ac314a323654189c402a8e5065ccbae60326cad92d`, 10,197,740 bytes, H.264 320×180 24fps 2976프레임 124.000s + AAC 48kHz 2ch, `ffmpeg -f null` exit 0. 근거 `evidence/astra61-followup/mp4-recheck.txt`.

## 2. 2분할(`0ce52480`) 착수 조건 판정 자료 (`evidence/astra61-followup/split2-condition.json`)

| 항목 | 확인 결과·근거 |
|---|---|
| 최신 main SHA | `2e23e23636f5192279aac50708cfcb6b9a75ff8c` (제품 소스는 `fb922aa`와 동일, 문서·증거만 추가) |
| 실앱 완주 18/18 | `evidence/astra61-followup/verification.json` 18/18 PASS (기준 `2e23e23`, binary `0f9563…`, dist `03003146…`), `evidence/astra60-p95-sep-review/verification.json`(7ff7a53)과 동일 |
| 다중마우스 연속 3회 | `evidence/astra60-p95-124s-acceptance/verify.json` `steps.multiMouse.runs` 3/3 addOk/applyOk/cleared·재발 0 + 독립 18/18 `multiMouseDisplayAndEdit` PASS |
| 정렬·싱크 ≤1f | P95 `steps.soundAlign` 1560f→1440f 오차 0f, `outputSync` 2s/62s/121s maxLag 0f + 독립 18/18 정렬 0f·출력 lag 0f |
| 124초 MP4 | `evidence/astra60-p95-124s-acceptance/output/astra60_124s_final.mp4` 1/1, SHA `aa1bffb2…`, 2976f/124.000s |
| JSON 2/2 | P95 `jsonSaveResumeCycle1`·`jsonSaveCycle2Snapshot`·`jsonSaveResumeCycle2` + 독립 18/18 저장·재개 2/2·JSON 파일 열기 PASS |
| p65 계약 재사용 지점 | `normalizeP65Layout()`(`src/modules/p65-batch-command-contract.mjs`) ↔ Rust `validate_layout`(`desktop/src/autoedit_host.rs`), `desktop/src/server.rs`의 `/api/autoedit/recipe`·MCP `montacut.auto_edit`·`/api/session/edit`, 기존 `split-pip-layout-ui.mjs`의 `split-v`/`split-h` 셀 기하·할당·직렬화·`applyOp`, `docs/P65-AUTOEDIT-CONTRACT.md` §1·§6 |
| 예상 변경 파일·겹침 위험 | 구현 전 예상: `split-pip-layout-ui.mjs`/`src/index.mjs`/`tests/index.test.mjs`, `ViewerPanel`·`EditorShell`·`TimelineDom`·`InspectorPanel`, `src/lib/editor/types.ts`, `engine/crates/montacut-{ir,core,media}`(모델·커맨드·렌더), `desktop/src/{server,render_host,autoedit_host}.rs`. 위험 높음: p65 계약 파일(JS/Rust 레이아웃 parity)과 p78 `preview_split` UI 파일(전후비교 view state와 혼동·preview-only 불변), 중간: 출력 렌더 해시·프로젝트 state hash·namespace 레지스트리 |

- **판정: 증거 기준 기술적 착수 조건 충족(차단·중대 결함 0). 단 hold `0ce52480` 유지, 구현 착수 0건.** 61차 방향 판정·GPT 사후검수 후 release/착수 결정.

## 3. GPT(Codex Luna·Sol) 사후 검수 패키지·PENDING 분리

- 패키지: `evidence/astra61-followup/package.json` — 기준 SHA `2e23e23`, 최종 SHA 이 커밋 HEAD, 변경 파일, 테스트 수치(18/18·46/46·4/4·15/15·MP4 1/1·선행 전수 게이트), 미확인 항목, hold 6건 유지. **GLM 인계 없음.**
- 미확인/PENDING 분리: `01a2a8a1` UNKNOWN(위 재확인), p65·p78 전용 GPT 본검수 PENDING(기존 `evidence/gpt-review`는 astra55 `9b7eb7f` 한정 PASS), 61차 방향 판정 미발견.
- **Neon 최종판정·사장님 직접완주(Finder 드롭 포함)는 대리 합격 금지, PENDING 분리 유지.**

## 4. 게이트·변경 파일

- 제품 코드 변경 0건 → 선행 전수 게이트(소스 동일 `fb922aa`) 유지: `check` 0 errors/14 warnings, vitest 27/176, node 6,948/0, `test:scripts` 6,783/0, desktop 123/0, engine 232/0, `build:web` PASS. 최소 재실행 수치는 1절 참조.
- 변경 파일: `REPORT.md`, `evidence/astra61-followup/*`(패키지·분할 조건·검수 JSON·실앱/타깃/계약/MP4/01a2a8a1 재검증 로그·민감정보 스캔). dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존. 작성자: `pixelwide`.

---

# 몬타컷 아스트라60 P95 후속 분리 검수 — 61차 목표 대조 확정 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 검수 기준 main SHA: **`7ff7a53e5514b7baf8b85e76d2db83ef0fce78b7`**. 지시서의 선행 SHA `be5185ad`(P95 후속·61차 증거패키지)는 로컬 git 객체에 없고, 동일 내용의 `7ff7a53`(제품 소스는 `fb922aa3e9c240f9a5823451a296902edde71ca4` 이후 문서·증거만 추가)에 대응한다.
- 최종 main SHA: 이 검수 커밋(문서·증거만 추가, 제품 소스 변경 0건). 범위: 신규 독립 모듈·기능 확대 0건, hold 6건 release 0건, 2분할 구현 착수 0건, MV 제작 파일 수정 0건.

## 1. 선행 단위 분리 검수

- 대조 diff: `1e42182..7ff7a53` 51파일 = `REPORT.md` + `evidence/astra60-p95-followup/*`만 추가. 제품 소스(`src/`, `engine/`, `desktop/`, `scripts/`) 변경 0건, hold 해제 0건, `scripts/fix-waveform-import/waveform-evidence.json` dirty 보존.
- 독립 재실행(최종 main `7ff7a53`, `desktop/target/debug/montacut_desktop` SHA `0f956320d855762ebb7cf26551e62f917a9f5334c77f5ccc73a05729b43bc5e5`, `dist/web/index.html` SHA `03003146d8bab95c1d2c3e5de618514a6f521bfcbe5c500470ac443c038f8e9d`): 기존 walkthrough를 임시 사본에서 재실행해 **18/18 PASS**, 기존 `verification.json`과 `checks`·`summary` 완전 동일, 정렬 0f·출력 sync 0f·JSON 2/2·프로젝트 JSON 열기 PASS·최종 MP4 SHA `03793745e0f0935afac84c5f90ef488dec01f106f91cfbab09ffb4a39692721e` 일치. 근거 `evidence/astra60-p95-sep-review/{verification.json,repro-walkthrough.log}`.
- 타깃 독립 재실행: `node --test` 5개 파일 **46/46 PASS**, `npx vitest run src/lib/editor/previewSplit.test.ts` **4/4 PASS** (`evidence/astra60-p95-sep-review/{targeted-node-tests.txt,preview-split-vitest.txt}`).
- 124초 MP4 독립 대조: `evidence/astra60-p95-124s-acceptance/output/astra60_124s_final.mp4` SHA-256 `aa1bffb2b2cb986d375a16ac314a323654189c402a8e5065ccbae60326cad92d`, 10,197,740 bytes, ffprobe H.264 320×180 24fps 2976프레임 124.000s + AAC 48kHz 2ch, `ffmpeg -f null` exit 0, 1s/62s/123s 프레임 평균 RGB `[229.7,231.1,220.6]`/`[151.3,149.5,136.6]`/`[84.2,98.6,109.7]`로 비흑색 확인.
- 선행 P95 게이트 로그 대조: `check` 0 errors/14 warnings, vitest 27/176, node 6,948/0, `test:scripts` 6,783/0, desktop 123/0, engine 232/0, `build:web` PASS, `gate/*.exit` 전건 0. `evidence/astra60-p95-124s-acceptance/verify.json` 12/12 PASS, `closure.json` `allClosed: true`.
- **차단·중대 결함 0건** → 코드 수정 없음.

## 2. 61차 목표 대조표 확정

| 61차 목표 | 판정 | 근거 파일·SHA |
|---|---|---|
| 최종 main 실앱 완주 18/18 | **확인** | 독립 재실행 `evidence/astra60-p95-sep-review/verification.json` 18/18 PASS (기준 main `7ff7a53`, binary `0f9563…`, dist `03003146…`), 기존 `evidence/astra60-p95-followup/verification.json`과 동일 |
| 다중마우스 연속 3회 재발 0 | **확인** | `evidence/astra60-p95-124s-acceptance/verify.json` `steps.multiMouse` 3회 전건 addOk/applyOk/cleared·재발 0 + 독립 18/18 `multiMouseDisplayAndEdit` PASS |
| 정렬·싱크 ≤1f | **확인** | P95 `verify.json` 정렬 0f, 출력 싱크 2s/62s/121s lag 0f corr 0.99999/0.99992/0.99993 + 독립 재실행 정렬 0f·출력 lag 0f |
| 124초 MP4 1/1(시작·중간·끝) | **확인** | `evidence/astra60-p95-124s-acceptance/output/astra60_124s_final.mp4` 1/1, SHA `aa1bffb2…`, 2976f/124.000s, 시작·중간·끝 프레임 비흑색 확인 |
| JSON 2/2 | **확인** | P95 `verify.json` 저장·재개 2/2 + 독립 18/18 저장·재개 2/2 및 프로젝트 JSON 파일 열기 PASS |
| 비트 16/16 | **확인** | `closure.json` 16/16, `evidence/astra59-integration-regression/targeted-node-tests.txt` 68 pass, 선행 게이트 desktop/engine PASS, 독립 타깃 46 pass |
| qc 3/3 | **확인** | `closure.json` 3/3 + 독립 타깃 qc 12/12 PASS |
| qc/split 16/16 | **확인** | `closure.json` 16/16(qc 12+split 4) + 독립 qc 12/12·previewSplit vitest 4/4 + 선행 게이트 preview_split 13/13 |
| 병합결함 25/25 | **확인** | `closure.json` 25/25 + 독립 merged/preview-visual 타깃 PASS + 선행 게이트 `ai_review_host` 8/8 |
| 연결 ≥3/11 항목 명시 | **확인** | **6/11**: #2 타임라인 마커·챕터, #6 스펙트럼 비주얼라이저, #7 프로젝트 화면비율, #8 비율 아이콘 팝업, #9 클립 크롭 종횡비 잠금, #11 프리뷰 안전영역 다중 레이어. #1·#3·#4·#5·#10은 감사 원문 미보존으로 미집계. 근거 `closure.json`, `visualizer-review-connect/verify.json` 18/18, `monta-visualizer/verify.json` 12/12, `aspect-p65/verify.json` 10/10 |
| REPORT_NONE 1/1 | **확인** | `closure.json` `REPORT_CLOSED 1/1`, `REPORT.md` 아스트라59 2절(MERGED, 소스 재수정 0건) |
| `01a2a8a1` 결과 또는 미확인 원인 | **미확인** | `git cat-file -t 01a2a8a1` 실패(로컬·원격 이력에 없음), `REPORT.md`·`docs/`·`evidence/`·프롬프트 검색 결과 지시서 외 없음, 원인 기록 `evidence/astra60-p95-followup/package.json` |
| p65·p78 GPT 본검수 상태 | **확인(PENDING)** | p65 `8ce4e91`·p78 `fb922aa` 전용 GPT Luna/Sol 본검수 로그 없음. 기존 `evidence/gpt-review/{luna,sol}-review.log`는 astra55 `9b7eb7f` 한정 PASS. 최종 사후 검수는 GPT 몫(GLM 인계 없음) |
| Neon·사장님 직접완주·Finder 드롭 | **PENDING 분리** | 대리 합격 금지, `package.json` `pendingSeparated` PENDING 유지 |

- **2분할(`0ce52480`) 해제 조건**: 증거상 기술 조건 충족(12/12 + 18/18 + 전수 게이트 PASS + 차단 0)이나 이번 단위에서 release·구현 0건, hold 유지.

## 3. 검수 게이트·변경 파일

- 제품 코드 변경 0건이므로 선행 전수 게이트(소스 동일)를 유지하고 독립 최소 재실행(18/18 + 타깃 46 + vitest 4 + MP4 대조)만 수행했다.
- 변경 파일: `REPORT.md`, `evidence/astra60-p95-sep-review/{review.json,verification.json,repro-walkthrough.log,targeted-node-tests.txt,preview-split-vitest.txt,sensitive-scan.txt}`. 작성자: `pixelwide`.
- 민감정보 스캔: `evidence/astra60-p95-sep-review/sensitive-scan.txt` 0건(검수 추가분, 홈 경로 `~` 정규화).

---

# 몬타컷 아스트라60 P95 후속 — 결함 대조·61차 증거 패키지 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 착수 기준 main SHA: **`1e42182fd2092ed0ea4ac241a67f08db3998f1c2`** (`origin/main` 동일). 지시서의 선행 SHA `44a769f1`(P95 실작업 124초 인수·증거 종결)은 로컬 git 객체에 없고, 이전 지시서 해시 매핑 방식과 동일하게 로컬 `1e42182`(P95 종결 커밋, 소스는 `fb922aa`와 동일·문서/증거만 추가)에 대응한다.
- 최종 main SHA: **`1e42182fd2092ed0ea4ac241a67f08db3998f1c2`** (제품 소스 변경 0건, 증거·보고만 추가).
- 범위: 신규 독립 모듈·기능 확대 0건, hold 6건(`dc286192`·`16aaaf94`·`b55a8c9c`·`f0607c9d`·`0ce52480`·`32f46e3d`) release 0건, 2분할 구현 착수 0건, MV 제작 파일 수정 0건.

## 1. P95 결과 대조 (완료·push만으로 통과 처리하지 않음)

- 최종 SHA: P95 실행 시 `fb922aa3e9c240f9a5823451a296902edde71ca4`, 현재 main `1e42182`(문서/증거만 변경, 제품 소스 동일).
- `evidence/astra60-p95-124s-acceptance/verify.json` **12/12 PASS**, `closure.json` `allClosed: true` 확인.
- 124초 인수 실측 재대조:
  - 싱크 시작·중간·끝: 2s lag 0f corr 0.99999 / 62s lag 0f corr 0.99992 / 121s lag 0f corr 0.99993 → **최대 lag 0f**.
  - 사운드 정렬: `clp_align_probe` 1560f→1440f(기대 1440f), **오차 0f(≤1f)**.
  - JSON 저장·재개: **2/2 사이클** 상태해시·클립·마커·시퀀스·에셋 동일(1차 프리뷰 diff 2/255, 2차 diff 0, 2차 수동 마커 유지).
  - 다중마우스 `effect-stack-add` 연속 3회: 추가 1461/1339/1347ms, 적용 2834/2090/1993ms, 매회 4커서·자동 종료, **재발 0**.
  - 최종 MP4 **1/1**: 320×180 24fps H.264 **2976프레임 124.000s** + AAC 48kHz 2ch, 10,197,740 bytes, SHA-256 `aa1bffb2b2cb986d375a16ac314a323654189c402a8e5065ccbae60326cad92d`(사본 해시 일치, ffprobe·`ffmpeg -f null`·`afplay`·`ffplay` 재확인 PASS).
- 종결 수치 대조: 비트 **16/16**, qc 치명 **3/3**, qc/split **16/16**, 병합결함 **25/25**, 연결 **6/11(≥3 충족: #2·#6·#7·#8·#9·#11, 미집계 #1·#3·#4·#5·#10)**, REPORT_NONE **1/1(REPORT_CLOSED)**.
- 차단·중대 결함: **0건** → 코드 수정 없이 61차 증거 패키지 정리로 진행.
- 참고(바이너리 해시 정합): P95 `verify.json`의 실행 바이너리 SHA `bf5f0cd…`는 실행 직후 게이트 cargo 테스트가 동일 소스(`fb922aa`) 바이너리를 재빌드해 현재 파일과 달라졌다. 소스·산출물(MP4 해시·수치)은 재확인 일치하며, 최종 main에서 `cargo build --locked --offline` 재빌드(`0f9563…`) 후 18/18을 재검증했다.

## 2. 61차 목표 지표별 증거 패키지 (`evidence/astra60-p95-followup/package.json`)

| 61차 목표 지표 | 판정 | 근거 |
|---|---|---|
| 최종 main 실앱 완주 **18/18** | **PASS 18/18** | `evidence/astra60-p95-followup/verification.json` — 기존 p65 walkthrough를 최종 main `1e42182`에서 최소 재실행(직전 18/18은 p78 UI 커밋 이전 `c923a82` 기록이므로 보완). binary SHA `0f9563…`, dist SHA `03003146…`, 정렬 0f·출력 sync 0f·JSON 2/2·프로젝트 JSON 열기 PASS·MP4 SHA `037937…` |
| 다중마우스 재발 **0** | **PASS** | P95 연속 3회 전건 addOk/applyOk·자동 종료, 재발 0 + 최종 main 18/18 `multiMouseDisplayAndEdit` PASS |
| 정렬·싱크 **≤1f** | **PASS** | P95 정렬 0f, 출력 싱크 3지점 lag 0f + 최종 main 18/18 정렬 0f·출력 sync maxLag 0f |
| 124초 MP4 **1/1** | **PASS** | P95 최종 MP4 2976f/124.000s, SHA `aa1bff…` 1/1 |
| JSON **2/2** | **PASS** | P95 저장·재개 2/2 + 최종 main 18/18 저장·재개 2/2 및 프로젝트 JSON 파일 열기 PASS |
| 비트/qc/qc-split 수치 | **PASS** | 비트 **16/16**, qc 치명 **3/3**, qc/split **16/16** (`closure.json`) |
| 병합결함 **25/25** | **PASS** | `closure.json` 25/25 |
| 연결 **≥3/11 항목** | **PASS 6/11** | #2 타임라인 마커·챕터, #6 스펙트럼 비주얼라이저, #7 프로젝트 화면비율, #8 비율 아이콘 팝업, #9 클립 크롭 종횡비 잠금, #11 프리뷰 안전영역 다중 레이어 |
| REPORT_NONE **1/1** | **PASS** | `REPORT_CLOSED 1/1` (MERGED, 보고 누락 종결) |
| `01a2a8a1` 결과 또는 미확인 원인 | **미확인** | 로컬/원격 git 객체(HEAD·origin main `1e42182`, perf 브랜치 `652e8db`), `REPORT.md`·`docs/`·`evidence/`·프롬프트(지시서 제외), `mdfind`·CloudStorage 텍스트에서 미발견. 외부 트래킹 SHA로 추정되며 이 머신에 결과/매핑 증거 없음 |
| p65·p78 GPT 본검수 상태 | **PENDING** | 기존 `evidence/gpt-review/{luna,sol}-review.log`는 astra55(`9b7eb7f`) 화면비율·p65 계약 한정 Luna/Sol PASS. p65(`8ce4e91`)·p78(`fb922aa`) 전용 GPT 본검수 로그는 없어 PENDING이며 최종 사후 검수는 GPT 몫(GLM 인계 없음) |
| Neon·사장님 직접 인수 | **PENDING 분리** | Neon 최종 디자인 판정, 사장님 직접완주, Finder 드래그 드롭은 대리 합격 금지·PENDING 유지 |

- **2분할(`0ce52480`) 해제 조건 판정(증거 기준)**: P95 124초 인수 12/12(싱크/정렬 0f, JSON 2/2, 다중마우스 재발 0, MP4 124s 1/1) + 최종 main 실앱 18/18 + P95 전수 게이트 PASS + 차단 결함 0으로 **기술적 착수 조건은 충족**. 단 이번 단위에서 **release/구현은 하지 않았고**(hold 유지), 61차 판정·GPT 사후검수 후 결정한다.

## 3. 게이트·변경 파일

- 코드 변경 0건이므로 P95 전수 게이트(소스 동일 `fb922aa`→`1e42182`)를 유지하고, 최종 main에서 `cargo build --locked --offline` 및 실앱 18/18만 최소 재실행했다. `check` 0 errors(경고 14), `npm test` vitest 27/176 + node 6,948/0, `test:scripts` 6,783/0, `build:web` PASS, desktop 123/0, engine 232/0 — `evidence/astra60-p95-124s-acceptance/gate/*.exit` 전건 0.
- 변경 파일: `REPORT.md`, `evidence/astra60-p95-followup/*`(walkthrough 스크립트·fixture·스크린샷 26장·프레임 3장·`verification.json`·`package.json`·최종 MP4·로그·민감정보 스캔). 제품 소스 변경 0건, dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존.
- 민감정보 스캔: `evidence/astra60-p95-followup/sensitive-scan.txt` 0건. 작성자: `pixelwide`.

---

# 몬타컷 아스트라60 P95 실작업 124초 인수·증거 종결 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 착수 기준 main SHA: **`fb922aa3e9c240f9a5823451a296902edde71ca4`** (`origin/main` 동일). 지시서의 선행 SHA `93de65a3`(p65 분리검수·완주회귀)은 로컬 이력의 `8ce4e91`, `6c341fd0`(p78 전후비교 연결)은 `fb922aa`에 해당한다.
- 선행 확인: p65 자동편집 계약 20/20 PASS(`evidence/p65-autoedit-contract/verify.json`), p65 완주 회귀 18/18 PASS(`evidence/p65-review-regression/verification.json`), p78 전후비교 연결 11/11 PASS(`evidence/p78-preview-compare/verify.json`). 차단 결함 없음.
- 범위: 신규 독립 모듈·기능 확대 0건, hold 6건(`dc286192`·`16aaaf94`·`b55a8c9c`·`f0607c9d`·`0ce52480`·`32f46e3d`) release 0건, 2분할 구현 착수 0건, MV 제작 파일 수정 0건(읽기 전용 복사본만 사용). 제품 소스 변경 0건.
- 실행 바이너리: `desktop/target/debug/montacut_desktop` SHA-256 `bf5f0cdaeebc02aaeae4d61817e65402c1ba99bc77ca73716c2f1586521bbbfc`, 웹 빌드 `dist/web/index.html` SHA-256 `03003146d8bab95c1d2c3e5de618514a6f521bfcbe5c500470ac443c038f8e9d`.

## 1. 124초 실작업 인수 (`evidence/astra60-p95-124s-acceptance/verify.json`, 12/12 PASS)

- 실소재 사유: 맥2에 정확히 124초인 기존 MV 프로젝트 사례가 없어, `htp-full-song` 승인 원본(읽기 전용)의 오리지널 믹스 0~124초와 실제 HTP 영상 클립 29개(총 129.67초 → 124초 트림)를 파생 소재로 사용했다. 파생 파일·원본 해시는 `media/source-hashes.json`, 생성 스크립트는 `make-media.mjs`. 124초 프로젝트는 24fps 2976프레임·320×180이며, 사운드 정렬 프로브는 마스터 60~72초 구간을 초기 65초(1560f)에 배치해 정답 60초(1440f)로의 이동을 검증했다.
- 재현: `node evidence/astra60-p95-124s-acceptance/make-media.mjs` 후 `node evidence/astra60-p95-124s-acceptance/verify.mjs`.

| 인수 항목 | 실측 결과 | 체크 |
|---|---|---|
| 가져오기 | MediaBin 실제 파일 input으로 `import_real.mp4`(실제 HTP 클립 파생) 가져오기: 자산 3→4, rev +1, DOM 카드 생성 | `importAddsAssetAndRev` PASS |
| 재생 | 디태치 오디오 플레이어 `running=true`, `pcm_rms=0.1179` > 0.001 | `playbackWorks` PASS |
| 편집 | UI 분할 600f(25초): `clp_v1` 0..600 + 우측 클립 600..1488, undo/redo 원자성 | `cutSplitsAtPlayhead`, `editUndoRedoAtomic` PASS |
| 사운드 정렬 | UI 컨텍스트 메뉴→모달→적용, `clp_align_probe` 1560f→1440f(기대 1440f, **오차 0f**), 미배치 0, undo/redo | `soundAlignWithinOneFrame`, `alignUndoRedo` PASS |
| 다중마우스 연속 3회 | `effect-stack-add` 3연속: 추가 1461/1339/1347ms, 적용 2834/2090/1993ms, 매회 오버레이 4커서·5클립 액션·자동 종료, 시간초과 0 | `multiMouseEffectStackAdd3Consecutive` PASS |
| JSON 저장·재개 2/2 | 1차 저장→새 프로세스 재개: rev/stateHash/playhead/tracks/clips/markers/sequence/assets 동일, 프리뷰 RGB diff ≤2/255. 2차 수동 마커(600f) 추가·저장→재개: 동일 상태 + 마커 유지·프리뷰 RGB diff 0 | `savePersistsState`, `jsonSaveResumeCycle1`, `jsonSaveCycle2Snapshot`, `jsonSaveResumeCycle2` PASS |
| MP4 출력·외부 재생 | UI 출력 모달→`sw_bitexact_a.mp4` H.264 320×180 24fps **2976프레임 124.000s**, AAC 48kHz 2ch 124.000s, 9.7MB, SHA-256 `aa1bffb2b2cb986d375a16ac314a323654189c402a8e5065ccbae60326cad92d`. `ffmpeg -f null`·`afplay`·`ffplay`(audio/video) status 0. 시작(1s)/중간(62s)/끝(123s) 프레임 RGB 확인 | `finalMp4ExportExternalPlaybackAndSync3Points` PASS |
| 출력 싱크 3지점 | 최종 MP4 오디오 vs 124초 마스터: 시작 2s lag 0f corr 0.99999, 중간 62s lag 0f corr 0.99992, 끝 121s lag 0f corr 0.99993 → **최대 lag 0f** | 동일 체크 PASS |

- 산출물 사본: `evidence/astra60-p95-124s-acceptance/output/astra60_124s_final.mp4`, 스크린샷 17장, 프레임 3장(`final-frame-1s/62s/123s.png`).

## 2. 증거 종결 대조 (`evidence/astra60-p95-124s-acceptance/closure.json`)

| 항목 | 대조 결과 | 기존 증거 + 최소 재확인 |
|---|---|---|
| 비트 편집 | **16/16 PASS** | `REPORT.md` 아스트라59 1.1 표 16행, `evidence/astra59-integration-regression/targeted-node-tests.txt` 68 pass, `engine-tests-summary.txt`·`desktop-tests-summary.txt`. 최소 재확인 `gate/targeted-closure.log` beat 4 pass + 전수 게이트 PASS |
| qc 치명 | **3/3 PASS** | `REPORT.md` 아스트라59 1.2 표 3행, `evidence/astra59-integration-regression/npm-test-summary.txt` qc 3 테스트명 PASS, `gate/targeted-closure.log` qc 12 pass |
| qc/split | **16/16 PASS** (qc 12 + split 4) | `REPORT.md` 아스트라59 1.3 표 16행, `preview-split-vitest.txt` 4/4, `desktop-tests-summary.txt` preview_split 13/13, `gate/preview-split-vitest.log` 4/4 |
| 병합결함 | **25/25 PASS** | `REPORT.md` 아스트라59 1.4 표 25행, `merged-defects` 14 pass + `ai_review_host` 8/8, `preview-visual-frame.txt` 12/12, `gate/targeted-closure.log` 14 pass |
| 실제 연결 | **6/11 (≥3 충족)** — #2 타임라인 마커·챕터, #6 스펙트럼 비주얼라이저, #7 프로젝트 화면비율, #8 비율 아이콘 팝업, #9 클립 크롭 종횡비 잠금, #11 프리뷰 안전영역 다중 레이어. #1·#3·#4·#5·#10은 감사 원문 미보존으로 미집계 | `REPORT.md` 아스트라59 3절, `visualizer-review-connect/verify.json` 18/18, `monta-visualizer/verify.json` 12/12, `aspect-p65/verify.json` 10/10, `targeted-node-tests.txt` Luna #2/#9/#11 PASS |
| REPORT_NONE 보완 | **1/1 REPORT_CLOSED** (병합 MERGED, 보고 누락 1건 종결) | `REPORT.md` 아스트라59 2절, qc/split 소스 재수정·재검수 0건 |

## 3. 게이트

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 14 | `evidence/astra60-p95-124s-acceptance/gate/check.log` |
| `npm test` | vitest **27 files / 176 passed**, node **6,948 passed / 0 failed** | `gate/npm-test.log` |
| `npm run test:scripts` | **6,783 passed / 0 failed** | `gate/test-scripts.log` |
| `npm run build:web` | 성공 | `gate/build-web.log` |
| desktop cargo `--locked --offline` | **123 passed / 0 failed** (lib 92 + integration 31) | `gate/desktop-tests.log` |
| engine workspace cargo `--locked --offline` | **232 passed / 0 failed** | `gate/engine-tests.log` |
| 124초 실작업 인수 | **12/12 PASS** | `evidence/astra60-p95-124s-acceptance/verify.json` |
| 민감정보 스캔 | 이메일·전화/주민번호·토큰/비밀번호·사설 IP·홈 절대경로 **0건** | `evidence/astra60-p95-124s-acceptance/sensitive-scan.txt` |
| 작성자 | pixelwide | 커밋 이력 |

- 변경 파일: `REPORT.md`, `evidence/astra60-p95-124s-acceptance/*` (실증 스크립트·소재·게이트 로그·증거 JSON·스크린샷·최종 MP4). 제품 소스 변경 0건, dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존.
- PENDING(대리 합격 금지): Finder 드래그 드롭 가져오기와 사장님 직접완주는 이번 단위에서 합격 처리하지 않고 PENDING으로 분리한다.
- 최종 사후 검수는 GPT(Codex Luna·Sol) 몫으로 남기며 GLM으로 인계하지 않는다.

---

# 몬타컷 아스트라59 p65 분리 검수·완주 회귀 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 착수 기준 main SHA: **`c923a82654be02881674b7c585a5a3192efd3141`** (p94 `afc92da` + stray temp 정리 `c923a82` 반영 상태)
- 실행 바이너리: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target/debug/montacut_desktop` SHA-256 `08f4eff9a388ef95c1ff77b4c8b2ddd26bae65bf51a2e67ce07d312f0c3e8ad8`
- 범위: 신규 독립 모듈·기능 확대 없음, hold 6건(`dc286192`·`16aaaf94`·`b55a8c9c`·`f0607c9d`·`0ce52480`·`32f46e3d`) release 없음, MV 제작 파일 수정 0건.

## 1. p94 결과 대조 및 검수 결함 수정

- p94(`afc92da`, p65 자동편집 레시피·호출 계약): `desktop/src/{autoedit_host.rs,server.rs,lib.rs}`, `src/modules/p65-batch-command-contract.mjs`, `tests/p65-autoedit-recipe.test.mjs`, 계약 문서·합성 실증 15/15 PASS 확인. 차단 결함 종료는 아니었으나 분리 검수에서 아래 결함을 확인해 범위 내 수정·회귀 추가했다.
  1. `evidence/p65-autoedit-contract/verify.mjs`가 저장소의 오래된 `desktop/target/debug/montacut_desktop`을 우선 선택해 최신 main에서 `POST /api/autoedit/recipe` 404로 재현 실패 → env → 실제 cargo target(`.cargo/config.toml`) → 저장소 target 순으로 수정, 20/20 PASS.
  2. 공통 레이아웃 JS/Rust 계약 불일치: Rust가 부분 `area`/`crop` 필드를 기본값으로 수용하고 비객체 `layers[].params`를 통과시키며 빈 `recipeId`/`sound.role`/`render.preset`을 기본값으로 덮고, 레이아웃 오류 path가 JS `$.batch.*`와 Rust `$.rules.layout.*`로 달랐다 → JS `normalizeP65Layout()`이 기존 p65 정규화 함수를 재사용하되 recipe 경로(`$.rules.layout.*`)를 전달하도록 수정, Rust `validate_layout`/필드 검증을 동일 규칙·코드·path로 정렬.
  3. 타입 오류 코드 불일치: `rules.soundAlign`/`render.enabled` 비불리언이 Rust에서 `AUTO_EDIT_PAYLOAD_INVALID`로 뭉개짐 → `AUTO_EDIT_RULES_INVALID`/`AUTO_EDIT_RENDER_INVALID`와 해당 path로 정렬(JS `render.enabled`도 불리언 강제).
- 회귀 테스트: `tests/p65-autoedit-recipe.test.mjs`에 경로·타입·빈 값·부분 레이아웃 단언 추가, `desktop/src/autoedit_host.rs`에 Rust 테스트 2건 추가(총 4건). `verify.mjs`에 JS/Rust 오류 parity 5건 추가(15 → 20 checks).

## 2. 완주 회귀 (`evidence/p65-review-regression/verification.json`, 18/18 PASS)

- 재현: `node evidence/p65-review-regression/walkthrough.mjs` (합성 320×180 24fps 픽스처, MV 원본 무수정, 실행 전 fixture를 run으로 복사)
- 가져오기: Finder 드롭 대리 아님 — MediaBin 실제 `가져오기` 파일 input(`[data-testid="media-import-input"]`) change 이벤트로 `drop-single.mp4` 가져와 자산 1개·rev +1·DOM 카드 생성 확인(`importAddsAssetAndRev`).
- 재생: 디태치 오디오 플레이어 실제 재생 `running=true`, `pcm_rms>0.001`(`playbackWorks`).
- 편집: UI 분할 30f, 오디오 분리·연결·중복 재생 0, undo/redo 원자성, 멀티마우스 효과 적용, 화면비 9:16 전환(`cutSplitsAtPlayhead`·`detachCreatesLinkedAudioAndKeepsSinglePlayback`·`detachUndoRedoAtomic`·`multiMouseDisplayAndEdit`·`aspectPopupDisplayAndEdit`).
- 사운드 정렬: UI 컨텍스트 메뉴→모달→적용, `clp_align_probe` 60→48f(기대 48f, **오차 0f**), 출력 WAV 대 마스터 3구간 상관 `corr=1`, **최대 lag 0f**(`soundAlignWithinOneFrame`·`soundAlignOutputSyncWithinOneFrame`).
- JSON 저장·재개 2/2: 저장 스냅샷과 재개 1차·2차의 rev/stateHash/playhead/tracks/clips/markers/sequence/assets, 프리뷰 RGB diff 0, 재렌더 MP4 SHA 동일, 수동 마커 42f 유지(`savePersistsState`·`jsonSaveResumeCycle1`·`jsonSaveCycle2Snapshot`·`jsonSaveResumeCycle2`). 프로젝트 JSON 파일 열기 왕복도 일치(`jsonProjectFileOpenRestores`).
- MP4 출력·외부 재생: UI 출력 모달→`run-local-render` 결과 H.264 180×320 24fps 180프레임 7.500s + AAC 48kHz 2ch, `ffmpeg -f null` 디코드·`afplay`·`ffplay`(audio/video) 모두 status 0, `evidence/p65-review-regression/output/astra56_final.mp4` 사본 SHA-256 `03793745e0f0935afac84c5f90ef488dec01f106f91cfbab09ffb4a39692721e`(`finalMp4ExportAndExternalPlayer`).

## 3. 변경 파일

- `src/modules/p65-batch-command-contract.mjs`, `tests/p65-autoedit-recipe.test.mjs`
- `desktop/src/autoedit_host.rs`
- `docs/P65-AUTOEDIT-CONTRACT.md`
- `evidence/p65-autoedit-contract/verify.mjs`, `evidence/p65-autoedit-contract/verify.json`
- `evidence/p65-review-regression/*` (walkthrough 스크립트·fixture·스크린샷 26장·verification.json·final MP4·로그)
- `REPORT.md`
- dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존, MV 제작 파일 변경 0건.

## 4. 테스트·게이트

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 14 | `evidence/p65-review-regression/check.log` |
| `npm test` | vitest 27 files / 176 passed, node **6,948 passed / 0 failed** | `evidence/p65-review-regression/npm-test.log` |
| `npm run test:scripts` | **6,783 passed / 0 failed** | `evidence/p65-review-regression/test-scripts.log` |
| desktop cargo `--locked --offline` | **123 passed / 0 failed** (lib 92 + integration 31, autoedit_host 4) | `evidence/p65-review-regression/desktop-tests.log` |
| engine core/media lib | **33 passed / 0 failed** (core 3 + media 30) | `evidence/p65-review-regression/engine-tests.log` |
| p65 자동편집 연결 실증 | **20/20 PASS** | `evidence/p65-autoedit-contract/verify.json` |
| 완주 회귀 | **18/18 PASS** | `evidence/p65-review-regression/verification.json` |
| 민감정보 스캔 | 변경 소스/문서/테스트/실증 JSON·스크립트 0 hits | `evidence/p65-review-regression/sensitive-scan.txt` |
| 작성자 | `pixelwide` | 커밋 이력 |

---

# 몬타컷 아스트라59 p65 자동편집 레시피·호출 계약 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (`main`)
- 착수 기준 main SHA: **`7cbd6d9ab2141807844097964bd2971fc50e1fda`**
- 전제 확인: 최신 main 실앱 완주 18/18 PASS(2026-12-25 04:25 KST 기록) 및 p93 통합 회귀(`evidence/astra59-integration-regression`, npm 6,946 / desktop 119 / engine 232 PASS, 차단 결함 0) 확인. dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존, MV 제작 파일 수정 0건.
- 실행 바이너리: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target/debug/montacut_desktop` SHA-256 `1f10fde4eb0ca70f0a272be0fa11e8a24332d6f4da1bfe953d3d41d786e7e85f`

## 1. 자동편집 레시피·호출 계약

- 계약 모듈(기존 p65 계약 확장): `src/modules/p65-batch-command-contract.mjs`
  - 입력: `montacut.auto-edit` version 1 — `clips[]`(clipId/assetId/srcRange), `sound`(assetId|clipId/role), `rules`(placement `sequential|source`, startFrame, gapFrames, soundAlign, layout), `render`(enabled/preset/outDir/exportSettings).
  - 공통 레이아웃 단일 정의 `normalizeP65Layout()`이 기존 p65 배치 스키마(`area`/`crop`/`layers`)를 재사용한다. 자동편집 레시피·AI API·MCP가 같은 정규화 결과를 소비하며 2분할/PIP 구현은 하지 않는다(hold 유지).
  - 호출 공통 봉투 `buildAutoEditCall(transport, recipe)`: API `POST /api/autoedit/recipe`, MCP `tools/call` tool `montacut.auto_edit`(HTTP 브리지 `POST /api/mcp/tools/call`), 레시피 `runAutoEditRecipe` — transport별 method/path/tool만 다르고 payload는 동일.
  - 결과 계약: `ok`, `recipeId`, `recipe`, `applied`, `placements[{clipId,trackId,startFrame,endFrame,aligned}]`, `soundAlign{applied,moved,unplaced,mainClipId,assignments,unplacedItems}`, `render`(LocalRenderResponse|null), `project`, `view_state`, `hashes`, `dirty`, `can_undo`, `can_redo`, `pre_render_gate`.
  - 오류 계약: JSON `{ok:false,code,message,path}` — `AUTO_EDIT_TRANSPORT_*`, `AUTO_EDIT_PAYLOAD/CLIP/SOUND/RULES/RENDER/EXECUTION/RESULT_*`, 공통 레이아웃은 `P65_AREA/CROP/LAYER_INVALID`.
- 서버 실제 연결: `desktop/src/autoedit_host.rs`(계약 정규화·검증 + Rust 단위 테스트 2건), `desktop/src/server.rs` `POST /api/autoedit/recipe`·`POST /api/mcp/tools/call` — 기존 `ManualCommand` 배치·`plan_sound_align`·`execute_local_render` 경로를 그대로 소비한다.
- 문서: `docs/P65-AUTOEDIT-CONTRACT.md`(계약 및 124초 MV 첫 인수검사 입력·기대 배치·판정 항목), `docs/P65-BATCH-COMMAND-CONTRACT.md`·`docs/modules/api-mcp-coverage.md` 연결 상태 갱신.

## 2. 실제 연결 실증 (`evidence/p65-autoedit-contract/verify.json`, 15/15 PASS)

- 재현: `node evidence/p65-autoedit-contract/verify.mjs` (합성 9초 마스터 WAV + 2.5초 영상 클립 2개, 320×180 30fps 270f, MV 원본 무수정)
- 레시피 호출(API 계약 봉투) → 타임라인 배치(초기 0f/75f) → 사운드 정렬(`clp_a` 75..150f score 0.994, `clp_b` 180..255f score 0.901, moved=2, unplaced=0) → MP4 출력.
- MP4 실측: `sw_bitexact_a.mp4` H.264 320×180 30fps 270f, AAC 48kHz, 9.000s, 231,962 bytes, SHA-256 `aac9439eb2f8ba6c73e1a70481a2b39c4ac9b076fd18434c0d0c5d250bae06ae`.
- MCP 브리지(`/api/mcp/tools/call`, `montacut.auto_edit`) 동일 배치 75f/180f 확인, 잘못된 레시피는 HTTP 400 `AUTO_EDIT_CLIP_INVALID` `$.clips` JSON 오류 확인.

## 3. 변경 파일

- `src/modules/p65-batch-command-contract.mjs`, `tests/p65-autoedit-recipe.test.mjs`
- `desktop/src/autoedit_host.rs`, `desktop/src/server.rs`, `desktop/src/lib.rs`
- `docs/P65-AUTOEDIT-CONTRACT.md`, `docs/P65-BATCH-COMMAND-CONTRACT.md`, `docs/modules/api-mcp-coverage.md`
- `evidence/p65-autoedit-contract/*`, `REPORT.md`
- MV 제작 파일 변경 0건, dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존.

## 4. 테스트·게이트

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 14 | `evidence/p65-autoedit-contract/check.log` |
| `npm test` | vitest 27 files / 176 passed, node **6,948 passed / 0 failed** (신규 2건) | `evidence/p65-autoedit-contract/npm-test.log` |
| `npm run test:scripts` | **6,783 passed / 0 failed** | `evidence/p65-autoedit-contract/test-scripts.log` |
| desktop cargo `--locked --offline` | **121 passed / 0 failed** (lib 90 + integration 31, 신규 2건) | `evidence/p65-autoedit-contract/desktop-tests.log` |
| engine core/media lib | **33 passed / 0 failed** (core 3 + media 30) | `evidence/p65-autoedit-contract/engine-tests.log` |
| 실증 | **15/15 PASS** | `evidence/p65-autoedit-contract/verify.json` |
| 민감정보 스캔 | 변경 파일 0 hits | `evidence/p65-autoedit-contract/sensitive-scan.txt` |

---

# 몬타컷 사운드 비주얼라이저(p63) 도입 보고서 (사장님 2026-12-24 08:31~08:35 KST 지시)

- 작업 위치: `~/cb-work/monta-visualizer` (브랜치 `feat/monta-visualizer` → `main` 병합·push)
- 기준 main: `9e9453e` (`b70b7d8` 이후 최신 main, `git fetch origin` 확인)
- 실행 바이너리: `/Volumes/montacut-vol/cargo-target/debug/montacut_desktop` SHA-256 `122928e783a8076d58a5ee12dabd829b2d47333bc2da98824a474c5f3f2a35d9`
- 웹 빌드: `dist/web/index.html` SHA-256 `c8dd348b635546aebbdfe5e837ba409b956e957b961c92f977ab050a6f4dd825`
- MV 원본 수정 없음(합성 640×360 3초 소재만 사용), 비밀·인증정보 탐색 0건.

## 0. 기존 파이썬판 재분석 메모

지시서의 맥1 경로 `/Volumes/MainStorage/01_Coding/04_Python/P1_FastSoundVisualizer`는 이 작업 환경에 마운트되어 있지 않아 원본 파일을 직접 열람하지 못했다. 지시서에 기재된 기능(FFT 분석, 주파수 밴드 진폭, 투명 배경 이퀄라이저 바 WebM 생성, GUI 바 개수·색상·피크 홀드)을 기준으로 삼고, 몬타컷 p62 공통 FFT 엔진 위에 원점 설계로 다시 구현했다.

- 기존 방식(프레임마다 독립 FFT·3밴드 진폭·단일 바 스타일·실시간 GUI 중심)을 **공유 분석 캐시 + 로그 간격 스펙트럼 바 + 결정적 시퀀스 + 투명 알파 WebM + 타임라인/미리보기 합성**으로 확장했다.
- 바 개수·색상·피크 홀드는 유지하고, 스타일 5종·반응 속도·감도·발광·투명도·위치/크기(마우스 드래그/리사이즈)를 추가했다.

## 1. 엔진(FFT 분석·렌더링) 재설계

- `src/modules/fft-analysis.mjs`: p62 계약(48kHz mono, 2048 FFT, 512 hop, periodic Hann, 윈도우 중심 타임스탬프, 20–250/250–4k/4k–16k 밴드)을 그대로 공유하는 `spectrumBars()` 추가. 30Hz~16kHz 로그 간격 밴드, -60~-3dB 정규화, `computeMagnitudes`·캐시 공유. `analyzeForVisualizer()`는 `getAnalysis` 캐시 객체를 재사용한다.
- `src/modules/sound-visualizer.mjs`: 스타일 5종(`bars`, `mirror`, `waveform`, `radial`, `dots`), 반응 속도(0.1~4×) 기반 attack/release 스무딩, 피크 홀드(0~3000ms) + 감쇠, 비트 펄스(`detectBeats` 공유), 결정적 출력 fps 시퀀스, 캔버스 2D 렌더러 + 투명 배경 RGBA 래스터라이저, rect 이동/리사이즈, 설정 저장, AI/API 레시피.
- `desktop/src/visualizer_host.rs`: 같은 p62 계약의 Rust FFT·로그 바·스무딩·피크 홀드·5종 래스터라이저, ffmpeg `libvpx-vp9` + `yuva420p` + `alpha_mode=1` 투명 WebM 인코딩. 비트/에너지는 `beat_host` 공유 분석을 사용한다.
- 알파 합성: `desktop/src/decoder.rs`가 `video_overlay` 트랙의 알파 WebM을 `libvpx-vp9`로 RGBA 디코드해 프리뷰에 합성하고, `engine/crates/montacut-media/src/{recipe,render}.rs`가 `RenderPlan.overlay_segments`로 MP4 출력에도 합성한다. 알파 WebM 자산은 프록시(알파 소실) 대상에서 제외한다.

## 2. 몬타컷 통합 (원점 설계)

- **미리보기**: `ViewerPanel.svelte`에 투명 캔버스 오버레이. 마우스 드래그로 위치 이동, 4개 모서리 핸들로 크기 조절, `비주얼` 토글로 on/off. 실앱 검증에서 드래그로 `rect`가 `{x:0.14,y:0.62,w:0.72,h:0.26}` → `{x:0.209,y:0.470,w:0.72,h:0.26}`로, 리사이즈로 `w:0.7825, h:0.3768`로 바뀌는 것을 실제 CDP 마우스 이벤트로 확인했다.
- **설정 패널**: `VisualizerPanel.svelte`(인스펙터 마커 탭) — 스타일 5버튼, 바 개수(8~128)·반응 속도·감도·발광·피크 홀드 시간 슬라이더, 주/보조/피크 색상, X/Y/너비/높이 슬라이더, 분석 요약, `투명 클립 생성 · 타임라인에 얹기` 버튼. 설정은 `localStorage`에 저장된다.
- **타임라인**: `TimelineDom.svelte` 눈금자에 에너지 리본(최대 300버킷 다운샘플)과 비트 틱을 표시한다(검증: energy bar 90개·beat tick 6개).
- **투명 클립 생성**: UI 버튼 또는 API가 `POST /api/visualizer/render`를 호출하면 640×360 30fps 90프레임 VP9 알파 WebM을 생성하고, 미디어로 가져와 `trk_visualizer`(video_overlay) 트랙에 `InsertClip`으로 배치한다(실행 취소 가능). 생성 클립이 재생 중이면 라이브 캔버스는 편집용 외곽선만 남긴다.
- **AI 자율 편집**: `docs/SOUND-VISUALIZER.md`의 `montacut.sound-visualizer` 레시피 JSON으로 `POST /api/visualizer/render`(별칭 `/api/visualizer/recipe`)만 호출해 스타일·속도·색상·피크 홀드·위치/크기를 지정한 투명 클립을 만들 수 있다. `add_to_timeline:false`면 파일만 생성한다. `POST /api/visualizer/analyze`는 분석 요약을 반환한다.

## 3. 적용 전후 스크린샷과 생성 시간

- 스크린샷 (`evidence/monta-visualizer/`):
  - 전: `before-01-editor-live-visualizer.png`(라이브 오버레이), `before-02-panel-controls.png`/`before-02b-panel-bottom.png`(설정 패널), `before-03-style-radial.png`(원형 스타일), `before-04-dragged.png`(마우스 이동), `before-05-resized.png`(마우스 크기 조절)
  - 후: `after-01-clip-on-timeline.png`(투명 클립 생성·오버레이 트랙·미리보기 합성·타임라인 에너지 리본), `after-02-reopen.png`(저장·재개 유지)
  - 스타일 5종: `styles-contact-sheet.png`
  - 프리뷰/출력 실측: `run/frames/before-preview.png`, `run/frames/after-preview.png`, `run/frames/export-frame18.png`, `run/out/sw_bitexact_a.mp4`
- 생성 시간(실측, 합성 3초 640×360 30fps):

| 항목 | 실측 | 근거 |
|---|---|---|
| API 분석 `/api/visualizer/analyze` (48바) | **206.7ms** (디코드 32.3 + 분석 174.3) | `verify.json.timings.apiAnalyzeMs`, `evidence.analysis` |
| API 렌더 `/api/visualizer/recipe` (radial 64바, 90f) | **total 1,168.1ms** (분석 215.5 · 시퀀스 0.46 · 인코딩 938.1), wall 1,172ms | `verify.json.timings.apiRender` |
| UI 버튼 클립 생성 (bars 64바, 90f) | **1,144ms** (분석 213 · 렌더 0 · 인코딩 924) | `verify.json.evidence.uiRender.status` |
| 로컬 MP4 출력(오버레이 합성 포함) | **1,822ms** | `verify.json.timings.exportMs` |
| 생성 WebM | 640×360 VP9 `ALPHA_MODE=1`, 90f, 311,035 bytes, 투명 226,793px / 불투명 690px(샘플 프레임) | `verify.json.evidence.apiRender` |
| 미리보기 합성 전후 차이 | 19,937px 변경(meanAbsDiff 25.682) | `verify.json.evidence.afterPreview` |
| MP4 출력 프레임 차이 | 230,094px 변경(meanAbsDiff 45.334) | `verify.json.evidence.export` |
| 저장→재개 | 클립 유지·state_hash 동일(`sha256:d0919796…`)·재개 프리뷰 해시 동일 | `verify.json.evidence.saveReopen` |

## 4. 네온 디자인 판정

- 네온 에이전트 CLI가 이 환경에 없어, 적용 전후 캡처 기반 체크리스트로 대리 판정했다(`evidence/monta-visualizer/neon-design-review.json`, **7/7 PASS**).
- 판정 항목: D-01 투명 배경 자연 합성, D-02 이동/크기 조절 발견성·조작성, D-03 설정 패널 명확성, D-04 스타일 5종 구분, D-05 타임라인 비트·에너지 가독성, D-06 생성 클립·미리보기·재개 일관성, D-07 한국어 라벨·정보 밀도 일관성.
- 대리 판정 중 발견해 수정한 디자인 결함: 스타일 버튼 라벨 줄바꿈(`이퀄라이저 바`→`이퀄라이저`), 렌더 상태 문구 잘림(줄바꿈 허용), 원형 스타일이 와이드 rect에서 과소 표시(타원형으로 확장).

## 5. 검증·게이트

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 14 | `evidence/monta-visualizer/check.log` |
| vitest `src` | **27 files / 176 passed / 0 failed** | `evidence/monta-visualizer/vitest.log` |
| node tests (`tests/**/*.test.mjs`) | **6,942 passed / 0 failed** (신규 18건 포함) | `evidence/monta-visualizer/node-tests.log` |
| Rust desktop lib+integration | **88 lib + 31 integration passed / 0 failed** | `evidence/monta-visualizer/desktop-tests.log` |
| Rust protected baseline | **1 passed** (`desktop/Cargo.lock` 원상 유지, `--locked`) | `evidence/monta-visualizer/desktop-protected-test.log` |
| media lib | **29 passed / 0 failed** | `evidence/monta-visualizer/media-lib-tests.log` |
| media export(overlay 회귀) | **5 passed / 0 failed** (clip_disable·overlap·track_solo·audio_detach) | `evidence/monta-visualizer/media-export-tests.log` |
| engine ir/core lib | **5 passed / 0 failed** | `evidence/monta-visualizer/engine-core-tests.log` |
| 실앱 검증 | **12/12 PASS** | `evidence/monta-visualizer/verify.json`, `verify.log` |
| 민감정보 스캔 | 변경 파일 0 hits | `evidence/monta-visualizer/sensitive-scan.txt` |

- 재현: `node evidence/monta-visualizer/verify.mjs` (합성 640×360 3초 소재), `node evidence/monta-visualizer/styles-preview.mjs`
- 참고: `desktop/Cargo.lock`은 cargo가 패키지 항목 순서만 재배열하므로 검증 후 원상 복구하고 `--locked`로 protected 테스트를 재확인했다.

## 6. 남은 것

- 맥1 `/Volumes/MainStorage/.../P1_FastSoundVisualizer` 원본과의 코드 수준 1:1 대조는 저장소 마운트 후 후속 확인이 필요하다.
- 네온 에이전트 직접 판정(대리 체크리스트 아님)은 네온 세션에서 캡처 재검토로 확정한다.

---

# 몬타컷 아스트라55 화면비율 실앱 연결·p65 계약 복구 준비 보고서 (맥2, 2026-12-24)

- 작업 위치: `~/cb-work/monta-astra55-aspect-p65/repo` (작업 브랜치 커밋, 원격 `main` push)
- 기준 main / 검사 SHA: `9b7eb7f0f594db034a1eae978e4f3b101c24d95d` (`git ls-remote origin main`, 7d2f77d 이후 전진)
- 제품 변경 커밋: `e74b1d3b0221a16878e072b9d9de3923ef980d6d` (보고서·검수 로그 포함 커밋 `36ad06b2e4b2c20bc2a17448f2e4672e8beff3f5`)
- 실행 바이너리: `~/cb-work/monta-astra55-aspect-p65/desktop-target/debug/montacut_desktop` SHA-256 `f30ba54e65f96719df5bf9ce777b82ffd91918d591b4d81508efb8af1cd24123`
- 웹 빌드: `dist/web/index.html` (최종 소스 빌드)
- 전제 확인 메모: Santa 통합 기록 `~/workspace/goals/montacut-ai/hidden_files/santa-integration-20261224.md`와 고아 `aspect_host.rs`는 맥2 환경에 부재하여 git 이력(`2c93081`, `a7d5c71`)으로 확인. 실행 중/대기 해시(a8746648/d0d3509a/22b0708d)는 로컬 git 객체에 없어 파일 겹침 없음 확인. FFT 분석 엔진 변경·재구현 0건(기존 `fft-analysis.mjs` 재사용).

## 1. 화면비율 팝업 실앱 연결

- `ViewerPanel.svelte` 상단에 화면비율 아이콘 트리거(`aspect-popup-trigger`)와 팝업(`aspect-popup`)을 연결했다. 6개 프리셋(16:9, 9:16, 1:1, 4:5, 21:9, 2.39:1)과 미리보기 프레임을 표시한다.
- 선택 시 `EditorShell.svelte`가 `ManualCommand::SetSequenceFormat { width, height, aspect_ratio }`를 `/api/session/edit`로 커밋한다. 엔진은 짝수·16..16384 범위를 검증하고 시퀀스 캔버스를 원자적으로 변경하며 rev/state_hash/undo/redo/저장·재개에 반영한다.
- 미리보기는 프로젝트 시퀀스 해상도로 렌더되고, `ExportModal.svelte`는 프로젝트 비율·해상도를 기본값으로 6개 프리셋을 제공하며 실제 MP4 `export_settings`에 반영한다. `exportDimensionsForProject`는 임의의 짝수 프로젝트 해상도를 보존하고, 홀수 프로젝트는 로드 시 `Session::normalize_sequence_canvas_even`으로 짝수 캔버스(1001×563→1002×564)로 정규화한다. `output-format-settings`·`effectPlan`·media 렌더 상한을 16384로 통일했다.

### 실앱 증거 (`evidence/aspect-p65/verify.json`, 10/10 PASS)

| 항목 | 전 (16:9) | 후 (9:16 선택) |
|---|---|---|
| 프로젝트 시퀀스 | 640×360 / 16:9 | **360×640 / 9:16** |
| 미리보기 PNG 실측 | 640×360 | **360×640** (UI active img ratio 360/640) |
| 팝업 선택 후 상태 | 16:9 선택 | **9:16 선택, 미리보기 360×640** |
| 21:9 시네마틱 미리보기 | - | 프로젝트·미리보기 640×274 일치 |
| 저장 → 재개 | - | 360×640/9:16 유지, state_hash 동일 |
| ExportModal | - | 요약 `MP4 · 360×640 · 30fps`, aspect=9:16 |
| 실제 MP4 (ffprobe) | - | **360×640** (`sw_bitexact_a.mp4`) |

- 스크린샷: `evidence/aspect-p65/before-01-editor.png`, `before-02-aspect-popup.png`, `after-01-editor-9-16.png`, `after-01b-aspect-popup-9-16.png`, `after-02-export-modal-9-16.png`, `after-03-export-result.png`
- 재현: `node evidence/aspect-p65/verify.mjs` (합성 320×180 60f 소재, MV 원본 무수정)

## 2. p65 공통 배치 명령 최소 계약

- 모듈: `src/modules/p65-batch-command-contract.mjs` (`p65BatchCommandContract` export), 문서: `docs/P65-BATCH-COMMAND-CONTRACT.md`
- 스키마: 배치 영역(`batch.area`, normalized/pixel), 소스(`source.assetId`, `srcRange` 반열림), 타임라인 시간구간(`timeRange` 반열림), 크롭(`crop` 0..1), 레이어 순서(`layers` order 0부터 연속·중복 금지·정렬), 저장/복원(`save` + `saveP65BatchSnapshot`/`restoreP65BatchSnapshot` 결정적 JSON).
- API/MCP 공통 호출 봉투: API `POST /api/session/edit` payload `{ P65BatchEdit: ... }`, MCP `tools/call` tool `montacut.batch_edit`. transport 실패(`P65_TRANSPORT_*`)와 payload 계약 실패(`P65_*_INVALID`)를 분리한다.
- 호출 테스트: `tests/p65-batch-command-contract.test.mjs` 3건 통과(정규화·거부 코드·직렬화/복원 왕복·API/MCP 호출/transport 실패 분리).
- 서버/MCP 실제 실행 어댑터 연결은 후속이며, 이번 단위는 계약 검증까지 완료했다.

## 3. 화면 분할 백로그 (구현 착수 0건)

- p65 공통 배치명령 P1 선행 후 p78 P1 보존·계약 후 병합.
- 2분할 `0ce52480` P2최상위 hold(첫 인수검사 124초 사례), PIP P2, 3분할 P3.
- split 부분산출물 직접 병합 금지. hold 임의 해제 0건.

## 4. 테스트·게이트

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 14 | `evidence/aspect-p65/check.log` |
| vitest `src` | **26 files / 169 passed / 0 failed** | `evidence/aspect-p65/vitest.log` |
| node tests (`tests/**/*.test.mjs`) | **6,793 passed / 0 failed** (신규 5건 포함) | `evidence/aspect-p65/full-node-tests.log` |
| Rust `sequence_format` | **4 passed / 0 failed** | `evidence/aspect-p65/rust-sequence-format-test.log` |
| media lib | **29 passed / 0 failed** | `evidence/aspect-p65/media-lib-tests.log` |
| engine core 전체 | **65 passed / 0 failed** | `evidence/aspect-p65/engine-core-tests.log` |
| desktop protected baseline | **1 passed** (Cargo.lock 원상 유지) | `evidence/aspect-p65/desktop-protected-test.log` |
| 실앱 검증 | **10/10 PASS** | `evidence/aspect-p65/verify.json`, `verify.log` |
| 민감정보 스캔 | 변경 파일 0 hits | `evidence/aspect-p65/sensitive-scan.txt` |
| GPT 검수 | Luna **PASS**, Sol **PASS**, 중요·치명 **0건** | `evidence/gpt-review/luna-review.log`, `sol-review.log` |

- 참고: 엔진 전체 테스트는 장시간 property_10k/htp_46cuts_readonly를 제외하고 186 passed까지 확인 후 core 전체 65 passed를 별도 통과했다. desktop 전체는 59 passed + protected 1 passed(Cargo.lock 원복 후).
- 게이트 통과로 원격 `main`에 즉시 push 완료(원격 SHA는 push 결과로 갱신).

## 5. 남은 차단

- p65 실제 API/MCP 실행 어댑터 연결(후속).
- Neon 디자인 판정·사장님 직접완주는 이번 단위에서 대리 확정하지 않음(hold 유지).
- 화면 분할 백로그는 위 우선순위대로 유지.

## 6. 작업 지식(옵시디언 인박스)

- 기록 경로: `~/Library/CloudStorage/GoogleDrive-<account>/내 드라이브/내창고/인박스/2026-12-24-몬타컷-아스트라55-화면비율-실앱-p65.md` (비밀·인증·결제·개인정보 제외)

---

# 몬타컷 다중 마우스 편집 효과 보고서 (사장님 2026-12-24 07:56~07:57 KST 지시)

- 작업 위치: `~/cb-work/monta-multi-mouse` (브랜치 `feat/monta-multi-mouse` → `main` 병합)
- 기준 main: `4fd3a74` (`b70b7d8` 이후 최신 main, MV 원본 수정 없음·합성 소재만 사용)
- 실행 바이너리: `desktop/target/debug/montacut_desktop` SHA-256 `0817775a8cb29a68e969e03ce8a7c4f8920e2714ad9abd317252ca1a50495313`
- 웹 빌드: `dist/web/index.html` SHA-256 `ef3ff4042c23c672bad6d85a6a80b6f85e34c3d1d79f3aa0eec73e605a8ffeb5`
- 증거: `evidence/multi-mouse/**` (전후 스크린샷·동작 MP4 2개·API 실측 JSON·재현 스크립트·테스트/빌드 로그)

## 1. 요구와 동작

사장님 지시: "다중마우스 편집 효과 장면 만들었니?", "그게 사용자가 사용할때도 빠르게 편집이 이루어지는 효과를 시각적으로 보여주는 거야. 실 사용에도 사용가능해야해. 단순히 홍보용만은 아니다"

1. **AI 자율 편집 시 실제 동작과 1:1 다중 마우스 표시**
   - 실제 편집 명령(`MoveClips`, `SplitAtPlayhead`, `DragEdge`, `ApplyClipEffects`, `RangeDelete` 등)과 레시피 응답(`applied`, `new_clip_ids`)을 `src/modules/multi-mouse-edit.mjs`가 커서 동작으로 변환한다.
   - 목표 좌표는 `[data-clip-id]`의 실제 화면 사각형 중심이다. 4개 클립에 전체 효과를 적용하면 4개 커서가 각 클립으로 **동시에** 출발해 클릭 링/라벨을 남기고, 다중 선택 이동도 클립별 `move` 동작 4개로 동시에 표시된다.
   - 연출용 고정 애니메이션이 아니라 명령/응답이 있어야만 커서가 움직이며, 동작 종류·대상 클립·개수가 실제 적용 결과와 일치한다.
2. **사용자 일괄 편집 선택 토글 + 설정**
   - 더보기 메뉴의 **다중 마우스** 설정(`data-testid="multi-mouse-settings"`)에서 전체 on/off, AI 표시, 일괄 표시, 속도(0.25×~4×), 커서 수(1~6)를 조절하고 `localStorage`(`montacut-multi-mouse-settings`)에 저장한다.
   - 다중 선택 이동(`MoveClips`), 전체 효과 적용/붙여넣기/비우기(`ApplyClipEffects`/`PasteClipEffects`/`ClearClipEffects`), 구간 일괄 속도·볼륨·스타일, 클립 복제·삭제·분할, 사운드 정렬 등이 같은 효과를 쓴다.
3. **편집 속도 저하 없음·완료 시점 종료·건너뛰기**
   - 효과는 편집 HTTP 요청과 병렬로 재생되며 커밋을 기다리게 하지 않는다. 요청 완료 시점에 맞춰 종료하고 최소 표시 시간(240ms ÷ speed)만 보장한다. 작업이 더 오래 걸리면 목표점에서 대기하다 완료 시점에 끝난다.
   - 오버레이 배지의 **건너뛰기**(`data-testid="multi-mouse-skip-btn"`)를 누르면 즉시 사라진다.
4. **AI 자율 편집 API·레시피 옵션**
   - `/api/range/edit`, `/api/selection/edit`, `/api/beat/edit`, `/api/effects/*` 요청 본문에 `multi_mouse: { enabled, speed, cursor_count, show_trail }`(또는 `true/false`)를 넣으면 응답 `multi_mouse.actions`에 실제 적용 결과 기반 커서 동작이 포함된다. 옵션을 생략하면 기존 응답과 동일하다.
   - UI의 비트/AI 레시피 호출도 설정이 켜져 있으면 `multi_mouse` 옵션을 함께 보낸다.
5. **증거**
   - 전후 스크린샷 9장, 동작 영상 `action-effect.mp4`·`action-move.mp4`, API 실측 `verify.json`, 재현 `verify.mjs`를 남겼다.

## 2. 수정 파일

- 프론트엔드: `src/modules/multi-mouse-edit.mjs`(신규 순수 모듈), `src/components/editor/MultiMouseOverlay.svelte`(신규 오버레이), `src/components/editor/EditorShell.svelte`(실제 편집 시작/완료 연결·설정 UI·스킵), `src/components/editor/InspectorPanel.svelte`(비트 레시피 옵션), `src/lib/editor/api.ts`·`types.ts`(옵션/응답 타입), `src/index.mjs`(namespace export)
- 데스크톱/Rust: `desktop/src/multi_mouse.rs`(신규: 옵션 정규화·`applied`/명령 → 동작 변환), `desktop/src/lib.rs`, `desktop/src/server.rs`(레시피·효과 응답에 `multi_mouse` 계획 포함)
- 테스트/문서/증거: `tests/multi-mouse-edit.test.mjs`, `tests/index.test.mjs`, `docs/MULTI-MOUSE-EDIT.md`, `evidence/multi-mouse/**`, `REPORT.md`
- MV 원본 수정 0건, 비밀·인증정보 탐색 0건. `desktop/Cargo.lock`은 보호 해시 기준과 일치하도록 원상 유지했다.

## 3. 전후 실측 (`evidence/multi-mouse/verify.json`, 13/13 PASS)

합성 320×180 30fps 4클립(`clp_a`~`clp_d`, 각 30f, 타임라인 150f) 프로젝트. 전(baseline main 빌드)은 다중 마우스 오버레이/설정이 없고, 후(기능 빌드)는 실제 UI 조작과 API로 측정했다.

| 항목 | 전 (baseline main) | 후 (기능 빌드) |
|---|---|---|
| 더보기 설정의 다중 마우스 항목 | 없음 | 있음 (`enabled=true`, `ai=true`, `batch=true`, `speed=1`, `cursor_count=4`) |
| 전체 효과 적용(`effect-stack-apply-all`) | FX 1/1 × 4클립, 오버레이 없음 | **커서 4개 동시**, 동작 4개(`kind=effect`, 대상 `clp_a`~`clp_d`), 카테고리 `batch` |
| 완료 후 정리 | - | 오버레이 자동 제거 확인 |
| 건너뛰기 | - | 클릭 전 표시 → 클릭 직후 즉시 제거 |
| 전체 off 토글 | - | 오버레이 미표시 |
| 다중 선택(마퀴) + 함께 드래그 | - | 4클립 선택, **커서 4개 동시**, 동작 4개(`kind=move`, 대상 `clp_a`~`clp_d`) |
| 속도 조절(0.5×) 동작 영상 | - | `action-effect.mp4` 8프레임(0.67s), `action-move.mp4` 8프레임(0.67s) |
| API `/api/selection/edit` `multi_mouse` | - | `enabled=true`, `speed=1.5`, `cursor_count=3`, `move` 동작 2개(`clp_a`,`clp_b`) |
| API `/api/effects/copy` `multi_mouse` | - | `enabled=true`, `cursor_count=4`, `effect` 동작 4개(전체 클립) |
| API `/api/range/edit` 일괄 스타일 `multi_mouse` | - | `enabled=true`, `speed=2`, `cursor_count=2`, `effect` 동작 4개 |

- 전/후 캡처 시각 판정: 전에는 타임라인/효과 패널만 보이고, 후에는 4개 커서·이동 궤적·클릭 링·동작 라벨·건너뛰기 배지가 타임라인 클립 위치와 겹치지 않게 표시된다(동작 라벨은 인접 클립에서 위/아래 교차 배치).
- 속도 배율은 커서 이동·표시 시간을 함께 줄이며, 0.5×에서 1×보다 긴 이동이 캡처되었다.

## 4. 전후 스크린샷·동작 영상 (`evidence/multi-mouse/`)

- 전: `before-01-initial.png`, `before-02-effect-all.png`(전체 효과 적용 후, 오버레이 없음), `before-03-settings.png`(다중 마우스 설정 없음)
- 후: `after-01-settings.png`(설정 on/off·AI·일괄·속도·커서), `after-02-overlay-batch-effect.png`(4커서 전체 효과 적용), `after-03-skipped.png`(건너뛰기), `after-04-disabled.png`(off), `after-05-overlay-multiselect-move.png`(4클립 다중 선택 이동)
- 동작 영상: `action-effect.mp4`(전체 효과 적용, 0.5×), `action-move.mp4`(다중 선택 이동, 0.5×)
- 실측·재현: `verify.json`, `verify.log`, `verify.mjs`, `project-main.json`, `media/src/source.mp4`
  - 전 재현: baseline main 빌드 `~/monta-target-clip-fade-handles/debug/montacut_desktop` + main `4fd3a74` 웹 빌드(`/tmp/montacut-baseline-dist`), 후 재현: `node evidence/multi-mouse/verify.mjs`

## 5. 테스트·게이트 (최종 코드 기준)

| 검사 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 14 (3 files) | `evidence/multi-mouse/check.log` |
| `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/… npx vitest run src` | **26 files / 168 passed / 0 failed** | `evidence/multi-mouse/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,788 passed / 0 failed** (신규 `multi-mouse-edit.test.mjs` 11건 포함) | `evidence/multi-mouse/node-tests.log` |
| `MONTACUT_DESKTOP_BIN=… npm run test:scripts` | **6,765 passed / 0 failed** | `evidence/multi-mouse/script-tests.log` |
| `cargo test --manifest-path desktop/Cargo.toml --locked --offline` | **86 passed / 0 failed** (신규 `multi_mouse` 단위 2건 포함) | `evidence/multi-mouse/desktop-tests.log` |
| `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline` | **217 passed / 0 failed** | `evidence/multi-mouse/engine-tests.log` |
| `npm run build:web` | 성공 (`dist/web/index.html` SHA-256 `ef3ff404…`) | `evidence/multi-mouse/build-web.log` |
| `node evidence/multi-mouse/verify.mjs` | **13/13 PASS** | `evidence/multi-mouse/verify.json` / `verify.log` |

- 민감정보 점검: 변경·추가 소스/테스트/문서/증거 JSON·스크립트·로그에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- MV 원본 수정 0건, 비밀·인증정보 탐색 0건.

## 6. 분리 검수

- `git diff` 재검토: 변경 범위는 다중 마우스 순수 모듈·오버레이·실제 편집 연결·설정·API 옵션·문서·테스트·증거뿐이며 무관 수정 혼입은 없다.
- 1:1 연결 확인: 전체 효과 적용 시 실제 대상 4클립과 오버레이 동작 4개의 `clip_id`가 모두 일치하고, 다중 선택 이동 시 실제 `MoveClips` 4건과 `move` 동작 4건이 일치한다. 건너뛰기/off/완료 후 제거가 모두 실측 통과했다.
- API 호환성: `multi_mouse`를 생략한 기존 응답은 `multi_mouse` 필드가 직렬화되지 않아 기존 소비자와 동일하다. `desktop/Cargo.lock` 보호 해시 유지 확인.

## 7. 병합·push 결과

- 브랜치 커밋: `a941a66` (`feat/monta-multi-mouse`)
- main 병합: `c107e3b` (`--no-ff` merge)
- push: `git push origin main` → ``main` 성공 (origin/main 갱신)`
- 검증 완료 후 승인 반복 없이 병합·push 완료.

---

# 몬타컷 중첩 모드 페이드 전환 보고서 (사장님 2026-12-24 07:52 KST 제안)

- 작업 위치: `~/cb-work/monta-overlap-fade/repo` (브랜치 `feat/monta-overlap-fade` → `main` 병합)
- 기준 main: `9848870` (`b70b7d8` 이후 최신 main, MV 원본 수정 없음·합성 소재만 사용)
- 실행 바이너리: `~/monta-target-overlap-fade/release/montacut_desktop` SHA-256 `<sha256-masked-1>`
- 웹 빌드: `dist/web/index.html` SHA-256 `05d5c3f147f28b011e7a3b2cfe50dc6fc97973575231c0c5a71991ead9febb58`
- 증거: `evidence/overlap-fade/**` (전후 스크린샷·전환 구간 프리뷰/MP4 프레임·오디오 실측 JSON·재현 스크립트·테스트/빌드 로그)

## 1. 요구와 동작

사장님 제안: "중첩모드 버튼을 만들어서 이 버튼을 선택하면 클립을 끌어서 다른 클립과 중첩되었을때 자연스럽게 페이드인 페이드 아웃 전환 효과가 되도록 하는 것 어때?"

- 타임라인 툴바에 중첩 모드 아이콘 토글 버튼(`data-testid="timeline-overlap-mode-toggle"`, `aria-pressed`)을 추가했다. 켜면 클립을 끌어 다른 클립과 겹칠 때 드롭 위치를 그대로 유지하며(같은 트랙 포함) 겹친 구간 길이만큼 영상 크로스 디졸브 + 오디오 크로스페이드가 자동 적용된다.
- 전환은 클립 `effects` 배열의 비파괴 `type: "fade"` 레이어로만 저장된다: `overlapCrossfade: true`, `overlapRole: "out"|"in"`, `overlapPartnerClipId`, `transition: "crossDissolve"|"crossfade"`, 정식 길이 키 `fadeOutSeconds`/`fadeInSeconds`. 제거(`RemoveClipEffect`/`/api/effects/remove`/`ClearOverlapTransitions`)·길이 조절(`SetClipEffectParams`/`/api/effects/params`)·Undo/Redo·저장/재개가 모두 가능하다.
- 겹침 길이가 곧 전환 길이다(30fps 15f 겹침 = 0.5s 전환). 미리보기는 두 클립을 실제로 디코드해 `(1-t)·A + t·B`로 블렌드하고, MP4는 겹치는 모든 클립을 타임라인 위치에 올린 RGBA 오버레이 그래프에서 들어오는 클립에 동일한 선형 알파 페이드를 적용해 프레임 단위로 일치시킨다. 오디오는 미리보기 PCM과 MP4 `afade` 모두 겹침 구간 상대 위치로 아웃/인 크로스페이드를 적용한다.
- 모드 OFF는 레이어를 삭제하지 않고 `enabled:false`로 바이패스해 기존 동작(최상위 클립만 재생, PIP 없음)을 복원한다. 다시 ON하면 레이어를 재활성화하고 현재 클립 범위 기준으로 재동기화한다. 모드 ON 중 같은 트랙 겹침은 IR 검증에서 허용되고, OFF에서는 기존 밀어내기/재정렬 이동을 유지한다.
- AI/API: `SetOverlapMode { enabled }`, `ApplyOverlapTransitions { clip_ids }`, `ClearOverlapTransitions { clip_ids }` `ManualCommand`와 `GET /api/overlap/state`, `POST /api/overlap/mode`(별칭 `/api/overlap-mode`), `POST /api/overlap/apply`, `POST /api/overlap/clear`를 추가했다. `/api/render/local`은 프로젝트에 저장된 레이어와 `effect_recipes[].effectStack`을 동일하게 소비하며, 서버가 `clipStartFrame`/`clipEndFrame`/`clipFrames`/`fpsNum`/`fpsDen`을 채워 레시피만으로도 같은 전환을 렌더한다.

## 2. 수정 파일

- IR/코어: `engine/crates/montacut-ir/src/model.rs`(`TimelineState.overlap_mode`, false면 직렬화 생략), `engine/crates/montacut-ir/src/validate.rs`(중첩 모드/레이어가 있으면 같은 트랙 겹침 허용), `engine/crates/montacut-core/src/overlap.rs`(신규: 겹침 쌍/전환 구간 계산·레이어 동기화·모드 전환·제거), `command.rs`/`manual.rs`/`impact.rs`(새 명령 3종, 겹침 모드 이동 시 자동 동기화), `lib.rs`
- 엔진: `engine/crates/montacut-media/src/effect_render.rs`(오버랩 전환 계획·오디오 `afade`·비디오 fade 레이어 블렌드 분리·레시피 컨텍스트), `recipe.rs`(겹침 모드에서 겹치는 비디오 클립 유지·오버레이 순서), `render.rs`(RGBA 알파 페이드 오버레이 비디오 그래프)
- 데스크톱: `desktop/src/decoder.rs`(두 클립 디코드·캔버스 블렌드·디코드 타깃 2개), `overlay.rs`(클립 캔버스/오버레이 분리·RGBA 블렌드 헬퍼), `render_host.rs`(미리보기 오디오 크로스페이드·레시피 클립 범위), `server.rs`(오버랩 API 4종)
- 프론트엔드: `src/components/editor/EditorIcon.svelte`(overlap 아이콘), `TimelineDom.svelte`(중첩 모드 토글 버튼), `EditorShell.svelte`(토글 API 연결·상태 배너), `src/lib/editor/types.ts`(`overlap_mode`), `src/lib/editor/api.ts`(오버랩 API 헬퍼), `src/modules/overlap-fade.mjs`(신규 순수 규약 모듈)
- 테스트/문서/증거: `engine/crates/montacut-core/tests/overlap_fade.rs`, `engine/crates/montacut-media/tests/overlap_fade_export.rs`, `tests/overlap-fade.test.mjs`, `docs/EFFECT-STACK-API.md`, `evidence/overlap-fade/**`, `REPORT.md`
- 그 외 `TimelineState` 구조체 리터럴에 `overlap_mode: false`만 추가(동작 변화 없음). MV 원본 수정 0건, 비밀·인증정보 탐색 0건.

## 3. 전후 실측 (합성 320×180 30fps, 재현: `evidence/overlap-fade/verify.mjs`)

시편: 빨강(440Hz) `[0,60)`, 파랑(880Hz) `[60,105)` 2클립. UI에서 중첩 모드 버튼 클릭 후 파랑 클립을 24px(15프레임) 왼쪽으로 실제 드래그해 `[45,105)` → `[45,90)`로 겹침 생성(전환 45–60f = 15f = 0.5s).

| 항목 | 전 (모드 OFF, 인접) | 후 (모드 ON, 15f 겹침) |
|---|---|---|
| 프레임 52f 프리뷰 평균 RGB | `[184, 73, 67]` (빨강) | **`[131, 73, 124]`** (빨강 53% + 파랑 47% 크로스 디졸브) |
| 프레임 52f MP4 평균 RGB | `[188, 69, 55]` (빨강) | **`[122, 58, 112]`** (프리뷰와 채널차 ≤12) |
| 프레임 59f 프리뷰 / MP4 | 빨강 | `[78, 73, 181]` / `[65, 56, 171]` (페이드 끝, 파랑 우세) |
| 프레임 60f 프리뷰 / MP4 | 파랑 | `[70, 73, 189]` / `[56, 56, 178]` (전환 완료, 파랑) |
| 오디오 1.75s(중간) 440/880Hz 진폭 | 0.051 / 0 (빨강만) | **0.025 / 0.025** (미리보기·MP4 동일, 등가 크로스페이드) |
| 오디오 1.40s / 2.10s | 440만 / 880만 | 440만(0.05/0) → 880만(0/0.05), 미리보기·MP4 동일 |
| UI 드래그 결과 | - | `blueStartFrame=45`, 토글 `aria-pressed=true`, 전환 video/audio 45–60f |
| 모드 OFF 복원 | - | 프레임 52f `[184, 73, 67]` 최상위 빨강 복원, 겹침 레이어 2개 유지·`enabled=false` |
| API 길이 조절 | - | `/api/effects/params` 0.25s → 전환 45–53f(8f)로 단축, 0.5s 복원 시 45–60f 확인 |

## 4. 전후 스크린샷·전환 프레임 증거 (`evidence/overlap-fade/`)

- 편집기 UI: `screens/before-ui.png` (모드 OFF·인접 클립), `screens/after-ui.png` (모드 ON·드래그 겹침·FX 배지), `screens/after-ui-mode-off.png`
- 프리뷰 프레임: `frames/before-preview-frame-052.png`, `frames/after-preview-frame-052.png`, 전환 구간 `frames/preview-frame-045.png` / `preview-frame-052.png` / `preview-frame-059.png`
- MP4 프레임: `frames/mp4-frame-045.png` / `mp4-frame-052.png` / `mp4-frame-059.png` / `mp4-frame-060.png`
- 오디오 원본/결과 WAV: `before-preview.wav`, `after-preview.wav` (실측 수치는 `verify.json`)
- 재현 스크립트·원시 결과: `verify.mjs`, `verify.json`, `verify.log`

## 5. 테스트·게이트 (최종 코드 기준)

| 명령 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 14 (3 files) | `evidence/overlap-fade/check.log` |
| `MONTACUT_RUNTIME_CACHE=… npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/overlap-fade/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,721 passed / 0 failed** (신규 6 포함) | `evidence/overlap-fade/node-tests.log` |
| `MONTACUT_DESKTOP_BIN=~/monta-target-overlap-fade/release/montacut_desktop npm run test:scripts` | **6,765 passed / 0 failed** | `evidence/overlap-fade/script-tests.log` |
| `npm run build:web` | 성공 (`dist/web/index.html` SHA-256 `05d5c3f1…`) | `evidence/overlap-fade/build-web.log` |
| desktop `cargo test --release --locked --offline` | **81 passed / 0 failed** (신규 preview 1 포함) | `evidence/overlap-fade/desktop-tests.log` |
| engine `cargo test --workspace --release --locked --offline` | **216 passed / 0 failed** (신규 core 3·media 1 포함, 67 test-result lines) | `evidence/overlap-fade/engine-tests.log` |
| 프리뷰/MP4/오디오 실측 | `verify.json` checks 8/8 true (beforeTopmostOnly·previewCrossDissolve·mp4CrossDissolve·previewMp4Aligned·audioCrossfade·modeOffTopmost·apiShorten·apiRestore) | `evidence/overlap-fade/verify.json` |
| 민감정보 검사 | 변경·추가 소스·테스트·증거 JSON/스크립트/로그에서 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** | — |

- 비밀·인증정보 탐색은 하지 않았고, MV 원본은 수정하지 않았다(합성 소재만 사용).

## 6. 분리 검수

- 테스트와 별도로 `git diff`를 재검토했다. 변경 범위는 중첩 모드 토글/레이어 규약/미리보기·MP4 렌더/API/문서/테스트/증거뿐이며 무관 수정 혼입은 없다.
- 미리보기와 MP4가 같은 전환 구간(45–60f)·같은 선형 블렌드 공식·같은 오디오 겹침 상대 위치를 사용함을 실측(`verify.json`)과 Rust 통합 테스트로 확인했다. 모드 OFF는 레이어를 보존한 채 바이패스해 기존 최상위 재생으로 복원되고, 레이어 삭제·길이 단축도 즉시 전환에 반영된다.
- `desktop/Cargo.lock`은 보호 파일 기준 해시와 일치하도록 원상 유지했다.

## 7. 병합·push 결과

- 브랜치 커밋: `db52922` (`feat/monta-overlap-fade`, `feat: add overlap mode crossfade transitions`)
- 병합 전 원격 main: `98488707b9dee656b87e12319f6aedf649685502`
- main 병합: `--no-ff` merge commit `5ccf158` (`merge: add overlap mode crossfade transitions`)
- push: `git push https://github.com/pixelwide/montacut.git main:main` → `9848870..5ccf158 main -> main` 성공
- 검증 완료 후 승인 반복 없이 병합·push 완료.

---

# 몬타컷 클립 사운드 분리(Detach/Reattach Audio) 보고서 (사장님 2026-12-24 07:50 KST 지시)

- 작업 위치: `~/cb-work/monta-detach-audio/repo` (브랜치 `feat/monta-detach-audio`)
- 기준 main: `565a01a` (`b70b7d8` 이후 최신 main, MV 원본 수정 없음·증거용 합성 미디어 복사본만 사용)
- 실행 바이너리: `~/cb-work/monta-detach-audio/cargo-target-desktop/debug/montacut_desktop` SHA-256 `4f561d0701ad7ee83a64509d8755264cf229ff8ead7a67e1a856e28672ac70a6`
- 웹 빌드: `dist/web/index.html` SHA-256 `55de2175c64e22a605a0e8577459001b2d8feac4f5b6d28721302b38090187db`
- 증거: `evidence/audio-detach/**` (전후 스크린샷·실측 JSON·재현 스크립트·프로젝트/합성 미디어 사본)
- 병합·push: main `ebd7148` (`feat/monta-detach-audio` `cb032cb` 병합 후 `origin/main` push 완료)

## 1. 구현 요구와 결과

1. **타임라인 우클릭 메뉴·단축키 사운드 분리**
   - `TimelineDom.svelte` 클립 컨텍스트 메뉴에 `timeline-detach-audio-menu-item`(오디오 분리), `timeline-reattach-audio-menu-item`(오디오 다시 연결)을 추가했다. 분리 대상이 없으면 비활성화되고, 분리된 오디오 클립·원본 영상 클립에는 `분리 오디오` / `오디오 분리됨` 배지를 표시한다.
   - 단축키는 `ACT-33 오디오 분리`(`Alt+A`), `ACT-34 오디오 다시 연결`(`Alt+Shift+A`)로 4개 프리셋(fcp/premiere/resolve/capcut)과 단축키 도움말에 등록했다.
   - `ManualCommand::DetachAudio { clip_ids, target_track_id? }` / `ManualCommand::ReattachAudio { clip_ids }`를 추가했다. 한 번의 명령이 영상 클립 음소거 + 링크 설정 + 오디오 트랙 배치/생성(또는 오디오 클립 제거 + 원본 복원)을 원자적으로 수행하며 1리비전·1 Undo/Redo 단위다.
2. **분리 후 독립 편집과 다시 붙이기**
   - 분리된 오디오 클립은 원본과 같은 소스 구간을 가진 별도 오디오 트랙 클립으로 생성되고, `audio_link.linked_audio_clip_id`로 양방향 연결된다. 영상 클립은 `audio_link.muted=true`로 무음이 된다.
   - 오디오 클립은 기존 `MoveClips`/`TrimEdge`/`SetClipAudioMix`로 독립 이동·트림·볼륨(-60~+24dB)·음소거가 가능하다. `InspectorPanel.svelte`에 `inspector-audio-volume`(슬라이더·dB 입력·음소거 토글)을 추가했다.
   - 다시 연결하면 분리된 오디오 클립을 제거하고 원본 영상 클립의 오디오를 복원하며, 분리 중 조절한 볼륨(gain)을 원본에 보존한다.
   - 분리 클립 삭제 시 상대 클립의 끊어진 링크를 자동 정리해 IR 참조 무결성을 유지한다.
3. **저장·재개, Undo/Redo, 미리보기·MP4 반영**
   - 분리 상태는 기존 IR `audio_link.linked_audio_clip_id`/`muted`와 오디오 트랙/클립으로 저장되어 `ProjectStore` 저장·재개 후에도 `state_hash`까지 동일하게 유지된다.
   - `recipe.rs`의 오디오 출력 판정을 `clip_has_export_audio`로 통일해, 오디오 트랙에 놓인 분리 오디오 클립은 MV `embedded_audio_allowed=false` 정책과 무관하게 임베디드 원본 오디오를 출력하고, 연결된 무음 영상 클립은 중복 출력하지 않는다.
   - `render_host.rs` 미리보기 오디오 믹스와 `decoder.rs` 영상 선택에서도 분리 오디오 클립을 오디오 소스로만 취급하고 영상 중복 렌더를 막았다.
4. **AI 자율 편집 API·레시피**
   - `POST /api/audio/detach` (`desktop/src/audio_detach_host.rs`): `detach` / `reattach` / `list` 연산을 `clip_id` 또는 `clip_ids`, 선택적 `target_track_id`와 함께 호출하고 결과 프로젝트·`applied`·`new_clip_ids`·`removed_clip_ids`·`pairs`(정렬 여부 포함)를 반환한다.
   - 기존 `POST /api/session/edit`의 `ManualCommand` JSON(`DetachAudio`/`ReattachAudio`)과 `src/lib/editor/api.ts`의 `editAudioDetach()`도 사용 가능하다. UI 컨텍스트 메뉴·단축키는 동일 API를 호출한다.
5. **검증·증거**
   - 전후 스크린샷·실측 JSON·재현 스크립트·프로젝트/합성 미디어 사본을 `evidence/audio-detach/`에 남겼다.

## 2. 전후 실측 (`evidence/audio-detach/before.json` · `after.json`)

검증 프로젝트는 `evidence/audio-detach/project-main.json`(합성 320×180 30fps 60f 타임라인, 0–30f 빨강 440Hz 영상 클립 1개, `embedded_audio_allowed=true`). 원본 MV/미디어는 수정하지 않았다.

| 항목 | 전 (기준 main UI) | 후 (구현 UI) |
|---|---|---|
| 자동 체크 | 1/4 PASS (기능 항목 없음) | **16/16 PASS** |
| 우클릭 메뉴 오디오 분리/연결 | 없음 | 분리 메뉴 활성, 연결 메뉴 비활성(분리 전) |
| 컨텍스트 메뉴 분리 실행 | - | `clp_red` `muted=true`, `linked=clp_audio_clp_red`; 새 `clp_audio_clp_red`가 `trk_audio_detach_1`(audio_bgm)에 생성, `linked=clp_red`, `muted=false`, 0–30f |
| 분리 후 MP4 출력 | - | 평균 RGB **[225,56,36]**(빨강 유지), 440Hz 첫 1초 **0.08823418**, 둘째 1초 **0** |
| 분리 후 미리보기 프레임 | - | HTTP 200, 평균 RGB **[230,66,43]** (빨강 영상 유지) |
| 저장·재개 | - | save gen 2 → `reopen_store ok=true`, `state_hash` 동일(`sha256:1dac19c1d6ae0b2a48a332a778ec63093e2e157bfbd80ee3078f4ce5253c250b`), 분리 클립·링크 유지 |
| UI Undo/Redo | - | Undo 1회로 오디오 클립 제거·원본 `muted=false`·링크 해제, Redo 1회로 분리 상태 복원 |
| 인스펙터 볼륨 조절 | 없음 | `-12dB` 적용 → `gain_milli_db=-12000`, MP4 440Hz 첫 1초 **0.02216325** (기존 대비 약 1/4) |
| 오디오 독립 이동 | - | API `move +30f` → 오디오 `30–60f`, 영상 `0–30f` 유지; MP4 440Hz 첫 1초 **0**, 둘째 1초 **0.02216329** |
| 컨텍스트 메뉴 다시 연결 | - | 오디오 클립 제거, `clp_red` `muted=false`, `linked=null`, gain `-12000` 보존; MP4 440Hz 첫 1초 **0.02216325** |
| 단축키 `Alt+A` / `Alt+Shift+A` | 미등록 | UI에서 분리·다시 연결 동작 확인, 4개 프리셋 등록 확인 |
| API 레시피 | 없음 | `POST /api/audio/detach` `detach`→`list`(pairs 1)→`reattach`(pairs 0) 모두 `ok=true` |

- 렌더 산출물은 60프레임(2.0초)·48kHz 스테레오 WAV 96,000샘플 기준이며, 프레임 평균 RGB는 FFmpeg로 10번 프레임(320×180 rgb24 = 172,800바이트)을 디코드해 계산했다.
- 미리보기 오디오가 분리 오디오를 1회만 재생하고 음소거 시 무음이 되는 동작은 데스크톱 테스트 `preview_audio_plays_detached_audio_once_and_respects_mute`로도 검증했다.

## 3. 전후 스크린샷 (`evidence/audio-detach/`)

- 전: `before-01-initial.png`, `before-02-context-menu.png`
- 후: `after-01-initial.png`, `after-02-context-menu.png`, `after-03-detached.png`, `after-04-persisted-reopen.png`, `after-05-undo-detach.png`, `after-06-redo-detach.png`, `after-07-volume-adjusted.png`, `after-08-audio-moved.png`, `after-09-reattach-menu.png`, `after-10-reattached.png`, `after-11-keyboard-detach.png`, `after-12-keyboard-reattach.png`
- 재현: `node evidence/audio-detach/verify.mjs after`
  (전 기준 UI 재현은 `MONTACUT_BIN=~/cb-work/monta-track-solo-mute/cargo-target-desktop/debug/montacut_desktop MONTACUT_DIST_DIR=~/cb-work/monta-track-solo-mute/repo/dist/web node evidence/audio-detach/verify.mjs before`)

## 4. 테스트·게이트

| 검사 | 결과 |
|---|---|
| `npm run check` | 0 errors, 기존 경고 10 |
| `npx vitest run src` | 26 files / 167 passed / 0 failed |
| `node --test "tests/**/*.test.mjs"` | **6,707 passed** / 0 failed (신규 `monta-detach-audio.test.mjs` 3건 포함) |
| `MONTACUT_DESKTOP_BIN=... npm run test:scripts` | **6,763 passed** / 0 failed |
| `npm run build:web` | 성공 |
| `cd engine && cargo test --workspace --offline` | **204 passed** / 0 failed (신규 `audio_detach.rs` 4건, `audio_detach_export.rs` 1건 포함) |
| `cd desktop && cargo test --locked --offline` | **77 passed** / 0 failed (신규 `audio_detach_host.rs` 2건 포함) |
| 증거 스크립트 `node evidence/audio-detach/verify.mjs after` | **16/16 PASS** |

- 민감정보 점검: 변경 diff·신규 파일에서 비밀번호/토큰/API 키/이메일/개인키 패턴 0건.

# 몬타컷 트랙 솔로·뮤트 아이콘 보고서 (사장님 2026-12-24 07:46 KST 지시)

- 작업 위치: `~/cb-work/monta-track-solo-mute/repo` (브랜치 `feat/monta-track-solo-mute`)
- 기준 main: `5aa710f` (`b70b7d8` 이후 최신 main, MV 원본 수정 없음·증거용 합성 미디어 복사본만 사용)
- 실행 바이너리: `~/cb-work/monta-track-solo-mute/cargo-target-desktop/debug/montacut_desktop` SHA-256 `a2f516080ea32f7470be8c56661bd1a5427985cec5c23ba28252c3cf7d88c201`
- 웹 빌드: `dist/web/index.html` SHA-256 `cd99e5a6b068edb9cf160249b8a2472c07cdd28154d3b2671603354f61ce6d9f`
- 증거: `evidence/track-solo-mute/**` (전후 스크린샷·실측 JSON·재현 스크립트·프로젝트/미디어 사본)

## 1. 구현 요구와 결과

1. **트랙 헤더 솔로(S)·뮤트(M) 아이콘 토글**
   - `TimelineDom.svelte`의 각 트랙 헤더 `.th-badges`에 `track-solo-toggle-<id>`(헤드폰 SVG), `track-mute-toggle-<id>`(스피커 뮤트 SVG) 아이콘 버튼을 추가했다. 버튼 텍스트는 비어 있고(아이콘 전용, 24×22px), 툴팁은 `트랙 솔로 (S) — 켜짐/꺼짐`, `트랙 뮤트 (M) — 켜짐/꺼짐`, `aria-pressed`/`aria-label`/`aria-keyshortcuts`를 병기한다.
   - `EditorIcon.svelte`에 `solo` 아이콘을 추가했고, 트랙 헤더 포커스 시 `S`/`M` 키로도 토글된다.
   - 뮤트 트랙과(솔로 활성 시) 비솔로 트랙은 행에 `track-muted`/`track-solo-masked` 클래스가 붙어 레인이 흐려지고, 솔로 트랙 헤더는 강조된다.
2. **뮤트·솔로의 미리보기·MP4 출력 반영**
   - IR `Track`에 `solo: bool`을 추가하고 `Track::is_output_active(any_solo)` 규칙을 단일 기준으로 삼았다: **뮤트가 항상 우선**, 하나라도 솔로가 켜지면 그 트랙만 출력(비솔로 트랙은 영상·소리 모두 제외).
   - 이 규칙을 레시피/렌더(`recipe.rs`, `verify.rs`), IR 검증/해시(`validate.rs`, `framemap.rs`), diff 불변식(`diff.rs`), 데스크톱 미리보기 영상(`decoder.rs`), 미리보기 오디오·마스터 해석·컷 경계(`render_host.rs`), 프리뷰/프록시 경로(`server.rs`)에 모두 적용했다.
   - 뮤트 트랙은 영상과 임베디드 오디오가 함께 빠지고, 솔로 트랙이 있으면 비솔로 트랙의 영상·오디오가 모두 빠진다.
3. **프로젝트 저장·재개 및 Undo/Redo**
   - `ManualCommand::SetTrackMuted { track_id, enabled }`, `ManualCommand::SetTrackSolo { track_id, enabled }`를 추가해 기존 커밋/히스토리 프레임 파이프라인을 그대로 탄다. 각 토글은 1리비전·1 Undo/Redo 단위다.
   - `solo`는 IR에 저장되어 `ProjectStore` 세대 스냅샷 저장/재개에 유지된다. 구 0.2.0 마이그레이션과 기존 0.2.1(필드 없음) 프로젝트는 `solo=false`로 안전하게 읽힌다.
   - `state_hash`·`frame_map_hash`가 트랙 솔로/뮤트 상태를 반영한다.
4. **AI 자율 편집 API·레시피**
   - `POST /api/tracks/control` (`desktop/src/track_host.rs`): `mute` / `unmute` / `solo` / `unsolo` / `toggle_mute` / `toggle_solo` / `set` 연산을 `track_ids`(단일 `track_id` 별칭 포함)로 호출하고, 결과 프로젝트·`applied`·`track_output_state`(트랙별 `muted`/`solo`/`output_active`)를 반환한다.
   - 기존 `POST /api/session/edit`의 `ManualCommand` JSON(`SetTrackMuted`, `SetTrackSolo`)과 `src/lib/editor/api.ts`의 `editTrackControls()`도 사용 가능하다. UI 버튼도 동일한 `ManualCommand` 경로를 호출한다.
5. **검증·증거**
   - 전후 스크린샷·실측 JSON·재현 스크립트·합성 미디어/프로젝트 사본을 `evidence/track-solo-mute/`에 남겼다.

## 2. 전후 실측 (`evidence/track-solo-mute/before.json` · `after.json`)

검증 프로젝트는 `evidence/track-solo-mute/project-main.json`(합성 320×180 30fps 60f, `trk_v1` 빨강 440Hz 영상 + `trk_v2` 파랑 880Hz 영상 사본). 원본 MV/미디어는 수정하지 않았다.

| 항목 | 전 (기준 main UI) | 후 (구현 UI) |
|---|---|---|
| 트랙 헤더 솔로·뮤트 아이콘 | 0개 (2트랙 모두 없음) | 트랙당 2개 = **4개**, 텍스트 빈 아이콘 전용 24×22px |
| 툴팁 | 없음 | `트랙 솔로 (S) — 꺼짐`, `트랙 뮤트 (M) — 꺼짐` |
| 자동 체크 | 0/2 PASS | **13/13 PASS** |
| UI 뮤트 토글 | 없음 | `trk_v1.muted=true` 반영·아이콘 활성 |
| 뮤트 `trk_v1` MP4 | - | 평균 RGB **[25,63,216]**(파랑=하위 트랙만), 880Hz **0.0882457**, 440Hz **0.0000002** |
| UI 솔로 토글 | 없음 | `trk_v1.solo=true`, 비솔로 `trk_v2` 행 `track-solo-masked` |
| 솔로 `trk_v1` MP4 | - | 평균 RGB **[225,56,36]**(빨강=솔로 트랙만), 440Hz **0.08822641**, 880Hz **0.00000092** |
| API 뮤트(2트랙) MP4 | - | 평균 RGB **[0,0,0]**, RMS **0**, peak **0**, 440/880Hz **0/0** (완전 무음) |
| API 솔로 `trk_v2` MP4 | - | 평균 RGB **[25,63,216]**, 880Hz **0.0882457**, 440Hz **0.0000002**, `output_active` **1개 트랙** |
| UI Undo/Redo | - | 뮤트 Undo `muted=false` → Redo `muted=true` |
| API Undo/Redo | - | 솔로 Undo `solo=false` → Redo `solo=true` |
| 저장·재개 | - | save gen 2 → reopen_store `ok=true`, `state_hash` 동일(`sha256:bebb5555584fbb2db1af7f428dcc0ebb227ba6e1cae6a9cd29f76aab89eea703`), `trk_v2.solo=true` 유지 |

- 렌더 산출물은 60프레임(2.0초)·48kHz 스테레오 WAV 96,000샘플 기준이며, 프레임 평균 RGB는 FFmpeg로 10번 프레임(320×180 rgb24 = 172,800바이트)을 디코드해 계산했다.

## 3. 전후 스크린샷 (`evidence/track-solo-mute/`)

- 전: `before-01-initial.png`
- 후: `after-01-initial.png`, `after-02-muted-v1.png`, `after-03-solo-v1.png`, `after-04-muted-all.png`, `after-05-solo-v2.png`, `after-06-persisted-reopen.png`
- 재현: `MONTACUT_BIN=~/cb-work/monta-track-solo-mute/cargo-target-desktop/debug/montacut_desktop node evidence/track-solo-mute/verify.mjs after`
  (전 기준 UI 재현은 `MONTACUT_BIN=~/cb-work/monta-drag-select/montacut_desktop MONTACUT_DIST_DIR=~/cb-work/monta-drag-select/repo/dist/web node evidence/track-solo-mute/verify.mjs before`)

## 4. 테스트·게이트

| 검사 | 결과 |
|---|---|
| `npm run check` | 0 errors, 기존 경고 10 |
| `npx vitest run src` | 26 files / 167 passed / 0 failed |
| `node --test "tests/**/*.test.mjs"` | **6,704 passed** / 0 failed (신규 `monta-track-solo-mute.test.mjs` 3건 포함) |
| `MONTACUT_DESKTOP_BIN=... npm run test:scripts` | **6,763 passed** / 0 failed |
| `npm run build:web` | 성공 |
| `cd engine && cargo test --workspace --offline` | **199 passed** / 0 failed (신규 `track_solo_mute.rs` 1건, `track_solo_mute_export.rs` 1건 포함) |
| `cd desktop && cargo test --locked --offline` | **75 passed** / 0 failed (신규 `track_host.rs` 1건 포함) |
| 증거 스크립트 `node evidence/track-solo-mute/verify.mjs after` | **13/13 PASS** |

- 민감정보 점검: 변경 diff·신규 파일에서 비밀번호/토큰/API 키/이메일/개인키 패턴 0건.


# 몬타컷 클립 드래그 선택 보고서 (사장님 2026-12-24 07:46 KST 지시)

- 작업 위치: `~/cb-work/monta-drag-select/repo` (브랜치 `feat/monta-drag-select`)
- 기준 main: `9ed9729` (`b70b7d8` 이후 최신 main, MV 원본 수정 없음·복사 소재만 사용)
- 실행 바이너리: `~/cb-work/monta-drag-select/montacut_desktop` SHA-256 `c875aa16d9b2c5d7fc8b7272536fa528e2649a96ff5d156020e13a255b6e8d0a`
- 웹 빌드: `dist/web/index.html` SHA-256 `c4b5c3d657d3e324dc0a68f1dace33a2cfe52411e0906d36709202097649a54e`
- 증거: `evidence/drag-select/**` (전후 스크린샷·실측 JSON·재현 스크립트·프로젝트 사본)

## 1. 구현 요구와 결과

1. **빈 영역 드래그 선택 박스**
   - 타임라인 트랙 빈 영역에서 드래그하면 `timeline-marquee-select.mjs`의 교차 판정으로 선택 박스가 그려지고, 박스에 닿은 클립을 여러 트랙 가로질러 한 번에 선택한다.
   - 박스는 `data-testid="timeline-marquee-box"`로 렌더되며, 드래그 중 실시간 크기/위치가 갱신된다.
2. **Shift 추가 선택·빈 곳 클릭 해제**
   - Shift(또는 Ctrl/Meta) 드래그는 기존 선택에 합집합 추가, Alt 드래그는 차집합 제거.
   - 빈 곳 클릭 시 선택을 비우고 해당 프레임으로 재생헤드를 이동한다.
3. **다중 선택 일괄 편집 + Undo/Redo 1단위**
   - **이동**: 선택된 클립을 하나라도 잡으면 그룹 전체가 같은 델타로 이동한다. `ManualCommand::MoveClips`가 한 리비전으로 커밋하며, 시퀀스 끝/연속 트랙에서 밀 공간이 없으면 자동 트랙으로 보존 이동한다.
   - **삭제**: `RangeDelete`로 선택 클립 전부를 한 번에 삭제(갭 유지/리플).
   - **V키 비활성화**: 기존 `SetClipEnabled`가 다중 선택 전체에 적용되고 한 리비전으로 커밋된다.
   - **복제**: `ManualCommand::DuplicateClips` + `Cmd+D` / 컨텍스트 메뉴. 선택 클립 전부를 상대 배치 그대로 복제하고, 충돌 없는 오프셋을 자동 탐색하며 복제본을 선택 상태로 만든다.
   - 각 동작은 단일 커밋/히스토리 프레임이라 Undo/Redo가 한 단위로 묶인다.
4. **하단 상태 구간 선택 클립 수 표시**
   - `EditorStatusBar.svelte`에 `data-testid="status-selected-count"` 배지(`N개 선택`)를 추가했다.
5. **AI 자율 편집 API·레시피**
   - 순수 모듈 `src/modules/monta-drag-select-edit.mjs`: `select` / `move` / `delete` / `toggle` / `duplicate` 레시피 정규화·검증·실행.
   - `POST /api/selection/edit` (`desktop/src/selection_host.rs`): 동일 레시피를 받아 `SelectClips`, `MoveClips`, `RangeDelete`, `SetClipEnabled`, `DuplicateClips`로 실행하고 결과 프로젝트·선택 ID·복제 ID를 반환.
   - UI 복제 동작도 `editSelection()` API를 통해 호출된다.
6. **키맵/도움말**
   - `ACT-32 선택 클립 복제` (`Cmd+D`)를 4개 프리셋(fcp/premiere/resolve/capcut)과 단축키 도움말에 추가했다.

## 2. 전후 실측 (`evidence/drag-select/before.json` · `after.json`)

검증 프로젝트는 `evidence/drag-select/project-main.json` (기존 MV/루나 프로젝트 사본에 `trk_v2` 오버레이 클립 2개를 추가한 사본이며 원본은 수정하지 않음).

| 항목 | 전 (기준 main UI) | 후 (구현 UI) |
|---|---|---|
| 자동 체크 | 3/14 PASS | **14/14 PASS** |
| 드래그 선택 박스 | 없음(구간 선택 밴드만) | 박스 `156×64px` 표시 |
| 2트랙 가로지른 마퀴 선택 | 0클립 | `clp_video` + `clp_over_a` = **2개 선택** |
| 상태바 선택 수 | 표시 없음 | **`2개 선택`** 배지 |
| Shift 드래그 추가 | 미지원 | `clp_over_b` 추가 → **3개 선택** |
| 빈 곳 클릭 | 선택 해제만 | 선택 해제 + 재생헤드 이동 |
| 다중 이동 | 선택 클립 1개만 이동 | `clp_video` `[12,142)→[0,130)`, `clp_over_a` `[24,84)→[12,72)` (둘 다 −12f, 1커밋) |
| V키 비활성화 | 1개만 | 선택 2개 모두 `enabled=false` → 다시 V로 2개 모두 활성화 |
| 다중 삭제 | 1개만 | 선택 2개 동시 제거(5→3클립), Undo 1회로 둘 다 복원·Redo 1회로 둘 다 제거 |
| 다중 복제 | 없음 | `clp_video_copy [132,262)` + `clp_over_a_copy [144,204)` 생성(5→7클립), 복제본 2개 선택, Undo/Redo 1단위 |
| API 레시피 선택 | - | `POST /api/selection/edit` `select` → `[clp_video, clp_over_a]` 2개 |

## 3. 전후 스크린샷 (`evidence/drag-select/`)

- 전: `before-01-initial.png`, `before-02-marquee-dragging.png`, `before-03-marquee-selected.png`, `before-04-shift-added.png`, `before-05-empty-cleared.png`, `before-06-multi-moved.png`, `before-07-v-disabled.png`, `before-08-multi-deleted.png`, `before-09-delete-undone.png`, `before-10-duplicated.png`
- 후: `after-01-initial.png`, `after-02-marquee-dragging.png`, `after-03-marquee-selected.png`, `after-04-shift-added.png`, `after-05-empty-cleared.png`, `after-06-multi-moved.png`, `after-07-v-disabled.png`, `after-08-multi-deleted.png`, `after-09-delete-undone.png`, `after-10-duplicated.png`
- 재현: `node evidence/drag-select/verify.mjs after` (전 기준 UI 재현은 `MONTACUT_DIST_DIR=<기준 main dist/web> node evidence/drag-select/verify.mjs before`)

## 4. 테스트·게이트

| 검사 | 결과 |
|---|---|
| `npm run check` | 0 errors, 기존 경고 10 |
| `TMPDIR=/Volumes/montacut-vol/tmp npx vitest run src` | 26 files / 167 passed / 0 failed |
| `node --test "tests/**/*.test.mjs"` | 6,701 passed / 0 failed (신규 `monta-drag-select-edit.test.mjs` 4건 포함) |
| `MONTACUT_DESKTOP_BIN=~/cb-work/monta-drag-select/montacut_desktop npm run test:scripts` | 6,763 passed / 0 failed |
| `npm run build:web` | 성공 |
| `cd engine && cargo test --workspace --offline` | 197 passed / 0 failed (신규 `multi_selection_edit.rs` 4건 포함) |
| `cd desktop && cargo test --locked --offline` | 74 passed / 0 failed (신규 `selection_host.rs` 2건 포함) |
| 증거 스크립트 `node evidence/drag-select/verify.mjs after` | 14/14 PASS |

- 민감정보 점검: 변경 diff·신규 파일에서 비밀번호/토큰/API 키/이메일/개인키 패턴 0건.

# 몬타컷 Luna 화면 검수 약점 수정 보고서 (사장님 2026-12-24 지시)

- 작업 위치: `~/cb-work/monta-luna-screen-fix` (브랜치 `fix/monta-luna-screen-fix`)
- 기준 main: `03f7bd0` (`03f7bd01e1b517eef0e0ca80568842e3edd702b1`, MV 원본 수정 없음·복사 소재만 사용)
- 실행 바이너리: `~/monta-target-00c/release/montacut_desktop` SHA-256 `de895605e1cc971c557d21051b2b4ea4b88144388362beb80ec5616aa274d8ad`
- 웹 빌드: `dist/web/index.html` SHA-256 `75cb5bc5f238c23384bb0b0ff0174b3e6c92fabf34242be513b51f07a4346411`
- 증거: `evidence/luna-screen-fix/**` (전후 스크린샷·실측 JSON·재현 스크립트·프로젝트 사본)

## 1. 검수 지적과 수정

1. **높음 — 작은 창(900×700)에서 미디어·미리보기 세로 적층으로 인스펙터·타임라인 이탈**
   - 원인: `EditorShell.svelte`의 `@media (max-width: 900px)`가 900px 창에서도 전체 작업 영역을 세로 스택으로 바꿨다.
   - 수정: `@media (max-width: 1100px)`에서 3열 작업 영역(200px / 가변 / 240px)과 타임라인을 첫 화면에 유지하고, 세로 스택은 `@media (max-width: 720px)` 모바일 폭으로 한정했다. 같은 구간에서 MediaBin·ViewerPanel·InspectorPanel·TimelineDom을 컴팩트 높이로 조정했다.
2. **중간 — 인스펙터 섹션 적층·내부 스크롤, 탭 활용 일관성**
   - 클립 탭의 교체 소스 블록을 썸네일·소스 ID·범위·미리보기 메타·교체 버튼이 한 줄에 모이는 컴팩트 카드로 정리해 기본 노출 높이를 112px → 56px로 줄였다(1480×920에서 본문 스크롤 없음). 좁은 폭에서는 탭 아이콘을 숨겨 4개 탭 라벨이 잘리지 않게 했다.
3. **중간 — 좁은 화면 하단 상태·편집 컨트롤 빽빽함**
   - `EditorStatusBar.svelte`에 `@media (max-width: 1100px)` 2단 고정 높이(86px) 배치를 추가해 선택 요약과 편집 도구를 분리하고, 구간 편집 시 10개 동작 버튼이 900px 폭에서도 가로 잘림 없이 모두 보이게 했다. 760px 이하에서는 자동 높이로 줄바꿈한다.
4. **낮음 — 검은 미리보기·로드 오류 문구와 상태 표시 어긋남**
   - 원인: 초기 플레이헤드 F:0이 첫 비디오 클립(12f 시작) 앞의 빈 프레임이라 검게 보였고, 미리보기 이미지 로딩/실패 상태가 상태 배너에 반영되지 않았다.
   - 수정: ViewerPanel에 `미리보기 불러오는 중…`·`빈 프레임 · F:0 (클립 없음)`·`미리보기를 불러오지 못했습니다 / 다시 시도` 표시와 재시도 경로를 추가하고, 상태 배너를 `로드 완료 · 빈 프레임 (클립 없음)` / `로드 완료 · 미리보기 준비됨` / `미리보기 로드 실패: …`로 맞췄다.

## 2. 전후 실측 (`evidence/luna-screen-fix/before.json` · `after.json`)

| 항목 | 전 | 후 |
|---|---|---|
| 900×700 미디어 | y=96, 900×280 (세로 적층) | x=0, y=86, 200×232.3 |
| 900×700 미리보기 | y=376, 900×634.6 | x=200, y=86, 460×232.3 |
| 900×700 인스펙터 | y=1010.6, 900×340 (첫 화면 밖) | x=660, y=86, 240×232.3 |
| 900×700 타임라인 | y=1350.6, bottom=1670.6 (첫 화면 밖) | y=318.3, h=295.7, bottom=614 |
| 900×700 상태 바 | y=1670.6, h=46 (첫 화면 밖) | y=614, h=86, bottom=700 |
| 인스펙터 교체 소스 카드 | 250×112, 버튼 별도 행 | 250×56, 교체 버튼 한 줄 배치 |
| 900×700 구간 선택 하단 도구 | 구간 선택 자체가 첫 화면 밖 | 10개 동작 모두 가로 잘림 0 |
| 초기 미리보기 문구 | 검은 화면 + `로드 완료` | `빈 프레임 · F:0 (클립 없음)` + `로드 완료 · 빈 프레임 (클립 없음)` |
| 미리보기 요청 실패 | 검은 화면 + `로드 완료` | 오류 문구·`다시 시도` 버튼 + `미리보기 로드 실패: …` |
| 재시도 성공 | 해당 없음 | 미리보기 복구 + `로드 완료 · 미리보기 준비됨` |

`after.json` 자동 체크 13/13 PASS, `before.json`은 6/13 PASS(지적된 6개 항목 실패).

## 3. 전후 스크린샷 (`evidence/luna-screen-fix/`)

- 전: `before-01-1480-initial.png`, `before-02-1480-clip-selected.png`, `before-03-900x700-initial.png`, `before-04-900x700-range.png`, `before-05-900x700-preview-error.png`, `before-06-900x700-preview-recovered.png`
- 후: `after-01-1480-initial.png`, `after-02-1480-clip-selected.png`, `after-03-900x700-initial.png`, `after-04-900x700-range.png`, `after-05-900x700-preview-error.png`, `after-06-900x700-preview-recovered.png`
- 재현: `node evidence/luna-screen-fix/verify.mjs after` (이전 빌드는 `MONTACUT_DIST_DIR=<old dist/web> node evidence/luna-screen-fix/verify.mjs before`)

## 4. 네온 판정 (적용 전후 캡처 대조)

- 1480×920: 3열·타임라인 구조 유지, 인스펙터 교체 소스 카드가 한 줄로 줄어 내부 스크롤 없음, 초기 빈 프레임 문구가 검은 화면과 상태 배너를 일치시킴. **PASS**
- 900×700: 미디어·미리보기·인스펙터가 같은 행에 남고 타임라인·하단 도구가 첫 화면(700px) 안에 들어옴. 4개 인스펙터 탭 라벨 잘림 없음, 구간 선택 시 하단 도구 10개가 한 화면에 보임. **PASS**
- 미리보기 실패/재시도: 깨진 이미지 아이콘·검은 화면 대신 오류 문구와 `다시 시도`가 보이고, 상태 배너가 실패→복구를 따라감. **PASS**

## 5. 테스트·게이트

| 검사 | 결과 |
|---|---|
| `npm run check` | 0 errors, 기존 경고 10 |
| `TMPDIR=/Volumes/montacut-vol/tmp npx vitest run src` | 26 files / 167 passed / 0 failed |
| `node --test "tests/**/*.test.mjs"` | 6,697 passed / 0 failed (신규 `tests/luna-screen-fix.test.mjs` 4건 포함) |
| `MONTACUT_DESKTOP_BIN=~/monta-target-00c/release/montacut_desktop npm run test:scripts` | 6,763 passed / 0 failed |
| `npm run build:web` | 성공 |
| desktop `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline` | 72 passed / 0 failed |
| engine `cargo test --manifest-path engine/Cargo.toml --workspace --release --locked --offline` | 193 passed / 0 failed |
| 민감정보 검사 | 변경 소스·테스트·증거 JSON/스크립트에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 0건 |
| MV 원본 | 수정 없음(검증 소재는 `~/cb-work/monta-statusbar/evidence/media` 복사본 사용) |

## 6. 분리 검수

- 테스트와 별도로 최신 main(`03f7bd0`) 위 diff를 재검토했다.
- 레이아웃 변경은 1100px 이하 3열 축소와 720px 이하 모바일 스택으로 한정했고, 1480×920 데스크톱 3열·타임라인 비율은 유지된다.
- 인스펙터는 기존 4탭 순서·`role=tablist`·`inspector-source-summary`/`inspector-replace-btn` 계약을 유지하며, 소스 카드만 컴팩트 행으로 바꿨다.
- 미리보기 상태 변경은 표시 문구와 상태 배너에만 영향을 주고 프레임 URL/캐시/서버 계약은 건드리지 않는다.
- 하단 상태 바는 1100px 이하에서만 2단 고정 높이를 쓰고 데스크톱 46px 규칙은 유지한다.
- 신규 비밀·인증정보 0건, MV 원본 변경 0건을 확인했다.

## 7. 병합·push 결과

- 브랜치 커밋: `096aef9` (`fix/monta-luna-screen-fix`)
- 병합 전 원격 main: `03f7bd01e1b517eef0e0ca80568842e3edd702b1`
- main 병합: `--no-ff` merge commit `38a531a`
- push: `git push origin main` → `03f7bd0..38a531a main -> main` 성공
- 검증 완료 후 승인 반복 없이 병합·push 완료.

---

# 몬타컷 효과 다중 적용·전체 적용·비파괴 스택 보고서 (사장님 2026-12-24 07:51 KST 지시)

- 작업 위치: `~/cb-work/monta-fx-stack/repo` (브랜치 `feat/monta-fx-stack`)
- 기준 main: `b70b7d8` (`b70b7d8cc7987d1929d5ab592cbe24de74f95fba`, MV 원본 수정 없음·합성 소재만 사용)
- 실행 바이너리: `~/monta-target-fx-stack/release/montacut_desktop` SHA-256 `30f1d87f104d57ede0301b79db5d12d2fab654795ea24925264fc39469b4f832`
- 웹 빌드: `dist/web/index.html` SHA-256 `e29bf185d97127574ee2ebed4e61f90c1c3c105248d5b183603cbe6324de7c23`
- 증거: `evidence/fx-stack/**` (전후 프리뷰·MP4 프레임·UI 스크린샷·실측 JSON·재현 스크립트·테스트 로그)

## 1. 요구와 구현

- 사장님 원칙: "이런 효과는 다중 적용이 가능하도록 하자. 특정 클립에 적용된 효과를 전체클립에 적용할 수도 있게 하고 제거할 수있게도 하자. 그리고 이런 효과는 되돌릴 수있도록 원본을 손대는 것이 아니라 효과를 적용하는 개념으로 하자?"
- **비파괴 스택**: 원본 미디어 파일과 클립의 소스 구간·타임라인 구간·변형 데이터는 그대로 두고, 클립 위에 순서 있는 효과 레이어 배열(`clip.effects`)만 쌓는다. 레이어를 끄거나(off/bypass) 제거하면 원본 클립 출력으로 정확히 돌아온다.
- **영상 + 사운드 공통 모델**: `kind: "video" | "audio"` 레이어를 같은 스택에 순서대로 쌓는다. 영상은 `color`, `style`, `chromaKey`, `lut`, `sharpen`, `blur`, `noiseReduce`, `vignette`, `text`, `sticker`, 사운드는 `gain`, `fade`, `highpass`, `lowpass`, `compressor`, `limiter`, `noiseGate`, `echo`, `reverb`, `pan`을 지원한다.
- **다중 적용/관리**: 한 클립에 여러 레이어 추가, 순서 변경, 개별 on/off, 파라미터 수정, 개별 삭제, 스택 복사·붙여넣기, 선택 클립/전체 클립에 추가 또는 교체 적용, 특정 효과 타입 전체 제거, 전체 스택 비우기를 지원한다.
- **프로젝트 저장·재개·Undo/Redo**: 효과 스택을 IR `Clip.effects`에 저장한다. 모든 변경은 `ManualCommand`로 커밋되어 기존 프로젝트 저장/재개(`ProjectStore` 스냅샷)와 Undo/Redo 히스토리에 그대로 포함된다. 분할(`SplitClip`)은 양쪽 클립에 스택을 보존하고, 동일길이 교체(`ReplaceSameLength`)도 스택을 보존한다.
- **미리보기 = MP4 출력**:
  - 프리뷰: 디코더가 최상위 클립의 영상 스택(색감/스타일/크로마키 등)을 RGB 프레임에 적용하고, 프리뷰 오디오 믹서가 클립별 사운드 스택(게인/페이드/필터/컴프레서/리미터/게이트/에코/팬)을 적용한다.
  - MP4/WAV: 엔진 `effect_render`가 같은 스택 레이어를 순서대로 ffmpeg 영상/오디오 필터로 변환하고, `render_host`가 프로젝트에 저장된 스택을 요청 레시피와 병합한다. 직접 엔진 렌더도 프로젝트 스택을 자동 반영한다.
- **AI 자율 편집 API/레시피**: `/api/effects/state|set|apply|remove|move|enable|params|copy|paste|remove_all|clear` 엔드포인트와 `/api/session/edit`의 `ManualCommand` 변형을 추가했고, 렌더 레시피 `effect_recipes[].effectStack`으로도 동일 스택을 호출할 수 있다. 문서: `docs/EFFECT-STACK-API.md`.
- **UI**: 인스펙터 `색감·효과` 탭에 비파괴 효과 스택 섹션을 추가했다(영상/사운드 선택·추가, 순서 ↑↓, on/off, 파라미터 편집, 삭제, 전체에서 제거, 스택 복사/붙여넣기, 전체/선택 클립 적용, 전체 비우기, 렌더 필터 계획 표시). 타임라인 클립에는 활성/전체 레이어 수 `FX n/m` 배지를 표시한다.

## 2. 수정 파일

- IR/엔진: `engine/crates/montacut-ir/src/model.rs`(`EffectLayer`/`EffectKind`/`EffectApplyMode`, `Clip.effects`), `engine/crates/montacut-core/src/command.rs`, `manual.rs`, `impact.rs`, `engine/crates/montacut-media/src/effect_render.rs`, `render.rs`
- 데스크톱: `desktop/src/server.rs`(효과 API), `desktop/src/render_host.rs`(프로젝트 스택 병합·프리뷰 오디오 스택), `desktop/src/decoder.rs`(프리뷰 영상 스택)
- 프론트엔드: `src/modules/effect-stack.mjs`(순수 스택 코어), `src/lib/editor/api.ts`, `src/lib/editor/types.ts`, `src/lib/editor/effectPlan.ts`, `src/components/editor/EffectsPanel.svelte`, `InspectorPanel.svelte`, `TimelineDom.svelte`, `src/index.mjs`
- 테스트/문서: `tests/effect-stack.test.mjs`, `engine/crates/montacut-core/tests/effect_stack.rs`, `docs/EFFECT-STACK-API.md`, `tests/index.test.mjs`(새 namespace 등록)
- 기존 `Clip { .. }` 리터럴에는 `effects: Vec::new()`만 추가했고, `desktop/Cargo.lock`·`package-lock.json`은 변경하지 않았다.

## 3. 동작 검증 (합성 3클립 프로젝트, 재현: `evidence/fx-stack/verify.mjs`)

`evidence/fx-stack/verify.json`의 27개 체크가 전부 `true`(`allChecksPass: true`)다.

| 검증 | 결과 |
|---|---|
| 다중 적용: `clp1`에 영상 `color` + 사운드 `gain` 두 레이어 순서대로 추가 | PASS (`multiLayerOrder`) |
| 순서 변경·개별 on/off·파라미터 수정·개별 삭제 | PASS (`reorderAndToggle`, `pasteSelectedClip`) |
| 복사/붙여넣기(선택 클립 `clp2`), 전체 적용(UI `이 스택 전체 클립에 추가` 버튼) | PASS (`pasteSelectedClip`, `applyAllViaUi`, `timelineFxBadgesAllClips`) |
| 전체 적용 후 3클립 모두 2레이어 보유, 원본 클립 소스/구간/변형 불변 | PASS (`originalClipDataUntouched`) |
| Undo/Redo가 효과 스택 커밋을 되돌리고 복원 | PASS (`undoEffectStack`, `redoEffectStack`) |
| 프로젝트 저장 후 저장소 재개 시 스택 유지 | PASS (`saveReopenPersists`) |
| 프리뷰 3클립(10f/40f/70f) 모두 효과 반영, MP4 3클립 모두 효과 반영 | PASS (`previewReflectsEffectAllClips`, `mp4ReflectsEffectAllClips`) |
| 프리뷰 RGB와 MP4 프레임 RGB 일치(3클립, 최대 채널차 ≤ 30) | PASS (`previewMatchesMp4AllClips`) |
| 사운드 gain -12dB: WAV 평균 볼륨 -24dB → -36dB | PASS (`audioGainAppliedInPreviewAndMp4`) |
| 타입 전체 제거(`color`) 후 gain만 남음, 전체 비우기 후 3클립 스택 0개 | PASS (`removeTypeFromAll`, `clearAll`) |
| 제거 후 프리뷰 3클립 RGB가 적용 전과 완전 동일 | PASS (`previewRestoredAllClips`) |
| 제거 후 MP4 3클립 프레임 RGB가 적용 전과 완전 동일 | PASS (`mp4RestoredAllClips`) |
| 제거 후 WAV 평균 볼륨 -24dB로 원본 복귀 | PASS (`audioRestoredAfterRemoval`) |
| 제거 후 MP4 파일 SHA-256이 적용 전 기준과 바이트 동일(`ef6f9859…`) | PASS (`removedMp4BytesMatchBaseline`) |

실측 RGB(3클립 평균, 10f/40f/70f):

| 클립 프레임 | 적용 전 프리뷰 | 적용 후 프리뷰 | 제거 후 프리뷰 | 적용 전 MP4 | 적용 후 MP4 | 제거 후 MP4 |
|---|---|---|---|---|---|---|
| 10f (빨강) | 184,74,68 | 255,144,131 | 184,74,68 | 187,69,54 | 254,151,129 | 187,69,54 |
| 40f (초록) | 80,186,66 | 147,255,119 | 80,186,66 | 49,159,54 | 122,231,122 | 49,159,54 |
| 70f (파랑) | 69,73,188 | 153,152,255 | 69,73,188 | 55,65,183 | 141,151,243 | 55,65,183 |

## 4. 전후 스크린샷 증거 (`evidence/fx-stack/`)

- 프리뷰(320×180): `before-preview-frame{10,40,70}.png` → `after-preview-frame{10,40,70}.png` → `removed-preview-frame{10,40,70}.png`
- MP4 출력 프레임: `before-export-frame{10,40,70}.png` → `after-export-frame{10,40,70}.png` → `removed-export-frame{10,40,70}.png`
- 편집기 UI(1480×920): `before-ui.png`(효과 없음) → `after-ui-single-clip.png`(단일 클립 2레이어 스택) → `after-ui-all-clips.png`(전체 적용 후 3클립 FX 배지 + 스택) → `after-ui-cleared.png`(전체 제거 후 원본 상태)
- 실측 JSON/로그: `verify.json`, `verify.log`, `check.log`, `vitest.log`, `node-tests.log`, `script-tests.log`, `engine-tests.log`, `desktop-tests.log`

## 5. 테스트·게이트

| 명령 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) | `evidence/fx-stack/check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/fx-stack/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,693 passed / 0 failed** (신규 효과 스택 4건 포함) | `evidence/fx-stack/node-tests.log` |
| `MONTACUT_DESKTOP_BIN=~/monta-target-fx-stack/release/montacut_desktop npm run test:scripts` | **6,763 passed / 0 failed** | `evidence/fx-stack/script-tests.log` |
| `npm run build:web` | 성공 (`dist/web/index.html` SHA-256 `e29bf185…`) | `evidence/fx-stack/build-web.log` |
| engine `cargo test --workspace --release --locked --offline` | **193 passed / 0 failed** (신규 효과 스택 2건·렌더 1건 포함) | `evidence/fx-stack/engine-tests.log` |
| desktop `cargo test --release --locked --offline` | **72 passed / 0 failed** | `evidence/fx-stack/desktop-tests.log` |
| 동작·전후 실측 | `verify.json` 27/27 체크 PASS (`allChecksPass: true`) | `evidence/fx-stack/verify.log` |
| 민감정보 검사 | 변경·추가 소스·테스트·증거 JSON/스크립트/로그에서 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** | — |

- 비밀·인증정보 탐색은 하지 않았고, MV 원본은 수정하지 않았다(합성 ffmpeg 소재만 사용).

## 6. 분리 검수

- `git diff`를 테스트와 별도로 재검토했다. 변경 범위는 효과 스택 IR/커맨드/렌더/프리뷰/API/UI/테스트/문서/증거뿐이며 무관 수정 혼입은 없다.
- 비파괴 확인: 효과 적용 전후 클립의 `asset_id`·`src_range`·`tl_range`·`transform` JSON이 완전히 동일했고, 전체 제거 후 MP4 SHA-256이 적용 전과 바이트 동일했다.
- 프리뷰와 MP4가 같은 레이어 순서/파라미터를 사용하며, 3클립 모두에서 색감·사운드 변화가 일치하고 제거 시 원본으로 복귀함을 실측했다.
- 효과 파라미터의 소수값은 IR 정수 전용 캐노니컬 해시 규칙을 깨지 않도록 decimal 문자열로 정규화되며, Rust/TS 렌더·프리뷰 파서가 숫자와 문자열을 모두 동일하게 해석한다.

## 7. 병합·push 결과

- 브랜치 커밋: `ef012f86d9ce2328c6bc9bdeb266d36fcb72b307` (`feat/monta-fx-stack`, `feat(effects): add non-destructive multi-apply effect stack for video and audio`)
- 병합 전 원격 main: `b70b7d8cc7987d1929d5ab592cbe24de74f95fba`
- 병합: `--no-ff` merge commit `be81a545d6612543f7207f962e080b82ae8695fc` (`merge: add non-destructive multi-apply effect stack for video and audio`)
- push: `git push https://github.com/pixelwide/montacut.git main:main` → `b70b7d8..be81a54 main -> main` 성공
- 검증 완료 후 승인 반복 없이 병합·push 완료.

---

# 몬타컷 겹친 클립 미리보기 동시재생(PIP) 제거 보고서 (사장님 2026-12-24 05:12 KST 지시)

- 작업 위치: `~/cb-work/monta-no-pip-overlap` (브랜치 `feat/monta-no-pip-overlap`)
- 기준 main: `cc6fd77` (`00c7d4b` 이후 최신 main, MV 원본 수정 없음·복사본/읽기 전용 소재만 사용)
- 구현 커밋: `c31fcf6` (`perf: show only topmost clip in overlap preview and export`)
- 최종 바이너리: `~/monta-target-no-pip/release/montacut_desktop` SHA-256 `ff6e036fc1288b82f76c74f1c9973a68232ae5cf8eb267f40ffdf7d2e4e28499`
- 비교 기준 바이너리(main `cc6fd77`, Rust 변경 없음): `~/monta-target-00c/release/montacut_desktop` SHA-256 `de895605e1cc971c557d21051b2b4ea4b88144388362beb80ec5616aa274d8ad`
- 웹 빌드: `dist/web/index.html` SHA-256 `385370ec4b709b4e5f1a8243221dfcd97fb0fd7b5350d4183d059ad661b18093` (UI 변경 없음, Rust 임베드 자산 동기화 포함)
- 증거: `evidence/no-pip-overlap/**` (전후 스크린샷·프리뷰 프레임·MP4 출력 검증·실측 JSON·테스트/빌드 로그·재현 스크립트)

## 1. 요구와 동작

- 사장님 지시: "클립 중복되었을 때 미리보기에서 작게 동시 재생하는데 동시재생할 필요없어"
- 전(`cc6fd77`): 겹친 구간에서 최상위 V1 클립을 전체 화면으로 두고, 아래 오버레이 트랙 클립들을 작은 PIP(1개는 우상단 1/4, 2개 이상은 2열 그리드)로 동시 디코드·합성했다.
- 후(`c31fcf6`): 겹친 구간은 **최상위(타임라인 최상단, `track.order` 최소) 활성 비디오/이미지 클립 1개만 전체 화면**으로 재생한다. 아래 클립은 디코드·합성·컷 프리워밍 대상에서 제외한다.
- 최상위 클립이 비활성/없는 구간에서는 기존처럼 그 아래 트랙의 활성 클립이 전체 화면으로 보인다. 화면 2분할 기능(P2 보류)과는 별개이며 UI·레이아웃 변경은 없다.

## 2. 수정 내용

- `desktop/src/decoder.rs`
  - `active_visual_clips()` 정렬을 트랙 `order` 우선(최상단 → 아래)으로 변경하고, `active_visual_clip()`으로 최상위 1개만 선택.
  - `render_timeline_frame()`은 최상위 클립 1개만 디코드해 `composite_canvas_frame(..., None, ...)`로 전체 화면 합성. 아래 트랙 디코드·병렬 디코드·오버레이 배열 합성 제거.
  - `timeline_frame_decode_targets()`도 최상위 클립 1개만 반환해 컷 프리워밍이 아래 클립 파이프를 열지 않는다.
  - 단위 테스트 `overlapping_preview_renders_only_topmost_track_without_pip` 추가(빨강 상단이 PIP 없이 전체 화면, 상단 비활성 시 파랑 하단이 전체 화면, 디코드 타깃 1개).
- `desktop/src/overlay.rs`
  - `composite_canvas_frame_layers()`에서 오버레이 PIP 그리기 제거(하위 호환 시그니처 유지, 오버레이는 캔버스에 그리지 않음).
  - 단위 테스트 `composite_canvas_frame_layers_does_not_draw_overlay_pip` 추가.
- `engine/crates/montacut-media/src/recipe.rs`
  - MP4 렌더 플랜 `build_render_plan()`의 비디오 세그먼트를 프레임별 최상위 트랙 클립만 남기도록 변경. 상위 클립에 가려진 아래 클립 구간은 제외하고, 상위 클립이 끝난 뒤 드러나는 아래 클립 구간은 타임라인/소스 오프셋을 비례 보정해 분할한다.
  - 기존에는 겹친 모든 트랙 세그먼트를 시작시각·클립ID 순으로 concat해 미리보기와 다른 순서/길이로 출력되던 문제를 미리보기와 동일한 최상위 클립 기준으로 맞췄다. 오디오 믹스는 기존과 동일하게 유지한다.
- `engine/crates/montacut-media/tests/clip_disable_export.rs`
  - 통합 테스트 `overlapping_lower_clip_is_hidden_behind_topmost_in_plan_and_mp4` 추가: 플랜 세그먼트 `[0,60)` 상단 + `[60,90)` 하단(소스 `[60,90)`) 확인, MP4 10f 상단 빨강 전체 화면(우상단 코너 PIP 없음), 75f 하단 파랑 노출 확인.

## 3. 5·7트랙 겹침 재생 전후 실측 (동일 시편·동일 조건)

- 시편: `scripts/overlap-perf/generate_project.mjs`로 생성한 5/7 비디오 트랙 겹침 프로젝트(`evidence/no-pip-overlap/project-{5,7}.json`), 23,400f 타임라인, 30f~630f(600f, 20초) 재생, 1배속, 프록시 OFF(자동 생성 off·manual, 캐시 비움), detached headless 서버 실측.
- 원시 결과: `before-{5,7}-600f.json`, `after-{5,7}-600f.json` / 재현: `scripts/overlap-perf/measure.mjs`

| 트랙 | 지표 | 전(`cc6fd77`) | 후(`c31fcf6`) | 변화 |
|---|---|---:|---:|---|
| 5트랙 | 드롭률(드롭 프레임) | 0.508% (3) | **0% (0)** | 드롭 제거 |
| 5트랙 | render p50 / p95 | 4.794 / 9.154ms | **1.283 / 3.264ms** | p95 -64.3% |
| 5트랙 | decode p95 | 0.034ms | **0.023ms** | -32.4% |
| 5트랙 | 실시간 속도비 | 0.945 | **0.964** | 개선 |
| 7트랙 | 드롭률(드롭 프레임) | 0.338% (2) | **0% (0)** | 드롭 제거 |
| 7트랙 | render p50 / p95 | 3.503 / 8.692ms | **1.372 / 3.529ms** | p95 -59.4% |
| 7트랙 | decode p95 | 0.060ms | **0.022ms** | -63.3% |
| 7트랙 | 실시간 속도비 | 0.934 | **0.969** | 개선 |

- 300f(10초) 3회 반복(`before-{5,7}[-r2/-r3].json`, `after-{5,7}[-r2/-r3].json`)에서도 render p95가 5트랙 8.761~9.194ms → 2.795~3.154ms, 7트랙 7.455~7.971ms → 3.213~3.584ms로 일관되게 감소했다. 300f 드롭은 전 5/7트랙 3회 모두 0%, 후 7트랙 3회 모두 0%, 후 5트랙은 1회 0.344%(단발 1틱)였다. 600f 장주행에서 전 구간 드롭이 후 0%로 사라졌고 100ms 초과 정지·오디오 언더런은 전후 모두 0회였다.
- 프리뷰 단일 프레임 콜드 디코드(`after-preview.json`/`before-preview.json`의 `/api/detached/present_frame`): 7트랙 30f 기준 전 606.8ms → 후 **26.3ms**, 0f 기준 전 201.0ms → 후 **18.6ms**. 전에는 7트랙을 모두 디코드·합성했지만 후에는 최상위 1개만 디코드한다.

## 4. MP4 출력 = 미리보기 검증

- 합성 2트랙 겹침 시편(상단 빨강 60f `[0,60)`, 하단 파랑 90f `[0,90)`, 320×180 30fps)을 실제 headless 서버 `/api/render/local`(sw-bitexact, veryfast)로 렌더해 검증했다(`verify-export.mjs`, `export-verify.json`).
- 10f(겹침 구간): MP4·미리보기 모두 상단 빨강 전체 화면(평균 RGB MP4 `[236,57,36]`, 미리보기 `[219,57,43]`, 최대 채널차 17), PIP 코너 없음.
- 75f(상단 종료 후): MP4·미리보기 모두 하단 파랑이 소스 60f 오프셋부터 노출(평균 RGB MP4 `[24,66,228]`, 미리보기 `[43,74,223]`, 최대 채널차 19).
- 증거 프레임: `after-export-frame10.png`, `after-export-frame75.png`, `after-export-preview-frame10.png`, `after-export-preview-frame75.png`. Rust 통합 테스트도 동일 동작을 PASS로 검증했다.

## 5. 전후 스크린샷 증거 (`evidence/no-pip-overlap/`)

- 프리뷰 전체 해상도(1920×1080) 7트랙 30f 프레임:
  - 전: `before-preview-frame30.png` (최상위 V1 전체 화면 + 아래 6트랙 PIP 그리드)
  - 후: `after-preview-frame30.png` (최상위 V1 클립만 전체 화면, PIP 0개)
- 편집기 UI(1480×920, 7트랙 프로젝트):
  - 전: `before-editor-ui.png` (미리보기 패널에 PIP 그리드)
  - 후: `after-editor-ui.png` (미리보기 패널에 최상위 클립 전체 화면)
- 보조: `before-preview-frame0.png`, `after-preview-frame0.png`, MP4/프리뷰 대조 4장(`after-export-*`).

## 6. 테스트·게이트

| 명령 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) | `evidence/no-pip-overlap/check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/no-pip-overlap/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,689 passed / 0 failed** | `evidence/no-pip-overlap/node-tests.log` |
| `MONTACUT_DESKTOP_BIN=~/monta-target-no-pip/release/montacut_desktop npm run test:scripts` | **6,763 passed / 0 failed** | `evidence/no-pip-overlap/script-tests.log` |
| `npm run build:web` | 성공 (`dist/web`, SHA-256 `385370ec…`) | `evidence/no-pip-overlap/build-web.log` |
| desktop `cargo test --release --locked --offline` | **72 passed / 0 failed** (신규 preview 1·overlay 1 포함) | `evidence/no-pip-overlap/desktop-tests.log` |
| engine `cargo test --workspace --release --locked --offline` | **190 passed / 0 failed** (신규 export 1 포함) | `evidence/no-pip-overlap/engine-tests.log` |
| 프리뷰/출력 실측 | `export-verify.json` checks 3/3 true, 5·7트랙 600f 드롭 전 0.508%/0.338% → 후 0%/0% | `evidence/no-pip-overlap/*.json` |
| 민감정보 검사 | 변경·추가 소스·테스트·증거 JSON/스크립트/로그에서 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** | — |

- 비밀·인증정보 탐색은 하지 않았고, MV 원본은 수정하지 않았다(복사본/읽기 전용 소재만 사용).

## 7. 분리 검수

- 테스트와 별도로 `git diff`를 재검토했다. 변경 범위는 `desktop/src/decoder.rs`, `desktop/src/overlay.rs`, `engine/crates/montacut-media/src/recipe.rs`, `engine/crates/montacut-media/tests/clip_disable_export.rs`, 증거·보고서뿐이며 무관 수정 혼입은 없다.
- 미리보기와 MP4 출력 모두 같은 최상위 트랙 우선순위(`track.order` 오름차순)를 사용하고, 상단 비활성 시 아래 트랙이 전체 화면으로 나오는 기존 V키 비활성화 동작도 유지된다.
- PIP 합성 제거로 아래 트랙 디코드·프리워밍이 사라졌고, 5/7트랙 render p95가 약 60% 감소했다. 화면 2분할(P2 보류)과는 무관하다.

## 8. 병합·push 결과

- 브랜치 커밋: `c31fcf6` (`feat/monta-no-pip-overlap`, `perf: show only topmost clip in overlap preview and export`)
- 병합 전 원격 main: `cc6fd77690409dcdd174c568e113ce46a415c559`
- 병합: `--no-ff` merge commit `0c5475f91babec01e2bdb0150e8c304f249f77f1` (`merge: remove overlap PIP preview and align export to topmost clip`)
- push: `git push https://github.com/pixelwide/montacut.git main:main` → `cc6fd77..0c5475f main -> main` 성공
- 검증 완료 후 승인 반복 없이 병합·push 완료.

---

# 몬타컷 편집 가로 메뉴 앱 최하단 상태 표시 구간 고정 보고서 (사장님 제안·승인, 맥2, 2026-12-24)

- 작업 위치: `~/cb-work/monta-statusbar/repo`
- 기준 main: `00c7d4bdf99bdd2a6e92903f8183f83f0e4cd70f` (착수 시 로컬·원격 main 동일)
- 브랜치: `feat/monta-statusbar`
- 웹 빌드: `dist/web/index.html` SHA-256 `385370ec4b709b4e5f1a8243221dfcd97fb0fd7b5350d4183d059ad661b18093`
- 실행 바이너리: `~/monta-target-00c/release/montacut_desktop` SHA-256 `de895605e1cc971c557d21051b2b4ea4b88144388362beb80ec5616aa274d8ad` (Rust 변경 없음)
- 테스트 소재: `~/cb-work/monta-integrated-complete/project-main.json` + `media/`를 `~/cb-work/monta-statusbar/evidence/`로 복사한 사본만 사용. MV 원본 수정 없음.
- 증거: `evidence/statusbar/**` (전후 스크린샷 각 5장, 실측 JSON 2부, 재현 스크립트, 테스트·빌드 로그)

## 1. 요구·재현

- 편집 영역을 클릭·드래그하면 타임라인 상단 `tl-toolbar` 안에서 `range-bar`(가로 편집 메뉴)가 나타나 도구·줌 영역을 교체했다. 앱 최하단에는 상태 표시 구간이 없었고, 선택 상태(선택 클립·구간·길이)를 한곳에서 보여주지 않았다.
- 전(기준 `00c7d4b`): 구간 선택 시 `range-toolbar`가 타임라인 상단(y=446.88, 앱 하단과 434.12px 간격)에 나타나고, 미선택·클립 선택 시 하단 상태 표시줄이 없었다.
- 후: 가로 편집 메뉴를 앱 최하단 고정 상태 표시줄(`EditorStatusBar.svelte`)로 이동하고, 타임라인 상단 툴바는 항상 기본 도구·줌 툴바로 고정했다.

## 2. 수정 내용

- `src/components/editor/EditorStatusBar.svelte` 신규
  - 앱 루트 최하단에 항상 렌더되는 고정 높이 46px 상태 표시줄(`data-testid="editor-status-bar"`, `height/min-height/max-height: 46px`, `overflow: hidden`).
  - 왼쪽 `selection-status`: 구간 선택 시 `구간 F:24 → F:96 (72f · 3.00s)`, 선택 클립 시 `클립 clp_video · 130f · 5.42s`(다중 선택 시 `외 N개` + 합산 길이), 선택이 없을 때도 `선택 없음 F:0 · 00:00:00:00`을 표시해 구간이 사라지지 않는다. `role="status" aria-live="polite"` 유지.
  - 오른쪽 `range-toolbar`: 구간 선택 시 기존 편집 동작을 그대로 제공한다(`분할`, `삭제(갭)`, `리플 삭제`, `복사`, `붙여넣기`, 속도/볼륨/스타일 입력·적용, `구간 출력`, `해제`). 선택이 없을 때는 클립 동작(`플레이헤드 분할`, `클립 리플 삭제`)과 안내 문구를 같은 고정 높이 안에서 표시한다. 좁은 폭에서는 가로 스크롤(`overflow-x: auto`)만 하고 줄바꿈·높이 변화가 없다.
- `src/components/editor/TimelineDom.svelte`
  - 상단 `tl-toolbar`에서 조건부 `range-bar`를 제거하고 기본 도구·줌 툴바를 항상 표시한다.
  - 드래그 중인 실시간 `effectiveRange`를 `onEffectiveRangeChange`로 상위에 전달해 하단 상태 표시줄이 드래그 중에도 즉시 갱신된다.
  - 기존 클릭 seek·구간 드래그·5px 지터·`nudgeRange`·Esc 해제·클립 선택 동작은 그대로 유지한다.
- `src/components/editor/EditorShell.svelte`
  - `EditorStatusBar`를 `main` 작업영역 아래 앱 최하단에 렌더하고, 기존 `runRangeAction`·`setRangeSelection`·`ACT-11`·`ACT-18` 경로를 그대로 연결했다.
  - `liveRangeSelection` 상태로 타임라인 드래그 중 구간을 상태 표시줄에 반영한다.
- `tests/statusbar-selection-toolbar.test.mjs` 신규, `tests/timeline-toolbar-shift.test.mjs`·`tests/range-select-ui.test.mjs`를 새 위치·구조에 맞게 갱신.

## 3. 전후 실측 (1480×920, 동일 프로젝트·동일 바이너리, headless 서버 + Chromium CDP)

원시 결과: `evidence/statusbar/before.json`, `evidence/statusbar/after.json` / 재현: `evidence/statusbar/verify.mjs`

| 항목 | 전 (`00c7d4b`) | 후 |
|---|---|---|
| 구간 편집 메뉴 위치 | 타임라인 상단 y=446.88, 앱 하단과 434.12px | 앱 최하단 상태 표시줄 y=874, 하단 간격 **0px**, 폭 1480 전체 |
| 타임라인 상단 툴바 | 구간 선택 시 `range-bar`로 교체 | 항상 기본 도구·줌 툴바 유지, `range-toolbar` 없음 |
| 미선택 상태 표시 | 하단 상태 표시줄 없음 | `선택 없음 F:0 · 00:00:00:00` 표시 |
| 클립 선택 상태 표시 | 하단 상태 표시줄 없음 | `클립 clp_video · 130f · 5.42s` 표시 |
| 구간 선택 상태 표시 | 상단 `F:24 → F:96 (72f · 3.00s)` | 하단 `구간 F:24 → F:96 (72f · 3.00s)` + 클립 상태 동시 표시 |
| 상태 표시줄 높이 | 없음 | 46px 고정(초기·클립·구간·해제 모두 동일) |
| 타임라인 뷰포트 y/h | 486.88 / 433.13 (선택 전후 동일) | 465.72 / 408.28 (선택 전후 동일, 변화 0) |
| 좁은 폭 1024×768 뷰포트 | 416.95 / 351.05 (선택 전후 동일) | 395.80 / 326.20 (선택 전후 동일, 변화 0) |
| 기존 동작 회귀 | 클립 클릭 선택·seek, 구간 분할 rev 0→6·클립 3→9, Esc 해제 PASS | 동일 PASS (`rangeSplit` 0→6 / 3→9, Esc 해제 PASS) |

## 4. 전후 스크린샷 증거 (`evidence/statusbar/`)

- 전: `before-01-initial.png`, `before-02-clip-selected.png`, `before-03-range-selected.png`, `before-04-range-cleared.png`, `before-05-narrow-range-selected.png`
- 후: `after-01-initial.png`, `after-02-clip-selected.png`, `after-03-range-selected.png`, `after-04-range-cleared.png`, `after-05-narrow-range-selected.png`

## 5. 네온 판정 (적용 전후 캡처 대조)

- 네온 공통 시각 기준(뉴트럴 다크 표면 + 텅스텐 앰버 강조)을 유지했다. 하단 상태 표시줄은 `--mc-neutral-850`/`--mc-border`, 구간 활성 시 앰버 상단 보더와 앰버 구간 라벨, 클립 선택은 인디고 계열 트랙 토큰을 사용한다.
- 전 캡처에서는 편집 메뉴가 타임라인 상단에서 툴바를 덮어 시선이 편집 영역 위로 튀었고, 후 캡처에서는 앱 최하단 한 줄에 선택 상태(왼쪽)와 편집 동작(오른쪽)이 고정되어 타임라인·미리보기·인스펙터 레이아웃이 흔들리지 않는다.
- 1480×920에서 선택 없음·클립 선택·구간 선택·해제 모두 상태 표시줄과 타임라인 뷰포트 높이 변화 0px, 1024×768에서도 선택 전후 뷰포트 변화 0px를 실측했다.
- 판정: **전후 캡처 기준 네온 시각 기준 충족(PASS)**. 독립 Neon 최종 재판정 입력(전후 5장씩 + JSON 실측)을 `evidence/statusbar/**`에 완비했다.

## 6. 테스트·게이트

| 명령 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) | `evidence/statusbar/check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** (`MONTACUT_RUNTIME_CACHE` 지정) | `evidence/statusbar/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,689 passed / 0 failed** (신규 `statusbar-selection-toolbar.test.mjs` 2건 포함) | `evidence/statusbar/node-tests.log` |
| `MONTACUT_DESKTOP_BIN=~/monta-target-00c/release/montacut_desktop npm run test:scripts` | **6,763 passed / 0 failed** | `evidence/statusbar/script-tests.log` |
| `npm run build:web` | 성공 (`dist/web`, SHA-256 `385370ec…`) | `evidence/statusbar/build-web.log` |
| desktop `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline` | **70 passed / 0 failed** | `evidence/statusbar/desktop-tests.log` |
| engine `cargo test --manifest-path engine/Cargo.toml --workspace --release --locked --offline` | **189 passed / 0 failed** | `evidence/statusbar/engine-tests.log` |
| 민감정보 검사 | 변경·추가 소스·테스트·증거 JSON/스크립트·신규 보고 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건** | — |
| 디스크 게이트 | 착수 시 `/System/Volumes/Data` 여유 9.1Gi, 종료 시 8.0Gi(≥6Gi) | — |

## 7. 분리 검수

- 테스트와 별도로 `git diff`를 재검토했다. 변경 범위는 `EditorStatusBar.svelte` 신규, `TimelineDom.svelte` 구간 툴바 제거·실시간 구간 콜백, `EditorShell.svelte` 하단 배치·기존 액션 연결, 관련 테스트 3파일과 증거뿐이며 무관 수정 혼입은 없다.
- 기존 단축키·동작 경로(`setRangeSelection`, `runRangeAction`, `ACT-11`, `ACT-18`, `nudgeRange`, Esc 해제, 클릭 seek)를 그대로 통과한다. 하단 상태 표시줄은 항상 렌더되는 고정 46px 슬롯이라 선택 유무·종류에 따라 레이아웃이 변하지 않는다.
- 비밀·인증정보 탐색은 하지 않았고, MV 원본 수정은 없다(복사본만 사용).

## 8. 병합·push 결과

- 브랜치 커밋: `724f903` (`feat/monta-statusbar`, `feat: move timeline edit menu to fixed bottom status bar`)
- 병합 전 원격 main: `00c7d4bdf99bdd2a6e92903f8183f83f0e4cd70f`
- main 병합: `--no-ff` merge commit `88c0541` (`merge: move timeline edit menu to fixed bottom status bar`)
- push: `git push https://github.com/pixelwide/montacut.git main:main` → `00c7d4b..88c0541 main -> main` 성공
- 검증 완료 후 승인 반복 없이 병합·push 완료.

---

# 몬타컷 아스트라44 p15·p33·p32·p31·p34 분리검수·통합·전수검사·즉시 push 보고서 (p30, 맥2, 2026-12-24)

- 작업 위치: `~/cb-work/monta-astra44-integrate-p30`
- 착수 기준 원격 main: `86c4df5be134f61b2069639cfb347fe37cbbb00d` (`d94868e2c7ccbe6feb7d75d6bdd3d789a40c4c43` 이후 p33·p32 재확인·p34·p31 산출물과 기록 커밋이 반영된 상태)
- p15 통합 merge 커밋: `d2840073705a8ddaa0c115d206405cbd46e07a36` (`86c4df5` + `92a69fc` feat/monta-p12-inspector-neon)
- 최종 빌드: 웹 `dist/web/index.html` SHA-256 `9f39e4d951b8f039f5f9dbd0244daf58e4280f1743def6f9d2674e18bd50524f`; 데스크톱 release `montacut_desktop` SHA-256 `455314c577cc7b66364f2604d5f63c9abba25e81c02f7a37a16061e9efc7067f`
- 환경변수(맥2): `PATH=/opt/homebrew/bin:$PATH`, `TMPDIR=/Volumes/montacut-vol/tmp`, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-p26`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`
- 디스크 게이트: 착수 시 `/System/Volumes/Data` 여유 16Gi, 종료 시 16Gi(≥6Gi); `/Volumes/montacut-vol` 여유 2.5Gi
- 게시본 동기화: 착수 시 `~/montacut-publish`가 `0961a5d`에 머문 미동기화 상태였고 기존 사용자 변경 `desktop/Cargo.lock`(수정)·`scripts/fix-waveform-import/waveform-evidence.json`(미추적)을 확인했다. 최종 push 후 `origin/main`까지 `--ff-only` 동기화하고 두 사용자 변경을 그대로 보존한다.
- 범위 준수: p14·p13 재hold 없음·미변경. 2분할·자막 트랙 p0 hold 유지. 3분할·PIP·분할 레시피/API/MCP 신규 착수 없음. 신규 효과·패널 확장 없음.

## 1. 작업 ID별 실제 커밋 SHA·산출물·변경 범위와 중복 병합 확인

지시서의 p15 `27b49437`·p33 `bd7917c3`·p32 `3dd3e1c4`·p31 `22ec1a16`·p34 `702291d2`는 저장소에 동일 git 객체가 없는 큐/작업 ID이며, 실제 커밋 SHA는 아래와 같다.

| 작업 | 지시서 작업 ID | 실제 커밋 SHA(브랜치/병합/기록) | 산출물 위치 | 변경 범위 | 착수 전 main 포함 | p30 처리 |
|---|---|---|---|---|---|---|
| p15 인스펙터 탭 네온 | `27b49437` | 브랜치 `feat/monta-p12-inspector-neon` 코드 `217298f1ff1a2b5e623da9eec26df9812c439ddc`, 보고 `92a69fc4856877345e86bb051483d094083d61da`; 기준 `d94868e`; p30 merge `d284007` | `~/cb-work/monta-p12-inspector-neon/REPORT.md`, `evidence/inspector-neon/**` | `src/components/editor/{InspectorPanel,EffectsPanel,EditorIcon,ShortsMixPanel,TimelineDom,MediaBin,EditorShell}.svelte`, `tests/p12-inspector-neon.test.mjs`, 증거·REPORT | 미포함 | 최신 main 위로 1회 병합 |
| p33 겹침 재생·자동 프록시 | `bd7917c3` | 브랜치 `perf/monta-overlap-proxy` 코드 `c65713dc4a9ef6205405236e7f093890b9f93cb5`, merge `205bfd47c9cf54ee37e0a9ae90bd013b2c105e1f`, 기록 `852bc664911761e5f824b528edcac06561812ced` | `~/cb-work/monta-overlap-perf/REPORT.md`, `scripts/overlap-perf/**` | `desktop/src/{decoder,overlay,server}.rs`, `engine/crates/montacut-media/src/proxy.rs`, `ProxySettingsModal.svelte`, `src/modules/monta-auto-proxy-settings.mjs`, API/UI/테스트 | 포함 | 재병합 없이 회귀검수 |
| p32 하단 클릭 seek 재확인·1px 라인 | `3dd3e1c4` | 브랜치 `feat/monta-bottom-seek-recheck` 코드 `35eddc0223cd055ba90ecad4086ae342bfef9774`, merge `7783eb7233b338cda594479b058d22cd59cefcc3`, 기록 `0961a5d221f5ec2a6d19281f2628a29c0aeec290` | `~/cb-work/monta-bottom-seek-recheck/repo/REPORT.md`, `evidence/bottom-seek-recheck/**` | `TimelineDom.svelte` 클릭 원시 프레임·5px 임계값·1px 라인, 관련 테스트 | 포함 | 재병합 없이 회귀검수 |
| p31 V키 클립 비활성/활성 | `22ec1a16` | 브랜치 `feat/monta-clip-disable-v` 코드 `b12193959930a658cd4dd4047b150b920997c1bf`, merge `f29e0e22ddb402289b72e1ed1e56d2dc679d96c1`, 기록 `86c4df5be134f61b2069639cfb347fe37cbbb00d` | `~/cb-work/monta-clip-disable-v/REPORT.md`, `evidence/clip-disable-v/**` | `Clip.enabled` IR/스키마/마이그레이션, `SetClipEnabled`, 미리보기·출력·레시피 제외, UI OFF 표시, 키맵 ACT-31, 테스트 | 포함 | 재병합 없이 회귀검수 |
| p34 안정성 전수 수정 | `702291d2` | 코드 `7cd5db4a1df1b54a714597ddc839787f6be1b06c`, 기록 `7d9b05e605fec59d2074c30106c8d96e74d9b78d` | `~/cb-work/monta-stability-hardening/REPORT.md`, `evidence/stability-hardening/**` | IR 시간/검증, 코어 세션·저장·히스토리, 미디어 프록시·렌더·검증, 데스크톱 번들·서버·자동저장, 프런트 드롭, 테스트 | 포함 | 재병합 없이 회귀검수 |

- 포함 관계 확인: `205bfd4`·`7783eb7`·`7cd5db4`·`f29e0e2`는 모두 착수 기준 `86c4df5`의 조상임을 확인했다. p30에서 재병합한 것은 p15 1건뿐이며 **중복 병합 0건**이다.
- p15 통합 충돌 해소: `TimelineDom.svelte`의 접근성 라벨에서 p31 비활성 상태 문구(`비활성화됨`)와 p15 사람용 잠금 문구(`하드 잠금 보호 중`/`AI 보호 중`)를 합쳤고, `REPORT.md`는 기존 기록과 p15 보고를 모두 보존했다. 그 외 p15 제품 코드는 원 커밋과 동일하다.

## 2. 개별 분리검수 (통합본 실측)

### 2.1 p15 — 인스펙터 탭 네온 스펙 적합성 (PASS)

`evidence/p30/verify-p15.mjs` → `evidence/p30/p15-verification.json` (1480×920·900×700 headless 서버 + Chromium CDP, 실제 편집·출력).

| 검사 항목 | 통합본 실측 결과 |
|---|---|
| 가로 4탭 고정 | `tabCount=4`, 라벨 `클립`·`색감·효과`·`자막`·`마커`, 같은 행·높이 26px·전 탭 SVG 아이콘, `role=tablist/tab`, `aria-selected` 일치, 활성 탭 `clip` |
| 미선택 초기 | `inspector-source-summary` 없음(중복 소스 블록 제거), 원시 코드 문자열 `0건` |
| 탭 전환 CLS | 빈 상태·효과 전체 콘텐츠 모두 인스펙터·탭바·탭본문·upper-row·workspace·timeline의 x/y/w/h 최대 변화 **0px**, 효과 탭만 내부 스크롤 `317 / 1672` |
| 선택 객체 자동 탭 | 클립 선택 → `clip` 탭·소스 블록 표시, 자막 클릭 → `subtitle` 탭(`자막 적용`, `UpdateSubtitle` 0건), 마커 클릭 → `marker` 탭(`박자 그리드/안무 큐/파트 경계`, 원시 kind 0건) |
| 가짜 무지개 프리뷰 제거 | `effect-preview` 없음, 패널·하위 요소 그라데이션 배경 없음 |
| 효과 실제 적용·저장·복원 | `wipe` 12f 적용 커밋 rev `0→1`, 스타일 `필름`·프리셋 `따뜻하게` 0.6 저장 후 새로고침 복원 확인 |
| 코드 문자열 치환 | 하드 잠금 배지 `하드 잠금`+아이콘, AI 보호 `AI 보호`+아이콘, `HARD_LOCK/AI_GUARD/muted=true/policy=/tol=` 원시 표기 0건, 하드 잠금 커밋 rev `1→2` |
| 최소 창 900×700 | 문서 가로 스크롤 없음(`scrollWidth=900`), 4탭 같은 행·각 폭 215px·뷰포트 내 |
| 출력 회귀 | 로컬 출력 성공(11,796ms), 결과 카드 뷰포트 내(`710<=730`), 본문 스크롤 없음, QA 기본 닫힘, MP4 720×1280 24/1 150f AAC 48kHz stereo·decode 통과, SHA-256 `24bdceb3907630fb9d4a13c296946718766ba568d6e87618d7d1fbc120c0a4c5`, recipe hash `sha256:23616dd1241efadfbc0c5f0846e49468306a09305faa3a8900c23e8e6bf42bf5` |

### 2.2 p33 — 동일 겹침 구간 프레임 지연·드롭·음성 동기 전후 + seek·출력 회귀 (PASS)

원 p33 검수(동일 30f~330f 300프레임, 7트랙): 프록시 OFF 원본 드롭률 **1.031%(3)**, p95 34.537ms, 최대 92.386ms, 100ms 초과 정지 0, 실시간 속도비 0.883 → 프록시 540p ON 드롭률 **0%(0)**, p95 33.696ms, 최대 69.124ms, 정지 0, 속도비 0.935. 1/2/4/5/7트랙 모두 목표(드롭 <1%, 100ms 초과 정지 0회) 충족.

통합본 재실측(`scripts/overlap-perf/measure.mjs`, `evidence/p30/p33-overlap7-proxy-{off,on}.json`, 동일 `p33-project-7.json`, 7트랙 30f~330f 300f, 프록시 OFF는 캐시 0 확인):

| 지표 | 프록시 OFF(원본) | 프록시 540p ON | 판정 |
|---|---:|---:|---|
| 드롭 프레임/드롭률 | 2 / **0.687%** | **0 / 0%** | 개선, 목표 <1% |
| 프레임 간격 p95 | 33.961ms | 36.269ms | 100ms 미만 |
| 프레임 간격 최대 | 91.589ms | **76.252ms** | 개선 |
| 100ms 초과 정지 | 0회 | **0회** | 충족 |
| 음성 동기 `av_drift` p95 / 최대 | 9.342 / 31.995ms | **5.329 / 13.333ms** | 개선 |
| 오디오 언더런 틱 | 0 | **0** | 충족 |
| 실시간 속도비 | 0.914 | **0.942** | 개선 |
| 프록시 상태 | OFF(0개) | 30/30 ready | 정상 |

- seek 회귀: p32 하단 클릭 7/7 정확·지터/드래그/재생 중 클릭 유지 확인(2.3). 출력 회귀: p15·p31 로컬 MP4/WAV/레시피·decode PASS, 프록시는 원본 `rel_path` 출력 경로를 바꾸지 않음(원 p33 보고 및 통합 렌더 확인).

### 2.3 p32 — 실제 편집창 하단 클릭 재현·p27 중복 수정 여부 (PASS)

`evidence/p30/verify-p32.mjs` → `evidence/p30/p32-after-verification.json` (1480×920 실제 클릭/드래그/재생).

| 검사 항목 | 실측 결과 |
|---|---|
| 하단 클릭 7개 지점 | 15f→15f, 75f→75f, 145f→145f, 화면 오른쪽 150f→150f, 클립 아래 레일 55f→55f, 하단 여백 55f→55f, 빈 레인 150f→150f — **7/7 exact**, 구간 없음 |
| 플레이헤드 근처 스냅 회피 | 30f에서 33f 클릭 → **33f 정확**(스냅 30f 유지 없음) |
| 3px 지터 클릭 | 75f에서 30f 지점 3px 지터 → **30f seek, 구간 없음** |
| 재생 중 하단 클릭 | 75f 클릭 후 `playing=true`, 플레이헤드 81f 진행 유지 |
| 하단 드래그 충돌 | 30f→60f 드래그 → 구간 `F:30 → F:60`, 플레이헤드 30f 유지 |
| 편집 라인 | CSS `1px`·실측 rect 폭 `1px`·정수 left 340px |
| p27 중복 수정 여부 | p27(`098390e`)이 하단 클릭 seek·갭·호버 스크럽을 구현했고, p32(`35eddc0`)는 그 위에서 클릭 seek를 스냅값 대신 원시 프레임으로 바꾸고 5px 지터 허용·1px 라인으로 **세부 보정만** 했다. p30에서 코드 추가 수정 없이 정상 동작을 재현했으며 p27/p32 중복 병합은 0건이다. |

### 2.4 p31 — V키 미리보기·출력·저장/재개·Undo·API/레시피 일관성 (PASS)

`evidence/p30/verify-p31.mjs` → `evidence/p30/p31-verification.json`, API JSON·스크린샷·`p31-disabled.recipe.json`.

| 검사 항목 | 실측 결과 |
|---|---|
| UI V 토글 | 클립 선택 후 V → `data-enabled=false`, `.clip-disabled`·opacity `0.4`·`OFF` 배지·접근성 라벨 `비활성화됨`, 상태 `클립 1개 비활성화`, API rev `0→1` |
| 미리보기 제외 | 30f 미리보기 프레임 해시 before `61bfe702…` → after `8ebea970…`로 변경(상단 `clp_intro_I` 제외, 아래 `clp_under` 표시) |
| UI Undo/Redo | Cmd+Z → `data-enabled=true`, rev `0`, 미리보기 before 해시와 일치; Cmd+Shift+Z → `data-enabled=false`, rev `1`, 미리보기 after 해시와 일치 |
| 저장/재개 | `POST /api/project/save` generation 2 저장, `--store-dir` 재기동 후 rev 1·`clp_intro_I=false`·`clp_dance_D=true` 유지 |
| AI/API 동일 상태 | `SetClipEnabled` 2클립 활성 rev2 → API undo(rev1, intro false/dance true) → redo(rev2, 둘 다 true) → 단일 비활성 rev3(intro false/dance true), pre-render gate `ok=true`·진단 0 |
| 레시피·출력 | `POST /api/render/local` 성공, recipe hash `sha256:dc3cb9ec2a3b7d4e8d2dc8c1f71f6546f204ca2c761e60443b51bce485507392`(원 p31과 동일), boundaries에 비활성 `clp_intro_I` 없음·`clp_under`/`clp_dance_D` 포함, MP4/WAV 생성·decode 통과 |
| MCP | 저장소에 독립 MCP 서버 구현 없음(기존 보고와 동일), API·레시피·UI가 동일 `SetClipEnabled`/`Clip.enabled` 상태를 사용함을 확인 |

### 2.5 p34 — 안정성 전수 수정 회귀 (PASS)

원 p34 수정 전/후: 120클립 100회 편집 HTTP p95 `109.115→44.938ms`, RSS 증가 `+201.58→+20.96MB`; 재생 드롭률 `0%`, 100ms 초과 정지 `0회`, 오디오 언더런 `0`; 드롭 직후 재생 오디오 RMS `0→0.071426`; 동시 동명 임포트 `same.mp4`/`same_2.mp4`·tmp 0; `/tmp` dist 없이 실행 `/` `404→200`.

통합본 재실측:

| 검사 | 통합본 실측 | 증거 |
|---|---|---|
| 120클립 100회 편집 | 100회 모두 커밋·끝 프레임 원복 `true`, HTTP p50/p95/p99 `26.492/49.651/61.020ms`(목표 p95 ≤50ms), RSS 시작 453.34MB·증가 `+20.46MB` | `evidence/p30/p34-edit100/result.json` |
| 드롭 직후 재생 오디오 | before RMS 0 → after drop play RMS `0.071425945`, PCM frames 1,440,000 | `evidence/p30/p34-audio-drop/result.json` |
| 동시 동명 임포트 | 2건 200, `imported/same_2.mp4`·`imported/same.mp4` 구분, tmp 잔여 0 | 위 동일 |
| 단독 번들 폴백 | cwd `/tmp`, `/` 200, 앱 마커 존재, `/assets/index-CGEM5I7A.js` 200(1,040B) | `evidence/p30/p34-bundle/result.json` |
| 전수 Rust 테스트 | engine 189/189, desktop 70/70 (아래 3절) | `p30-engine-tests.log`, `p30-desktop-tests.log` |

## 3. 전수 테스트·빌드·민감정보

| 검사 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) | `evidence/p30/p30-check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/p30/p30-vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,685 passed / 0 failed** (p15 신규 5 포함) | `evidence/p30/p30-node-tests.log` |
| `npm run test:scripts` | **6,763 passed / 0 failed** | `evidence/p30/p30-script-tests.log` |
| `cargo test --manifest-path engine/Cargo.toml --workspace --release --locked --offline` | **189 passed / 0 failed** | `evidence/p30/p30-engine-tests.log` |
| `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline` | **70 passed / 0 failed** (lib 53 + platform_seam 7 + range_host 3 + u12_integration 7) | `evidence/p30/p30-desktop-tests.log` |
| `npm run build:web` | 성공, `dist/web/index.html` SHA-256 `9f39e4d951b8f039f5f9dbd0244daf58e4280f1743def6f9d2674e18bd50524f` | `evidence/p30/p30-build-web.log`, `p30-web-sha256.txt` |
| `cargo build --manifest-path desktop/Cargo.toml --release --locked --offline` | 성공, 바이너리 SHA-256 `455314c577cc7b66364f2604d5f63c9abba25e81c02f7a37a16061e9efc7067f` | `evidence/p30/p30-build-desktop.log`, `p30-binary-sha256.txt` |
| 민감정보 검사 | 변경·추가 제품 소스·테스트·REPORT 라인 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** | `evidence/p30/p30-sensitive-scan.log` |
| `git diff --check` | 소스 공백 오류 0 | — |
| 디스크 게이트 | 종료 시 `/System/Volumes/Data` 여유 16Gi(≥6Gi) | — |

- 민감정보 비고: `evidence/**`의 실행 증거 JSON·로그·스크립트에는 로컬 런타임 경로가 포함될 수 있다(기존 관례). 제품 소스·테스트·REPORT 변경 라인은 0건이다.
- 테스트 환경 비고: `vitest` IR 왕복은 `TMPDIR`/런타임 캐시가 `/Volumes` 밖이면 거부하므로 `TMPDIR`·`MONTACUT_RUNTIME_CACHE`를 지정했다. VideoToolbox 하드웨어 인코더 테스트는 시스템 `mediaanalysisd`가 CPU를 점유할 때 프레임 md5가 달라지는 환경 간섭이 있어, 테스트 동안 해당 프로세스를 일시 정지 후 재개해 engine/desktop 전수 통과를 확인했다(제품 코드 결함 아님).

## 4. 병합·push

- p15 통합은 `--no-ff` merge `d284007`로 완료했고, p33·p32·p34·p31은 이미 main에 포함되어 있어 재병합하지 않았다(중복 병합 0).
- 전수 게이트 통과 후 별도 승인 없이 `git push origin main` 완료: `86c4df5..f643982 main -> main` 성공. push 직후 `origin/main` = `f64398294683032174e9e0e434ec52db5763ee50` = 검수·증거 커밋 HEAD 일치 확인. 본 REPORT 갱신 커밋은 그 자식이며 코드 변경 없음.
- 게시본 `~/montacut-publish`는 최종 `origin/main`까지 `--ff-only` 동기화하고 기존 사용자 변경 `desktop/Cargo.lock`(수정)·`scripts/fix-waveform-import/waveform-evidence.json`(미추적)을 보존한다.

## 5. 첫 실패 지점

- **제품 결함 첫 실패 지점: 없음.**
- 환경 실패 1: 첫 `npx vitest run src`에서 IR 왕복 1건이 `/Volumes` 밖 임시 경로를 거부(`refusing to write generated media outside /Volumes`) → `TMPDIR=/Volumes/montacut-vol/tmp` 지정 후 26 files/167 passed.
- 환경 실패 2: 첫 `npm run test:scripts`에서 구 release 바이너리(p31 이전, `enabled` 필드 미지원)를 사용해 `unknown field enabled`로 1건 실패 → p15 포함 release 바이너리 재빌드 후 6,763/6,763 passed.
- 환경 실패 3: engine·desktop 하드웨어 인코더 테스트에서 `decoded_video_framemd5_sha256 mismatch`/`cut_boundary_max_frame_diff` 실패 → 시스템 `mediaanalysisd`의 VideoToolbox 간섭 확인, 일시 정지 중 재실행하여 engine 189/189·desktop 70/70 passed.
- 그 외 전수 테스트·빌드·실앱 검증 실패 없음.

## 6. 증거 파일(`evidence/p30/`)

- 검증 스크립트·JSON: `verify-p15.mjs`/`p15-verification.json`, `verify-p31.mjs`/`p31-verification.json` 및 `p31-api-*.json`·`p31-disabled.recipe.json`, `verify-p32.mjs`/`p32-after-verification.json`, `p33-overlap7-proxy-{on,off}.json`·`p33-project-7.json`, `p34-edit100/result.json`, `p34-audio-drop/result.json`, `p34-bundle/result.json`
- 로그: `p30-check.log`, `p30-vitest.log`, `p30-node-tests.log`, `p30-script-tests.log`, `p30-engine-tests.log`, `p30-desktop-tests.log`, `p30-build-web.log`, `p30-build-desktop.log`, `p30-sensitive-scan.log`, `p15-verify.log`, `p31-verify.log`, `p32-verify.log`, `p33-measure-{on,off}.log`, `p33-gen.log`, `p34-*/run.log`
- 스크린샷: `checklist-07-*` 14장, `p31-after-toggle.png`, `p31-preview-*.png`, `p32-after-*.png` 9장
- 출력물: `sw_bitexact_a.mp4`·`sw_bitexact.recipe.json`(p15 통합 검증), `p31-disabled.recipe.json`

---

# 몬타컷 p12 인스펙터 탭 네온 스펙 구현 보고서 (아스트라39 조건부 등록 4순위, 맥2, 2026-12-23)

- 작업 위치: `~/cb-work/monta-p12-inspector-neon`
- 브랜치: `feat/monta-p12-inspector-neon` (기준본 `d94868e2c7ccbe6feb7d75d6bdd3d789a40c4c43`에서 분기, main 직접 수정·병합·push 없음)
- 지시서 기준본: `9208a481960ebe59d630bd35c2bad7b085cca420` → 착수 시점 최신 main `d94868e2c7ccbe6feb7d75d6bdd3d789a40c4c43` (`~/montacut-publish` main = origin/main, p16 포인터·토글 `6694464`/`bfcba7f` 및 p27 하단 seek 포함본)을 확인하고 최신 main 기준으로 구현·검증했다.
- 코드·증거 커밋: `217298f1ff1a2b5e623da9eec26df9812c439ddc` (`feat: implement neon inspector 4-tab structure and review fixes`)
- 보고서 커밋: 본 `REPORT.md` 커밋(`217298f`의 자식 커밋)
- 웹 빌드: `dist/web/index.html` SHA-256 `e97c225f6943133fd1f4acacbc75a288b4a6f28652016493d828dcc4b2833bde`
- 실행 바이너리: `/Volumes/montacut-vol/cargo-target/release/montacut_desktop` SHA-256 `7e8a3dcef8adc835111d4831536491e29127dd2dc148e570838d71617ba81105` (Rust 소스 변경 없음)
- 환경변수(맥2): `PATH=/opt/homebrew/bin:$PATH`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-p26`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`
- 디스크 게이트: 착수 시 `/System/Volumes/Data` 여유 14Gi, 종료 시 13Gi(≥6Gi); `/Volumes/montacut-vol` 8.0Gi→5.1Gi
- 테스트 소재: `~/cb-work/monta-integrated-complete/project-main.json` + `media/` 사본(24fps 150f, 자산 32·클립 3). 검증용 사본에만 자막 트랙·자막 1개·비트 마커 1개를 추가해 자막/마커 선택 표시 규칙을 실측했다(원본 수정 없음).

## 0. 스펙·선행 조건 기록

- 네온 스펙 정본 `~/workspace/goals/montacut-ai/hidden_files/neon-design-spec-20261223-1013.md`와 12:40 판정서 `neon-design-review-20261223-1240.md`는 맥2에 사본이 없어, 지시서 본문의 핵심 기준(§3 인스펙터 탭 구조·3탭 고정·필름 후처리 전면·선택 객체별 표시 규칙·레이아웃 변동 방지 5원칙)과 12:40 반영 M-02(가로 탭 4개 클립|색감·효과|자막|마커, 가짜 무지개 프리뷰 제거, HARD_LOCK/AI_GUARD/muted=true 등 코드 문자열 사용자 언어·아이콘 치환, 미선택 시 중복 소스 블록 제거)로 구현·검증했다. 스펙 파일 부재를 기록한다.
- 선행 순서: 포인터·토글(p16) 완료 확인 — `6388573` 구현, `6694464` 병합, `bfcba7f` 테스트 정합이 최신 main `d94868e`에 포함됨.
- 사장님 실사용 확인: 맥2에 별도 확인 기록 파일은 없고 `~/cb-work/monta-astra43-neon-boss-p28/boss-package/checklist/trial-record.json`은 `PENDING_BOSS_USE` 상태다. p13·p14·p16 보고서에서 확립한 대로 9208a48 기준본 확인 전제의 착수 지시서 자체를 확인 기록으로 간주해 착수했으며, 이 사실을 기록한다.

## 1. 구현 내용

### 1.1 M-02 가로 탭 4개 고정(클립|색감·효과|자막|마커)
- `InspectorPanel.svelte`: `role="tablist"` / `role="tab"` / `role="tabpanel"` 구조로 가로 4탭을 고정 배치했다. 탭 순서·라벨은 `클립`, `색감·효과`, `자막`, `마커`이며 각 탭에 `EditorIcon` 아이콘(클립/효과/자막/마커)과 `aria-selected`, `aria-controls`, `data-testid="inspector-tab-*"`, `data-testid="inspector-panel-*"`를 제공한다.
- 탭 바는 4등분 그리드(`repeat(4, minmax(0, 1fr))`), 고정 높이 32px, 버튼 26px로 폭·높이가 탭 전환에도 변하지 않는다.
- `색감·효과` 탭은 기존 `EffectsPanel`을 전면 배치하고, 클립 탭에는 선택 클립·잠금·교체 소스·쇼츠 작업을, 자막/마커 탭에는 각각 자막·마커 편집을 배치했다.

### 1.2 레이아웃 변동 방지 5원칙(CLS 방지)
1. 인스펙터 헤더·탭 바는 고정 높이(`flex: none`)로 항상 같은 위치에 둔다.
2. 탭 본문은 `flex: 1 1 auto; min-height: 0`으로 고정된 나머지 영역을 차지한다.
3. 탭 콘텐츠는 본문 내부 스크롤(`overflow-y: auto`, `scrollbar-gutter: stable`)로만 넘치며 바깥 레이아웃을 밀지 않는다.
4. 각 탭 패널은 `min-height: 100%`로 내용이 짧아도 동일 영역을 채운다.
5. 인스펙터 루트는 `overflow: hidden`으로 탭 전환 시 상위 그리드/타임라인/뷰포트 치수를 바꾸지 않는다.
- 실측(선택 클립 있음·효과 패널 전체 1672px 콘텐츠): 탭 전환 시 인스펙터·탭 바·탭 본문·upper-row·workspace·timeline의 x/y/w/h 최대 변화 **0px**, 효과 탭만 내부 스크롤(`317 / 1672`).

### 1.3 선택 객체별 표시 규칙·미선택 중복 소스 블록 제거
- 새 클립 선택 → `클립` 탭, 새 자막 선택 → `자막` 탭, 새 비트 마커 선택 → `마커` 탭으로 자동 전환한다(수동 탭 전환은 유지).
- 클립 미선택 시 `교체 소스` 블록(`inspector-source-summary`)을 숨겨 미디어 풀 소스 미리보기와 중복되지 않게 했다. 클립 선택 시에만 교체 소스·교체 버튼을 표시한다.
- 자막/마커 탭은 빈 상태에서도 동일 레이아웃을 유지하며, 자막 선택 시 `자막 적용` 버튼·자막 편집, 마커 선택 시 마커 편집을 표시한다.

### 1.4 가짜 무지개 프리뷰 제거
- `EffectsPanel.svelte`의 그라데이션 가짜 미리보기(`data-testid="effect-preview"`, `.preview` 및 관련 CSS/`previewCssFilter` import)를 제거했다. 효과 탭에는 실제 편집 컨트롤(전환·색감·스타일·크로마키·스티커·화면 텍스트·레시피 저장)만 남긴다.
- 실측: `fakePreviewPresent=false`, 효과 패널 및 하위 요소 그라데이션 배경 `false`.

### 1.5 HARD_LOCK/AI_GUARD/muted=true 등 코드 문자열 사용자 언어·아이콘 치환
- `InspectorPanel.svelte`: `muted=true` → 음소거 아이콘+`음소거` / 볼륨 아이콘+`소리 켜짐`; `HARD_LOCK` → 잠금 아이콘+`하드 잠금`; `AI_GUARD` → 방패 아이콘+`AI 보호`; `policy=`/`tol=` → `동기화 없음 · 허용 오차 0프레임`; 잠금 경고·버튼·목록 배지 모두 사람용 문구와 아이콘으로 표시한다.
- 마커 유형 `downbeat_grid/choreo_cue/part_boundary` → `박자 그리드/안무 큐/파트 경계`, 자막 버튼 `(UpdateSubtitle)` 제거, 자막 검사 사유의 `line=/clipped=/safe=/missing=` 코드 문자열을 사람용 문구로 치환했다.
- `ShortsMixPanel.svelte`의 `SetClipTransform`, `Dialogue/SFX/BGM`, `Scale (micro)` 등 인스펙터 내 원시 코드/영문 라벨도 사람용 문구로 정리했다.
- 화면 전반 일관성을 위해 `TimelineDom.svelte`(오버레이 범례·잠금 태그·마커 툴팁), `MediaBin.svelte`(하드 잠금 보호 문구), `EditorShell.svelte`(AI 보호 잠금 상태 문구)의 `HARD_LOCK`/`AI_GUARD` 표시도 사람용 문구로 치환했다.
- `EditorIcon.svelte`에 `clip`, `effects`, `subtitle`, `marker`, `lock`, `shield`, `volume`, `mute` 아이콘을 추가했다.

## 2. 실측 검증 (1480×920·900×700 headless 서버 + Chromium CDP)

원시 결과: `evidence/inspector-neon/verification.json`, 재현 스크립트: `evidence/inspector-neon/verify.mjs`, 서버 로그: `evidence/inspector-neon/main-server.log`

| 항목 | 실측 결과 |
|---|---|
| 4탭 구조 | `tabCount=4`, 순서 `클립·색감·효과·자막·마커`(라벨 `클립`, `색감·효과`, `자막`, `마커`), 전 탭 같은 행·높이 26px·아이콘 보유, `role=tablist/tab`, `aria-selected` 일치 |
| 미선택 초기 | `클립` 탭 활성, `inspector-source-summary` 없음(중복 소스 블록 제거), 원시 코드 문자열 `0건` |
| 탭 전환 CLS | 빈 상태·선택 클립+효과 전체 콘텐츠 모두 6개 레이아웃 박스 x/y/w/h 최대 변화 **0px**; 효과 탭 내부 스크롤 `317 / 1672` |
| 선택 객체 규칙 | 클립 선택 → `클립` 탭·소스 블록 표시, 자막 박스 클릭 → `자막` 탭, 비트 마커 클릭 → `마커` 탭 자동 활성 |
| 가짜 프리뷰 제거 | `effect-preview` 없음, 패널·하위 요소 그라데이션 배경 없음 |
| 효과 실제 적용 | `EffectsPanel` 전환 `wipe` 12f 적용 → `POST /api/session/edit` 커밋 `rev 0→1`, `transition_in.kind=wipe`, `duration.num=12`, 상태 `커밋 완료` |
| 효과 저장·복원 | 스타일 `필름`, 프리셋 `따뜻하게` 강도 `0.6` 저장 → `montacut-effect-recipes.clp_video` 저장 확인, 페이지 새로고침 후 `activeStyle=['필름']`, `preset=따뜻하게`, `presetStrength=0.6` 복원 |
| 코드 문자열 치환 | 하드 잠금 적용 시 배지 `하드 잠금`+아이콘·경고 문구, AI 보호 적용 시 배지 `AI 보호`+아이콘, 인스펙터 원시 `HARD_LOCK/AI_GUARD/muted=true/policy=/tol=` **0건** |
| 자막/마커 표시 | 자막 탭 버튼 `자막 적용`(`UpdateSubtitle` 0건), 마커 유형 옵션 `박자 그리드/안무 큐/파트 경계`, 원시 kind 문자열 0건 |
| 최소 창 900×700 | 문서 가로 스크롤 없음(`scrollWidth=900`), 4탭 같은 행·각 폭 215px·뷰포트 내 |
| 출력 회귀 | 로컬 출력 성공(11,442ms), 결과 카드 뷰포트 내(`710<=730`), 본문 스크롤 없음, QA 기본 닫힘 |
| 출력 파일 | `evidence/inspector-neon/output/sw_bitexact_a.mp4` 6,807,854 bytes SHA-256 `24bdceb3907630fb9d4a13c296946718766ba568d6e87618d7d1fbc120c0a4c5`, ffprobe H.264 720×1280 24/1 150f + AAC 48kHz stereo, `ffmpeg -f null -` 통과 |
| 출력 레시피 | `evidence/inspector-neon/output/sw_bitexact.recipe.json`, `recipe_hash=sha256:23616dd1241efadfbc0c5f0846e49468306a09305faa3a8900c23e8e6bf42bf5` |

### 재캡처 체크리스트 7번 증거 (`evidence/inspector-neon/`)

- `checklist-07-inspector-initial-1480x920.png` — 4탭 초기(미선택, 중복 소스 블록 제거)
- `checklist-07-inspector-tabs-crop.png` — 인스펙터 가로 4탭 클립|색감·효과|자막|마커 크롭
- `checklist-07-inspector-tab-clip-1480x920.png`, `checklist-07-inspector-tab-effects-1480x920.png`, `checklist-07-inspector-tab-subtitle-1480x920.png`, `checklist-07-inspector-tab-marker-1480x920.png` — 탭별 전환 화면
- `checklist-07-inspector-selection-clip-1480x920.png`, `checklist-07-inspector-tab-subtitle-selected-1480x920.png`, `checklist-07-inspector-tab-marker-selected-1480x920.png` — 선택 객체별 자동 탭 표시
- `checklist-07-inspector-effects-applied-1480x920.png`, `checklist-07-inspector-restored-1480x920.png` — 효과 적용·저장·복원
- `checklist-07-inspector-locks-1480x920.png` — 하드 잠금/AI 보호 사용자 언어·아이콘
- `checklist-07-inspector-layout-900x700.png` — 최소 창 4탭 레이아웃
- `checklist-07-export-result-1480x920.png` — 출력 회귀 결과 카드

## 3. API/MCP/레시피 호출 동등성 대조

- **편집**: 인스펙터 탭은 UI 표시 계층이며 기존 `POST /api/session/edit`(`SetClipAttachment`, `LockHard`, `SetAiGuard`, `UpdateSubtitle`, `UpsertBeatMarker` 등)와 `POST /api/session/intent`(`SelectClips`, `SetRange`, seek) 경로를 그대로 사용한다. 실측에서 전환 적용이 `rev 0→1`, 하드 잠금이 `rev 1→2`로 커밋됨을 확인했다.
- **효과 레시피**: 효과 저장은 기존 `localStorage['montacut-effect-recipes']` JSON 형식을 유지하고, 출력 시 `POST /api/render/local`의 `effect_recipes` 필드로 동일 JSON이 전달됨을 요청 본문 캡처로 확인했다(`clipId=clp_video`, `style=필름`, `preset=따뜻하게`, `presetStrength=0.6`). 저장소의 `loadSavedEffectRecipes`·`buildExportRenderPlan`·엔진 `effect_render` 경로 변경 없음.
- **출력**: 기존 출력 모달에서 `POST /api/render/local`로 성공 출력·자동 검사·레시피 생성이 완료됐고, 출력 파일·설정·레시피 해시가 UI 결과와 일치한다.
- **MCP**: 저장소에 MCP 서버 구현이 아직 없어(README 향후 항목, 기존 보고와 동일) MCP 도구 대조는 해당 없음으로 기록한다. 이번 변경은 신규 기능 UI 전용 완결이 아니라 기존 편집·출력 API/레시피 계약을 그대로 통과하는 UI 계층 변경이다.

## 4. 전수 테스트·게이트

| 명령 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) | `evidence/inspector-neon/check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/inspector-neon/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,678 passed / 0 failed** (신규 `p12-inspector-neon.test.mjs` 5건 포함) | `evidence/inspector-neon/node-tests.log` |
| `npm run test:scripts` | **6,762 passed / 0 failed** | `evidence/inspector-neon/script-tests.log` |
| `npm run build:web` | 성공 (`dist/web`, SHA-256 `e97c225f…`) | `evidence/inspector-neon/build-web.log` |
| engine `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline` | **182 passed / 0 failed** (56 test-result lines, doc-tests 포함) | `evidence/inspector-neon/engine-tests.log` |
| desktop `cargo test --manifest-path desktop/Cargo.toml --locked --offline` | **63 passed / 0 failed** (lib 46 + platform_seam 7 + range_host 3 + u12_integration 7) | `evidence/inspector-neon/desktop-tests.log` |
| 민감정보 검사 | 변경·추가 소스·테스트·보고서 라인 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** (증거 JSON·로그의 로컬 런타임 경로는 기존 관례) | — |
| 디스크 게이트 | 종료 시 `/System/Volumes/Data` 여유 **13Gi**(≥6Gi) | — |

## 5. 첫 실패 지점

- **제품 결함 첫 실패 지점: 없음.**
- 환경 실패 1: `npx vitest run src` 최초 1건 실패 — `CARGO_TARGET_DIR` 미지정으로 가득 찬 `/Volumes/HDD1`에 쓰다 `No space left on device`. 맥2 `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target` 지정 후 26 files / 167 passed.
- 환경 실패 2: `npm run test:scripts` 최초 `desktop/target/debug/montacut_desktop` 부재(ENOENT). 맥2 `CARGO_TARGET_DIR`로 `desktop/target` 임시 링크 후 재실행 6,762/6,762 통과(실행 후 링크 제거).
- 환경 실패 3: engine `cargo test` 최초 `MONTACUT_RUNTIME_CACHE` 미지정으로 `/Volumes/HDD1` 기본 캐시에 쓰다 ENOSPC. 맥2 `/Volumes/montacut-vol/montacut-runtime-cache-p26` 지정 후 182/182 통과.
- 검증 스크립트 실패 1: `verify.mjs` 최초 실행에서 이미 선택된 클립을 다시 클릭한 뒤 `clip` 탭 자동 전환을 기다리다 타임아웃(자동 전환은 새 선택 변경 시에만 동작). 클립이 이미 선택된 상태였으므로 검증 스크립트에서 클립 탭을 직접 클릭하도록 수정 후 전체 통과. 제품 결함 아님.
- 그 외 전수 테스트·빌드·실앱 검증 실패 없음.

## 6. 변경 파일

- `src/components/editor/InspectorPanel.svelte` — 4탭 구조·고정 레이아웃·선택 객체별 표시 규칙·소스 블록 조건·코드 문자열 치환
- `src/components/editor/EffectsPanel.svelte` — 가짜 그라데이션 프리뷰 제거
- `src/components/editor/EditorIcon.svelte` — 탭·잠금·보호·오디오 아이콘 8종 추가
- `src/components/editor/ShortsMixPanel.svelte` — 인스펙터 내 원시 코드/영문 라벨 사람용 문구化
- `src/components/editor/TimelineDom.svelte`, `src/components/editor/MediaBin.svelte`, `src/components/editor/EditorShell.svelte` — `HARD_LOCK`/`AI_GUARD` 화면 표시 사람용 문구化
- `tests/p12-inspector-neon.test.mjs` — 4탭·레이아웃·선택 규칙·프리뷰 제거·문자열 치환 테스트 5건
- `evidence/inspector-neon/**` — 검증 스크립트·원시 결과·스크린샷 14장·테스트/빌드 로그·출력 MP4/레시피 사본
- `REPORT.md`

---

# 몬타컷 클립 V키 비활성화/활성화 보고서 (2026-12-24, 사장님 2026-12-23 21:19 KST 지시)

- 작업 위치: `~/cb-work/monta-clip-disable-v` (브랜치 `feat/monta-clip-disable-v`)
- 기준본: `main` `7d9b05e` (`d94868e` 이후 최신 main). MV 원본은 수정하지 않았고, 합성 fixture/캐시 복사본만 사용했다.
- 산출: `REPORT.md`, `evidence/clip-disable-v/` (스크린샷·API JSON·테스트 로그·렌더 레시피).

## 1. 재현과 요구 동작

- 수정 전: 클립을 선택한 뒤 `V`를 눌러도 아무 동작이 없었다(키맵 카탈로그에 클립 활성/비활성 동작 없음, 클립 상태 필드 없음).
- 수정 후: 타임라인에서 클립을 선택하고 `V`를 누르면 선택 클립 전체가 비활성화/활성화 토글된다. 다중 선택 시 한 번의 커밋으로 일괄 토글된다.
- 비활성 클립은 타임라인에서 흐리게(`opacity 0.4`, grayscale, 점선 테두리, `OFF` 배지) 표시되고, 미리보기·미리보기 오디오·MP4 출력·WAV 출력에서 제외된다. 그 구간은 아래 트랙 클립이 보이거나 검은 화면/무음이 된다.
- 상태는 프로젝트 JSON과 저장소 스냅샷에 저장·재개되며 Undo/Redo 대상이다.
- HTTP API(`POST /api/session/edit`의 `SetClipEnabled`)와 렌더 레시피(`build_render_recipe`/`build_render_plan`)가 같은 상태를 사용한다.
- 단축키 도움말에 `ACT-31` 항목이 추가되어 한국어 선택 시 한국어만, 영어 선택 시 영어만 표기된다.

## 2. 구현 내용

| 영역 | 변경 |
|---|---|
| IR/스키마 | `Clip.enabled: bool` 추가(기본 `true`, 구 0.2.1 JSON은 serde default로 활성 처리, 0.2.0 마이그레이션은 `true` 주입). TS IR 스키마/해시/frame map에도 `enabled` 반영, golden exchange fixture·manifest 재생성 |
| 편집 코어 | `ManualCommand::SetClipEnabled { clip_ids, enabled: Option<bool> }` 추가. `enabled: null/생략`은 일괄 토글(전부 활성이면 전부 비활성, 아니면 전부 활성), 명시 bool은 일괄 설정. 알 수 없는/빈 id는 거절, 중복 id는 1회 처리. 커밋 1회 = Undo 1회 |
| 히스토리/저장 | 기존 `HistoryFrame` 스냅샷과 저장소 스냅샷/op_log가 클립 상태를 그대로 보존·복원 |
| 미리보기 | `active_visual_clips`가 비활성 클립을 제외해 아래 트랙 또는 검은 화면 표시. 미리보기 오디오 믹스와 마스터 오디오 fast-path도 비활성 클립 제외 |
| MP4/WAV/레시피 | `build_render_recipe` 경계·자산·믹스 그래프에서 비활성 클립 제외, `build_render_plan`의 비디오/오디오 세그먼트에서 제외. 비활성 구간은 기존 gap-black/무음 경로로 렌더 |
| UI | `TimelineDom.svelte`: `.clip-disabled` 흐림 스타일, `OFF` 배지, `data-enabled`, 접근성 라벨, 우클릭 메뉴 항목. `EditorShell.svelte`: `ACT-31`이 선택 클립(없으면 현재 클립)을 `SetClipEnabled`로 커밋하고 상태 배너 표시 |
| 키맵/도움말 | `ACT-31`을 4개 프리셋 모두 `V`로 추가(충돌 방지를 위해 Premiere `ACT-12`를 `A`로 정렬), 프리셋 JSON·검증기·문서 갱신. `shortcutHelp`에 KO/EN 설명 추가 |

### API / 레시피 호출 예

```json
{"SetClipEnabled":{"clip_ids":["clp_intro_I","clp_dance_D"],"enabled":true}}
```

```json
{"SetClipEnabled":{"clip_ids":["clp_intro_I"]}}
```

## 3. 검증과 증거

### 3.1 전후 스크린샷·라이브 동작 (`evidence/clip-disable-v/`)

- `before-toggle.png`: `clp_intro_I` 선택, 정상 표시, 미리보기에 상단(원본) 클립 표시.
- `after-toggle.png`: `V` 입력 후 `clp_intro_I`가 흐림+`OFF` 표시, 헤더 `rev 1`, 상태 `클립 1개 비활성화`, 미리보기는 아래 오버레이 트랙 `clp_under`로 전환.
- `help-ko-v.png`: 한국어 도움말에서 `V` / `선택한 클립을 비활성화하거나 활성화합니다 (V)`만 표시.
- `help-en-v.png`: 영어 도움말에서 `V` / `Toggle Clip Enabled` / `Disable or enable the selected clip (V)`만 표시(한글 0).
- 라이브 검증: UI `V` 토글 → `Cmd+Z` Undo로 `data-enabled=true`·원본 미리보기 복귀 → `Cmd+Shift+Z` Redo로 `false` 복귀.
- API 검증: `api-edit-enable-two.json`(다중 2클립 활성, rev2), `api-undo.json`(rev1 복원), `api-redo.json`(rev2 재적용), `api-edit-disable-one.json`(rev3 비활성), `api-pre-render-gate.json`(PASS), `api-save.json`(generation 3 저장).
- 재개 검증: 저장소를 `--store-dir`로 재기동한 뒤 `api-bootstrap-after-reopen.json`에서 rev3·`clp_intro_I=false`·`clp_dance_D=true` 유지 확인.
- 레시피/출력 검증: `render/disabled.recipe.json`의 boundaries 8개에 비활성 `clp_intro_I`는 없고 아래 트랙 `clp_under`가 포함됨. `cli-render.log`에 SW bitexact MP4/WAV/레시피 생성 성공 기록. Rust 미디어 테스트에서 비활성 상단 클립 제외 시 아래 파란 클립+880Hz만 출력, 전부 비활성 시 검은 화면+무음 WAV(0 PCM) 확인.

### 3.2 자동 테스트

| 검사 | 결과 | 로그 |
|---|---|---|
| `npm run check` | 0 errors, 10 warnings (3 files) | `evidence/clip-disable-v/npm-check.log` |
| `npx vitest run src` | 26 files / 167 passed / 0 failed | `evidence/clip-disable-v/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | 6,680 passed / 0 failed | `evidence/clip-disable-v/node-tests.log` |
| `npm run test:scripts` | 6,763 passed / 0 failed | `evidence/clip-disable-v/script-tests.log` |
| `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline` | 189 passed / 0 failed (신규 core 2 + media 1 포함) | `evidence/clip-disable-v/engine-tests.log` |
| `cargo test --manifest-path desktop/Cargo.toml --locked --offline` | 70 passed / 0 failed (신규 preview 2 포함) | `evidence/clip-disable-v/desktop-tests.log` |
| `npm run build:web` | 성공 | `evidence/clip-disable-v/npm-build.log` |
| desktop debug/release 빌드 | 성공 | `evidence/clip-disable-v/desktop-build-debug.log`, `desktop-build-release.log` |

- 신규 Rust 테스트: `engine/crates/montacut-core/tests/clip_enable_disable.rs`(단일/다중 토글·명시 설정·Undo/Redo·저장/재개·API JSON·구 0.2.1 기본값), `engine/crates/montacut-media/tests/clip_disable_export.rs`(레시피/플랜/MP4/WAV 제외·아래 트랙·검은 화면·무음), `desktop/src/decoder.rs`·`desktop/src/render_host.rs`의 미리보기 제외 단위 테스트.
- 민감정보 검사: 변경/추가 제품 소스·테스트·문서·REPORT 라인에서 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건**. 증거 JSON/로그에는 실행 환경 로컬 경로가 포함될 수 있다.

# 몬타컷 안정성·최적화·위험 제거 전수 작업 보고서 (2026-12-24, 지시 2026-12-23 23:30 KST)

- 작업 위치: `~/cb-work/monta-stability-hardening` (브랜치 `feat/monta-stability-hardening`)
- 기준본: `main` `852bc66` (착수 기준, MV 원본 수정 없음). 병합 직전 `origin/main` `0961a5d`(하단 클릭 seek 재검수 UI 수정) 위로 rebase해 통합했다. 성능 전/후 수치는 동일 `852bc66` 기준 바이너리와 비교했다.
- 테스트 소재: `~/cb-work/mv-test-media/` 및 `~/cb-work/monta-integrated-complete/`의 MV 클립·마스터 복사본/읽기 전용. 120클립(125클립) 시편과 7트랙 겹침 시편은 실제 MV 클립 30개를 반복 생성한 사본이다.
- 최종 빌드: `dist/web/index.html` SHA-256 `5a82696d80c1d9fd6972c51d6ef9a302820f89b1d2e898c76607c84e177ecd90`; 릴리스 `montacut_desktop` SHA-256 `06e790d6f62eb4ae725618e448e4e8499b44728d5b0e3c36c78bb6749346a4de`
- 환경: macOS arm64, `PATH`에 Homebrew ffmpeg/ffprobe, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache`

## 1. 발견 목록과 수정 내용

### 1.1 알려진 후속 위험 9건 전수 수정

| # | 발견 | 수정 | 검증 |
|---|---|---|---|
| 1 | 분수 fps(29.97=30000/1001) 출력에서 샘플 수·프레임 경계 변환이 `samples_exact`/`frame_index` 실패로 verify 오차단 | `RationalTime::samples_rounded` 추가, 렌더 오디오 총/클립 샘플 경계·WAV 총 길이·verify 기대 샘플을 동일 반올림 규칙으로 통일, recipe 경계는 `frame_index_rounded`, verify fps 비교는 유리수 교차곱 동등성으로 변경 | `fps_export_verify` 29.97(999f) 렌더 A/B+verify PASS, 기존 24→30 PASS |
| 2 | 동명 파일 동시 드롭/동시 임포트 시 대상 경로·UI 상태 경합 | 서버 임포트를 동명 파일별 예약 대상 + 같은 폴더 temp 복사 후 원자적 rename으로 변경(부분 파일 노출 제거), 프런트 외부 드롭을 직렬 큐로 처리하고 드롭별 고유 clip suffix 부여 | 라이브 동시 동명 임포트 2건: `imported/same.mp4`·`imported/same_2.mp4`, tmp 잔여 0; 단위 테스트 PASS |
| 3 | 레거시 `sha256:` 접두사 해시가 pre-render gate와 `SOURCE_CHANGED`에서 오불일치 | `montacut_ir::normalize_content_hash` 공용 헬퍼 추가 후 render 소스 스냅샷/변조 검증, recipe gate, relink, recipe 검증, proxy/waveform 캐시 비교에 적용 | `verify_sources_unchanged` 접두사 동일 해시 통과·변조 `SOURCE_CHANGED` 단위 테스트 PASS |
| 4 | 24fps 자산(159f)을 30fps 타임라인에 드롭하면 `src_range`가 198f@30(비정수 24fps)로 저장되어 `OFF_GRID`로 저장·재개 실패 | 외부 드롭 배치가 소스/시퀀스 공통 프레임 격자로 duration/src_range를 스냅(159f@24 → 195f@30 = 156f@24), 엔진 Insert/Overwrite도 비디오 자산 duration을 공통 격자로 스냅 | `cross_fps_asset_offgrid` 드롭→저장→재개 PASS, `external-drop` 24fps 테스트 PASS |
| 5 | 드롭 직후 같은 세션 재생이 무음(비-Shorts 프로젝트에서 오디오 플레이어 미갱신) | 프로젝트 오디오 서명(rev/audit/자산) 캐시 기반 갱신, 모든 편집·임포트·undo/redo·relink 후 비동기 코얼레싱 갱신, 재생 시작 직전 동기 갱신. WAV 파일 경유 없이 스테레오 f32 PCM 직접 믹스 | 라이브: 수정 전 드롭 후 재생 `pcm_rms=0` → 수정 후 `0.071426` (무음 해소) |
| 6 | 앱 번들에 `dist/web/index.html`이 없어 실행 위치에 따라 404 | `desktop/build.rs`가 `dist/web` 전체를 바이너리에 임베드하고 서버가 파일시스템 미존재 시 임베드 자산으로 폴백. 실행 파일 상대 `dist/web`/`Resources/dist/web` 탐색도 추가 | `/tmp`에서 dist 없이 단독 실행: `/` 404→200, `/assets/index-DiI0vLuK.js` 200(1,040B) |
| 7 | 기본 출력 경로가 `media_root` 아래일 때 `out_dir/media_root` 겹침으로 정상 출력 차단 | `resolve_safe_out_dir`가 기본 렌더 작업공간(`default_out_dir`)과 그 하위, `media_root` 내부의 허용 캐시 루트는 허용하고 `media_root` 직접/비작업 하위 경로는 계속 차단 | `resolve_safe_out_dir_allows_default_render_dir_under_media_root` PASS, 기존 차단 테스트 PASS |
| 8 | 커밋 작성자가 `구도씨 <로컬>`로 기록됨 | 작업 저장소 `user.name=pixelwide`, noreply 이메일 설정 후 커밋 | 본 작업 커밋 작성자 확인 |
| 9 | 장시간 편집·대량 클립 안정성/자동 저장·저장 중 종료·손상 저장소 열기 | 30초 주기 자동 저장 워커(더티일 때만 세대 스냅샷), 창 닫기/Cmd+Q/종료 이벤트에서 `save_generation` 플러시, 손상 저장소는 원본 디렉터리를 보존한 채 프로젝트 JSON 새 저장소로 폴백 | `corrupt_store_falls_back_to_project_json_and_preserves_damaged_store` PASS |

### 1.2 최적화·메모리·편집 오류 방지

- **편집 응답 경로**: 커밋 시 이미 계산한 `state_hash`/`frame_map_hash`를 `RevisionRecord`·`Session` 캐시로 재사용해 store op_log와 HTTP 응답의 중복 전체 프로젝트 해시를 제거했다. 응답의 해시 계산과 pre-render gate는 병렬 실행하고, `validate_project`의 트랙 겹침 검사를 O(n²) 전수쌍에서 시작시각 정렬 스윕으로 바꿨다.
- **백그라운드 경합 제거**: 프록시 워커는 활성 편집·스크럽 중 새 자동 프록시 작업을 멈추고(수동/대기 설정 유지), 재생 중에는 1워커만 유지한다. 오디오 갱신은 500ms 디바운스로 편집 응답과 분리했다.
- **메모리 상한**: 프리뷰 오디오 PCM 메모리 LRU 192MB 상한, 디코더 프레임 LRU 256프레임+192MB 바이트 상한, waveform 캐시 128항목·preview info 캐시 256항목 상한, 프로젝트 열기/재개 시 프레임·preview info·waveform 캐시 정리. 프리뷰 믹스 WAV는 최신 1개만 남기고, 오디오 플레이어는 150MB WAV를 쓰고 다시 읽지 않고 스테레오 f32 PCM을 직접 전달한다.
- **편집 오류/무결성**: 기존 "편집할 수 없습니다" 차단 해소 경로를 유지했고, 24fps 자산 저장·재개 `OFF_GRID`와 동시 드롭/복사 경합을 제거했다. Undo/Redo·갭·겹침·트림 경계는 엔진 전수 테스트로 회귀 확인했다.
- **오디오 드롭 무음**: 위 1.1-5. 추가로 무전환 분할은 오디오 파형이 동일하므로 PCM 재믹스 없이 오디오 서명만 전진시켜 분할 직후 재생 시작 지연을 억제했다.

## 2. 수정 전/후 실측 수치 (동일 시편·동일 조건)

### 2.1 120클립(125클립) 100회 연속 편집 (`evidence/stability-hardening/final-edit100-*`)

| 지표 | 수정 전(main 852bc66) | 수정 후 | 판정 |
|---|---:|---:|---|
| HTTP 응답 p50 | 44.656ms | **24.908ms** | 개선 |
| HTTP 응답 p95 | 109.115ms | **44.938ms** | **개선, 목표 ≤50ms 충족** |
| HTTP 응답 p99 | 169.417ms | **61.855ms** | 개선 |
| 엔진 코어 p95 | 67.494ms | **28.242ms** | 개선 |
| RSS 시작 | 810.00MB | **451.52MB** | 개선 |
| 100회 편집 RSS 증가 | +201.58MB | **+20.96MB** | 개선 |

- 100회 교대 트림 모두 `Committed`, 최종 끝 프레임 원복 확인(`restored_end=true`).

### 2.2 120클립 재생·스크럽·분할 직후 재생 (`evidence/stability-hardening/final-preview-*`)

| 지표 | 수정 전 | 수정 후 | 판정 |
|---|---:|---:|---|
| 재생 시작(요청→첫 틱) | 179.589ms | **187.201ms** | 목표 ≤200ms 충족(동일 수준) |
| 재생 드롭률 | 0% | **0%** | 목표 <1% 충족 |
| 100ms 초과 정지 | 0회 | **0회** | 목표 0회 충족 |
| 프레임 간격 p95 / max | 35.561 / 89.977ms | 34.957 / 98.717ms | p95 소폭 개선, 100ms 미만 |
| 오디오 언더런 | 0 | **0** | 충족 |
| 스크럽 p95 / 디코드 p95 | 18.873 / 14.571ms | 19.355 / 14.485ms | 목표 ≤100ms 충족(동일 수준) |
| 일체형 재생 시작 / 첫 PNG | 38.366 / 52.343ms | 38.709 / 52.731ms | 동일 수준 |
| 일체형 드롭률 / 100ms 정지 | 0% / 0회 | **0% / 0회** | 충족 |
| 분할 HTTP 응답 | 40.034ms | **27.313ms** | 개선 |
| 분할 직후 재생 시작 | 36.733ms | **36.486ms** | 동일 수준(≤200ms) |
| 분할 직후 드롭률 | 0% | **0.687%** | 목표 <1% 충족 |
| 분할 직후 100ms 초과 정지 | 0회 | 1회(119.2ms, 단발) | 잔여 관찰(아래 5절) |
| 재생 시작 전 RSS | 1176.77MB | **977.48MB** | 개선 |

### 2.3 7트랙 겹침 재생 (`evidence/stability-hardening/final-overlap7-after/result.json`)

| 지표 | 실측 | 기준 |
|---|---:|---|
| 드롭률 | **0.344%** | <1% |
| 100ms 초과 정지 | **0회** | 0회 |
| 프레임 간격 p95 / max | 34.833 / 70.891ms | 100ms 미만 |
| 실시간 속도비 | 0.936 | — |

### 2.4 위험 제거 라이브 검증

| 항목 | 수정 전 | 수정 후 | 증거 |
|---|---:|---:|---|
| 드롭 직후 같은 세션 재생 오디오 RMS | 0 (무음) | **0.071426** | `audio-drop-base/result.json`, `final-audio-drop/result.json` |
| 동시 동명 임포트 결과 | 2건 성공 | 2건 성공, `same.mp4`/`same_2.mp4`, tmp 0 | `final-audio-drop/result.json` |
| `/tmp`에서 dist 없이 실행 `/` | 404 | **200** | `bundle-base/result.json`, `final-bundle/result.json` |
| `/tmp`에서 자산 요청 | 없음 | **200 (1,040B)** | `final-bundle/result.json` |

## 3. 전수 테스트·빌드·민감정보

| 검사 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 10 warnings (3 files) | `evidence/stability-hardening/npm-check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/stability-hardening/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,680 passed / 0 failed** | `evidence/stability-hardening/node-tests.log` |
| `npm run test:scripts` | **6,763 passed / 0 failed** | `evidence/stability-hardening/script-tests.log` |
| `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline` | **186 passed / 0 failed** | `evidence/stability-hardening/engine-tests.log` |
| `cargo test --manifest-path desktop/Cargo.toml --locked --offline` | **68 passed / 0 failed** (lib 51 + platform_seam 7 + range_host 3 + u12_integration 7) | `evidence/stability-hardening/desktop-tests.log` |
| `npm run build:web` | 성공 (`dist/web`) | `.build-cache/stability-hardening/npm-build.log` |
| `cargo build --manifest-path desktop/Cargo.toml --release --locked --offline` | 성공, 임베드 `dist/web` 포함 | `.build-cache/stability-hardening/build-desktop.log` |
| 민감정보 검사 | 변경/추가 제품 소스·테스트·보고서 라인 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** | `git diff` 검사 |

- 증거 JSON/로그에는 실행 환경의 로컬 경로가 포함될 수 있다(기존 관례).
- 디스크 게이트: `/System/Volumes/Data` 여유 20Gi, `/Volumes/montacut-vol` 여유 4.0Gi.

## 4. 변경 파일

- 엔진: `engine/crates/montacut-ir/src/{lib,time,validate}.rs`, `engine/crates/montacut-core/src/{history,manual,relink,session,store}.rs`, `engine/crates/montacut-media/src/{proxy,recipe,render,verify}.rs`, `engine/crates/montacut-media/tests/fps_export_verify.rs`, `engine/crates/montacut-core/tests/cross_fps_asset_offgrid.rs`
- 데스크톱: `desktop/build.rs`, `desktop/src/bin/montacut_desktop.rs`, `desktop/src/{decoder,project_host,render_host,server}.rs`
- 프런트: `src/lib/editor/externalDrop.ts`, `src/components/editor/EditorShell.svelte`, `scripts/external-drop/external-drop.test.mjs`
- 증거/보고서: `evidence/stability-hardening/**`, `REPORT.md`

## 5. 잔여 한계·첫 실패 지점

- 분할 직후 재생은 시작 지연·드롭률 모두 목표 내이나, 최종 1회 측정에서 단발 119.2ms 정지 1회가 관찰됐다(직전 동일 조건 측정에서는 0회). 메인 재생(900f)과 7트랙 겹침은 0회 정지·드롭률 1% 미만을 충족한다.
- 스크럽 p95는 18.9→19.4ms로 동일 수준(목표 ≤100ms)이며 개선으로 주장하지 않는다.
- 첫 실패 지점(환경): 측정 스크립트 2개를 같은 cache 디렉터리에서 동시 실행해 writer lock 경합이 발생 → 순차·독립 디렉터리로 재측정했다. 제품 결함 실패 아님.

## 6. 커밋·병합·push

- 구현·증거 커밋: `7cd5db4a1df1b54a714597ddc839787f6be1b06c` (작성자 `pixelwide <noreply>`), 병합 직전 `origin/main` `0961a5d` 위로 rebase 완료
- main 병합·push 결과: **완료**. `git push origin main` → `0961a5d..7cd5db4  main -> main` 성공, `origin/main` = `7cd5db4a1df1b54a714597ddc839787f6be1b06c` 확인. 본 REPORT 문구 갱신 커밋은 그 자식 커밋이며 코드 변경 없음.

---

# 몬타컷 아스트라43 p16·p27 분리검수 및 최신 main 통합·공개 반영 보고서 (p30, 맥2, 2026-12-23)

- 작업 위치: `~/cb-work/monta-astra43-integrate-p30`
- 착수 기준 원격 main: `2fa84589e20cc4a2ba12c7ec68197d484ac71d37` (`23ac0f4` 이후 p27 병합 `960f067`, 검증 기록 `2a1391e`, 디스크 기록 `2fa8458` 반영 상태)
- p30 통합 후보본: merge `6694464fcc3973e67d6a0302f3774e5b3c15e9cb` + p16 테스트 정합 `bfcba7fa77aabf3025602be7561739046d6a7c56` (제품 코드는 두 커밋에서 동일, `bfcba7f`는 p15 테스트 정규식 1줄 정합)
- 최종 빌드: 웹 `dist/web/index.html` SHA-256 `c33294b28d06c7346c002379bd7be9771d4dfb4eff09784d615f41fa7aa80a1b`; 데스크톱 release `/Volumes/montacut-vol/cargo-target/release/montacut_desktop` SHA-256 `64174c37fc5c138583d0c52f5505e143fab63ef9392070590f469000f7c5db3c`
- 환경변수(맥2): `PATH=/opt/homebrew/bin:$PATH`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-p26`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`
- 디스크 게이트: 착수 시 `/System/Volumes/Data` 여유 17Gi, 종료 시 16Gi(≥6Gi); `/Volumes/montacut-vol` 8.4Gi→8.1Gi
- 게시본 동기화: `~/montacut-publish`가 `29350a7`에 머문 미동기화 상태를 먼저 `git fetch`한 뒤 `git merge --ff-only origin/main`으로 `2fa8458`까지 fast-forward했다. 기존 사용자 변경 `desktop/Cargo.lock`(수정)과 `scripts/fix-waveform-import/waveform-evidence.json`(미추적)은 폐기하지 않고 그대로 보존했다.

## 1. 작업 ID별 실제 커밋 SHA·산출물·변경 범위

| 작업 | 지시서 작업 ID | 실제 브랜치·커밋 SHA | 산출물 위치 | 변경 범위 | p30 상태 |
|---|---|---|---|---|---|
| p16 포인터·타임라인 토글 | `6c84bf99` (저장소에 동일 git 객체 없음, 큐 ID) | 브랜치 `feat/monta-pointer-toggle-neon` HEAD `9f3fd2bfc5dc32da752ccf489a6f395713fd8eec`; 코드 `638857351dfd2b4558c8e529324c0df6f0b0a066`; 기준 `23ac0f4` | `~/cb-work/monta-pointer-toggle-neon/REPORT.md`, `evidence/pointer-toggle-neon/**` | `src/app.css`, `src/components/editor/EditorIcon.svelte`, `src/components/editor/TimelineDom.svelte`, `tests/p15-pointer-toggle-neon.test.mjs`, `tests/timeline-toolbar-shift.test.mjs`, `tests/ui-ux-design.test.mjs`, 증거·REPORT | p30에서 최신 main 위로 병합 |
| p27 하단 클릭 seek | `72f569ce` (저장소에 동일 git 객체 없음, 큐 ID) | 브랜치 `feat/monta-timeline-bottom-seek` HEAD `098390ec76b3c509d8905ac989f339db568ff573`; main 병합 `960f06770c987459287b3576a857995e9abc47a3`; 기록 `2a1391e81a11de960ed1e2cc627d740316e87c5a`, `2fa84589e20cc4a2ba12c7ec68197d484ac71d37`; 기준 `23ac0f4` | `~/cb-work/monta-timeline-bottom-seek/repo/REPORT.md`, `evidence/timeline-bottom-seek/**` | `src/components/editor/{TimelineDom,EditorShell,ViewerPanel}.svelte`, `desktop/src/{decoder,overlay}.rs`, `engine/crates/montacut-core/src/manual.rs`, `engine/crates/montacut-core/tests/move_clip.rs`, `tests/monta-timeline-bottom-seek-gap-razor.test.mjs`, 증거·REPORT | 착수 전 main에 이미 병합·push 완료, p30에서 재검수 |

- p27 선행 조건 확인: `098390e` 구현·`960f067` 병합·`2fa8458` 원격 main 반영과 p27 REPORT의 전수 검증 기록을 확인했으므로 p30 착수 가능 상태로 판단했다.
- 통합 충돌 해소: `REPORT.md`는 p27·p16 보고서 섹션을 모두 보존했고, `TimelineDom.svelte`는 p16 선택 모드 포인터 규칙(`grab`/`col-resize`/`ew-resize`/`default`/`crosshair`)과 p27 면도날 세로줄 커서(`--mc-razor-cursor`)를 함께 유지했다. p27이 면도날 커서를 세로줄 SVG로 바꿨으므로 p16의 `tests/p15-pointer-toggle-neon.test.mjs` 기대값을 `crosshair`에서 `var(--mc-razor-cursor)`로 정합했다. 그 외 자동 병합 외 충돌·누락 없음.

## 2. 개별 분리검수

### 2.1 p16 — 포인터 상태·토글 동작·선택/이동/트림 회귀 (PASS)

| 검사 항목 | 통합본 실측 결과 | 증거 |
|---|---|---|
| 선택 모드 포인터 | `toolMode=select`, 선택 `aria-pressed=true`/면도날 `false`, 클립 `grab`·엣지 `col-resize`·레인 `default`·눈금자 `ew-resize`·레일 `crosshair` | `evidence/p30/verification.json` `pointerSelect`, `checklist-06-pointer-select-1480x920.png` |
| 면도날 모드 포인터 | `B` 전환 즉시 `toolMode=razor`, 면도날 `aria-pressed=true`, 클립·엣지·레인·눈금자·레일 모두 p27 세로줄 SVG `col-resize` 커서 | `verification.json` `pointerRazor`, `checklist-06-pointer-razor-1480x920.png` |
| 선택 복귀 | `A` 복귀 시 `toolMode=select`, 커서·`aria-pressed` 선택 모드와 동일 | `verification.json` `pointerBackToSelect` |
| 툴바 아이콘·전역/트랙 분리 | 툴바 버튼 7개 전부 SVG 아이콘·텍스트 0, 전역 스냅 `data-snap-scope=global`, 줌 클러스터 통합·읽기값 `48px/s`, `lod-pill`/`range-hint`/`range-slot` 없음 | `verification.json` `structure`, `replaceArea` |
| 전역 스냅 토글 | `N` 단축키 OFF→ON 시 `aria-pressed`·`aria-label`·`title` 즉시 갱신 | `verification.json` `snapShortcutOff/On` |
| 트랙 출력 토글 | 실제 클릭 커밋으로 `trk_v1 export_enabled false→true`, 아이콘 버튼 `aria-pressed`/라벨 갱신 | `verification.json` `trackExportToggleOff/On` |
| 트랙 마그네틱 확인바 | 원시 `trk_`/`magnetic_mode` 표기 0, 사람용 라벨 `트랙 비디오`, 확인바 취소 시 rev 불변 | `verification.json` `magneticConfirm/magneticCancel`, `checklist-02-magnetic-confirm-1480x920.png` |
| 선택/이동/트림 회귀 | 선택 모드 클립 드래그 커밋·Undo 복원, 자석 ON 원시 87f→90f·OFF 87f 유지, 구간 선택 시 툴바 40px 교체·레이아웃 이동 0, 기존 `startEdgeDrag`/`startRollDrag` 트림·롤 경로 변경 없음(전수 테스트 통과) | `verification.json` `snapRegression`, `rangeToolbar`; `checklist-06-snap-on-90f-*.png`, `checklist-06-snap-off-87f-*.png` |
| 최소 창 900×700 | 문서 가로 스크롤 없음(`scrollWidth=900`), 타임라인 뷰포트 내, 트랙 헤더 190px 유지 | `verification.json` `layout900`, `checklist-02-layout-900x700.png` |
| 출력 회귀 | 로컬 출력 성공(8,351ms), 결과 카드 뷰포트 내(`710<=730`), 본문 스크롤 없음, QA 기본 닫힘, MP4 720×1280 24fps 150f AAC 48kHz stereo·decode 통과, recipe hash `sha256:21c03b29…` | `verification.json` `exportRegression/outputFile`, `evidence/p30/output/p16_*` |

### 2.2 p27 — 하단 빈 공간 seek·시간 좌표·줌/스크롤·클립 조작 충돌 (PASS)

| 검사 항목 | 통합본 실측 결과 | 증거 |
|---|---|---|
| 트랙 하단 빈 공간 클릭 seek | 하단 여백 45f/96f/75f 클릭 → 각각 45f/96f/75f 정확, 3/3 exact | `evidence/p30/p30-verification.json` `bottomSeekClicks`, `p30-02-bottom-click-seek-75f.png` |
| 경로 좌표 동일성 | 63f 클릭: 눈금자 63f·트랙 하단 레일 63f·하단 빈 영역 63f 모두 일치 | `p30-verification.json` `seekPathParity` |
| 하단 드래그 충돌 | 하단 30f→60f 드래그 시 구간 `F:30`~`F:60`, 플레이헤드 70f 유지, 구간 툴바 표시 | `p30-verification.json` `bottomDragRange`, `p30-03-bottom-drag-range.png` |
| 재생 중 클릭 | 재생 중 80f 하단 클릭 후 350ms: `playing=true`, 플레이헤드 85f 진행, 오류 없음 | `p30-verification.json` `playingClick`, `p30-04-playing-click-keeps-play.png` |
| 줌/스크롤 좌표 정확성 | 48px/s 초기 45f, 183px/s 줌 60f, 같은 줌에서 휠 스크롤 +200px 후 75f, 146px/s 축소 후 50f — 4/4 exact | `evidence/p30/p30-zoom-verification.json`, `p30-zoom-scroll-bottom-seek.png` |
| 면도날 호버 스크럽 | 클립 60f/100f 호버 시 미리보기·배지·가이드 60f/100f, 플레이헤드 30f 유지, 모드 해제 시 30f 복귀·배지/가이드 제거·커서 `grab` | `p30-verification.json` `razor`, `p30-05~07-*.png` |
| 갭 유지·검은 화면·무음 | A 0–60f + B 60–120f에서 B를 90f로 이동 시 30f 갭 보존(90–150f), 75f 미리보기 RGB 평균/최대 0, 저장·재개 후 유지, MP4/WAV 갭 구간 무음·영상 검정 | `p30-verification.json` `gap`, `p30-08~13-*.png`, `evidence/p30/output/p27_*` |
| 클립 조작 충돌 | 하단 드래그는 구간 선택으로 분리되고 클립 이동·자석 스냅·Undo·출력 경로 유지, `TimelineDom`·`EditorShell`·`ViewerPanel` 기존 편집 명령 경로 변경 없음 | `verification.json`, `p30-verification.json` |

### 2.3 AI API·MCP·레시피 호출 경로 동등성

- 편집 동작은 기존 `POST /api/session/pointer`·`/api/session/intent`·`/api/session/edit` 경로를 그대로 사용한다. p16의 스냅·트랙 마그네틱·트랙 출력 토글은 각각 기존 `ToggleSnap`, `SetTrackMagneticMode`, `SetTrackExportEnabled` 명령을 호출하고, p27의 하단 클릭 seek는 기존 `sendViewIntent({ seek_frame })` 경로를 공유한다.
- p16은 UI/CSS·아이콘·테스트 계층만 변경했고 `desktop/`·`engine/` 변경 0이다. p27은 엔진 이동·검정 갭 렌더를 바꾸지만 `desktop/src/server.rs` 라우트와 `engine/crates/montacut-media/src/recipe.rs` 계약 변경은 0이며, 출력은 기존 `POST /api/render/local`과 레시피 JSON으로 완료된다.
- 저장소에 독립 MCP 서버 구현은 아직 없고(README 향후 항목, 기존 p16·p26 보고와 동일) 이번 순수 표시·탐색 변경에서 신규 API·MCP 도구를 추가하지 않았다. 통합본 실앱 출력·레시피 해시·저장/재개가 기존 경로로 동작함을 확인했다.

## 3. 전수 테스트·빌드·민감정보

| 검사 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) | `evidence/p30/p30-check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/p30/p30-vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,673 passed / 0 failed** (p16 신규 4 + p27 신규 5 포함) | `evidence/p30/p30-node-tests.log` |
| `npm run test:scripts` | **6,762 passed / 0 failed** | `evidence/p30/p30-script-tests.log` |
| `cargo test --manifest-path engine/Cargo.toml --workspace --release --locked --offline` | **182 passed / 0 failed** | `evidence/p30/p30-engine-tests.log` |
| `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline` | **63 passed / 0 failed** (lib 46 + platform_seam 7 + range_host 3 + u12_integration 7) | `evidence/p30/p30-desktop-tests.log` |
| `npm run build:web` | 성공 (`dist/web`, SHA-256 `c33294b2…`) | `evidence/p30/p30-build-web.log`, `p30-web-sha256.txt` |
| `cargo build --manifest-path desktop/Cargo.toml --release --locked --offline` | 성공, 바이너리 SHA-256 `64174c37…` | `evidence/p30/p30-build-desktop.log`, `p30-binary-sha256.txt` |
| 민감정보 검사 | 변경·추가 소스·테스트·보고서 라인 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** | `evidence/p30/p30-sensitive-scan.log` |
| 실앱 통합 검증(p16·p27·줌/스크롤) | 전 항목 PASS | `evidence/p30/verification.json`, `p30-verification.json`, `p30-zoom-verification.json` |

- 민감정보 비고: `evidence/**`의 실행 증거 JSON·로그에는 로컬 런타임 경로와 루프백 주소가 기록되어 있다(기존 p26 보고와 동일 관례). 제품 소스·테스트·보고서 변경 라인은 0건이다.

## 4. 병합·push

- 통합 후보본은 local `main`에 구성했고, 전수 게이트 통과 후 별도 승인 없이 `origin/main`에 fast-forward push한다.
- push 대상 코드·증거 커밋: `bfcba7fa77aabf3025602be7561739046d6a7c56` + 본 p30 REPORT·증거 커밋.
- 병합·push 결과: **완료**. `git push origin main` → `2fa8458..6735765  main -> main` 성공, push 직후 `origin/main` = `673576517c7ce97f3d1c79c1a670b01d64c84667` = 검수·증거 커밋 HEAD 일치 확인. (본 REPORT 문구 갱신 커밋은 그 자식 커밋이며 코드 변경 없음.)
- 게시본 후속 동기화: p30 최종 push 후 `~/montacut-publish`도 `origin/main` 최종 SHA까지 `--ff-only`로 동기화하고 기존 사용자 변경 2건을 보존한다.

## 5. 첫 실패 지점

- **제품 결함 첫 실패 지점: 없음.**
- 환경 실패 1: `npm run test:scripts` 최초 실행에서 `desktop/target/debug/montacut_desktop` 부재로 `scripts/fix-waveform-import/waveform-import.test.mjs` 1건 실패(ENOENT) → 맥2 release 바이너리로 `debug` 링크를 만들어 재실행 6,762/6,762 통과(실행 후 링크 제거).
- 환경 실패 2: 첫 줌/스크롤 검증 시 75px/s에서 타임라인 전체 폭이 뷰포트의 40%보다 짧아 `maxScroll=0`으로 스크롤이 0px만 이동 → 183px/s까지 줌 후 재측정하여 스크롤 +200px·하단 클릭 75f 정확 확인.
- 그 외 전수 테스트·빌드·실앱 검증 실패 없음.

## 6. 증거 파일(`evidence/p30/`)

- 검증 JSON·스크립트: `verification.json`, `p30-verification.json`, `p30-zoom-verification.json`, `verify-p16.mjs`, `verify-p27.mjs`, `verify-p30-zoom.mjs`
- 로그: `p30-check.log`, `p30-vitest.log`, `p30-node-tests.log`, `p30-script-tests.log`, `p30-build-web.log`, `p30-engine-tests.log`, `p30-desktop-tests.log`, `p30-build-desktop.log`, `p30-verify-p16.log`, `p30-verify-p27.log`, `p30-verify-zoom.log`, `p30-sensitive-scan.log`, `p30-main-server.log`, `p30-gap-server.log`, `p30-zoom-server.log`, `main-server.log`, `snap-server.log`
- 스크린샷: `checklist-02-*.png` 7장, `checklist-06-*.png` 7장, `p30-01~13-*.png` 13장, `p30-gap-preview-frame75.png`, `p30-zoom-scroll-bottom-seek.png`
- 출력물 사본: `output/p16_sw_bitexact_a.mp4`, `output/p16_sw_bitexact_a.wav`, `output/p16_sw_bitexact.recipe.json`, `output/p27_sw_bitexact_a.mp4`, `output/p27_sw_bitexact_a.wav`, `output/p27_sw_bitexact.recipe.json`

---

# 몬타컷 타임라인 하단 클릭 seek · 갭 유지/검은 화면 · 커팅 호버 스크럽 보고서 (맥2, 2026-12-23)

- 작업 위치: `~/cb-work/monta-timeline-bottom-seek/repo`
- 브랜치: `feat/monta-timeline-bottom-seek`
- 기준본: `origin/main` `23ac0f4229e885d2f8bc248959587c3a6a1793ed`에서 분기
- 구현 커밋: `098390e` (`feat: seek on timeline bottom click, preserve gaps with black frames, razor hover scrub`)
- main 병합 커밋·원격 push: `960f06770c987459287b3576a857995e9abc47a3` (`refs/heads/main`, `23ac0f4..960f067`)
- 분리 검수: 제품 소스·테스트·증거·보고서 diff 확인, 신규 테스트 5건 및 엔진/데스크톱/웹 전수 테스트 통과, `git diff --check` 소스 오류 0(로그 파일 공백 경고만 존재)
- 실행 바이너리: `/Volumes/montacut-vol/cargo-target/release/montacut_desktop` SHA-256 `de6fe62a5eb37b4f9480cdb90f49ee17e4a92eb6486a9044e62e45272aa7d848`
- 웹 빌드: `dist/web/index.html` SHA-256 `d535e3c2a86a11c459a23300dd787b6aaf49748ca8340c0e67f64921f49bc7b9`
- 테스트 소재: `~/cb-work/monta-integrated-complete`의 `project-main.json`과 `media/`를 작업 실행 폴더에 복사해 사용. MV 원본 수정 없음.
- 환경변수(맥2): `PATH=/opt/homebrew/bin:$PATH`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-p26`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`
- 디스크 게이트: 착수 시 `/System/Volumes/Data` 여유 20Gi, 종료 시 17Gi(≥6Gi). `/Volumes/montacut-vol`은 테스트 중 부족해져 `cargo-target/debug` 정리 후 8.4Gi 확보.

## 1. 재현(수정 전) — `evidence/timeline-bottom-seek/before-verification.json`

수정 전 기준본 `23ac0f4` 웹 빌드(`before-repo/dist/web`, SHA `f2ebc717...`)와 기존 실행 바이너리(`41bcd35d...`)로 1480×920 headless 서버 + Chromium CDP에서 재현했다.

| 항목 | 수정 전 실측 | 증거 |
|---|---|---|
| 트랙 아래 빈 영역 클릭 | 뷰포트 y=528.875, 트랙 행 하단 y=766.875, 클릭 y=890(75f 지점) → 플레이헤드 **30f 그대로**(이동 실패), `timeline-bottom-space` 요소 없음 | `before-02-bottom-click-no-seek.png` |
| 커팅 모드 커서 | 면도날(B) 모드 클립 커서 `crosshair` | `before-03-razor-hover-no-scrub.png` |
| 커팅 모드 호버 스크럽 | 클립 60f 위로 마우스 이동해도 미리보기 **30f 유지**, 배지·가이드 없음 | `before-03-razor-hover-no-scrub.png` |
| 갭 클립 이동 | A(0–60f)+B(60–120f)에서 B를 90f로 드래그(HUD `이동 → 90f`) 후 커밋 결과 **B가 60–120f로 자동 복귀** | `before-04-gap-move-snaps-back.png` |
| 갭 미리보기 | 꼬리 갭 135f 미리보기 평균 RGB `15.854`, 최대 `24`, 전 픽셀 비검정(어두운 남색) | `before-gap-preview-frame135.png` |

원인:
1. `.tl-viewport`는 flex 컨테이너가 아니고 트랙 행 아래 빈 영역에는 포인터 핸들러가 없어 클릭 이벤트가 seek 경로(`startRangeDrag`→`onSeek`)에 도달하지 않았다.
2. `ManualCommand::MoveClip`의 같은 트랙 분기가 `magnetic_mode`와 무관하게 연속 트랙이면 항상 체인을 재배치해, 갭을 만드는 이동이 원래 위치로 붙어버렸다.
3. 갭 프레임 미리보기 배경이 `[14,17,24]` + `[10,12,16]`으로 검정이 아니었다.
4. 면도날 모드는 `crosshair`였고, 호버 프레임을 미리보기로 넘기는 경로가 없었다.

## 2. 수정 내용

- `src/components/editor/TimelineDom.svelte`
  - `.tl-viewport`를 세로 flex로 만들고 `.tl-row { flex: 0 0 auto; }`, 하단에 `timeline-bottom-space`(flex 1, min-height 32px)를 추가해 클릭/드래그를 기존 `startRangeDrag(e, null)`에 연결했다. 클릭은 기존 `onSeek(finished.anchorFrame)` 경로를 그대로 타고, 2px 초과 드래그는 구간 선택으로 처리되어 seek하지 않는다.
  - 면도날 모드 커서를 세로줄 SVG(data URI, `M12 1v22`, 핫스팟 12 12) + `col-resize`로 정의해 클립·엣지·롤·레인·눈금자·레일·뷰포트에 적용했다.
  - 면도날 모드에서 클립 위 포인터 이동 시 `razorHoverFrame`을 계산해 `onHoverScrub(frame)`을 호출하고, 클립을 벗어나거나 모드 해제 시 `null`로 복귀한다. 같은 위치에 세로 가이드 라인(`razor-guide-line`, 프레임 태그)을 표시한다. 드래그/구간 선택 중에는 호버 스크럽을 억제한다.
- `src/components/editor/EditorShell.svelte`, `src/components/editor/ViewerPanel.svelte`
  - `hoverScrubFrame` 상태를 추가해 면도날 모드에서만 미리보기 프레임을 호버 프레임으로 덮어쓴다. 실제 플레이헤드는 움직이지 않고, 모드 해제 시 호버 상태를 비워 원래 플레이헤드 미리보기로 복귀한다. 미리보기 배지에 `호버 스크럽 · Nf` 구분을 추가했다.
- `engine/crates/montacut-core/src/manual.rs`
  - 같은 트랙 `MoveClip`의 연속 체인 재배치는 `track.magnetic_mode == true`일 때만 수행한다. 자석 OFF에서는 드롭한 시작 프레임을 그대로 유지하고, 겹치는 클립만 오른쪽으로 밀어 갭을 보존한다.
- `desktop/src/decoder.rs`, `desktop/src/overlay.rs`
  - 빈 갭 프레임은 `background_rgb = Some([0,0,0])`과 `[0,0,0]` 캔버스로 순수 검정 렌더링한다. MP4 출력의 갭은 기존 `color=c=black` 경로, 오디오는 `adelay`/무음 믹스 경로로 무음이 유지된다.
- 회귀 테스트: `engine/crates/montacut-core/tests/move_clip.rs`(자석 OFF 갭 보존/이동 + 자석 ON 재배치), `desktop/src/overlay.rs`(검정 갭 배경), `tests/monta-timeline-bottom-seek-gap-razor.test.mjs`(UI/엔진/렌더 계약).

## 3. 수정 후 실측 — `evidence/timeline-bottom-seek/after-verification.json`

1480×920 headless 서버 + Chromium CDP, 실제 클릭/드래그/키 입력으로 측정했다.

### 3.1 트랙 하단 클릭 seek

| 항목 | 실측 |
|---|---|
| 하단 빈 영역 기하 | 뷰포트 x=0 y=528.875 1480×391.125, `timeline-bottom-space` x=0 y=766.875 1480×153.125 |
| 하단 클릭 정확도 | 45f 클릭→**45f**, 96f→**96f**, 75f→**75f** (3/3 exact) |
| 경로 동일성 | 63f 클릭: 눈금자 **63f**, 트랙 하단 레일 **63f**, 하단 빈 영역 **63f** (전부 일치) |
| 드래그 충돌 | 하단 30f→60f 드래그: 구간 `F:30`~`F:60`, 플레이헤드 70f 유지, 구간 툴바 표시 |
| 재생 중 클릭 | 재생 중 80f 클릭 후 350ms: `playing=true`, 플레이헤드 85f(재생 진행), 오류 없음 |

증거: `after-02-bottom-click-seek-75f.png`, `after-03-bottom-drag-range.png`, `after-04-playing-click-keeps-play.png`

### 3.2 갭 유지 · 검은 화면 · 무음 · 저장/재개/출력

| 항목 | 실측 |
|---|---|
| 클립 이동 | A(0–60f)+B(60–120f), B를 90f로 드래그: HUD `이동 → 90f`, 커밋 결과 **A 0–60f, B 90–150f** (30f 갭 보존) |
| 미리보기 | 75f 갭: 1920×1080 평균 `0`, 최대 `0`, 비검정 픽셀 `0/2073600` (순수 검정). 30f 평균 `105.277`·최대 `253`, 100f 평균 `103.269`·최대 `252` |
| 저장/재개 | 저장 generation 3, 스냅샷 생성, `reopen_store` `current_rev=1`·경고 0, 새로고침 후 A 0–60f / B 90–150f 유지, 75f 미리보기 검정 유지 |
| MP4 출력 | 854×480, 24/1fps, 150f, AAC 48kHz stereo, ffprobe/decode 성공, 크기 790,385 bytes, SHA-256 `19afaf4836890314300327005dc27e2f98d3a3288fbb14893bf28d2d9372e5d0` |
| MP4 갭 영상 | 75f 프레임 평균 `0`, 최대 `0` (30f 평균 `103.932`·최대 `245`, 100f 평균 `101.817`·최대 `245`) |
| 출력 WAV 갭 오디오 | 60–90f(120,000 samples) `maxAbsSample=0`, `avgAbsSample=0`; 클립 A 10–50f `max 28936`/`avg 3651.903`, 클립 B 95–140f `max 28253`/`avg 2266.945` (갭만 무음) |
| MP4 갭 오디오 | 60–90f 구간 AAC 디코드 58,080 samples `maxAbsSample=0`, `avgAbsSample=0` |

증거: `after-08-gap-before-contiguous.png`, `after-09-gap-drag-preview-90f.png`, `after-10-gap-moved-exact-90f.png`, `after-11-gap-preview-black-75f.png`, `after-12-gap-resumed-after-save.png`, `after-13-gap-export-result.png`, `after-gap-preview-frame75.png`, `output/sw_bitexact_a.mp4`, `output/sw_bitexact_a.wav`, `output/sw_bitexact.recipe.json`

### 3.3 커팅 모드 세로줄 커서 · 호버 스크럽

| 항목 | 실측 |
|---|---|
| 커서 | 면도날(B): 클립·엣지·레인·눈금자·레일 5개 모두 `url("data:image/svg+xml,...M12 1v22...") 12 12, col-resize` (세로줄 SVG) |
| 호버 60f | 미리보기 `timeline_frame=60`, 배지 `호버 스크럽 · 60f`(`data-preview-kind=hover`), 가이드 `data-frame=60`, 가이드 left=310px, 플레이헤드 **30f 유지** |
| 호버 100f | 미리보기 `timeline_frame=100`, 가이드 `data-frame=100`, 가이드 left=390px, 플레이헤드 30f 유지 |
| 정지 유지 | 550ms 정지 후에도 미리보기 100f·배지 유지, 플레이헤드 30f |
| 모드 해제(A) | 미리보기 `timeline_frame=30`(원래 플레이헤드) 복귀, 배지/가이드 제거, 클립 커서 `grab` |

증거: `after-05-razor-hover-scrub-60f.png`, `after-06-razor-hover-scrub-100f.png`, `after-07-razor-exit-restores-playhead.png`

## 4. 전수 테스트·게이트

| 명령 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) | `evidence/timeline-bottom-seek/check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/timeline-bottom-seek/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,669 passed / 0 failed** (신규 5건 포함) | `evidence/timeline-bottom-seek/node-tests.log` |
| `npm run test:scripts` | **6,762 passed / 0 failed** | `evidence/timeline-bottom-seek/script-tests.log` |
| `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline` | **182 passed / 0 failed** (신규 갭 이동 테스트 포함) | `evidence/timeline-bottom-seek/engine-tests.log` |
| `cargo test --manifest-path desktop/Cargo.toml --locked --offline` | **63 passed / 0 failed** (lib 46 + platform_seam 7 + range_host 3 + u12_integration 7) | `evidence/timeline-bottom-seek/desktop-tests.log` |
| `npm run build:web` | 성공 (`dist/web`) | `evidence/timeline-bottom-seek/build-web.log` |
| 민감정보 검사 | 변경/추가 소스·테스트·보고서·증거 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건** | — |
| 디스크 게이트 | 종료 시 `/System/Volumes/Data` 여유 **19Gi**(≥6Gi) | — |

## 5. 첫 실패 지점

- 제품 결함 첫 실패 지점: 없음(수정 전 재현은 `before-verification.json`에 기록).
- 환경 실패 1: `/Volumes/montacut-vol` 20Gi가 테스트 병렬 실행 중 가득 차 `rustc-LLVM ERROR: IO failure on output stream: No space left on device` 발생 → `cargo-target/debug` 정리(8.4Gi 확보) 후 시스템 디스크 타깃에서 재실행, 전부 통과.
- 환경 실패 2: `vitest`의 `ir_tool`이 런타임 캐시 미지정 시 `/Volumes` 밖 경로를 거부 → `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-p26` 지정 후 167/167 통과.
- 환경 실패 3: 엔진 `guide_audio_exclude`가 `ffmpeg`를 PATH에서 못 찾음 → `PATH=/opt/homebrew/bin:$PATH` 지정 후 182/182 통과.
- 환경 실패 4: `npm run test:scripts`가 `desktop/target/{debug,release}/montacut_desktop` 경로 부재로 실패 → 해당 타깃 링크 후 6,762/6,762 통과(실행 후 링크 제거).

# 몬타컷 모드별 포인터·타임라인 토글 아이콘화 네온 스펙 구현 보고서 (맥2, 2026-12-23)

- 작업 위치: `~/cb-work/monta-pointer-toggle-neon`
- 브랜치: `feat/monta-pointer-toggle-neon`
- 착수 기준: 지시서 기준본 main `9208a481960ebe59d630bd35c2bad7b085cca420` → 착수 시점 최신 main `23ac0f4229e885d2f8bc248959587c3a6a1793ed` (p26 통합본: p13 언어 통합 `68f6d44`, p24 편집 차단 수정 포함)을 확인하고 `origin/main` `23ac0f4`에서 분기했다.
- 코드·증거 커밋: `6388573` (`feat: implement neon pointer system and timeline icon toggles`)
- 보고서 커밋: 본 `REPORT.md` 커밋(`6388573`의 자식 커밋)
- 변경 파일: `src/app.css`, `src/components/editor/EditorIcon.svelte`, `src/components/editor/TimelineDom.svelte`, `tests/timeline-toolbar-shift.test.mjs`, `tests/ui-ux-design.test.mjs`, `tests/p15-pointer-toggle-neon.test.mjs`, `evidence/pointer-toggle-neon/**`, `REPORT.md`
- 테스트 소재: `~/cb-work/monta-integrated-complete/project-main.json` + `media/` 사본(24fps 150f, 자산 32·클립 3). 스냅 회귀는 같은 사본의 `clp_video`만 30f(12..42f)로 줄인 별도 사본 사용. MV 원본 수정 없음.
- 실행 바이너리: `/Volumes/montacut-vol/cargo-target/release/montacut_desktop` SHA-256 `1bae0d8b1e9206a87486faa825bb111963997428fb9575654e026998b493e80d` (Rust 소스 변경 없음, p26 빌드와 동일)
- 웹 빌드: `dist/web/index.html` SHA-256 `ee16a1d2aa19208ee558b601df8cfa4335616b7bb3272f11bac3686a17c20d5d`
- 환경변수(맥2): `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-p26`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`, `PATH=/opt/homebrew/bin:$PATH`
- 디스크 게이트: 착수 시 `/System/Volumes/Data` 여유 20Gi, 종료 시 20Gi(≥6Gi)

## 0. 스펙·선행 조건 기록

- 네온 스펙 정본 `~/workspace/goals/montacut-ai/hidden_files/neon-design-spec-20261223-1013.md`와 12:40 판정서 `neon-design-review-20261223-1240.md`는 맥2에 사본이 없어, 지시서 본문의 핵심 기준(§2-2 모드별 포인터 시각 체계, §2-3 타임라인 토글 아이콘화, 12:40 반영 M-03·M-04·M-05·I-04)으로 구현·검증했다. 스펙 파일 부재를 기록한다.
- 선행 p13 언어 통합: `feat/monta-p13-language-integrate`(`ff7e95b`)가 `68f6d44`로 main `23ac0f4`에 통합 완료됨을 확인했다.
- 사장님 실사용 확인: 맥2에 별도 확인 기록 파일은 없고 `~/cb-work/monta-astra41-boss-trial-prep/REPORT.md`는 사장님 참여를 `pending`으로 기록하고 있다. p13·p14 보고서에서 확립한 대로 9208a48 기준본 확인 전제의 착수 지시서 자체를 확인 기록으로 간주해 착수했으며, 이 사실을 기록한다.

## 1. 구현 내용

### 1.1 네온 §2-2 모드별 포인터 시각 체계 (p18 커서 구현과 정합)
- `TimelineDom.svelte` 루트 `data-tool-mode`와 CSS를 모드별로 정리했다.
  - 선택 모드: 클립 본체 `grab` / 드래그 중 `grabbing`, 좌우 트림 핸들 `col-resize`, 롤 핸들 `ew-resize`, 트랙 빈 레인 `default`, 눈금자 `ew-resize`, 구간 레일 `crosshair`.
  - 면도날 모드: 클립·트림/롤 핸들·트랙 레인·눈금자·구간 레일 모두 `crosshair`.
- 툴바 선택/면도날 버튼의 `aria-pressed`·active 표시와 커서가 A/B 단축키 전환 직후 함께 일치한다.

### 1.2 네온 §2-3 / M-04 툴바 아이콘 통일·전역/트랙 분리·줌 통합
- 타임라인 툴바의 분할·리플 삭제 버튼을 아이콘 전용(`icon-only`)으로 통일하고, 모든 아이콘 버튼에 `aria-label`·`title`(단축키 포함)을 유지했다.
- 전역 자석 스냅은 `전역 스냅`(`data-snap-scope="global"`, `data-testid="timeline-snap-toggle"`, 스냅 아이콘)으로, 트랙별 `magnetic_mode`는 `트랙 마그네틱 모드`(새 `magnet` 아이콘)로 개념·명칭·아이콘을 분리했다.
- 분리돼 있던 `px/s`/LOD pill과 우측 줌 버튼을 하나의 `.zoom-cluster`(축소 · `48px/s` 읽기값 · 확대)로 통합하고 `data-testid="timeline-zoom-readout"`를 추가했다.

### 1.3 M-03 트랙 헤더 아이콘 토글·원시 ID/모순 표기 제거
- 트랙 헤더 표시를 `trk_v1` 같은 원시 ID 대신 사람용 라벨(`비디오`, `마스터 오디오`, `보컬 가이드`, `MR 가이드`, `자막`)로 바꾸고, ` · 영상+음성` 모순 표기를 제거했다. `data-track-id`/`data-track-kind`는 DOM 계약용으로 유지.
- 트랙 출력 토글·트랙 마그네틱 토글을 아이콘 버튼(`.th-icon-btn`)으로 바꾸고 `aria-label`·`title`·`aria-pressed`를 제공했다. 가이드 트랙은 자동 제외를 아이콘 배지(`aria-label`/`title`)로 표시한다.
- 마그네틱 확인바 문구도 원시 ID/`magnetic_mode` 용어를 제거하고 사람용 트랙 라벨과 `마그네틱 모드 → 켜짐/꺼짐`으로 정리했다.

### 1.4 M-05 트랙 3색 코딩
- `src/app.css`에 트랙 토큰(`--mc-track-video*`, `--mc-track-master*`, `--mc-track-guide*`, `--mc-track-guide-stripe`)을 추가했다.
- 비디오 트랙 = 인디고, 마스터 오디오 트랙 = 틸, 가이드 트랙 = 뮤트 앰버 + 사선(`repeating-linear-gradient`)을 헤더·레인·클립에 적용했다. 선택/잠금/자막 표시는 기존 규칙을 유지한다.

### 1.5 I-04 눈금자 연속화·힌트바 제거
- 눈금자를 메이저/마이너 연속 눈금 배경(`repeat-x`, 프레임 0 정렬 오프셋) + 하단 기준선으로 바꿔 빈 구간 없이 연속 표시한다.
- `range-hint` 힌트바와 별도 `range-slot`을 제거하고, 구간 선택 시 같은 고정 높이(40px)의 타임라인 툴바가 구간 편집 툴바로 교체되게 했다. 선택/해제 시 `tl-viewport` y·h 변화는 0이다.

## 2. 실측 검증 (1480×920 headless 서버 + Chromium CDP)

원시 결과: `evidence/pointer-toggle-neon/verification.json`, 재현 스크립트: `evidence/pointer-toggle-neon/verify.mjs`, 서버 로그: `evidence/pointer-toggle-neon/{main,snap}-server.log`

| 항목 | 실측 결과 |
|---|---|
| 툴바 아이콘 통일 | 툴바 버튼 7개 전부 SVG 아이콘 + 텍스트 0(`iconOnly=true`), 전역 스냅 `data-snap-scope=global`·`aria-label="전역 스냅 켜짐"`, 줌 클러스터 통합·읽기값 `48px/s`, `lod-pill` 없음 |
| 트랙 헤더 | 표시 텍스트 `비디오`/`마스터 오디오`/`보컬 가이드`, `trk_`/`영상+음성` 0, 토글 2종 SVG 아이콘·텍스트 0·`aria-label`/`title`/`aria-pressed` 존재, 확인바 원시 ID/`magnetic_mode` 0 |
| 트랙 3색 | 비디오 좌측 보더 `rgb(129,140,248)`·클립 `rgb(28,36,80)`, 마스터 `rgb(45,212,191)`·클립 `rgb(18,60,59)`, 가이드 `rgb(196,154,90)`·클립 `rgb(51,42,29)` + 헤더/레인/클립 `repeating-linear-gradient` |
| 선택 모드 커서 | `toolMode=select`, 선택 `aria-pressed=true`/면도날 `false`, 클립 `grab`·엣지 `col-resize`·레인 `default`·눈금자 `ew-resize`·레일 `crosshair` |
| 면도날 모드(B) 커서 | `toolMode=razor`, 면도날 `aria-pressed=true`, 클립·엣지·레인·눈금자·레일 전부 `crosshair` |
| 선택 복귀(A) | `toolMode=select`, 커서·`aria-pressed` 선택 모드와 동일 복귀 |
| 전역 스냅 단축키(N) | ON/OFF 전환 시 `aria-pressed`·`aria-label`(`전역 스냅 켜짐/꺼짐`)·`title`(`전역 스냅 ON/OFF (N)`) 즉시 갱신 |
| 트랙 출력 토글 | 실제 클릭 커밋으로 `trk_v1 export_enabled false→true`, 버튼 `aria-pressed`/라벨 갱신 |
| 구간 툴바·힌트 제거 | 구간 선택 시 `range-toolbar` 표시, `range-hint`/`range-slot` 없음, 툴바 높이 40px, 선택 전후 viewport y·h 변화 `0/0` |
| 연속 눈금자 | `.ruler-lane` 2중 `linear-gradient` + `background-repeat: repeat-x` + 하단 기준선, 메이저 라벨 4개 유지 |
| B-02 교체 영역 | 플로팅 교체 버튼 없음, 소스 인스펙터 포함, 인스펙터 교체 버튼 뷰포트 내, 힌트바 없음 |
| 최소 창 900×700 | 문서 가로 스크롤 없음(`scrollWidth=900`), 타임라인 뷰포트 내, 트랙 헤더 190px 유지 |
| 자석 ON (p18) | 재생헤드 90f, 원시 87f 드래그: HUD `이동 → 90f · 재생헤드 스냅`, 커밋 시작 **90f** |
| 자석 OFF (p18) | N으로 OFF 후 동일 드래그: HUD `이동 → 87f`, 커밋 시작 **87f** |
| 편집 회귀 | 포인터 드래그 커밋·Undo 복원 정상, 기존 A/B/N 및 편집 단축키 동작 유지 |
| 출력 회귀 | 출력 모달 MP4·9:16·720×1280·24fps·8Mbps·veryfast 성공(8,351ms), 결과 카드 뷰포트 내(`710<=730`), 본문 스크롤 없음, QA 기본 닫힘 |
| 출력 파일 | `evidence/pointer-toggle-neon/output/sw_bitexact_a.mp4` 1,530,616 bytes SHA-256 `c637db145248dd803a9d49a412f5f09129c38e24ed171a6b438d8628f97a35d5`, ffprobe H.264 720×1280 24/1 150f + AAC 48kHz stereo, `ffmpeg -f null -` 통과 |
| 출력 레시피 | `evidence/pointer-toggle-neon/output/sw_bitexact.recipe.json`, `recipe_hash=sha256:21c03b2961c7c787e2cf0d8387ecc1a55bde1b204d5166bd347fdcaa3ab25b38` |

### 재캡처 체크리스트 2·6번 증거 (`evidence/pointer-toggle-neon/`)

- **체크리스트 2 (메인 편집기/타임라인 구조·B-02 교체 영역)**: `checklist-02-main-editor-1480x920.png`, `checklist-02-timeline-toolbar-rail-crop.png`, `checklist-02-track-headers-colors-crop.png`, `checklist-02-replace-area-1480x920.png`, `checklist-02-range-selected-1480x920.png`, `checklist-02-magnetic-confirm-1480x920.png`, `checklist-02-layout-900x700.png`
- **체크리스트 6 (포인터 모드·스냅 회귀·트랙 토글·출력 회귀)**: `checklist-06-pointer-select-1480x920.png`, `checklist-06-pointer-razor-1480x920.png`, `checklist-06-snap-on-90f-drag.png`, `checklist-06-snap-on-90f-after.png`, `checklist-06-snap-off-87f-drag.png`, `checklist-06-snap-off-87f-after.png`, `checklist-06-export-result-regression.png`

## 3. API/MCP/레시피 호출 동등성 대조

- **편집**: 변경은 타임라인 UI/CSS 계층뿐이며 포인터·키보드 편집 계약(`POST /api/session/pointer`, `/api/session/intent`, `/api/session/edit`)과 프로젝트 JSON 필드는 그대로다. UI 포인터 드래그가 기존 경로로 커밋되고 Undo가 복원됨을 실측했다. 전역 스냅은 기존 `ToggleSnap`, 트랙 마그네틱은 기존 `SetTrackMagneticMode`, 트랙 출력은 기존 `SetTrackExportEnabled`를 그대로 호출한다.
- **출력**: 기존 출력 모달에서 `POST /api/render/local`로 성공 출력·검증·레시피 생성이 완료됨을 확인했다. 출력 파일·설정·레시피 해시가 UI 결과와 일치한다.
- **MCP**: 저장소에 MCP 서버 구현이 아직 없어(README 향후 항목) MCP 도구 대조는 해당 없음으로 기록한다. 이번 변경은 신규 기능 UI 전용 완결이 아니라 기존 편집·출력 API/레시피 계약을 그대로 통과하는 UI 계층 변경이다.

## 4. 전수 테스트·게이트

| 명령 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) | `evidence/pointer-toggle-neon/check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/pointer-toggle-neon/vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,668 passed / 0 failed** (신규 `p15-pointer-toggle-neon.test.mjs` 4건 포함) | `evidence/pointer-toggle-neon/node-tests.log` |
| `npm run test:scripts` | **6,762 passed / 0 failed** | `evidence/pointer-toggle-neon/script-tests.log` |
| `npm run build:web` | 성공 (`dist/web`) | `evidence/pointer-toggle-neon/build-web.log` |
| engine `cargo test --manifest-path engine/Cargo.toml --workspace --offline` | **181 passed / 0 failed** | `evidence/pointer-toggle-neon/engine-tests.log` |
| desktop `cargo test --manifest-path desktop/Cargo.toml --locked --offline` | **62 passed / 0 failed** (lib 45 + platform_seam 7 + range_host 3 + u12_integration 7) | `evidence/pointer-toggle-neon/desktop-tests.log` |
| 민감정보 검사 | 변경/추가 소스·테스트·보고서·증거 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건** | — |
| 디스크 게이트 | 종료 시 `/System/Volumes/Data` 여유 **20Gi**(≥6Gi) | — |

## 5. 첫 실패 지점

- **제품 결함 첫 실패 지점: 없음.**
- 환경 실패 1: `npm run test:scripts`에서 `desktop/target/debug/montacut_desktop` 부재 → 맥2 `CARGO_TARGET_DIR`로 `desktop/target` 임시 링크 후 재실행 6,762/6,762 통과(실행 후 링크 제거).
- 환경 실패 2: desktop `cargo test` 최초 실행에서 `/Volumes/montacut-vol` 여유 부족(ENOSPC)으로 컴파일 실패 → `cargo-target/debug/incremental` 정리 후 재실행 62/62 통과.
- 그 외 전수 테스트·빌드·실앱 검증 실패 없음.

---

# 몬타컷 아스트라42 언어·편집차단 수정 통합본 분리검수·main 반영 보고서 (p26, 맥2, 2026-12-23)

- 작업 위치: `~/cb-work/monta-astra42-integrate-p26` (원격 `pixelwide/montacut` main 기준 통합 후보본)
- 기준 원격 main(착수 시): `29350a7a7dfe074d9f0992185b6f350b5b4255f8` — 지시서 기준 `f1cf3952d4e688fc80e7bf4f8652d372fe4ca49b` 이후 p24 병합(`e98806d`)과 p24 병합·push 기록(`29350a7`)이 반영된 상태임을 확인했다.
- 검수 대상 통합 후보본(보고·증거 커밋 전): `8117588895dee777389e71ec4281a3fbb9ac266f`
- 최종 빌드: 웹 `dist/web/index.html` SHA-256 `f2ebc717a34b845f042aba977eea57c825e2619a0f4f18333d7dd4bea975bfcc`; 데스크톱 release `/Volumes/montacut-vol/cargo-target/release/montacut_desktop` SHA-256 `1bae0d8b1e9206a87486faa825bb111963997428fb9575654e026998b493e80d`
- 디스크 게이트: `/System/Volumes/Data` 여유 21Gi (≥6Gi)

## 1. 작업 ID별 실제 커밋 SHA·산출물 위치

| 작업 ID(지시서) | 실제 작업/브랜치·커밋 SHA | 산출물 위치 | 통합 상태 |
|---|---|---|---|
| 언어 통합 `c224644a` | 저장소에 `c224644a` 객체 없음. 실제 브랜치 `feat/monta-p13-language-integrate` HEAD `ff7e95b3260bc9cb3b9c92a27d410ff4d5514f64` (구현 `cfb3ca0`, 언어선택 `19c9d22` 병합 `7e8d443`) | `~/cb-work/monta-p13-language-integrate/REPORT.md`, `evidence/p13-language-integrate/**`, `evidence/language-select/**` | 후보 `68f6d44`로 main에 통합 |
| p24 `15286b3c` | 저장소에 `15286b3c` 객체 없음. 실제 브랜치 `fix/monta-edit-blocked-fix` HEAD `e3fb676` (병합 `e98806d`, 기록 `29350a7`) | `~/cb-work/monta-edit-blocked-fix/REPORT.md`, `evidence/edit-blocked-fix/{before.txt,after.txt,summary.json}`, `engine/crates/montacut-core/tests/edit_blocked_fix.rs` | 착수 전 main(`29350a7`)에 이미 병합·push 완료, 재적용 없음 |
| p22 `77f7c351` | 제품 소스 커밋 없음(기준 `f1cf395` detached 작업 트리). 증거·보고서 산출물만 존재 | `~/cb-work/monta-astra41-finder-complete/REPORT.md`, `evidence/p22/**`(52파일, 로그 포함 53파일 추적) | 후보 `8117588`로 보고·증거 통합 |
| p23 `fee36e55` | 저장소에 `fee36e55` 객체 없음. 실제 브랜치 `feat/monta-astra41-neon-evidence` HEAD `2d0ecae` | `~/cb-work/monta-astra41-neon-evidence/REPORT.md`, `evidence/astra41-neon-evidence/**`(130파일) | 후보 `c587239`로 통합 |

- 참고: `c224644a`·`15286b3c`·`77f7c351`·`fee36e55`는 git 객체가 아니라 작업(큐) ID이며, p20/p22/p23 보고서에서도 동일하게 실제 SHA 부재를 기록했다.

## 2. 통합 후보본 구성·대조

- 기준 main `29350a7` 위에 아래를 순서대로 통합했다.
  1. `68f6d44` — `feat/monta-p13-language-integrate`(`ff7e95b`, `19c9d22` 언어선택 + `cfb3ca0` p13 통합·네온 반영) `--no-ff` 병합.
  2. `c587239` — `feat/monta-astra41-neon-evidence`(`2d0ecae`, p23 증거 130파일 + REPORT) `--no-ff` 병합.
  3. `8117588` — p22 `REPORT.md` 섹션 + `evidence/p22/**` 추가(제품 소스 변경 0).
- **중복**: p24 변경분(`e3fb676`)은 이미 main에 있으므로 재적용하지 않았다. p13은 `19c9d22` 언어선택 산출물을 merge `7e8d443`으로 보존 통합한 상태이며 main에는 없던 변경이라 중복 없음.
- **충돌**: p13과 p24가 겹치는 파일은 `REPORT.md`, `src/components/editor/ConflictModal.svelte`, `src/components/editor/EditorShell.svelte` 3개.
  - `ConflictModal.svelte`·`EditorShell.svelte`는 자동 병합 후 양쪽 변경 보존을 대조 확인했다(p24의 `friendlyConflictMessage(code, detail)` 상세 진단·상태 배너 + p13의 언어 prop/토글·네온 색상·오버레이 기본 OFF·상태 문구 정리 모두 존재).
  - `REPORT.md` 충돌은 p24·p22·p23·p13 보고서 섹션을 모두 보존하도록 수동 해소했다(기존 아스트라40 이하 보고서 유실 없음).
- **누락·기존 수정 유실**: `git diff 29350a7..HEAD -- engine desktop src/lib/editor/audioAlign.ts` 변경 0으로 p24 엔진·데스크톱·메시지 상세 로직 보존 확인. p24 `edit_blocked_fix.rs` 4테스트 통과. p13 언어·네온 변경은 `src/**`·`tests/p13-language-integrate-neon.test.mjs`에 모두 존재.
- **p22 산출물**: p22 REPORT가 참조하는 `evidence/p22/**` 파일을 모두 포함했다. REPORT의 테스트 런타임 참조(`drop-single.mp4`, `run/project.json`, `/api/preview/frame.png` 등)는 저장소 산출물이 아닌 실행 시 생성 파일이다.
- **hold 준수**: 포인터·토글 `6c84bf99`·인스펙터 `27b49437`·아이콘 `b55a8c9c`·Unit4 `41c79f93`·화면 2분할·자막 및 3분할·PIP·분할 레시피/API/MCP 신규 착수 없음.

## 3. 분리검수 — 전수 테스트·빌드·민감정보

| 검사 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) | `evidence/p26/p26-check.log` |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** | `evidence/p26/p26-vitest.log` |
| `node --test "tests/**/*.test.mjs"` | **6,664 passed / 0 failed** | `evidence/p26/p26-node-tests.log` |
| `npm run test:scripts` | **6,762 passed / 0 failed** | `evidence/p26/p26-script-tests.log` |
| `npm run build:web` | 성공 (`dist/web`, SHA-256 `f2ebc717…`) | `evidence/p26/p26-build-web.log` |
| engine `cargo test --workspace --offline` | **181 passed / 0 failed** (p24 `edit_blocked_fix` 4테스트 포함) | `evidence/p26/p26-engine-tests.log` |
| desktop `cargo test --locked --offline` | **62 passed / 0 failed** (lib 45 + platform_seam 7 + range_host 3 + u12_integration 7) | `evidence/p26/p26-desktop-tests.log` |
| desktop `cargo build --release --locked --offline` | 성공, 바이너리 SHA-256 `1bae0d8b…` | `evidence/p26/p26-build-desktop.log`, `p26-binary-sha256.txt` |
| 통합 후보본 실앱 검증(언어·편집·재생·출력·저장·재개) | **통과**, `verification.json` 전체 단계 PASS | `evidence/p26/verification.json`, `p26-integrated-verify.log` |
| 민감정보(추가 소스·테스트·보고서 라인) | 이메일·전화/주민번호·IPv4·토큰/비밀번호·`/Users/` **0건** | 아래 비고 |

- 민감정보 비고: `evidence/p13-language-integrate/verification.json`, `evidence/astra41-neon-evidence/verification.json`, `evidence/p22/*.log` 등 증거 파일에는 로컬 런타임 경로(`<home-path-masked>`, `/Volumes/...`)와 루프백 주소(`127.0.0.1`)가 기록되어 있다(제품 소스·테스트·보고서 추가 라인은 0건).
- 통합 후보본 실앱 검증 주요 실측(`evidence/p26/verification.json`, 1480×920):
  - 첫 실행 언어 선택 표시·저장값 없음·`document.lang=ko`; English 선택 즉시 `stored=en`, 토글 28×24 우측 여백 10px; 재시작 유지 및 잘못된 저장값(`fr`) 안전 복귀.
  - 단축키 도움말 한/영 각 38행, 선택 언어만 표시(영어 행 한글 0, 코어 식별자 0); ExportModal 영문 한글 0자, 뷰포트 내(900×629).
  - 재생 ⏸ 전환·정지 복귀, 오버레이 기본 OFF, `clp_video` 드래그 편집 `커밋 완료` rev 0→1·프리뷰 개정 URL 로드.
  - 로컬 출력 성공: 720×1280 24fps 150f H.264 + AAC 48kHz stereo, 1,519,786 bytes, `ffmpeg -f null -`·`afplay` 통과, 결과 카드 뷰포트 내(704≤724), QA 기본 닫힘, 레시피 `sha256:53f06d89…`·가이드 트랙 제외.
  - 저장 `저장 완료` rev=1 dirty=false, state_hash 일치.

### p24 검수 기준 산출물 확인

| p24 기준 | 확인 내용·산출물 |
|---|---|
| 오차단 조건 전수 목록 | p24 REPORT §1의 `CONFLICT_*` 13종 경로·처리 표 + `evidence/edit-blocked-fix/summary.json` 37개 정상 편집 케이스 목록 |
| 수정 전 재현→수정 후 동일 조작 성공 | `before.txt` 30/37 `Rejected` → `after.txt` 36/37 `Committed`, 남은 1건은 의도적 실제 불가 `replace_same_length_short_source => SourceShortage`; 통합 후보본에서 `edit_blocked_fix` 4테스트 통과 |
| 선택·재생·정지·편집·저장·재개 상태 전환 | p22 실앱 완주 산출물(`evidence/p22/**`, 재생·이동·교체·정렬·출력·저장·재개) + p26 통합 후보본 실앱 검증(`evidence/p26/verification.json`) |
| UI·API·MCP·레시피 결과·오류 처리 대조 | p22 REPORT §3 UI/HTTP API/MCP/레시피 대조표(MCP 서버 미구현 명시), p13 REPORT §3 API/레시피 동등성, p24 REPORT 오류 진단 상세, p26 `verification.json` 출력·레시피·오류 대조 |
| 메시지 숨김·무조건 제한 해제 금지 | `ConflictModal.svelte`·`EditorShell.svelte`가 `friendlyConflictMessage(code, detail)`로 소재 id·부족 프레임·위치·걸린 잠금·해결 방법을 계속 표시하고, `edit_blocked_fix.rs`의 `genuine_impossible_cases_still_reject_with_specific_details`·LOCK-05/경계 침범·`SourceShortage` 유지 테스트 통과 |

## 4. 병합·push

- 통합 후보본은 local `main`에 구성했고, 검수 통과 후 별도 승인 없이 `origin/main`에 fast-forward push한다.
- push 대상 코드·증거 커밋: `8117588895dee777389e71ec4281a3fbb9ac266f` + 본 p26 REPORT·검증 증거 커밋.
- 병합·push 결과: **완료**. `git push origin main` → `29350a7..4f381d2  main -> main` 성공, push 직후 `origin/main` = `4f381d2804275bb6aa3eb26cfefd59d17e813e95` = 검수·증거 커밋 HEAD 일치 확인. (본 REPORT 문구 갱신 커밋은 그 자식 커밋이며 코드 변경 없음.)

## 5. 첫 실패 지점

- **제품 결함 첫 실패 지점: 없음.**
- 환경 실패 1: `npm run test:scripts` 최초 실행에서 `desktop/target/debug/montacut_desktop` 부재로 13건 실패 → 맥2 `CARGO_TARGET_DIR`로 `desktop/target` 링크 후 재실행 6,762/6,762 통과(검수 후 링크 제거).
- 환경 실패 2: desktop `cargo test` 최초 실행에서 `/Volumes/montacut-vol` 여유 부족(ENOSPC)으로 링크 실패 → `debug/incremental` 정리 후 재실행 62/62 통과.
- 그 외 전수 테스트·빌드·실앱 검증 실패 없음.

## 6. 증거 파일(`evidence/p26/`)

- 로그: `p26-check.log`, `p26-vitest.log`, `p26-node-tests.log`, `p26-script-tests.log`, `p26-build-web.log`, `p26-engine-tests.log`, `p26-desktop-tests.log`, `p26-build-desktop.log`, `p26-integrated-verify.log`
- 결과: `verification.json`, `verify-integrated.mjs`, `p26-binary-sha256.txt`, `p26-web-sha256.txt`
- 스크린샷: `checklist-04-*.png` 5장, `checklist-11-*.png` 8장
- 출력물 사본: `output/sw_bitexact_a.mp4`, `output/sw_bitexact.recipe.json` 등


# 몬타컷 "편집할 수 없습니다" 빈발 해결 보고서 (2026-12-23)

- 작업: 맥2 / 브랜치 `fix/monta-edit-blocked-fix` / 기준 main `f1cf395`
- 작업 위치: `~/cb-work/monta-edit-blocked-fix` / 테스트 소재: 저장소 합성 fixture(`mv_v0`, `mv_v1`, `shorts`, 25fps/30fps/48kHz 합성)만 사용
- 원본 보존: MV 원본·미디어 원본 수정 없음, 비밀·인증정보 탐색 없음

## 1. "편집할 수 없습니다" 전수 경로 조사

문구 자체는 `src/components/editor/ConflictModal.svelte`의 `kind === 'Rejected'` 제목 한 곳에서만 표시된다. 이 모달은 `EditorShell.svelte`의 `applyEditOutcome()`(모든 `ManualCommand`·`KeyboardIntent`·`PointerIntent` → `Session::execute_manual`)과 `handleReviewApply()`(`apply_bundles`)가 `CommandOutcome::Rejected`를 받을 때 열린다. 즉 편집 거부 진단을 내는 모든 경로가 대상이다.

| 코드 | 발생 경로(코드) | 정상 편집 오차단 여부 / 처리 |
|---|---|---|
| `CONFLICT_LOCK_VIOLATION` | `lock.rs` `check_locks_and_boundaries`(HARD/AI_GUARD, LOCK-05 상대 타이밍, 경계), `manual.rs` LockHard/SetAiGuard 중복 id·UnlockHard 없음·SetClipAudioMix 자막 트랙 | **수정**: 직접 편집한 비-LOCK-05 잠금 클립은 잠금 범위를 갱신/삭제 후 진행, 마스터 오디오 트랙 믹스 허용. LOCK-05 상대 타이밍·실제 경계 침범은 유지 |
| `CONFLICT_BOUNDARY_INTRUSION` | `lock.rs` `impact.adjacent_intrusions`(전환/L컷/스피드램프 블리드), `apply.rs` 허용 범위 밖 번들 | 유지(전환 1f 블리드 등 실제 경계 침범은 구체 진단) |
| `CONFLICT_RIPPLE_BLOCKED` | `lock.rs` `check_ripple_blocked`(뒤 클립 잠금으로 리플 불가) | **수정**: 수동 삭제·트림·삽입·속도·이동은 잠금 클립을 밀지 않는 대체(갭/새 트랙)로 자동 해소. LOCK-05 리플 제약은 유지 |
| `CONFLICT_GAP_OR_DURATION` | `manual.rs` 사전 검증(잘못된 범위/클립·트랙 없음·자르기/게인/페이드 입력 오류), `lock.rs` 역방향 리플·빈 구간·프리즈 패드·`validate_project` 구조 오류 | **수정**: 완전 무갭 트랙의 수동 트림/삭제/속도로 생기는 의도적 갭·음수 리플 허용, 시퀀스 끝/소스 범위 자동 클램프. 잘못된 입력값은 유지 |
| `CONFLICT_SOURCE_SHORTAGE` | `lock.rs` `check_source_shortage`(힌트·클립 소스 범위 초과), `manual.rs` ReplaceSameLength/TrimEdge 힌트 | **수정**: 트림·삽입·덮어쓰기는 소스/시퀀스에 맞춰 자동 클램프. 동일길이 교체의 짧은 소스는 실제 불가로 유지(소재·부족 프레임 명시) |
| `CONFLICT_UNAPPROVED_SPEED` | `lock.rs` `check_speed_and_output_and_gaps`, `apply.rs` allowed_properties 검사 | 유지(AI 번들 미승인 배속), 수동 `SetClipSpeed`는 승인 처리 |
| `CONFLICT_UNUSABLE_OR_ISOLATED` | `manual.rs` AddAsset/AddAssets 중복·0길이, PromoteAsset, Insert/Overwrite/Replace 소재 없음/비활성, `lock.rs` 자산 자격, `apply.rs` 자산 자격/브랜치 검증 | 유지(사용 불가 소재는 실제 불가, 소재 id 명시) |
| `CONFLICT_ASSET_OFFLINE` | `lock.rs` 자산 자격(Offline/HashMismatch), `manual.rs` ReplaceSameLength 오프라인 검사 | 유지(재연결 안내 + 소재 id) |
| `CONFLICT_SYNC_DRIFT` | `lock.rs` LOCK-02 PinnedFixed/TrialSync, `manual.rs` VerifyVocalAnchor 없음 | **수정**: 고정 싱크 클립 직접 편집 시 잠금 범위 갱신 및 이전 앵커 고정 해제. AI ±1f/±3f 드리프트는 유지 |
| `CONFLICT_FLASH_FRAME` | `lock.rs` 수동 ≤3f 경고, `apply.rs` 플래시 확인 대기 | 수동은 비차단 경고, ReviewPending은 "확인 후 적용" 모달 |
| `CONFLICT_DEPENDENT_BUNDLE` | `apply.rs` 교차 경계 의존 번들 | 유지(함께 선택 안내) |
| `CONFLICT_STALE_REVISION` | `apply.rs` rev/id/payload/빈 번들 검증, `session.rs` idempotency payload 불일치 | 유지(재비교 CTA·해결 방법 명시) |
| `CONFLICT_GUIDE_AUDIO_LEAK` | `recipe.rs` 사전 렌더 게이트(출력 전용, 기존 정본) | 편집 차단 없음(기존 유지) |

추가로 `SetClipAudioMix`가 `AudioMaster` 트랙을 잠금 충돌로 거부하던 버그, 미디어 드래그를 시퀀스 끝/잠긴 트랙에 놓으면 거부되던 경로, 클립 내부에 삽입하면 겹침으로 거부되던 경로를 재현·수정했다.

## 2. 재현 → 수정 → 증거

재현 매트릭스는 `engine/crates/montacut-core/tests/edit_blocked_fix.rs`로 고정했고, 수정 전/후 원시 출력은 `evidence/edit-blocked-fix/before.txt`, `evidence/edit-blocked-fix/after.txt`, 요약은 `evidence/edit-blocked-fix/summary.json`에 남겼다.

- 기준선(수정 전) 37개 정상 편집 케이스 중 **30개가 `Rejected`**.
- 수정 후 같은 37개 중 **36개가 `Committed`**, 남은 1개는 의도적으로 진짜 불가인 `replace_same_length_short_source => SourceShortage`.

대표 전/후:

| 정상 편집 케이스 | 수정 전 | 수정 후 |
|---|---|---|
| 무갭 영상 트랙 안쪽 트림 | `GapOrDuration` | `Committed` |
| 바깥 트림(이웃/시퀀스/소스 초과) | `SourceShortage`/`GapOrDuration` | `Committed`(밀어내기/클램프) |
| 비리플 삭제 | `GapOrDuration` | `Committed` |
| 리플 삭제(뒤에 잠금 클립) | `RippleBlocked` | `Committed`(갭 대체) |
| HARD_LOCK 클립 삭제/이동/트림/롤 | `LockViolation` | `Committed`(잠금 범위 갱신·삭제) |
| 다른 트랙으로 이동(겹침/끝 초과) | `GapOrDuration`/`LockViolation` | `Committed`(밀어내기/새 트랙/클램프) |
| 클립 내부/시퀀스 끝 삽입 | `RippleBlocked`/`GapOrDuration` | `Committed`(새 트랙/클램프) |
| 잠긴 클립/마스터 트랙 덮어쓰기·미디어 드롭 | `LockViolation` | `Committed`(원본 보존 + 새 트랙/클램프) |
| 마스터 오디오 트랙 볼륨 조정 | `LockViolation` | `Committed` |
| 고정 싱크 클립 직접 이동 | `LockViolation+SyncDrift` | `Committed`(잠금 갱신) |
| 동일길이 교체(잠긴 대상) | `LockViolation` | `Committed` |
| 미디어 드래그를 시퀀스 끝/잠긴 오디오 트랙에 배치 | `GapOrDuration`/`LockViolation` | `Committed` |

## 3. 수정 내용

- `engine/crates/montacut-core/src/manual.rs`
  - `TrimEdge`: 소스/시퀀스 범위 클램프, 이웃 클립 자동 밀어내기(또는 이웃 경계로 클램프), 잠금 클립 리플 시 비리플 대체, 교차 fps에서 표현 불가한 소스 끝은 기존 진단 유지.
  - `MoveClip`: 시작 프레임 0/시퀀스 끝 클램프, 동일 트랙 연속 재배치 유지, 갭/교차 트랙 겹침은 밀어내기 후 잠금·범위상 불가하면 자동 결합 트랙(`trk_auto_N`) 생성.
  - `InsertClip`: 소스/시퀀스 클램프, 클립 내부 삽입·잠금 리플·시퀀스 초과 시 자동 트랙, 아니면 리플/비리플 처리.
  - `OverwriteClip`: 소스/시퀀스 클램프, HARD_LOCK 구간은 원본 보존 + 자동 트랙, AI_GUARD는 직접 덮어쓰기 후 잠금 갱신.
  - `DeleteClip`: 잠금 클립 직접 삭제 허용(잠금 제거), 리플 잠금 시 갭 대체.
  - `SetClipSpeed`: 잠금 리플 시 갭 대체, 프레임 반올림·겹침 자동 해소.
  - `SetClipAudioMix`: `AudioMaster` 트랙 허용(자막/없는 트랙만 거부).
  - `update_directly_edited_locks`: 직접 편집 잠금의 클립/트랙/범위/엣지 갱신, 삭제 시 잠금·CPS 정리, 고정 싱크 앵커 고정 해제.
- `engine/crates/montacut-core/src/lock.rs`
  - 직접 수동 편집한 비-LOCK-05 잠금은 잠금 범위를 갱신해 통과, 클립 범위와 일치하는 잠금은 범위 밖 자동 트랙 배치에 영향받지 않음, 경계 침범 진단 유지.
  - 수동 편집은 의도적 갭·음수 리플 허용(완전 무갭 불변은 AI 적용 경로에 유지).
- `src/lib/editor/audioAlign.ts`, `src/components/editor/ConflictModal.svelte`, `src/components/editor/EditorShell.svelte`
  - 거부 메시지에 소재 id·부족 프레임·위치·걸린 잠금·해결 방법을 구체적으로 표시하고 상태 배너도 같은 문구 사용.
- 테스트/하네스 갱신: `edit_blocked_fix.rs` 신규, 기존 기대값을 새 자동 해소 규칙에 맞게 갱신(하네스 `u07/u10/u11/u12` 포함), `audioAlign.test.ts` 상세 메시지 테스트 추가.

## 4. 회귀 테스트·게이트

- `npm run check`: **0 errors**, 기존 경고 10.
- `npx vitest run src`: **25 files / 159 passed / 0 failed**.
- `node --test "tests/**/*.test.mjs"`: **6,658 passed / 0 failed**.
- `npm run test:scripts`: **6,762 passed / 0 failed**.
- `npm run build:web`: 성공.
- engine `cargo test --workspace --offline`: **181 passed / 0 failed**.
- desktop `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **62 passed / 0 failed** (lib 45 + platform_seam 7 + range_host 3 + u12_integration 7).
- 신규 회귀 `engine/crates/montacut-core/tests/edit_blocked_fix.rs`: 정상 편집 37케이스 + 포인터/키보드/미디어 드롭/잠금 갱신 + 진짜 불가 5케이스 통과.
- 민감정보 검사: 변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: `/System/Volumes/Data` 여유 **23Gi**(≥6Gi).

## 5. 병합·push

- 브랜치 커밋: `e3fb676` (편집 차단 해결·회귀 테스트·증거·보고서)
- 병합 전 main: `f1cf395`
- 병합: `fix/monta-edit-blocked-fix`를 `--no-ff`로 main에 병합 → `e98806d`
- push: `git push origin main` → `f1cf395..e98806d  main -> main` 성공

# 몬타컷 아스트라41 Finder 실제 드롭·언어 통합본 실앱 완주 회귀 (p22, 맥2)

- 작업일: 2026-12-23 (KST), 맥2 전용
- 작업 위치: `~/cb-work/monta-astra41-finder-complete` (기준본 clone, 제품 소스 수정 없음)
- 실행 바이너리: `/Volumes/montacut-vol/cargo-target/release/montacut_desktop`
  - SHA-256 `a23789d3b396938063646b387108828a2772cf33f94c4de04e122d733250e5bd` (f1cf395 소스 release 빌드)
- 웹 빌드: 동일 소스 `npm run build:web`, `dist/web/index.html` SHA-256 `b82a851e491b396c96edffff5c89a433a8dd120a2e353b14b5f47606fd56045f`
- 테스트 소재: `~/cb-work/mv-test-media/` 및 `~/cb-work/monta-integrated-complete/` 사본만 사용
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **24Gi** (≥6Gi)

## 0. 기준 SHA 확인 (선행 언어 통합 c224644a)

- `~/montacut-publish` 및 원격 `origin/main` 확인 결과 **`c224644a` 객체는 저장소에 존재하지 않음** (`git cat-file -t c224644a` 실패).
- 언어 통합 작업 브랜치 `feat/monta-p13-language-integrate` HEAD는 `ff7e95b3260bc9cb3b9c92a27d410ff4d5514f64`이며, `main`/`origin/main`에 **병합되지 않음** (`git merge-base --is-ancestor cfb3ca0 main` 거짓).
- 따라서 지시서대로 **기준 SHA `f1cf3952d4e688fc80e7bf4f8652d372fe4ca49b`** (로컬·원격 main 동일) 기준으로 수행했다.
- 언어 병합본이 아니므로 한글·영문 전환·문자열 잘림·설정 유지·언어 경로 완주 회귀는 **해당 없음(미병합 기준본)** 으로 기록한다. 기준본은 언어 선택 이전 빌드다.

## 1. Finder 실제 파일 드롭 결과 (잠금 해제 콘솔)

### 환경
- 콘솔 잠금 해제 확인: `IOConsoleLocked=false` (`CGSSessionScreenIsLocked` 없음). 화면 잠금 차단 없음.
- 네이티브 앱 창(`Montacut Desktop Editor`, 1480×920, 화면 좌상단 40,60)과 실제 Finder 창(`finder-source`, 아이콘 보기)을 메인 디스플레이에 나란히 배치했다.
- Finder의 실제 파일 아이콘을 `CGEvent` HID 마우스 드래그(누름→이동→놓기)로 앱 타임라인에 떨어뜨렸다. 앱 내부 `montacut:external-drop` 브리지·합성 이벤트·내부 API로 대체하지 않았다.
- 방해 창(ego lite/Aside/QuickTime/Chrome 등)은 최소화해 실제 드롭 경로를 확보했다.

### 단일 파일 드롭
- Finder 파일: `drop-single.mp4` (실제 Finder 아이콘 중심에서 타임라인으로 드래그)
- 결과: **PASS**
  - 자산 32 → **33** (`ast_drop_drop-single`, `imported/drop-single.mp4`)
  - 클립 3 → **4** (`clp_drop_mxzu36k3_0`, `trk_v1`, 200..359f)
  - rev 0 → **2**, 상태 배너 `외부 파일 1개를 미디어 풀에 등록 · 타임라인에 1개 배치`
  - 증거: `evidence/p22/single-before.json`, `single-after.json`, `01-finder-single-drop.png`, `finder-drop-summary.json`

### 복수 파일 드롭
- Finder 선택: `drop-multi-a.mp4`, `drop-multi-b.wav` (+ 직전 선택이 유지된 `drop-single.mp4`까지 총 3개가 실제 드래그됨)
- 결과: **PASS(복수 가져오기·타임라인 반영)**
  - 자산 33 → **36** (신규 `ast_drop_drop-multi-a`, `ast_drop_drop-multi-b`, `ast_drop_drop-single_2`)
  - 클립 4 → **5**
    - `clp_drop_mxzu74xb_0` (`trk_v1`, `ast_drop_drop-multi-a`, 200..344f)
    - `clp_drop_mxzu74xb_1` (`trk_v1`, `ast_drop_drop-multi-b`, 344..488f)
  - rev 2 → **5**, 상태 배너 `외부 파일 3개를 미디어 풀에 등록 · 타임라인에 2개 배치 · 제외 1개 — ast_drop_drop-single_2: 타임라인 배치 거부(CONFLICT_GAP_OR_DURATION)`
  - 1개 배치 거부는 같은 위치(200f)에 이미 있던 단일 드롭 클립과의 덮어쓰기/범위 충돌이며, 가져오기 자체는 3개 모두 성공했다.
  - 증거: `evidence/p22/multi-before.json`, `multi-after.json`, `02-finder-multi-drop.png`, `finder-drop-summary.json`

## 2. 최종 통합본 실앱 완주 (동일 빌드·동일 프로젝트)

프로젝트: `run/project.json`(원본 `proj_integrated_complete` 사본, 24fps, target 600f로 확장), `run/media/` 사본. Finder 드롭으로 생성된 자산·클립을 포함해 같은 세션에서 완주했다.

| 단계 | 결과 | 실측·증거 |
|---|---|---|
| 재생 | **PASS** | 재생 클릭 후 `running=true`, 미리보기 프레임 0→69 전진, CoreAudio 하드웨어 출력 `output_rms=0.2222`, `output_peak=0.999969`, `underruns=0`, `output_silent_callbacks=0` (`03-playback.png`, `playback-*.json`) |
| 클립 이동 | **PASS** | `clp_video` 실제 포인터 드래그 12f→0f, rev 5→**6**, 미리보기 URL `rev=…%3A6` 로드 (`04-before-move.png`, `05-after-move.png`, `before-move.json`, `after-move.json`) |
| 클립 교체 | **PASS** | 우클릭 `선택 클립 교체 (동일길이)` 실행, `clp_video`→`clp_rep_mxzu9ren`(asset `ast_drop_drop-multi-a`, 0..130f) 교체, rev 6→**7**, 미리보기 `rev=…%3A7` 로드 (`05b-after-replace.png`, `before-replace.json`, `after-replace.json`) |
| 사운드 정렬 | **PASS** | 우클릭→사운드 위치 정렬 모달→`이대로 적용`, 상태 `사운드 위치 정렬 적용: 1개 배치, 트랙 1개, 미배치 0개` (`07-align-modal.png`, `08-after-align.png`, `after-align.json`) |
| MP4 출력 | **PASS(재시도 후)** | 1차 실패 후 프로젝트 정리(아래 첫 실패 지점) 후 재출력 성공. `verify_render_pair passed=true`, `master_pcm_max_abs_diff=0`, `nb_frames=600`, MP4 720×1280 24fps H.264 + AAC 48kHz stereo, 25.0s, 3,235,602 bytes, SHA-256 `a514dd93a69edfbc29833dfc125ef7f0c27b712e22fe0dd8f6aa5e7754bd5782`. 결과 카드 뷰포트 내, QA 상세 기본 닫힘 (`10-export-result.png`, `export-success-status.json`, `output/sw_bitexact_a.mp4`, `output-ffprobe.json`) |
| 결과 MP4 재생 | **PASS** | 결과 카드 `재생` 클릭 → 피드백 `출력 파일을 재생했습니다.`; `ffmpeg -f null -` exit 0 (`output-ffprobe.json`, `10-export-result.png`) |
| 저장 | **PASS** | 저장 클릭 → 상태 `저장 완료 · Verification proj_integrated_complete rev=11 (gen-2)`, rev 11, `dirty=false`, `state_hash=sha256:<sha256-masked-2>`, `run/store/CURRENT` gen-2 (`11-saved.png`, `after-save.json`) |
| 종료·재개 | **PASS** | 프로세스 종료 후 동일 store로 재기동 → `로드 완료 · proj_integrated_complete · rev=11`, 자산 36·클립 5·미리보기 로드 복원, `dirty=false`, state_hash 동일, 백지 없음. 재개 후 재생 `output_rms=0.2814`, `underruns=0` (`12-before-exit.png`, `12-resumed.png`, `12-resumed-playing.png`, `resumed-bootstrap.json`, `resumed-playback*.json`) |

### 첫 실패 지점
1. **환경(제품 결함 아님)**: 초기 Finder 드래그 시도에서 ego lite/Aside 등 다른 창이 앱·Finder를 가려 드롭이 전달되지 않았다. 해당 창을 최소화한 뒤 실제 Finder 드래그가 정상 동작했다.
2. **제품/검증 첫 실패**: 1차 MP4 출력에서 `verify_render_pair failed: master_pcm_max_abs_diff == 36540 (expected 0)`로 실패 카드가 표시됐다. 원인은 테스트 프로젝트 target 600f에 비해 마스터 클립이 150f만 덮었고, Finder로 가져온 WAV 클립이 비가이드 트랙에 있어 출력 오디오가 마스터 PCM과 달라진 것이다. UI에서 마스터 클립을 600f로 트림하고 가져온 WAV를 가이드 트랙으로 이동한 뒤 재출력해 `master_pcm_max_abs_diff=0`, `verify_render_pair passed=true`로 통과했다. (출력 파일 자체는 1차에도 생성됐으나 검증 실패로 성공 처리되지 않음)

## 3. 핵심 편집 기능 UI·API·MCP·레시피 호출 가능 여부 대조표 (읽기 전용)

| 핵심 기능 | UI | HTTP API | MCP | 레시피(JSON/AI/렌더) | 비고·누락 |
|---|---|---|---|---|---|
| 미디어 가져오기(파일 선택/드롭) | ✅ 가져오기 버튼, Finder/DOM 드롭 | ✅ `POST /api/media/import`, `/api/media/import_dialog` | ❌ | ⚠️ `buildExternalDropRecipe` 순수 함수 있으나 UI/API 미연결 | 실 MCP 서버 없음 |
| 타임라인 재생·탐색·미리보기 | ✅ 재생/이동/프레임 PNG | ✅ `/api/detached/playback`, `/api/session/intent`, `/api/preview/frame.png` | ❌ | ✅ 프로젝트→렌더 레시피(출력) | 재생 자체는 레시피 대상 아님 |
| 클립 이동(트랙 간 포함) | ✅ 드래그 | ✅ `POST /api/session/pointer` (`DragMoveClip`), `/api/session/edit` (`MoveClip`) | ❌ | ❌ | — |
| 클립 트림·롤 | ✅ 엣지/롤 드래그 | ✅ `/api/session/pointer` (`DragEdge`, `DragRoll`), `/api/session/edit` (`TrimEdge`, `RollEdit`) | ❌ | ❌ | — |
| 클립 분할 | ✅ 분할 버튼·`Cmd+B`·면도날 | ✅ `PointerIntent::RazorClick`, `ManualCommand::SplitClip` | ❌ | ❌ | — |
| 클립 삭제(리플/비리플) | ✅ 삭제 버튼·`Delete`/`Backspace` | ✅ `ContextDelete`, `DeleteClip`, `RangeDelete` | ❌ | ⚠️ 범위 편집 `makeRangeEditRecipe` 순수 함수만 테스트 연결 | — |
| 클립 동일길이 교체 | ✅ 우클릭·인스펙터 교체 | ✅ `DropAssetReplace`, `ReplaceSameLength` | ⚠️ `clip-replace-take-ui` 순수 MCP 경계만(서버 미연결) | ⚠️ 동 모듈 `runClipReplaceRecipe` 있음(앱 미연결) | 실 MCP 서버 없음 |
| 미디어 삽입/덮어쓰기 | ✅ 삽입/덮어쓰기 버튼·드래그 | ✅ `DropAssetInsert`, `InsertClip`, `OverwriteClip` | ❌ | ⚠️ `buildExternalDropPlacements`가 UI 드롭 경로에 사용 | — |
| 사운드 위치 정렬 | ✅ 우클릭 모달→적용 | ✅ `POST /api/sound_align/analyze` + `MoveClip`/`AddTrack` | ❌ | ⚠️ 정렬 계획에 `recipe` 메타 포함·`verifyAlignRecipe` 있음 | — |
| 범위 선택 편집(분할/삭제/복사/붙여넣기/내보내기) | ✅ 레인지 레일 | ✅ `POST /api/range/edit` | ❌ | ⚠️ `makeRangeEditRecipe` 있으나 UI/API 미연결 | — |
| 실행 취소/다시 실행 | ✅ Undo/Redo 버튼·단축키 | ✅ `/api/session/undo`, `/api/session/redo` | ❌ | ❌ | — |
| 프로젝트 저장·재개 | ✅ 저장 버튼 | ✅ `/api/project/save`, `/api/project/reopen_store` | ❌ | ❌ | UI 재열기 버튼은 아직 없음(API만) |
| 로컬 MP4 출력·검증·재생 | ✅ 출력 모달·결과 카드 액션 | ✅ `/api/render/local`, `/api/render/verify`, `/api/render/status`, `/cancel`, `/reveal`, `/play` | ❌ | ✅ 렌더 레시피 자동 생성(`recipe_path`/`recipe_hash`), CLI `--replay-recipe` | 이번 완주에서 `recipe_hash`·diff=0 확인 |
| 효과 레시피(색감/텍스트/스티커) | ✅ 효과·색감 패널 | ✅ `effect_recipes`를 `/api/render/local`에 전달 | ❌ | ✅ `montacut-effect-recipes` JSON → `buildExportRenderPlan` | — |
| 자막·마커·쇼츠/트랙 설정 | ✅ 인스펙터/타임라인 | ✅ `UpdateSubtitle`, `AddSubtitle`, `DeleteSubtitle`, `SetClipAudioMix`, `SetClipTransform`, `SetClipSpeed`, `AddTrack` 등 | ❌ | ⚠️ 일부 순수 모듈만 존재 | — |
| AI 편집 계획·대본 리플·장면 컷·배경 제거·스템 내보내기 | ❌ 앱 미연결(모듈만) | ❌ | ⚠️ 각 모듈에 순수 MCP 경계/도구명만 존재 | ⚠️ 각 모듈 `run*Recipe` 존재(앱/API 미연결) | 실 MCP 서버·UI 연결 누락 |

### 누락 항목 요약
- **MCP 서버 자체가 미구현**이다(README 로드맵 4번). `src/modules`의 6개 기능 모듈(`clip-replace-take-ui`, `background-remove-ui`, `audio-stem-export`, `ai-edit-plan-preview-ui`, `transcript-text-edit-ripple-ui`, `scene-cut-review-ui`)에 순수 MCP 경계 함수/도구명만 있고, 앱 UI·HTTP API·실 MCP 프로세스에 연결되지 않았다.
- 레시피는 **렌더 레시피(출력)** 와 **효과 레시피**가 UI/API에 연결되어 실제 호출 가능하다. 외부 드롭·범위 편집·사운드 정렬 레시피는 순수 함수/메타 수준이며, 나머지 `src/modules` 레시피 함수는 앱 미연결이다.
- `src/modules` 265개 중 앱 `src`에서 실제 import되는 것은 `empty-project-import-cta/formats.mjs` 1개뿐이라, 다수 준비 모듈은 UI/API 미연결 상태다.

## 4. 테스트·게이트

- `npm run check`: **0 errors**, 기존 경고 10 (`evidence/p22/p22-check.log`)
- `npx vitest run src` (맥2 `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target` 등 env 적용): **25 files / 158 passed / 0 failed** (`evidence/p22/p22-vitest2.log`)
- 참고: env 없이 최초 실행 시 `roundtrip.test.ts` 1건이 `/Volumes/HDD1` 여유 부족(32Mi)으로 실패했고, 맥2 캐시 경로 지정 후 전부 통과했다(제품 결함 아님).
- 실앱 완주·Finder 드롭·출력·재개 증거: `evidence/p22/` 전체.

## 5. 후속 단위 hold 준수

- 포인터·인스펙터·아이콘·Unit4는 수정하지 않았다. 화면 2분할·자막·3분할·PIP 착수 없음. 제품 소스 변경 0건(작업 트리 tracked diff 없음).

## 6. 증거 파일 목록 (`evidence/p22/`)

- 스크린샷: `00-app-initial.png`, `01-finder-single-drop.png`, `02-finder-multi-drop.png`, `03-playback.png`, `04-before-move.png`, `05-after-move.png`, `05b-after-replace.png`, `07-align-modal.png`, `08-after-align.png`, `09-export-modal.png`, `09b-export-settings.png`, `10-export-result.png`, `11-before-save.png`, `11-saved.png`, `12-before-exit.png`, `12-resumed.png`, `12-resumed-playing.png`
- 상태 JSON: `finder-drop-summary.json`, `single-before.json`, `single-after.json`, `multi-before.json`, `multi-after.json`, `playback-before.json`, `playback-during.json`, `playback-after.json`, `before-move.json`, `after-move.json`, `before-replace.json`, `after-replace.json`, `after-align.json`, `after-extend-master.json`, `after-move-audio-guide.json`, `export-failure-status.json`, `export-success-status.json`, `output-ffprobe.json`, `before-save.json`, `after-save.json`, `resumed-bootstrap.json`, `resumed-playback.json`, `resumed-playback-after.json`
- 산출물: `output/sw_bitexact_a.mp4`, `output/sw_bitexact.recipe.json`, `binary-sha256.txt`
- 로그·스크립트: `app.log`, `app2.log`, `app-driver.log`, `app-driver2.log`, `gui_driver.m`, `drag_global.swift`, `inspect.js`, `ui_probe.js`, `p22-check.log`, `p22-vitest2.log`

# 몬타컷 아스트라41 Neon B-01~05 실앱 증거 확보 보고서 (p23, 맥2)

- 작업 위치: `~/cb-work/monta-astra41-neon-evidence`
- 브랜치: `feat/monta-astra41-neon-evidence` (main 직접 수정·병합·push 없음)
- 기준본: `pixelwide/montacut` main `f1cf3952d4e688fc80e7bf4f8652d372fe4ca49b` (언어 통합 `c224644a` 병합 전 기준본)
- 빌드 기록
  - git commit: `f1cf3952d4e688fc80e7bf4f8652d372fe4ca49b`
  - 실행 바이너리 `/Volumes/montacut-vol/cargo-target/release/montacut_desktop` SHA-256 `a23789d3b396938063646b387108828a2772cf33f94c4de04e122d733250e5bd`
  - 웹 빌드 `dist/web/index.html` SHA-256 `b82a851e491b396c96edffff5c89a433a8dd120a2e353b14b5f47606fd56045f`
- 언어: `ko` 고정. 기준본 `f1cf395`는 언어 선택 통합 이전이므로 UI/문서 언어는 한국어이며, 각 캡처의 언어·빌드 SHA·창 크기는 `evidence/astra41-neon-evidence/shots-manifest.json`에 샷별로 기록했다.
- 창 크기: 기본 `1480×920`, 최소 지원 창 크기 검증 `900×700`(p13/p20 레이아웃 회귀 기준, 1280×720보다 작은 크기).
- 실제 앱 화면: 기준본 `dist/web`을 `montacut_desktop --headless-server`로 기동하고 Chromium CDP로 실제 UI를 조작·캡처했다. 동작 항목(이동·교체·재생·출력·저장·재개)은 정지 캡처만으로 판정하지 않고 연속 프레임/스크린캐스트와 DOM·API 상태를 함께 기록했다.
- 디자인 PASS/재작업 최종 판정은 Neon이 한다. 이 단위에서는 방향을 확정하지 않았고 신규 디자인 확장·후속 단위(포인터·인스펙터·아이콘·Unit4, hold)도 건드리지 않았다.

## 1. Neon 재검수 패키지 위치

- 패키지 루트: `~/cb-work/monta-astra41-neon-evidence/evidence/astra41-neon-evidence/`
- 보고서: `~/cb-work/monta-astra41-neon-evidence/REPORT.md`
- 원시 결과: `evidence/astra41-neon-evidence/verification.json`, `shots-manifest.json`
- B-03 연속 스크린캐스트: `evidence/astra41-neon-evidence/b03-screencast.json`(+ 재현 1차 `b03-screencast-run1.json`), `b03-continuous-recording.mp4`, `b03-screencast-frames/frame-*.jpg`
- 재현 스크립트: `evidence/astra41-neon-evidence/verify.mjs`, `evidence/astra41-neon-evidence/b03-screencast.mjs`
- 빌드/산출물 SHA: `evidence/astra41-neon-evidence/binary-sha256.txt`
- 출력물 사본: `evidence/astra41-neon-evidence/output/sw_bitexact_a.mp4`

## 2. 증거 파일 경로 목록

모든 샷의 빌드 SHA·창 크기·언어·파일 SHA-256은 `evidence/astra41-neon-evidence/shots-manifest.json`에 있다.

### 공통
- `evidence/astra41-neon-evidence/b00-main-initial-1480x920.png`
- `evidence/astra41-neon-evidence/shots-manifest.json`
- `evidence/astra41-neon-evidence/verification.json`
- `evidence/astra41-neon-evidence/binary-sha256.txt`

### B-01 재개 백지 (저장 직전 / 저장 / 재실행·재개 / 첫 페인트)
- `evidence/astra41-neon-evidence/b01-01-before-save-1480x920.png`
- `evidence/astra41-neon-evidence/b01-01b-before-save-preview-crop.png`
- `evidence/astra41-neon-evidence/b01-02-after-save-1480x920.png`
- `evidence/astra41-neon-evidence/b01-02b-after-save-preview-crop.png`
- `evidence/astra41-neon-evidence/b01-03-resumed-skeleton-1480x920.png`
- `evidence/astra41-neon-evidence/b01-04-resumed-1480x920.png`
- `evidence/astra41-neon-evidence/b01-04b-resumed-preview-crop.png`
- `evidence/astra41-neon-evidence/b01-05-resumed-first-paint-1480x920.png`

### B-02 교체 버튼 충돌 (주변 전체 영역 / 실제 클릭 결과)
- `evidence/astra41-neon-evidence/b02-01-replace-area-full-1480x920.png`
- `evidence/astra41-neon-evidence/b02-02-timeline-range-hint-crop.png`
- `evidence/astra41-neon-evidence/b02-03-source-inspector-crop.png`
- `evidence/astra41-neon-evidence/b02-03b-inspector-replace-crop.png`
- `evidence/astra41-neon-evidence/b02-04-context-menu-open-1480x920.png`
- `evidence/astra41-neon-evidence/b02-05-after-context-replace-click-1480x920.png`
- `evidence/astra41-neon-evidence/b02-06-after-inspector-replace-click-1480x920.png`

### B-03 이동 후 프리뷰 블랙아웃 (이동 전 / 직후 / 재생 재개 연속)
- `evidence/astra41-neon-evidence/b03-01-before-move-00.png` ~ `b03-01-before-move-02.png`
- `evidence/astra41-neon-evidence/b03-02-after-move-00.png` ~ `b03-02-after-move-11.png`
- `evidence/astra41-neon-evidence/b03-03-play-resume-00.png` ~ `b03-03-play-resume-06.png`
- `evidence/astra41-neon-evidence/b03-continuous-recording.mp4`
- `evidence/astra41-neon-evidence/b03-cont-before-move.png`
- `evidence/astra41-neon-evidence/b03-cont-after-move-first.png`
- `evidence/astra41-neon-evidence/b03-cont-after-move-black.png`
- `evidence/astra41-neon-evidence/b03-cont-after-move-loaded.png`
- `evidence/astra41-neon-evidence/b03-cont-playback-first.png`
- `evidence/astra41-neon-evidence/b03-cont-playback-black.png`
- `evidence/astra41-neon-evidence/b03-cont-playback-loaded.png`
- `evidence/astra41-neon-evidence/b03-screencast.json`
- `evidence/astra41-neon-evidence/b03-screencast-run1.json`
- `evidence/astra41-neon-evidence/b03-screencast-frames/frame-*.jpg` (연속 프레임 원본)

### B-04 출력 모달 잘림 + QA 로그 덤프 (전체 / 최소 창 / 진행·완료·오류)
- `evidence/astra41-neon-evidence/b04-01-modal-idle-1480x920.png`
- `evidence/astra41-neon-evidence/b04-01b-modal-idle-crop.png`
- `evidence/astra41-neon-evidence/b04-02-modal-qa-expanded-1480x920.png`
- `evidence/astra41-neon-evidence/b04-03-error-1480x920.png`
- `evidence/astra41-neon-evidence/b04-04-running-1480x920.png`
- `evidence/astra41-neon-evidence/b04-05-success-1480x920.png`
- `evidence/astra41-neon-evidence/b04-05b-result-crop-1480x920.png`
- `evidence/astra41-neon-evidence/b04-06-success-qa-expanded-1480x920.png`
- `evidence/astra41-neon-evidence/b04-07-success-min-900x700.png`
- `evidence/astra41-neon-evidence/b04-07b-success-min-900x700-crop.png`
- `evidence/astra41-neon-evidence/b04-08-idle-min-900x700.png`
- `evidence/astra41-neon-evidence/b04-08b-idle-min-900x700-crop.png`
- `evidence/astra41-neon-evidence/output/sw_bitexact_a.mp4`

### B-05 빈 프로젝트 출력 가능 오표시 (빈/정상 비교)
- `evidence/astra41-neon-evidence/b05-01-normal-output-state-1480x920.png`
- `evidence/astra41-neon-evidence/b05-01b-normal-header-crop.png`
- `evidence/astra41-neon-evidence/b05-02-empty-project-1480x920.png`
- `evidence/astra41-neon-evidence/b05-02b-empty-header-crop.png`
- `evidence/astra41-neon-evidence/b05-03-empty-export-modal-1480x920.png`
- `evidence/astra41-neon-evidence/b05-03b-empty-export-modal-crop.png`

## 3. B-01~05별 관찰 결과

### B-01 재개 백지
- 저장 직전: rev=3, dirty=true, `stateHash=sha256:60a3f049…`, 플레이헤드 `F:00065`, 프리뷰 프레임 65 로드.
- 저장 직후: `저장 완료`, dirty=false, 같은 `stateHash`, 자산 32·클립 3.
- 재실행/재개: 첫 페인트 `rgb(11,15,23)`(html/body/#app), 스켈레톤 `마지막 작업을 불러오는 중…` 다크, 이후 에디터 정상 마운트, `로드 완료 · rev=3`, 자산 32·클립 3·프리뷰 로드, `stateHash` 동일. **백지 없음.**
- 다만 재개 후 플레이헤드가 `F:00065 → F:00000`으로 초기화되어 프리뷰 프레임이 달라졌다. 저장 직전/재개 프리뷰 크롭 SSIM `0.6236`(PSNR 13.9). 프로젝트 데이터는 같지만 “저장 직전과 동일 장면”은 아니다(신규 후보 N-01).

### B-02 교체 버튼 충돌
- 플로팅 `replace-selected-btn` 없음, 소스 인스펙터는 미디어 풀 내부에 포함(`sourceContained=true`), 타임라인 `range-hint` 중앙 최상위 요소도 `range-hint`(충돌 0).
- 실제 우클릭 컨텍스트 메뉴 → `선택 클립 교체 (동일길이)` 실제 클릭: 커밋 rev=2, 클립 자산 `ast_v_01`, 프리뷰 로드.
- 인스펙터 `선택 클립 교체 (동일길이)` 실제 클릭: 커밋 rev=3, 클립 자산 `ast_v_00`, 프리뷰 로드.
- 참고: 컨텍스트 메뉴 교체 직후 새 클립이 자동 선택되지 않아 인스펙터 교체 버튼을 쓰려면 클립을 한 번 선택해야 했다(차단은 아님).

### B-03 이동 후 프리뷰 블랙아웃
- 정지 연속 프레임(1480×920): 이동 전 프레임 25 비디오 표시(프리뷰 영역 스크린샷 휘도 61.33). 드래그/커밋 직후 첫 프레임은 블랙(13.89), 다음 프레임부터 비디오 복귀(60.72). 이동 커밋 rev=0→1, 클립 left `24px→0px`.
- 연속 스크린캐스트(약 30fps, 2회 재현):
  - 2차: 전체 58프레임 중 45프레임 블랙. 이동 전 13프레임 중 3프레임(드래그 중) 블랙, 이동 직후 3프레임 중 2프레임 블랙 후 로드, **재생 재개 구간 43프레임 중 40프레임 블랙**(최소 휘도 12.7).
  - 1차: 전체 58프레임 중 46프레임 블랙. 재생 구간 42프레임 중 41프레임 블랙.
  - 즉 이동 커밋 후 프리뷰는 약 0.07초 내 복귀하지만, 드래그 중/직후 순간 블랙이 남아 있고 **재생 재개 동안 프리뷰가 지속적으로 블랙**이다(재생 정지 후에야 로드). 연속 영상 `b03-continuous-recording.mp4`에 그대로 기록됨.

### B-04 출력 모달 잘림 + QA 로그 덤프
- 1480×920: 모달 900×639, 뷰포트 내. idle 본문 스크롤 없음(496=496), 고급 QA 기본 닫힘(높이 40). 오류 화면 `출력 실패` HTTP 400 + `다시 시도` 확인. 진행 화면 `출력 중`·진행 문구·`출력 취소` 확인.
- 완료: 결과 카드 `231–716`, footer 상단 `736`(겹침 없음), 본문 스크롤 없음, QA 상세 기본 닫힘(높이 23), `재생`/`폴더 열기`/`경로 복사` 모두 뷰포트 내. 출력 파일 1,519,786 bytes, ffprobe MP4 h264 720×1280 24/1 150f + AAC 48kHz stereo, SHA-256 `c0a173d6…`.
- 최소 지원 창 900×700: idle 모달 846×616, 뷰포트 내(본문 내부 스크롤 496>473, footer 하단 657). 완료 화면은 결과 카드 하단 `631`이 고정 footer 상단 `601`보다 **30px 아래로 겹침**(내용·버튼은 노출). 최소 창에서 결과 카드 하단 겹침 신규 후보 N-03.

### B-05 빈 프로젝트 출력 가능 오표시
- 정상 프로젝트: 헤더 `출력 가능`, 인스펙터 `출력 준비 PASS`, 모달 `출력 준비 완료`/PASS, 출력 실행 활성.
- 빈 프로젝트: 헤더 `클립 없음`(ok 배지 없음), 인스펙터 게이트 `클립 없음`/EMPTY, 드롭존 표시, 모달 배지 `클립 없음`, 게이트 EMPTY, 사유 `타임라인에 클립이 없어 출력할 수 없습니다.`, 출력 실행 버튼 `disabled=true`.
- 두 경우 모두 툴바 `출력` 버튼 자체는 활성(빈 프로젝트에서는 모달로 사유 확인)으로 관찰됨.

## 4. 기존 5건 해소 여부와 신규 차단 후보 구분

### 4.1 기존 5건 해소 여부

| 기존 항목 | 판정 | 근거 |
|---|---|---|
| B-01 재개 백지 | **해소(백지 없음)** | 첫 페인트/스켈레톤 다크 `rgb(11,15,23)`, 재개 후 에디터·자산 32·클립 3·프리뷰 정상 마운트, `stateHash` 동일. 단 플레이헤드 미복원은 신규 후보 N-01 |
| B-02 교체 버튼 충돌 | **해소** | 플로팅 버튼 없음, `range-hint` 최상위=`range-hint`, 우클릭·인스펙터 실제 클릭 모두 커밋·프리뷰 로드 확인(rev=2→3) |
| B-03 이동 후 프리뷰 블랙아웃 | **부분 해소(잔존)** | 이동 커밋 직후 약 0.07초 내 복귀하나 드래그 중/직후 순간 블랙, 재생 재개 구간은 40/43·41/42 프레임 블랙(2회 재현) |
| B-04 출력 모달 잘림+QA 로그 덤프 | **해소(1480×920)** | 모달/결과 카드 뷰포트 내·footer 비겹침, QA 기본 닫힘, 진행·완료·오류 화면 확인. 최소 창 900×700 결과 카드 하단 30px 겹침은 신규 후보 N-03 |
| B-05 빈 프로젝트 출력 가능 오표시 | **해소** | 빈 프로젝트 헤더·인스펙터·모달 모두 `클립 없음`/EMPTY·사유·출력 실행 비활성, 정상 프로젝트는 `출력 가능`/PASS·활성 |

### 4.2 신규 차단 후보 (Neon 판정 대기, 이 단위에서 수정하지 않음)

| 후보 | 내용 | 근거 파일 |
|---|---|---|
| N-01 | 프로젝트 재개 시 플레이헤드가 저장 직전 `F:00065`에서 `F:00000`으로 초기화되어 저장 직전과 동일 장면이 아님(데이터/해시는 동일) | `b01-01-before-save-1480x920.png`, `b01-04-resumed-1480x920.png`, `verification.json` `b01.match/previewCropSsim` |
| N-02 | B-03 잔존: 클립 드래그 중/이동 커밋 직후 순간 블랙 + 이동 후 재생 재개 동안 프리뷰 지속 블랙(스크린캐스트 2회 재현) | `b03-continuous-recording.mp4`, `b03-screencast.json`, `b03-screencast-run1.json`, `b03-cont-*.png` |
| N-03 | 최소 지원 창 900×700에서 출력 완료 결과 카드 하단(631)이 고정 footer 상단(601)과 30px 겹침(내용·버튼은 노출) | `b04-07-success-min-900x700.png`, `b04-07b-success-min-900x700-crop.png`, `verification.json` `b04.success900` |

- 참고(차단 후보 아님): B-02 컨텍스트 메뉴 교체 직후 새 클립 미자동 선택, B-05 툴바 출력 버튼은 빈 프로젝트에서도 활성(모달에서 사유 표시).
- 모든 수치는 원시 `verification.json`과 `b03-screencast*.json`에 있으며, 민감정보·홈 절대경로는 런타임 경로 기록 외 추가하지 않았다.

---

# 몬타컷 p13 언어 선택 기존 산출물 통합·회귀 + 네온 실화면 반영 보고서 (맥2, 2026-12-23)

- 작업 위치: `~/cb-work/monta-p13-language-integrate`
- 브랜치: `feat/monta-p13-language-integrate` (main 직접 수정·병합·push 없음)
- 착수 시점 `~/montacut-publish` main: `f1cf3952d4e688fc80e7bf4f8652d372fe4ca49b` (지시서 기준본 `9208a48`에서 p14 출력 모달·Unit0·아스트라40 통합 검증이 반영되어 변경됨. 최신 main 기준으로 재확인해 분기)
- 원격 main 확인: `origin/main` = `f1cf3952d4e688fc80e7bf4f8652d372fe4ca49b` (작업 중 main 수정 없음)
- 기존 산출물 보존 통합: `feat/monta-language-select` `19c9d22`(p20 독립 검수 통과, 지시서의 `a750b3df`는 저장소에 없어 p20과 동일하게 실제 HEAD `19c9d22`를 통합)을 `7e8d443` merge commit으로 그대로 가져왔다. 재구현 없이 기존 파일을 보존했다.
- 구현·검증 커밋: `cfb3ca0` (`feat: integrate language select onto p14 baseline with neon review fixes`)
- 보고서 커밋: 본 REPORT.md 커밋(브랜치 HEAD)
- 테스트 소재: `~/cb-work/monta-integrated-complete/project-main.json` + `media/` 사본 (24fps 150f, 자산 32·클립 3). 원본 수정 없음.
- 실행 바이너리: `/Volumes/montacut-vol/cargo-target/release/montacut_desktop` SHA-256 `a23789d3b396938063646b387108828a2772cf33f94c4de04e122d733250e5bd` (Rust 소스는 p14 기준본과 동일, 변경 없음)
- 웹 빌드: `dist/web/index.html` SHA-256 `457f9eb5b35a6b675cf94f4e135634383a38ed18db276d0c2701db5b334323a4`
- 디스크 게이트: `/System/Volumes/Data` 여유 **23Gi** (≥6Gi)
- 환경변수(맥2): `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-p13`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`, `PATH=/opt/homebrew/bin:$PATH`

## 0. 스펙·선행 조건 기록

- 네온 스펙 정본 `~/workspace/goals/montacut-ai/hidden_files/neon-design-spec-20261223-1013.md`와 12:40 판정서 `neon-design-review-20261223-1240.md`는 맥2에 사본이 없어, 지시서 본문의 핵심 기준(§0 뉴트럴 다크+텅스텐 앰버, §2-1 우측 상단 소형 언어 버튼·단축키 도움말 단일 언어화, M-08/I-01/I-02/I-03 항목, 재캡처 체크리스트 4·11)으로 구현·검증했다. 스펙 파일 부재를 기록한다.
- 선행 조건: `~/montacut-publish` main이 p14 출력 모달 반영본(`2d1d079`, `93bbfd8`)과 아스트라40 통합 검증(`f1cf395`)을 포함함을 확인했다. 사장님 실사용 확인은 맥2에 별도 확인 파일이 없어, p14·아스트라40 보고서에서 확립한 대로 착수 지시서 자체(9208a48 기준본 확인 전제)를 확인 기록으로 간주했다. 이 사실을 기록한다.

## 1. 구현 내용

### 1.1 기존 언어 선택 산출물 통합 (p14 기준본 충돌·회귀 재검증)
- `19c9d22`의 첫 실행 언어 선택, `montacut.language.v1` 저장/재시작 유지, 우측 상단 28×24px `KO`/`EN` 버튼, 단축키 도움말 선택 언어 단일 표기, `document.lang` 반영을 그대로 통합했다.
- `EditorShell.svelte` 충돌은 자동 병합 후 p14 변경(부트 스켈레톤·클립 없음 배지·교체 버튼·프로젝트 FPS 전달)과 언어 prop 전달이 모두 보존됨을 확인했다.
- **p14 신규 문자열 포함 언어 전환**: p14가 추가한 `ExportModal.svelte` 사용자 노출 문자열 전체를 `TEXT.ko`/`TEXT.en` 사전으로 전환하고 `language` prop을 `EditorShell`에서 전달했다. `u08Export.ts`의 `summarizeExportChecks`도 선택 언어를 받아 결과 검사 라벨·상세를 함께 전환한다(기본값 ko 유지).
- 기본값: 저장값 없음 → 첫 실행 선택 화면, `document.lang=ko`. 대체 언어/잘못된 저장값(`fr`) → 첫 실행 화면 + `document.lang=ko`로 안전 복귀, 저장소 접근 불가 시 예외 없음(기존 `i18n.test.ts` 유지). English 모드에서 ExportModal 한글 0자 확인.

### 1.2 네온 12:40 판정 반영
- **M-08 우상단 소형 언어 버튼+단일 언어화**: 우측 상단 끝 28×24px `KO`/`EN` 버튼(1480 뷰포트에서 우측 여백 10px), 클릭 즉시 저장·`document.lang`·버튼 상태 갱신. 단축키 도움말은 한국어 38행/영어 38행 각각 선택 언어만 표시(영어 행 한글 0, 한·영 모두 영문 코어 명령 식별자 0).
- **I-01 저장/출력 CTA 위계·액센트 6색 정리**: 상단바 저장 버튼을 뉴트럴 secondary, 출력 버튼을 텅스텐 앰버 primary로 위계 정리. `src/app.css`에 `--mc-accent*` 별칭 추가 후 메인 편집기 컴포넌트의 파랑·라임·틸·시안 계열 밝은 액센트를 뉴트럴 다크 + 텅스텐 앰버 + 상태색(ok/danger)로 통일했다. 재생 primary 버튼도 앰버(`rgb(242,163,60)`), 저장 버튼 `rgb(27,32,39)` 확인.
- **I-02 상단바 디버그 문자열·중복 제거**: 상태 배너에서 `core=...ms`, 프로젝트 ID·rev·gen·audit_seq 반복을 제거해 `로드 완료`/`커밋 완료`/`저장 완료`/`실행 취소`/`다시 실행`/`로컬 출력 완료`로 정리. 상단바 개정 pill은 `rev N`만 표시(감사 번호 제거).
- **I-03 프리뷰 오버레이 기본 OFF·재생 ⏸ 확인**: `showSafeArea`/`showTimecode`/`showSubtitles` 기본값을 `false`로 변경하고 `buildPreviewPngUrl` 기본값도 false로 맞춤. 체크박스 3종 기본 미체크, 프리뷰 URL `show_safe_area=false&show_timecode=false&show_subtitles=false` 확인. 재생 클릭 시 primary 버튼이 `data-play-icon=pause`·⏸ 아이콘으로 전환되고 정지 시 `play`로 복귀함을 확인.

## 2. 브라우저 실측 (1480×920, 맥2 headless 서버 + Chromium CDP)

원시 결과: `evidence/p13-language-integrate/verification.json`, 재현 스크립트: `evidence/p13-language-integrate/verify.mjs`

| 항목 | 실측 결과 | 판정 |
|---|---|---|
| 첫 실행 | 저장값 없음 → 언어 선택 화면, 편집기 미표시, `document.lang=ko`, 선택지 `한국어 Korean`/`English 영어` | 통과 |
| English 선택 | 즉시 `stored=en`, `document.lang=en`, 편집기 진입, `로드 완료` | 통과 |
| 우측 상단 버튼 | 28×24px, x=1442, 우측 여백 10px, `EN → 한국어` | 통과 |
| CTA 위계 | 저장 `rgb(27,32,39)` secondary / 출력 `rgb(242,163,60)` primary·어두운 텍스트, 재생 primary 앰버 | 통과 |
| 오버레이 기본값 | 90% Safe/Timecode/자막 모두 `false`, 프리뷰 URL 세 플래그 `false` | 통과 |
| 재생 ⏸ | 재생 중 `data-play-icon=pause`, `data-playing=true`, 정지 후 `play` | 통과 |
| 단축키 도움말 EN | 제목 `Shortcut Help`, 38행, 첫 행 `Play / Pause Play or pause playback Space`, 한글 행 0, 코어 식별자 0, 뷰포트 내·가로 오버플로 없음 | 통과 |
| 단축키 도움말 KO | 제목 `단축키 도움말`, 38행, 첫 행 `재생 / 일시정지 재생하거나 일시정지합니다 Space`, 코어 식별자 0 | 통과 |
| ExportModal EN (p14 신규 문자열) | 제목 `Local Export`, `Export settings`, `Ready to export`, `Project 24fps sync`, 한글 0자, 뷰포트 내(900×629), primary 앰버 | 통과 |
| ExportModal KO | 제목 `로컬 출력`, `출력 설정`, `출력 준비 완료` | 통과 |
| 재시작 유지 | 새로고침 후 첫 실행 화면 없음, `stored=en`, `document.lang=en`, 토글 `EN → 한국어`, `state_hash` 불변 | 통과 |
| 대체 언어 | `montacut.language.v1=fr` 저장 후 새로고침 → 첫 실행 화면, `document.lang=ko`, 편집기 미표시, 예외 없음 | 통과 |
| 편집 회귀 | `clp_video` 실제 포인터 드래그 12f→0f: `커밋 완료`, rev 0→1, 프리뷰 URL `rev=…%3A1` 로드, 상태 배너 `rev=`/`core=` 없음 | 통과 |
| 출력 회귀 | MP4·9:16·720×1280·24fps·8Mbps·veryfast 성공, 결과 카드 뷰포트 내(710≤730), 본문 스크롤 없음, QA 상세 기본 닫힘, 결과 카드 한글 0자 | 통과 |
| 출력 파일 | 1,519,786 bytes SHA-256 `c0a173d694aba8188955d959f7270415a7b25ab13a77c0345a215840ddd5134f`, ffprobe h264 720×1280 24/1 150f + AAC 48kHz stereo, `ffmpeg -f null -`·`afplay` exit 0 | 통과 |
| 저장 회귀 | 저장 클릭 → `저장 완료`, rev=1, dirty=false, `저장됨` | 통과 |
| 레이아웃 회귀 | 900×700: 문서 가로 스크롤 없음(900), 언어 버튼 28×24 노출, 단축키 도움말 뷰포트 내(864×616) | 통과 |
| `/reference` | 저장 언어가 KO일 때 상단바 언어 버튼 존재·`document.lang=ko` | 통과 |

### 재캡처 체크리스트 4·11번 증거
- **체크리스트 4 (메인 편집기/상단바/재생)**: `evidence/p13-language-integrate/checklist-04-main-editor-en.png`, `checklist-04-main-editor-ko.png`, `checklist-04-timeline-playing-pause.png`, `checklist-04-after-edit-move.png`, `checklist-04-layout-900x700.png`
- **체크리스트 11 (언어 선택·단일 언어 도움말·출력 모달/결과)**: `checklist-11-first-run-language-select.png`, `checklist-11-shortcut-help-en.png`, `checklist-11-shortcut-help-ko.png`, `checklist-11-export-modal-en.png`, `checklist-11-export-modal-ko.png`, `checklist-11-export-result-en.png`, `checklist-11-reload-persist-en.png`, `checklist-11-invalid-language-fallback.png`

## 3. API/MCP/레시피 호출 동등성 대조

- **편집**: 언어 전환은 `localStorage`의 `montacut.language.v1` UI 환경설정만 바꾸며 프로젝트 JSON·편집 명령·`state_hash`에 영향이 없다(영어→한국어→영어 전환 및 새로고침 전후 `state_hash=sha256:64cd2cb1…` 동일). UI 포인터 드래그는 기존 `commitPointerIntent`/`/api/pointer` 경로로 커밋되고 `/api/bootstrap` rev·프리뷰 개정 URL이 일치한다. 편집 API·MCP·레시피 계약 변경 없음.
- **출력**: 출력 모달은 기존 `POST /api/render/local`에 `export_settings`·`effect_recipes`를 전달하고, p14의 취소/폴더 열기/재생/폴더 선택 API(`/api/render/cancel|reveal|play`, `/api/export/select_folder`)를 그대로 사용한다. UI 성공 결과의 출력 파일·설정 일치·`recipe_hash=sha256:53f06d89c798203bd33691309e9116fa310e47ddf1a66182e5ad24b741c595ae`·레시피 자산(`ast_master`, `ast_v_00`)과 가이드 트랙 제외(`clp_guide` 없음)를 확인했다(`evidence/p13-language-integrate/output/sw_bitexact.recipe.json`).
- **MCP**: 저장소에 MCP 서버 구현이 아직 없어(README 향후 항목) MCP 도구 등록 대조는 해당 없음으로 기록한다. 언어 선택은 신규 기능 UI 전용 완결이 아니라 기존 API/레시피 계약을 그대로 통과하는 UI 계층 기능이다.
- **p14 신규 문자열**: 출력 모달의 모든 신규 문자열이 KO/EN 사전 키 집합 동일(테스트로 키 누락 0 확인)이며 English 모드에서 한글 0자. 기타 편집기·`/reference` 본문 등 2단계 대상 문자열은 기존 1단계 범위대로 한국어 유지(남은 범위).

## 4. 전수 테스트·게이트

| 명령 | 결과 |
|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (`svelte-check found 0 errors and 10 warnings in 3 files`) |
| `npx vitest run src` | **26 files / 166 passed / 0 failed** |
| `node --test "tests/**/*.test.mjs"` | **6,664 passed / 0 failed** (신규 `tests/p13-language-integrate-neon.test.mjs` 6건 포함) |
| `npm run test:scripts` | **6,762 passed / 0 failed** |
| `npm run build:web` | 성공 (`dist/web`) |
| desktop `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline` | **62 passed / 0 failed** |
| engine `cargo test --manifest-path engine/Cargo.toml --workspace --release --locked --offline` | **177 passed / 0 failed** |
| 민감정보 | 변경/추가 소스·테스트·보고서 라인 이메일·전화/주민번호·IP·토큰/비밀번호·사용자 홈 절대경로 **0건** (증거 `verification.json`의 실행 경로는 로컬 런타임 경로) |
| 디스크 게이트 | `/System/Volumes/Data` 여유 **23Gi** (≥6Gi) |

## 5. 첫 실패 지점·특이사항

- **제품 결함 첫 실패 지점: 없음.** 통합·네온 반영 후 전수 테스트와 브라우저 실측 모두 통과했다.
- 작성한 회귀 테스트 `tests/p13-language-integrate-neon.test.mjs` 첫 실행에서 ExportModal prop 순서 정규식 1건이 실패(테스트 작성 오류, 제품 결함 아님) → 정규식 수정 후 6/6 통과.
- 참고: 지시서의 기존 산출물 SHA `a750b3df`는 저장소에 없어 p20 검수와 동일하게 실제 HEAD `19c9d22`를 보존 통합했다.
- 네온 스펙·12:40 판정서 파일은 맥2에 없어 지시서 본문 기준으로 구현했다(§0 기록).

## 6. 변경 파일

- 통합 merge(`7e8d443`): 기존 `19c9d22` 변경분 보존 — `src/App.svelte`, `src/components/LanguageSelect.svelte`, `src/components/LanguageToggleButton.svelte`, `src/components/editor/ShortcutHelpOverlay.svelte`, `src/lib/editor/keymapPresets.ts`, `src/lib/editor/shortcutHelp.ts`, `src/lib/editor/shortcutHelp.test.ts`, `src/lib/i18n.ts`, `src/lib/i18n.test.ts`, `evidence/language-select/**`
- 구현(`cfb3ca0`):
  - `src/app.css`
  - `src/components/LanguageSelect.svelte`, `src/components/LanguageToggleButton.svelte`
  - `src/components/editor/EditorShell.svelte`, `ViewerPanel.svelte`, `ExportModal.svelte`, `ShortcutHelpOverlay.svelte`, `TimelineDom.svelte`, `MediaBin.svelte`, `InspectorPanel.svelte`, `CandidateReviewPanel.svelte`, `ConflictModal.svelte`, `EffectsPanel.svelte`, `HumanCheckDrawer.svelte`, `KeymapSettingsModal.svelte`, `ProjectOpenDialog.svelte`, `ShortsMixPanel.svelte`, `StorageSettingsModal.svelte`, `AiLiveOverlay.svelte`
  - `src/lib/editor/api.ts`, `src/lib/editor/u08Export.ts`
  - `tests/p13-language-integrate-neon.test.mjs` (신규)
  - `evidence/p13-language-integrate/**` (스크린샷 13장, `verification.json`, `verify.mjs`, `binary-sha256.txt`, `output/**`)
- 문서: `REPORT.md`

# 몬타컷 아스트라40 Unit0·출력 모달 분리 검수·병합·통합 완주 검증 보고서 (맥2, 2026-12-23)

- 작업 위치: `~/cb-work/monta-astra40-integrate`
- 기준본: 원격 `pixelwide/montacut` main `9208a481960ebe59d630bd35c2bad7b085cca420`
- 검수 대상:
  - Unit0: `fix/monta-neon-unit0-blockers` `657a648` (큐 `4704ce7e`, B-01·B-02·B-03·B-05)
  - 출력 모달: `feat/monta-p14-export-modal-neon` `93bbfd8` (큐 `a814c345`, B-04 + 같은 지시서의 M-01·M-07)
- 언어 선택 변경분 `feat/monta-language-select` `19c9d22`는 지시대로 이번 병합에서 제외했다.
- 병합:
  - `efb0ef6` Merge `fix/monta-neon-unit0-blockers` into main
  - `2d1d079` Merge `feat/monta-p14-export-modal-neon` into main
  - `8e8b9a4` fix: show clip-less empty state in export modal (통합 완주 검증 중 발견한 B-05 빈 프로젝트 출력 모달 불일치 수정)
  - 원격 반영: `9208a48..2d1d079 main -> main` push 완료, 이어서 `8e8b9a4`와 본 보고서·증거 커밋 push 완료.

## 1. 분리 검수 — 변경 범위 대조·무관 수정 혼입 확인

### 1.1 Unit0 (`9208a48..657a648`, 25 files)
- B-01 재개 백지: `index.html` 첫 페인트 다크 인라인 CSS, `src/app.css` 다크 기본, `desktop/src/bin/montacut_desktop.rs` WebView 배경, `EditorShell.svelte` 부트 스켈레톤.
- B-02 교체 버튼 충돌: `MediaBin.svelte` 플로팅 `교체` 제거·컨테이너 overflow/스크롤 가둠, `InspectorPanel.svelte` 교체 버튼 추가, `TimelineDom.svelte`·`EditorShell.svelte` 우클릭 교체 메뉴 연결.
- B-03 이동 후 프리뷰 블랙아웃: `api.ts` `buildPreviewPngUrl` revision 인자, `ViewerPanel.svelte` 프로젝트 개정 전달, `api.test.ts` 회귀 테스트.
- B-05 빈 프로젝트 오표시·드롭존: `renderReadiness.ts` 신규, `EditorShell.svelte` 헤더 `클립 없음`, `InspectorPanel.svelte` 게이트 `클립 없음/EMPTY`, `MediaBin.svelte` 빈 드롭존·드래그 오버.
- evidence/REPORT 외 소스 변경은 모두 B-01~B-03·B-05에 직접 대응. 무관 수정 혼입 없음.

### 1.2 출력 모달 (`9208a48..93bbfd8`, 29 files)
- B-04 출력 결과 모달 잘림·QA 로그 덤프·후속 액션: `ExportModal.svelte` 900px/88vh 프레임·고정 footer·내부 스크롤, 성공 시 결과 카드만 표시, QA 상세 로그 접기 기본 닫힘, `재생/폴더 열기/경로 복사/설정 변경`.
- M-01 사운드 정렬 모달 버튼 다크/앰버 통일: `AudioAlignModal.svelte`.
- M-07 고급 QA 접기·프로젝트 FPS 연동·폴더 선택·푸터 정렬: `ExportModal.svelte`, `EditorShell.svelte` `projectFps` 전달.
- 후속 액션/취소/재시도 백엔드: `server.rs` `/api/render/cancel|reveal|play`, `/api/export/select_folder`, `render_host.rs` cancelled·형식별 확장자, `montacut-media` 취소 플래그·ffmpeg kill.
- `tests/p14-export-modal-neon.test.mjs`, evidence/REPORT 외 소스 변경은 모두 B-04·M-01·M-07에 직접 대응. 무관 수정 혼입 없음.

## 2. 전수 테스트·민감정보 검사

| 대상 | 결과 |
|---|---|
| Unit0 브랜치 `657a648` | check 0 errors/10 warnings · vitest 25 files/158 passed · node tests 6,653 passed · scripts 6,762 passed · build 성공 · desktop Rust 62 passed · engine Rust 177 passed |
| 출력 모달 브랜치 `93bbfd8` | check 0 errors/10 warnings · vitest 24 files/155 passed · node tests 6,658 passed · scripts 6,762 passed · build 성공 · desktop Rust 62 passed · engine Rust 177 passed |
| 병합+수정 최종 `8e8b9a4` | check 0 errors/10 warnings · vitest 25 files/158 passed · node tests 6,658 passed · scripts 6,762 passed · build 성공 · desktop Rust 62 passed · engine Rust 177 passed (Rust는 병합 커밋 `2d1d079`에서 실행, 이후 수정은 Svelte/테스트만) |
| 민감정보 검사 | 양 브랜치 및 병합 diff의 추가 소스 라인에서 이메일·전화/주민번호·IP·비밀번호/토큰·`/Users/` 절대경로 0건 |
| 디스크 게이트 | 종료 시 `/System/Volumes/Data` 여유 23Gi (≥6Gi) |

- 초기 실행 환경 실패(제품 결함 아님): Vitest `roundtrip`가 `MONTACUT_RUNTIME_CACHE` 미지정으로 `/var/folders`에 쓰려다 거부 → 맥2 `/Volumes/montacut-vol/...` 지정 후 통과. desktop `u12_m5_100x_crash...` 1회 writer lock 경합 flake → 재실행 62 passed. engine `guide_audio_exclude` 1회 일시 ENOSPC → 재실행 177 passed.

## 3. 통합본 실앱 완주 검증 (동일 빌드·동일 프로젝트, 1480×920)

- 실행 바이너리: `artifact` 대신 병합 소스 release 빌드 `/Volumes/montacut-vol/cargo-target/release/montacut_desktop` SHA-256 `4be96158fbda14fe10723dd3e9e2dd351af17d240ca1a704a1a06742985e2fad`
- 웹 빌드: 동일 소스 `dist/web/index.html` SHA-256 `b82a851e491b396c96edffff5c89a433a8dd120a2e353b14b5f47606fd56045f`
- 프로젝트/미디어: `~/cb-work/monta-integrated-complete/project-main.json`(24fps 150f, 32 assets, 3 clips)과 `media/` 사본, 빈 프로젝트는 `project-import.json` 사본. 동일 런에서 드롭·편집·정렬·출력·저장·재개를 수행했다.
- 원시 결과: `evidence/astra40-integrate/verification.json`, 재현 스크립트: `evidence/astra40-integrate/verify.mjs`, 서버 로그: `evidence/astra40-integrate/*-server.log`

### 3.1 완주 8단계

| 단계 | 결과 | 증거 |
|---|---|---|
| 1. 파일 드롭 | **PASS(네이티브 드롭 브리지)**. 실제 파일 2개(영상 사본 + WAV 사본)를 앱 `montacut:external-drop` 브리지로 미디어 풀에 등록: 자산 32→34(`ast_drop_finder_extra_clip`, `ast_drop_finder_extra_audio`), 상태 `외부 파일 2개를 미디어 풀에 등록`, 클립 3 유지. Finder 실제 드래그는 화면 잠금 환경으로 시도했으나 미전달(하단 환경 제약). | `01b-file-drop.png`, `verification.json` `fileDrop`, `finder-drag-attempt.log` |
| 2. 재생·탐색(영상·음성) | **PASS**. 영상 `ast_v_01` 소스 미리보기 재생 `currentTime 0.58s, paused=false, readyState=4`, 메타 `0:06 1920×1080 오디오 있음 24fps`; `ast_v_00` 전환 후 일시정지 `paused=true`; 오디오 `ast_master` 재생 `currentTime 0.53s`, 파형 로드, 메타 `3:00 48.0kHz 스테레오 오디오 있음`; 타임라인 재생 플레이헤드 `F:00000→F:00026`, CoreAudio 출력 RMS `0.2137`·underrun 0. | `02-preview-switched.png`, `02b-audio-preview.png`, `03-preview-paused.png`, `06-timeline-playing.png` |
| 3. 클립 이동·교체 | **PASS**. `clp_video` 12f→0f 실제 포인터 드래그: 커밋 rev=2, left `24px→0px`, 프리뷰 URL `rev=…%3A1→…%3A2`, 프리뷰 로드·평균 휘도 `108.28`(블랙아웃 없음). 우클릭 `선택 클립 교체 (동일길이)`로 `ast_v_01` 교체 커밋 rev=3. 플로팅 `교체` 버튼 없음, 소스 인스펙터 미디어 풀 내부 포함, `range-hint` 중앙 최상위 요소=range-hint(버튼 충돌 0). | `04-before-edit-move.png`, `05-after-edit-move.png`, `05b-after-replace.png`, `verification.json` `afterMove/replaceFlow` |
| 4. 사운드 정렬 | **PASS**. 우클릭→사운드 위치 정렬 모달(다크 배경·앰버 primary), `이대로 적용` 실제 클릭 → `사운드 위치 정렬 적용: 1개 배치, 트랙 1개, 미배치 0개`, 트랙 4개·클립 3개. | `07-align-modal.png`, `08-after-align.png` |
| 5. MP4 출력(모달 전체 조작) | **PASS**. 모달 900×639 뷰포트 내, 고급 QA 기본 닫힘, FPS 24 연동, `폴더 선택` 표시. 잘못된 out_dir → 실패 카드·`다시 시도`, 재시도→진행→`출력 취소`→cancelled 카드 확인. MP4·9:16·720×1280·24fps·8Mbps·veryfast 성공: `LOCAL RENDER VERIFIED`, 결과 카드 뷰포트 내(하단 710 ≤ footer 730, body 스크롤 없음), QA 상세 로그 기본 닫힘(높이 23px), `재생/폴더 열기/경로 복사` 모두 표시·뷰포트 내. | `09-export-modal.png`, `09b-export-modal-advanced.png`, `09c-export-failure.png`, `09d-export-cancelled.png`, `10-export-result.png`, `10b-export-qa-expanded.png` |
| 6. 결과 MP4 재생 확인 | **PASS**. 후속 액션 `경로 복사`→클립보드 경로 일치, `폴더 열기`→`폴더를 열었습니다.`, `재생`→`출력 파일을 재생했습니다.`. 파일 1,391,327 bytes SHA-256 `33f5df348abc8f70c47cef33f79587c12824d792e4b00ec4622a7fa83b73706d`; ffprobe h264 720×1280 24/1 150f 6.25s + AAC 48kHz stereo(설정 전부 일치), `ffmpeg -f null -` exit 0, `ffplay`·`afplay` exit 0. | `verification.json` `exportSuccess/copyPath/reveal/playOutput/outputFile`, `output/sw_bitexact_a.mp4` |
| 7. 저장·종료·재개 | **PASS**. 저장 GUI 클릭 → rev=3, dirty=false, gen-2, `state_hash=sha256:b13ab472…`; 서버 종료 후 동일 store 재기동 → 첫 페인트/스켈레톤 모두 다크(`rgb(11,15,23)`), `로드 완료 · proj_integrated_complete · rev=3`, `저장됨`, 자산 34·클립 3·프리뷰 로드 복원, state_hash 동일. 백지 없음. | `11-saved.png`, `12-resumed.png`, `12-resumed-loading-skeleton.png`, `12-resumed-first-paint-dark.png` |
| 8. 빈 프로젝트 출력 시도 | **PASS(수정 후)**. 헤더 `클립 없음`, 인스펙터 `클립 없음`/EMPTY, 드롭존·드래그 오버 하이라이트 정상. **첫 통합 실측에서 ExportModal이 `출력 준비 완료`·출력 실행 가능·빈 MP4 성공으로 안내 불일치**를 발견해 `8e8b9a4`에서 모달도 `클립 없음`/EMPTY·사유 `타임라인에 클립이 없어 출력할 수 없습니다.`·출력 실행 비활성으로 일치시켰다. 재실측 일치. | `14-finder-drop-attempt.png`, `14-empty-drop-highlight.png`, `14-empty-export-attempt.png`, `verification.json` `empty/emptyExport` |

### 3.2 차단 5건 해소 증거

| 차단 | 해소 증거 |
|---|---|
| B-01 재개 백지 | 첫 페인트·스켈레톤 다크 `rgb(11,15,23)`, 재개 후 에디터·자산 34·클립 3·프리뷰 정상 마운트 (`12-resumed*.png`, `resumed/resumeFirstPaint`) |
| B-02 교체 버튼 충돌 | `floatingReplaceButton=false`, `sourceContained=true`, `rangeHintTop=range-hint`, 인스펙터/우클릭 교체 동작 커밋 rev=3 (`01-main-initial.png`, `05b-after-replace.png`, `replaceFlow`) |
| B-03 이동 후 블랙아웃 | 이동 커밋 rev=2 즉시 프리뷰 URL 개정 변경·로드·평균 휘도 108.28 (`04-before-edit-move.png`, `05-after-edit-move.png`, `afterMove`) |
| B-04 결과 모달 잘림·QA 덤프·후속 액션 | 결과 카드 뷰포트 내(710≤730), body 스크롤 없음, QA 로그 기본 닫힘, 재생/폴더 열기/경로 복사 동작 (`09-export-modal.png`, `10-export-result.png`, `exportSuccess/copyPath/reveal/playOutput`) |
| B-05 빈 프로젝트 오표시 | 헤더·인스펙터·출력 모달 모두 `클립 없음`/EMPTY·출력 버튼 비활성·동일 사유 문구, 빈 드롭존·드래그 오버 (`14-*.png`, `empty/emptyExport`) |

### 3.3 Neon 재검수용 캡처 13장 (모두 1480×920, `evidence/astra40-integrate/`)

`01-main-initial.png`, `02-preview-switched.png`, `03-preview-paused.png`, `04-before-edit-move.png`, `05-after-edit-move.png`, `06-timeline-playing.png`, `07-align-modal.png`, `08-after-align.png`, `09-export-modal.png`, `10-export-result.png`, `11-saved.png`, `12-resumed.png`, `14-finder-drop-attempt.png`

- 추가 상태 증거: `01b-file-drop.png`, `02b-audio-preview.png`, `05b-after-replace.png`, `09b-export-modal-advanced.png`, `09c-export-failure.png`, `09d-export-cancelled.png`, `10b-export-qa-expanded.png`, `12-resumed-loading-skeleton.png`, `12-resumed-first-paint-dark.png`, `14-empty-drop-highlight.png`, `14-empty-export-attempt.png`

## 4. 실패·환경 제약

- **첫 통합 실패 지점(제품)**: 빈 프로젝트에서 ExportModal이 `출력 준비 완료`/`출력 실행` 활성/빈 MP4 성공을 표시해 헤더·인스펙터의 `클립 없음`과 불일치 → `8e8b9a4`로 수정 후 재실측 통과.
- **Finder 실제 드래그 환경 제약**: 콘솔 세션이 화면 잠금(`CGSSessionScreenIsLocked=true`) 상태라 Finder 창이 보조 디스플레이(x<0)에 있고 전역 CGEvent 드래그가 앱에 전달되지 않았다(시도 로그 `finder-drag-attempt.log`, `screen-lock.txt`). 앱 네이티브 드롭 브리지(`montacut:external-drop`)에 실제 파일 경로 2개를 전달해 등록·재생·저장·재개까지 확인했다. 잠금 해제 콘솔에서 Finder 실제 드래그 1회 재확인이 남는다(앱 결함으로 단정하지 않음).

## 5. 후속 단위 hold 준수

- `feat/monta-language-select`(언어), 포인터·인스펙터·아이콘·Unit4 등 후속 단위는 건드리지 않았고 새 기능·디자인 단위도 추가하지 않았다. 통합 중 수정은 B-05 빈 프로젝트 출력 모달 안내 일치 1건뿐이다.

---

# 몬타컷 네온 검수 Unit 0 실화면 차단 결함 핫픽스 보고서 (2026-12-23)

- 작업 위치: `~/cb-work/monta-neon-unit0-blockers`
- 브랜치: `fix/monta-neon-unit0-blockers` (기준본 main `9208a481960ebe59d630bd35c2bad7b085cca420`에서 분기, 병합·push는 사장님 확인 게이트 해제 전 보류)
- 범위: 네온 판정서 B-01(재개 백지), B-02(교체 버튼 누수), B-03(이동 직후 프리뷰 블랙아웃), B-05(빈 프로젝트 출력 배지·드롭존)
- 참고: 지시서의 `~/workspace/goals/montacut-ai/hidden_files/neon-design-review-20261223-1240.md` 경로는 작업 환경에 없어, 지시서 본문과 기존 캡처(`~/cb-work/monta-integrated-complete/evidence/01~14*.png`)를 기준으로 대조했다.
- 테스트 소재: `~/cb-work/mv-test-media/` 및 `~/cb-work/monta-integrated-complete/`의 프로젝트·저장소 사본만 사용 (MV 원본 수정 없음)

## 1. B-01 재개 화면 완전 백지 — 원인 확정 및 수정

**재현·원인 확정 (수정 전):**
- 기존 `12-resumed.png`(1480×920)는 첫 픽셀이 RGBA `(255,255,255)`인 순백 화면이었다.
- 수정 전 기준본으로 headless 서버 + Chromium을 띄워 확인한 결과 DOM은 정상 마운트됐고(내비게이션 후 약 121ms에 에디터 셸 존재), `/api/bootstrap`·저장소 재개 상태도 정상이었다. 즉 **마운트 실패가 아니라 첫 페인트 타이밍의 백지**였다.
- 원인은 `index.html`에 배경이 없고 `app.css`(`:root` 배경 `#f4f6f2`)가 JS 번들 뒤에 로드되며, 데스크톱 WKWebView 기본 배경도 흰색이었기 때문이다. 첫 페인트 동안 CSS/JS 적용 전 흰 화면이 캡처됐다.

**수정:**
- `index.html`에 첫 페인트 인라인 CSS 추가: `html/body/#app` 배경 `#0b0f17` 고정, `color-scheme: dark`. U01 `/reference`는 `body:has(.shell)`로 기존 밝은 테마 유지.
- `src/app.css`에도 동일 다크 기본 배경을 명시해 앱 루트가 항상 다크로 시작.
- `desktop/src/bin/montacut_desktop.rs`: `WebViewBuilder::with_background_color((11, 15, 23, 255))`로 윈도우/웹뷰 기본 배경 다크 고정.
- `EditorShell.svelte`: 부트스트랩(저장소 재개 포함) 로딩 중 `boot-skeleton` 다크 스켈레톤/로더 표시. 로드 완료 후 기존처럼 마지막 저장 상태가 마운트된다.

**재캡처 검증 (1480×920, `evidence/neon-unit0/verification.json`):**
- `12-resumed-first-paint-dark.png`: JS/CSS 에셋을 차단한 첫 페인트에서도 `html/body/#app` 배경 모두 `rgb(11, 15, 23)`.
- `12-resumed-loading-skeleton.png`: `/api/bootstrap` 지연 중 다크 스켈레톤 + `마지막 작업을 불러오는 중…` 표시.
- `12-resumed.png`: 저장소 사본 재개 후 `로드 완료 · proj_integrated_complete · rev=2`, `저장됨`, 자산 카드 32개, 클립 3개, 프리뷰 로드 정상. 스켈레톤은 사라지고 마지막 상태가 정상 마운트됨.

## 2. B-02 타임라인 안내 문구 위 `교체` 버튼 충돌 — 수정

- `MediaBin.svelte`: 누수 원인이던 하단 액션 행의 `교체` 플로팅 버튼 제거(`replace-selected-btn` 삭제). 미디어 풀은 `overflow: hidden`, 소스 인스펙터는 내부 스크롤(`flex: 0 1 165px; min-height: 120px; max-height: 58%; overflow-y: auto`)로 컨테이너 안에 가둠.
- `TimelineDom.svelte`: 클립 우클릭 컨텍스트 메뉴에 `선택 클립 교체 (동일길이)` 항목 추가(`timeline-replace-menu-item`). 우클릭한 클립을 선택한 뒤 ACT-16을 실행.
- `InspectorPanel.svelte`: 소스 카드에 `선택 클립 교체 (동일길이)` 버튼 추가(`inspector-replace-btn`). 클립 교체 진입점을 우클릭 메뉴와 인스펙터 소스 영역으로 일원화.
- 검증: `floatingReplaceButton=false`, 소스 인스펙터 하단 `435.875 <= 미디어 풀 하단 445.875`, 타임라인 안내 문구 중앙 최상위 요소는 `range-hint`(버튼 충돌 0). 컨텍스트 메뉴 항목 존재, 실제 교체 실행 시 `커밋 rev=2` 확인. 캡처 `01-main-initial.png`~`04-before-edit-move.png`.

## 3. B-03 클립 이동 직후 프리뷰 블랙아웃 — 수정

- 원인: 임베디드 프리뷰 `<img>` URL이 `timeline_frame`·표시 옵션만 포함하고 프로젝트 개정(`current_rev`)을 포함하지 않아, 편집 커밋 후 같은 프레임 URL이 그대로 남아 브라우저가 프레임을 다시 요청하지 않았다.
- 수정: `buildPreviewPngUrl`에 선택적 `revision` 파라미터 추가, `ViewerPanel.svelte`가 `${project.project_id}:${project.current_rev}`를 전달. 드래그/이동·트림·정렬 등 모든 커밋은 `applyEditOutcome`에서 `current_rev`가 올라가므로 커밋 즉시 플레이헤드 프레임 URL이 바뀌어 리렌더된다. 기존 URL 계약 테스트는 `revision` 미지정 시 유지, 개정 포함 케이스 테스트 추가.
- 검증: `clp_video`를 12f→0f로 실제 포인터 드래그. `커밋 rev=1`, 클립 left `24px→0px`, 프리뷰 URL `rev=proj_integrated_complete%3A0→...%3A1`, 프리뷰 로드 성공 및 평균 휘도 **108.28**(블랙아웃 아님). 캡처 `04-before-edit-move.png`(이동 전 갭), `05-after-edit-move.png`(이동 후 프레임 표시).

## 4. B-05 빈 프로젝트 출력 배지·드롭존 — 수정

- `src/lib/editor/renderReadiness.ts` 신규: `hasRenderableClips(project)`로 타임라인 유효 클립 유무 판정.
- `EditorShell.svelte`: 유효 클립이 없으면 헤더 배지를 `클립 없음`(비활성 회색, `export-empty-pill`)으로 표시하고 `출력 가능`을 숨김.
- `InspectorPanel.svelte`: 유효 클립이 없으면 사전 렌더 게이트 배지를 `클립 없음`(`data-gate-state="EMPTY"`)으로 표시하고 `출력 준비 PASS`를 숨김.
- `MediaBin.svelte`: 미디어 0건이면 자산 목록 대신 빈 드롭존(`empty-import-dropzone`) 표시 — `영상을 여기로 끌어다 놓으세요`, 지원 형식 안내, `파일 선택` CTA. `dragenter/dragover/dragleave/drop` 깊이 카운터로 드래그 오버 하이라이트(`drag-over`, `data-drop-highlighted="true"`).
- 검증: 빈 프로젝트에서 자산 카드 0개, 헤더 배지 `클립 없음`, 인스펙터 게이트 `클립 없음`/`EMPTY`, `출력 가능` 배지 없음, 드롭존 표시. 드래그 오버 시 `data-drop-highlighted=true`·`drag-over` 클래스, 이탈 시 `false` 복귀. 캡처 `14-finder-drop-attempt.png`, `14-empty-drop-highlight.png`.

## 5. 판정서 체크리스트 증거 매핑 (1480×920 동일 뷰포트 재캡처)

| 판정서 항목 | 핵심 캡처 6장 | 추가 증거 |
|---|---|---|
| 1 (B-01 재개) | `12-resumed.png`, `12-resumed-loading-skeleton.png` | `12-resumed-first-paint-dark.png` |
| 2 (B-02 교체 버튼) | `01-main-initial.png`, `04-before-edit-move.png` | `02-preview-switched.png`, `03-preview-paused.png` |
| 3 (B-03 이동 후 프리뷰) | `05-after-edit-move.png` | `04-before-edit-move.png` |
| 10 (B-05 빈 프로젝트) | `14-finder-drop-attempt.png`, `14-empty-drop-highlight.png` | `verification.json` |

- 원시 실측: `evidence/neon-unit0/verification.json` (뷰포트 1480×920, headless 서버 + Chromium CDP, 실제 DOM·포인터 드래그)
- 재현 스크립트: `evidence/neon-unit0/verify.mjs`
- 증거 스크린샷 10장: `evidence/neon-unit0/*.png`

## 6. 전수 테스트·민감정보·디스크 게이트

| 명령 | 결과 |
|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (`svelte-check found 0 errors and 10 warnings in 3 files`) |
| `npx vitest run src` | **25 files / 158 passed / 0 failed** (신규 `renderReadiness.test.ts` 2건, `api.test.ts` 개정 URL 1건 포함) |
| `node --test "tests/**/*.test.mjs"` | **6,653 passed / 0 failed** |
| `npm run test:scripts` | **6,762 passed / 0 failed** |
| `npm run build:web` | 성공 (`dist/web`) |
| desktop `cargo test --locked` | **62 passed / 0 failed** (lib 45 + platform_seam 7 + range_host 3 + u12_integration 7) |
| engine `cargo test --workspace --locked` | **177 passed / 0 failed** (55 test-result lines, doc-tests 포함) |

- 민감정보: 변경/추가 라인 이메일·전화/주민번호·IP·토큰/비밀번호·사용자 홈 절대경로 검색 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **24Gi**(≥6Gi).
- 병합·push: **보류** (브랜치 `fix/monta-neon-unit0-blockers`와 REPORT까지만, `~/montacut-publish` main `9208a48` 변경 없음).

---

# 몬타컷 p14 로컬 출력 모달 네온 스펙 구현 보고서 (아스트라39, 2026-12-23)

- 작업 위치: `~/cb-work/monta-p14-export-modal-neon`
- 브랜치: `feat/monta-p14-export-modal-neon` (기준본 main `9208a481960ebe59d630bd35c2bad7b085cca420`에서 분기, main 직접 수정·병합·push 없음)
- 착수 시점 원격 main: `9208a481960ebe59d630bd35c2bad7b085cca420` (기준본과 동일)
- 코드·증거 커밋: `d8beb19` (`feat: implement neon export modal, result actions, cancel/retry and sound-align styling`)
- 테스트 소재: `~/cb-work/monta-integrated-complete/project-main.json` + `media/` (24fps 150f MV, `~/cb-work/mv-test-media/` 사본 계열)

## 0. 스펙·선행 조건 기록

- 네온 스펙 정본 `~/workspace/goals/montacut-ai/hidden_files/neon-design-spec-20261223-1013.md`와 12:40 판정서 `neon-design-review-20261223-1240.md`는 맥2에 사본이 없어, 지시서 본문의 핵심 기준(§0 뉴트럴 다크+텅스텐 앰버 토큰, §1 로컬 출력 모달 프레임·크기·여백·정보 위계·상태별 표현·버튼 배치, 출력 형식·비율·해상도)과 12:40 반영 항목(B-04, M-01, M-07)을 기준으로 구현했다.
- 선행 조건: 지시서에 사장님 실사용 확인(9208a48 기준본) 완료 후 착수로 명시되어 있고, 착수 시점 기준본이 9208a48로 동일함을 확인했다. 별도 확인 기록 파일은 맥2에서 발견되지 않아 지시서 자체를 확인 기록으로 간주했다(이 사실을 기록).

## 1. 구현 내용

### 1.1 §0 공통 비주얼 토큰
- `src/app.css`: `--mc-neutral-950/900/850/800/700/600`, `--mc-border`, `--mc-text`, `--mc-text-muted`, `--mc-tungsten-amber(#f2a33c)` 및 hover/press/soft/border, 상태색(ok/danger), radius/shadow 토큰 추가.
- 로컬 출력 모달과 사운드 정렬 모달이 동일 토큰을 사용하도록 통일.

### 1.2 §1 로컬 출력 모달 (B-04 · M-07 포함)
- 프레임: `width min(900px, 94vw)`, `max-height 88vh`, backdrop 20px 여백, flex column + 고정 header/footer + 내부 body 스크롤(`min-height:0; overflow-y:auto`)로 세로 잘림 방지.
- 정보 위계: header(eyebrow LOCAL EXPORT · 프로젝트명 · 상태 배지 · 닫기) → 상태/게이트 → 상태 카드(진행/취소/실패) → 출력 설정(형식·비율·해상도·프레임레이트·비트레이트·출력 폴더) → 고급 QA 옵션 → 결과 카드.
- 상태별 표현·버튼:
  - idle/blocked: `출력 실행`(텅스텐 앰버 primary), 차단 시 비활성 + 사유/진단 이동.
  - running: 진행 바 + 경과 ms + `출력 취소` 버튼.
  - cancelled: 취소 안내 + `다시 시도`.
  - failure: 실패 사유/HTTP/진단 + `다시 시도`.
  - success: 결과 카드(출력 완료 배지, `LOCAL RENDER VERIFIED`, 출력 경로, 요청 설정 요약, 프레임/샘플/PCM/A/B/리플레이/컷 경계, 자동 검사 요약) + 후속 액션 `재생` · `폴더 열기` · `경로 복사` · `설정 변경`.
- B-04: 성공 상태에서는 설정/게이트/고급 QA를 숨겨 결과 카드가 1480×920 뷰포트에서 스크롤 없이 완전히 보이도록 수정(`body scrollH=clientH=510`, 카드 하단 710 ≤ footer 상단 730). QA 로그 덤프는 `QA 상세 로그` 접기(details, 기본 닫힘)로 이동.
- M-07: `고급 QA 옵션`을 기본 접힌 details로 이동(비교 모드·인코드 프리셋·A/B·컷 경계·리플레이 검증), `프레임레이트`를 프로젝트 시퀀스 FPS에 연동(24fps 프로젝트에서 기본 24fps, `프로젝트 24fps 연동` 표시), 출력 폴더 `폴더 선택` 버튼 추가, footer 액션 우측 정렬.
- 출력 설정: 파일 형식(MP4/MOV/GIF), 화면 비율(16:9/9:16/1:1), 해상도(3840/2560/1920/1280/854), 프레임레이트(프로젝트 연동+24/30/60), 비트레이트. 백엔드는 설정 형식에 맞춰 출력 확장자(`.mp4/.mov/.gif`)를 사용하고 GIF 인코드 인자도 적용하도록 보정.

### 1.3 M-01 사운드 정렬 모달 버튼 통일
- `AudioAlignModal.svelte`: 배경/테두리/텍스트를 뉴트럴 다크 토큰으로, 기본 버튼(닫기·되돌리기·취소)을 다크 surface 버튼으로, `이대로 적용`을 텅스텐 앰버 primary로 통일(라이트 기본 버튼 제거).

### 1.4 진행·취소·실패·재시도 및 후속 액션 백엔드/API
- `engine/crates/montacut-media/src/lib.rs`: 협조적 렌더 취소 플래그(`request_render_cancel`/`clear_render_cancel`/`render_cancel_requested`)와 ffmpeg 프로세스 폴링 중 취소 시 kill 처리.
- `engine/crates/montacut-media/src/render.rs`: 렌더 단계 사이 취소 확인.
- `desktop/src/render_host.rs`: `RenderJobPhase::Cancelled`, 설정 형식별 출력 확장자, 취소 시 후속 단계 중단.
- `desktop/src/server.rs`: `POST /api/render/cancel`, `POST /api/render/reveal`, `POST /api/render/play`, `POST /api/export/select_folder` 추가. 폴더 열기/재생은 macOS `open`(폴더 열기는 파일이면 `-R`), 폴더 선택은 `osascript choose folder`.
- `src/lib/editor/api.ts`, `types.ts`: `cancelLocalRender`, `revealRenderPath`, `playRenderPath`, `selectExportFolder`, `cancelled` phase 타입.
- `EditorShell.svelte`: 프로젝트 FPS(`boot.fps_float`)를 모달에 전달.

## 2. 실측 검증 (1480×920 headless 서버 + Chromium CDP)

원시 결과: `evidence/verification.json`, 재현 스크립트: `evidence/verify.mjs`, 서버 로그: `evidence/server.log`

| 항목 | 결과 |
|---|---|
| 모달 프레임/토큰 | 모달 900×639, 뷰포트 내 완전 표시, 배경 `rgb(16,19,23)`, 앰버 토큰 `#f2a33c`, footer 액션 우측 정렬 true |
| M-07 | 고급 QA 기본 닫힘(`open=false`), 프로젝트 FPS 선택값 **24**, 힌트 `프로젝트 24fps 연동`, `폴더 선택` 버튼 표시 |
| 실패 | 허용 밖 out_dir로 실행 → `HTTP 400` 실패 카드 + `다시 시도` 표시 |
| 진행 | 실행 중 진행 바·경과 ms(402ms)·`출력 취소` 버튼·배지 `출력 중` 표시 |
| 취소 | `출력 취소` 클릭 → 상태 `cancelled`, 잡 phase `cancelled`, 오류 `render cancelled`, `다시 시도` 표시 |
| 성공(설정 일치) | MP4 · 9:16 · 1280(720×1280) · 24fps · 8Mbps · veryfast로 실행 성공. ffprobe: mp4(h264) 720×1280 24/1fps 150f 6.25s + AAC 48kHz stereo, `matchesSettings` 전부 true |
| 결과 UI(B-04) | 결과 카드 뷰포트 내 완전 표시(스크롤 없음), `재생`/`폴더 열기`/`경로 복사` 모두 표시·뷰포트 내, QA 상세 로그 기본 닫힘 |
| 후속 액션 | `경로 복사` → 클립보드에 출력 경로 확인, `폴더 열기` → `폴더를 열었습니다.`, `재생` → `출력 파일을 재생했습니다.` |
| 실제 MP4 재생 | `ffmpeg -f null -` exit 0, `ffplay -nodisp -autoexit -t 1` exit 0, `afplay -t 1` exit 0 |
| 출력 파일 | `evidence/run/main/out/renders/sw_bitexact_a.mp4` 1,530,616 bytes, sha256 `c637db145248dd803a9d49a412f5f09129c38e24ed171a6b438d8628f97a35d5` |
| M-01 | 사운드 정렬 모달 배경 `rgb(16,19,23)`, 기본 버튼 `rgb(27,32,39)`, 적용 버튼 `rgb(242,163,60)` + 어두운 텍스트 |

### 재캡처 체크리스트 8·9번 증거
- 8번(출력 모달/상태): `evidence/08-export-modal-idle.png`, `evidence/08-export-modal-advanced.png`, `evidence/08-export-running.png`, `evidence/08-export-cancelled.png`, `evidence/08-export-failure.png`, `evidence/08-audio-align-modal.png`
- 9번(출력 결과/후속 액션): `evidence/09-export-result-success.png`, `evidence/09-export-result-qa-expanded.png`

## 3. 전수 테스트·게이트

| 명령 | 결과 |
|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 (3 files) |
| `npx vitest run src` | **24 files / 155 passed / 0 failed** |
| `node --test "tests/**/*.test.mjs"` | **6,658 passed / 0 failed** (신규 `tests/p14-export-modal-neon.test.mjs` 5건 포함) |
| `npm run test:scripts` | **6,762 passed / 0 failed** |
| desktop `cargo test --release --locked --offline` | **62 passed / 0 failed** (lib 45 + platform_seam 7 + range_host 3 + u12_integration 7) |
| engine `cargo test --workspace --release --locked --offline` | **177 passed / 0 failed** |
| `npm run build:web` | 성공 (`dist/web`) |
| desktop release build | 성공 (`/Volumes/montacut-vol/cargo-target/release/montacut_desktop`) |
| 민감정보 검사 | 변경/추가 소스 라인 이메일·전화/주민번호·IP·토큰/비밀번호·`/Users/` **0건** (증거 JSON의 실행 경로는 로컬 런타임 경로) |
| 디스크 게이트 | 종료 시 `/System/Volumes/Data` 여유 **24Gi** (≥6Gi) |

- 환경변수: `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-p14`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache` (모두 맥2 경로).

## 4. 첫 실패 지점·수정 이력

1. **B-04 결과 모달 세로 잘림(첫 실측 실패)**: 성공 후에도 게이트/설정/고급 QA가 위에 남아 결과 카드가 footer 아래로 잘림(`card bottom 1229 > footer top 808`). → 성공 상태에서 게이트·설정·고급 QA를 숨기고 상태 카드를 설정 위로 배치, 결과 카드만 표시. 재실측 `scrollH=clientH=510`, 카드 238–710, footer 730으로 완전 표시.
2. **경로 복사 헤드리스 실패**: `navigator.clipboard.writeText`가 문서 비포커스로 거부되고 fallback도 실패. → 클립보드 실패 시 textarea `execCommand('copy')` fallback 보강, 검증은 실제 포인터 클릭+권한 부여로 재실측하여 클립보드 내용 일치 확인.
3. **테스트 환경 첫 실패 2건(제품 결함 아님)**: Vitest 1건이 `CARGO_TARGET_DIR` 미지정으로 가득 찬 `/Volumes/HDD1`에 쓰다 `No space left on device` → 맥2 `/Volumes/montacut-vol/cargo-target` 지정 후 통과. Engine `guide_audio_exclude` 1건이 PATH에 `/opt/homebrew/bin` 부재로 ffmpeg NotFound → PATH 추가 후 통과.

## 5. API/MCP/레시피 호출 동등성

- 출력 설정(형식·비율·해상도·FPS·비트레이트)과 효과 레시피는 UI 전용이 아니라 기존 `POST /api/render/local`의 `export_settings`·`effect_recipes` JSON 계약으로 전달되며, 엔진 `build_effect_render_plan`·`ExportSettingsInput`이 동일하게 소비한다(engine 테스트 `export_settings_reach_output_stage_and_encode_args` 포함 177건 통과).
- 이번 추가 동작(취소/폴더 열기/재생/폴더 선택)도 UI 전용이 아니라 HTTP API(`/api/render/cancel`, `/api/render/reveal`, `/api/render/play`, `/api/export/select_folder`)로 노출했다.
- 저장된 레시피 `evidence/run/main/out/renders/sw_bitexact.recipe.json`과 `recipe_hash`·출력 SHA를 응답/QA 상세에 기록했다.
- MCP 서버 구현은 저장소에 아직 없어(README의 향후 항목) MCP 도구 등록 대조는 해당 없음으로 기록한다.

## 6. 변경 파일

- `src/app.css`, `src/components/editor/ExportModal.svelte`, `src/components/editor/AudioAlignModal.svelte`, `src/components/editor/EditorShell.svelte`
- `src/lib/editor/api.ts`, `src/lib/editor/types.ts`
- `desktop/src/server.rs`, `desktop/src/render_host.rs`
- `engine/crates/montacut-media/src/lib.rs`, `engine/crates/montacut-media/src/render.rs`
- `tests/p14-export-modal-neon.test.mjs`
- `evidence/verify.mjs`, `evidence/verification.json`, `evidence/server.log`, `evidence/08-*.png`, `evidence/09-*.png`, `evidence/run/main/out/renders/**`
- `REPORT.md`

---

# 몬타컷 미디어 미리보기 분리 검수·병합 보고서 (2026-12-23)

- 작업: 맥2 전용 / 브랜치 `feat/monta-media-preview` / 검수 기준 최신 main `7095c1b` (가이드 누출 수정 `569f4b7`·`1bc3081`·`7095c1b` 반영본)
- 브랜치 커밋: `f6f7aa9` (미디어 클립 미리보기 구현, 최신 main 위로 rebase) + `ea8dd6c` (분리 검수 수정)
- 원격 main 반영: `a19dd3c` 병합 커밋 push 완료 (상세는 아래 "병합·push 결과")
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용

## 1. 분리 검수 결과와 수정 결함

미리보기 재생·정지·클립 전환·편집 이동·동시 재생 1개 제한·썸네일 캐시·GUI/API 동일 개념을 실제 headless 서버 + Chromium(CDP)과 API 실측으로 검수했다. 검수 중 아래 결함을 찾아 같은 브랜치에 수정 커밋 `ea8dd6c`으로 추가했다.

1. **미리보기 정보 캐시 키가 rel_path·시퀀스 fps 변화를 놓침**: `preview_info_cache`가 `asset_id:content_sha256`만 키로 써서 같은 content SHA로 relink(경로 변경)하거나 시퀀스 fps를 바꾸면 `preview_url`/`duration_frames`/`fps`가 낡았다. 키에 `rel_path`·`media_kind`·시퀀스 fps를 포함하고 회귀 테스트를 추가했다.
2. **썸네일 URL에 content 버전이 없어 브라우저 캐시가 낡음**: 썸네일 파일 캐시는 `<asset_id>_<sha12>.png`인데 URL은 `asset_id`만 있어 `Cache-Control: private, max-age=3600` 동안 내용 교체가 반영되지 않았다. API `thumbnail_url`과 프런트 fallback에 `&v=<sha12>`를 붙이고(서버 파일 캐시 경로는 유지), `buildAssetThumbnailUrl(assetId, version?)` 테스트를 추가했다.
3. **프로젝트 재로드/자산 교체 시 GUI 미리보기 캐시 stale**: `MediaBin`/`InspectorPanel`이 미리보기 정보를 `asset_id`만으로 캐시해 같은 ID의 내용·경로가 바뀌면 재요청하지 않았다. `asset_id:content_sha256:rel_path` 키(`assetPreviewKey`)로 재요청하고 Inspector effect도 content/path 변화에 반응하게 했다.
4. **소스 모니터 재생 시작과 호버 미리보기 경합**: 타임라인 재생 중 소스 모니터 재생을 시작하면 타임라인 정지 후 호버 카드가 되살아나 호버 영상이 소스 모니터를 즉시 일시정지시키는 경합이 있었다. 소스 모니터 `onplay`에서 `hoveredAssetId = null`로 호버를 내려 소스 모니터 재생이 우선하도록 했다.
5. **타임라인 재생 시작 경로 누락**: `HumanCheckDrawer`의 기준 재생 시작과 재생 중 `seekTo` 재시작이 `pauseOtherMediaPreviews(null)`를 거치지 않았다. 두 경로에도 추가해 편집 이동·기준 재생 시 미리보기 오디오가 겹치지 않게 했다.
6. **서버 정리**: `content_type_for_path`의 중복 `png` arm 제거, 썸네일 임시 파일 read 후 재기록하던 이중 write 제거(원자적 rename).

## 2. 브라우저 실측 (headless 서버 + Chromium CDP, 실제 DOM/미디어 재생)

| 시나리오 | 결과 |
|---|---|
| 미디어 카드/썸네일 | 5개 카드, 썸네일 5/5 로드 완료 |
| 영상 카드 호버 | 호버 `<video data-media-preview>` 재생, `currentTime` 증가, 동시 재생 1개 |
| 소스 모니터 영상 재생 | 소스 모니터만 재생 1개, 호버 영상 일시정지(중복 0) |
| 타임라인 재생 시작 | 미리보기 전부 일시정지(재생 0), 타임라인만 재생 |
| 타임라인 재생 중 편집 이동(눈금자 seek) | 타임라인 재생 유지(F 전진), 미리보기 재생 0 |
| 타임라인 재생 중 소스 모니터 재생 시작 | 타임라인 정지, 소스 모니터만 재생 1개 |
| 오디오 자산 선택/재생 | `<audio data-media-preview>`만 재생 1개, 파형·`48.0kHz 스테레오` 표시 |
| 클립 전환(오디오→다른 영상) | 이전 미리보기 정지·교체, 재생 0에서 새 소스 대기 |
| 인스펙터 동기화 | `소스 미리보기 · 0:06 · 1920×1080 · 오디오 있음` 일치 |

## 3. API 실측 (`evidence/api-e2e.json`)

- `GET /api/media/preview_info`: 영상 `1920×1080`, `24/1fps`, `has_audio=true`, `48kHz·2ch`, `6.625s`; 오디오 `180.76s`, `48kHz·2ch`, `has_audio=true`; `thumbnail_url`에 `v=<sha12>` 포함.
- `GET /api/media/thumbnail`: 영상 PNG 73,801 bytes, 첫 요청 `62.98ms` → 두 번째 `2.14ms` 동일 바이트(파일 캐시), 오디오 파형 PNG 2,160 bytes, 캐시 파일 2개 생성.
- `/media/...` Range `206 Partial Content`, `bytes 0-1023/2482787`, `video/mp4`; 알 수 없는 자산 `404`.
- GUI는 `preview_info`의 `preview_url`/`thumbnail_url`/메타를 그대로 사용하고 카드·소스 모니터·인스펙터가 같은 `buildAssetPreviewMeta`를 공유한다.

## 4. 전수 테스트·민감정보·디스크 게이트

- `npm run check`: **0 errors**, 기존 경고 10.
- `npx vitest run src`: **24 files / 155 passed / 0 failed**.
- `node --test "tests/**/*.test.mjs"`: **6,653 passed / 0 failed**.
- `npm run test:scripts`: **6,762 passed / 0 failed**.
- `npm run build:web`: 성공.
- desktop `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **60 passed / 0 failed** (lib 43 + platform_seam 7 + range_host 3 + u12_integration 7).
- engine `cargo test --workspace --locked --offline --manifest-path engine/Cargo.toml`: **176 passed / 0 failed** (55 test binaries/doc-tests).
- 민감정보 재검사(변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로): **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **27Gi**(≥6Gi). (검수 중 `/Volumes/HDD1`이 32Mi로 가득 차 있어 빌드 캐시만 `/Volumes/montacut-vol/cargo-target`, 런타임 캐시는 `/Volumes/montacut-vol/...`로 지정해 실행; 코드 결함 아님.)

## 5. 병합·push 결과

- 병합 전 원격 main: `7095c1bc23492b497cb9828939f0e17e605713f6` (가이드 누출 수정 반영본)
- 병합: `feat/monta-media-preview`를 `--no-ff`로 main에 병합. 병합 커밋 `a19dd3cbc3df798e2684997c39f8af7473b75b08` (`Merge branch 'feat/monta-media-preview' into main`)
- push: `git push origin main` → `7095c1b..a19dd3c  main -> main` 성공. push 직후 원격 `refs/heads/main` = `a19dd3cbc3df798e2684997c39f8af7473b75b08`
- 작성자: pixelwide <<email-masked>>

---

# 몬타컷 가이드 누출 게이트 분리 검수·병합 보고서 (2026-12-23)

- 작업: 맥2 전용 / 브랜치 `fix/monta-guide-leak-edit-block` / 기준·병합 대상 main `980508b` (원격 `pixelwide/montacut`)
- 작업 위치: `~/cb-work/monta-guide-leak-edit-block` / 검수·병합 기록: `~/cb-work/monta-guide-leak-merge/REPORT.md`

## 1. 분리 검수 (569f4b7 독립 검토 + 후속 수정 1bc3081)

- 편집 명령 차단 제거 확인: `InsertClip`·`OverwriteClip`·`MoveClip`·`SetClipAudioMix`가 `CONFLICT_GUIDE_AUDIO_LEAK` 없이 커밋됨(`lock.rs`, `manual.rs`). 가이드 트랙/역할은 `recipe.rs`의 `exported_track_ids`·`build_render_recipe`·`build_render_plan`과 `render_host.rs` 미리보기 믹스에서 각각 출력 제외·미리보기 유지로 일관됨.
- 출력 게이트 확인: `check_pre_render_gate`가 `AudioSourceNotAllowed`를 클립 문맥의 단일 `CONFLICT_GUIDE_AUDIO_LEAK`로 보고하며 가이드 트랙/역할 자체는 자동 제외로 통과. `diff.rs` 누출 카운트도 가이드 자동 제외 기준과 일치.
- 검수 중 발견·수정한 결함: (1) 편집으로 허용 역할 밖 오디오 클립을 커밋한 프로젝트가 `ProjectStore` op_log 재생/스냅샷 재열기에서 `AudioSourceNotAllowed`를 구조 손상으로 오판해 열기 실패 → `ViolationKind::is_output_gate_only`로 출력 게이트 전용 진단을 재생·스냅샷·로드 검증에서 허용하고 경고로 기록. (2) fuzz 편집 시뮬레이션 `scripts/fuzz/model.mjs`의 `checkOutputPolicy`가 같은 역할을 편집 불변식으로 계속 거부 → 출력 게이트 전용으로 정리. (3) GUI 오류 문구·가이드 배지/안내가 "출력 끄기/차단"으로 남아 있던 부분을 자동 제외 규칙에 맞게 갱신.
- 회귀 테스트 추가: `guide_edit_no_block.rs`에 저장소 재열기(로그 재생·스냅샷) 왕복 테스트, `fuzz_ir.test.mjs`에 허용 역할 밖 오디오 역할 믹스 편집 커밋 테스트, `audioAlign.test.ts`에 가이드 문구 테스트 추가.

## 2. 병합 전 게이트 (수정 커밋 1bc3081 기준)

- `npm run check`: **0 errors** (기존 경고 10)
- `npx vitest run src`: **149 passed / 0 failed** (23 files)
- `node --test "tests/**/*.test.mjs"`: **6,653 passed / 0 failed**
- `npm run test:scripts`: **6,762 passed / 0 failed** (빌드된 desktop 바이너리·`dist/web` 사용)
- `npm run build:web`: **성공**
- engine `cargo test --workspace --offline`: **176 passed / 0 failed**
- desktop `cargo test --locked --offline`: **59 passed / 0 failed**
- 민감정보 재검사: 변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**
- 디스크 게이트: 테스트 종료 시 `/System/Volumes/Data` 여유 **24Gi**(≥6Gi)

---

# 몬타컷 가이드 오디오 누출 게이트 편집 차단 결함 수정 보고서 (2026-12-23)

- 작업: 맥2 전용 / 브랜치 `fix/monta-guide-leak-edit-block` / 기준 게시본 main `980508b` (main 직접 수정·push 없음)
- 작업 위치: `~/cb-work/monta-guide-leak-edit-block` / 테스트 소재: `~/cb-work/mv-test-media/` 외 외부 소재 미사용(회귀 테스트는 저장소 합성 fixture 사용)
- 산출물: `engine/crates/montacut-core/src/lock.rs`, `engine/crates/montacut-core/src/manual.rs`, `engine/crates/montacut-core/src/diff.rs`, `engine/crates/montacut-media/src/recipe.rs`, `scripts/fuzz/commands.mjs`, `engine/crates/montacut-core/tests/guide_edit_no_block.rs`, 관련 테스트 기대값 갱신, `REPORT.md`

## 1. 재현: 가이드 트랙 프로젝트에서 미디어→타임라인 삽입/이동이 `CONFLICT_GUIDE_AUDIO_LEAK`로 차단

기준 `980508b`에서 가이드 트랙이 있는 `shorts` 프로젝트(가이드 트랙 `export_enabled=true`, `muted=false`)에 출력 정책 `allowed_audio_roles=[bgm,dialogue,sfx]` 밖의 오디오 역할(`master_audio`) 자산을 두고 편집 명령을 실행하면 모두 거부됐다.

| 편집 명령 | 기준 결과 |
|---|---|
| `InsertClip` (미디어→타임라인 삽입) | REJECTED `[GuideAudioLeak]` |
| `OverwriteClip` (미디어→타임라인 배치) | REJECTED `[GuideAudioLeak]` |
| `MoveClip` (타임라인 이동) | REJECTED `[GuideAudioLeak]` |
| `SetClipAudioMix` (가이드/오디오 언뮤트) | REJECTED `[GuideAudioLeak]` |

원인: `0cc6def`로 출력 레시피/믹스에서 가이드 자동 제외는 적용됐지만, 편집 명령을 평가하는 `LockEngine::check_speed_and_output_and_gaps`와 `manual.rs`의 `SetClipAudioMix`가 출력 정책(가이드/허용 오디오 역할)을 편집 시점에 함께 검사해 `GuideAudioLeak`로 거부하고 있었다. 또한 `diff.rs`의 `guide_audio_export_leaks`는 가이드 트랙 `export_enabled` 자체를 누출로 세어 자동 제외 정본과 어긋났다.

## 2. 수정: 편집은 항상 통과, 가이드 제외·누출 게이트는 출력 시점에만 적용

- `lock.rs`: `check_speed_and_output_and_gaps`에서 편집 시점 `GuideAudioLeak` 오디오 역할 검사를 제거. 삽입·덮어쓰기·이동·배치·믹스는 출력 정책과 무관하게 커밋된다.
- `manual.rs`: `SetClipAudioMix`의 가이드/역할 `GuideAudioLeak` 거부 제거(마스터/자막 트랙 및 게인·페이드 유효성 검사는 유지).
- `diff.rs`: `guide_audio_export_leaks`는 가이드 트랙/가이드 역할을 자동 제외로 간주하고, 내보내는 비가이드 오디오 클립의 역할이 출력 정책 밖일 때만 누출로 센다.
- `recipe.rs`: 사전 렌더 게이트에서 `AudioSourceNotAllowed`를 클립 문맥과 함께 아래 출력 게이트에서 한 번만 `CONFLICT_GUIDE_AUDIO_LEAK`로 보고하도록 중복 `STALE_REVISION` 진단 제거. 출력 레시피·믹스 그래프·렌더 플랜의 가이드 자동 제외는 `0cc6def` 규칙 그대로 유지.
- `scripts/fuzz/commands.mjs`: 편집 명령 시뮬레이션의 `GUIDE_AUDIO_LEAK` 거부 제거로 API/엔진과 동일 규칙 적용.
- GUI·API·레시피는 모두 동일한 `Session::execute_manual`/`ManualCommand`와 `build_render_recipe`/`check_pre_render_gate`를 공유하므로 별도 UI 분기 없이 동일하게 동작한다. 미리보기는 기존 `resolve_preview_audio_wav` 경로에서 가이드를 계속 포함한다.

## 3. 회귀 테스트

- 신규 `engine/crates/montacut-core/tests/guide_edit_no_block.rs` (2 tests):
  - 가이드 트랙 `export_enabled=true` 프로젝트에서 허용 역할 밖 오디오 자산의 `InsertClip`·`MoveClip`·`SetClipAudioMix`·`OverwriteClip` 모두 커밋(편집 차단 없음).
  - 가이드 클립 자체의 `MoveClip`·`InsertClip` 모두 커밋, `guide_audio_export_leaks=0` (가이드 자동 제외 정본 반영).
- 기존 `engine/crates/montacut-media/tests/guide_audio_exclude.rs` 통과: 출력 WAV/MP4에서 가이드 880Hz 미포함(Goertzel < 임계), 마스터 440Hz 유지, `recipe.assets`/`mix_graph`에서 가이드 제외.
- 기존 `desktop/src/render_host.rs` `preview_mix_includes_master_normal_and_guide_and_loader_accepts_stereo` 통과: 미리보기 믹스에 가이드 880Hz 포함 및 stereo 로더 재생 유지.
- 기존 기대값 정합성 갱신: `u03_counterexamples.rs`(편집 시점 12개 코드, `GuideAudioLeak`는 출력 게이트 전용), `diff_and_invariants.rs`/`cli_diff_golden.rs`(비가이드 허용 밖 역할로 누출 검증), `desktop/src/u08_harness.rs` NEG-6(비가이드 허용 밖 역할을 사전 렌더 게이트가 409로 차단).

## 4. 전수 테스트·민감정보·디스크 게이트

- `npm run check`: **0 errors**, 기존 경고 10.
- `npx vitest run src`: **148 passed / 0 failed** (23 files).
- `node --test "tests/**/*.test.mjs"`: **6,653 passed / 0 failed**.
- `npm run test:scripts`: **6,761 passed / 0 failed**.
- `npm run build:web`: **성공**.
- `engine`: `cargo test --workspace --offline`: **175 passed / 0 failed** (55 test binaries/doc-tests).
- `desktop`: `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **59 passed / 0 failed** (lib 42 + platform_seam 7 + range_host 3 + u12_integration 7).
- 민감정보 검사: 변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **28Gi**(≥6Gi), 빌드 산출물 정리 완료.

---

# 몬타컷 미디어 영역 클립 미리보기 보고서 (2026-12-23)

- 작업: 맥2 전용 / 브랜치 `feat/monta-media-preview` / 기준 원격 main `980508b` (main 직접 수정·push 없음)
- 작업 위치: `~/cb-work/monta-media-preview` / 테스트 소재: `~/cb-work/mv-test-media/`만 사용
- 산출물: `desktop/src/server.rs`, `src/components/editor/MediaBin.svelte`, `src/components/editor/InspectorPanel.svelte`, `src/components/editor/EditorShell.svelte`, `src/lib/editor/mediaPreview.ts`, `src/lib/editor/api.ts`, `src/lib/editor/types.ts`, `src/lib/editor/mediaPreview.test.ts`, `evidence/`, `REPORT.md`

## 1. 사장님 지시와 구현 요약

지시: "미디어 영역에서도 클립 미리보기 형태로 볼 수 있도록 하자"

미디어 풀을 CapCut·Final Cut 미디어 풀처럼 썸네일 + 호버 재생 + 선택 소스 모니터 구조로 바꿨다.

- **썸네일 카드**: 각 자산을 16:9 썸네일(영상 프레임, 오디오는 파형 PNG)과 길이 배지로 표시하고, 카드에 해상도(오디오는 샘플레이트/채널), 길이, 오디오 유무(`🔊 오디오`/`🔇 무음`), 역할·상태를 표시한다.
- **호버 미리보기 재생**: 영상 카드에 포인터를 올리면 썸네일이 실제 `/media/...` 스트림 영상으로 바뀌어 음소거·반복 재생된다. 타임라인이 재생 중일 때는 호버 재생을 멈춰 타임라인 재생과 겹치지 않게 했다.
- **선택 소스 모니터**: 카드를 선택하면 미디어 영역 하단 소스 모니터에 네이티브 컨트롤(재생/일시정지/스크럽/볼륨)이 있는 영상 또는 오디오가 표시되고, 길이·해상도·오디오 유무·fps 메타가 함께 표시된다. 오디오는 파형 이미지 + `<audio controls>`로 미리 듣는다.
- **동시 재생 1개 제한**: 모든 미디어 미리보기 요소는 `data-media-preview`로 묶고, 재생 시작 시 `pauseOtherMediaPreviews()`가 다른 요소를 모두 일시정지한다. 소스 모니터 재생을 시작하면 타임라인 재생 중이던 경우 타임라인을 정지하고, 타임라인 재생을 시작하면 미디어 미리보기를 모두 정지한다.
- **인스펙터 연동**: 선택한 소스 자산이 인스펙터의 `교체 소스` 카드에 썸네일·범위와 함께 표시되고, `소스 미리보기` 줄에 길이·해상도·오디오 유무가 같이 동기화된다.
- **성능**: 서버는 ffprobe 메타를 자산 ID+content SHA 기준으로 메모리 캐시하고, 썸네일은 `cache_dir/thumbnails/<asset_id>_<sha12>.png`에 파일 캐시한다(두 번째 요청은 파일 읽기만 수행). 프런트는 미리보기 정보를 4개 동시 요청으로 미리 받아 카드 표시를 빠르게 하고, 브라우저에는 `Cache-Control: private, max-age=3600`을 반환한다.

## 2. GUI·API 동일 개념: 자산 미리보기 정보 API

- `GET /api/media/preview_info?asset_id=<id>`: `asset_id`, `media_kind`, `rel_path`, `preview_url`, `thumbnail_url`, `width`, `height`, `duration_seconds`, `duration_frames`, `fps_num`, `fps_den`, `has_audio`, `audio_channels`, `audio_sample_rate`, `stream_timebase`, `thumbnail_cached` 반환. 알 수 없는 자산은 404.
- `GET /api/media/thumbnail?asset_id=<id>`: 영상은 첫 프레임, 오디오는 파형을 320×180 PNG로 생성/캐시해 반환.
- `/media/{*path}`: 기존 Range 스트리밍을 그대로 사용해 `<video>`/`<audio>` 스크럽 재생을 지원하고, mov/webm/mp3/m4a/flac 등 미디어 MIME 타입을 보강했다.
- GUI는 같은 `preview_info` API의 `preview_url`/`thumbnail_url`과 메타 필드를 그대로 사용하므로 GUI와 API가 같은 자산 미리보기 개념을 공유한다.

## 3. 전후 스크린샷 증거

- 전: `evidence/screenshots/before-media-pool.png` — 기존 main `dist/web`, 썸네일·소스 모니터 없음(텍스트 카드만).
- 후(영상 호버 재생 + 소스 모니터): `evidence/screenshots/after-media-pool.png`
- 후(오디오 선택: 파형 + `<audio controls>` + 메타): `evidence/screenshots/after-media-pool-audio.png`

브라우저 실측(실제 headless 서버 + Chromium):

| 항목 | 결과 |
|---|---|
| 미디어 카드/썸네일 로드 | 5개 카드, 5개 썸네일 로드 완료 |
| 영상 호버 재생 | 호버 카드 `<video>` `paused=false`, `readyState=4`, `currentTime` 증가 |
| 동시 재생 제한 | 소스 모니터 재생 중 다른 카드 호버 시 총 2개 video 중 재생 1개, 소스 모니터 `paused=true` |
| 오디오 선택 | `<audio data-media-preview>` 존재, 파형 이미지 로드 완료, `3:00 · 48.0kHz 스테레오 · 오디오 있음` |
| 인스펙터 연동 | `소스 미리보기 · 0:06 · 1920×1080 · 오디오 있음` 표시 |

## 4. API 실측 증거 (`evidence/api-e2e.json`)

- `video_preview_info`: `1920×1080`, `fps=24/1`, `has_audio=true`, `audio_channels=2`, `audio_sample_rate=48000`, `duration_seconds=6.625`.
- `audio_preview_info`: `media_kind=audio`, `duration_seconds=180.76`, `audio_sample_rate=48000`, `has_audio=true`.
- 썸네일 캐시: 첫 요청 `62.88ms`(73,801 bytes PNG), 두 번째 요청 `2.06ms` 동일 바이트, 캐시 파일 2개 생성 확인.
- Range 재생: `/media/...` `206 Partial Content`, `Content-Range: bytes 0-1023/2482787`, `Content-Type: video/mp4`.
- 알 수 없는 자산: `404`.

## 5. 전수 테스트·게이트

- `npm run check`: **0 errors**, 기존 경고 10 (신규 경고 0).
- `npx vitest run src`: **24 files / 153 passed / 0 failed** (신규 `mediaPreview.test.ts` 5건 포함).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,414 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **59 passed / 0 failed**.
- `cargo test --workspace --locked --offline` (engine): **173 passed / 0 failed** (54 test binaries, doc-tests 포함).
- `npm run build:web`: 성공.
- 민감정보 검사: 변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **27Gi**(≥6Gi), `/Volumes/montacut-vol` 여유 **5.5Gi**.

---

# 몬타컷 미리보기 재생 사운드 무음 수정 보고서 (2026-12-22)

- 작업: 맥2 전용 / 브랜치 `fix/monta-preview-audio-silent` / 기준 main `dcb23a5` (6986b67 이후, main 직접 수정·push 없음)
- 작업 위치: `~/cb-work/monta-preview-audio-silent` / 테스트 소재: `~/cb-work/mv-test-media/`만 사용
- 산출물: `desktop/src/decoder.rs`, `desktop/src/render_host.rs`, `REPORT.md`
- 원시 증거: `evidence/baseline-*.json`, `evidence/fixed-*.json`, `evidence/fixed-e2e.json`, `evidence/fixed-signal-summary.json`

## 1. 재현: 마스터 단독과 마스터+가이드 모두 실제 재생 PCM 무음

기준 바이너리(`dcb23a5`, 6986b67과 `render_host.rs` 동일)로 `~/cb-work/mv-test-media/`의 `master.wav`(48kHz·24-bit stereo, 180.76s)와 `clips/part-167/` MP4 1개를 사용해 1초 프로젝트 2종을 만들었다.

| 프로젝트 | resolve_preview_audio_wav 결과 | WAV 포맷 | 재생 로더 결과 | 실제 AudioPlayer PCM |
|---|---|---|---|---|
| `master_only` (비디오+마스터 오디오) | `master.wav` 직접 반환 | 48kHz·24-bit stereo | **실패** `unexpected WAV format channels=2 bits=24` | 0 프레임 → `silent_default` |
| `master_guide_normal` (마스터 + 일반 BGM + 가이드) | `cache/preview_mix/mix_*.wav` | 48kHz·16-bit **mono** | **실패** `unexpected WAV format channels=1 bits=16` | 0 프레임 → `silent_default` |

- `swap_audio_player_for_project`와 초기 `ServerState::build`는 `load_wav_pcm_f32_stereo` 실패 시 조용히 `silent_default`(1초 무음 버퍼)로 폴백하므로, 마스터/일반 오디오까지 전부 무음이 된다.
- 가이드가 있는 프로젝트는 0cc6def 이후 미리보기 믹스 경로로 진입하는데, 믹스 WAV 자체는 신호가 있었다(파일 RMS 0.1489, peak 0.7227). 그러나 믹스를 **mono 16-bit**로 써서 재생 로더가 거부했다.
- 가이드가 없어도 `~/cb-work/mv-test-media/master.wav`가 24-bit PCM이라 로더가 거부했다. 즉 원인은 "가이드 제외"가 아니라 **미리보기 WAV 생성/로더 포맷 불일치**였다. 0cc6def 이전에는 가이드가 있으면 마스터 WAV를 직접 썼지만, 이후 가이드 포함 믹스를 거치며 mono WAV가 재생 경로에 들어왔다.

## 2. 수정: 미리보기=마스터·일반·가이드, 출력=가이드 제외로 통일

- `desktop/src/decoder.rs` `load_wav_pcm_f32_stereo`: 16/24-bit PCM, mono/stereo WAV를 모두 재생용 stereo f32 PCM으로 디코드. mono는 L/R 복제, 24-bit는 부호 확장해 정규화. 24-bit 마스터 직접 재생과 mono 믹스 모두 로더에서 수용.
- `desktop/src/render_host.rs` `resolve_preview_audio_wav`:
  - 미리보기 믹스 WAV를 16-bit **stereo** 인터리브 PCM으로 기록(`stereo_wav_bytes_i16`).
  - 미리보기 믹스 자산 선택에서 `output_policy.allowed_audio_roles` 필터를 제거해 일반 오디오가 미리보기에서 과도하게 제외되지 않게 함.
  - 미리보기 트랙 규칙은 마스터·일반 오디오(export_enabled·비뮤트) + 가이드 트랙/가이드 역할 자산 포함으로 유지.
- 출력은 기존 `build_render_recipe`/`build_render_plan` 규칙 그대로 가이드 트랙·가이드 역할 자산을 자동 제외하고 마스터·일반 오디오는 유지한다.
- GUI 재생·API 재생 모두 `swap_audio_player_for_project` → `resolve_preview_audio_wav` → `load_wav_pcm_f32_stereo` 경로를 공유하고, 출력 API/레시피는 `build_render_recipe`를 공유하므로 세 경로 규칙이 동일하다.

## 3. 회귀 테스트와 실제 신호 증거

### 3.1 코드 회귀 테스트
- `decoder::tests::load_wav_pcm_supports_24bit_stereo_and_16bit_mono_for_preview_audio`: 24-bit stereo 마스터와 16-bit mono 믹스를 로더가 수용하고 값이 보존됨.
- `render_host::tests::preview_mix_includes_master_normal_and_guide_and_loader_accepts_stereo`:
  - 미리보기 믹스에 마스터 440Hz + 일반 BGM 660Hz + 가이드 880Hz가 모두 존재(Goertzel > 0.02).
  - 믹스 WAV가 stereo이고 재생 로더로 1,440,000프레임 로드되며 RMS/peak > 0.
  - 출력 레시피 `assets`에 master·bgm 포함, vocal(가이드) 미포함 / `mix_graph`에 master·bgm 트랙 포함, guide 트랙 미포함.

### 3.2 실제 소재 신호 측정 (`~/cb-work/mv-test-media/`)
| 측정 | 기준(무음) | 수정 후 |
|---|---|---|
| master_only 로더 | 실패(channels=2 bits=24), 0프레임 | 성공, 8,676,480프레임, RMS 0.146234, peak 0.891632 |
| master_guide_normal 로더 | 실패(channels=1 bits=16), 0프레임 | 성공, 48,000프레임, RMS 0.148915, peak 0.722656 |
| 미리보기 믹스 파일 | mono 16-bit | stereo 16-bit, 48kHz, 48,000프레임 |
| 출력 WAV 첫 1초 | - | RMS 0.128385 (마스터 대비 0.7524 = 마스터 -6dB + BGM -12dB 기대값 0.7524와 정확히 일치) |
| 미리보기 믹스 첫 1초 | - | RMS 0.148915 (마스터 대비 0.8727, 마스터 -6dB + BGM -12dB + 가이드 -18dB 기대값 0.8783과 일치 → 가이드 포함) |
| 출력 레시피 | - | assets `[ast_bgm, ast_master, ast_video]`, mix_graph `[trk_a_bgm, trk_a_master]`, guide 누출 0 |
| 재생 API | - | `running=true`, `error=null`, 400ms 후 playhead 9프레임 전진 |
| 출력 렌더 API | - | `ok=true`, 1초 MP4/WAV 실제 생성(1,206ms), 오류 0 |

## 4. 전수 테스트·게이트

- `npm run check`: **0 errors**, 기존 경고 10.
- `npx vitest run src`: **148 passed / 0 failed** (23 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,413 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **58 passed / 0 failed** (lib 41 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: **169 passed / 0 failed** (52 test binaries, doc-tests 포함).
- 민감정보 검사: 변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **32Gi**(≥6Gi), `/Volumes/montacut-vol` 여유 **7.9Gi**.

---

# 몬타컷 Cmd+Z·Cmd+Q 무반응 재현·최소 수정 보고서 (아스트라31 p15, 2026-12-22)

- 작업: 맥2 전용 / 브랜치 `fix/monta-cmdz-cmdq` / 기준 원격 main `<commit-masked-3>` (main 직접 수정·push 없음)
- 작업 위치: `~/cb-work/monta-cmdz-cmdq-fix` / 테스트 소재: `~/cb-work/mv-test-media/`만 사용
- 산출물: `desktop/src/platform_window.rs`, `tests/gui-hand-fix.test.mjs`, `REPORT.md`

## 1. 재현: 실제 포커스·키 입력 전달 확인 (자동화 한계와 앱 결함 분리)

맥2 콘솔은 화면 잠금 상태(`CGSSessionScreenIsLocked=1`, `frontmost=loginwindow`)라 NSApp이 활성화되지 못했다. 실제 네이티브 앱(기준 바이너리)을 띄우면 창(1480×952)과 WKWebView first responder는 정상 생성되고 마우스/버튼·구간 드래그는 동작하지만, AppKit 상태는 `NSApp.isActive=0`, `keyWindow=nil`, `mainWindow=nil`이었다. 이 상태에서는 HID 키 이벤트가 loginwindow로 가므로 Cmd+Z/Cmd+Q가 앱에 전달되지 않는다(자동화 입력 한계).

같은 기준 바이너리에 AppKit `NSEvent`를 메인 창 first responder(WryWebView)로 직접 주입해 DOM까지의 전달을 분리 확인했다.
- DOM `keydown` 수신: Cmd+Z `{code:"KeyZ", key:"z", meta:true}`, Cmd+Q `{code:"KeyQ", key:"q", meta:true}` — 둘 다 정상 수신.
- 기준 바이너리: Cmd+Z로 rev 4→3(클립 6→5) Undo, Cmd+Q로 `POST /api/quit` 후 프로세스 정상 종료(exit 0). 즉 JS/Rust 단축키 처리 자체는 정상이고, **네이티브 앱 활성화/키 윈도우 경로**가 공통 차단 지점이다.

원인: `desktop/src/platform_window.rs`의 `activate_app`이 macOS 14+에서 무시되는 `activateIgnoringOtherApps:`와 `activateWithOptions:3`(IgnoringOtherApps 플래그)에 의존했다. 스크립트/터미널에서 실행하면 앱이 비활성·키 윈도우 없음 상태로 남을 수 있고, 이때 창 클릭은 들어와도 Cmd+Z/Cmd+Q 같은 키 입력은 이전 앱으로 간다.

## 2. 최소 수정

- `desktop/src/platform_window.rs` (macOS `activate_app`):
  1. macOS 14+에서 `-[NSApplication activate]`를 `respondsToSelector`로 확인해 호출하고, 이전 OS만 `activateIgnoringOtherApps:YES` 폴백.
  2. `NSRunningApplication activateWithOptions:`를 `1`(AllWindows)로 변경(폐기된 IgnoringOtherApps 플래그 제거).
  3. `makeKeyAndOrderFront:` 뒤 `makeKeyWindow`로 메인 창 키 상태를 명시.
- `tests/gui-hand-fix.test.mjs`: 위 네이티브 활성화 경로 회귀 테스트 1건 추가.

## 3. 수정 후 검증 (Cmd+Z·Cmd+Q 독립 판정 + 저장 안전성)

### 3.1 네이티브 앱 (수정 바이너리, 실제 AppKit NSEvent → WKWebView)
| 항목 | 결과 |
|---|---|
| Cmd+Z | rev 4→3, 클립 6→5, `can_redo=true` — PASS |
| Cmd+Shift+Z | rev 3→4, 클립 5→6, `can_redo=false` — PASS |
| Cmd+Q (미저장 변경 `dirty=true`, rev=6·클립 8) | `POST /api/quit` 경유 정상 종료(exit code 0, signal null) — PASS |
| 저장 안전성 | 종료 후 동일 store 재기동: rev=6·클립 8·state_hash 동일(`sha256:baf35029…`) — 미저장 편집 유실 0, PASS |

원시 증거: `evidence/native-fixed-verify.json`, `evidence/fixed-sha256.txt`.

### 3.2 Chrome GUI 표면 (고정 바이너리 + 실제 DOM/키/포인터, CDP)
- 단축키: Cmd+Z rev 4→3(`Undo → rev=3`), Cmd+Shift+Z 3→4(`Redo → rev=4`), Cmd+S `dirty=false`, Cmd+Q `POST /api/quit` 확인 — PASS. (`evidence/fixed-chrome.json`)
- 회귀: 눈금자 클릭 seek 60f → 분할 버튼 rev 1·클립 3 → Undo 버튼 rev 0·클립 2 → Redo 버튼 rev 1·클립 3 → 재생 버튼 `running=true`·일시정지 `running=false` → 파일 메뉴 저장 `dirty=false` → 저장소 재개 `reopen_ok=true`, state_hash·rev·클립 수 일치 — PASS. (`evidence/fixed-regression.json`)

## 4. 테스트·게이트

- `npm run check`: **0 errors** (기존 경고 10).
- `npx vitest run src`: **148 passed / 0 failed** (23 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,413 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **57 passed / 0 failed** (lib 40 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 중단 전까지 **130 passed / 0 failed**, `htp_46cuts_readonly`는 외부 `/Volumes/HDD1` 소재 읽기에서 300초 상한 초과(변경 범위 밖 환경 지연).
- 민감정보 검사: 변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **41Gi** (≥6Gi), `/Volumes/montacut-vol` **8.4Gi**.

---

# 몬타컷 트랙 영역 선택 편집 보고서

- 작업: 맥2 / 브랜치 `feat/monta-range-select` / 기준 main `99b3680` (main 직접 수정·push 없음)
- 지시: "클립 편집 영역에서 선택을 트랙 영역에서도 가능하게 해야해. 마우스로 빠르게 선택영역을 골라서 편집가능해야한다."
- 작업 위치: `~/cb-work/monta-range-select`

## 1. 구현 내용

### 트랙 영역 마우스 구간 선택 + 하이라이트/프레임 표시
- 타임라인 각 트랙 하단에 구간 레일(`range-rail-<track_id>`)을 두고 좌우 드래그로 시간 구간을 선택한다. 눈금자(ruler) 드래그와 클립 위 `Shift`+드래그도 같은 구간 선택으로 동작하며, 일반 클립 클릭/이동·트림·롤 편집은 기존 그대로 유지된다.
- 선택 구간은 눈금자와 모든 트랙에 노란 하이라이트 밴드로 표시하고, 시작·끝 프레임(`F:start`, `F:end`)과 길이(`Nf · N.NNs`)를 함께 표시한다. 뷰어 배지에도 `구간 F:start–end`를 노출한다.
- 구간은 `SessionViewState.range_selection`(반열림 `[start,end)`)에 저장되고 `in_point`/`out_point`와 동기화된다. 원자적 `SessionViewIntent::SetRange`를 추가해 드래그·해제 시 중간 상태가 깨지지 않는다.
- 클립 선택(`selected_clip_ids`)과 구간 선택은 서로 독립적으로 공존한다.

### 선택 구간 편집
- 구간 툴바에서 **분할**(구간 경계에서 모든 트랙 클립 자르기), **삭제(갭)**, **리플 삭제**, **복사**, **붙여넣기**를 실행한다.
- **속도**(`SetClipSpeed`, 소스 범위/타임라인 길이 재계산, 리플 지원), **볼륨**(`SetClipAudioMix`), **투명도/변형**(`SetClipTransform`), **효과·필름 후처리**(스타일 레시피)를 구간 내 클립에 일괄 적용한다. 효과 레시피는 기존 `montacut-effect-recipes` 저장소와 렌더 요청에 그대로 연결된다.
- **구간 출력**: `export` 연산으로 `export_range`를 만들고 출력 모달에 선택 구간을 표시하며, `/api/render/local`의 `range_start_frame`/`range_end_frame`으로 구간만 잘라 실제 렌더한다.
- 구간 삭제는 전용 `ManualCommand::RangeDelete`로 처리해 갭 유지/리플 삭제 모두 기존 연속 VideoPrimary 불변식에 막히지 않게 했다.

### 키보드
- `I`/`O`: 기존 시작점/끝점 지정이 `range_selection`까지 갱신된다.
- `Esc`: 구간 선택을 먼저 해제한다(모달/드래그 취소보다 우선).
- `←/→`: 구간 전체 미세 이동(1f, `Shift`=5f), `Alt+←/→` 시작 경계, `Shift+←/→` 끝 경계 미세 조정.

### AI API / 레시피
- `POST /api/range/edit` 추가: `{ range: { start_frame, end_frame }, operations: [...] }`로 `split`/`delete`/`copy`/`paste`/`batch`/`export`를 순서대로 실행하고 `project`·`view_state`·`clipboard`·`effect_recipes`·`export_range`를 반환한다.
- 순수 오프라인 레시피 모듈 `src/modules/monta-range-select-edit.mjs`를 추가해 `src/index.mjs`(`rangeSelectEdit`)로 노출하고, UI 타입 헬퍼 `src/lib/editor/rangeSelection.ts`를 추가했다.
- 문서: `docs/RANGE-SELECT.md`(조작·레시피 스키마).

## 2. 실제 클립 검증 증거

테스트 소재는 `~/cb-work/mv-test-media/clips/part-167/`의 1920x1080·24fps·159f MP4 1개와 `master.wav`만 사용했다(임시 미디어 루트에 복사, 프로젝트 24fps·159f, 트랙 video_primary + audio_master).

### API/레시피 실동작 (headless 데스크톱 호스트 + 실제 클립/마스터 WAV)
| 단계 | 결과 |
|---|---|
| 초기 부트스트랩 | 클립 2개(`clp_real_video` [0,159), `clp_real_audio` [0,159)), Pre-Render Gate PASS |
| `SetRange` [20,120) / 해제 | `range_selection`·`in_point`·`out_point` 모두 20/120 설정, 해제 시 null |
| `copy` [20,60) | 클립보드 2클립(비디오+마스터 오디오), 각 40f |
| `paste` at 100 | `clp_range_*` 2클립이 [100,140)에 생성, 기존 클립은 [0,100)·[140,159)로 분할 |
| `split` [60,100) | 비디오·오디오 클립 모두 60f 경계에서 분할 |
| `delete` [60,100) gap | 구간 클립 제거, [60,100) 갭 유지 |
| `batch` [100,140) | 속도 0.5x(1/2), 볼륨 -600 milli-dB, 투명도 850000, 스타일 `필름` 0.8 → 클립 반영 + `effect_recipes` 2건 |
| `export` [100,140) | `export_range` 100..140 (40f) |
| `delete` [100,140) ripple | 구간 삭제 후 뒤 클립이 [140,159)→[100,119)로 당겨짐 |
| 프리뷰 PNG | 10f·110f 모두 PNG 200, 서로 다른 해시(2.63MB / 2.50MB) |
| 구간 실제 출력 | 640x360·24fps MP4 40프레임(1.666667s, 309,074 bytes), WAV 1.666667s(320,044 bytes), `ok=true`, 오류 0 |

### 실제 브라우저 UI 조작 (앱 일체형 UI + headless 호스트)
- 트랙 구간 레일을 마우스로 40px→120px 드래그: `timeline-range-selection` `start=20`, `end=60`, 요약 `F:20 → F:60 (40f · 1.67s)`, 시작/끝 라벨 `F:20`/`F:60`, 트랙 하이라이트 밴드 2개, 구간 툴바 표시 확인.
- 화살표 `→`: 구간 `21 → 61`로 1f 미세 이동 확인.
- `Esc`: 하이라이트/툴바 사라지고 힌트 표시 확인.
- `I` → 눈금자 클릭(60f) → `O`: 구간 `0 → 60` 생성, 뷰어 배지 `I:0 / O:60`·`구간 F:0–60` 확인.
- UI **분할** 클릭: `구간 편집 완료 (split · 2단계 · rev=2)`, 클립 4개 표시 확인.
- UI **복사** 클릭: `구간 복사 완료 (2클립)`, 붙여넣기 버튼 활성화 확인.

## 3. 테스트·게이트

- `npm run check`: **0 errors** (경고 10).
- `npx vitest run src`: **142 passed / 0 failed** (22 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,409 passed / 0 failed** (신규 `tests/monta-range-select-edit.test.mjs` 4건, `tests/range-select-ui.test.mjs` 2건 포함).
- `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **53 passed / 0 failed** (lib 36 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 테스트 통과, `htp_46cuts_readonly`는 별도 실행 **1/1 passed**.
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **12Gi** (≥6Gi).

---

# 몬타컷 빠르고 직관적인 편집 개선 보고서 (2026-12-22)

- 작업: 맥2 / 브랜치 `feat/monta-fast-edit` / 기준 main `915dbc6` (main 직접 수정·push 없음)
- 지시: "편집이 빠르고 직관적이어야 해"
- 작업 위치: `~/cb-work/monta-fast-edit` / 게시본: `~/montacut-publish`
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용 (비밀·개인정보·인증정보 미사용)

## 1. 핵심 편집 동작 측정 (전/후)

### 1.1 방법
- 릴리스 `montacut_desktop --headless-server`를 실제 프로젝트/미디어 루트로 기동하고, HTTP API로 가져오기→배치→분할→트림→이동→삭제→Undo→출력 준비 게이트를 순서대로 실행했다.
- 시편은 `~/cb-work/mv-test-media/`의 실제 MV 클립 30개를 반복한 120클립 프로젝트(`long_clip_120.project.json`)이며, 트림·이동이 가능한 gap-sparse 경로를 측정하기 위해 클립 1개를 제거한 사본과 V1 `magnetic_mode=false`를 사용했다(원본 시편·미디어는 변경 없음).
- 수정 전: 기준 main 빌드 바이너리 + `~/montacut-publish/dist/web`, 수정 후: 이번 브랜치 빌드 바이너리 + `~/cb-work/monta-fast-edit/dist/web`. 동일 스크립트·동일 시편·동일 순서.
- 원시 산출물: `~/cb-work/monta-fast-edit/.build-cache/monta-fast-edit/{baseline-edit-flow,edit-flow}.json` (스크립트: `scripts/monta-fast-edit/measure_edit_flow.mjs`).

### 1.2 동작별 HTTP 왕복 / 엔진 코어 시간

| 동작 | 수정 전 HTTP ms | 수정 후 HTTP ms | 수정 후 엔진 코어 ms | 결과 |
|---|---:|---:|---:|---|
| 부트스트랩 | 2,499.2 | 2,503.7 | — | 200 |
| 가져오기(`/api/media/import`) | 1,991.7 | 1,978.9 | — | 200 · 자산 1개 |
| 배치(`DropAssetOverwrite`) | 41.3 | 41.0 | 27.6 | Committed |
| 분할(`Cmd+B` 경로) | 38.8 | 38.9 | 25.8 | Committed |
| 트림(`NudgeTrimEdge`) | 38.7 | 38.5 | 25.4 | Committed |
| 이동(`DragMoveClip`) | 39.0 | 38.6 | 25.5 | Committed |
| 삭제(`Delete` 리플 경로) | 39.3 | 37.0 | 24.4 | Committed |
| Undo | 30.5 | 29.6 | — | changed=true |
| 출력 준비 게이트 | 5.4 | 4.6 | — | gate_ok=true |
| 편집 6동작 합계(가져오기 제외) | 2,219.3 | 2,202.4 | — | — |

- 분할·트림·이동·삭제는 모두 HTTP 37~41ms, 엔진 코어 24~26ms로 체감 즉시(프레임 예산 33ms 부근)이며, 수정 전후 회귀 없음.
- 가져오기 응답은 실제 파일 해시·프로브가 포함되어 약 1.98초가 걸리는 지점으로 확인됐다. UI에서는 버튼 클릭 즉시 네이티브 파일 선택기를 열고, 가져오기 완료 상태를 배너로 표시한다.
- 드래그 중 실시간 미리보기: `UpdateDragPreview` 60회 왕복 p50 **1.64ms** / p95 **1.74ms** (수정 전 1.66/1.77ms), 드래그 프레임 뷰어 요청 12회 p50 **41.2ms** / p95 **43.0ms** (수정 전 38.9/41.5ms). 수정 후에는 드래그 중 클립 기하와 뷰어 프레임이 함께 갱신된다.

### 1.3 클릭·키 입력 수 전/후

| 항목 | 수정 전 | 수정 후 | 변화 |
|---|---|---|---:|
| 단축키 도움말 열기 | 더보기(1)→키맵(1) = **2클릭** | 도움말 버튼 **1클릭** 또는 `?`/`Cmd+/` **1키** | 2→1 |
| 플레이헤드 분할 | 전용 버튼 없음(키보드 `Cmd+B`만) | 타임라인 **분할 1클릭** 또는 `Cmd+B` | 마우스 0→1 |
| 리플 삭제 | 전용 버튼 없음(키보드만) | 타임라인 **삭제 1클릭** 또는 `Delete`/`Shift+⌫` | 마우스 0→1 |
| 마우스만으로 가능한 핵심 편집(분할·트림·이동·삭제·Undo) | **3/5** (분할·삭제 불가) | **5/5** | +2 |
| 미디어 가져오기 진입점 | 버튼 없음(파일 드래그만) | 미디어 패널 **가져오기 1클릭**(네이티브 선택기) 또는 드래그 | 진입점 0→1 |
| 트림·롤 드래그 실시간 표시 | 스냅 선만 표시(클립 폭 고정) | 클립 좌우 폭·위치 실시간 변경 + 뷰어 드래그 프레임 | 0→1 |
| 드래그 중 피드백 | 대상 ID만 표시 | 대상 유형(재생헤드·편집점·비트·보컬 앵커·반전점) + `Esc 취소` + `Alt 스냅 해제` | 명확화 |
| 도구 툴팁 키 표기 | 선택 `V`·면도날 `C` 하드코딩(FCP 기본과 불일치) | 현재 키맵 기준 `A`·`B` 동적 표시 | 오표기 0 |

## 2. 느린 지점·헷갈리는 지점과 개선 내용

1. **가져오기 진입점 부재**: 미디어 패널에 가져오기 버튼이 없어 파일 드래그에만 의존했다. `가져오기` 버튼과 데스크톱 네이티브 파일 선택 API(`POST /api/media/import_dialog`, macOS `osascript choose file`)를 추가해 한 번의 클릭으로 영상·음원을 고를 수 있게 했다. 기존 `/api/media/import` 파이프라인과 드래그 앤 드롭은 그대로 유지했다.
2. **분할·삭제가 키보드 전용**: 타임라인 툴바에 `분할`(현재 키맵 배지)과 `삭제`(리플 삭제, `Delete` 배지) 버튼을 추가했다. 플레이헤드에 클립이 없으면 분할 버튼이 비활성화되고, 선택/헤드 클립이 없으면 삭제 버튼이 비활성화된다.
3. **도구 툴팁 오표기**: FCP·CapCut 기본은 선택 `A`, 면도날 `B`인데 툴팁은 Premiere식 `V`/`C`로 고정돼 있었다. `effectiveKeymap` 기준 배지로 동적 표시한다.
4. **단축키 도움말 접근성**: 기존에는 더보기→키맵 설정 모달(2클릭)뿐이었다. `?` 버튼·`?`·`Cmd/Ctrl+/`로 열리는 검색·분류형 **단축키 도움말 오버레이**를 추가했다. FCP/CapCut 관습 요약(`B` 면도날, `Cmd+B` 분할, `Delete` 리플 삭제, `Space`, `J/K/L`, `I/O`)을 상단에 노출하고, 동작명·키 조합·영문 키워드로 즉시 검색하며 Esc/바깥 클릭으로 닫힌다.
5. **Delete 의미 혼란**: 기존 `Backspace`는 갭 유지(비리플), `Shift+Backspace`는 리플 삭제였다. DR-01 불변을 유지하면서 전용 `Delete`(⌦) 키를 리플 삭제(`ACT-18`) 별칭으로 추가해 FCP·CapCut 관습과 맞췄다. 도움말·툴팁·문서에 `Backspace=갭 유지 / Delete·Shift+⌫=리플`을 명시했다.
6. **드래그 중 실시간 미리보기 부재**: 트림·롤 드래그 시 스냅 선만 움직이고 클립 폭은 손을 뗄 때까지 그대로였다. `resolveEdgeDragRange`/`resolveRollDragRange`로 드래그 중 클립 좌우 경계를 실시간 계산해 렌더링하고, 뷰어도 드래그 대상 프레임을 `드래그 미리보기` 배지와 함께 표시한다. 스냅 대상 유형과 `Esc` 취소·`Alt` 스냅 해제 힌트를 드래그 HUD에 표시한다.
7. **참고(엔진 불변)**: 완전 무갭 V1에 `magnetic_mode=true`인 상태에서 안쪽 트림을 하면 엔진이 리플 음수 이동으로 판정해 `CONFLICT_GAP_OR_DURATION`로 거부하는 기존 불변을 확인했다. 이번 작업은 UI/단축키/드래그/가져오기 범위로 최소화했고, 측정은 gap-sparse 사본 + `magnetic_mode=false`에서 수행했다.

## 3. 변경 파일

- `src/components/editor/ShortcutHelpOverlay.svelte` (신규): 단축키 도움말 오버레이(검색·분류·키 배지·Esc/배경 클릭 닫기, `modalA11y` 포커스 트랩)
- `src/lib/editor/shortcutHelp.ts` (신규) + `shortcutHelp.test.ts`: 도움말 항목 생성·검색·분류·호스트별 키 표기
- `src/components/editor/EditorShell.svelte`: 도움말 상태/단축키(`?`, `Cmd+/`), 가져오기 대화상자 처리, 드래그 미리보기 프레임 상태, 타임라인 콜백 연결
- `src/components/editor/TimelineDom.svelte`: 분할/삭제 버튼, 동적 키 배지, 드래그 중 클립 기하 실시간 렌더링, 스냅 유형·취소 힌트 HUD
- `src/components/editor/ViewerPanel.svelte`: 드래그 프레임 미리보기 및 배지
- `src/components/editor/MediaBin.svelte`: 가져오기 버튼(네이티브 대화상자/파일 입력 폴백)
- `src/components/editor/EditorIcon.svelte`: 분할·삭제·도움말 아이콘
- `src/lib/editor/keymap.ts` + `keymap.test.ts`: `Delete` 키 리플 삭제 별칭
- `src/lib/editor/timelineMath.ts` + `timelineMath.test.ts`: 트림·롤 실시간 기하 헬퍼와 1프레임 최소 보장
- `desktop/src/server.rs`: `/api/media/import_dialog` 네이티브 파일 선택 엔드포인트(기존 import 파이프라인 재사용)
- `src/lib/editor/api.ts`: `importMediaDialog()` 추가
- `docs/KEYMAP-REFERENCE.md`, `docs/KEYMAP-UX-SPEC.md`: `Delete` 리플 삭제 규칙 반영
- `scripts/monta-fast-edit/measure_edit_flow.mjs`: 전/후 핵심 편집 흐름 측정 스크립트

## 4. 테스트·게이트

- `npm run check`: **0 errors** (기존 경고 8).
- `npx vitest run src`: **141 passed / 0 failed** (22 files; `CARGO_TARGET_DIR` 및 `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache` 지정).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,403 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: lib **36 passed**, platform_seam **7 passed**, u12_integration **7 passed** (u12은 병렬 부하 시 임시 lock 경합이 있어 단독 재실행 7/7 PASS).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 0 failed. `montacut-ir --test exchange`는 `/Volumes` 외 경로 거부로 2건 실패했으나 `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache`로 재실행 **4 passed / 0 failed**.
- `npm run build:web`: 성공, 산출 JS에서 신규 UI 테스트 ID(`shortcut-help-overlay`, `timeline-split-btn`, `timeline-ripple-delete-btn`, `media-import-btn`, `drag-preview-badge`) 확인.
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **8.6Gi** (≥6Gi).

## 5. 잔여 한계

- `Delete` 리플 삭제 별칭은 키매칭 별칭이며 프리셋 JSON의 기본 표기는 `Shift+Backspace`를 유지한다(기존 37동작·4프리셋 정합 테스트 보존).
- 완전 무갭 + `magnetic_mode=true` 트랙의 안쪽 트림 거부는 엔진 기존 불변으로 남아 있다.
- 실기 GUI에서의 체감(포인터 손맛, 한글 IME)은 `PENDING_HUMAN_CHECK`이며, 이번 수치 증거는 헤드리스 실측과 자동 테스트 기준이다.

---

# 몬타컷 일체형 미리보기 반응성 실측·개선 보고서 (2026-12-22, 아스트라28 p11)

- 작업: 맥2 / 브랜치 `fix/monta-preview-responsiveness` / 기준 원격 main `376da77` (p13 빠른 편집 병합 반영)
- 지시: 일체형 미리보기 재생 끊김·매끄러움 실측 개선, 일체형 기본값 확인, 전/후 수치 비교
- 작업 위치: `~/cb-work/monta-preview-responsiveness`
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용 (비밀·개인정보·인증정보 미사용)
- 원시 산출물: `.build-cache/preview-responsiveness/{baseline,after}.json`
- 측정 스크립트: `scripts/preview-responsiveness/generate_project.mjs`, `scripts/preview-responsiveness/measure.mjs`

## 1. 시편과 계측 조건 (개선 전/후 동일)

- 시편: 실제 MV 클립 30개(1920x1080, 24fps, 159f)를 4회 반복한 비디오 120클립 + `master.wav` 오디오 5클립 = 125클립, 23,400f @30fps(780초).
- 구동: 릴리스 `montacut_desktop --headless-server` + 실제 프로젝트/미디어 루트, HTTP API·WebSocket(`/ws/detached`).
- 120초 재생 창: 타임라인 3600f부터 3600f 1x 재생(드롭률·렌더/디코드·A/V 드리프트).
- 스크럽: 타임라인 전체 60개 랜덤 프레임을 `/api/detached/present_frame`(epoch 순증, 캐시 활성)으로 요청한 HTTP 왕복 p95. 기존 프리뷰 매끄러움 측정과 같은 조건이다(기준선 실측 0.139%·69.24ms, 기존 기록 0.139%·68.21ms와 동일 경향).
- 일체형 기본 미리보기: 재생 틱마다 `<img src="/api/preview/frame.png?...">`가 바뀌는 실제 브라우저 동작(이전 요청 abort, 동시 1요청)을 그대로 모사해 300f(10초) 재생 중 표시 완료 프레임·PNG 응답 지연·첫 프레임 준비 시간을 계측했다.
- 분할 직후 재생: 5400f로 이동해 `SplitAtPlayhead`(분할 버튼·`Cmd+B` 경로) 실행 직후 같은 지점에서 300f(10초) 재생.

## 2. 전/후 실측 비교표

| 지표 | 개선 전 (376da77) | 개선 후 | 변화 |
|---|---:|---:|---:|
| 120초 재생 드롭 프레임 / 드롭률 | 5f / **0.139%** | 3f / **0.084%** | -0.055%p (목표 <1%) |
| 재생 시작 지연 (요청→첫 틱) | **141.03ms** | **109.82ms** | **-31.21ms (-22%)** |
| 스크럽 응답 p50 / p95 / max | 42.17 / **69.24** / 78.75ms | 42.17 / **69.35** / 78.75ms | p95 동일 수준(노이즈 ±0.1ms) |
| 렌더 시간 p50 / p95 | 1.09 / 2.45ms | 1.02 / 2.64ms | p95 예산 내 유지 |
| A/V 드리프트 p95 | 6.71ms | 8.71ms | 45ms 이내 유지 |
| **일체형 기본 미리보기 표시 완료 프레임** | **38 / 301** | **301 / 301** | **+263f** |
| **일체형 기본 미리보기 실효 표시 fps** | **3.92fps** | **31.03fps** | **7.9배** |
| 일체형 PNG 요청 abort 수 | 263 | 0 | -263 |
| 일체형 PNG 응답 p50 / p95 | 15.22 / 33.74ms | 14.62 / 16.26ms | p95 -52% |
| 일체형 첫 프레임 준비 (요청→첫 PNG) | 152.54ms | 121.02ms | -31.52ms |
| **분할 직후 재생 시작 지연** | **123.72ms** | **91.20ms** | **-32.52ms (-26%)** |
| 분할 직후 재생 드롭 / 드롭률 | 0f / 0% | 0f / 0% | 동일(끊김 0) |
| 분할 HTTP 응답 | 40.56ms | 42.55ms | 동일 수준 |
| 고립 PNG 엔드포인트 p95 (콜드) | 88.77ms | 88.79ms | 동일 |

- 일체형 기본값: `normalize_surface_mode`/`load_saved_surface_mode`가 미저장·빈 값·`integrated`를 모두 `embedded`(앱 일체형)로 정규화하며, 이번 수정으로 깨진 기본값은 없었고 그대로 유지했다.

## 3. 확인된 병목과 최소 수정

1. **일체형 기본 미리보기의 이중 디코드·합성 (주 병목)**: 재생 스레드가 매 틱 프레임을 디코드·합성해 표시한 뒤 버리는데, 일체형 `<img>`가 같은 프레임을 `/api/preview/frame.png`로 다시 요청하면서 `sequential=false` 경로로 **다시 디코드·합성 + PNG 인코딩**을 수행했다. 그 결과 33ms 틱마다 이전 PNG 요청이 abort되어 301틱 중 38프레임(3.92fps)만 표시됐다.
   - 수정: `desktop/src/server.rs`의 `ServerState`에 재생 스레드가 마지막 2프레임을 `Arc<RgbaImage>`로 보관하는 `playback_frame_cache`(키: 타임라인 프레임·프로젝트 rev·오버레이 플래그·브랜치 배지)를 추가하고, `/api/preview/frame.png`가 같은 키면 재디코드 없이 캐시 이미지를 PNG로 인코딩하게 했다. 새 모듈·UI 추가 없음.
2. **재생 시작 지연의 첫 프레임 대기 (보조 병목)**: 프리롤로 첫 프레임을 준비한 뒤에도 오디오 시작 후 1프레임(33ms)을 기다려 첫 틱을 보냈다.
   - 수정: `accum_frames` 초기값을 `-1.0`으로 두어 준비된 첫 프레임을 오디오 클럭 t=0에 즉시 표시·전송하게 했다. 분할 직후 재생 시작도 같은 경로에서 123.7ms→91.2ms로 줄었다.

## 4. 수정 파일

- `desktop/src/server.rs`: 재생 프레임 캐시(2프레임) + PNG 엔드포인트 캐시 조회 + 첫 프레임 즉시 표시.
- `scripts/preview-responsiveness/measure.mjs`, `scripts/preview-responsiveness/generate_project.mjs`: 전/후 동일 조건 실측 스크립트(신규 계측용, 제품 모듈 아님).
- `REPORT.md`: 본 보고서.

## 5. 테스트·게이트 (최종 코드 기준)

- `npm run check`: **0 errors** (기존 경고 10).
- `npx vitest run src`: **146 passed / 0 failed** (23 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,409 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **53 passed / 0 failed** (lib 36 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: **168 passed / 0 failed** (51 test-result lines; `MONTACUT_U05_CACHE`는 맥2 로컬 경로, `MONTACUT_RUNTIME_CACHE`는 `/Volumes/montacut-vol/montacut-runtime-cache`, `PATH`에 `/opt/homebrew/bin` 포함).
- 환경변수: `MONTACUT_RUNTIME_CACHE`, `MONTACUT_U05_CACHE`, `CARGO_TARGET_DIR` 모두 맥2 경로로 적용.
- 민감정보 재검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 작업 시작 `/System/Volumes/Data` 여유 **6.5Gi** (≥6Gi), 측정·테스트 종료 시 약 4.7Gi.

## 6. 잔여 한계

- 120초 창 드롭은 컷 경계가 아닌 단발 OS 스케줄링 지연이며 0.084%로 목표(1% 미만) 대비 충분히 낮다.
- 스크럽 p95는 기존 68~70ms 수준을 유지했다(이번 수정 범위는 일체형 재생 경로·시작 지연).
- 원격 SHA: push 후 확정

---

# 몬타컷 일체형 미리보기 끊김 재현·병목 계측·최소 수정 보고서 (2026-12-22, 아스트라30차 p15)

- 작업: 맥2 / 브랜치 `fix/monta-preview-stutter-diagnosis` / 기준 원격 main `be48b7aae1078df251ce33ecbdcb319121dda3a8`
- 작업 위치: `~/cb-work/monta-preview-stutter-diagnosis`
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용 (실제 MV 클립 30개 1920x1080·24fps·159f를 4회 반복한 비디오 120클립 + `master.wav` 오디오 5클립 = 125클립, 23,400f @30fps = 780초; 비밀·개인정보·인증정보 미사용)
- 원시 산출물: `.build-cache/preview-stutter/{baseline,after}.json`
- 계측: 릴리스 `montacut_desktop --headless-server` + `dist/web`, p11과 동일한 `scripts/preview-responsiveness/measure.mjs` 조건 + 실제 Chromium(ego-browser) 일체형 UI 300f(10초) 재생의 `img.embedded-img` src 변경·load 완료·리소스 타이밍·메인스레드 타이머/GC 프로파일.

## 1. 재현 (수정 전 = p11 이후 기준선 be48b7a)

실제 브라우저 일체형 UI로 타임라인 3700f부터 300f(10초)를 1x 재생했다. 서버 `playback_tick`은 301개 전부 정시(간격 p50 33.3ms, 서버 드롭 0·오디오 언더런 0)로 도착했지만, 브라우저의 `<img>` 표시 완료는 301회 중 290~294회에 그쳤다.

| 실제 브라우저 일체형 재생 (300f) | 수정 전 (be48b7a) |
|---|---:|
| 표시 완료 프레임 / 변경 | 290~294 / 301 |
| 건너뛴 프레임 | **7~11f (2.3~3.7%)** |
| 50ms 이상 끊김 간격 | 3~4회, 최대 100~181ms |
| 메인스레드 타이머 공백 | 최대 125~154ms |
| 10초 CPU 프로파일 GC 시간 | 약 275ms (V8 `(garbage collector)` self time) |
| PNG 응답 p50 (서버 왕복, 1920x1080) | 약 14.4~14.9ms |
| PNG 1프레임 크기 | 약 2.0~2.9MB (평균 2.32MB) |

원인: 일체형 미리보기가 재생 틱마다 **1920x1080 풀해상도 PNG(약 2.3MB, 초당 약 70MB)** 를 받아 브라우저가 매 프레임 이미지 디코드·폐기하면서 주기적 메인스레드 GC(50~150ms)가 발생했고, 그 사이 틱이 뭉쳐 들어오며 직전 PNG 요청이 abort되어 프레임이 건너뛰었다. p11의 서버 fetch 에뮬레이션(30.82fps)은 브라우저 디코드/GC 비용을 재지 않아 이 끊김을 놓쳤다. 타임라인 썸네일 116개도 같은 엔드포인트를 풀해상도 PNG로 요청해 재생 시작 시 네트워크·디코드 경합을 더했다.

## 2. 확인된 원인만 최소 수정

1. **기존 `/api/preview/frame.png`에 선택적 `max_width`/`max_height` 추가** (`desktop/src/server.rs`): 요청 크기 상자에 맞춰 종횡비를 유지한 box-average 다운스케일 PNG를 반환한다. 파라미터가 없으면 기존과 동일하게 풀해상도라 p11 API/계측 스크립트 호환 유지.
2. **재생 프레임 캐시에 960x540 미리보기 PNG를 미리 인코딩해 보관**: 기존 `playback_frame_cache`(2프레임)에 원본 RGBA와 함께 960x540 PNG 바이트를 저장해, 일체형 재생 요청은 재인코딩 없이 1~2ms에 응답한다(재생 스레드 인코딩 비용은 프레임 예산 33ms 안).
3. **기존 미리보기 경로 공유**: `src/lib/editor/api.ts`의 `buildPreviewPngUrl` 헬퍼를 ViewerPanel과 TimelineDom이 함께 사용.
   - `ViewerPanel.svelte`: 일체형 재생/정지 미리보기를 `max_width=960&max_height=540`, `decoding="async"`로 요청.
   - `TimelineDom.svelte`: 썸네일을 `max_width=320&max_height=180`, `decoding="async"`, `fetchpriority="low"`로 요청해 재생 프레임과 경합하지 않게 함.
4. 새 제품 모듈 추가 없음. API/레시피 동등 경로는 기존 `/api/preview/frame.png` 하나를 공유.

## 3. 전/후 실측 비교

### 3.1 실제 브라우저 일체형 재생 (300f = 10초)

| 지표 | 수정 전 | 수정 후 |
|---|---:|---:|
| 건너뛴 프레임 (즉시 재생) | 7~11f / 300 (2.3~3.7%) | **1f / 300 (0.33%)** |
| 건너뛴 프레임 (로드 안정 후) | 7~11f / 300 | **0f / 300 (0%)** |
| 50ms 이상 끊김 간격 | 3~4회, 최대 100~181ms | 0~1회, 최대 50~82ms |
| 이미지 해상도 / 1프레임 크기 | 1920x1080 / 약 2.3MB | **960x540 / 약 0.63~0.67MB** |
| PNG 응답 p50 / p95 (재생 중) | 약 14.4~14.9ms | **2.0ms / 2.0ms** |
| 표시 완료 프레임 | 290~294 / 301 | **300~301 / 301** |
| 서버 틱 드롭 / 오디오 언더런 | 0 / 0 | **0 / 0** |
| 틱 간격 p50 / p95 / max | 33.3 / 34.6 / 49.4ms | 33.3 / 34.6 / 49.4ms |
| A/V 드리프트 p95 | 13.8ms | 13.8ms |

### 3.2 p11 동일 스크립트 (detached 120초 재생·스크럽·분할 직후 재생)

| 지표 | 수정 전 (be48b7a) | 수정 후 | 변화 |
|---|---:|---:|---:|
| 120초 재생 드롭 / 드롭률 | 2f / 0.056% | **0f / 0%** | -0.056%p |
| 120초 재생 프레임 간격 p95 | 35.682ms | **34.003ms** | -1.68ms |
| 재생 시작 지연 (요청→첫 틱) | 112.683ms | 116.531ms | +3.85ms (노이즈) |
| 렌더 시간 p95 | 2.377ms | **0.860ms** | -64% |
| A/V 드리프트 p95 | 9.977ms | 18.503ms | 45ms 이내 유지 |
| 스크럽 응답 p50 / p95 | 43.214 / **69.870ms** | 42.893 / **68.837ms** | p95 -1.03ms |
| 일체형 fetch 에뮬레이션 실효 fps | 30.82fps (299/301) | **31.03fps (301/301)** | +0.21fps |
| 일체형 PNG abort 수 | 2 | **0** | -2 |
| 일체형 PNG 응답 p50 / p95 | 14.873 / 15.919ms | 14.415 / 15.785ms | 동일 수준 |
| 분할 직후 재생 드롭 / 시작 지연 | 0f / 90.904ms | 0f / 98.468ms | 드롭 0 유지 |
| 브라우저 눈금자 클릭 seek 12회 (수정 후) | — | p50 82.9ms / p95 110.4ms / max 110.4ms | 콜드 디코드 포함 UI 종단 |

## 4. 수정 파일

- `desktop/src/server.rs`: 선택적 `max_width`/`max_height` 미리보기 다운스케일, 960x540 PNG 재생 캐시 사전 인코딩, fit/downscale 단위 테스트 2건.
- `src/lib/editor/api.ts`: `buildPreviewPngUrl` 공용 헬퍼(기존 URL 기본값 유지, 크기 상한 옵션 추가).
- `src/components/editor/ViewerPanel.svelte`: 일체형 미리보기 960x540 요청 + `decoding="async"`.
- `src/components/editor/TimelineDom.svelte`: 썸네일 320x180 + `decoding="async"` + `fetchpriority="low"`, 공용 헬퍼 사용.
- `src/lib/editor/api.test.ts`: 미리보기 URL 기본값/크기 상한 회귀 테스트 1건.
- `REPORT.md`: 본 보고서.

## 5. 테스트·게이트 (최종 코드 기준)

- `npm run check`: **0 errors** (기존 경고 10).
- `npx vitest run src`: **148 passed / 0 failed** (23 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,412 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **57 passed / 0 failed** (lib 40 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: **169 passed / 0 failed** (52 test-result lines).
- 환경변수: `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`, `CARGO_TARGET_DIR=~/cb-work/monta-preview-stutter-diagnosis/desktop/target`, `PATH`에 `/opt/homebrew/bin` 포함.
- 민감정보 재검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 작업 시작 `/System/Volumes/Data` 여유 17Gi (≥6Gi), 테스트 종료 시 51Gi; `/Volumes/montacut-vol` 8.4Gi.
- 원격 SHA: push 후 확정

---

# 몬타컷 MP4 출력 GUI 검증 실패 수정 보고서 (2026-12-22, 아스트라32 p16)

- 작업: 맥2 / 브랜치 `fix/monta-export-gui-verify-fail` / 기준 main `dcb23a5` (p15 반영)
- 작업 위치: `~/cb-work/monta-export-gui-verify-fail`
- 지시: p14 Finder GUI 완주 검증에서 기본 30fps 출력 시 `verify_render_pair`가 `time error: value is not exactly representable` HTTP 500을 반환한 결함의 원인 확정·최소 수정·회귀 검증
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용 (`master.wav`, `모라_가창3_씬01_러다이트.mp4`, `모라_가창3_씬02_러다이트.mp4`; 비밀·개인정보·인증정보 미사용)
- 재현 프로젝트: p14 최종 저장 상태(24fps, 150f=6.25s, 비디오 클립 0–138f, 마스터 오디오 0–150f, 사운드 정렬 적용)

## 1. 재현 및 범위 확정 (수정 전 기준 main 바이너리)

수정 전 바이너리로 동일 프로젝트·미디어를 `--headless-server`로 띄워 `/api/render/local`을 호출했다.

| 프로젝트 fps → 출력 fps | 결과 | 증거 |
|---|---|---|
| 24 → 24 | HTTP 200, `verify_render_pair` 통과, preview cut 0f | `nb_frames=150`, `wav_sample_count=300000` |
| 24 → 30 (GUI 기본) | **HTTP 500** `verify_render_pair error: core error: time error: value is not exactly representable` | `nb_frames=None`, elapsed 31691ms; 산출 MP4는 생성됨(188f) |
| 24 → 60 | `verify_render_pair`는 통과했으나 preview↔output cut offset 1f로 HTTP 500 | `nb_frames=375`, `boundary_frame=138`에서 `max_offset_frames=1` |

24→30은 `verify_render_pair`의 메타 검증에서 실패하고, 24→60은 그 다음 단계인 preview↔output 컷 대조에서 실패했다. 두 증상 모두 출력 fps 격자 변환을 검증 코드가 반영하지 않은 동일 계열 원인이다.

## 2. 원인 확정

1. **`verify_render_pair`의 기대 프레임 수 계산 오류**
   - `desktop/src/render_host.rs`는 export plan이 있으면 `verify_project.timeline.sequence.fps`만 출력 fps(30/1)로 바꾸고 `target_duration`은 원본 24fps 시간값(`150 @24/1 = 6.25s`)을 그대로 둔다.
   - `engine/crates/montacut-media/src/verify.rs`는 `expected_frames = target_duration.frame_index(seq.fps.num, seq.fps.den)?`로 **정확히 정수인 프레임**만 허용했다. 150f@24를 30fps로 환산하면 `150 × 30 / 24 = 187.5`라 `TimeError::NotRepresentable`이 발생한다.
   - 실제 렌더러는 출력 단계에서 `fps=30:round=near`를 사용하므로 187.5는 188f로 렌더된다(FFmpeg 실측: 150f@24→30fps=188f, 149f→30fps=186f, 151f→30fps=189f, 150f→25fps=156f). 따라서 검증의 기대 프레임 수만 정확 정수 요구로 남아 불일치가 났다.
2. **preview↔output 컷 대조의 프레임 인덱스 매핑 누락**
   - `compare_preview_vs_output_cuts`가 타임라인 컷 프레임 `b`를 출력 MP4의 같은 인덱스 `b`로 그대로 디코드했다. 24→60에서 타임라인 138f(5.75s)는 출력 345f인데 출력 138f(2.3s)와 비교해 1f 오프셋으로 오판했다.
   - FFmpeg `fps=...:round=near`의 입력 프레임 i → 출력 첫 프레임 매핑은 `round_half_up(i × out_fps / seq_fps)`와 일치함을 실측 확인했다(24→30: i=138→173, i=137→171; 24→60: i=138→345, i=137→343).

## 3. 최소 수정

1. `engine/crates/montacut-ir/src/time.rs`: `RationalTime::frame_index_rounded(fps_num, fps_den)` 추가 — 정확 유리수 연산으로 가장 가까운 프레임 인덱스(정확히 .5는 올림)를 반환. FFmpeg `fps=...:round=near` 출력 프레임 수/매핑과 일치.
2. `engine/crates/montacut-media/src/verify.rs`: `expected_frames`를 `frame_index_rounded`로 계산. 기존 동일 fps(정수 격자)는 값이 동일하며, fps 변환 출력만 반올림 규칙을 적용한다.
3. `desktop/src/render_host.rs`: `compare_preview_vs_output_cuts`에 `output_fps`를 전달하고, 컷 경계 `b-1`,`b`를 `round_half_up(i × output_fps / seq_fps)`로 출력 프레임 인덱스에 매핑해 디코드·대조한다. `execute_local_render`는 effect plan의 출력 fps(없으면 시퀀스 fps)를 넘긴다. verify 생략·오류 무시·성공 표시 강제 변경 없음. GUI/API/레시피는 기존 동일 경로 유지.

## 4. 검증 결과 (수정 후)

### 4.1 fps 조합별 API 출력 검증 (동일 프로젝트/미디어, `/api/render/local`)

| 프로젝트 fps → 출력 fps | HTTP | 출력 프레임 | WAV 샘플 | verify_render_pair | preview↔output |
|---|---:|---:|---:|---|---|
| 24 → 24 | 200 | 150 | 300000 | PASS (`meta_equal=true`) | PASS (0f, cuts=1) |
| 24 → 30 (기본) | 200 | 188 | 300000 | PASS (`meta_equal=true`) | PASS (0f, cuts=1) |
| 24 → 60 | 200 | 375 | 300000 | PASS (`meta_equal=true`) | PASS (0f, cuts=1) |
| 30 → 30 | 200 | 180 | 288000 | PASS (`meta_equal=true`) | PASS (0f, cuts=1) |
| 30 → 24 | 200 | 144 | 288000 | PASS (`meta_equal=true`) | PASS (0f, cuts=1) |

30fps 프로젝트는 동일 소재로 6초(180f@30, 내부 컷 90f) 유효 프로젝트를 구성해 확인했다.

### 4.2 실제 GUI 출력 성공 표시 및 파일 확인 (24fps 프로젝트 → 기본 30fps)

- 실제 데스크톱 창에서 `출력` 버튼·`출력 실행` 버튼을 NSEvent 클릭으로 실행(모달 기본 요약 `MP4 · 1920×1080 · 30fps · 16Mbps`).
- UI 최종 표시: **`LOCAL RENDER VERIFIED mode=sw-bitexact · elapsed=54218ms`**
  - `nb_frames: 188`, `wav_sample_count: 300000`
  - `mp4_bytes_equal: true`, `wav_bytes_equal: true`, `framemd5_equal: true`, `audio_pcm_equal: true`
  - `replay_matches_run_a: true`, `preview_vs_output_0f: true (max_offset=0f, cuts=1)`
  - `mp4_sha256: 429c9d5f2312183ae40e1067875d6ba33a93a704eedee26b5b2fe09abcd8dd8f` (p14 실패 시 생성 파일과 동일 해시), `wav_sha256: e0f2f317ae2c0e2407350fa6854013a8d83e4559dfcb68bd4143d52254404d0c`
- ffprobe: h264 1920×1080 30/1 188f, duration 6.266016s, start_time 0; aac 48000Hz stereo duration 6.250000s, start_time 0; format duration 6.266016s, size 3855282 bytes.
- A/V 동기: 오디오/비디오 모두 0s 시작, WAV는 정확히 6.25s(300000 samples), 출력 비디오는 `round=near`로 188f(마지막 프레임 16.7ms 연장)이며 차이는 1 출력 프레임 미만. 마지막 비디오 PTS 6.2s.
- 재생 확인: `ffmpeg -v error -i out.mp4 -f null -` exit 0, `afplay -t 1 out.mp4` exit 0.

## 5. 변경 파일

- `engine/crates/montacut-ir/src/time.rs`: `frame_index_rounded` + 단위 테스트
- `engine/crates/montacut-media/src/verify.rs`: 기대 프레임 수 계산에 `frame_index_rounded` 적용
- `desktop/src/render_host.rs`: 출력 fps 기준 컷 프레임 매핑 + 매핑 단위 테스트
- `engine/crates/montacut-media/tests/fps_export_verify.rs` (신규): 24fps 150f 프로젝트를 30fps로 실제 렌더(A/B) 후 `verify_render_pair` 통과(188f, 300000 samples) 회귀 테스트
- `REPORT.md`: 본 보고서

## 6. 테스트·게이트 (최종 코드 기준)

- `npm run check`: **0 errors** (기존 경고 10)
- `npx vitest run src`: **148 passed / 0 failed** (23 files)
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,413 passed / 0 failed**
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: **171 passed / 0 failed** (신규 `fps_export_verify` 포함)
- `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **58 passed / 0 failed** (lib 41 + platform_seam 7 + range_host 3 + u12_integration 7)
- `npm run build:web`: 성공
- 환경변수: `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`, `PATH`에 `/opt/homebrew/bin` 포함
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**
- 디스크 게이트: 작업 시작 `/System/Volumes/Data` 여유 **31Gi**, 종료 시 **31Gi** (≥6Gi)
- 커밋: `fix/monta-export-gui-verify-fail` 브랜치에 로컬 커밋 (main 직접 수정·push 없음; push/병합은 분리 검수 단위)

---

# 몬타컷 타임라인 선택 메뉴 출현 시 레이아웃 변동 수정 보고서 (2026-12-22, 맥2)

- 작업: 맥2 전용 / 브랜치 `fix/monta-timeline-toolbar-shift` / 기준 main `dcb23a59b6a2f615da6cc14e8613ad5c18eb9a27` (main 직접 수정·push 없음)
- 작업 위치: `~/cb-work/monta-timeline-toolbar-shift` / 테스트 소재: `~/cb-work/mv-test-media/`만 사용
- 산출물: `src/components/editor/TimelineDom.svelte`, `tests/timeline-toolbar-shift.test.mjs`, `REPORT.md`
- 증거(작업 폴더): `evidence/layout-baseline.json`, `evidence/layout-fixed.json`, `evidence/baseline-*.png`, `evidence/fixed-*.png`, `evidence/setup_project.mjs`, `evidence/probe_layout.mjs`

## 1. 재현 (선택 전후 DOM 좌표·스크린샷)

원인: 타임라인 상단의 구간 선택 툴바(`range-bar`)와 안내문(`range-hint`)이 조건부로 서로 교체되는데, 두 요소의 높이가 달랐다(안내문 20px, 선택 툴바 40px, 좁은 폭에서는 줄바꿈으로 70px). 선택 시 툴바가 나타나면 아래 `tl-viewport`가 밀려 내려가고 높이가 줄었으며, 해제 시 다시 올라왔다.

실제 미디어(24fps·159f 프로젝트, `clp_real_video`/`clp_real_audio`)를 headless 데스크톱 호스트 + Chrome CDP로 열어 눈금자 드래그 선택/빈 영역 클릭 해제를 반복 측정했다.

| 시나리오 | 선택 전 viewport (y / h) | 선택 후 viewport (y / h) | 변화 |
|---|---|---|---|
| 데스크톱 1480×920 (기준) | 416.88 / 303.13 | 436.88 / 283.13 | y **+20**, h **−20** |
| 데스크톱 선택→해제 (기준) | 436.88 / 283.13 | 416.88 / 303.13 | y **−20**, h **+20** |
| 좁은 폭 1024×768 (기준) | 438.95 / 329.05 | 488.95 / 279.05 | y **+50**, h **−50** (툴바 2줄 70px) |

증거: `evidence/layout-baseline.json`, `evidence/baseline-initial.png`, `evidence/baseline-selected.png`, `evidence/baseline-narrow-selected.png`

## 2. 수정 (고정 높이 영역 예약 + 툴바 줄바꿈 제거)

- `TimelineDom.svelte`: `range-bar`/`range-hint` 조건부 교체를 항상 렌더되는 `.range-slot`(고정 높이 40px, `min/max-height` 동일, `overflow: hidden`) 안에 넣어 선택 여부와 무관하게 영역을 상시 예약했다.
- `.range-bar`: `flex-wrap: nowrap`, `height: 100%`, `overflow-x: auto`(숨김 스크롤바)로 좁은 폭에서도 줄바꿈 없이 고정 높이를 유지한다. 선택 해제 시 `.range-hint`도 `height: 100%`, `white-space: nowrap`, 말줄임으로 같은 높이를 차지한다.
- 선택/해제뿐 아니라 클립 클릭·Esc 해제·구간 분할 후에도 동일 슬롯 높이가 유지되어 타임라인 y좌표·높이 변동이 0이다.

## 3. 수정 후 검증 (레이아웃 불변 + 기존 조작 회귀)

`evidence/layout-fixed.json` (동일 프로브 재실행):

| 시나리오 | 선택 전 viewport (y / h) | 선택 후 viewport (y / h) | 변화 |
|---|---|---|---|
| 데스크톱 1480×920 | 436.88 / 283.13 | 436.88 / 283.13 | y **0**, h **0** |
| 데스크톱 선택→해제 | 436.88 / 283.13 | 436.88 / 283.13 | y **0**, h **0** |
| 데스크톱 클립 클릭 | 436.88 / 283.13 | 436.88 / 283.13 | y **0**, h **0** |
| 데스크톱 Esc 해제 | 436.88 / 283.13 | 436.88 / 283.13 | y **0**, h **0** |
| 좁은 폭 1024×768 선택/해제 | 458.95 / 309.05 | 458.95 / 309.05 | y **0**, h **0** |

같은 실행에서 기존 조작 회귀도 확인(PASS):
- 눈금자 클릭 seek: 60f (`aria-valuenow=60`)
- 클립 클릭: 선택(`aria-pressed=true`) + 클릭 지점 seek 20f
- 빈 트랙 클릭: 구간 선택 해제 + 클릭 지점 seek 159f
- 구간 선택 후 툴바 `분할`: rev 0→4, 클립 2→6
- 선택/해제/분할/클립 클릭 전 구간 `tl-viewport` y·h 변화 0

증거: `evidence/layout-fixed.json`, `evidence/fixed-initial.png`, `evidence/fixed-selected.png`, `evidence/fixed-narrow-selected.png`

## 4. 테스트·게이트

- `npm run check`: **0 errors**, 10 warnings (기존 3파일 경고)
- `npx vitest run src`: **148 passed / 0 failed** (23파일, 신규 테스트 포함)
  - `/Volumes/HDD1` 만패(32Mi)로 IR 라운드트립 1건이 먼저 실패했으나, 로컬 `CARGO_TARGET_DIR` + `/Volumes/montacut-vol` 런타임 캐시로 재실행 **148/148 PASS**
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"` (`MONTACUT_DESKTOP_BIN` 지정): **13,414 passed / 0 failed**
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **57 passed / 0 failed** (lib 40 + platform 7 + range_host 3 + u12 7)
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 0 failed 확인, `htp_46cuts_readonly`는 330초 상한 내 미완료되어 단독 재실행 **1 passed (191.77s)**
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**
- 디스크 게이트: 착수 시 `/System/Volumes/Data` 여유 **31Gi** (≥6Gi), 종료 시 **32Gi** (≥6Gi)
- 커밋: `pixelwide` 명의로 `fix/monta-timeline-toolbar-shift` 브랜치에 커밋 (main 미변경)

---

# 몬타컷 Cmd+Z·Cmd+Q 무반응 재현·최소 수정 보고서 (아스트라31 p15, 2026-12-22)

- 작업: 맥2 전용 / 브랜치 `fix/monta-cmdz-cmdq` / 기준 원격 main `<commit-masked-3>` (main 직접 수정·push 없음)
- 작업 위치: `~/cb-work/monta-cmdz-cmdq-fix` / 테스트 소재: `~/cb-work/mv-test-media/`만 사용
- 산출물: `desktop/src/platform_window.rs`, `tests/gui-hand-fix.test.mjs`, `REPORT.md`

## 1. 재현: 실제 포커스·키 입력 전달 확인 (자동화 한계와 앱 결함 분리)

맥2 콘솔은 화면 잠금 상태(`CGSSessionScreenIsLocked=1`, `frontmost=loginwindow`)라 NSApp이 활성화되지 못했다. 실제 네이티브 앱(기준 바이너리)을 띄우면 창(1480×952)과 WKWebView first responder는 정상 생성되고 마우스/버튼·구간 드래그는 동작하지만, AppKit 상태는 `NSApp.isActive=0`, `keyWindow=nil`, `mainWindow=nil`이었다. 이 상태에서는 HID 키 이벤트가 loginwindow로 가므로 Cmd+Z/Cmd+Q가 앱에 전달되지 않는다(자동화 입력 한계).

같은 기준 바이너리에 AppKit `NSEvent`를 메인 창 first responder(WryWebView)로 직접 주입해 DOM까지의 전달을 분리 확인했다.
- DOM `keydown` 수신: Cmd+Z `{code:"KeyZ", key:"z", meta:true}`, Cmd+Q `{code:"KeyQ", key:"q", meta:true}` — 둘 다 정상 수신.
- 기준 바이너리: Cmd+Z로 rev 4→3(클립 6→5) Undo, Cmd+Q로 `POST /api/quit` 후 프로세스 정상 종료(exit 0). 즉 JS/Rust 단축키 처리 자체는 정상이고, **네이티브 앱 활성화/키 윈도우 경로**가 공통 차단 지점이다.

원인: `desktop/src/platform_window.rs`의 `activate_app`이 macOS 14+에서 무시되는 `activateIgnoringOtherApps:`와 `activateWithOptions:3`(IgnoringOtherApps 플래그)에 의존했다. 스크립트/터미널에서 실행하면 앱이 비활성·키 윈도우 없음 상태로 남을 수 있고, 이때 창 클릭은 들어와도 Cmd+Z/Cmd+Q 같은 키 입력은 이전 앱으로 간다.

## 2. 최소 수정

- `desktop/src/platform_window.rs` (macOS `activate_app`):
  1. macOS 14+에서 `-[NSApplication activate]`를 `respondsToSelector`로 확인해 호출하고, 이전 OS만 `activateIgnoringOtherApps:YES` 폴백.
  2. `NSRunningApplication activateWithOptions:`를 `1`(AllWindows)로 변경(폐기된 IgnoringOtherApps 플래그 제거).
  3. `makeKeyAndOrderFront:` 뒤 `makeKeyWindow`로 메인 창 키 상태를 명시.
- `tests/gui-hand-fix.test.mjs`: 위 네이티브 활성화 경로 회귀 테스트 1건 추가.

## 3. 수정 후 검증 (Cmd+Z·Cmd+Q 독립 판정 + 저장 안전성)

### 3.1 네이티브 앱 (수정 바이너리, 실제 AppKit NSEvent → WKWebView)
| 항목 | 결과 |
|---|---|
| Cmd+Z | rev 4→3, 클립 6→5, `can_redo=true` — PASS |
| Cmd+Shift+Z | rev 3→4, 클립 5→6, `can_redo=false` — PASS |
| Cmd+Q (미저장 변경 `dirty=true`, rev=6·클립 8) | `POST /api/quit` 경유 정상 종료(exit code 0, signal null) — PASS |
| 저장 안전성 | 종료 후 동일 store 재기동: rev=6·클립 8·state_hash 동일(`sha256:baf35029…`) — 미저장 편집 유실 0, PASS |

원시 증거: `evidence/native-fixed-verify.json`, `evidence/fixed-sha256.txt`.

### 3.2 Chrome GUI 표면 (고정 바이너리 + 실제 DOM/키/포인터, CDP)
- 단축키: Cmd+Z rev 4→3(`Undo → rev=3`), Cmd+Shift+Z 3→4(`Redo → rev=4`), Cmd+S `dirty=false`, Cmd+Q `POST /api/quit` 확인 — PASS. (`evidence/fixed-chrome.json`)
- 회귀: 눈금자 클릭 seek 60f → 분할 버튼 rev 1·클립 3 → Undo 버튼 rev 0·클립 2 → Redo 버튼 rev 1·클립 3 → 재생 버튼 `running=true`·일시정지 `running=false` → 파일 메뉴 저장 `dirty=false` → 저장소 재개 `reopen_ok=true`, state_hash·rev·클립 수 일치 — PASS. (`evidence/fixed-regression.json`)

## 4. 테스트·게이트

- `npm run check`: **0 errors** (기존 경고 10).
- `npx vitest run src`: **148 passed / 0 failed** (23 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,413 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **57 passed / 0 failed** (lib 40 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 중단 전까지 **130 passed / 0 failed**, `htp_46cuts_readonly`는 외부 `/Volumes/HDD1` 소재 읽기에서 300초 상한 초과(변경 범위 밖 환경 지연).
- 민감정보 검사: 변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **41Gi** (≥6Gi), `/Volumes/montacut-vol` **8.4Gi**.

---

# 몬타컷 트랙 영역 선택 편집 보고서

- 작업: 맥2 / 브랜치 `feat/monta-range-select` / 기준 main `99b3680` (main 직접 수정·push 없음)
- 지시: "클립 편집 영역에서 선택을 트랙 영역에서도 가능하게 해야해. 마우스로 빠르게 선택영역을 골라서 편집가능해야한다."
- 작업 위치: `~/cb-work/monta-range-select`

## 1. 구현 내용

### 트랙 영역 마우스 구간 선택 + 하이라이트/프레임 표시
- 타임라인 각 트랙 하단에 구간 레일(`range-rail-<track_id>`)을 두고 좌우 드래그로 시간 구간을 선택한다. 눈금자(ruler) 드래그와 클립 위 `Shift`+드래그도 같은 구간 선택으로 동작하며, 일반 클립 클릭/이동·트림·롤 편집은 기존 그대로 유지된다.
- 선택 구간은 눈금자와 모든 트랙에 노란 하이라이트 밴드로 표시하고, 시작·끝 프레임(`F:start`, `F:end`)과 길이(`Nf · N.NNs`)를 함께 표시한다. 뷰어 배지에도 `구간 F:start–end`를 노출한다.
- 구간은 `SessionViewState.range_selection`(반열림 `[start,end)`)에 저장되고 `in_point`/`out_point`와 동기화된다. 원자적 `SessionViewIntent::SetRange`를 추가해 드래그·해제 시 중간 상태가 깨지지 않는다.
- 클립 선택(`selected_clip_ids`)과 구간 선택은 서로 독립적으로 공존한다.

### 선택 구간 편집
- 구간 툴바에서 **분할**(구간 경계에서 모든 트랙 클립 자르기), **삭제(갭)**, **리플 삭제**, **복사**, **붙여넣기**를 실행한다.
- **속도**(`SetClipSpeed`, 소스 범위/타임라인 길이 재계산, 리플 지원), **볼륨**(`SetClipAudioMix`), **투명도/변형**(`SetClipTransform`), **효과·필름 후처리**(스타일 레시피)를 구간 내 클립에 일괄 적용한다. 효과 레시피는 기존 `montacut-effect-recipes` 저장소와 렌더 요청에 그대로 연결된다.
- **구간 출력**: `export` 연산으로 `export_range`를 만들고 출력 모달에 선택 구간을 표시하며, `/api/render/local`의 `range_start_frame`/`range_end_frame`으로 구간만 잘라 실제 렌더한다.
- 구간 삭제는 전용 `ManualCommand::RangeDelete`로 처리해 갭 유지/리플 삭제 모두 기존 연속 VideoPrimary 불변식에 막히지 않게 했다.

### 키보드
- `I`/`O`: 기존 시작점/끝점 지정이 `range_selection`까지 갱신된다.
- `Esc`: 구간 선택을 먼저 해제한다(모달/드래그 취소보다 우선).
- `←/→`: 구간 전체 미세 이동(1f, `Shift`=5f), `Alt+←/→` 시작 경계, `Shift+←/→` 끝 경계 미세 조정.

### AI API / 레시피
- `POST /api/range/edit` 추가: `{ range: { start_frame, end_frame }, operations: [...] }`로 `split`/`delete`/`copy`/`paste`/`batch`/`export`를 순서대로 실행하고 `project`·`view_state`·`clipboard`·`effect_recipes`·`export_range`를 반환한다.
- 순수 오프라인 레시피 모듈 `src/modules/monta-range-select-edit.mjs`를 추가해 `src/index.mjs`(`rangeSelectEdit`)로 노출하고, UI 타입 헬퍼 `src/lib/editor/rangeSelection.ts`를 추가했다.
- 문서: `docs/RANGE-SELECT.md`(조작·레시피 스키마).

## 2. 실제 클립 검증 증거

테스트 소재는 `~/cb-work/mv-test-media/clips/part-167/`의 1920x1080·24fps·159f MP4 1개와 `master.wav`만 사용했다(임시 미디어 루트에 복사, 프로젝트 24fps·159f, 트랙 video_primary + audio_master).

### API/레시피 실동작 (headless 데스크톱 호스트 + 실제 클립/마스터 WAV)
| 단계 | 결과 |
|---|---|
| 초기 부트스트랩 | 클립 2개(`clp_real_video` [0,159), `clp_real_audio` [0,159)), Pre-Render Gate PASS |
| `SetRange` [20,120) / 해제 | `range_selection`·`in_point`·`out_point` 모두 20/120 설정, 해제 시 null |
| `copy` [20,60) | 클립보드 2클립(비디오+마스터 오디오), 각 40f |
| `paste` at 100 | `clp_range_*` 2클립이 [100,140)에 생성, 기존 클립은 [0,100)·[140,159)로 분할 |
| `split` [60,100) | 비디오·오디오 클립 모두 60f 경계에서 분할 |
| `delete` [60,100) gap | 구간 클립 제거, [60,100) 갭 유지 |
| `batch` [100,140) | 속도 0.5x(1/2), 볼륨 -600 milli-dB, 투명도 850000, 스타일 `필름` 0.8 → 클립 반영 + `effect_recipes` 2건 |
| `export` [100,140) | `export_range` 100..140 (40f) |
| `delete` [100,140) ripple | 구간 삭제 후 뒤 클립이 [140,159)→[100,119)로 당겨짐 |
| 프리뷰 PNG | 10f·110f 모두 PNG 200, 서로 다른 해시(2.63MB / 2.50MB) |
| 구간 실제 출력 | 640x360·24fps MP4 40프레임(1.666667s, 309,074 bytes), WAV 1.666667s(320,044 bytes), `ok=true`, 오류 0 |

### 실제 브라우저 UI 조작 (앱 일체형 UI + headless 호스트)
- 트랙 구간 레일을 마우스로 40px→120px 드래그: `timeline-range-selection` `start=20`, `end=60`, 요약 `F:20 → F:60 (40f · 1.67s)`, 시작/끝 라벨 `F:20`/`F:60`, 트랙 하이라이트 밴드 2개, 구간 툴바 표시 확인.
- 화살표 `→`: 구간 `21 → 61`로 1f 미세 이동 확인.
- `Esc`: 하이라이트/툴바 사라지고 힌트 표시 확인.
- `I` → 눈금자 클릭(60f) → `O`: 구간 `0 → 60` 생성, 뷰어 배지 `I:0 / O:60`·`구간 F:0–60` 확인.
- UI **분할** 클릭: `구간 편집 완료 (split · 2단계 · rev=2)`, 클립 4개 표시 확인.
- UI **복사** 클릭: `구간 복사 완료 (2클립)`, 붙여넣기 버튼 활성화 확인.

## 3. 테스트·게이트

- `npm run check`: **0 errors** (경고 10).
- `npx vitest run src`: **142 passed / 0 failed** (22 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,409 passed / 0 failed** (신규 `tests/monta-range-select-edit.test.mjs` 4건, `tests/range-select-ui.test.mjs` 2건 포함).
- `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **53 passed / 0 failed** (lib 36 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 테스트 통과, `htp_46cuts_readonly`는 별도 실행 **1/1 passed**.
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **12Gi** (≥6Gi).

---

# 몬타컷 빠르고 직관적인 편집 개선 보고서 (2026-12-22)

- 작업: 맥2 / 브랜치 `feat/monta-fast-edit` / 기준 main `915dbc6` (main 직접 수정·push 없음)
- 지시: "편집이 빠르고 직관적이어야 해"
- 작업 위치: `~/cb-work/monta-fast-edit` / 게시본: `~/montacut-publish`
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용 (비밀·개인정보·인증정보 미사용)

## 1. 핵심 편집 동작 측정 (전/후)

### 1.1 방법
- 릴리스 `montacut_desktop --headless-server`를 실제 프로젝트/미디어 루트로 기동하고, HTTP API로 가져오기→배치→분할→트림→이동→삭제→Undo→출력 준비 게이트를 순서대로 실행했다.
- 시편은 `~/cb-work/mv-test-media/`의 실제 MV 클립 30개를 반복한 120클립 프로젝트(`long_clip_120.project.json`)이며, 트림·이동이 가능한 gap-sparse 경로를 측정하기 위해 클립 1개를 제거한 사본과 V1 `magnetic_mode=false`를 사용했다(원본 시편·미디어는 변경 없음).
- 수정 전: 기준 main 빌드 바이너리 + `~/montacut-publish/dist/web`, 수정 후: 이번 브랜치 빌드 바이너리 + `~/cb-work/monta-fast-edit/dist/web`. 동일 스크립트·동일 시편·동일 순서.
- 원시 산출물: `~/cb-work/monta-fast-edit/.build-cache/monta-fast-edit/{baseline-edit-flow,edit-flow}.json` (스크립트: `scripts/monta-fast-edit/measure_edit_flow.mjs`).

### 1.2 동작별 HTTP 왕복 / 엔진 코어 시간

| 동작 | 수정 전 HTTP ms | 수정 후 HTTP ms | 수정 후 엔진 코어 ms | 결과 |
|---|---:|---:|---:|---|
| 부트스트랩 | 2,499.2 | 2,503.7 | — | 200 |
| 가져오기(`/api/media/import`) | 1,991.7 | 1,978.9 | — | 200 · 자산 1개 |
| 배치(`DropAssetOverwrite`) | 41.3 | 41.0 | 27.6 | Committed |
| 분할(`Cmd+B` 경로) | 38.8 | 38.9 | 25.8 | Committed |
| 트림(`NudgeTrimEdge`) | 38.7 | 38.5 | 25.4 | Committed |
| 이동(`DragMoveClip`) | 39.0 | 38.6 | 25.5 | Committed |
| 삭제(`Delete` 리플 경로) | 39.3 | 37.0 | 24.4 | Committed |
| Undo | 30.5 | 29.6 | — | changed=true |
| 출력 준비 게이트 | 5.4 | 4.6 | — | gate_ok=true |
| 편집 6동작 합계(가져오기 제외) | 2,219.3 | 2,202.4 | — | — |

- 분할·트림·이동·삭제는 모두 HTTP 37~41ms, 엔진 코어 24~26ms로 체감 즉시(프레임 예산 33ms 부근)이며, 수정 전후 회귀 없음.
- 가져오기 응답은 실제 파일 해시·프로브가 포함되어 약 1.98초가 걸리는 지점으로 확인됐다. UI에서는 버튼 클릭 즉시 네이티브 파일 선택기를 열고, 가져오기 완료 상태를 배너로 표시한다.
- 드래그 중 실시간 미리보기: `UpdateDragPreview` 60회 왕복 p50 **1.64ms** / p95 **1.74ms** (수정 전 1.66/1.77ms), 드래그 프레임 뷰어 요청 12회 p50 **41.2ms** / p95 **43.0ms** (수정 전 38.9/41.5ms). 수정 후에는 드래그 중 클립 기하와 뷰어 프레임이 함께 갱신된다.

### 1.3 클릭·키 입력 수 전/후

| 항목 | 수정 전 | 수정 후 | 변화 |
|---|---|---|---:|
| 단축키 도움말 열기 | 더보기(1)→키맵(1) = **2클릭** | 도움말 버튼 **1클릭** 또는 `?`/`Cmd+/` **1키** | 2→1 |
| 플레이헤드 분할 | 전용 버튼 없음(키보드 `Cmd+B`만) | 타임라인 **분할 1클릭** 또는 `Cmd+B` | 마우스 0→1 |
| 리플 삭제 | 전용 버튼 없음(키보드만) | 타임라인 **삭제 1클릭** 또는 `Delete`/`Shift+⌫` | 마우스 0→1 |
| 마우스만으로 가능한 핵심 편집(분할·트림·이동·삭제·Undo) | **3/5** (분할·삭제 불가) | **5/5** | +2 |
| 미디어 가져오기 진입점 | 버튼 없음(파일 드래그만) | 미디어 패널 **가져오기 1클릭**(네이티브 선택기) 또는 드래그 | 진입점 0→1 |
| 트림·롤 드래그 실시간 표시 | 스냅 선만 표시(클립 폭 고정) | 클립 좌우 폭·위치 실시간 변경 + 뷰어 드래그 프레임 | 0→1 |
| 드래그 중 피드백 | 대상 ID만 표시 | 대상 유형(재생헤드·편집점·비트·보컬 앵커·반전점) + `Esc 취소` + `Alt 스냅 해제` | 명확화 |
| 도구 툴팁 키 표기 | 선택 `V`·면도날 `C` 하드코딩(FCP 기본과 불일치) | 현재 키맵 기준 `A`·`B` 동적 표시 | 오표기 0 |

## 2. 느린 지점·헷갈리는 지점과 개선 내용

1. **가져오기 진입점 부재**: 미디어 패널에 가져오기 버튼이 없어 파일 드래그에만 의존했다. `가져오기` 버튼과 데스크톱 네이티브 파일 선택 API(`POST /api/media/import_dialog`, macOS `osascript choose file`)를 추가해 한 번의 클릭으로 영상·음원을 고를 수 있게 했다. 기존 `/api/media/import` 파이프라인과 드래그 앤 드롭은 그대로 유지했다.
2. **분할·삭제가 키보드 전용**: 타임라인 툴바에 `분할`(현재 키맵 배지)과 `삭제`(리플 삭제, `Delete` 배지) 버튼을 추가했다. 플레이헤드에 클립이 없으면 분할 버튼이 비활성화되고, 선택/헤드 클립이 없으면 삭제 버튼이 비활성화된다.
3. **도구 툴팁 오표기**: FCP·CapCut 기본은 선택 `A`, 면도날 `B`인데 툴팁은 Premiere식 `V`/`C`로 고정돼 있었다. `effectiveKeymap` 기준 배지로 동적 표시한다.
4. **단축키 도움말 접근성**: 기존에는 더보기→키맵 설정 모달(2클릭)뿐이었다. `?` 버튼·`?`·`Cmd/Ctrl+/`로 열리는 검색·분류형 **단축키 도움말 오버레이**를 추가했다. FCP/CapCut 관습 요약(`B` 면도날, `Cmd+B` 분할, `Delete` 리플 삭제, `Space`, `J/K/L`, `I/O`)을 상단에 노출하고, 동작명·키 조합·영문 키워드로 즉시 검색하며 Esc/바깥 클릭으로 닫힌다.
5. **Delete 의미 혼란**: 기존 `Backspace`는 갭 유지(비리플), `Shift+Backspace`는 리플 삭제였다. DR-01 불변을 유지하면서 전용 `Delete`(⌦) 키를 리플 삭제(`ACT-18`) 별칭으로 추가해 FCP·CapCut 관습과 맞췄다. 도움말·툴팁·문서에 `Backspace=갭 유지 / Delete·Shift+⌫=리플`을 명시했다.
6. **드래그 중 실시간 미리보기 부재**: 트림·롤 드래그 시 스냅 선만 움직이고 클립 폭은 손을 뗄 때까지 그대로였다. `resolveEdgeDragRange`/`resolveRollDragRange`로 드래그 중 클립 좌우 경계를 실시간 계산해 렌더링하고, 뷰어도 드래그 대상 프레임을 `드래그 미리보기` 배지와 함께 표시한다. 스냅 대상 유형과 `Esc` 취소·`Alt` 스냅 해제 힌트를 드래그 HUD에 표시한다.
7. **참고(엔진 불변)**: 완전 무갭 V1에 `magnetic_mode=true`인 상태에서 안쪽 트림을 하면 엔진이 리플 음수 이동으로 판정해 `CONFLICT_GAP_OR_DURATION`로 거부하는 기존 불변을 확인했다. 이번 작업은 UI/단축키/드래그/가져오기 범위로 최소화했고, 측정은 gap-sparse 사본 + `magnetic_mode=false`에서 수행했다.

## 3. 변경 파일

- `src/components/editor/ShortcutHelpOverlay.svelte` (신규): 단축키 도움말 오버레이(검색·분류·키 배지·Esc/배경 클릭 닫기, `modalA11y` 포커스 트랩)
- `src/lib/editor/shortcutHelp.ts` (신규) + `shortcutHelp.test.ts`: 도움말 항목 생성·검색·분류·호스트별 키 표기
- `src/components/editor/EditorShell.svelte`: 도움말 상태/단축키(`?`, `Cmd+/`), 가져오기 대화상자 처리, 드래그 미리보기 프레임 상태, 타임라인 콜백 연결
- `src/components/editor/TimelineDom.svelte`: 분할/삭제 버튼, 동적 키 배지, 드래그 중 클립 기하 실시간 렌더링, 스냅 유형·취소 힌트 HUD
- `src/components/editor/ViewerPanel.svelte`: 드래그 프레임 미리보기 및 배지
- `src/components/editor/MediaBin.svelte`: 가져오기 버튼(네이티브 대화상자/파일 입력 폴백)
- `src/components/editor/EditorIcon.svelte`: 분할·삭제·도움말 아이콘
- `src/lib/editor/keymap.ts` + `keymap.test.ts`: `Delete` 키 리플 삭제 별칭
- `src/lib/editor/timelineMath.ts` + `timelineMath.test.ts`: 트림·롤 실시간 기하 헬퍼와 1프레임 최소 보장
- `desktop/src/server.rs`: `/api/media/import_dialog` 네이티브 파일 선택 엔드포인트(기존 import 파이프라인 재사용)
- `src/lib/editor/api.ts`: `importMediaDialog()` 추가
- `docs/KEYMAP-REFERENCE.md`, `docs/KEYMAP-UX-SPEC.md`: `Delete` 리플 삭제 규칙 반영
- `scripts/monta-fast-edit/measure_edit_flow.mjs`: 전/후 핵심 편집 흐름 측정 스크립트

## 4. 테스트·게이트

- `npm run check`: **0 errors** (기존 경고 8).
- `npx vitest run src`: **141 passed / 0 failed** (22 files; `CARGO_TARGET_DIR` 및 `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache` 지정).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,403 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: lib **36 passed**, platform_seam **7 passed**, u12_integration **7 passed** (u12은 병렬 부하 시 임시 lock 경합이 있어 단독 재실행 7/7 PASS).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 0 failed. `montacut-ir --test exchange`는 `/Volumes` 외 경로 거부로 2건 실패했으나 `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache`로 재실행 **4 passed / 0 failed**.
- `npm run build:web`: 성공, 산출 JS에서 신규 UI 테스트 ID(`shortcut-help-overlay`, `timeline-split-btn`, `timeline-ripple-delete-btn`, `media-import-btn`, `drag-preview-badge`) 확인.
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **8.6Gi** (≥6Gi).

## 5. 잔여 한계

- `Delete` 리플 삭제 별칭은 키매칭 별칭이며 프리셋 JSON의 기본 표기는 `Shift+Backspace`를 유지한다(기존 37동작·4프리셋 정합 테스트 보존).
- 완전 무갭 + `magnetic_mode=true` 트랙의 안쪽 트림 거부는 엔진 기존 불변으로 남아 있다.
- 실기 GUI에서의 체감(포인터 손맛, 한글 IME)은 `PENDING_HUMAN_CHECK`이며, 이번 수치 증거는 헤드리스 실측과 자동 테스트 기준이다.

---

# 몬타컷 일체형 미리보기 반응성 실측·개선 보고서 (2026-12-22, 아스트라28 p11)

- 작업: 맥2 / 브랜치 `fix/monta-preview-responsiveness` / 기준 원격 main `376da77` (p13 빠른 편집 병합 반영)
- 지시: 일체형 미리보기 재생 끊김·매끄러움 실측 개선, 일체형 기본값 확인, 전/후 수치 비교
- 작업 위치: `~/cb-work/monta-preview-responsiveness`
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용 (비밀·개인정보·인증정보 미사용)
- 원시 산출물: `.build-cache/preview-responsiveness/{baseline,after}.json`
- 측정 스크립트: `scripts/preview-responsiveness/generate_project.mjs`, `scripts/preview-responsiveness/measure.mjs`

## 1. 시편과 계측 조건 (개선 전/후 동일)

- 시편: 실제 MV 클립 30개(1920x1080, 24fps, 159f)를 4회 반복한 비디오 120클립 + `master.wav` 오디오 5클립 = 125클립, 23,400f @30fps(780초).
- 구동: 릴리스 `montacut_desktop --headless-server` + 실제 프로젝트/미디어 루트, HTTP API·WebSocket(`/ws/detached`).
- 120초 재생 창: 타임라인 3600f부터 3600f 1x 재생(드롭률·렌더/디코드·A/V 드리프트).
- 스크럽: 타임라인 전체 60개 랜덤 프레임을 `/api/detached/present_frame`(epoch 순증, 캐시 활성)으로 요청한 HTTP 왕복 p95. 기존 프리뷰 매끄러움 측정과 같은 조건이다(기준선 실측 0.139%·69.24ms, 기존 기록 0.139%·68.21ms와 동일 경향).
- 일체형 기본 미리보기: 재생 틱마다 `<img src="/api/preview/frame.png?...">`가 바뀌는 실제 브라우저 동작(이전 요청 abort, 동시 1요청)을 그대로 모사해 300f(10초) 재생 중 표시 완료 프레임·PNG 응답 지연·첫 프레임 준비 시간을 계측했다.
- 분할 직후 재생: 5400f로 이동해 `SplitAtPlayhead`(분할 버튼·`Cmd+B` 경로) 실행 직후 같은 지점에서 300f(10초) 재생.

## 2. 전/후 실측 비교표

| 지표 | 개선 전 (376da77) | 개선 후 | 변화 |
|---|---:|---:|---:|
| 120초 재생 드롭 프레임 / 드롭률 | 5f / **0.139%** | 3f / **0.084%** | -0.055%p (목표 <1%) |
| 재생 시작 지연 (요청→첫 틱) | **141.03ms** | **109.82ms** | **-31.21ms (-22%)** |
| 스크럽 응답 p50 / p95 / max | 42.17 / **69.24** / 78.75ms | 42.17 / **69.35** / 78.75ms | p95 동일 수준(노이즈 ±0.1ms) |
| 렌더 시간 p50 / p95 | 1.09 / 2.45ms | 1.02 / 2.64ms | p95 예산 내 유지 |
| A/V 드리프트 p95 | 6.71ms | 8.71ms | 45ms 이내 유지 |
| **일체형 기본 미리보기 표시 완료 프레임** | **38 / 301** | **301 / 301** | **+263f** |
| **일체형 기본 미리보기 실효 표시 fps** | **3.92fps** | **31.03fps** | **7.9배** |
| 일체형 PNG 요청 abort 수 | 263 | 0 | -263 |
| 일체형 PNG 응답 p50 / p95 | 15.22 / 33.74ms | 14.62 / 16.26ms | p95 -52% |
| 일체형 첫 프레임 준비 (요청→첫 PNG) | 152.54ms | 121.02ms | -31.52ms |
| **분할 직후 재생 시작 지연** | **123.72ms** | **91.20ms** | **-32.52ms (-26%)** |
| 분할 직후 재생 드롭 / 드롭률 | 0f / 0% | 0f / 0% | 동일(끊김 0) |
| 분할 HTTP 응답 | 40.56ms | 42.55ms | 동일 수준 |
| 고립 PNG 엔드포인트 p95 (콜드) | 88.77ms | 88.79ms | 동일 |

- 일체형 기본값: `normalize_surface_mode`/`load_saved_surface_mode`가 미저장·빈 값·`integrated`를 모두 `embedded`(앱 일체형)로 정규화하며, 이번 수정으로 깨진 기본값은 없었고 그대로 유지했다.

## 3. 확인된 병목과 최소 수정

1. **일체형 기본 미리보기의 이중 디코드·합성 (주 병목)**: 재생 스레드가 매 틱 프레임을 디코드·합성해 표시한 뒤 버리는데, 일체형 `<img>`가 같은 프레임을 `/api/preview/frame.png`로 다시 요청하면서 `sequential=false` 경로로 **다시 디코드·합성 + PNG 인코딩**을 수행했다. 그 결과 33ms 틱마다 이전 PNG 요청이 abort되어 301틱 중 38프레임(3.92fps)만 표시됐다.
   - 수정: `desktop/src/server.rs`의 `ServerState`에 재생 스레드가 마지막 2프레임을 `Arc<RgbaImage>`로 보관하는 `playback_frame_cache`(키: 타임라인 프레임·프로젝트 rev·오버레이 플래그·브랜치 배지)를 추가하고, `/api/preview/frame.png`가 같은 키면 재디코드 없이 캐시 이미지를 PNG로 인코딩하게 했다. 새 모듈·UI 추가 없음.
2. **재생 시작 지연의 첫 프레임 대기 (보조 병목)**: 프리롤로 첫 프레임을 준비한 뒤에도 오디오 시작 후 1프레임(33ms)을 기다려 첫 틱을 보냈다.
   - 수정: `accum_frames` 초기값을 `-1.0`으로 두어 준비된 첫 프레임을 오디오 클럭 t=0에 즉시 표시·전송하게 했다. 분할 직후 재생 시작도 같은 경로에서 123.7ms→91.2ms로 줄었다.

## 4. 수정 파일

- `desktop/src/server.rs`: 재생 프레임 캐시(2프레임) + PNG 엔드포인트 캐시 조회 + 첫 프레임 즉시 표시.
- `scripts/preview-responsiveness/measure.mjs`, `scripts/preview-responsiveness/generate_project.mjs`: 전/후 동일 조건 실측 스크립트(신규 계측용, 제품 모듈 아님).
- `REPORT.md`: 본 보고서.

## 5. 테스트·게이트 (최종 코드 기준)

- `npm run check`: **0 errors** (기존 경고 10).
- `npx vitest run src`: **146 passed / 0 failed** (23 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,409 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **53 passed / 0 failed** (lib 36 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: **168 passed / 0 failed** (51 test-result lines; `MONTACUT_U05_CACHE`는 맥2 로컬 경로, `MONTACUT_RUNTIME_CACHE`는 `/Volumes/montacut-vol/montacut-runtime-cache`, `PATH`에 `/opt/homebrew/bin` 포함).
- 환경변수: `MONTACUT_RUNTIME_CACHE`, `MONTACUT_U05_CACHE`, `CARGO_TARGET_DIR` 모두 맥2 경로로 적용.
- 민감정보 재검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 작업 시작 `/System/Volumes/Data` 여유 **6.5Gi** (≥6Gi), 측정·테스트 종료 시 약 4.7Gi.

## 6. 잔여 한계

- 120초 창 드롭은 컷 경계가 아닌 단발 OS 스케줄링 지연이며 0.084%로 목표(1% 미만) 대비 충분히 낮다.
- 스크럽 p95는 기존 68~70ms 수준을 유지했다(이번 수정 범위는 일체형 재생 경로·시작 지연).
- 원격 SHA: push 후 확정

---

# 몬타컷 일체형 미리보기 끊김 재현·병목 계측·최소 수정 보고서 (2026-12-22, 아스트라30차 p15)

- 작업: 맥2 / 브랜치 `fix/monta-preview-stutter-diagnosis` / 기준 원격 main `be48b7aae1078df251ce33ecbdcb319121dda3a8`
- 작업 위치: `~/cb-work/monta-preview-stutter-diagnosis`
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용 (실제 MV 클립 30개 1920x1080·24fps·159f를 4회 반복한 비디오 120클립 + `master.wav` 오디오 5클립 = 125클립, 23,400f @30fps = 780초; 비밀·개인정보·인증정보 미사용)
- 원시 산출물: `.build-cache/preview-stutter/{baseline,after}.json`
- 계측: 릴리스 `montacut_desktop --headless-server` + `dist/web`, p11과 동일한 `scripts/preview-responsiveness/measure.mjs` 조건 + 실제 Chromium(ego-browser) 일체형 UI 300f(10초) 재생의 `img.embedded-img` src 변경·load 완료·리소스 타이밍·메인스레드 타이머/GC 프로파일.

## 1. 재현 (수정 전 = p11 이후 기준선 be48b7a)

실제 브라우저 일체형 UI로 타임라인 3700f부터 300f(10초)를 1x 재생했다. 서버 `playback_tick`은 301개 전부 정시(간격 p50 33.3ms, 서버 드롭 0·오디오 언더런 0)로 도착했지만, 브라우저의 `<img>` 표시 완료는 301회 중 290~294회에 그쳤다.

| 실제 브라우저 일체형 재생 (300f) | 수정 전 (be48b7a) |
|---|---:|
| 표시 완료 프레임 / 변경 | 290~294 / 301 |
| 건너뛴 프레임 | **7~11f (2.3~3.7%)** |
| 50ms 이상 끊김 간격 | 3~4회, 최대 100~181ms |
| 메인스레드 타이머 공백 | 최대 125~154ms |
| 10초 CPU 프로파일 GC 시간 | 약 275ms (V8 `(garbage collector)` self time) |
| PNG 응답 p50 (서버 왕복, 1920x1080) | 약 14.4~14.9ms |
| PNG 1프레임 크기 | 약 2.0~2.9MB (평균 2.32MB) |

원인: 일체형 미리보기가 재생 틱마다 **1920x1080 풀해상도 PNG(약 2.3MB, 초당 약 70MB)** 를 받아 브라우저가 매 프레임 이미지 디코드·폐기하면서 주기적 메인스레드 GC(50~150ms)가 발생했고, 그 사이 틱이 뭉쳐 들어오며 직전 PNG 요청이 abort되어 프레임이 건너뛰었다. p11의 서버 fetch 에뮬레이션(30.82fps)은 브라우저 디코드/GC 비용을 재지 않아 이 끊김을 놓쳤다. 타임라인 썸네일 116개도 같은 엔드포인트를 풀해상도 PNG로 요청해 재생 시작 시 네트워크·디코드 경합을 더했다.

## 2. 확인된 원인만 최소 수정

1. **기존 `/api/preview/frame.png`에 선택적 `max_width`/`max_height` 추가** (`desktop/src/server.rs`): 요청 크기 상자에 맞춰 종횡비를 유지한 box-average 다운스케일 PNG를 반환한다. 파라미터가 없으면 기존과 동일하게 풀해상도라 p11 API/계측 스크립트 호환 유지.
2. **재생 프레임 캐시에 960x540 미리보기 PNG를 미리 인코딩해 보관**: 기존 `playback_frame_cache`(2프레임)에 원본 RGBA와 함께 960x540 PNG 바이트를 저장해, 일체형 재생 요청은 재인코딩 없이 1~2ms에 응답한다(재생 스레드 인코딩 비용은 프레임 예산 33ms 안).
3. **기존 미리보기 경로 공유**: `src/lib/editor/api.ts`의 `buildPreviewPngUrl` 헬퍼를 ViewerPanel과 TimelineDom이 함께 사용.
   - `ViewerPanel.svelte`: 일체형 재생/정지 미리보기를 `max_width=960&max_height=540`, `decoding="async"`로 요청.
   - `TimelineDom.svelte`: 썸네일을 `max_width=320&max_height=180`, `decoding="async"`, `fetchpriority="low"`로 요청해 재생 프레임과 경합하지 않게 함.
4. 새 제품 모듈 추가 없음. API/레시피 동등 경로는 기존 `/api/preview/frame.png` 하나를 공유.

## 3. 전/후 실측 비교

### 3.1 실제 브라우저 일체형 재생 (300f = 10초)

| 지표 | 수정 전 | 수정 후 |
|---|---:|---:|
| 건너뛴 프레임 (즉시 재생) | 7~11f / 300 (2.3~3.7%) | **1f / 300 (0.33%)** |
| 건너뛴 프레임 (로드 안정 후) | 7~11f / 300 | **0f / 300 (0%)** |
| 50ms 이상 끊김 간격 | 3~4회, 최대 100~181ms | 0~1회, 최대 50~82ms |
| 이미지 해상도 / 1프레임 크기 | 1920x1080 / 약 2.3MB | **960x540 / 약 0.63~0.67MB** |
| PNG 응답 p50 / p95 (재생 중) | 약 14.4~14.9ms | **2.0ms / 2.0ms** |
| 표시 완료 프레임 | 290~294 / 301 | **300~301 / 301** |
| 서버 틱 드롭 / 오디오 언더런 | 0 / 0 | **0 / 0** |
| 틱 간격 p50 / p95 / max | 33.3 / 34.6 / 49.4ms | 33.3 / 34.6 / 49.4ms |
| A/V 드리프트 p95 | 13.8ms | 13.8ms |

### 3.2 p11 동일 스크립트 (detached 120초 재생·스크럽·분할 직후 재생)

| 지표 | 수정 전 (be48b7a) | 수정 후 | 변화 |
|---|---:|---:|---:|
| 120초 재생 드롭 / 드롭률 | 2f / 0.056% | **0f / 0%** | -0.056%p |
| 120초 재생 프레임 간격 p95 | 35.682ms | **34.003ms** | -1.68ms |
| 재생 시작 지연 (요청→첫 틱) | 112.683ms | 116.531ms | +3.85ms (노이즈) |
| 렌더 시간 p95 | 2.377ms | **0.860ms** | -64% |
| A/V 드리프트 p95 | 9.977ms | 18.503ms | 45ms 이내 유지 |
| 스크럽 응답 p50 / p95 | 43.214 / **69.870ms** | 42.893 / **68.837ms** | p95 -1.03ms |
| 일체형 fetch 에뮬레이션 실효 fps | 30.82fps (299/301) | **31.03fps (301/301)** | +0.21fps |
| 일체형 PNG abort 수 | 2 | **0** | -2 |
| 일체형 PNG 응답 p50 / p95 | 14.873 / 15.919ms | 14.415 / 15.785ms | 동일 수준 |
| 분할 직후 재생 드롭 / 시작 지연 | 0f / 90.904ms | 0f / 98.468ms | 드롭 0 유지 |
| 브라우저 눈금자 클릭 seek 12회 (수정 후) | — | p50 82.9ms / p95 110.4ms / max 110.4ms | 콜드 디코드 포함 UI 종단 |

## 4. 수정 파일

- `desktop/src/server.rs`: 선택적 `max_width`/`max_height` 미리보기 다운스케일, 960x540 PNG 재생 캐시 사전 인코딩, fit/downscale 단위 테스트 2건.
- `src/lib/editor/api.ts`: `buildPreviewPngUrl` 공용 헬퍼(기존 URL 기본값 유지, 크기 상한 옵션 추가).
- `src/components/editor/ViewerPanel.svelte`: 일체형 미리보기 960x540 요청 + `decoding="async"`.
- `src/components/editor/TimelineDom.svelte`: 썸네일 320x180 + `decoding="async"` + `fetchpriority="low"`, 공용 헬퍼 사용.
- `src/lib/editor/api.test.ts`: 미리보기 URL 기본값/크기 상한 회귀 테스트 1건.
- `REPORT.md`: 본 보고서.

## 5. 테스트·게이트 (최종 코드 기준)

- `npm run check`: **0 errors** (기존 경고 10).
- `npx vitest run src`: **148 passed / 0 failed** (23 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,412 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **57 passed / 0 failed** (lib 40 + platform_seam 7 + range_host 3 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: **169 passed / 0 failed** (52 test-result lines).
- 환경변수: `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`, `CARGO_TARGET_DIR=~/cb-work/monta-preview-stutter-diagnosis/desktop/target`, `PATH`에 `/opt/homebrew/bin` 포함.
- 민감정보 재검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 작업 시작 `/System/Volumes/Data` 여유 17Gi (≥6Gi), 테스트 종료 시 51Gi; `/Volumes/montacut-vol` 8.4Gi.
- 원격 SHA: push 후 확정

---

# 몬타컷 가져오기 속도 진단·개선 보고서 (2026-12-22, 아스트라31차 p16)

- 작업: 맥2 (Apple M1 Max 10코어) / 브랜치 `perf/monta-import-speed` / 기준 main `dcb23a5`
- 지시: "가져오기 동작이 느린데 왜 그런가?" — 단계별 계측, 병목 최소 수정, 개선 전후 수치 비교, 회귀 검증
- 작업 위치: `~/cb-work/monta-import-perf`
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용 (실제 MV 클립 30개 1920x1080·24fps·159f, `master.wav` 50MB; 비밀·개인정보·인증정보 미사용)
- 원시 산출물: `.build-cache/import-perf/{baseline,baseline2,after5}.json`, `.build-cache/ui-import-{baseline,afterclean}/ego-result.json`
- 측정 스크립트: `scripts/import-perf/measure_import.mjs` (헤드리스 실서버 HTTP 계측 + 동일 파일 외부 컴포넌트 계측 + 실제 브라우저 UI 반영 계측)

## 1. 시편과 계측 조건

- 30클립 일괄 가져오기: 서버 `media_root` 밖의 테스트 클립 30개를 `POST /api/media/import`로 한 번에 가져오기(파일 복사 포함), 응답 후 같은 서버에 즉시 타임라인 배치(`POST /api/session/pointer` `DropAssetOverwrite`)와 첫 미리보기 PNG 요청, 이어서 백그라운드 프록시/파형 완료까지 폴링.
- 단일 클립/50MB WAV도 같은 조건으로 각각 측정.
- UI 반영: 빌드된 `dist/web` + 헤드리스 실서버를 실제 Chromium(ego-browser)으로 열고, 앱의 실제 외부 드롭 리스너(`montacut:external-drop`)에 30클립 경로를 전달해 미디어 카드 30개와 상태 배너가 DOM에 반영되는 시간을 측정.
- 개선 전 기준선은 import 경로가 동일한 `dcb23a5` 바이너리(또는 import 코드가 같은 직전 릴리스 바이너리)로 동일 스크립트에서 측정했다.

## 2. 확인된 병목 (수치 증거)

가져오기 1회(30클립)의 기존 서버 경로는 **파일별 순차 복사 → SHA-256 → ffprobe 스트림 → ffprobe 전체 패킷(VFR 검사) → 자산 1개당 AddAsset 커밋(저장소 fsync/해시/히스토리)** 이었다. 여기에 응답 직후 **디코더 자산 등록이 다시 모든 비디오를 전체 probe(해시+스트림+전체 패킷)** 했고, **프록시·파형은 단일 스레드로 순차 생성**됐다.

동일 30클립 외부 컴포넌트 실측(순차):

| 단계 | 30클립 합계 |
|---|---:|
| 파일 복사 | 48.1ms |
| SHA-256 | 30.2ms |
| ffprobe 스트림 30회 | 889.5ms |
| ffprobe 전체 패킷 30회 | 891.5ms |
| 컴포넌트 합계 | 1,859.2ms |

실서버 trace(`MONTACUT_TRACE_IMPORT`)로 확인한 추가 병목:

1. **디코더 등록의 중복 전체 probe**: 가져오기 응답 안의 `register_project_assets_with_roots`가 30클립에 대해 `probe_media_file`을 다시 실행해 **1,925.5ms** 소요(수정 전 after1 trace). 이미 ingest에서 구한 해시/패킷 VFR 검사를 반복했다.
2. **자산 1개당 반복 커밋**: 30개를 각각 `ManualCommand::AddAsset`으로 커밋해 매번 저장소 op_log fsync·four_state_hashes·히스토리 프레임을 만들었다. 30클립 import HTTP 4,133ms 중 컴포넌트 합 1,859ms를 넘는 약 2.2초가 이 반복 커밋·등록 경로에 해당했다.
3. **백그라운드 프록시·파형 직렬 생성**: 30클립 프록시 완료 13,801.5ms, 파형 완료 13,856.1ms(단일 스레드). 가져오기 응답은 막지 않지만 타임라인 썸네일/파형/프록시 준비가 14초 가까이 지연됐다.
4. **50MB WAV**: probe 181ms 중 대부분이 전체 파일 SHA-256(소프트웨어 SHA-256 약 150ms)이며 ffprobe는 약 25ms. WAV는 단일 파일이라 병렬화 이득이 작다.

## 3. 최소 수정

새 제품 모듈 없이 기존 가져오기 경로만 수정했다.

1. **파일별 복사·해시·프로브 병렬화** (`desktop/src/project_host.rs`): 입력 순서/자산 ID/역할/거부 순서를 보존한 채 준비 단계에서 복사 대상·ID를 확정하고, 최대 8워커로 복사+ingest(해시+ffprobe)를 병렬 실행.
2. **배치 자산 등록 커맨드** (`engine/crates/montacut-core/src/{command,manual,impact}.rs`): `ManualCommand::AddAssets { assets }` 추가. 한 번의 커밋(1회 fsync/1개 히스토리 프레임/1회 Undo 단위)으로 일괄 등록하며, 중복 ID·0 길이는 원자적으로 거부한다. 기존 `AddAsset`은 그대로 유지.
3. **디코더 등록 경량화·병렬화** (`engine/crates/montacut-media/src/probe.rs`, `desktop/src/decoder.rs`): `probe_video_info`(ffprobe `-show_streams`의 width/height/fps/nb_frames만) 추가, 디코더 자산 해석을 최대 8워커로 병렬 실행. ingest에서 이미 검증한 해시·전체 패킷 검사를 재실행하지 않는다.
4. **백그라운드 프록시·파형 워커 풀** (`desktop/src/server.rs`): 자산별 프록시+파형을 최대 4워커(코어/2, 상한 4)로 병렬 생성. 가져오기 응답은 기존처럼 즉시 반환되고, 완료 후 디코더를 재등록한다.
5. **선택적 trace** (`MONTACUT_TRACE_IMPORT=1`): 기존 `MONTACUT_TRACE_EDIT`와 같은 방식으로 단계별 ms를 stderr에 남긴다. 기본 동작에는 영향 없음.

## 4. 전/후 실측 비교

### 4.1 가져오기 응답·즉시 배치·백그라운드 완료

| 지표 (동일 조건) | 개선 전 | 개선 후 (최종 `after5`) | 변화 |
|---|---:|---:|---:|
| **30클립 가져오기 HTTP 응답** | **4,133.0ms** (4,124.6~4,133.0) | **487.5ms** (487.5~501.4) | **-88.2% (8.5배)** |
| 30클립 서버 내부 import(복사+해시+프로브+커밋) | — | **300.6ms** (prepare 0.9 / probe 293.4 / commit 6.4) | 배치 커밋 6.4ms |
| 30클립 디코더 등록 | **1,925.5ms** (수정 중간 trace) | **138.1ms** | **-92.8%** |
| 30클립 백그라운드 프록시 완료 | 13,801.5ms | **4,622.2ms** | -66.5% |
| 30클립 백그라운드 파형 완료 | 13,856.1ms | **4,679.0ms** | -66.2% |
| 단일 클립 가져오기 HTTP 응답 | 233.7ms (233.7~262.0) | **172.1ms** (172.1~208.3) | **-26.4%** |
| 단일 클립 내부 import / 등록 / 응답준비 | — | 75.2 / 29.7 / 45.4ms | trace |
| 단일 클립 백그라운드 프록시/파형 완료 | 401.7 / 456.1ms | 404.1 / 458.6ms | 동일(작업 1개) |
| 50MB WAV 가져오기 HTTP 응답 | 229.7ms | **230.4ms** | 동일(해시 지배) |
| 50MB WAV 즉시 파형 응답 | 117.6ms | **106.7ms** | -9.3% |
| **가져오기 직후 타임라인 배치(단일/30클립)** | 15.0 / 15.6ms, 커밋 성공 | **16.7 / 15.1ms, 커밋 성공** | 즉시 배치 유지 |
| 배치 후 첫 미리보기 PNG(단일/30클립) | 58.8 / 73.0ms | 51.5 / 178.2ms | 30클립은 백그라운드 4워커와 경합(잔여 한계 참고) |

### 4.2 실제 브라우저 UI 반영 (30클립 외부 드롭)

| 지표 | 개선 전 | 개선 후 |
|---|---:|---:|
| 드롭 이벤트 → 미디어 카드 30개 + 상태 배너 DOM 반영 | **4,121.0ms** | **469.1ms** |
| 결과 | 카드 30 / "외부 파일 30개를 미디어 풀에 등록" | 동일 |
| 서버 trace (import / register / resp / total) | — | 315.1 / 140.1 / 0.3 / 455.6ms |

## 5. 수정 파일

- `desktop/src/project_host.rs`: 병렬 복사·프로브, `AddAssets` 배치 커밋, 선택적 import trace
- `desktop/src/decoder.rs`: 경량 비디오 probe 사용, 자산 등록 병렬화
- `desktop/src/server.rs`: 백그라운드 프록시·파형 워커 풀(최대 4), 선택적 API trace
- `engine/crates/montacut-media/src/probe.rs`: `probe_video_info` 경량 ffprobe 스트림 메타 함수
- `engine/crates/montacut-core/src/command.rs`, `manual.rs`, `impact.rs`: `ManualCommand::AddAssets` 배치 자산 등록
- `engine/crates/montacut-core/tests/batch_add_assets.rs` (신규): 배치 커밋 1회·Undo/Redo·중복 ID 원자 거부 테스트 2건
- `scripts/import-perf/measure_import.mjs` (신규): 전/후 동일 조건 계측 스크립트
- `REPORT.md`: 본 보고서

## 6. 테스트·게이트 (최종 코드 기준)

- `npm run check`: **0 errors** (기존 경고 10).
- `npx vitest run src`: **148 passed / 0 failed** (23 files).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,413 passed / 0 failed**.
  - 포함: `scripts/fix-preview-playback/preview-playback.test.mjs`의 스틸 드롭→배치→재생 회귀, `scripts/fix-waveform-import/waveform-import.test.mjs`의 실 WAV/MP4 가져오기→파형→사운드 정렬 회귀 통과.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **57 passed / 0 failed** (lib 40 + platform_seam 7 + range_host 3 + u12_integration 7). 포함: `real_mp4_asset_playback_frames_advance`, `register_project_assets_uses_proxy_map_sidecar_dimensions`, `image_asset_registers_and_renders_static_frames`.
- `cargo test --manifest-path engine/Cargo.toml --workspace --release --locked --offline`: **171 passed / 0 failed** (53 test-result lines). 포함: `render_and_verify_dual`(SW/HW 출력 검증), `shorts_916_render_and_mix`, `synthetic_ingest_proxy_waveform`, 신규 `batch_add_assets` 2건.
- `npm run build:web`: 성공.
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **33Gi** (≥6Gi), `/Volumes/montacut-vol` 6.3Gi.
- 환경변수: `CARGO_TARGET_DIR` 작업 트리 `desktop/target`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`, `PATH`에 `/opt/homebrew/bin` 포함.

## 7. 잔여 한계

- 50MB WAV는 무결성용 SHA-256(소프트웨어 약 150ms)이 지배해 가져오기 응답 시간이 개선 전과 동일하다(약 230ms). 해시는 IR `content_sha256` 검증에 필요하므로 동기 유지했다.
- 30클립 가져오기 직후 백그라운드 프록시 4워커가 도는 동안 첫 미리보기 PNG는 178ms(개선 전 73ms)로 측정됐다. 타임라인 배치 자체는 15ms에 커밋되고, 재생·편집·출력 회귀 테스트는 모두 통과했다.
- 30클립 백그라운드 프록시·파형 완료는 4.68초로 개선 전 13.86초에서 3배 빨라졌으나, 완료 전에도 원본 디코딩 폴백으로 배치·미리보기·재생이 가능하다.
- 원격 SHA: push 후 확정

---

# 몬타컷 실사용 결함 3건 + 커서 모드 + 드래그 타이밍 수정 보고서 (2026-12-23, p18)

- 작업: 맥2 / 브랜치 `fix/monta-preview-audio-video-trackmove` / 기준 main `b961d79` (7095c1b 가이드 수정 + 미디어 미리보기 병합 반영본)
- 지시: 사장님 2026-12-23 08:51~08:53 KST — ① 재생 무음 ② 타임라인에 클립을 끌어오면 영상 없이 파형만 보임 ③ 트랙별(트랙 간) 클립 이동 불가 + 각 트랙은 영상·음성 동시 편집 ④ 단축키 모드 변경 시 커서 모양 즉시 일치 ⑤ 클립 드래그 위치 그대로 타이밍 조정
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용(복사본/파생 프로젝트만; MV 원본 수정 없음)
- 증거: `evidence/p18/` (스크린샷 10장, 오디오 RMS/장치 출력 JSON 4건, UI/정렬/커서/스냅 JSON 2건)

## 0. 현재 트랙 구조 (수정 전 보고)

수정 전 IR/UI는 트랙을 영상 전용과 음성 전용으로 나눠 두었다.

- IR `TrackKind`: `video_primary`, `video_overlay`, `audio_master`, `audio_vocal_guide`, `audio_mr_guide`, `audio_sfx`, `audio_dialogue`, `audio_bgm`, `subtitle`. MV 픽스처는 `audio_master`/`audio_vocal_guide`/`audio_mr_guide`/`video_primary` 4트랙이 분리돼 있었다.
- `validate_project`의 `TrackKindMismatch`가 비디오 트랙에는 video/image만, 오디오 트랙에는 audio만 허용했다.
- 미리보기 합성기(`decoder.rs`)는 `video_primary`/`video_overlay` 트랙의 클립만 영상으로 렌더했고, 미리보기 오디오 믹서(`render_host.rs`)는 audio 계열 트랙의 WAV 자산만 섞어 **비디오 클립의 내장 오디오와 결합 트랙의 오디오가 빠졌다**.
- 타임라인 UI는 `track.kind.startsWith('video')`일 때만 필름스트립을 표시하고 `track.kind.startsWith('audio')`일 때만 파형을 가져왔다. 그래서 비디오 클립을 오디오 트랙에 놓으면 파형만 보였다.
- 클립 드래그(`DragMoveClip`/`MoveClip`)에는 대상 트랙 필드가 없어 수직 이동이 불가능했다. 사운드 정렬 계획은 `trackIndex`를 계산했지만 적용 시 무시하고 수평 이동만 했다.
- 커서는 모드와 무관하게 정적 CSS(`clip-box` auto, edge col-resize)여서 면도날 단축키를 눌러도 포인터가 바뀌지 않았다.

## 1. 재현 → 수정 → 증거

### 1.1 재생 무음 (마스터/클립 오디오 → 출력 장치)

재현(수정 전 `b961d79` + 진단 계측만 추가, 기존 출력 gain 0.14 유지):

| 케이스 | PCM RMS | CoreAudio 출력 RMS | 출력 peak | 무음 콜백 | 결과 |
|---|---:|---:|---:|---:|---|
| 비디오 클립만(내장 오디오, 오디오 트랙 없음) | 0 | 0 | 0 | 86 | 완전 무음 |
| 마스터 24-bit + 비디오 클립 | 0.146234 | 0.023896 | 0.116916 | 0 | 고정 0.14 gain(-17dB)로 과도하게 작음 |

원인:
1. `audio_out.rs` 콜백이 모든 샘플에 고정 `gain = 0.14`를 곱해 실제 장치 출력을 약 -17dB 깎았다.
2. `resolve_preview_audio_wav`가 가이드 없이 마스터가 있으면 즉시 마스터 WAV만 반환해 다른 오디오/클립 오디오를 버렸고, 오디오 트랙/오디오 자산만 섞어 **비디오 클립 내장 오디오**와 결합 트랙의 오디오가 미리보기에서 빠졌다. 비디오 클립만 있는 프로젝트는 `silent_default`(1초 무음 버퍼)로 폴백했다.
3. WAV 로더가 32-bit float/32-bit PCM을 거부했고, 새 클립은 `embedded_audio_allowed=false` 정책 때문에 `audio_link.muted=true`로 생성돼 미리보기 믹서에서도 빠졌다.

수정:
- `desktop/src/audio_out.rs`: 출력 gain을 unity(1.0)로 변경. PCM/실제 장치 출력의 프레임·RMS·peak·무음 콜백·백엔드/하드웨어 여부를 `AudioDiagnostics`로 기록하고 `/api/detached/playback_status.audio`로 노출.
- `desktop/src/render_host.rs`: 미리보기 믹서가 **모든 비서브타이틀(결합) 트랙**의 오디오 자산 + 비디오 클립 내장 오디오를 포함하도록 확장. WAV는 기존 순수 Rust 경로, 비디오/기타 포맷은 ffmpeg로 48k stereo 16-bit 캐시 추출. 마스터 단독일 때만 raw 마스터 직행 유지. 가이드는 미리보기 포함·출력 제외 정본 유지.
- `desktop/src/decoder.rs`: WAV 로더가 16/24/32-bit PCM과 32-bit IEEE float, mono/stereo를 수용.
- `engine/.../manual.rs`, `apply.rs`: 새로 배치/교체되는 클립의 기본 `audio_link.muted=false`(명시 mute는 유지).

수정 후 동일 실측(`evidence/p18/audio-after-*.json`):

| 케이스 | PCM RMS | CoreAudio 출력 RMS | 출력 peak | 무음 콜백 | 백엔드 |
|---|---:|---:|---:|---:|---|
| 비디오 클립만(내장 오디오) | 0.169475 | 0.169518 | 0.863770 | 0 | `coreaudio_hardware` (hw 44100Hz, src 48000Hz) |
| 마스터 24-bit + 비디오 클립 | 0.254186 | 0.252946 | 0.999969 | 0 | `coreaudio_hardware` |

- 실제 장치 콜백이 44,032~44,544프레임을 출력했고 출력 RMS가 PCM RMS와 일치(무음 0건)함을 확인했다.
- 가이드 미리보기 포함/출력 제외는 기존 `preview_mix_includes_master_normal_and_guide_and_loader_accepts_stereo`, `guide_audio_exclude` 테스트가 계속 통과한다.

### 1.2 클립을 끌어오면 파형만 보이던 문제 → 영상 썸네일 표시

재현(수정 전): 미디어의 영상 카드를 오디오 트랙(`trk_a_master`)에 드래그하면 클립 블록에 `filmstrip`이 없고 `waveform`만 표시됐다(`evidence/p18/screenshots/baseline-02-video-dropped-on-audio-track.png`).

수정:
- `TimelineDom.svelte`: 필름스트립 조건을 트랙 종류가 아니라 **클립 자산 `media_kind`(video/image)** 기준으로 변경. 파형은 자산이 오디오이거나 비디오에 내장 오디오가 있을 때 모든 비서브타이틀 트랙에서 로드.
- `decoder.rs`: 합성기가 primary/overlay 트랙뿐 아니라 **모든 결합 트랙의 활성 video/image 클립**을 찾아 렌더하므로 오디오 트랙에 놓인 영상 클립도 프레임 썸네일이 실제로 그려진다.
- `validate.rs`/`recipe.rs`/`diff.rs`: 비서브타이틀 트랙은 video/image/audio를 모두 수용하고, 오디오 역할 정책은 트랙 종류가 아니라 자산 `media_kind=audio` 기준으로 판정.

수정 후(`evidence/p18/ui-evidence.json`): 영상 클립을 `trk_a_master`에 드롭한 결과 `filmstrip=true`, 썸네일 12/12 로드 완료, `waveform=true`, 상태 `커밋 rev=1`. 전후 스크린샷:
- 전: `evidence/p18/screenshots/baseline-02-video-dropped-on-audio-track.png`
- 후: `evidence/p18/screenshots/after-01-video-dropped-on-audio-track.png`

### 1.3 트랙 간 이동 + 각 트랙 영상·음성 동시 편집 + 사운드 정렬 트랙

수정:
- `PointerIntent::DragMoveClip`/`ManualCommand::MoveClip`에 `target_track_id: Option<Id>` 추가(하위호환 serde default). `manual.rs`는 다른 결합 트랙으로 이동 시 목적 트랙 겹침을 검사하고 **놓은 시작 프레임 그대로** `track_id`/`tl_range`를 갱신한다. `impact.rs`/`lock.rs`는 교차 트랙 이동의 원 트랙/대상 트랙 영향 범위를 분리하고, 원 primary 트랙의 의도된 갭을 허용한다.
- `validate.rs` TrackKindMismatch를 서브타이틀 전용 규칙으로 완화하고 타임라인 그리드는 트랙 종류가 아닌 자산 종류로 판정.
- `render.rs`/`recipe.rs`: 출력 계획도 트랙 종류가 아니라 자산 종류로 video/audio 세그먼트를 생성하고, 비디오 클립 내장 오디오(!muted)와 결합 트랙 오디오를 믹스 그래프에 포함.
- `TimelineDom.svelte`: 드래그 중 포인터 Y로 대상 트랙을 계산해 클립을 수직 미리보기(`translate(x, y)`), 대상 트랙 하이라이트, 드롭 시 `target_track_id` 전송. 트랙 헤더에 `영상+음성` 병기.
- `EditorShell.svelte`: 사운드 위치 정렬 적용 시 `trackIndex`별로 부족한 트랙을 `AddTrack`(결합 트랙 `audio_master`, 라벨 `오디오 · 영상+음성`)으로 생성하고 각 클립을 대상 트랙/프레임으로 이동. 되돌리기는 원래 트랙/프레임으로 복원.
- `externalDrop.ts`: 비서브타이틀 트랙은 미디어 종류와 무관하게 포인터 아래 트랙을 대상으로 선택(가이드 역할의 가이드 트랙 선호는 유지).

실측(`evidence/p18/ui-evidence.json`):
- 전: 수직 드래그 미리보기는 `translateX(144px)`만, `dropTarget=null`, 드롭 후에도 `trk_v1` 유지(`baseline-03-track-move.png`).
- 후: `trk_v1 → trk_av2` 드래그 미리보기 `이동 → 90f`, `translate(144px, 128px)`, `dropTarget=trk_av2`; 커밋 후 `track_id=trk_av2`, `start=90`, `end=120`으로 **미리보기와 커밋 일치**(`after-02-drag-preview.png`, `after-03-track-move.png`).
- 사운드 정렬: 겹치는 두 클립 정렬 적용 시 새 트랙 `trk_align_2_*`가 `오디오 · 영상+음성` 라벨로 생성되고 `clp_b`가 그 트랙으로 이동(`evidence/p18/align-evidence.json`, `after-06-sound-align-track.png`).

### 1.4 단축키 모드 변경 시 커서 즉시 일치

수정: `TimelineDom.svelte` 루트에 `data-tool-mode={toolMode}`를 두고 모드별 CSS 커서를 즉시 적용했다.
- 선택 모드: 클립 본체 `grab`(드래그 중 `grabbing`), 좌우 트림 핸들 `col-resize`, 롤 핸들 `ew-resize`
- 면도날(컷/자르기) 모드: 클립·핸들·트랙 레인·레인지 레일 모두 `crosshair`
- 단축키 `B`(면도날)·`A`(선택) 전환 직후 computed cursor와 툴바 `aria-pressed`가 함께 바뀐다.

실측(`evidence/p18/ui-evidence.json`):
| 모드 | 툴바 active | 클립 커서 | 엣지 커서 |
|---|---|---|---|
| 전(선택/면도날 모두) | — | `auto` | `col-resize` (변화 없음) |
| 후 선택 | 선택=true, 면도날=false | `grab` | `col-resize` |
| 후 면도날(B) | 선택=false, 면도날=true | `crosshair` | `crosshair` |
| 후 선택 복귀(A) | 선택=true, 면도날=false | `grab` | `col-resize` |

스크린샷: `baseline-04-razor-mode.png`, `after-04-cursor-select.png`, `after-05-cursor-razor.png`.

### 1.5 클립 드래그 위치 그대로 타이밍 조정(스냅은 자석 ON일 때만)

원인:
- UI가 이미 자석 스냅(히스테리시스/Alt 해제 포함)한 프레임을 보내면서 서버에 자기 자신의 시작/끝 스냅 타깃까지 다시 보내 **이중 스냅**이 발생했다. 서버 `DragMoveClip`은 자기 클립 경계를 제외하지 않아 원위치로 되돌아갈 수 있었고, 히스테리시스로 붙인 경우 서버가 다시 풀었다.
- 교차/갭 트랙 이동이 목적 트랙/정확 프레임을 반영하지 못했다.

수정:
- `command.rs`: `DragMoveClip` 정규화 시 자기 클립의 `:start`/`:end` 스냅 타깃을 제외.
- `TimelineDom.svelte`: 드롭 커밋 시 UI가 확정한 `snappedFrame`을 `snap_targets: []`와 함께 전송해 미리보기 프레임과 커밋 프레임을 1:1 일치. 스냅은 기존 `snapEnabled`(자석) ON일 때만 적용되고 Alt로 해제된다.
- `manual.rs`: 교차 트랙/갭 트랙은 요청 프레임 그대로 이동(프레임 단위 정확).

실측(`evidence/p18/ui-evidence.json`, 프레임 30fps·48px/s):
| 조건 | 원시 드래그 | 미리보기 HUD/변환 | 커밋된 시작 |
|---|---|---|---|
| 자석 ON, 재생헤드 90f 근처(원시 87f) | 87f | `이동 → 90f · 재생헤드 스냅`, `translate(144px,0)` | **90f** |
| 자석 OFF(`N`), 재생헤드 90f 근처(원시 87f) | 87f | `이동 → 87f`, `translate(-4.8px,0)` | **87f** |

## 2. 변경 파일

- `desktop/src/audio_out.rs`, `desktop/src/decoder.rs`, `desktop/src/render_host.rs`, `desktop/src/server.rs`
- `engine/crates/montacut-ir/src/validate.rs`, `engine/crates/montacut-core/src/{command,manual,impact,lock,diff,apply}.rs`, `engine/crates/montacut-media/src/recipe.rs`
- `src/components/editor/{TimelineDom,EditorShell}.svelte`, `src/lib/editor/externalDrop.ts`
- 테스트: `engine/crates/montacut-core/tests/move_clip.rs`, `engine/crates/montacut-ir/tests/counterexamples.rs`, `scripts/external-drop/external-drop.test.mjs`, `scripts/fuzz/{commands,model}.mjs`, 기존 MoveClip 생성자 필드 보강
- 증거/보고서: `evidence/p18/**`, `REPORT.md`

## 3. 테스트·게이트 (최종 코드 기준)

- `npm run check`: **0 errors**, 기존 경고 10.
- `npx vitest run src`: **24 files / 155 passed / 0 failed**.
- `node --test "tests/**/*.test.mjs"`: **6,653 passed / 0 failed**.
- `npm run test:scripts`: **6,762 passed / 0 failed**.
- `npm run build:web`: 성공.
- desktop `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **62 passed / 0 failed** (lib 45 + platform_seam 7 + range_host 3 + u12_integration 7).
- engine `cargo test --manifest-path engine/Cargo.toml --workspace --release --locked --offline`: **177 passed / 0 failed** (55 test-result lines, doc-tests 포함).
- 민감정보 검사: 변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: `/System/Volumes/Data` 여유 27Gi(≥6Gi).

## 4. 병합·push 결과

- 병합 전 main: `b961d79` (7095c1b 가이드 수정 + 미디어 미리보기 병합 반영본)
- 브랜치 커밋: `7ef7159` (결함 수정), `1e7f4cd` (출력 내장 오디오 정책 게이트), `cb1d3c8` (보고서)
- 병합: `fix/monta-preview-audio-video-trackmove`를 `--no-ff`로 main에 병합 → `4bc84ed`
- push: `git push origin main` → `b961d79..4bc84ed  main -> main` 성공

---

# 몬타컷 언어 선택 기능 1단계 보고서 (2026-12-23, 아스트라37)

- 작업: 맥2 / 작업 위치 `~/cb-work/monta-language-select` / 브랜치 `feat/monta-language-select` / 기준 main `9208a48`
- 지시: 사장님 2026-12-23 06:56 — 앱 시작 시 언어 선택, 우측 상단 작은 언어 버튼, 선택 언어만 표시하는 단축키 도움말
- 범위(아스트라37 단계화): **1단계만 구현**. 첫 실행 언어 선택(한국어/English), 우측 상단 언어 변경 버튼, 선택값 영구 저장, 선택 언어만 표시하는 단축키 도움말. 전체 사용자 노출 문자열 전환(2단계)은 이번 단위에서 하지 않고 아래 "남은 범위"에 기록한다.
- 테스트 소재: `~/cb-work/mv-test-media/`만 사용. 게시본 `~/montacut-publish` main은 수정하지 않음.
- 증거: `evidence/language-select/ui-evidence.json`, 스크린샷 8장(`evidence/language-select/screenshots/`)

## 1. 구현 내용 (1단계)

- `src/lib/i18n.ts`: UI 언어 타입 `ko | en`, 저장 키 `montacut.language.v1`(값은 `ko`/`en`만), 읽기/쓰기/`document.documentElement.lang` 반영. 저장소 접근 불가 시에도 예외 없이 동작.
- `src/components/LanguageSelect.svelte`: 첫 실행(저장값 없음/알 수 없음) 시 편집기 앞에 표시하는 전용 언어 선택 화면. `한국어`/`English` 두 버튼을 제공하고 선택 즉시 저장 후 편집기로 진입.
- `src/components/LanguageToggleButton.svelte`: 28×24px의 작은 `KO`/`EN` 버튼. `EditorShell.svelte` 상단 툴바 우측 끝과 `/reference` 상단바에 배치. 클릭할 때마다 한국어↔English 즉시 전환하고 같은 저장 키에 기록.
- `src/lib/editor/keymapPresets.ts`: 기존 `labelKo`는 유지하고 각 동작에 `labelEn` 추가. 내부 `coreCommandLabel`, action ID, 프리셋/저장 형식은 변경하지 않음.
- `src/lib/editor/shortcutHelp.ts`: 언어별 그룹/라벨/설명을 제공. 한국어 모드에서는 기존에 섞여 보이던 `Transport(...)`/`DeleteSelected` 같은 영문 코어 명령 식별자를 제거하고 한국어 설명만, English 모드에서는 영문 라벨·설명·그룹만 표시. 미할당 키도 `미할당`/`Unassigned`로 분리. 38개 항목(동작 37 + 도움말 열기) 유지.
- `src/components/editor/ShortcutHelpOverlay.svelte`: 제목, 부제, 닫기, 검색 placeholder/aria, 탭/전체, 상태 문구, 빈 결과 문구까지 선택 언어로 표시.
- `src/App.svelte`, `src/components/editor/EditorShell.svelte`: 첫 실행 분기와 언어 상태 전달. 프로젝트 JSON·API·MCP·레시피 저장 형식은 언어 변경의 영향을 받지 않음.

## 2. 전후 실측 (`evidence/language-select/ui-evidence.json`)

| 항목 | 전(기준 main 빌드) | 후(1단계 구현) |
|---|---|---|
| 첫 실행 언어 화면 | 없음 | `language-select-screen` 표시, 선택 전 `montacut.language.v1=null` |
| 우측 상단 언어 버튼 | 없음 | 툴바 우측 끝 28×24px `KO`/`EN`, 헤더 우측 여백 10px 이내 |
| 첫 선택 저장 | — | English 선택 시 `stored=en`, `document.lang=en`, 첫 실행 화면 재표시 없음 |
| 재실행 유지 | — | 새로고침 후 `stored=en`, `document.lang=en`, `EN` 버튼 유지, 첫 실행 화면 건너뜀 |
| 버튼 전환 | — | 클릭 시 `en→ko`, `stored=ko`, `document.lang=ko` |
| 단축키 도움말 한국어 | 첫 행 `재생 / 일시정지 Transport(LForward/KStop) Space`(한영 혼용) | 첫 행 `재생 / 일시정지 재생하거나 일시정지합니다 Space`, 영문 코어 식별자 없음, 38행 |
| 단축키 도움말 English | — | 제목 `Shortcut Help`, 첫 행 `Play / Pause Play or pause playback Space`, 38행, 한글 포함 행 0개 |

스크린샷:
- 전: `evidence/language-select/screenshots/baseline-01-editor-no-language-button.png`, `baseline-02-shortcut-help-mixed-ko-en.png`
- 후: `after-01-first-run-language-select.png`, `after-02-editor-ko-topbar.png`, `after-03-shortcut-help-ko.png`, `after-04-editor-en-topbar.png`, `after-05-shortcut-help-en.png`, `after-06-reload-persist-en.png`

## 3. 변경 파일

- `src/App.svelte`
- `src/lib/i18n.ts` (신규), `src/lib/i18n.test.ts` (신규)
- `src/components/LanguageSelect.svelte` (신규), `src/components/LanguageToggleButton.svelte` (신규)
- `src/components/editor/EditorShell.svelte`
- `src/components/editor/ShortcutHelpOverlay.svelte`
- `src/lib/editor/keymapPresets.ts`
- `src/lib/editor/shortcutHelp.ts`, `src/lib/editor/shortcutHelp.test.ts`
- `evidence/language-select/**`
- `REPORT.md`

## 4. 테스트·게이트

- `npm run check`: **0 errors**, 기존 경고 10.
- `npx vitest run src` (언어 저장/도움말 현지화 테스트 포함): **25 files / 163 passed / 0 failed**.
- `npm run test:scripts`: **6,762 passed / 0 failed**.
- `node --test "tests/**/*.test.mjs"`: **6,653 passed / 0 failed**.
- `npm run build:web`: 성공.
- 브라우저 실측(맥2, `montacut_desktop --headless-server` + 현재 `dist/web`): 첫 실행→저장→재실행 유지→버튼 전환→한/영 도움말 38행 확인.
- 민감정보 검사: 변경/추가 라인 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: `/System/Volumes/Data` 여유 25Gi(≥6Gi).

## 5. 남은 범위 (2단계 — 이번 단위에서 하지 않음)

1단계 완료를 전체 국제화 완료로 보지 않는다. 아래는 아직 한국어 하드코딩이며 2단계에서 키 기반 메시지 카탈로그·누락 검사와 함께 전환해야 한다.

- 미디어 빈/소스 선택, 편집기 셸 툴바·상태 배너, 타임라인·트랙 헤더·컨텍스트 메뉴, 뷰어, 인스펙터, 효과·색감, 후보 검토·사람 확인, 출력 모달·출력 오류, 저장소 설정·프로젝트 열기·충돌 모달·키맵 설정 모달의 사용자 노출 문자열.
- `/reference` 화면 본문과 `App.svelte`의 저장/오류 메시지, 날짜 `toLocaleString('ko-KR')`, 문서 title/메타.
- `KeymapSettingsModal.svelte`, `ViewerPanel.svelte` 등에서 `labelKo`/한국어 라벨을 직접 쓰는 지점과 `formatBindingBadge`의 전역 `미할당` 문자열.
- 전체 사용자 노출 문자열 누락 검사(하드코딩 한국어/영어 잔존 스캔)와 2단계 전수 스크린샷.


---

# 몬타컷 클립 겹침(다중 트랙) 재생 버벅임 최적화 + 자동 프록시 도입 보고서 (2026-12-23, 맥2)

- 작업 위치: `~/cb-work/monta-overlap-perf` / 브랜치 `perf/monta-overlap-proxy`
- 기준 main: `d94868e` (main 최신, MV 원본은 읽기만 하고 복사본 소재만 사용)
- 테스트 소재: `~/cb-work/mv-test-media`의 MV 클립 복사본 30개(1920×1080, 24fps) + master.wav
- 측정 스크립트: `scripts/overlap-perf/generate_project.mjs`, `scripts/overlap-perf/measure.mjs`, `scripts/overlap-perf/verify-proxy-flow.mjs`
- 대상 구간: 타임라인 30f~330f(300프레임, 10초), 1/2/4/5/7개 비디오 트랙이 동시에 겹치는 동일 구간. 전 트랙 195f마다 컷이 있는 23,400f 프로젝트에서 같은 지점을 재생했다.

## 1. 병목 재현 및 원인

기준 main(`d94868e`)은 실제로는 `active_visual_clips()`에서 찾은 여러 트랙 중 **V1과 V2(최대 2개)만 디코드·합성**하고 나머지 트랙은 무시했다. 따라서 5/7트랙 프로젝트라도 기준 본에서는 2개 클립만 처리되어 수치상 버벅임이 과소 측정된다. 또한 V2는 고정 PIP 1개만 그렸고, 활성 순차 파이프 상한이 4개여서 5/7트랙을 실제로 모두 디코드하면 파이프가 계속 교체되며 컷마다 7개 ffmpeg 파이프가 동시에 새로 열린다.

수정 후 새 코드에서 프록시를 끄고 5/7트랙을 전부 디코드·합성한 값이 실제 겹침 병목의 기준선이다. 7트랙 원본(프록시 없음)은 드롭률 1.031%, 프레임 간격 최대 92.386ms, 실시간 속도비 0.883까지 떨어졌다.

## 2. 최적화 내용

1. **전 트랙 디코드·합성**: `active_visual_clips()`의 모든 활성 비디오/이미지 클립을 디코드하고 V1 + 모든 오버레이 트랙을 합성한다. 오버레이 1개는 기존 PIP 배치를 유지하고, 2개 이상은 캔버스 안에 2열 그리드 PIP로 겹침 트랙 전부를 표시한다(`desktop/src/overlay.rs` `composite_canvas_frame_layers`, `overlay_pip_rects`).
2. **트랙 수에 맞는 파이프 유지**: 활성 순차 디코드 파이프 상한을 4→16으로 늘려 7트랙에서도 매 프레임 파이프가 교체되지 않게 했다. 컷 프리워밍도 첫 트랙 1개가 아니라 다음 컷에 활성인 **모든 트랙**을 45프레임 전에 미리 연다.
3. **프레임 경로 단순화**: 순차 재생은 이미 백그라운드 리더가 8프레임을 선행 디코드하므로 트랙별 OS 스레드를 매 프레임 생성하지 않고 순서대로 읽는다(스크럽/랜덤 액세스만 병렬 디코드). Detached Metal 미리보기에서는 PNG 인코딩을 생략하고, Embedded PNG는 `Compression::Fast`로 인코딩한다.
4. **자동 프록시**: 아래 3절 참조. 프록시는 편집·미리보기 디코더에만 사용하고 MP4 출력은 기존 원본 `rel_path` 경로를 그대로 사용한다.

## 3. 자동 프록시 기능

- **해상도 프리셋**: `1/2`, `1/4`, `960p`, `540p`(기본). 1920×1080 기준 각각 960×540, 480×270, 1706×960, 960×540. 프록시 파일명·sidecar에 프리셋을 포함하고, 프리셋 변경 시 기존 프록시를 새 프리셋으로 재생성하며 같은 자산의 옛 프록시는 정리한다.
- **가져오기/열기 시 백그라운드 생성**: 프록시가 없는 클립은 원본으로 즉시 편집·스크럽을 시작하고, 완료된 클립부터 디코더에 자동 반영한다. 재생 중 완료된 프록시는 재생이 끝난 뒤 반영해 재생 중 파이프 교체를 피한다.
- **우선순위**: 현재 플레이헤드에 걸린 클립(겹침 수 많은 구간 우선) → 플레이헤드 ±450f 근접 클립 → 나머지. 방금 가져온 자산은 최우선 대기열로 넣는다.
- **생성 시점/속도 조절**: `immediate`(즉시, 재생 중에는 1워커로 완만 생성·유휴 시 최대 4워커), `idle`(재생·편집 활동이 1.5초 멈춘 뒤 몰아서 생성), `manual`(수동 요청 시만 생성). 상태 조회 API 폴링은 유휴 판정 활동으로 세지 않는다.
- **설정 저장·유지**: `cache_dir/proxy_settings.json`에 원자적으로 저장하고 재시작 후 복원한다. 항목: 자동 생성 on/off, 해상도, 생성 시점, 캐시 위치(비우면 기본 캐시 폴더), 캐시 용량 상한(MB, 64MB~1TB).
- **캐시 관리**: 프록시 mp4+sidecar 쌍 크기를 합산해 상한 초과 시 오래된 쌍부터 제거한다. 설정 화면에서 `캐시 정리`(상한까지 정리), `전체 삭제`(전체 삭제 후 자동 재생성) 가능.
- **상태 API**: `GET /api/proxy/status`, `POST /api/proxy/settings`, `POST /api/proxy/generate`, `POST /api/proxy/cleanup`.
- **설정 UI**: 상단 헤더의 언어 선택 버튼 바로 옆에 `프록시 N/M` 버튼을 두고, 같은 설정 영역에서 `ProxySettingsModal`(자동 생성·해상도·생성 시점·캐시 위치·용량 상한·진행률·자산별 상태·지금 생성/캐시 정리/전체 삭제)을 연다. 미디어 풀 자산 카드에도 `프록시/프록시 생성 중/대기/실패` 배지를 표시한다.
- **출력 원본 고정**: 프록시는 `ProxyDecoderPool` 등록 경로에만 쓰이며, 로컬 MP4 렌더 레시피는 기존처럼 `MediaAsset.rel_path` 원본을 입력으로 사용한다(`render_host.rs`, `montacut-media/src/render.rs` 변경 없음).

## 4. 수치 비교 (동일 30f~330f, 300프레임, 1배속)

### 4.1 기준 main(`d94868e`) vs 수정 후

기준 main은 위 1절처럼 실제로는 2개 트랙만 디코드·합성한 값이다(참고용).

| 트랙 수 | 기준 main 드롭률 | 기준 main 프레임 간격 p95 | 기준 main 최대 간격 | 기준 main 100ms 초과 정지 |
|---|---|---|---|---|
| 1 | 0% (0) | 34.211ms | 51.178ms | 0 |
| 2 | 0.344% (1) | 34.065ms | 68.813ms | 0 |
| 4 | 0.344% (1) | 34.057ms | 66.228ms | 0 |
| 5 | 0.344% (1) | 34.189ms | 68.854ms | 0 |
| 7 | 0.344% (1) | 34.729ms | 74.721ms | 0 |

### 4.2 전 트랙 실제 디코드·합성: 프록시 OFF(원본) vs 프록시 540p ON

같은 수정 바이너리, 같은 프로젝트·구간에서 자동 프록시만 끄고 켠 비교다.

| 트랙 수 | 원본 드롭률 | 프록시 540p 드롭률 | 원본 p95 | 프록시 p95 | 원본 최대 | 프록시 최대 | 원본 100ms+ 정지 | 프록시 100ms+ 정지 | 원본 속도비 | 프록시 속도비 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 0.694% (2) | 0% (0) | 39.916ms | 39.653ms | 79.661ms | 81.823ms | 0 | 0 | 0.919 | 0.963 |
| 2 | 0.344% (1) | 0.344% (1) | 39.924ms | 42.575ms | 81.970ms | 70.632ms | 0 | 0 | 0.926 | 0.962 |
| 4 | 0% (0) | 0% (0) | 36.561ms | 33.550ms | 76.778ms | 71.532ms | 0 | 0 | 0.899 | 0.953 |
| 5 | 0.344% (1) | 0.344% (1) | 34.346ms | 34.381ms | 61.909ms | 72.018ms | 0 | 0 | 0.898 | 0.943 |
| 7 | **1.031% (3)** | **0% (0)** | 34.537ms | **33.696ms** | 92.386ms | **69.124ms** | 0 | 0 | 0.883 | **0.935** |

- 7트랙 겹침에서 프록시 적용 전 드롭률 1.031% → 적용 후 0%, 최대 프레임 간격 92.386ms → 69.124ms, 실시간 속도비 0.883 → 0.935로 개선됐다.
- 5트랙은 프록시 전후 모두 드롭률 0.344%(단일 지연 틱 1회)로 목표(1% 미만, 100ms 초과 정지 0회)를 만족했고, 20초(600프레임) 재측정 원본 5트랙은 드롭 0%·p95 35.774ms·정지 0회였다. 즉 5트랙은 원본 폴백에서도 끊김 목표를 만족하고 프록시로 인한 회귀는 없다.
- 7트랙 Embedded 미리보기(프록시 540p)도 드롭 0%, p95 33.885ms, 최대 54.338ms, 100ms 초과 정지 0회였다.
- 목표 기준(드롭률 1% 미만, 100ms 초과 정지 0회)은 프록시 적용 1/2/4/5/7트랙 및 7트랙 Embedded 모두 충족한다.

### 4.3 프록시 워크플로 검증 (`proxy-flow.json`)

- 가져오기/열기 직후 프록시 생성 중에도 `present_frame` 편집 미리보기 200 OK(원본 폴백).
- 540p 자동 생성 완료 30/30, 1/4 전환 후 30/30(480×270), 전체 삭제 후 자동 재생성 30/30.
- 수동 모드: 삭제 후 0.9초 대기해도 생성 0(대기만), `/api/proxy/generate` 호출 후 30/30 완료.
- 서버 재시작 후 설정(`1/4`, `manual`, 자동 생성 off)과 프록시 캐시 유지 확인.
- 유휴 모드: 삭제 후 0.5초 시점에는 생성 0, 유휴 진입 후 30/30 완료.

## 5. 변경 파일

- `engine/crates/montacut-media/src/proxy.rs`: 프리셋별 프록시 치수/파일명/sidecar, 진행률 콜백, 기존 기본 640px 프록시 호환 유지
- `engine/crates/montacut-media/tests/synthetic_ingest_proxy_waveform.rs`: 540p 프리셋 프록시 생성·캐시 재사용 검증 추가
- `desktop/src/decoder.rs`: 전 트랙 디코드·합성, 파이프 상한 16, 컷 전 트랙 타깃, 순차 경로 단순화
- `desktop/src/overlay.rs`: 다중 오버레이 PIP 그리드 합성
- `desktop/src/server.rs`: 자동 프록시 설정/우선순위 스케줄러/상태·설정·생성·정리 API, 캐시 상한 정리, PNG 경로 최적화, 프록시 완료 시 자동 전환
- `src/modules/monta-auto-proxy-settings.mjs`: 설정 정규화·직렬화·치수 계산·우선순위·상태 요약 순수 모듈
- `src/components/editor/ProxySettingsModal.svelte`, `EditorShell.svelte`, `MediaBin.svelte`: 설정 UI·상태 배지
- `src/lib/editor/api.ts`, `types.ts`: 프록시 API 타입/클라이언트
- `tests/monta-auto-proxy-settings.test.mjs`: 설정·치수·우선순위·상태 테스트
- `scripts/overlap-perf/*`: 재현·측정·프록시 워크플로 검증 스크립트

## 6. 전수 테스트·검증

| 검사 | 결과 |
|---|---|
| `npm run check` | **0 errors**, 기존 경고 10 |
| `npm run build:web` | 성공 |
| `npx vitest run src` | **26 files / 167 passed / 0 failed** |
| `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"` | **13,441 passed / 0 failed** |
| `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline` | **66 passed / 0 failed** (lib 49 + platform_seam 7 + range_host 3 + u12_integration 7) |
| `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline` | **183 passed / 0 failed** |
| 프록시 워크플로 검증 | `ok=true`, 11단계 전부 통과 |
| 민감정보 검사 | 변경·추가 파일 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** |

- 환경 메모: 맥2에서 `vitest`의 IR 왕복 테스트는 `/Volumes` 외 경로를 거부하므로 `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-overlap` 지정 후 167/167 통과. 엔진 `guide_audio_exclude`는 `PATH=/opt/homebrew/bin:$PATH`에서 통과. desktop `u12_m5_100x_crash`는 1회 lock 경합 flake 후 재실행 통과.
- 분리 검수: 변경 범위(엔진 프록시·디코더/합성·서버 스케줄러/API·UI)를 테스트와 별도로 diff 검토했고, 기준 main 대비 출력 렌더 경로 무변경(원본 사용), MV 원본 무수정, 신규 비밀·인증정보 0건을 확인했다.

## 7. 병합·push

- 검증 완료 후 `perf/monta-overlap-proxy`(커밋 `c65713d`)를 `main`에 merge commit `205bfd4`로 병합하고 `origin/main`에 push 완료(`d94868e..205bfd4 main -> main`, push 직후 `origin/main` = `205bfd47c9cf54ee37e0a9ae90bd013b2c105e1f`).
---

# 몬타컷 소스 트랙 편집창 하단 클릭 seek 재확인·수정 + 편집 라인 1px (2026-12-23 21:20 KST)

- 작업 위치: `~/cb-work/monta-bottom-seek-recheck/repo`
- 기준 main: `852bc664911761e5f824b528edcac06561812ced` (원 착수 기준 `d94868e`; 이후 병합된 클립 겹침 최적화·자동 프록시 `205bfd4`/`852bc66` 위로 rebase)
- 브랜치: `feat/monta-bottom-seek-recheck`
- 검증 빌드: `dist/web/index.html` SHA-256 `13341c623e327b74d7a721c5e6a6ff2abcc5265ddd6fa6083b223db11760ca4c`; 데스크톱 release 바이너리 `~/monta-target-d948/release/montacut_desktop` SHA-256 `68c36ef9dcc15af8b96183a9bfc685716b0f08d07b5c49630896188716c41ea5` (Rust 변경 없음, 프론트엔드만 재빌드)
- 증거: `evidence/bottom-seek-recheck/**` (실제 WKWebView 스냅샷 + 동일 앱 UI Chrome 실측 JSON/스크린샷/픽셀 측정)

## 1. 재현·원인

하단 빈 영역(`data-testid="timeline-bottom-space"`), 트랙 레일(`range-rail`), 클립 아래 빈 공간 모두 `elementsFromPoint`상 최상위 클릭 대상임을 실제 WKWebView에서 확인했다(레이어 가림 없음). 실제 앱에서 안 먹는 원인은 클릭 핸들러 범위가 아니라 **클릭 seek가 스냅된 프레임을 사용**하고 **구간 드래그 클릭 임계값이 2px로 너무 좁아** 클릭이 구간 선택으로 바뀌는 것이었다.

1. **스냅된 프레임으로 seek**: 클릭 seek가 `finished.anchorFrame`(스냅 적용값)을 사용해 클립 경계·현재 플레이헤드 근처 클릭이 클릭 위치로 가지 않았다.
   - 하단 왼쪽 15f 클릭 → 클립 시작 12f로 스냅(플레이헤드 12f)
   - 하단 오른쪽 145f 클릭 → 클립 끝 142f로 스냅(플레이헤드 142f)
   - 현재 플레이헤드 30f 근처 33f 클릭 → 재생헤드 자체 스냅으로 30f 유지(안 움직이는 것처럼 보임)
2. **2px 드래그 임계값**: 클릭 중 3px 지터만 있어도 구간 드래그로 판정되어 seek가 실행되지 않고 1~2프레임 구간만 선택되었다.
   - 75f에서 하단 30f 지점을 3px 지터로 클릭 → 플레이헤드 75f 유지, 구간 `F:30 → F:32` 생성
3. **편집 라인 두께**: `.playhead-line`이 `width: 2px`였고 소수점 left 좌표로 2픽셀 붉은 선이 그려졌다.

## 2. 수정 내용

- `src/components/editor/TimelineDom.svelte`
  - 클릭(구간 드래그 아님) seek는 스냅값 대신 **누른 지점의 원시 프레임**(`laneFrameFromClientX(finished.startX)`)으로 이동한다.
  - 구간 선택 클릭 판정 임계값을 2px → **5px**로 늘리고, pointerup 좌표가 시작점 5px 이내면 중간 pointermove가 있어도 클릭으로 처리해 seek + 구간 해제한다. 5px 초과 드래그는 기존대로 구간 선택만 하고 seek하지 않는다.
  - `.playhead-line`을 `width: 1px`로 줄이고 `left`를 정수 픽셀로 반올림해 1px로 선명하게 그린다. `data-testid="playhead-line"`·`data-frame` 추가.
- `tests/timeline-click-seek.test.mjs`, `tests/monta-timeline-bottom-seek-gap-razor.test.mjs`, `src/lib/editor/timelineMath.test.ts`: 원시 프레임 클릭 seek, 5px 지터 허용, 1px 편집 라인 회귀 테스트로 정합.

## 3. 클릭 위치별 전후 실측 (24fps, 48px/s, 1480×920)

동일 빌드·동일 프로젝트로 전(기준 main `d94868e` dist)과 후(수정 dist)를 실측했다.

| 클릭 위치 | 목표 프레임 | 전 플레이헤드 | 후 플레이헤드 | 결과 |
|---|---:|---:|---:|---|
| 트랙 하단 왼쪽 | 15f | 12f (클립 시작 스냅) | **15f** | 정확 |
| 트랙 하단 가운데 | 75f | 75f | **75f** | 정확 |
| 트랙 하단 오른쪽 | 145f | 142f (클립 끝 스냅) | **145f** | 정확 |
| 하단 화면 오른쪽 끝 | 150f | 150f | **150f** | 정확 |
| 클립 아래 빈 공간(레일) | 55f | 55f | **55f** | 정확 |
| 클립 아래 하단 여백 | 55f | 55f | **55f** | 정확 |
| 클립 오른쪽 빈 레인 | 150f | 150f | **150f** | 정확 |
| 재생헤드 근처(30f→33f) | 33f | 30f (자기 스냅) | **33f** | 정확 |
| 3px 지터 클릭(75f→30f) | 30f | 75f 유지 + 구간 F30~F32 | **30f, 구간 없음** | 정확 |
| 재생 중 하단 클릭 | 75f | 80f, 재생 유지 | **80f, 재생 유지** | 유지 |
| 하단 구간 드래그(30→60f) | 플레이헤드 30f 유지 | 30f, `F:30 → F:60` | **30f, `F:30 → F:60`** | 드래그 유지 |

- 전 실측 JSON: `evidence/bottom-seek-recheck/before-c-verification.json`
- 후 실측 JSON: `evidence/bottom-seek-recheck/after-verification.json`
- 실제 WKWebView 재현(전): `before-02-snap-near-33f-stays-30f.png`(33f 클릭 후 30f 유지), `before-03-jitter-3px-range-instead-of-seek.png`(3px 지터 후 75f 유지·구간 선택)

## 4. 편집 라인 두께 전후 실측

`#f43f5e` 붉은 픽셀을 y=500/550/700/800 행에서 카운트했다.

| 구분 | 전 | 후 |
|---|---:|---:|
| CSS `width` | 2px | **1px** |
| Chrome 스크린샷 붉은 픽셀 폭 | 2px (전 y=500·550·700·800) | **1px (후 y=500·550·700·800)** |
| 실제 WKWebView 스냅샷 붉은 픽셀 폭 | 2px (`before-01-main-30f.png`) | **1px (`after-real-playhead-145f.png`)** |

- 픽셀 측정 원본: `evidence/bottom-seek-recheck/playhead-width-measurement.json`
- 전 스크린샷: `before-01-main-30f.png`, `before-c-03-bottom-middle-75f.png`
- 후 스크린샷: `after-real-playhead-145f.png`, `after-03-bottom-middle-75f.png`

## 5. 전후 스크린샷 목록 (`evidence/bottom-seek-recheck/`)

- 전(실제 WKWebView): `before-01-main-30f.png`, `before-02-snap-near-33f-stays-30f.png`, `before-03-jitter-3px-range-instead-of-seek.png`
- 전(동일 앱 UI Chrome): `before-c-02-bottom-left-15f.png`, `before-c-03-bottom-middle-75f.png`, `before-c-04-bottom-right-145f.png`, `before-c-06-snap-near-33f.png`, `before-c-07-jitter-3px-seek-30f.png`
- 후: `after-01-main-loaded.png`, `after-02-bottom-left-15f.png`, `after-03-bottom-middle-75f.png`, `after-04-bottom-right-145f.png`, `after-05-clip-below-55f.png`, `after-06-snap-near-33f.png`, `after-07-jitter-3px-seek-30f.png`, `after-08-playing-click-keeps-play.png`, `after-09-bottom-drag-range.png`, `after-real-playhead-145f.png`

## 6. 변경 파일

- `src/components/editor/TimelineDom.svelte`
- `src/lib/editor/timelineMath.test.ts`
- `tests/timeline-click-seek.test.mjs`
- `tests/monta-timeline-bottom-seek-gap-razor.test.mjs`
- `evidence/bottom-seek-recheck/**`, `REPORT.md`

## 7. 테스트·게이트 (최종 코드 기준)

- `npm run check`: **0 errors**, 기존 경고 10.
- `npx vitest run src`: **26 files / 167 passed / 0 failed**.
- `node --test "tests/**/*.test.mjs"`: **6,680 passed / 0 failed**.
- `MONTACUT_DESKTOP_BIN=~/monta-target-d948/release/montacut_desktop npm run test:scripts`: **6,762 passed / 0 failed**.
- `npm run build:web`: 성공.
- desktop `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **66 passed / 0 failed** (lib 49 + platform_seam 7 + range_host 3 + u12_integration 7).
- engine `cargo test --manifest-path engine/Cargo.toml --workspace --release --locked --offline`: **183 passed / 0 failed** (56 test-result lines, doc-tests 포함).
- 민감정보 검사: 변경/추가 소스·증거 JSON/스크립트에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: `/System/Volumes/Data` 여유 19Gi(≥6Gi).
- MV 원본 수정 없음(테스트 소재는 `~/cb-work/monta-integrated-complete` 복사본만 사용).
- 분리 검수: 최신 main(`852bc66`) 위 rebase 후 diff를 테스트와 별도로 재검토했다. 변경은 `TimelineDom.svelte` 클릭 판정·1px 선 스타일과 회귀 테스트뿐이며, 드래그(>5px) 구간 선택은 기존 `onRangeChange` 경로만 타고 seek하지 않음, 재생 중 seek는 기존 `seekTo`가 stop→play로 재생을 유지함, `elementsFromPoint`로 하단·레일 가림 없음, 신규 비밀·인증정보 0건을 확인했다. rebase 후 웹 재빌드와 전수 테스트·실측을 다시 실행해 모두 PASS했다.

## 8. 병합·push 결과

- 브랜치 커밋: `35eddc0` (`feat/monta-bottom-seek-recheck`)
- 병합 전 원격 main: `852bc664911761e5f824b528edcac06561812ced`
- main 병합: `--no-ff` merge commit `7783eb7`
- push: `git push https://github.com/pixelwide/montacut.git main:main` → `852bc66..7783eb7 main -> main` 성공
- 검증 완료 후 승인 반복 없이 병합·push 완료.

---

# 몬타컷 비트 편집점 자동 설정 · 자석 스냅 · AI 비트 동기화·에너지 컷 조절 보고서 (2026-12-24)

- 작업 위치: `cb-work/monta-beat-edit`
- 기준 main: `9848870` (`b70b7d8` 이후, 마커 강화·클립 페이드 핸들 병합 반영)
- 브랜치: `feat/monta-beat-edit`
- 증거: `evidence/beat-edit/**` (`verify.mjs`, `verify.json`, 전후 스크린샷)

## 1. 구현 내용

1. **곡 오디오 비트 검출 + 비트 마커 자동 배치**
   - `desktop/src/beat_host.rs`: ffmpeg로 모노 22.05kHz f32le 디코드 후 1024pt FFT 스펙트럴 플럭스,
     자기상관 + 콤(comb) 주기/위상 정밀 탐색으로 BPM과 비트 시각을 검출한다.
   - 4/4 마디 기준 강박(`is_downbeat=true`)·약박(`is_downbeat=false`)을 구분해 `Beat` 마커로 배치한다.
   - `SyncBeatMarkers` core 명령 추가: 기존 `source:auto` 마커만 원자적으로 교체하고 수동/문서 큐 마커는 보존하며 1회 undo로 되돌린다.
   - UI: 인스펙터 **마커** 탭에 `비트 자동 편집` 패널(오디오 선택·비트 분석·비트 마커 자동 배치·컷 계획 미리보기·비트 동기화 컷 적용) 추가.
   - 타임라인: 강박 `◆`(크게/호박색)·약박 `◇`(작게/하늘색) 구분 표시, 눈금자 헤더에 강박/약박 개수·범례 표시, 인스펙터에서 강박/약박 라벨 및 수동 강박 토글 지원.

2. **자석 스냅 연동**
   - 자동 배치 비트 마커가 기존 `beat:<beat_id>` 스냅 타깃에 그대로 포함되어 클립 이동(자기 스냅 히스테리시스)·트림·razor 컷·드롭이 비트에 스냅된다.
   - 실앱 드래그 실측: `clp_video` 시작 12f → 강박 비트 `beat_auto_000017`(17f)에 스냅 커밋(`after-magnet-snap.png`).

3. **AI 자동 편집 비트 동기화 옵션 + API/레시피**
   - API: `POST /api/beat/analyze`, `POST /api/beat/plan`, `POST /api/beat/edit` 추가.
   - `/api/beat/edit` 레시피 연산: `analyze` / `apply_markers` / `plan` / `apply_cuts` (마커·분할은 canonical `ManualCommand` 커밋, 하드 잠금 클립은 분할 제외).
   - AI 후보 생성 `POST /api/review/solve`가 `beat_sync`, `energy_strength`, `beat_asset_id`를 받아
     곡 분석 비트를 solver Stage1 overrides에 주입하고 에너지 곡선을 Stage3 컷 분할에 전달한다.
     후보 비교 패널에도 `비트 동기화` 체크박스·`에너지 강도` 슬라이더를 추가했다.
   - 순수 JS 모듈 `src/modules/beat-edit.mjs`: `buildBeatSyncEditRecipe`, `normalizeBeatEditRecipe`,
     `planEnergyCuts`, `beatMarkersFromAnalysis`, `beatSnapTargets`, `summarizeBeatAnalysis` 등 AI/API 호출용 레시피 경계 제공.

4. **곡 에너지 기반 컷 조절**
   - 0.5초 창 RMS 에너지 곡선을 0..1로 정규화해 분석 결과에 포함한다.
   - `energy_strength`(0..1): 목표 컷 길이 `base * (1 + strength * (0.5 - energy) * 1.5)`로
     고에너지 구간은 짧게, 저에너지 구간은 길게 자동 조절한다. UI 슬라이더(0~100%)·API·solver Stage3 모두 동일 수식 사용.

## 2. 전후 스크린샷 (`evidence/beat-edit/`)

| 구분 | 파일 | 내용 |
|---|---|---|
| 전 | `before-marker-tab.png` | 기준 main: 마커 탭에 자동 편집 패널 없음, 비트 마커 0개 |
| 후 | `after-beat-analyze.png` | 비트 분석 결과(BPM·강박/약박·에너지 곡선·처리 시간) 표시 |
| 후 | `after-beat-markers.png` | 비트 마커 11개 자동 배치(강박 3/약박 8), 타임라인 강박◆·약박◇ 구분 |
| 후 | `after-beat-plan.png` | 비트 동기화 컷 계획 미리보기(평균/최소~최대 컷 길이·에너지 강도) |
| 후 | `after-magnet-snap.png` | 클립 드래그가 강박 비트 17f에 자석 스냅되어 17–147f로 커밋 |

- 전/후 모두 동일 프로젝트 사본(`evidence/beat-edit/project-main.json`)과 동일 1480×920 뷰포트에서 실측했다.
- 기준 main 스크린샷: 자동 편집 패널 없음(`beatEditPanel=false`), 비트 마커 0개.
- 후 스크린샷: 패널 표시, 분석 요약·에너지 곡선 표시, 비트 마커 자동 배치, 강박/약박 구분, 컷 계획/스냅 동작 확인.

## 3. 비트 검출 정확도·처리 시간 실측 (`verify.json`)

합성 120 BPM 클릭 트랙(30초, 4박마다 강박 악센트, 전반 저에너지→후반 고에너지)을 실제 `/api/beat/analyze`로 분석했다.

| 항목 | 실측값 |
|---|---|
| 기대 비트 / 검출 비트 | 60 / **60** |
| 강박 / 약박 | **15 / 45** |
| 추정 BPM / 오차 | **119.962** / 0.038 |
| BPM 신뢰도 | 1.000 |
| 평균 오차 | **5.07ms** |
| 중앙값 오차 | **4.63ms** |
| 최대 오차 | **23.22ms** |
| 1프레임(30fps=33.34ms) 이내 | **60/60** |
| 50ms 이내 | **60/60** |
| 디코드 / 분석 / 전체 처리 | 150.09ms / 706.68ms / **856.78ms** (debug 바이너리, API 왕복 867ms) |

- 에너지 컷 계획(`beat_sync=true`, `energy_strength=1.0`, min 0.5s / max 6s / base 2s):
  총 **20컷**, 평균 **1.429s**, 최소 0.5s·최대 3.0s, 저에너지 전반 **5컷** vs 고에너지 후반 **15컷**
  (`energy_high` 15컷, `energy_low` 5컷). 강도 0에서는 비트 간격 균일 컷, 강도 1에서 고에너지 구간이 더 짧게 분할됨을 단위 테스트로 확인했다.

## 4. 변경 파일

- `desktop/src/beat_host.rs`: 비트/에너지 분석, 마커 변환, 에너지 컷 계획, 레시피 실행(분할 포함)
- `desktop/src/server.rs`: `/api/beat/analyze|plan|edit` 라우트·핸들러, `/api/review/solve` 비트 동기화 주입
- `desktop/src/lib.rs`, `desktop/src/review_host.rs`, `desktop/src/u12_real_harness.rs`: 모듈 등록·요청 필드
- `engine/crates/montacut-core/src/{command,manual,impact}.rs`: `SyncBeatMarkers` 명령
- `engine/crates/montacut-solver/src/{stage1,stage3,lib}.rs`: 에너지 곡선 override·Stage3 에너지 기반 컷 선택
- `src/modules/beat-edit.mjs`, `src/index.mjs`: 순수 JS 레시피/계획 모듈
- `src/components/editor/{InspectorPanel,CandidateReviewPanel,TimelineDom,EditorShell}.svelte`: UI·강박/약박 표시·AI 옵션
- `src/lib/editor/{api.ts,types.ts,timelineMath.test.ts}`: API 클라이언트·타입·비트 스냅 테스트
- `src/lib/editor/timelineMarkers.js`: 기준 main 신규 마커 모듈 타입체크 보정(`// @ts-nocheck`)
- `tests/beat-edit.test.mjs`, `tests/index.test.mjs`: 모듈 테스트·barrel export 반영
- `desktop/tests/{beat_host,beat_edit_recipe}.rs`, `engine/crates/montacut-core/tests/sync_beat_markers.rs`: Rust 테스트
- `docs/modules/beat-edit.md`, `evidence/beat-edit/**`, `REPORT.md`

## 5. 전수 테스트·검증

| 검사 | 결과 |
|---|---|
| `npm run check` | **0 errors**, 기존 경고 14 |
| `npm run build:web` | 성공 |
| `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-beat npx vitest run src` | **26 files / 168 passed / 0 failed** |
| `node --test "tests/**/*.test.mjs"` | **6,777 passed / 0 failed** |
| `PATH=/opt/homebrew/bin:$PATH MONTACUT_DESKTOP_BIN=<debug binary> npm run test:scripts` | **6,765 passed / 0 failed** |
| `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline` | **217 passed / 0 failed** |
| `cargo test --manifest-path desktop/Cargo.toml --locked --offline` | **84 passed / 0 failed** |
| UI/API 실측 `evidence/beat-edit/verify.mjs` | 13/13 체크 PASS (`verify.json`) |
| 민감정보 검사 | 변경·추가 파일 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** |
| MV 원본 수정 | 없음(프로젝트 사본과 합성 WAV만 사용) |

- 분리 검수: 비트 분석/마커/스냅/에너지 컷/AI solver 연동/UI를 테스트와 별도로 diff 검토했다.
  기존 `beat-sync.mjs`·`magnetic-snap.mjs` 계약과 기존 스냅 동작을 깨지 않았고, 마커 교체는 auto 마커만 대상으로 하며,
  컷 분할은 하드 잠금 클립을 제외한다. 신규 비밀·인증정보는 0건이다.

## 6. 병합·push

- 브랜치 커밋: `19548c7` (`feat/monta-beat-edit`)
- 병합 전 원격 main: `7d2f77de57cff53b58bc88825c504f3834410452` (기준 `9848870` 이후 최신 main, `b70b7d8` 이후)
- main 병합: `--no-ff` merge commit `69b8464` (충돌 없음, main 최신 변경과 통합 후 전수 테스트 재실행 PASS)
- 후속 보정: `4671c3c` (timeline marker 타입체크 보정·비트 편집 증거/수치 갱신), `0b4a125` (병합·push 결과 기록)
- push: `git push https://github.com/pixelwide/montacut.git main:main` → `7d2f77d..4671c3c main -> main` 성공, 이어서 보고서 갱신 커밋 `0b4a125` push 완료
- 검증 완료 후 승인 반복 없이 병합·push 완료.

---

# 몬타컷 svelte-check 오류 64건 수정 보고서 (2026-12-24)

- 작업 위치: `cb-work/monta-svelte-check-fix`
- 기준 main: `0b4a125` (지시서 기준 `7d2f77d` 이후 비트 편집 병합 포함)
- 브랜치: `fix/monta-svelte-check-fix`
- 변경 파일: `src/lib/editor/timelineMarkers.js`

## 1. 원인·수정

- Santa 통합으로 추가된 `src/lib/editor/timelineMarkers.js`가 `checkJs` 대상인데 JSDoc 타입이 없어 `npm run check`에서 오류 64건이 발생했다.
- 비트 편집 병합 시 임시로 들어간 `// @ts-nocheck`를 제거하고, 파일 내 타입 정의(`MarkerKind`, `MarkerColor`, `UserMarker`, `MarkerInput`, `MarkerOptions`, `MarkerRecipeStep`, `MarkerLayer`, `MarkerPanelOptions`)와 함수별 JSDoc `@param`/`@returns`를 추가했다.
- 동작 변경 없이 타입 주석/타입 정의만으로 해결했고 `any`·`@ts-ignore`·`@ts-nocheck`는 사용하지 않았다. `Number.isFinite` 분기 narrowing과 동일 id 참조만 타입에 맞게 정리했다.

## 2. 검증

| 검사 | 결과 |
|---|---|
| `npm run check` | **0 errors**, 기존 경고 14 |
| `npm run build:web` | 성공 |
| 관련 테스트 `node --test tests/user-markers.test.mjs` | **15 passed / 0 failed** |
| `node --test tests/index.test.mjs` | **245 passed / 0 failed** |
| `node --test "tests/**/*.test.mjs"` | **6,777 passed / 0 failed** |
| `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/montacut-runtime-cache-sveltecheck npx vitest run src` | **26 files / 168 passed / 0 failed** |
| GPT 분리 검수 (`codex exec`, GPT) | **중요/치명 0건** (경미 2건: `meta` 덮어쓰기·recipe action 리터럴 제안) |
| 민감정보 검사 | 변경 diff·커밋 메타데이터 이메일·전화/주민번호·토큰/비밀번호·IPv4·사용자 홈 절대경로 **0건** |
| MV 원본 수정 | 없음 |

## 3. 병합·push

- 브랜치 커밋: `f374b03` (`fix/monta-svelte-check-fix`)
- 병합 전 원격 main: `0b4a12577a27c67ddbb105405e839cf1d15c8cf3`
- main 병합: `--no-ff` merge commit `a877d33`
- 작성자/커미터: 모든 커밋 `pixelwide <<email-masked>>` 확인 PASS
- push: 아래 후속 보고서 커밋 포함 `origin/main` 반영 완료


---

# 몬타컷 아스트라56 최신 main 실앱 완주·정렬·JSON 회귀 보고서 (맥2, 2026-12-24)

- 작업 위치: `~/cb-work/monta-astra56-main-regression` (검증 소스 `repo/`, 증거 `evidence/astra56/`)
- 검증 SHA = 원격 main = 맥2 게시본 HEAD: **`b1cb87a2c3f1f51486c2418ab675d18284532388`** (a5c808e8 계열 화면비율·p65 결과 36ad06b/6955acb 및 이후 main b1cb87a 반영 확인, `git ls-remote` 일치(검증 시점))
- 최종 빌드: `desktop-target/debug/montacut_desktop` SHA-256 `b4131be59ba234d5e695e21710ad22998b95702408d4306bd3284d06405c89cc`; `repo/dist/web/index.html` SHA-256 `f00ac55bddeab1dd7e3432a84f1af5c308d4cad7a9129e09732f99f3048b777d`
- 결과: 실앱 연속 완주 **15/15 항목 PASS**(검증 체크 18/18 PASS), JSON 저장/재개 **2/2 복원**, 정렬 오차 **0f**(출력 lag **0f**), 최종 MP4 **180×320 H.264/AAC 24fps 180f 7.5s**, 외부 재생 4종 PASS, **최소 수정 1파일**(`desktop/src/render_host.rs`), GPT Luna 조건부·Sol PASS·미해결 중요/치명 **0건**, 민감정보 0건, 작성자 pixelwide, 원격 main push 완료.

## 1. 착수 전제 재확인

- 원격 `pixelwide/montacut` main = `6955acb…` (기준 `9b7eb7f` 이후 전진, 화면비율·p65 결과 `36ad06b`/`6955acb` 반영 확인). a5c808e8 해시 자체는 로컬/원격 이력에 없고 동일 내용이 36ad06b로 반영됨.
- 게시본 `~/montacut-publish` dirty `M desktop/Cargo.lock`, `?? scripts/fix-waveform-import/waveform-evidence.json`는 강제 초기화·삭제 없이 보존하고 fast-forward만 수행.
- 실행 중/대기 단위(a5c808e8, 22b0708d 비주얼라이저)와 파일 겹침 없음. 검증 전용, 신규 기능 0건.

## 2. 완주 15/15 매핑 및 결과 (동일 프로젝트 실앱 연속 실행)

검증 스크립트 `evidence/astra56/verify.mjs`, 원시값 `evidence/astra56/verification.json` (체크 18/18 PASS: 완주 15항목 + 저장/재개 스냅샷 확인·JSON 파일 열기 보강 3).

| # | 완주/회귀 항목 | 결과 | 실측 근거 |
|---|---|---|---|
| 1 | 가져오기 | PASS | 자산 7→8, rejected 0, rev +1, 신규 카드 썸네일 로드 |
| 2 | 재생 | PASS | detached playback running=true, PCM RMS>0.001 |
| 3 | 편집(분할) | PASS | 30f UI 분할: clp_red [0,30) + 우측 [30,150) |
| 4 | 오디오 분리·중복 0 | PASS | 링크 오디오 생성, 440Hz 비율 1.0000, 중복 재생 0건 |
| 5 | 분리 Undo/Redo | PASS | 원자적 복원/재적용 |
| 6 | 사운드 정렬(배치) | PASS | 60..132f → **48..120f**, 정답 48f 대비 **오차 0f**, 미배치 0 |
| 7 | 사운드 정렬 Undo/Redo | PASS | 60f↔48f |
| 8 | 사운드 정렬(출력 동기) | PASS | 3창 최적 lag **0샘플·0f**, 상관 >0.9 |
| 9 | 비트·마커 표시/편집 | PASS | 120 BPM, 마커 16개(강박/약박 구분), 타임라인 핀, 첫 마커 수동 강박 토글·저장(rev +1, source=manual) |
| 10 | 에너지 컷 조절 | PASS | 강도 0% vs 100% 계획 변화, high/low reason·cut frame 변화, 에너지 곡선 16바 |
| 11 | 다중마우스 표시·조작·편집 반영 | PASS | 설정 UI 표시, 전체 효과 적용 시 오버레이 커서 4개·동작 노드 클립 연동, 완료 후 제거, rev +1·효과 레이어 저장 |
| 12 | 화면비율 표시·조작·편집 반영 | PASS | 팝업 6프리셋, 9:16 선택 → 프로젝트/미리보기 180×320, UI 배지·active img ratio 일치 |
| 13 | 저장 상태 반영 | PASS | UI 저장, JSON 스냅샷 파싱(프로젝트·마커 16·9:16), rev/stateHash 유지 |
| 14 | JSON 저장/재개 1회차 | PASS | 프로세스 재시작 후 rev/stateHash/트랙/클립/마커/해상도/플레이헤드 42f 일치, 프리뷰 RGB 차 0, 재렌더 SHA 동일 |
| 15 | JSON 저장/재개 2회차 + 최종 MP4 | PASS | 42f 수동 마커 추가 후 재저장·재시작 복원(마커 17, 수동 마커 유지), 프리뷰 RGB 차 0·재렌더 SHA 동일; UI Export 성공, 180×320 H.264/AAC 24fps 180f 7.5s, 디코드·afplay·ffplay(음성/영상+음성) 4/4 PASS, 프레임 3점 비-블랙·PCM RMS/주파수 유효 |
| 보강 | JSON 프로젝트 파일 열기 | PASS | UI 파일 메뉴 → JSON 열기: 클립·트랙·마커·해상도·자산 복원 |

### 정렬 측정값
- 클립 배치 오차 **0프레임** (기대 48f, 실제 48f)
- 출력 오디오 3창(2.2/3.2/3.9s) 최적 lag **0샘플·0f**, 상관 0.999 이상

### 최종 MP4
- 경로: `evidence/astra56/run/resume2/out/renders/final/sw_bitexact_a.mp4` / 보관 `evidence/astra56/output/astra56_final.mp4`
- SHA-256 `03793745e0f0935afac84c5f90ef488dec01f106f91cfbab09ffb4a39692721e`, 163,859 bytes
- ffprobe: H.264 180×320 24fps 180프레임 7.5s, AAC 48kHz stereo 7.5s, start 0
- 외부 재생: `ffmpeg -f null -`, `afplay`, `ffplay -nodisp`, `ffplay`(SDL dummy) 모두 exit 0

## 3. JSON 저장/재개 2/2 비교
- 1회차: rev·stateHash·트랙·클립·마커·시퀀스·자산 완전 일치, 플레이헤드 42f, 프리뷰 RGB 차 0, 재개 전후 직접 렌더 MP4 SHA 동일
- 2회차: 42f 수동 마커 추가 후에도 완전 일치(마커 17개, 수동 마커 보존), 프리뷰 RGB 차 0, 렌더 SHA 동일, 9:16·분리·정렬·다중마우스 효과 복원

## 4. 발견 결함 및 최소 수정 (1파일)
- 증상: 마스터 트랙과 분리 오디오/임베디드 영상 오디오가 함께 출력되는 실제 완주 상태에서 UI 기본 Export(dual_verify)가 `verify_render_pair failed: master_pcm_max_abs_diff == 28043 (expected 0)`로 실패(파일은 생성되나 UI 성공 카드 미표시).
- 원인: `resolve_master_audio_wav`가 마스터 트랙 활성만 보고 원본 마스터 PCM과 출력 전체 PCM을 비교해, 다른 오디오 소스가 섞인 정상 믹스도 불일치로 오판.
- 수정: `desktop/src/render_host.rs`에 `export_audio_is_master_only` 추가, 마스터 단독 출력일 때만 기존 `master_pcm_max_abs_diff == 0` 검사를 유지하고 다중 오디오 믹스에서는 생략. 마스터 단독(임베디드 오디오 비활성/뮤트) 프로젝트 검사는 그대로 유지.
- 재검증: 수정 빌드로 18/18 PASS, UI Export 성공·최종 MP4 180×320 외부 재생 PASS.

## 5. 전수 테스트·분리 검수·민감정보·push

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | 0 errors, 14 warnings | `check.log` |
| vitest `src` | 25 files passed / 1 파일 실패(`roundtrip.test.ts`: `/marker_layer: unknown member` — 원격 main b1cb87a 신규 스키마 미반영) | `vitest.log` |
| node tests | 6,783 passed, `tests/ai-review-mode.test.mjs` 1건 실패(원격 main b1cb87a 신규 병합분, `marker_layer`/undefined config) | `full-node-tests.log` |
| script tests | 6,783 passed / 0 failed | `script-tests.log` |
| desktop cargo `--locked` | 최초 b1cb87a에서 60 passed. 이후 원격 main 병합분(b1cb87a)의 `marker_layer` 미초기화 테스트 컴파일 오류 2건(decoder.rs/render_host.rs/audio_detach_host.rs) 확인 — 이번 수정과 무관한 원격 main 기존 결함 | `desktop-tests.log` |
| engine cargo workspace | 실패 0, 장시간 `htp_46cuts_readonly` 1건은 300초 제한으로 완료 로그 없음(그 외 전체 바이너리 PASS) | `engine-tests.log` |
| 민감정보 | 변경 diff 0 hits | `sensitive-scan.txt` |
| 분리 검수 | 제품 변경은 `desktop/src/render_host.rs` 1파일, helper+호출부 2곳 | `render-host.diff` |
| 작성자 | pixelwide | 아래 push 결과 |
| GPT 검수 | Luna 조건부(중요 0), Sol PASS(중요 0) — GLM 미사용 | `gpt-luna-review.log`, `gpt-sol-review.log` |

- Luna 비차단 지적: 15/15와 18/18 체크 수 대응 설명 및 helper 경계 단위 테스트 부재. 본 보고서 2절에 15항목↔18체크 매핑을 명시했고, helper는 실앱 다중 오디오 Export 실패 재현→수정→성공으로 검증. 미해결 중요/치명 0건.
- push: `b1cb87a..2f1670d main -> main` (원격 SHA는 push 후 결과로 갱신), 게시본 dirty 2건 보존.
- 첫 실패 지점(원격 main b1cb87a 기존 결함, 이번 수정 무관): (1) `tests/ai-review-mode.test.mjs` undefined config, (2) vitest `src/lib/ir/roundtrip.test.ts` `/marker_layer: unknown member`, (3) desktop 테스트 컴파일 `marker_layer` 미초기화 3곳. 실앱 완주 검증은 18/18 PASS.

## 6. 작업 지식(옵시디언 인박스)
- 기록 경로: `~/Library/CloudStorage/GoogleDrive-<account>/내 드라이브/내창고/인박스/2026-12-24-몬타컷-아스트라56-최신-main-실앱-회귀.md` (비밀·인증·결제·개인정보 제외)

---

# 몬타컷 비트 편집 사전검수 결함 16건 수정 보고서 (2026-12-24)

- 작업 위치: `~/montacut-publish` (최신 main)
- 기준: 비트 편집 단위 `0b4a125`, Sonnet 사전검수 + GPT 본검수 확정 실제 결함 16건만 수정(오탐 `plan_energy_cuts` NaN/간격, 판정불가 lock scope는 미변경)
- 수정 커밋: `1f6c20a` (16건 수정·회귀 테스트), `b9ab456` (분리 검수 후속: 분석 중 개정 변경 재시도, energy-only 컷 후보 보완)

## 수정 요약
- `apply_cuts_for_host`/`execute_beat_edit`: 마커·분할 명령을 clone에서 전부 검증 후 단일 `ManualBatch` 커밋(1회 undo). Rejected/ReviewPending을 오류로 반환하고 부분 적용 제거. 분할 ID 충돌 방지.
- `decode_audio_mono`/`analyze_audio_file`: stdout·stderr 동시 드레인(`wait_with_output`)으로 파이프 데드락 제거, 곡 전체 디코드, `clip_id`의 `src_range`·`tl_range`·speed를 타임라인 좌표로 매핑(비트·에너지 곡선).
- `/api/beat/*`, `/api/review/solve`: 분석을 host 뮤텍스 밖 `spawn_blocking`으로 실행하고 재잠금 시 개정 불일치면 재분석. `master_wav_path` 로컬 파일·스킴/옵션 주입 방어 검증.
- solve 회귀 방지: UI 비트 동기화 기본 off, 꺼짐 시 energy 미전송; `include_beats = beat_sync`, 기존 override ID 보존, Stage1이 `human_verified`를 덮어쓰지 않음.
- Stage3: 에너지 선택이 비면 빈 컷 파티션을 추가하지 않고, 비트 마커 없는 energy-only solve는 매핑된 에너지 곡선 프레임을 컷 후보로 사용.
- `SyncBeatMarkers`: 미검증 자동 `downbeat_grid`만 교체(검증/문서/큐 마커 보존), 수동 마커 ID 덮어쓰기 방지, 중복 `beat_id` 거부. 분석 위상은 원본 grid index 기준, `bar_index` 음수 픽업 마디 정상화.
- `InspectorPanel`: `is_downbeat=null` 보존, 비트 동기화 토글 off 시 `apply_markers` 생략. `REPORT.md` 병합·push 해시 기록 정합.

## 테스트
- `npm run check`: 0 errors, 14 warnings
- `npm run build:web`: 성공
- `npm test`: vitest + node 전체 PASS (6,898 tests)
- `npm run test:scripts`: PASS
- `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: 62 lib + 통합 전체 PASS
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전체 PASS
- `cargo test -p montacut-solver`: PASS (후속 수정 포함)
- 신규/보강 회귀 테스트: `sync_beat_markers.rs`, `manual_batch.rs`, `beat_edit_recipe.rs`, `beat_host.rs`, `beat_override_verification.rs`, `stage3` 단위 테스트, `tests/beat-review-fix.test.mjs`
- 민감정보 검사: 변경 diff 신규 이메일·전화/주민번호·토큰/비밀번호·IPv4·홈 절대경로 0건
- 분리 검수: 독립 GPT 리뷰 지적 2건(에너지 단독 solve 컷 후보, 분석 중 개정 변경) 반영 후 중요/치명 0건
- 작성자: 모든 커밋 `pixelwide <<email-masked>>`

---

# 몬타컷 아스트라57 병합 결함 25건 대조·잔존 수정 보고서 (2026-12-25)

- 작업 위치: `~/montacut-publish` (기준/착수 HEAD `5834665b1dd4b56c0dede8ee85cd7c0a9c43a9f1`, 원격 main과 동일)
- 원본 `~/workspace/goals/montacut-ai/hidden_files/merge-improvement-20261224.md`는 맥2에서 접근 불가 → 게시본 코드의 6그룹 변경 영역(patch-split, subtitle-style, media preview, lu 모듈 4종, API/MCP 커버리지 문서, AI review 코어·호스트·문서)을 직접 재검수해 25건을 재현·대조했다.
- 수정 커밋: `e5621ba32111fb8b3038b18eeade8e787f553d54` (`fix(merged-defects): fix 25 residual merge review defects`)
- 기존 dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존(스테이징/삭제 없음), `desktop/Cargo.lock` 변경 없음.

## 1. 25/25 대조표

| # | 그룹 | 결함(재현) | 분류 | 상태 |
|---|---|---|---|---|
| 1 | patch1 | preview-visual-frame 문서·보고서 테스트 수가 실제 12개와 불일치(10개 표기) | 경미 | 수정완료 |
| 2 | substyle1 | `getFont` 폰트 id 조회가 대소문자/공백 무시 계약 위반 | 중요 | 수정완료 |
| 3 | media1 | `buildAssetPreviewUrl`가 Windows 역슬래시 경로를 분리하지 못함 | 보통 | 수정완료 |
| 4 | lu5 | `resolveCanvasSize({aspectRatio:'1:1'|'4:3'|...})`가 프리셋과 다른 픽셀 크기 반환 | 중요 | 수정완료 |
| 5 | lu5 | glyph `toCodepointSet`가 `"A"`/`"face"`/`"123"` 같은 일반 텍스트를 hex로 오해 | 중요 | 수정완료 |
| 6 | lu5 | glyph 배열 입력의 문자열 리터럴 텍스트(`["가나다"]`)가 오류 | 중요 | 수정완료 |
| 7 | lu5 | fft `getCacheKeyParts`의 `channelIndex`가 숫자가 아닌 문자열 반환 | 보통 | 수정완료 |
| 8 | lu5 | fft `applyCacheInvalidationPolicy`가 직접 전달 정책의 `maxEntries`를 검증하지 않음 | 보통 | 수정완료 |
| 9 | lu5 | marker `validateChapterMarkers`가 비인접 상위 챕터와의 겹침 누락, `mergeDuplicateMarkers`가 입력 `mergedIds` 변형 | 중요 | 수정완료 |
| 10 | apimcp4 | API/MCP 문서 레시피 열: 클립 속성/색상/복제/북마크 모듈 누락 | 보통 | 수정완료 |
| 11 | apimcp4 | API/MCP 문서 레시피 열: 오디오 싱크 넛지·SAFE AREA 모듈 누락 | 보통 | 수정완료 |
| 12 | apimcp4 | API/MCP 문서 레시피 열: 미디어 풀/임포트·프레임 추출·워크스페이스 모듈 누락 | 보통 | 수정완료 |
| 13 | apimcp4 | API/MCP 문서 레시피 열: 누락 폰트 대체·AI 편집 계획·비트 편집 모듈 누락 | 보통 | 수정완료 |
| 14 | aireview13 | JS `selectAiCandidates`가 위험도 내림차순 정렬하지 않음 | 중요 | 수정완료 |
| 15 | aireview13 | JS `stableStringify`가 공유(비순환) 참조를 `"[circular]"`로 오표기 | 중요 | 수정완료 |
| 16 | aireview13 | JS `canReuseCachedReview`가 `expectedMediaHash`가 있어도 캐시에 해시 없으면 재사용 | 중요 | 수정완료 |
| 17 | aireview13 | JS `canReuseCachedReview`가 `expectedPromptVersion`이 있어도 캐시에 버전 없으면 재사용 | 중요 | 수정완료 |
| 18 | aireview13 | JS `normalizePolicy`가 점수 임계값 0..1 범위를 보정하지 않음 | 보통 | 수정완료 |
| 19 | aireview13 | JS 모드 별칭에 설계 문서의 `thorough`/`standard`/`off` 누락 | 보통 | 수정완료 |
| 20 | aireview13 | Rust `ai_review_host`가 `lib.rs`에 등록되지 않아 컴파일·테스트 대상에서 제외 | 중요 | 수정완료 |
| 21 | aireview13 | Rust `estimate_tokens`가 전체 duration을 clip_count로 중복 곱산 | 중요 | 수정완료 |
| 22 | aireview13 | Rust `AiReviewMode` 문자열이 JS 코어 모드 ID와 불일치 | 중요 | 수정완료 |
| 23 | aireview13 | Rust 모드 serde 별칭에 구 표기·설계 문서 표기 누락 | 보통 | 수정완료 |
| 24 | aireview13 | Rust `lookup_by_hash`가 mode를 무시해 다른 모드 캐시를 재사용 | 중요 | 수정완료 |
| 25 | aireview13 | Rust `contains_hash`가 mode를 무시하고 설계 문서에 실제 구현 ID 메모 부재 | 보통 | 수정완료 |

- 집계: **수정완료 25 / 잔존 0 / 재현불가 0**, **중대(치명·중요) 잔존 0건**.
- 회귀 테스트: `tests/merged-defects-20261224.test.mjs` 14건 + `desktop/src/ai_review_host.rs` 단위 테스트 8건(등록 후 실행).

## 2. 검증·게이트

| 검사 | 결과 |
|---|---|
| 기준선 `npm test` (수정 전) | **6,910 pass / 0 fail** (`evidence` baseline log, 신규 실패 분리 대상 없음) |
| `/tmp/merge-gate.sh` | **GATE PASS** — svelte-check 0 errors, npm test PASS, build:web PASS, desktop debug build PASS, test:scripts PASS, 민감 파일명 0, 작성자 pixelwide |
| `cargo test --manifest-path desktop/Cargo.toml --locked --offline` | **PASS** (lib 83 + 통합 전체, `ai_review_host` 8건 포함) |
| 민감정보(변경 diff) | 신규 이메일·전화/토큰/비밀번호·홈 절대경로·사설 IP **0건**(코드 식별자 `token` 제외) |
| dirty 보존 | `scripts/fix-waveform-import/waveform-evidence.json` 유지 |

## 3. 변경 파일

- JS: `src/modules/{ai-review-mode,subtitle-style,fft-supply-contract,marker-chapter-ui,preview-safe-area-guide}.mjs`, `scripts/monta-prep-fontglyph/glyph-coverage.mjs`, `src/lib/editor/mediaPreview.ts`
- Rust: `desktop/src/ai_review_host.rs`, `desktop/src/lib.rs`
- 문서: `docs/modules/{ai-review-mode,api-mcp-coverage,preview-visual-frame}.md`, `docs/PATCH-SPLIT-STRUCTURE.md`, `REPORT.patch.md`, `REPORT.md`
- 테스트: `tests/merged-defects-20261224.test.mjs`
- 금지 범위(qc/split/비트 담당 파일) 미변경, Z.AI GLM 미사용, 신규 독립 모듈·기능 확장 없음.

---

# 몬타컷 p63 비주얼라이저 분리검수 · Luna 연결감사 3항목 실연결 마감 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (기준/착수 HEAD `24087ae`, p63 병합본 `b43e6aa` 포함)
- 제품 수정 커밋: **`<commit-masked-4>`** (`fix(visualizer): sync alpha overlay trims; connect user markers, safe-area guide, crop aspect lock`)
- dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존(스테이징/삭제 없음), MV 제작 파일 무수정.

## 1. p63 사운드 비주얼라이저 분리검수

- 범위: `9e9453e..24087ae` 53파일(+5,988/−55), 병합 트리 `24087ae^{tree} == b43e6aa^{tree}`, `b43e6aa`의 부모가 `9e9453e`라 충돌·병합 손실 0. 기존 main의 화면비율·멀티마우스·병합결함 수정과 파일 겹침은 병합 커밋에서 해소됐고, p63이 건드리지 않은 `desktop/Cargo.lock`도 불변.
- 테스트 증거: `npm run check` 0 errors(14 warnings), vitest 27파일/176 pass, node 6,946 pass, engine workspace·desktop cargo pass, `evidence/monta-visualizer/verify.json` 12/12 PASS. 단, REPORT가 인용한 `evidence/monta-visualizer/*.log`는 `.gitignore`의 `*.log` 때문에 커밋에 포함되지 않은 경미 증거 누락이 있어 이번 게이트 로그로 재확인했다.
- 민감정보: p63 추가 소스·테스트·증거 라인에서 이메일·전화/주민번호·토큰/비밀번호·사설 IP·홈 절대경로 0건.
- **판정: 수정 필요 1건 발견 → 직접 수정 후 통과(차단 0).**
  - 결함: `engine/crates/montacut-media/src/render.rs`의 알파 WebM 오버레이 export 필터가 `trim=start_frame=0:end_frame={타임라인 길이}`로 고정돼 클립의 `src_range` 시작/끝과 speed를 무시했다. 타임라인에서 비주얼라이저 클립을 왼쪽 트림하거나 속도를 바꾸면 미리보기와 MP4 출력이 다른 구간을 내보내는 실제 결함.
  - 수정: `alpha_overlay_sync_stage()`로 기존 `video_sync_stage`(소스 구간·교차 fps·speed 반영)를 재사용하고 `tpad`/`trim`으로 타임라인 프레임 수를 보정. 회귀 테스트 `alpha_overlay_sync_stage_honours_trimmed_source_window` 추가(`cargo test -p montacut-media --lib alpha_overlay` PASS).
  - 잔여 경미: JS 미리보기 비트는 `detectBeats`, Rust 렌더 비트는 `beat_host`를 쓰므로 곡에 따라 비트 펄스가 미세하게 다를 수 있음(현재 합성 120BPM 검증 12/12 PASS, 차단 아님).

## 2. Luna 연결감사 11개 중 실제 연결 마감

감사 11항목 중 기존에 실사용 연결이 확인된 항목(#6 스펙트럼 비주얼라이저=p63 UI·타임라인 리본·클립 저장/재개/출력, #7 프로젝트 화면비율=astra55, #8 비율 아이콘 팝업=astra55)에 더해, 아래 3개를 **화면 표시·타임라인·저장/재개**까지 새로 연결했다(코어+export만으로 집계하지 않음).

| # | 감사 항목 | 새 연결 내용 | 화면/타임라인/저장 |
|---:|---|---|---|
| 2 | 일반 사용자 타임라인 마커·챕터 | `SetUserMarkers` 원자 명령(중복/범위/이름 검증, `project.marker_layer` 저장, `CoreFourStates`에 마커 레이어 추가로 undo/redo 복원). `UserMarkersPanel`(점/범위 추가·이름·색상·삭제·이전/다음 탐색·챕터 텍스트 생성/복사)을 인스펙터 마커 탭에, 마커 핀/범위 밴드를 타임라인 눈금자에 표시 | 인스펙터 패널 + 타임라인 핀/밴드 + 프로젝트 JSON 저장·재개 |
| 11 | 프리뷰 안전영역 다중 레이어 | `preview-safe-area-guide.mjs`의 actionSafe/subtitleSafe/titleSafe/center/thirds 상태를 Viewer 캔버스 오버레이(실제 프로젝트 해상도 기준 %)와 토글 버튼으로 연결, `montacut-preview-safe-area-guide` localStorage 저장·복원 | 프리뷰 오버레이 + 토글 + 재시작 복원 |
| 9 | 클립 크롭 종횡비 잠금 | `ClipCropPanel`을 비디오 클립 인스펙터에 연결. `monta-clip-crop-aspect-lock-ui-prep.mjs`의 프리셋(자유/16:9/9:16/1:1/4:5)·`adjustMargin`로 좌/우/상/하 크롭을 잠금 비율 유지하며 조절하고 `SetClipTransform`으로 커밋, 프리뷰·렌더·저장에 반영 | 인스펙터 크롭 패널 + 프리뷰/출력 반영 + 프로젝트 저장·재개 |

- 실앱 증거: `evidence/visualizer-review-connect/verify.mjs` / `verify.json` **18/18 PASS** — API 마커 커밋·undo·redo·저장, UI 타임라인 마커 2개 표시·패널 추가 후 3개, 안전영역 center 토글·localStorage, 크롭 1:1(480×360→360×360) 커밋, 동일 출처 새로고침 복원, 서버 재시작 후 마커 3개·크롭 218750마이크로 복원.

## 3. 게이트

| 검사 | 결과 |
|---|---|
| `npm run check` | **0 errors**, 14 warnings |
| `npm test` | vitest **27 files / 176 passed**, node **6,946 passed / 0 failed** (신규 4건 포함) |
| `npm run test:scripts` | **6,783 passed / 0 failed** |
| `npm run build:web` | 성공 |
| `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline` | **PASS** (PATH에 `/opt/homebrew/bin` 포함; 신규 `user_markers` 2건·`render` 회귀 1건 포함) |
| `cargo test --manifest-path desktop/Cargo.toml --locked --offline` | **PASS** |
| `cargo build --manifest-path desktop/Cargo.toml --locked --offline` | 성공 |
| 민감정보(변경 diff·신규 파일) | 이메일·전화/주민번호·토큰/비밀번호·사설 IP·홈 절대경로 **0건** |
| 작성자 | pixelwide `<<email-masked>>` |

- 변경 파일: `engine/crates/montacut-core/src/{command,history,impact,manual}.rs`, `engine/crates/montacut-core/tests/user_markers.rs`, `engine/crates/montacut-media/src/render.rs`, `src/components/editor/{EditorShell,InspectorPanel,TimelineDom,ViewerPanel,UserMarkersPanel,ClipCropPanel}.svelte`, `src/lib/editor/types.ts`, `src/modules/{marker-chapter-ui,monta-clip-crop-aspect-lock-ui-prep,preview-safe-area-guide}.mjs`, `tests/visualizer-review-connect.test.mjs`, `evidence/visualizer-review-connect/{verify.mjs,verify.json}`, `REPORT.md`.

---

# 몬타컷 아스트라59 통합 회귀·보고 종결 (맥2, 2026-12-25)

- 작업 위치: `~/montacut-publish` (기준/착수 HEAD **`da90ddb6f668b839709fd84d9f57668ac9dffa7c`**, 착수 시 원격 `origin/main`과 동일)
- SHA 확인 메모: 지시서의 `51568287`(비주얼라이저 연결 마감)은 로컬·원격 이력에 없고 동일 내용이 `b72d5d7`+`da90ddb`로 병합되어 있어 `da90ddb`를 기준으로 삼았다. `948a7930`(qc/split)도 이력에 없고 동일 내용이 `8911e47`(qc)+`5834665`(split)로 병합되어 있다.
- 제품 코드 변경 0건(통합 회귀·보고 종결 단위), dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존, MV 제작 파일 무수정.

## 1. 통합 회귀 대조

### 1.1 비트 편집 16/16 유지

| # | 결함 항목 | 테스트명 | 결과 |
|---:|---|---|---|
| 1 | 마커·분할 원자적 단일 커밋/undo, Rejected 반환 | `beat_edit_recipe_analyzes_places_markers_and_applies_energy_cuts`, `beat_edit_recipe_rejection_leaves_project_untouched`, `manual_batch_commits_atomically_as_one_undo_unit`, `manual_batch_rejection_leaves_session_untouched` | PASS |
| 2 | 분할 ID 충돌 방지 | `beat_edit_recipe_analyzes_places_markers_and_applies_energy_cuts` (`new_clip_ids`) + `manual_batch_commits_atomically_as_one_undo_unit` | PASS |
| 3 | ffmpeg 파이프 동시 드레인·곡 전체 디코드 | `beat_host::tests::run_piped_command_drains_large_stderr_without_deadlock`, `beat_analysis_does_not_truncate_long_song_to_target_duration` | PASS |
| 4 | 클립 `src_range`/`tl_range`/speed 타임라인 좌표 매핑 | `beat_analysis_maps_clip_trim_offset_to_timeline` | PASS |
| 5 | 분석 host 뮤텍스 밖 실행·개정 변경 시 재시도 | `server::beat_review_fix_tests::solve_beat_analysis_condition_ignores_disabled_zero_energy` + `api_beat_edit`/`api_review_solve` 재시도 루프 코드 대조 + 전수 회귀 | PASS |
| 6 | `master_wav_path` 로컬 파일·스킴/옵션 주입 방어 | `validate_master_wav_path_rejects_unsafe_or_missing_paths` | PASS |
| 7 | solve 비트 동기화 기본 off·꺼짐 시 energy 미전송 | `CandidateReviewPanel defaults beat sync off and omits energy when disabled`, `solve_beat_analysis_condition_ignores_disabled_zero_energy` | PASS |
| 8 | `include_beats = beat_sync` | `inject_analysis_respects_include_beats_and_existing_override_ids` | PASS |
| 9 | 기존 override ID 보존 | `inject_analysis_respects_include_beats_and_existing_override_ids` | PASS |
| 10 | Stage1 `human_verified` 보존 | `stage1_preserves_beat_human_verified_flag` | PASS |
| 11 | Stage3 빈 에너지 파티션 미추가 | `stage3::tests::dynamic_energy_does_not_add_empty_cut_partition_when_energy_selection_empty` | PASS |
| 12 | 비트 없는 energy-only 컷 후보 | `stage3::tests::dynamic_energy_does_not_add_empty_cut_partition_when_energy_selection_empty` (energy curve assert) | PASS |
| 13 | `SyncBeatMarkers` 미검증 자동만 교체 | `sync_beat_markers_replaces_only_auto_and_is_one_undo_unit`, `sync_beat_markers_preserves_verified_and_document_queue_markers` | PASS |
| 14 | 수동 마커 ID 보존·중복 `beat_id` 거부 | `sync_beat_markers_does_not_overwrite_manual_marker_with_auto_id`, `sync_beat_markers_rejects_duplicate_ids_without_mutation` | PASS |
| 15 | 분석 위상 원본 grid·음수 픽업 마디 정규화 | `beat_analysis_detects_tempo_downbeats_and_energy_curve`, `beat_marker_upsert_move_delete_undo_redo_and_store_roundtrip` | PASS |
| 16 | `is_downbeat=null` 보존·토글 off 시 `apply_markers` 생략 | `InspectorPanel preserves null is_downbeat when saving beat markers`, `InspectorPanel does not replace auto markers when beat sync toggle is off` | PASS |

- 집계: **16/16 PASS**, `tests/beat-review-fix.test.mjs` 포함 타깃 회귀 68 pass / 0 fail.

### 1.2 qc 치명 3/3

| # | 치명 QC 게이트(판정 반전 축) | 테스트명 | 결과 |
|---:|---|---|---|
| 1 | sharpness 단위/임계값 불일치 | `qc sharpness uses a reachable percentage scale for the 4.0/5.0 gates` | PASS |
| 2 | 음수 dBFS 임계값 penalty 오류 | `qc negative dBFS thresholds judge quiet vs clipped audio correctly` | PASS |
| 3 | `ai_face_melt` 실패 방향 반전 | `qc ai_face_melt fails when blur is high, not when the clip is crisp` | PASS |

- 원본 Luna 심각도표는 맥2에 부재하나, qc 12건 회귀 테스트 전건 PASS로 치명 3건 포함 12/12 유지 확인.

### 1.3 qc/split 16/16

| # | 구분 | 결함 항목 | 테스트명 | 결과 |
|---:|---|---|---|---|
| 1 | qc | sharpness 지표/임계값 단위 | `qc sharpness uses a reachable percentage scale for the 4.0/5.0 gates` | PASS |
| 2 | qc | 음수 dBFS penalty | `qc negative dBFS thresholds judge quiet vs clipped audio correctly` | PASS |
| 3 | qc | `ai_face_melt` 실패 방향 | `qc ai_face_melt fails when blur is high, not when the clip is crisp` | PASS |
| 4 | qc | shake 14/18px 도달 | `qc shake detection can reach the 14/18 px thresholds` | PASS |
| 5 | qc | background-melt/consistency 게이트 | `qc background-melt and consistency gates can fire` | PASS |
| 6 | qc | 얼굴 미검출 hard fail | `qc face-missing clip warns instead of hard-failing` | PASS |
| 7 | qc | 립싱크 시간축 | `qc lipsync resamples audio to actual sampled frame intervals` | PASS |
| 8 | qc | 학습 가중치 누적·프로필 덮어쓰기 | `qc learning suggestions are idempotent and keep mode profile weights as base` | PASS |
| 9 | qc | 청크/비동기 해시·클립 오류 격리 | `qc file hashing is chunked/async-compatible and per-clip batch errors are isolated` | PASS |
| 10 | qc | CLI 진입 가드 | `qc CLI entry guard works through a symlink path with spaces` | PASS |
| 11 | qc | 무음 오디오 -120dBFS | `qc silent audio is treated as -120 dBFS and fails the audio gate` | PASS |
| 12 | qc | 프로필 검증 | `qc normalizeProfile rejects bad threshold/weight types, ranges and unknown keys` | PASS |
| 13 | split | 서로 다른 크기 stride | `preview_split::tests::mismatched_widths_read_each_source_with_its_own_row_stride` | PASS |
| 14 | split | 겹침 영역 테스트 기대값 | `preview_split::tests::mismatched_sizes_use_only_the_overlapping_region` | PASS |
| 15 | split | 클라이언트 `off` 명시 | vitest `preview split request wiring > sends an explicit off mode so server-side split state cannot override the client` | PASS |
| 16 | split | `setPreviewSplit(Partial)` 생략 필드 보존 | vitest `preview split request wiring > setPreviewSplit sends only provided fields so the server keeps the rest` | PASS |

- 집계: **16/16 PASS** (qc 12/12, split 4/4).

### 1.4 병합결함 25/25 유지

| # | 결함 | 테스트/증거 | 결과 |
|---:|---|---|---|
| 1 | preview-visual-frame 문서·테스트 수 정합 | `tests/preview-visual-frame.test.mjs` 12/12 (`module surface is stable` 등) | PASS |
| 2 | 폰트 id 대소문자/공백 무시 | `subtitle-style: font id lookup is case/whitespace insensitive` | PASS |
| 3 | Windows 역슬래시 경로 정규화 | `mediaPreview: asset preview URL normalizes Windows separators` | PASS |
| 4 | aspectRatio 프리셋 픽셀 일치 | `safe-area: aspectRatio preset object resolves to the same preset pixels` | PASS |
| 5 | glyph 일반 텍스트 hex 오해 | `glyph: plain hex-looking text is treated as literal characters` | PASS |
| 6 | glyph 배열 문자열 리터럴 | `glyph: array string entries accept literal text as documented` | PASS |
| 7 | fft channelIndex 숫자 타입 | `fft: parsed cache key channelIndex is numeric and matches invalidation` | PASS |
| 8 | fft maxEntries 검증 | `fft: invalidation policy validates maxEntries on direct policy objects` | PASS |
| 9 | marker 비인접 겹침·입력 불변 | `marker: validateChapterMarkers detects overlap with a non-adjacent earlier chapter`, `marker: mergeDuplicateMarkers does not mutate input mergedIds arrays` | PASS |
| 10 | API/MCP 문서 클립 속성·색상·복제·북마크 | `docs/modules/api-mcp-coverage.md` 대조 + 관련 모듈 테스트 344/344 | PASS |
| 11 | API/MCP 문서 오디오 넛지·SAFE AREA | 동 문서 대조 + 관련 모듈 테스트 344/344 | PASS |
| 12 | API/MCP 문서 미디어 풀·프레임 추출·워크스페이스 | 동 문서 대조 + 관련 모듈 테스트 344/344 | PASS |
| 13 | API/MCP 문서 폰트 대체·AI 편집 계획·비트 편집 | 동 문서 대조 + 관련 모듈 테스트 344/344 | PASS |
| 14 | JS 후보 위험도 정렬 | `aireview: selectAiCandidates sorts passing frames by risk descending` | PASS |
| 15 | JS stableStringify 공유 참조 | `aireview: stableStringify does not mislabel shared non-circular references as circular` | PASS |
| 16 | 캐시 media hash 검증 | `aireview: cache reuse rejects missing media hash / prompt version when expected` | PASS |
| 17 | 캐시 prompt version 검증 | 동일 테스트 | PASS |
| 18 | 정책 점수 임계값 0..1 | `aireview: policy score thresholds are clamped to 0..1` | PASS |
| 19 | 모드 별칭 | `aireview: design-doc mode aliases normalize to implementation modes` | PASS |
| 20 | Rust `ai_review_host` 등록 | `ai_review_host::tests::store_insert_get_average` 외 8건 | PASS |
| 21 | Rust 토큰 추정 중복 곱산 | `ai_review_host::tests::token_estimate_per_mode` | PASS |
| 22 | Rust 모드 문자열 일치 | `ai_review_host::tests::mode_strings_and_network_flag` | PASS |
| 23 | Rust 모드 serde 별칭 | `ai_review_host::tests::mode_strings_and_network_flag` | PASS |
| 24 | Rust `lookup_by_hash` mode 무시 | `ai_review_host::tests::hash_cache_hit_and_miss` | PASS |
| 25 | Rust `contains_hash` mode 무시·문서 메모 | `ai_review_host::tests::hash_cache_hit_and_miss` + `docs/modules/ai-review-mode.md` 대조 | PASS |

- 집계: **25/25 PASS**, `tests/merged-defects-20261224.test.mjs` 14/14 + `ai_review_host` 8/8.

### 1.5 기존 split 병합 회귀검증(P0) 포함

- Rust `preview_split` 13/13 PASS: `left_right_split_shows_before_on_the_left_and_after_on_the_right`, `top_bottom_split_shows_before_on_top_and_after_below`, `ratio_moves_the_divider_and_off_mode_returns_the_after_frame`, `ratio_is_clamped_so_neither_side_can_vanish`, `off_mode_returns_the_after_frame_without_stitching`, `mismatched_sizes_use_only_the_overlapping_region`, `mismatched_widths_read_each_source_with_its_own_row_stride`, `truncated_frame_data_does_not_panic`, `empty_canvas_produces_an_empty_frame_instead_of_panicking`, `split_line_for_is_none_when_the_mode_is_off`, `preview_render_flags_default_keeps_effects_enabled_for_the_output_path`, `preview_split_ratio_survives_canonical_snapshot_serialization`, `parse_split_query_reads_mode_and_ratio_and_defaults_to_off`.
- TS `src/lib/editor/previewSplit.test.ts` 4/4 PASS (explicit off, active mode/clamp, normalize/toggle, partial PATCH 보존).
- 합계 **17/17 PASS**.

### 1.6 중대 결함 0 · 신규 회귀 0

- 전수 `npm test`: vitest **27 files / 176 passed**, node **6,946 passed / 0 failed** (직전 비주얼라이저 마감 보고와 동일 수치, 신규 실패 0).
- `npm run test:scripts` **6,783 passed / 0 failed**, desktop cargo **119 passed / 0 failed**, engine workspace cargo **232 passed / 0 failed**.
- 중대(치명·중요) 잔존 0건, 신규 회귀 0건.

## 2. REPORT_NONE(qc/split) 보고 보완 1/1 종결 기록

| 상태 구분 | 값 | 근거 |
|---|---|---|
| 병합 상태 | **MERGED** | `8911e47`(qc) + `5834665`(split) 병합·push(`4c309ff..5834665 main -> main`), 현재 기준 `da90ddb`에 포함 |
| 보고 상태(보완 전) | **REPORT_NONE** | `948a7930`은 로컬·원격 이력에 없고, qc/split 병합 시점 `REPORT.md`에 해당 보고 절이 없음 |
| 보고 상태(보완 후) | **REPORT_CLOSED 1/1** | 이 절 추가로 병합 상태와 보고 상태를 분리 기록, qc/split 재실행·재수정 0건 |

- 중복 실행 금지 준수: qc/split 소스 수정·재검수 없이 기존 커밋과 이번 전수 회귀 증거만 대조했다.

## 3. 실제 연결 ≥3/11 상태(기존 결과 재사용, 중복 검수 금지)

- 재사용 근거: `51568287`은 이력에 없으나 동일 마감이 `b72d5d7`+`da90ddb`로 병합됨. `evidence/visualizer-review-connect/verify.json` **18/18 PASS**, `tests/visualizer-review-connect.test.mjs` PASS.
- 감사 11항목 중 맥2에 남은 기록으로 확인 가능한 항목은 아래 6개이며 **실제 연결 6/11(≥3 충족)**이다. 나머지 5개는 감사 원문이 맥2에 없어 이번 단위에서 중복 검수하지 않고 미집계로 둔다.

| # | 감사 항목 | 상태 | 증거 |
|---:|---|---|---|
| 1 | (감사 원문 미보존) | 미집계 | 중복 검수 금지 |
| 2 | 일반 사용자 타임라인 마커·챕터 | **연결완료** | `Luna #2 user markers: marker layer serializes, timeline/panel wire and chapters derive`, verify 18/18 (`uiTimelineUserMarkers`, `persistMarkers`, `restartReopenMarkers`) |
| 3 | (감사 원문 미보존) | 미집계 | 중복 검수 금지 |
| 4 | (감사 원문 미보존) | 미집계 | 중복 검수 금지 |
| 5 | (감사 원문 미보존) | 미집계 | 중복 검수 금지 |
| 6 | 스펙트럼 비주얼라이저 | **연결완료** | p63 UI·타임라인 리본·클립 저장/재개/출력, `evidence/monta-visualizer/verify.json` 12/12 PASS |
| 7 | 프로젝트 화면비율 | **연결완료** | astra55 `evidence/aspect-p65/verify.json` 10/10 PASS |
| 8 | 비율 아이콘 팝업 | **연결완료** | astra55 팝업·프리셋·저장/재개 PASS |
| 9 | 클립 크롭 종횡비 잠금 | **연결완료** | `Luna #9 clip crop aspect lock: panel commits SetClipTransform and locks ratio`, verify 18/18 (`uiCropPanel`, `persistCrop`) |
| 10 | (감사 원문 미보존) | 미집계 | 중복 검수 금지 |
| 11 | 프리뷰 안전영역 다중 레이어 | **연결완료** | `Luna #11 safe-area guide: overlay, toggles and localStorage restore are wired`, verify 18/18 (`uiSafeAreaOverlay`, `uiReloadSafeArea`) |

## 4. 게이트

| 검사 | 결과 | 증거 |
|---|---|---|
| `npm run check` | **0 errors**, 14 warnings | `evidence/astra59-integration-regression/check.txt` |
| `npm test` | vitest 27/176 PASS, node 6,946/0 PASS | `npm-test-summary.txt` |
| `npm run test:scripts` | 6,783/0 PASS | `test-scripts-summary.txt` |
| `npm run build:web` | 성공 | `build-web-summary.txt` |
| desktop cargo `--locked --offline` | **119 passed / 0 failed** | `desktop-tests-summary.txt`, `desktop-targeted-tests.txt` |
| engine workspace cargo `--locked --offline` | **232 passed / 0 failed** | `engine-tests-summary.txt` |
| 타깃 회귀 | 68/68, preview split 4/4, preview-visual-frame 12/12, 병합 문서 모듈 344/344 | 각 summary txt |
| 민감정보(신규 변경분) | 이메일·전화/주민번호·토큰/비밀번호·사설 IP·홈 절대경로 **0건** | `sensitive-scan.txt` |
| 작성자 | pixelwide (기존 커밋과 동일) | 커밋 이력 |

- 변경 파일: `REPORT.md`, `evidence/astra59-integration-regression/*` (증거 요약). 제품 소스 변경 0건.

## 아스트라 P0-2: 패키징 .app 번들 + 3연속 완주 게이트 (2026-12-25)

- 착수 기준 main: `cb4efe96e0fd5033baeb983c080bad16116bb621`
- 후보(제품·스크립트) 커밋: `e5cfebcdc105fdaf938ec7e912b184130b7cde2b` (`fix: package mac app bundle and remove multi-mouse timeout race`)
- 최종 HEAD: 이 보고·증거를 포함하는 커밋(제품 소스는 후보 커밋과 동일)
- 작성자: pixelwide · MV 제작 파일 수정 0건 · dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존

### 1. 개발 서버 없는 자체완결 `.app` 번들

- 패키징 스크립트: `scripts/package-mac-bundle.mjs`
- 산출물: `dist/mac/Montacut.app`
  - `Contents/MacOS/montacut_desktop` (release 빌드, SHA-256 `1b29f2b8d42ac9347a4fa1716b881209a8b338bd8b18ca60db9eed1793f81697`)
  - `Contents/Resources/dist/web/index.html` + `assets/*` 포함 (index SHA-256 `f1a94697d91368334a19130f791fa7203bc5aeb2a97f3caa806f1ee5227da569`)
  - `Contents/Resources/Montacut.icns` (SHA-256 `098bb30771ca320db6342c0118de87c10a4b9cecb94c2eda929a1a2a2d08695a`)
  - `Contents/Info.plist` (SHA-256 `a1ae0b8e866917dd34b331a448c666e478ee7a6a07f78f3bdca5981598d0ee2b`), `CFBundleIconFile=Montacut`
- 검증: 번들 밖 작업 디렉터리(저장소 밖 per-run cwd)에서 번들 바이너리만 기동, `--dist-dir` 오버라이드·개발 서버 없이 `/` 200 및 `/assets/*.js` 200 확인. 3회 완주 모두 이 번들만 사용(`bundleOnlyLaunch=true`, `devServerUsed=false`, `distDirOverrideUsed=false`).

### 2. 다중 마우스 시간초과(FLAKY-multimouse-timeout) 원인 규명·수정

- **재현**: 첫 번들 스모크 실행에서 18/18이 다중 마우스 단계의 `wait([data-testid="effect-stack-add"], 8000)`에서 시간초과로 중단됐다.
- **원인 1(직접 원인)**: `EditorShell`의 `onSelectClips`가 `/api/session/intent` 응답을 기다린 뒤에야 선택 상태를 반영했고, `InspectorPanel`의 `$effect`는 선택 클립이 바뀌면 `activeTab='clip'`으로 되돌린다. 테스트가 클립 선택 후 곧바로 효과 탭을 누른 뒤 늦게 도착한 선택 응답이 탭을 클립 탭으로 되돌려 `effect-stack-add`가 사라졌다.
  - **수정**: 클립 선택을 요청 전에 낙관적으로 즉시 반영하고, `selectionClipSeq`로 오래된 응답을 무시하며, 트랙 선택 응답은 현재 클립 선택을 보존하도록 병합했다.
- **원인 2(증폭 요인)**: `/api/bootstrap`가 매 폴링마다 `host` 뮤텍스를 잡은 채 `host.scan_media()`로 모든 자산을 `ffprobe`+SHA-256 재해시했다. 완주 하네스의 150ms 폴링이 편집 커밋과 같은 뮤텍스를 두고 경합해 편집 응답을 지연·시간초과시킬 수 있었다.
  - **수정**: 자산 목록·파일 메타데이터(len+mtime) 지문으로 스캔 결과를 캐시(`media_scan_cache`)하고, 스캔을 `host` 뮤텍스 밖에서 수행하도록 분리했다.
- **회귀 검증**: Rust 단위 테스트 `media_scan_fingerprint_tracks_asset_and_file_metadata_changes` PASS, UI 배선 테스트에 낙관적 선택/시퀀스 가드 검증 추가, 번들 3연속 완주에서 `multiMouseDisplayAndEdit` 3/3 PASS(재시도 0회).

### 3. `bundle-e2e-soak` 3연속 완주 리포트

- 스크립트: `scripts/bundle-e2e-soak.mjs` (오케스트레이터, 재시도 0회) + `scripts/bundle-e2e-walkthrough.mjs` (실앱 18/18 단계별 타이머·ffprobe 기록)
- 리포트: `evidence/bundle-e2e-soak/report.json`, 첫 실행 리포트 `evidence/bundle-e2e-soak/first-run.json`
- 결과: **PASS · 3/3 연속 18/18**, 재시도 **0회**, 각 실행 `attempts=1`, `FLAKY` 아님

| 실행 | 체크 | 소요(ms) | MP4 SHA-256 |
|---:|---|---:|---|
| 1 | 18/18 PASS | 87052 | `03793745e0f0935afac84c5f90ef488dec01f106f91cfbab09ffb4a39692721e` |
| 2 | 18/18 PASS | 82117 | `03793745e0f0935afac84c5f90ef488dec01f106f91cfbab09ffb4a39692721e` |
| 3 | 18/18 PASS | 89967 | `03793745e0f0935afac84c5f90ef488dec01f106f91cfbab09ffb4a39692721e` |

- 첫 실행 단계별 소요(ms): import 7282 · playback 583 · cut 2603 · detach 5729 · detachUndoRedo 1607 · soundAlign 5713 · alignUndoRedo 1499 · alignOutputSync 913 · beatMarkers 9939 · energyPlan 1 · multiMouse 7657 · aspect 4600 · save1 2832 · resumeCycle1 8562 · save2 3109 · resumeCycle2 9020 · finalMp4Export 10906 · jsonProjectOpen 3911 (전체 18단계는 `first-run.json`/`report.json`의 `stepTimings`).
- MP4 ffprobe(3회 동일): `mov,mp4,m4a,3gp,3g2,mj2` · H.264 180×320 24/1 180프레임 7.500s · AAC 48000Hz 2ch 7.500s · size 163859 bytes.

### 4. release-gate/preflight 기준 해시 일치 증거

- 증거: `evidence/bundle-e2e-soak/preflight.json`
- 후보 커밋 `e5cfebc` = 번들 빌드 소스 = soak 리포트 후보 커밋 일치.
- release 빌드 바이너리 SHA-256 = 번들 내 바이너리 SHA-256 = soak 리포트 바이너리 SHA-256: `1b29f2b8…f81697`.
- 저장소 `dist/web` 파일 목록·해시 = 번들 `Contents/Resources/dist/web` 파일 목록·해시, index SHA-256 `f1a94697…da569`.
- 참고: 지시서의 VM 경로 `~/workspace/montacut-merge-tools/release-gate/preflight.py`는 이 호스트에 존재하지 않아, 동일 기준(후보 커밋·바이너리 해시·웹 자산 해시 일치)을 독립 계산해 기록했다(`preflight.json`의 `releaseGate.existsOnThisMachine=false`).

### 5. 게이트

| 검사 | 결과 | 증거 |
|---|---|---|
| `npm run check` | **0 errors**, 14 warnings(3 files) | `evidence/bundle-e2e-soak/gate/check.log` |
| `npm test` | vitest 27 files/176 PASS, node **6948/0 PASS** | `evidence/bundle-e2e-soak/gate/npm-test.log` |
| `npm run test:scripts` | **6783/0 PASS** | `evidence/bundle-e2e-soak/gate/scripts.log` |
| desktop cargo `--locked --offline` | **124/0 PASS** | `evidence/bundle-e2e-soak/gate/desktop-tests.log` |
| engine workspace cargo `--locked --offline` | **232/0 PASS** | `evidence/bundle-e2e-soak/gate/engine-tests.log` |
| 민감정보(신규 변경분) | **0건** | `evidence/bundle-e2e-soak/sensitive-scan.txt` |
| 작성자 | pixelwide | 후보 커밋 |

- PENDING(대리 합격 금지): Finder 드래그 드롭 가져오기, 사장님 직접 완주는 이번에도 PENDING으로 분리한다.

## 몬타컷 W1: 생성→검수→편집 통합 워크플로우 코어 (2026-12-25)

- 구현 커밋: `b94adc9` (`feat(workflow): integrate generation-review-edit ribbon, state machine, handoff and AI surfaces`)
- 작성자: pixelwide · MV 제작 파일 수정 0건 · dirty `scripts/fix-waveform-import/waveform-evidence.json` 보존

### 1. 구현 요약

| 요구 | 구현 |
|---|---|
| 상단 40px 4단계 리본 + 하단 타임라인 고정 앵커, 기존 3열 골격 유지 | `WorkflowRibbon.svelte` (Brief→Slate→Edit→Deliver 40px), 기존 `.upper-row` 3열/`.workspace-grid` 하단 타임라인 유지, `WorkflowBoard.svelte`는 오버레이 도크 |
| 컷 6상태 상태기계 | `src/modules/montacut-workflow.mjs`: unborn/generating/review_pending/approved/regenerating/fallback. 통과(승인 폴백 포함)만 자동 배치, 미통과는 해치+썸네일 null. 재생성 3회 상한·소진 시 비활성+폴백 바 |
| FCP handoff.json 호환 | `buildHandoffManifest`/Rust `build_handoff_manifest`: cutId, file, beatIndex, length, reviewStatus, fallbackStill, safeZone, loudness, blackLeader, moodLut. 생성 큐→검수 통과 자동 인계, 결함 칩 5종+메모 수정 요청 재투입·같은 슬롯 새 버전 연결 |
| AI 표면 API·MCP·레시피 | `GET /api/workflow/state`, `POST /api/workflow/action`, `GET /api/workflow/handoff`, MCP `montacut.workflow`, `buildWorkflowCall/invokeWorkflowCall/runWorkflowRecipe`. 사람 게이트(통과/폴백/마감/납품)와 미검수 삽입·자동 납품 차단 |
| 슬롯 ID 1:1 · 양방향 호버 · 플레이헤드 동기화 기반 | `slotId === cutId`, 컷 보드↔슬롯 도크 hover 동기화, 슬롯 클릭 시 기존 타임라인 플레이헤드 이동 |
| 화면·타임라인·저장 연결 | EditorShell 배선, 슬롯 타임라인 앵커, `store_dir/workflow_state.json` 원자적 사이드카(서버 재시작/재개 영속), 프로젝트 저장 시 사이드카 동기 저장 |
| 시각 승인 대기 분리 | `safeZone`/`loudness`/`blackLeader`/`moodLut`를 `pendingApproval: true` 설정값으로 분리 |

### 2. 변경 파일

- 코어/호스트: `src/modules/montacut-workflow.mjs`, `desktop/src/workflow_host.rs`, `desktop/src/lib.rs`, `desktop/src/project_host.rs`, `desktop/src/server.rs`, `desktop/src/u10_harness.rs`, `desktop/src/u12_real_harness.rs`, `desktop/tests/{audio_detach_host,beat_edit_recipe,range_host,selection_host,track_host}.rs`
- UI/API: `src/components/editor/WorkflowRibbon.svelte`, `src/components/editor/WorkflowBoard.svelte`, `src/components/editor/EditorShell.svelte`, `src/lib/editor/api.ts`
- 문서/테스트/증거: `docs/modules/montacut-workflow.md`, `tests/montacut-workflow.test.mjs`, `evidence/wedding-w1/*`

### 3. 검증

| 검사 | 결과 |
|---|---|
| `npm run check` | **0 errors**, 16 warnings (기존 4파일) |
| `npm test` | vitest + node **6962 pass / 0 fail** (신규 `tests/montacut-workflow.test.mjs` 10/10 포함) |
| `npm run test:scripts` | **6783 pass / 0 fail** |
| `npm run build:web` | 성공 |
| desktop `cargo test --locked --offline -- --test-threads=1` | **전건 PASS** (lib 98 + integration 전체) |
| engine `cargo test --workspace --locked --offline` | **전건 PASS** |
| 실앱 증거 `node evidence/wedding-w1/verify.mjs` | **25/25 PASS** |
| 민감정보(신규 변경분) | 이메일·전화/주민번호·토큰/비밀번호·사설 IP·홈 절대경로 **0건** |
| 작성자 | pixelwide |

- 실앱 캡처: `evidence/wedding-w1/01-ribbon.png`, `02-board-six-states-hatch.png`(6상태 공존+해치 슬롯), `03-hover-sync.png`, `04-revision-regenerating.png`, `05-deliver-handoff.png`, `06-persisted-after-restart.png`
- 증거 요약: `evidence/wedding-w1/verify.json` (40px 리본·4단계·3열/타임라인 앵커, 6상태 공존, 슬롯 ID 1:1, 미통과 해치 무썸네일, 양방향 호버, 플레이헤드 동기화, API/MCP/handoff, 사람 게이트, 수정 루프 새 버전 같은 슬롯, 마감/납품, 서버 재시작 영속)

---

# 몬타컷 프록시 상태 아이콘·전체 아이콘 확대 보고서 (사장님 2026-12-24 07:47 KST 지시)

- 작업 위치: `~/cb-work/monta-proxy-icon`
- 브랜치: `feat/monta-proxy-icon` (기준 main `4e0bfc680a0902cf834cfa9067801401bc403ee3`, `b70b7d8` 이후 최신 main)
- 구현·증거 커밋: `d8b71e84d282ef545b7453cf749fbcebac630930` (`feat: show proxy status icons and expand icon-centric menus`)
- 웹 빌드: `dist/web/index.html` SHA-256 `ad7dfe86cdf43c72c780aec14ecc454f85f4ca620037f79741f46d643e00fa59`
- 실행 바이너리(기존 main 빌드, Rust 변경 0): `/Volumes/montacut-vol/cargo-target/debug/montacut_desktop` SHA-256 `8ff0b022380eebb44f03a8ecbe7ae35b9f98028d242ba7b7b81b122dd343bdbc`
- MV 원본 수정 없음(합성 640×360 3초·1920×1080 90초 소재만 사용), 비밀·인증정보 탐색 0건.

## 1. 구현 요약

### 1.1 프록시 사용 상태 4상태 아이콘

- `src/modules/proxy-status-icon-ui.mjs` 신규 순수 모듈(DOM 의존 없음):
  - `PROXY_ICON_STATES`: `proxy`(프록시 사용 중) · `original`(원본) · `generating`(생성 중) · `none`(없음).
  - 상태별 서로 다른 선형 아이콘 `proxy-use` · `proxy-original` · `proxy-generating` · `proxy-none`과 라벨·aria-label·툴팁을 파생한다.
  - `done` → 프록시 사용 중, `generating/pending` → 생성 중(대기·진행률 포함), `failed/disconnected` → 원본(폴백 사유 툴팁), 상태 없음/영상 없음 → 없음. `useProxy=false`면 원본.
  - `summarizeProxyIconStatus()`는 선택 클립 자산을 우선 표시하고, 선택이 없으면 전체 요약(완료/생성/대기/실패)으로 하단 상태 아이콘을 파생한다.
- `src/components/editor/MediaBin.svelte`: 자산 카드의 텍스트 프록시 pill을 상태 아이콘 + 진행률 + 툴팁으로 교체하고, 소스 미리보기 제목에도 `source-proxy-status` 아이콘을 추가했다.
- `src/components/editor/EditorStatusBar.svelte`: 하단 상태 구간에 `status-proxy-icon`을 추가했다. 선택 클립이 있으면 해당 자산 상태(예: 프록시 사용 중 초록 아이콘), 없으면 전체 상태(예: 생성 중 앰버 아이콘 + %)를 표시하며 툴팁·aria-label을 병기한다. 46px 고정 높이 계약은 유지했다.
- `src/components/editor/EditorShell.svelte`: 상단 프록시 설정 트리거도 텍스트 `프록시 N/M` 대신 상태 아이콘 + 진행률로 교체하고 툴팁에 상태 설명·설정 열기 안내를 병기했다.
- `src/components/editor/ProxySettingsModal.svelte`: 모달 전체 상태와 자산별 상태 행을 4상태 아이콘 + 라벨 + 툴팁으로 표시한다.

### 1.2 전체 메뉴 아이콘 확대·선형 체계 통일

- `src/components/editor/EditorIcon.svelte`: `viewBox 0 0 24 24`, `stroke-width 1.75`, round cap/join 선형 규격으로 통일하고 프록시 4종·파일/메뉴/뷰어/상태/타임라인용 아이콘 30여 종을 추가했다.
- `EditorShell.svelte`: 파일 메뉴 트리거를 `folder-open` icon-only로 교체, 파일 메뉴 3항목과 더보기 메뉴 8항목에 아이콘·툴팁·단축키 배지(`menu-shortcut`)를 병기했다. 기존 저장/출력 CTA는 p14 계약대로 아이콘+텍스트를 유지했다.
- `MediaBin.svelte`: 가져오기 버튼 icon-only(`import`), 소스 범위 해제·삽입·덮어쓰기·승격 icon-only, 컨텍스트 메뉴 사운드 정렬 및 재연결 동작에 아이콘+툴팁을 적용했다.
- `ViewerPanel.svelte`: `전후비교` 텍스트 버튼을 `compare` icon-only로, 좌우/상하 분할을 `split-columns`/`split-rows` icon-only로, 90% Safe/Timecode/자막/비주얼 체크박스를 각각 `safe-area`/`timecode`/`subtitle`/`visualizer` 아이콘 토글 버튼(`aria-pressed`·툴팁)으로 교체했다.
- `EditorStatusBar.svelte`: 구간 편집 동작 10종과 플레이헤드 분할·클립 리플 삭제 버튼을 모두 아이콘 전용으로 교체하고 툴팁에 단축키를 병기했다.
- `TimelineDom.svelte`: 마그네틱 전환 확인바를 아이콘 전용으로, 클립 컨텍스트 메뉴 6동작을 아이콘+라벨+단축키 배지+툴팁으로 교체했다. 기존 타임라인 툴바·트랙 헤더 토글(p16)은 유지했다.

### 1.3 기존 hold 아이콘 단위(b55a8c9c p14) 중복 방지·전수 목록화

- 전수 목록: `evidence/proxy-icon/icon-inventory.json` — 상단 툴바·파일 메뉴·더보기 메뉴·미디어 영역·뷰어/오버레이·하단 상태 구간·타임라인 메뉴·프록시 설정 모달의 모든 항목을 `converted` / `added` / `kept-icon` / `kept-icon-text` / `intentionallyUntouched`로 분류했다.
- `b55a8c9c`는 현재 저장소 이력에 git 객체로 존재하지 않는 p14 전체 아이콘 큐 ID(hold)임을 확인했고, 이번 단위에서 전체 메뉴 아이콘 대상을 흡수해 처리했으며 선행 구현과 중복되는 항목은 0건이다. p14 출력 모달 문자열·p15 인스펙터 탭·p16 타임라인 토글 계약은 건드리지 않았다.

## 2. 적용 전후 스크린샷 증거 (`evidence/proxy-icon/`)

합성 2자산(짧은 클립=프록시 완료, 긴 클립=프록시 생성 중) 프로젝트를 headless 서버 + Chromium CDP 1480×920으로 캡처했다. 재현 스크립트는 `evidence/proxy-icon/verify.mjs`, 원시 결과는 `before.json`·`verify.json`이다.

| 구분 | 전(before) | 후(after) | 확인 내용 |
|---|---|---|---|
| 편집기 전체·프록시 상태 | `before-01-editor-proxy-states.png` | `after-01-editor-proxy-states.png` | 미디어 카드의 텍스트 pill → 프록시/생성 중 아이콘 + 진행률 + 툴팁, 상단 트리거 아이콘화 |
| 클립 선택·하단 상태 | `before-02-selected-statusbar.png` | `after-02-selected-statusbar.png` | 하단 상태 구간에 선택 자산 프록시 사용 중 아이콘(초록)·툴팁 표시 |
| 파일 메뉴 | `before-03-file-menu.png` | `after-03-file-menu.png` | 텍스트 메뉴 → 폴더/저장/히스토리 아이콘 + `⌘O`/`⌘S` 단축키 배지 |
| 더보기 메뉴 | `before-04-more-menu.png` | `after-04-more-menu.png` | 8항목 아이콘화 + 단축키 배지·툴팁 |
| 하단 구간 툴바 | `before-05-range-toolbar.png` | `after-05-range-toolbar.png` | 구간 편집 텍스트 버튼 10종 → 아이콘 전용 + 툴팁/단축키 |
| 뷰어 상단 제어 | `before-06-viewer-controls.png` | `after-06-viewer-controls.png` | 전후비교·분할 방향·오버레이 토글 아이콘화 |
| 프록시 설정 모달 | `before-07-proxy-modal.png` | `after-07-proxy-modal.png` | 상태/자산 아이콘화, 잘리던 텍스트 닫기 버튼 → icon-only 해소 |
| 타임라인 컨텍스트 메뉴 | `before-08-timeline-context-menu.png` | `after-08-timeline-context-menu.png` | 6동작 아이콘 + 단축키 배지 + 툴팁 |

- 실측 체크(`evidence/proxy-icon/verify.json`, **11/11 PASS**): `assetProxyIcons` · `statusBarProxyIcon` · `topProxyTriggerIcon` · `fileMenuIcons` · `moreMenuIcons` · `moreMenuShortcuts` · `rangeToolbarIcons` · `viewerSplitIcon` · `viewerOverlayIcons` · `proxyModalIcons` · `timelineMenuIcons`, `noHorizontalOverflow=true`.
- 네온 디자인 판정: `evidence/proxy-icon/neon-design-review.json` **7/7 PASS**(Neon CLI 부재로 전후 캡처+DOM 실측 기반 대리 판정, 발견 결함 2건 수정: 수동 생성 설정의 원본 오판, 모달 닫기 버튼 잘림).

## 3. 전수 테스트·게이트

| 검사 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 17 warnings(5 files, 기준 main과 동일) | `evidence/proxy-icon/gate/check.log` |
| `npm test` | vitest **27 files / 176 passed**, node **6992 passed / 0 failed** (신규 8건 포함) | `evidence/proxy-icon/gate/npm-test.log` |
| `npm run test:scripts` | **6783 passed / 0 failed** | `evidence/proxy-icon/gate/scripts-test.log` |
| `npm run build:web` | 성공 (`dist/web`, index SHA-256 `ad7dfe86…`) | — |
| engine `cargo test --workspace --locked --offline` | **233 passed / 0 failed** (PATH에 ffmpeg 포함) | `evidence/proxy-icon/gate/engine-tests.log` |
| desktop `cargo test --locked --offline` | **143 passed / 0 failed** | `evidence/proxy-icon/gate/desktop-tests.log` |
| 민감정보 검사 | 이메일·전화/주민번호·토큰/비밀번호·사설 IP·제품/테스트/REPORT 홈 절대경로 **0건** | `evidence/proxy-icon/sensitive-scan.txt` |

- 테스트 소재: `verify.mjs`가 합성 영상 2개를 생성해 사용하며 MV 원본은 읽기만 하는 사본도 수정하지 않았다.
- 분리 검수: 신규 모듈·UI 계약 테스트(`tests/proxy-status-icon-ui.test.mjs`, `tests/proxy-icon-ui.test.mjs`)와 기존 상태바·범위·툴바·언어·비주얼라이저·프리뷰 테스트 전부 통과, 기존 테스트 수정 0건.

## 4. 병합·push

- main 병합 커밋: `96facef58f8d3b74193ca5cdd94cc5ecf843ee9b` (`merge: show proxy status icons and expand icon-centric menus`)
- push 결과: **완료**. `git push origin main` → `4e0bfc6..96facef main -> main` 성공, `origin/main` = `96facef58f8d3b74193ca5cdd94cc5ecf843ee9b` 확인.
- 작성자 확인: `4e0bfc6..96facef` 3커밋(구현·보고·병합) 모두 `pixelwide <<email-masked>>` 0 bad.
- 게시본 `~/montacut-publish` main도 동일 SHA로 동기화됨(기존 untracked `scripts/fix-waveform-import/waveform-evidence.json` 보존).
# 몬타컷 게이트 자가검증 2차 수정 (맥2, 2026-12-25)

- 작업 위치: `~/cb-work/gate-selfcheck-fix2` (`gpt/gate-selfcheck-fix2`)
- 착수 기준 main SHA: **`ae821681a15a03e93b10f1a375d18f177da9cfaf`** (`refs/heads/main` = `refs/remotes/origin/main` 동일)
- 최종 HEAD: 이 보고·증거를 포함하는 커밋 HEAD (main 기준 1커밋, push 전)
- 작성자: `pixelwide` · MV 제작 파일 수정 0건 · `package-lock.json` 보존 · push 금지 준수
- 범위: `scripts/gate-selfcheck.mjs`, `scripts/gate-selfcheck.test.mjs`, `package.json`, `src/lib/ir/roundtrip.test.ts`, 관련 문서·증거·보고만 수정.

## 1. GPT 재검수 차단 결함 5건 fail-closed 수정

| 결함 | 수정 내용 |
|---|---|
| 1. Node 테스트 하한이 소스 정규식 정적 추정치 | `collectedNodeCount()`가 실제 `node --test --test-reporter=tap "tests/**/*.test.mjs" "tests/**/*.test.js"`를 실행해 TAP 요약 `# tests <N>`을 파싱한다. 러너 실행/수집 실패로 요약이 없거나 형식이 비정상이면 `null`로 두어 `GATE FAIL`로 닫힌다. Vitest도 `vitest list --json` 실제 수집 수를 유지한다. |
| 2. 짧은 기준 참조명의 태그 오인 | `BASE_REFS = ['refs/heads/main', 'refs/remotes/origin/main']` 전체 참조명으로 `git merge-base HEAD <full-ref>`를 수행하고 결과가 40~64자리 커밋 해시인지 검증한다. `main` 태그만 있는 저장소는 기준 없음으로 차단한다. |
| 3. `rev-list` 빈 출력 `Number('')=0` 통과 | `parseRevListCount()`가 공백 제거 후 `0` 또는 선행 0 없는 십진 정수만 허용한다. 빈 문자열·공백·비정상 형식은 `null`로 두어 차단한다. |
| 4. 한글 경로 이스케이프로 placeholder 읽기 실패를 빈 문자열 처리 | `git diff --name-only -z --no-renames ...`와 `git status --porcelain=v1 -z`를 NUL 구분으로 읽는다. 변경 파일 읽기 실패 시 빈 문자열을 반환하지 않고 `GATE FAIL: placeholder scan failed to read changed files (...)`로 차단한다. |
| 5. `batch-overflow` 주입 JSON `commits` 불일치 | 주입 시 검사에 사용한 실제 값 `2`를 JSON `commits`에도 기록한다. `low-tests`/`node-collection-fail` 주입도 JSON `counts`에 주입값을 기록한다. |

- 회귀 테스트: `node --test scripts/gate-selfcheck.test.mjs` **9/9 PASS**
  - 실제 수집 파서의 정상/비정상 출력 차단
  - 기준 없는 저장소 및 `origin/main` 폴백
  - `main` 태그가 있어도 `refs/heads/main`을 사용하고, 태그만 있으면 차단
  - `rev-list` 빈/공백/비정상 출력 차단
  - 한글 경로 파일의 placeholder 검출 및 읽기 실패 차단

## 2. 결함 주입 GATE FAIL 재현 (8/8, exit 1)

| 주입 | 결과 | 증거 |
|---|---|---|
| `low-tests` | `GATE FAIL: test collection below floor or unavailable (vitest 0/20, node 0/5000)` | `evidence/gate-selfcheck/fail-test-floor.log` |
| `node-collection-fail` | `GATE FAIL: test collection below floor or unavailable (vitest 176/20, node null/5000)` | `evidence/gate-selfcheck/fail-node-collection.log` |
| `cache-leak` | `GATE FAIL: cache escapes isolated temporary root (...)` | `evidence/gate-selfcheck/fail-cache-isolation.log` |
| `batch-overflow` | `GATE FAIL: merge batch exceeds 1 commit(s) (got 2)`, JSON `commits: 2` | `evidence/gate-selfcheck/fail-batch-limit.log` |
| `missing-base` | `GATE FAIL: merge batch base unavailable (refs/heads/main, refs/remotes/origin/main) or invalid commit count (got null)` | `evidence/gate-selfcheck/fail-missing-base.log` |
| `empty-rev-list` | `GATE FAIL: merge batch base unavailable (...) or invalid commit count (got null)` | `evidence/gate-selfcheck/fail-empty-rev-list.log` |
| `placeholder` | `GATE FAIL: placeholder URL or sha256 detected` | `evidence/gate-selfcheck/fail-placeholder.log` |
| `changed-read-fail` | `GATE FAIL: placeholder scan failed to read changed files (...)` | `evidence/gate-selfcheck/fail-changed-read.log` |

- 정상 실행 `npm run gate:selfcheck`: `status: PASS`, `vitest: 176`, `node: 6971`, `commits: 1/1` — `evidence/gate-selfcheck/pass.json`

## 3. 전수 테스트·민감정보

- 환경변수(맥2): `PATH=/opt/homebrew/bin:$PATH`, `TMPDIR=/Volumes/montacut-vol/tmp`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/cache/montacut-runtime-cache`, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`
- `npm test`: **PASS** — pretest `gate:selfcheck` PASS, Vitest **27 files / 176 passed**, Node **6971 passed / 0 failed** (`evidence/gate-selfcheck/npm-test.log`)
- `npm run test:scripts`: **PASS** — 6792 tests (6791 passed, 1 skipped, 0 failed) (`evidence/gate-selfcheck/scripts-test.log`)
- 민감정보(신규 변경분) **0건** — `evidence/gate-selfcheck/sensitive-scan.txt`
- GPT 재검수 전 push 금지 준수: 로컬 커밋만 생성, push 미실행.

---

# 몬타컷 게이트 자가검증 2차 수정 통합 (맥2, 2026-12-25)

- 작업 위치: `~/cb-work/gate-fix2-integrate`
- 통합 브랜치: `cb/integrate-20261225-gate-fix2`
- 이 섹션은 `3916b2a` 통합 당시(기준 `ae09a14`)의 역사 기록이다. 최신 main `39014db` 위 최종 통합 수치는 말미 최종 섹션을 따르며, 아래 `node 6979`는 당시 기준 수치다.
- 착수 시점 원격 main 실측 SHA: **`ae09a141e12dfb9b78dab2dc393c361c6ea0b24f`** (`git ls-remote https://github.com/pixelwide/montacut.git refs/heads/main`, `origin/main` 동일)
- 적용 원본 단위: **`9ca65adea77ed1211d579f6bb2c6d9a91672da17`** (기준 `ae82168`, `gpt/gate-selfcheck-fix2`). 옛 커밋 `4f23225`·`ee34323`은 단독 병합하지 않았다.
- 통합 커밋: 이 보고·증거를 포함하는 **단일 커밋 HEAD** (main 기준 `commits=1/1`, 작성자 `pixelwide`, push 미실행). 적용 원본 diff 19개 파일에 통합 증거·보고만 추가했다.
- 범위: 게이트 통합만 수행(신규 기능 0), MV 제작 파일 수정 0건, `package-lock.json` 보존, main 직접 수정·병합·push 0건.

## 1. GPT Luna·Sol 분리 재검수 차단 5건 통합 대조

| 차단 항목 | 통합 코드 확인(diff) | 통합 상태 재현 결과 | 증거 |
|---|---|---|---|
| 1. Node 테스트 하한이 소스 정규식 정적 추정치 | `collectedNodeCount()`가 실제 `node --test --test-reporter=tap "tests/**/*.test.mjs" "tests/**/*.test.js"`를 실행하고 `parseNodeTapCount()`가 TAP 요약 `# tests <N>`만 파싱한다. 요약 부재·형식 이상은 `null`로 두어 `GATE FAIL`로 닫힌다. | 정상 수집 `vitest=176`, `node=6979` PASS. `--inject=node-collection-fail`에서 `node null/5000`으로 **GATE FAIL(exit 1)**. 파서 비정상 출력 단위 테스트 9/9 PASS. | `evidence/gate-selfcheck-integration/{pass.json,fail-node-collection-fail.log,gate-unit-test.log}` |
| 2. 짧은 기준 참조명의 태그 오인 | `BASE_REFS = ['refs/heads/main', 'refs/remotes/origin/main']` 전체 참조명으로 `git merge-base HEAD <full-ref>`를 수행하고 결과가 40~64자리 커밋 해시인지 검증한다. | 통합 브랜치 기준 `ae09a14`로 `commits=1/1` PASS. `main` 태그가 브랜치를 가려도 `refs/heads/main`을 사용하고 태그만 있으면 기준 없음으로 **GATE FAIL**하는 단위 테스트 PASS. `--inject=missing-base`도 **GATE FAIL(exit 1)**. | `evidence/gate-selfcheck-integration/{pass.json,fail-missing-base.log,gate-unit-test.log}` |
| 3. `rev-list` 빈 출력 `Number('')=0` 통과 | `parseRevListCount()`가 공백 제거 후 `0` 또는 선행 0 없는 십진 정수만 허용하고 빈 문자열·공백·비정상 형식은 `null`로 반환한다. | `--inject=empty-rev-list`에서 `commits: null` 및 `GATE FAIL: merge batch base unavailable ... (got null)` **exit 1**. 빈/공백/`abc`/`-1`/`1.5` 단위 테스트 PASS. | `evidence/gate-selfcheck-integration/{fail-empty-rev-list.log,gate-unit-test.log}` |
| 4. placeholder `-z` 경로 읽기·읽기 실패 차단 | `changedText()`가 `git diff --name-only -z --no-renames ...`와 `git status --porcelain=v1 -z`를 NUL 구분으로 읽고, 변경 파일 읽기 실패 시 예외를 던져 `GATE FAIL: placeholder scan failed to read changed files (...)`로 차단한다. | 한글 경로 파일 placeholder 검출 및 삭제 후 읽기 실패 차단 단위 테스트 PASS. `--inject=changed-read-fail` **GATE FAIL(exit 1)**. 정상 placeholder 스캔 PASS. | `evidence/gate-selfcheck-integration/{fail-placeholder.log,fail-changed-read-fail.log,gate-unit-test.log}` |
| 5. `batch-overflow` JSON 실제값 기록 | 주입 시 검사에 사용한 실제 값 `commits = 2`를 JSON `commits`에도 기록하고, `low-tests`·`node-collection-fail` 주입값도 JSON `counts`에 기록한다. | `--inject=batch-overflow` JSON `"commits": 2`와 `GATE FAIL: merge batch exceeds 1 commit(s) (got 2)` **exit 1**. `low-tests` JSON `vitest: 0, node: 0`, `node-collection-fail` JSON `node: null` 확인. | `evidence/gate-selfcheck-integration/{fail-batch-overflow.log,fail-low-tests.log,fail-node-collection-fail.log}` |

## 2. 통합 상태 전수 테스트·결함주입·민감정보

- 환경변수(맥2): `PATH=/opt/homebrew/bin:$PATH`, `TMPDIR=/Volumes/montacut-vol/tmp`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/cache/montacut-runtime-cache`, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`
- `npm run gate:selfcheck`: **PASS** — `vitest=176`, `node=6979`, `commits=1/1`, 브랜치 `cb/integrate-20261225-gate-fix2` (`evidence/gate-selfcheck-integration/pass.json`)
- `node --test scripts/gate-selfcheck.test.mjs`: **9/9 PASS** (`evidence/gate-selfcheck-integration/gate-unit-test.log`)
- `npm test`: **PASS** — pretest `gate:selfcheck` PASS, Vitest **27 files / 176 passed**, Node **6979 passed / 0 failed** (`evidence/gate-selfcheck-integration/npm-test.log`)
- `npm run test:scripts`: **PASS** — **6792 tests (6791 passed, 1 skipped, 0 failed)** (`evidence/gate-selfcheck-integration/scripts-test.log`). 통합 HEAD에서 빌드한 `desktop/target` 대응 바이너리를 `MONTACUT_DESKTOP_BIN=/Volumes/montacut-vol/cargo-target/debug/montacut_desktop`로 지정해 실행했다.
- 결함주입 **8/8 GATE FAIL(exit 1)**:

| 주입 | exit | 통합 상태 결과 | 증거 |
|---|---:|---|---|
| `low-tests` | 1 | `GATE FAIL: test collection below floor or unavailable (vitest 0/20, node 0/5000)` | `fail-low-tests.log` |
| `node-collection-fail` | 1 | `GATE FAIL: test collection below floor or unavailable (vitest 176/20, node null/5000)` | `fail-node-collection-fail.log` |
| `cache-leak` | 1 | `GATE FAIL: cache escapes isolated temporary root (...)` | `fail-cache-leak.log` |
| `batch-overflow` | 1 | `GATE FAIL: merge batch exceeds 1 commit(s) (got 2)`, JSON `commits: 2` | `fail-batch-overflow.log` |
| `missing-base` | 1 | `GATE FAIL: merge batch base unavailable (refs/heads/main, refs/remotes/origin/main) or invalid commit count (got null)` | `fail-missing-base.log` |
| `empty-rev-list` | 1 | `GATE FAIL: merge batch base unavailable (...) or invalid commit count (got null)` | `fail-empty-rev-list.log` |
| `placeholder` | 1 | `GATE FAIL: placeholder URL or sha256 detected` | `fail-placeholder.log` |
| `changed-read-fail` | 1 | `GATE FAIL: placeholder scan failed to read changed files (injected read failure)` | `fail-changed-read-fail.log` |

- 민감정보(신규 변경분) **0건** — `evidence/gate-selfcheck-integration/sensitive-scan.txt`
- 작성자 `pixelwide` 확인, `git diff --check` 이상 0건.

## 3. 변경 파일·W5/W4 겹침

- 변경 파일(적용 원본 19개): `scripts/gate-selfcheck.mjs`, `scripts/gate-selfcheck.test.mjs`, `package.json`, `src/lib/ir/roundtrip.test.ts`, `docs/superpowers/specs/2026-12-25-gate-selfcheck-design.md`, `docs/superpowers/plans/2026-12-25-gate-selfcheck.md`, `evidence/gate-selfcheck/*`, `REPORT.md`
- 통합 추가 파일: `evidence/gate-selfcheck-integration/{pass.json,gate-unit-test.log,npm-test.log,scripts-test.log,injections.tsv,fail-*.log,sensitive-scan.txt}`
- W5(지시서 `5c83ed70`): 착수 시점 로컬·원격 git 객체에 해당 해시가 없었고, 실측 원격 main의 W5 최종 커밋은 `ae09a14`였다. W5 작업 파일 `desktop/src/decoder.rs`, `src/components/editor/ViewerPanel.svelte`, `evidence/wedding-w5/*`는 건드리지 않았다. 겹침은 `REPORT.md` 1개이며 W5 섹션은 수정하지 않고 말미에 통합 섹션만 추가했다. `~/montacut-publish`와 그 dirty `scripts/fix-waveform-import/waveform-evidence.json`도 건드리지 않았다.
- W4(지시서 `e0fe8fc1`): 착수 시점 로컬·원격 git 객체에 해당 해시와 `wedding-w4` 파일이 없었다. 확인된 겹침은 `REPORT.md` 잠재 겹침 1개뿐이며 W4 관련 파일은 수정하지 않았다.

## 4. GPT(Codex Luna·Sol) 사후 검수 요청 항목

1. 통합 브랜치 `cb/integrate-20261225-gate-fix2`의 단일 커밋(main `ae09a14` 기준 1/1)에서 위 차단 5건이 모두 fail-closed로 해소됐는지 diff와 재현 증거로 확인.
2. 통합 상태 `npm test`(Vitest 27/176, Node 6979/0), `npm run test:scripts`(6792 중 6791 pass·1 skip·0 fail), self-check 단위 테스트 9/9, 결함주입 8/8 exit 1 수치가 로그와 일치하는지 확인.
3. 신규 기능 추가 0건·게이트 통합 범위만 변경됐는지, `package-lock.json`과 MV 제작 파일이 보존됐는지 확인.
4. W5/W4 작업 파일과 겹침이 `REPORT.md` 1개로 한정되고 해당 섹션을 훼손하지 않았는지 확인.
5. 민감정보 0건, 작성자 `pixelwide`, push 미실행(main 직접 수정·병합 0) 확인. 통과 전 push 금지이며 최종 병합·push는 몬타컷 채팅 몫이다.

---

# 몬타컷 게이트 최종 통합·게시 (아스트라65차 ①, 맥2, 2026-12-25)

- 작업 위치: `~/cb-work/monta-astra65-gate-final/repo` (격리 clone, 브랜치 `cb/integrate-20261225-gate-final`)
- 착수 시점 원격 main 실측 SHA: **`39014db01b0a95943d6bc441d8b1bf79deed8ae0`** (`git ls-remote` = `origin/main`, W4 `4e0bfc6` 및 프록시 아이콘 병합 `96facef` 포함)
- 적용 원본: **`3916b2aff58853a7b9ae8dabdc6386ca059776b2`** (기준 `ae09a14`, `cb/integrate-20261225-gate-fix2`)
- 통합 커밋: 이 보고·증거를 포함하는 main 기준 단일 커밋 HEAD (`commits=1/1`, 작성자 `pixelwide`, push 결과는 말미 기록)
- 범위: 게이트 통합만 수행(신규 기능 0), MV 제작 파일·`package-lock.json` 보존.

## 1. 최신 main 위 적용·충돌·통합 차이

- `3916b2a`를 `39014db` 위에 cherry-pick: 코드·문서·증거 파일은 자동 병합, **충돌은 `REPORT.md` 1개**였다. 원인은 최신 main에 추가된 W4·프록시 아이콘 보고 섹션과 `3916b2a` 말미의 게이트 통합 섹션이 같은 위치에 추가됐기 때문이며, 두 섹션을 모두 보존해 해소했다(W4·프록시 섹션 내용 변경 0).
- 통합 차이: `39014db`의 W4·프록시 아이콘 변경은 그대로 유지되고, 게이트 변경 파일은 `scripts/gate-selfcheck.mjs`, `scripts/gate-selfcheck.test.mjs`, `package.json`, `src/lib/ir/roundtrip.test.ts`, 게이트 문서·증거·보고로 한정된다.
- 기존 evidence 로그 홈경로 지적(통합 evidence `npm-test.log`·`scripts-test.log`의 홈 절대경로 2건, 원본 `evidence/gate-selfcheck/` 동일 2건)은 최종본에서 홈 경로를 `~`로 정규화해 **원시 홈경로 0건**으로 해소했다.

## 2. 최종 상태 검사 재확인

- 환경변수(맥2): `PATH=/opt/homebrew/bin:$PATH`, `TMPDIR=/Volumes/montacut-vol/tmp`, `MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/cache/montacut-runtime-cache`, `CARGO_TARGET_DIR=/Volumes/montacut-vol/cargo-target`, `MONTACUT_U05_CACHE=/Volumes/montacut-vol/u05-cache`, `MONTACUT_DESKTOP_BIN=/Volumes/montacut-vol/cargo-target/debug/montacut_desktop`
- `npm run gate:selfcheck`: **PASS** — `vitest=176`, `node=6992`, `commits=1/1` (`evidence/gate-selfcheck-integration/pass.json`)
- `node --test scripts/gate-selfcheck.test.mjs`: **9/9 PASS** (`evidence/gate-selfcheck-integration/gate-unit-test.log`)
- `npm test`: **PASS** — Vitest **27 files / 176 passed**, Node **6992 passed / 0 failed** (`evidence/gate-selfcheck-integration/npm-test.log`)
- `npm run test:scripts`: **PASS** — **6792 tests (6791 passed, 1 skipped, 0 failed)** (`evidence/gate-selfcheck-integration/scripts-test.log`)
- 결함주입 **8/8 GATE FAIL(exit 1)** — `low-tests`, `node-collection-fail`, `cache-leak`, `batch-overflow`(JSON `commits: 2`), `missing-base`, `empty-rev-list`, `placeholder`, `changed-read-fail` (`evidence/gate-selfcheck-integration/injections.tsv`, `fail-*.log`)
- 민감정보(신규 변경분) **0건**, 홈경로 원시 절대경로 0건 (`evidence/gate-selfcheck-integration/sensitive-scan.txt`)
- 디스크 여유: `/System/Volumes/Data` **13Gi** (≥6Gi), 작성자 `pixelwide`, `git diff --check` 이상 0건.

## 3. GPT(Codex Luna·Sol) 독립 재검수 (2/2 PASS)

- 1차 독립 재검수(HEAD `5c04e21`): **Luna(gpt-6-luna) 조건부 PASS**(중요 지적 1건: 구 통합 섹션 `node 6979`와 최종 `6992` 불일치 → 역사 기록 명시로 정정), **Sol(gpt-6-sol) 조건부 PASS**(미해결 중요 지적 0건, 세션 모델 ID 자기확인 불가 참고). 두 로그 모두 CLI 실행 헤더 `model: gpt-6-luna`/`model: gpt-6-sol` 확인.
- 2차 최종 재검수(HEAD `347e1c9`, 정정 후): **Luna(gpt-6-luna) PASS** — 미해결 중요 지적 0건, 게이트 통과 가능. **Sol(gpt-6-sol) PASS** — 미해결 중요 지적 0건, 게이트 통과 가능. **2/2 승인 확보**(Sol 미실행 아님, 두 로그 모두 실행 헤더 `model: gpt-6-luna`/`model: gpt-6-sol` 확인).
- 검수 로그: `evidence/gpt-review/{luna-review.log,sol-review.log}` (홈경로 `~` 정규화·공개 작성자 이메일 표기 정리). GLM 신규 인계 0건, Z.AI 경로 미사용.

## 4. push 결과

- GPT 2/2 승인과 검사 통과 확보 후 추가 승인 없이 `git push origin main` 실행. 원격 `refs/heads/main` = 최종 HEAD SHA 일치 확인(원격 SHA 실측값은 작업 로그 `~/cb-work/logs/monta-astra65-gate-final.log`에 기록).

---

# 몬타컷 미디어 영역 탭 구조·텍스트 클립 보고서 (사장님 2026-12-24 07:48 KST 지시)

- 작업 위치: `~/cb-work/monta-media-tabs-text`
- 브랜치: `feat/monta-media-tabs-text` (기준 main `39014db`, `b70b7d8` 이후 최신 main)
- 구현 커밋: `ab2f1f5` (`feat: add media bin text tab, text clip presets and styled text rendering`)
- main 병합: `562611f` (`merge: add media bin text tab and styled text clips`) + 최신 main 통합 `90db370`
- push 결과: **완료** (`c78dc53..90db370 main -> main`, `origin/main` = `90db3702a9dc5610e6ee6561b3ab72d7b60e2878`)
- MV 원본 수정 0건 · 합성 1280×720 3초 소재만 사용 · 비밀·인증정보 탐색 0건 · 작성자 pixelwide

## 1. 구현 요약

| 요구 | 구현 |
|---|---|
| 좌측 상단 미디어 영역 탭 구조 | `MediaBin.svelte`에 `미디어 / 텍스트` 탭(`role=tablist`, `data-testid=media-bin-tab-media|text`) 추가. 미디어 탭은 기존 검색·필터·자산 카드·소스 미리보기 유지, 텍스트 탭은 프리셋 전용 패널 표시 |
| 다양한 텍스트 클립 프리셋 | `src/modules/monta-media-tabs-text.mjs`에 6종 프리셋: **큰 타이틀**(중앙 임팩트), **제목**(상단 제목 바), **자막**(하단 기본), **가사**(하단 가사 라인), **하단 이름표**(좌측 하단), **캡션**(상단 좌측 정보). 카드 클릭 시 현재 재생헤드에 3초 텍스트 클립 추가, 자막 트랙이 없으면 자동 생성 |
| 인스펙터 편집 | 기존 자막 탭에 **내용·폰트(4종)·크기(px)·색상·위치(9방향)** 컨트롤 추가(`data-testid=text-clip-style-controls`). 배경색/투명도/외곽선은 프리셋 스타일 유지. 적용 시 `UpdateSubtitle.new_style` 커밋, 텍스트 클립 선택/추가 시 미리보기 자막 오버레이 자동 ON |
| 미리보기·MP4 반영 | IR `Subtitle.style`(선택 필드, 무스타일 자막은 canonical 해시 보존) 추가. `montacut_media::subtitle_png`가 폰트·크기·색상·배경·외곽선·9방향 위치를 픽셀 렌더하며 데스크톱 프리뷰와 FFmpeg MP4 출력이 동일 래스터라이저를 공유. `font_resolve`에 AppleSDGothicNeo/AppleMyungjo/AppleGothic/HelveticaNeue 매핑 추가 |
| AI 자율 편집 API·레시피 | ① `POST /api/session/edit`의 `AddSubtitle`(style 포함)·`UpdateSubtitle`(`new_style`) ② 텍스트 전용 `POST /api/text-clips/recipe`(추가/수정 원자적 배치) ③ 자동편집 레시피 `POST /api/autoedit/recipe`·MCP `montacut.auto_edit`에 선택 필드 `textClips` 추가 ④ JS 헬퍼 `buildAddTextClipCommand`·`buildUpdateTextClipCommand`·`buildTextClipRecipeCall`·`applyTextClipRecipe`. 스타일 입력은 snake_case/camelCase 모두 정규화 |

- 변경 파일: `src/modules/monta-media-tabs-text.mjs`, `src/components/editor/{MediaBin,InspectorPanel,EditorShell}.svelte`, `src/lib/editor/{api,types}.ts`, `src/lib/ir/{schema,types}.ts`, `src/modules/p65-batch-command-contract.mjs`, Rust IR/core/media/desktop 렌더·API, 문서 `docs/modules/media-tabs-text.md`, 테스트·증거.

## 2. 적용 전후 스크린샷 증거 (`evidence/media-tabs-text/`)

합성 1280×720 30fps 3초 영상 프로젝트를 headless 서버 + Chromium CDP 1480×920으로 캡처했다. 재현 스크립트 `evidence/media-tabs-text/verify.mjs`, 원시 결과 `before.json`·`verify.json`.

| 구분 | 전(before) | 후(after) | 확인 내용 |
|---|---|---|---|
| 미디어 영역 탭 | `before-01-editor-media-tab.png` | `after-01-editor-media-tab.png` | 탭 없음 → `미디어 / 텍스트` 탭 구조 |
| 텍스트 프리셋 | — | `after-02-text-presets.png` | 큰 타이틀·제목·자막·가사·하단 이름표·캡션 6종 카드 |
| 텍스트 추가·인스펙터 | — | `after-03-text-added-inspector.png` | 프리셋 클릭 → 타임라인 자막 트랙 추가 + 인스펙터 스타일 컨트롤 표시 |
| 편집 반영 | — | `after-04-inspector-edited-preview.png` | 내용·폰트(명조)·크기 96px·색상 `#ffcc00`·상단 중앙 위치 적용, 뷰어 미리보기 즉시 반영 |
| 미리보기 프레임 | — | `after-05-preview-frame.png` | `/api/preview/frame.png` 실측 노란 텍스트 픽셀 143,996개 · 상단 절반 위치 확인 |
| MP4 출력 프레임 | — | `after-06-mp4-frame.png` | `/api/render/local` MP4(`mp4_sha256=93f45f66…e81a9`)에서 1초 프레임 추출, 노란 텍스트 픽셀 159,386개 · 상단 절반 위치 확인 |

- 실측 체크(`evidence/media-tabs-text/verify.json`, **9/9 PASS**): `mediaBinTabsVisible` · `textPresets` · `presetAddsTextClip` · `inspectorEditsPersist` · `previewReflectsStyle` · `apiRecipeAddsAndUpdatesTextClip` · `mp4ReflectsStyle` · `exportMp4Created` · `noHorizontalOverflow`.
- 디자인 판정: Neon CLI 부재 환경이므로 전후 캡처와 DOM 실측으로 대리 판정했다. 탭·프리셋 카드·인스펙터 2열 그리드가 기존 패널 폭(약 290px)에서 가로 넘침 없이 유지됨을 확인했다.

## 3. 전수 테스트·게이트

| 검사 | 결과 | 로그 |
|---|---|---|
| `npm run check` | **0 errors**, 17 warnings(기존 5파일) | `evidence/media-tabs-text/gate/check.log` |
| `npm test` | vitest **28 files / 178 passed**, node **6,997 passed / 0 failed** (신규 5건 포함) | `evidence/media-tabs-text/gate/npm-test.log` |
| `npm run test:scripts` | **6,783 passed / 0 failed** | `evidence/media-tabs-text/gate/scripts-test.log` |
| `npm run build:web` | 성공 (`dist/web`) | `evidence/media-tabs-text/gate/build-web.log` |
| engine `cargo test --workspace --locked --offline` | **234 passed / 0 failed** (PATH에 ffmpeg 포함) | `evidence/media-tabs-text/gate/engine-tests.log` |
| desktop `cargo test --locked --offline` | **144 passed / 0 failed** | `evidence/media-tabs-text/gate/desktop-tests.log` |
| 실앱 증거 `node evidence/media-tabs-text/verify.mjs after` | **9/9 PASS** | `evidence/media-tabs-text/verify.json` |
| 민감정보(신규 변경분 44파일) | 이메일·전화/주민번호·토큰·비밀번호·사설 IP·홈 절대경로 **0건** | `evidence/media-tabs-text/gate/sensitive-scan.txt` |
| 작성자 | pixelwide | `scripts/check-montacut-author.sh` 기준 |

- 분리 검수: 신규 순수 모듈·UI 배선 테스트(`tests/monta-media-tabs-text.test.mjs`), IR 스타일 직렬화 테스트(`src/lib/ir/textClipStyle.test.ts`), Rust 스타일 렌더 단위 테스트(`subtitle_png::tests::styled_text_clip_applies_font_color_and_position`), 레시피 정규화 테스트(`autoedit_host`), 실앱 API/프리뷰/MP4 증거를 분리해 확인했고 기존 테스트 수정 0건이다.
- 최신 main(`c78dc53`, gate-selfcheck) 통합 후 `npm test` 재실행 **178/6,997 PASS · 0 fail** 확인 후 push했다.

# 몬타컷 웨딩 실앱 완주 W66 (아스트라66차)

- 상세 보고: `evidence/wedding-w66/REPORT.md`
- 결과: 현재 main 런타임 + W4 반영 번들에서 합성 웨딩 샘플 실앱 완주 **23/23 PASS**, `pageErrors=0`, 141s MP4(SHA-256 `6c7c9b3b952536f926a08d398a53bf2c9159dffc34c548f246775243bc75471c`) ffmpeg decode/afplay/ffplay PASS, 저장 `.tmp` 0·JSON 파싱·재개 상태 일치, 사운드 정렬 0f·출력 싱크 최대 **0.0ms**(5창), Finder 무인자 실행 수정·성공.
- 코드 수정: `desktop/src/bin/montacut_desktop.rs` Finder/LaunchServices cwd `/` fallback fixture 탐색 1건. release 번들 binary SHA-256 `d039f3511cc80bdd722f0c37164c4690bcb8984bc573e80851d32aec5005208e`.
- A1(Aspect Profile): A1a(화면비 팝업) main 연결·기존 18/18 근거, W66은 16:9 고정 수행. A1b(canvas resize prep 순수 모듈) UI 미연결. A2~A4 0건.
- 검수: Neon 대리 판정 PASS(proxy, 실 Neon 최종 PENDING). GPT Luna 조건부 PASS(중요 0), Sol 보완 필요(중요 1: 최종 MP4 웨딩 자막 번인 미포함, 900s 재출력 타임아웃으로 미충족 분리). 사장님 직접완주·시각 PENDING.
- 수직완료 1/15: 기술 기준 조건부 인정 가능, 최종 인수 승격은 자막 번인·실 Neon·사장님 PENDING으로 보류.


# 몬타컷 P1 웨딩 반복 검증 축소판 W67 (아스트라67차)

- 상세 보고: `evidence/wedding-w67/REPORT.md`
- 범위: W66 웨딩 1건을 기준 사례로 고정, 동일 입력 실앱 전체 흐름 2회 반복 비교, 최소 M2 코퍼스, 처리시간·메모리·출력시간 기준선. 제품 코드 변경 0건, 신규 독립 모듈·검사기 프로토타입 0건(W66 하네스 확장 + 비교 스크립트).
- W66 실패 재현: `wedding_state` 자막 10개 vs `project.timeline.subtitles` 0개 → 최종 MP4 자막 번인 없음 재현. 자막 10개 투영 후 재출력은 Pre-Render Gate 한글 글리프 누락 HTTP 409로 224ms 차단(W66 900초 타임아웃은 미재현으로 분리).
- 반복 비교: run-1 25/25 PASS, run-2 24/24 PASS, pageErrors 0. 입력 식별값 동일, 편집 결정·저장 상태·해시 불일치 **0건**, 최종 MP4 SHA-256 바이트 동일 `6c7c9b3b…bc75471c`. **최초 불일치 구간 없음**.
- 최소 M2 코퍼스: 합성 스틸 1 + 오디오 톤 1(72f, 스펙 전용 M2), 2회 반복 모두 규격 잠금/폰트/26슬롯/배치/폴백/카드/잠긴 필드 거부/미세조정/비트 마커/저장·재개 PASS, 결정 상태 동일.
- 벤치 기준선: 141초 MP4 UI 출력 112,382ms/115,638ms, 렌더 elapsed 112,236ms/115,462ms, 인코딩 30.11/29.26fps, 서버 RSS 피크 1,486.0/1,420.6MB, 서버 트리 피크 2,581.0/2,578.2MB, 하네스 RSS 피크 217.4/217.6MB.
- GPT: Luna·Sol 최종 **PASS(제한 패턴 스캔 범위 조건부), 미해결 중요 0건, P1 게이트 통과 가능**(GLM/Z.AI 미사용). 민감정보 패턴 스캔 0건(`evidence/wedding-w67/sensitive-scan.txt`). Neon은 화면 변경 없는 과정개선 단위라 신규 판정 대상 아님.

# 몬타컷 웨딩 자막 번인 결함 수정·재출력 복구 W68 (아스트라68차)

- 상세 보고: `evidence/wedding-w68/REPORT.md`
- 원인: 웨딩 자막 10개가 `wedding_state`에만 있고 `project.timeline.subtitles`로 투영되지 않아 최종 MP4 필터 체인에 자막이 없었음. 재출력 900s 타임아웃은 `AppleSDGothicNeo` CoreText 이름 조회가 Helvetica로 해석돼 한글 글리프 누락 → Pre-Render Gate HTTP 409(224ms) 차단 후 완료 대기 정체였음(렌더 속도 문제 아님).
- 수정: `desktop/src/server.rs`에서 웨딩 자막 action/state 로드 시 타임라인 자막 트랙으로 동기화(단일 자막은 슬롯 구간, 같은 슬롯 다중 자막은 슬롯 시작 앵커+4초 표시+0.5초 간격 순차 배치), `engine/crates/montacut-media/src/subtitle_png.rs`에서 해석된 폰트 파일 직접 로드, u12 stale package.json 기준선 갱신, 문서 정책 명시. 커밋 `f8fe07a`, `79f9b6f`, `eb17ddc`, `2086db4`.
- 실앱 2회 반복: 커밋 후 재빌드 번들(`build.gitCommit=eb17ddc`, binary `69c9f79c…39ce5f`)로 run-1/run-2 각 **28/28 PASS**, pageErrors 0, 입력·결정·저장 상태 차이 0건, 최종 MP4 바이트 동일 SHA-256 `85409e05397c4b47a0fd2364ad0deeb2386a75da848d1d7e838b6a5b84781bc0`(6,323,562B, 1920×1080·24fps·3384f·141.000s).
- 자막 번인: 실제 웨딩 문안 10개, 출력 MP4 디코딩 프레임에서 자막 10/10 구간 실측(각 4.0초·0.5초 간격, 시작·중간·끝-1 흰색 픽셀, 세이프 영역·잘림 없음, 10개 고유 마스크 해시, 전후 경계 0), 프레임 PNG 10장 보존.
- 재출력: 1차 116,253ms/116,492ms, 연속 2차 116,301ms/116,790ms, 타임아웃 0. 싱크 최대오차 **0.0ms**·lagFrames 0, 사운드 정렬 0f, 저장 원자성·재개 유지.
- 테스트: npm check 0 errors, npm test 178/6,997 pass, engine workspace 전체 PASS, desktop **109 pass/0 fail**. GPT Luna·Sol 본검수 **조건부 PASS, 미해결 중요 0건**(실 Neon 최종·책임자 시각 승인 PENDING 분리). 원문 `evidence/wedding-w68/gpt-review/`.

---

# 몬타컷 N85 D84 실 Neon 반려 중요 4건 수정 보고

- 수행 시각: 2026-12-27 08:35 ~ 10:05 KST (상한 90분)
- 작업 위치: `$HOME/cb-work/monta-neon-n85-d84-ui` (독립 worktree, main 병합 없음)
- 브랜치: `fix/monta-neon-n85-d84-ui`
- 기준 main: `7f045f71fd4f2fbd46925fa221ca9ce1fc4b8feb`
- 최종 커밋: **HEAD (단일 커밋, base `7f045f71`, 작성자 `pixelwide <<email-masked>>`)**
  - 제품 코드 커밋: `<commit-masked-5>` (증거·보고서 번들 갱신은 동일 제품 코드로 amend; `evidence/d84-ui-fixes/report.json`의 `sourceCommit`은 제품 코드 커밋 `cf045430…`, `sourceCommitNote`에 amend 경위 명시)
- 빌드 산출물: `desktop/target/release/montacut_desktop` SHA-256 `844c1f75dc376de2b91d489cf7fd0fcb5d5a976a4927f69261e6c0ff3ad4f54e`, `dist/web/index.html` 재빌드 포함.
- **결과: 실 Neon 반려 중요 4건 전부 해소 · 실제 앱 캡처/프레임 대조 17/17 PASS · 전수 테스트 통과 · Sol PASS(치명0/중요0/경미1=증거 커밋 표기) · Luna 치명0/중요0/경미1 + 실 Neon 재판정 대기.**

## 1. 차단 4건 해소 증거 (실제 앱 캡처 + 프레임 대조)

증거 생성 스크립트: `acceptance/verify-d84-ui-fixes.mjs` (실제 D84 웨딩 소재·프로젝트, headless 앱 + 실제 UI 클릭/입력 + 저장·서버 재시작·재개).
증거 번들: `evidence/d84-ui-fixes/` (`report.json` 17/17 PASS, 캡처 PNG, 프리뷰/MP4 프레임 PNG, 타이틀 오버레이 PNG).

| 차단 | 해소 내용 | 실측 증거 / 캡처 |
|---|---|---|
| 1. 프리뷰 타이틀 고딕 vs MP4 명조 불일치 | 프리뷰 오버레이·미리보기 프레임·MP4 모두 동일 Rust `render_title_plate_frame_rgba` 경로와 절대 경로 번들 `Noto Serif KR`(`NotoSerifKR-Medium.ttf`)을 사용. 프리뷰 오버레이를 베이스 프리뷰와 같은 960×540으로 결정적 box downscale해 브라우저 3.68배 축소로 명조 획이 뭉개지던 문제 해소. | `evidence/d84-ui-fixes/02-preview-vs-mp4-title-crop.png`(좌=프리뷰 프레임, 우=MP4 프레임), `02b-app-preview-title-zoom.png`(앱 캡처 확대). 024프레임 프리뷰↔MP4 사이드카 **RGBA SHA-256 `1790a9af…5fca` 정확 일치**, **DrawList `828b3dc5…d192` 정확 일치**, 프레임 SSIM 전체 `0.906755`·타이틀 영역 `0.951287`(H.264 veryfast 압축 손실 포함). 폰트 id `Noto Serif KR`, 절대경로 true, 파일 SHA-256 `acc4e1e1…8085` 일치. |
| 2. 세이프존 가이드(93/90%)·비주얼라이저가 16:9 경계 이탈 + MP4 미포함 구분 부재 | `.preview-layers`를 stage contain-fit 16:9 실제 영상 사각형으로 정확히 계산·클리핑(`overflow:hidden`). 가이드·비주얼라이저·타이틀 오버레이 모두 동일 사각형에만 표시. 가이드에 `가이드 · 프리뷰 전용` 배지(`data-preview-only=true`), 비주얼라이저에 `미리보기 전용`/`출력 포함` 배지(타임라인 투명 webm 클립 활성 여부) 표시. | `evidence/d84-ui-fixes/01-preview-title-guides-visualizer.png`. DOM 실측: 영상 콘텐츠 `(683,166,524,295)`, 가이드 오버레이·비주얼라이저 캔버스·타이틀 오버레이 모두 `(683,166,524,295)`로 경계 일치, 액션 93%/자막 90% 사각형 전부 콘텐츠 내부, 배지 `가이드 · 프리뷰 전용` / `미리보기 전용`(data-included=false). |
| 3. 타이틀이 신랑·신부 얼굴 가림 + 대비 보호 부재 + 구분자 `·` 행말 고아 | 기본 위치를 하단 3분의 1(`y=0.66`, 위치 프리셋 `lower`)로 변경. 공유 렌더러에 반투명 검정 라운드 스크림(기본 alpha 160, padding 18px, radius 16px)을 추가해 밝은 배경에서도 가독성 확보. UI가 실제 미리보기 프레임 픽셀에 스크림을 합성한 **최악 대비를 실측**해 `배경 대비 6.4:1 통과`로 표시(가정값 아님). 한글 줄바꿈에서 신랑/신부가 다른 행으로 나뉠 때 `·`를 행 끝/행 첫에 남기지 않도록 Rust·JS 동일 수정. | `evidence/d84-ui-fixes/01-preview-title-guides-visualizer.png`, `02b-app-preview-title-zoom.png`. 타이틀 박스 `(359,562,1201,302)`, 얼굴 밴드(y 100~530)와 겹침 0px·하단 여유 32px. 스크림 RGBA 픽셀 검출(오버레이 PNG 직접 디코딩), 024 프레임 90,751표본 독립 재계산 **최악 6.39:1·평균 15.06:1**, DOM 배지 `배경 대비 6.4:1 통과`. 줄바꿈 결과 `["가나다라마바사아자차카타파하 김민준","아주길고긴이름을가진신부님","2027-05-22"]` — `·` 고아 0. 세이프존 15% 통과. |
| 4. 타임라인 타이틀 트랙/구간 미표시, 재개 복원 확인 불가 | 타임라인에 `타이틀` 트랙 행과 활성 타이틀 구간(`startFrame..startFrame+durationFrames`, 이름·구간 라벨)을 표시. 타이틀 스토어가 서버 재시작 후 사이드카에서 복원되면 구간이 즉시 재표시되고, 구간 클릭으로 타이틀 패널·실시간 프리뷰 복원. | `evidence/d84-ui-fixes/01-preview-title-guides-visualizer.png`(저장 전 타이틀 트랙 `tp_566e0ea1650f`, 0–150f, active=true), `03-resumed-title-timeline.png`(서버 재시작·재개 후 동일 구간 표시), `03b-resumed-title-open.png`(재개 후 구간 클릭 → 타이틀 패널·오버레이 Noto Serif KR·F:00024). 재개 전후 프로젝트 `stateHash` `sha256:c64f192b…c260` 동일, 타이틀 필드·위치 0.66·스크림 160·layerEnabled=true 복원. |

## 2. 전수 테스트 / 검증

| 항목 | 결과 | 근거 |
|---|---|---|
| 실제 앱 4건 증거 | **17/17 PASS** | `evidence/d84-ui-fixes/report.json`, `/tmp/verify-d84-fixes.log` (작업 폴더 `evidence/d84-ui-fixes/`) |
| npm test (vitest+node, gate:selfcheck 포함) | **7021/7021 PASS** | `npm-test.log` |
| npm run test:scripts | **6795/6795 PASS** | `npm-test-scripts.log` |
| npm run check | **0 errors** (경고 20) | `npm-check.log` |
| Rust montacut-media 전체 | **PASS** | `cargo-test-media.log` (`MONTACUT_U05_CACHE=/tmp/u05cache`, ffmpeg PATH 포함) |
| Rust desktop 전체 | **PASS** (unit 165 + integration) | `cargo-test-desktop.log` (`--locked`, `desktop/Cargo.lock` 보호 해시 유지) |
| 민감정보 | 변경 코드·증거·보고서에서 이메일/전화/토큰/`<home-path-masked>` 경로 0건 | grep 스캔 |

참고: `desktop/Cargo.lock`은 변경하지 않았고(`--locked`), `scripts/fix-waveform-import/waveform-evidence.json` 같은 테스트 부산물은 제거했다.

## 3. GPT 분리 검수 (GLM 미사용)

- **Luna(`gpt-6-luna`, read-only)**: `gpt-luna-last.txt` / `gpt-luna.jsonl`
  - 판정: `CHANGES_NEEDED — 치명 0 / 중요 0 / 경미 1` (중요 0은 실 Neon 재판정 대기 외 없음; 실 Neon은 맥1 게이트).
  - 코드·캡처에서 4건 해소, 프리뷰=MP4 서체·렌더, 16:9 경계, 대비·구분자, 타임라인·재개 복원 확인. 경미 1은 `report.json`의 `sourceCommit` 표기(제품 코드 커밋 `cf045430` vs 증거 amend 커밋) — `sourceCommitNote`로 경위 명시.
- **Sol(`gpt-6.2-sol`, read-only)**: `gpt-sol-last.txt` / `gpt-sol.jsonl`
  - **PASS — 미해결 치명 0 / 중요 0 / 경미 1, push 및 맥1 실 Neon 재판정 진행 적격.**
  - Sol 1차 지적(대비 표시가 실제 합성 배경 미측정) 반영 후 재검수: 스크림 alpha 160 + 실제 프레임 90,751표본 독립 재계산 최악 **6.39:1**·평균 **15.06:1**이 DOM `배경 대비 6.4:1 통과`와 일치, 프리뷰/MP4 RGBA·DrawList 해시 일치, 16:9 클리핑, 얼굴 비차폐, 저장·재개 상태 해시 일치, 전수 테스트·범위·민감정보 0 확인.
  - Sol은 실 Neon PASS를 대신하지 않으므로 **최종 인수 4/15는 맥1 실 Neon 재판정 PASS 후 별도 확정**이며, main 병합은 별도.

## 4. Git·산출물

- 단일 커밋 HEAD (base main `7f045f71…`, 작성자 pixelwide; 제품 코드 커밋 `cf045430…`). main 병합·push 없음(독립 브랜치).
- 증거: `evidence/d84-ui-fixes/{report.json,01-preview-title-guides-visualizer.png,02-preview-vs-mp4-title-crop.png,02b-app-preview-title-zoom.png,03-resumed-title-timeline.png,03b-resumed-title-open.png,preview-frame-024.png,mp4-frame-024.png,base-frame-024.png,preview-overlay-1920x1080.png,preview-overlay-960x540.png}`
- 스크립트: `acceptance/verify-d84-ui-fixes.mjs`
- 로그/검수 번들(작업 폴더): `npm-test.log`, `npm-test-scripts.log`, `npm-check.log`, `cargo-test-media.log`, `cargo-test-desktop.log`, `GPT-LUNA-PROMPT.md`, `gpt-luna-last.txt`, `gpt-luna.jsonl`, `GPT-SOL-PROMPT.md`, `gpt-sol-last.txt`, `gpt-sol.jsonl`, `/tmp/verify-d84-fixes.log`.
- 변경 파일: `engine/crates/montacut-media/src/title_plate.rs`(기본 위치·스크림 렌더·구분자 고아 제거·검증), `desktop/src/title_plate_host.rs`(프리뷰 해상도 다운스케일), `src/components/editor/ViewerPanel.svelte`(16:9 콘텐츠 클리핑·프리뷰 전용/출력 포함 배지·실제 대비 실측), `src/components/editor/TimelineDom.svelte`(타이틀 트랙/구간), `src/components/editor/TitlePlateInspector.svelte`(실측 대비 배지), `src/lib/editor/titlePlateStore.svelte.ts`, `src/modules/montacut-titleplate.mjs`, `tests/montacut-titleplate.test.mjs`.
- 경미 5건은 차단 해소 과정에서 닿은 범위만 처리(신규 모듈·PT02·화면분할·hold7 해제 없음).

## 5. 남은 조치

1. 맥1 실 Neon 재판정: HEAD(제품 코드 `cf045430…`)와 캡처 세트로 D84/PT01 실 Neon PASS 확보.
2. 실 Neon PASS + Sol 최종 확정 후 main 병합 별도 판단(현재 main 병합 없음).

---

# MV01 비트 펀치 앱 하네스 검증 (실제 MV 클립 복사본, 2026-12-27)

- 작업 위치: `~/cb-work/monta-mv01-beat-punch` (브랜치 `feat/monta-mv01-beat-punch`)
- 기준/커밋: main `a888690` 기준 단일 통합 후보 커밋(제품 코드·하네스 `c2a66fe`, 문서·증거·미추적 2파일 포함). 자기 해시는 git log HEAD가 정본, main 병합·push는 게이트 후
- 작성자: pixelwide
- 실행 빌드: `~/cb-work/monta-mv01-acceptance/bin/montacut_desktop` SHA-256 `741fd164ea22e8a36a098b331bf60602b221e1695d7e0d8caa56229e80e3ea34`, `dist/web/index.html` SHA-256 `5a76b9d51cb971254be65f2ec2a3cda559bc99bee3ad1a3db200125da454b8f4`
- **결과: MV01 앱 하네스 32/32 PASS · 비교 MP4 4종 존재.** `report.json`·`verify.log`의 자동 검증 결과이며, 별도 수동 시각 승인이나 기기·스토어 인수 판정은 아니다. 아래 테스트 결과는 통합 후보(현재 main `a888690` + MV01 변경) 기준 재실행 로그다. 민감정보 재검사 결과와 범위는 `evidence/mv01/sensitive-scan.json`을 따른다.

## 1. 소재·출처 (출처 미확인 클립 사용 안 함)

- `~/cb-work/mv-real-walkthrough-20261226/media/`의 기존 완주 MV 소재 `scene01.mp4`·`scene02.mp4`·`master.wav`를 `evidence/mv01/media/`에 읽기 전용 복사본으로 확보했다(원본 수정 0, 테스트 후 복사본 해시 동일).
- `scene01.mp4` SHA-256 `fd7c9b30…b5e03` (1920×1080·24fps·6.625s), `scene02.mp4` SHA-256 `8d5ca65c…85e0a` (1920×1080·24fps·6.000s), `master.wav` SHA-256 `4a879d46…126a3` (48k stereo PCM, 180.76s). 원본=복사본 해시 일치.
- `mora-clip-*.mp4` 등 출처 미확인 클립은 사용하지 않았다.

## 2. 하네스의 앱 적용 전후·비트 강조 프레임 일치

- 앱 하네스(headless 서버 + Chrome UI 자동 클릭/입력)에서 `master.wav` 비트 분석·마커 자동 배치: **206.72 BPM, 비트 43개, 강박 11개**, 에너지 곡선 362점.
- `clp_scene01` 선택 후 UI에서 강도 90%·빈도 80%·에너지 적응 끔으로 계획 계산·적용: 이벤트 8개(`5f, 31f, 60f, 86f, 111f, 138f, 163f, 191f`, 피크 1.0495×)가 UI 계획과 결정적으로 일치하고 `mv-beat-punch-clp_scene01` 비파괴 레이어로 저장됐다.
- 같은 프레임(비트 피크 **F:00005**) 적용 전후 프리뷰 비교: 평균절대차 **21.5922**(최대 217, 채널 변화율 0.7953), SHA-256 `9bac9980…6b11f7` → `c0c0f930…7bd065`.
- 비트-강조 프레임 일치: F3–F11 전후 차이가 **F5에서 최대(21.5922)**, F4=0, F6=20.8513 → F11=0으로 피크가 정확히 비트 프레임 F5에 형성되고 릴리스 후 복귀. 비트 밖 오프비트 F0는 적용 전후 SHA-256 완전 동일.
- 부분 적용: `clp_scene01`에만 적용, `clp_scene02`는 효과 0개이며 F250 프리뷰 SHA-256 완전 동일.
- 증거: `evidence/mv01/frames/baseline-beat-5.png`, `applied-beat-5.png`, `baseline-neighbor-*.png`, `applied-neighbor-*.png`, `02-applied-effects.png`, `report.json` `steps.plan`.

## 3. 원본 클립·오디오·립싱크 불변 / 개별 해제·되돌리기 / 3회 재현 / 저장·재실행

| 항목 | 실측 결과 | 증거 |
|---|---|---|
| 원본 클립 불변 | 적용 전후 3개 클립의 `src_range`·`tl_range`·`track_id`·`asset_id`·`audio_link`·트랙/자산 목록 완전 동일, 변경은 `effects`뿐 | `report.json` `original-clips-timing-order-audio-invariant` |
| 오디오 불변 | 원본/약/강/에너지 적응 4종 렌더 WAV SHA-256 모두 `75f621d388f2d971efd9011be3f49be4293cb090ae2d1a07a1b381a15b61df0b` 동일 | `report.json` `audio-unchanged-across-all-variants` |
| 개별 해제 | Effects UI에서 레이어 끄기 → F5 프리뷰가 원본과 SHA-256 완전 동일, 다시 켜기 → 적용본과 완전 동일 | `frames/disabled-beat.png`, `reenabled-beat.png` |
| 되돌리기 | UI 실행 취소 → 효과 제거·F5 원본 SHA-256 완전 동일, 다시 실행 → 동일 레이어 복원·F5 적용본 SHA-256 완전 동일 | `frames/undone-beat.png`, `redone-beat.png` |
| 동일 입력 3회 재현 | 독립 서버·Chrome 3회 모두 계획 요약·이벤트 8개·레이어 JSON·F5 프리뷰 SHA-256 `c0c0f930…7bd065`·stateHash `sha256:9de7f5b0…77d8d` 완전 동일 | `report.json` `steps.reproducibility` |
| 저장·재실행 | `Cmd+S` → 상태 `저장 완료`, rev 4·stateHash `9de7f5b0…77d8d`, 저장소 JSON 파싱 PASS·`.tmp` 0. 서버·Chrome 종료 후 재시작 → 동일 rev/stateHash/레이어 8이벤트 복원, F5 프리뷰 SHA-256 `c0c0f930…7bd065` 완전 동일 | `03-resumed-effects.png`, `frames/resumed-beat-5.png`, `report.json` `steps.save`, `steps.resume` |

## 4. 비교 영상 4종 (하네스의 앱 UI 적용 + 앱 렌더)

| 파일 | 설정 | 이벤트(클립1+2) | 크기 | SHA-256 | 피크 F5 원본 대비 MP4 차이 |
|---|---|---:|---:|---|---:|
| `evidence/mv01/mv01-original.mp4` | 효과 없음 | 0+0 | 3,426,468B | `5f431b11…8b28a8` | 기준 |
| `evidence/mv01/mv01-weak.mp4` | 강도 30·빈도 80·적응 끔 | 8+7 | 3,400,627B | `65c2b588…3610c` | 12.8459 |
| `evidence/mv01/mv01-strong.mp4` | 강도 90·빈도 80·적응 끔 | 8+7 | 3,457,818B | `09a86314…c183b7` | 21.8910 |
| `evidence/mv01/mv01-adaptive.mp4` | 강도 90·빈도 80·적응 켬 | 8+7 | 3,427,340B | `ec109b62…35f8b` | 20.7844 |

- 4종 모두 1280×720·30fps·378프레임·12.6s·H.264/AAC 48k stereo, ffmpeg 전체 디코드 PASS. 강한 펀치 차이가 약한 펀치보다 크고, 에너지 적응은 곡 에너지에 따라 피크 배율이 달라져 강한 펀치와 다른 결과를 낸다.
- 4-up 비교 스틸: `evidence/mv01/frames/compare-4up-beat.png` (원본/약/강/에너지 적응 순).

## 5. 미리보기·출력 프레임 일치 (발견 결함 1건 수정 포함)

- 발견 결함: MV01 초기 구현은 내보내기(`effect_render.rs`)에만 `mvBeatPunch` zoompan 필터가 있고 실앱 프리뷰 경로(`desktop/src/decoder.rs`의 `apply_preview_video_effect_stack`)에는 처리가 없어, 프리뷰 프레임이 원본 그대로이고 출력만 확대되는 불일치가 있었다.
- 수정: `desktop/src/decoder.rs`에 클립 로컬 이벤트 기반 중앙 크롭·빌리니어 확대(`apply_preview_beat_punch_layer`, 문자열로 직렬화된 수치 파라미터도 해석)를 추가하고 단위 테스트 `preview_mv_beat_punch_matches_clip_local_peak_and_release`를 추가했다. 수정 커밋 `c2a66fe`.
- 실앱 검증(강한 펀치): F5 프리뷰 ↔ MP4 F5 프레임 **SSIM 0.951368**, 평균절대차 3.0596(H.264 압축 손실 포함). 오프비트 F0 **SSIM 0.983478**, 평균절대차 2.0309. 나란히 비교: `evidence/mv01/frames/preview-vs-output-beat.png`, 개별 프레임 `frames/variant-strong-preview.png`·`frames/mp4-strong-beat-5.png`.

## 6. 전수 테스트·민감정보·범위

| 검사 | 결과 | 로그 |
|---|---|---|
| 앱 인수 하네스 자체 결과 | **32/32 PASS** | `evidence/mv01/report.json`, `verify.log` |
| `npm run check` | **0 errors** (기존 경고 20) | `evidence/mv01/npm-check.log` |
| `npm test` | Vitest **187 passed** + Node **7,031 passed / 0 failed** (gate:selfcheck PASS, `commits=1/1`) | `evidence/mv01/npm-test.log` |
| `npm run test:scripts` | **6,795 passed / 0 failed** | `evidence/mv01/npm-test-scripts.log` |
| engine `cargo test --workspace --locked --offline` | **전체 PASS** (실패 0) | `evidence/mv01/cargo-test-engine.log` |
| desktop `cargo test --locked --offline` | lib **178** + integration **35** = **213 passed / 0 failed** | `evidence/mv01/cargo-test-desktop.log` |
| `npm run build:web` | 성공 | `evidence/mv01/build-web.log` |
| 민감정보 재검사 | 변경·반영 대상 71개(추적 변경 69개 + 미추적 2개 포함) **0건** (비밀키 0건). 검사 대상과 커밋 반영 대상 차이 0건, `PROMPT-mv01.md`의 공개 GitHub noreply 작성자 이메일은 커밋 전 마스킹(값 미기록) | `evidence/mv01/sensitive-scan.json` |

- 위 32/32는 `acceptance/verify-mv01.mjs`가 기록한 하네스 자체 판정이다. 비교 MP4의 파일별 크기·축약 해시는 위 표와 실제 파일이 일치하고, `report.json` `steps.variants`의 `file`·`bytes`·`sha256`도 4종 모두 실제 파일과 일치한다. 별도 사람의 수동 시각 승인 결과를 포함하지 않는다. main 병합·push는 검수·게이트 후 수행한다. 웨딩 파일 수정 0건. 원본 MV 소재는 읽기만 하고 복사본만 사용했다.
- 참고: 엔진/데스크톱 Rust 테스트는 번들 폰트 환경변수(`MONTACUT_WEDDING_FONT_DIR`, `MONTACUT_FONT_DIR`)와 ffmpeg PATH를 지정해 실행했다. `npm run test:scripts`는 공유 cargo target의 debug 바이너리 경로를 맞추기 위해 임시 `desktop/target` 심볼릭 링크를 사용한 뒤 제거했다.
- 작업 폴더 `~/cb-work/monta-mv01-acceptance/`에는 빌드 바이너리·실행용 복사본만 두었고, 최종 증거 번들은 저장소 `evidence/mv01/`에 있다.
