# Montacut DEV-U11a 완료 보고 (세로 9:16 쇼츠 수동 편집 경로 · 자동 증거 · 스테이징)

- 작성일: 2026-12-16 KST (DEV-U11a-FIX / DEV-U11a-FIX2 / DEV-U11a-FIX3 / DEV-U11a-FIX4 수정 반영)
- 작업 머신: 맥 1호기 (코드 작성·정적 확인·로컬 커밋 전용; 테스트·빌드·FFmpeg 렌더는 맥 2호기 `PENDING_MAC2_REVERIFY`)
- 기준 커밋(작업 전): `5925e4a60b6911b0379df5bfd446c7cb268628f9` (`HEAD` 직전) / U11a 초기 커밋 `53995a5` → `3b78f7c` (`DEV-U11a-FIX`) → `4e06174` (`DEV-U11a-FIX2`) → `080d3f3` (`DEV-U11a-FIX3`) → `DEV-U11a-FIX4` 수정 반영
- 실행 정본: `design-collab/DEV-U09U11-SPEC-NEON.md` (§2 U11 + §3.2 U11a/U11b 분할, `OPEN-R14-3/5/6`), 보완: `DEV-U09U11-SPEC-ASTRA.md`, `BOSS-DECISIONS.md`
- 범위 준수: **U11a 전용** (합성 E2E + 스테이징 도구; `montacut-ir`, `montacut-cli`, `montacut-solver`, `Cargo.*`, `package*.json`, `scripts/test-all.sh`, `fixtures/`, `scripts/u07|u08|u09/`, `docs/U01..U09-DONE.md` 무수정).

---

## 1. 실측 6대 공백 해소 요약 (§2.3)

1. **`montacut-core` (`command.rs`, `impact.rs`, `manual.rs`, `diff.rs`)**:
   - `ManualCommand` 4종 추가: `SetClipTransform { clip_id, transform }`, `SetClipAudioMix { clip_id, gain_milli_db, muted, fade_in_frames, fade_out_frames }`, `AddSubtitle { subtitle }`, `DeleteSubtitle { subtitle_id }`.
   - `manual.rs`: Transform 검증(`scale > 0`, `0 <= opacity <= 1_000_000`, `crop >= 0`, `left+right < 1M`, `top+bottom < 1M`), AudioMix 검증(`-60_000 <= gain_milli_db <= 24_000`, `fade_in+fade_out <= clip_len`, `AudioMaster`/`Subtitle`/미음소거 `VocalGuide`·`MrGuide` 거부), `TransitionKind::FadeIn`/`FadeOut` 전환 기록, `AddSubtitle`/`UpdateSubtitle` 트랙·범위(`0..target_duration`) 검증.
   - `diff.rs`: `FrameRenderState` / `clip_static_props_eq`에 `transform`, `transition_in`, `transition_out` 비교 및 `sweep_subtitle_track`에 `&s.font_sha256` 추가.
   - `tests/shorts_manual_mix_transform.rs`: 9:16 리프레임, Dialogue/SFX/BGM 게인+페이드, 한글 3줄 자막 추가/수정/삭제, Undo/Redo, 무효 입력 거부, `LOCK-05` 4개 네거티브(`lck_speaker`, `lck_dialogue_end`, `lck_pause`, `lck_reversal`) 단위 테스트 추가.
2. **한글 자막 PNG 래스터/Safe Area 게이트 (`montacut-media/src/subtitle_png.rs`, 신규 외부 크레이트 0건)**:
   - macOS CoreText + CoreGraphics C FFI(`/System/Library/Fonts/AppleSDGothicNeo.ttc`) + 비macOS 폴백 래스터라이저 + 순수 Rust stored zlib DEFLATE PNG 인코더 구현.
   - Safe Area(`left/right/top/bottom = 6%/94%/12%/82%`), 최대 3줄(`MAX_SUBTITLE_LINES = 3`), 잘림·Safe Area 이탈·누락 글리프 검사(`inspect_subtitle_layout`, `rasterize_subtitle_png`, `resolve_subtitle_font_info`).
3. **`montacut-media` 9:16 리프레임 · 다중 트랙 믹싱 · 자막 번인 (`recipe.rs`, `render.rs`, `verify.rs`, `synthetic.rs`)**:
   - `TransformLayout` / `compute_transform_layout` (`i128` 정수 Fit/Scale/Crop/Pan 계산): 줌/Fill 9:16 시 FFmpeg `pad` 한계(`scaled > canvas`)를 방지하기 위해 `crop` 후 `pad` 적용, identity(`MV`) 경로 무변경 유지.
   - `AudioSegmentPlan`의 `fade_in_samples` / `fade_out_samples` + `afade=t=in|out` + `volume` + `adelay` + `amix` 파이프라인.
   - `check_pre_render_gate`: `allowed_audio_roles`(Guide 오디오 차단) 및 `inspect_subtitle_layout`(4줄 이상·Safe Area 이탈·누락 글리프 Pre-Render 차단) 반영.
   - `render.rs`: 임시 PNG 자막 생성 + 단일 프레임 `-i sub_i.png` + `overlay=0:0:enable='between(n,start,end-1)':eof_action=repeat:format=yuv420` + 성공/실패 시 임시 파일 정리.
   - `verify.rs`: `measure_pcm_rms_and_peak`, `measure_wav_rms_and_peak`, `decode_frame_rect_rgb24` 추가.
   - `tests/shorts_916_render_and_mix.rs`: Fit 레터박스 바, Fill 9:16 레터박스 0, `SwBitExact` Run A/B + `HwDecodeExact`(`1080×1920@30fps` `450f`), 금지 톤 `[1320.0, 1760.0]` 무음, 활성 톤 `330/1000/165 Hz`, 페이드 램프, 한글 자막 흰 픽셀, >3줄 자막 Pre-Render 차단 E2E 테스트.
4. **`desktop` 프리뷰/렌더 패리티 + 서버 라우트 + CLI/UI (`subtitle_raster.rs`, `overlay.rs`, `decoder.rs`, `render_host.rs`, `u11_harness.rs`, `server.rs`, `bin/montacut_desktop.rs`)**:
   - `overlay.rs` / `decoder.rs` / `subtitle_raster.rs`: `compute_transform_layout` 공유 `blit_transformed_rgb_into`, 세로 쇼츠 inner Safe Area(`6..94% x 12..82%`), 동적 한글 PNG 자막 프리뷰 타일 오버레이.
   - `render_host.rs`: `AudioMaster` 부재 쇼츠용 `resolve_preview_audio_wav`(Guide 제외 Dialogue/SFX/BGM 믹스), `compare_preview_vs_output_cuts` 쇼츠 자막 켜기(`show_subtitles: kind == Shorts`), `forbidden_tones_hz: [1320.0, 1760.0]`.
   - `server.rs` / `bin/montacut_desktop.rs`: `/api/shorts/transform`, `/api/shorts/audio-mix`, `/api/shorts/subtitle-check`, `/api/u11/run_shorts_e2e`, `/api/u11/export_human_check`, `BootstrapResp.u11_human_checks`, `--headless-u11 --autorun u11_shorts_e2e`.
   - `u11_harness.rs`: `run_shorts_s0_s2_and_negatives`(별도 프로세스 Store Reopen `S2->S1->S0->S1->S2` + Undo/Redo + `LOCK-05` 4종 네거티브), `run_u11_shorts_e2e`, `S-01`~`S-05` `PENDING_HUMAN_CHECK` 템플릿 생성.
5. **UI & 도메인 (`src/lib/editor/{types.ts,api.ts,u11Shorts.ts,u11Shorts.test.ts}`, `src/components/editor/{ShortsMixPanel.svelte,ViewerPanel.svelte,InspectorPanel.svelte,ExportModal.svelte,HumanCheckDrawer.svelte,EditorShell.svelte}`)**:
   - `ShortsMixPanel.svelte`: 9:16 Fit/Fill/Scale/Pan/Crop/Opacity 컨트롤 + Dialogue/SFX/BGM dB·FadeIn·FadeOut·Mute 편집 + Guide 차단 안내.
   - `InspectorPanel.svelte`: `+ 새 자막 (AddSubtitle)`, `자막 적용 (UpdateSubtitle)`, `줄수/Safe Area 검사`, `삭제 (DeleteSubtitle)` + 기존 IME 3중 보호 유지.
   - `ViewerPanel.svelte`: `9:16 세로 쇼츠` 배지 + `.vertical-916` 9:16 스테이지 비율.
   - `ExportModal.svelte`: `shorts_1080x1920` UI 프리셋(`resolveExportPresetPayload`로 `medium` 서버 enum 매핑).
   - `HumanCheckDrawer.svelte`: `U11b S-01 ~ S-05` 탭 및 `exportU11HumanCheckPackage` 버튼.
6. **스테이징·자동 증거 하네스 (`scripts/u11/{stage_shorts.mjs,run_u11_evidence.mjs}`)**:
   - `stage_shorts.mjs`: 원본 읽기 전용 SHA-256 사전/사후 비교 + 경로 이탈/심볼릭 링크 차단 + 승인된 실제 쇼츠 매니페스트 부재 시 `MISSING_APPROVED_SHORTS_COPY` 정직 출력.
   - `run_u11_evidence.mjs`: 워치독 타임아웃(`SIGKILL`), 비PII 머신 프로파일, `U11-A01`~`U11-A08` 게이트 집계, 보호 파일 SHA-256 무결성 감시.

---

## 2. 맥 1호기 정적 확인 내역 (실행 금지 준수)

- **미실행 범위 (맥 1호기 규칙 준수)**: `scripts/test-all.sh`, `cargo test/build/check`, `npm run build`, `ffmpeg`/`ffprobe` 렌더는 맥 1호기에서 실행하지 않았습니다. → **`PENDING_MAC2_REVERIFY`**.
- **맥 1호기 수행 정적 확인**:
  - `git diff --check`: 종료 코드 `0` (공백/충돌 마커 0).
  - `git remote | wc -l`: `0`.
  - `desktop/src/server.rs` 중복 정의 정적 검사(Python AST/정규식 스캔 + `rg`): 중복 정의 `0건` 확인(`ShortsTransformReq`, `ShortsAudioMixReq`, `ShortsSubtitleCheckReq`, `RunU11E2eReq`, `ExportU11HumanCheckReq` 및 `api_shorts_*`/`api_u11_*` 각 1벌만 존재).
  - `desktop/src/u11_harness.rs`, `shorts_manual_mix_transform.rs`, `shorts_916_render_and_mix.rs`: 미존재 필드(`.code`, `.all_pass`) `rg` 잔여 `0건` 확인.
  - `node --check scripts/u11/stage_shorts.mjs && node --check scripts/u11/run_u11_evidence.mjs`: 종료 코드 `0`.
  - `node scripts/u11/stage_shorts.mjs inspect`: `ok: true`, `real_shorts_status: "MISSING_APPROVED_SHORTS_COPY"`, `source_hash_diff_count: 0`, `human_check_status: "PENDING_HUMAN_CHECK"`.
- **보호 파일 SHA-256 불변 확인 (`shasum -a 256`)**:
  - `project.yaml`: `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699`
  - `scaffold.lock.json`: `2408e73927f5585e15f558907c7276c43e2061a6b949a3bd94126fc79ed22afad`
  - `scripts/test-all.sh`: `73ac477883c34bb4d57653f265917f0334bdfcb54e8ed9307a8609821d686488`
  - `package.json`: `6ab88c87852ba1424d896b5779dec60e42ff413e5b016fb9f3e19a2bce28b648`
  - `package-lock.json`: `0542e735d5a189589568244d853178ba0335450757c02c1140307b0936beca8e`
  - `engine/Cargo.toml`: `a599690b2d0193505286c99c745da5b04d1a59efd5d64fa8f5f0410d897e9cec`
  - `engine/Cargo.lock`: `123d7796c2815bbb99ce0dbc8dda7245b2e8ec2abf7c23aa4994c123f0ce80ac`
  - `desktop/Cargo.toml`: `5686ed311e32141070cc43bea1b28ca0318d22117ae0c209ad9e3edee1e9351a`
  - `desktop/Cargo.lock`: `b4bc4893894230ffdf2a7be990d7cb239f8ab9df95ffc2af9f5da65cebdfaf7b`
  - `fixtures/synthetic/exchange/shorts.project.json`: `b295cc11196a600cc4f981dc3d9c3d6461e29ffa3d65b1cffd6c1a6e27e049ef`

## 2-1. `DEV-U11a-FIX` (2026-12-16 맥 2호기 `53995a5` 검수 컴파일 오류 수정 내역)

- `desktop/src/server.rs`:
  - `ShortsTransformReq`, `ShortsAudioMixReq`, `ShortsSubtitleCheckReq`, `RunU11E2eReq`, `ExportU11HumanCheckReq` 및 `api_shorts_transform`, `api_shorts_audio_mix`, `api_shorts_subtitle_check`, `api_u11_run_shorts_e2e`, `api_u11_export_human_check`가 파일 내 두 곳에 동일하게 중복 정의되어 E0428을 유발하던 앞쪽 중복 블록(구 2052~2243행)과 미사용 `resolve_safe_out_dir` import를 제거하고, `api_u08_export_human_check` 직후의 단일 정의(2315~2504행)만 유지.
  - 라우터 등록(`/api/shorts/transform`, `/api/shorts/audio-mix`, `/api/shorts/subtitle-check`, `/api/u11/run_shorts_e2e`, `/api/u11/export_human_check`) 및 요청/응답 스키마가 `src/lib/editor/api.ts`·`docs/U11A-DONE.md` 명세와 일치함을 대조 확인.
- `engine/crates/montacut-core/tests/shorts_manual_mix_transform.rs`:
  - `DiagnosticEnvelope`에 `code` 필드가 없는 문제 수정: `montacut_core::ordered_codes(&d.diagnostic).contains(&code)`로 `primary_code`/`secondary_codes` 전수 비교.
  - `ManualCommand::TrimEdge` 2건(`lck_dialogue_end`, `lck_pause`)에 누락된 `ripple: false` 필드 추가(비리플 트림 경계 검증 의도 유지).
- `engine/crates/montacut-media/tests/shorts_916_render_and_mix.rs`:
  - `DiffReport`에 `all_pass` 필드가 없는 문제 수정: `assert_diff_report_all_pass` 헬퍼로 `invariants_check` 15개 불변량 전부 및 `first_mismatch.is_none()` 동등 검증.
  - `DiagnosticEnvelope`의 `.code` 참조를 `d.diagnostic.primary_code` / `d.diagnostic.secondary_codes` 검사로 수정.
- `desktop/src/u11_harness.rs`:
  - `check_rejected_u11`의 `d.code` 참조를 `ordered_codes(&d.diagnostic)`로 수정.
  - `apply_committed`의 `diff_report.all_pass` 참조를 `diff_report_all_pass(&diff_report)`(15개 불변량 + `first_mismatch.is_none()`)로 수정.
  - `LOCK05-2-DIALOGUE-END` / `LOCK05-3-PAUSE-GAP`의 `ManualCommand::TrimEdge`에 `ripple: false` 추가.

## 2-2. `DEV-U11a-FIX2` (2026-12-16 맥 2호기 `3b78f7c` 재검수 실패 2종 수정 내역, `PENDING_MAC2_REVERIFY`)

- `engine/crates/montacut-core/src/diff.rs`:
  - `sweep_diff_matches_naive_frame_scan_exactly` 실패 원인: `sweep_subtitle_track`은 `(&s.text, &s.language, &s.font_sha256)` 3튜플을 사용하고, `collect_mismatches_outside_allowed` 폴백 경로와 `naive_collect_mismatches`는 `(&s.text, &s.language)` 2튜플을 사용하여 `FirstMismatch.expected/actual` 형식이 불일치.
  - 스타일 정보(`font_sha256`)가 diff 판정에서 누락되지 않도록 공용 헬퍼 `subtitle_diff_key` (`(&s.text, &s.language, s.font_sha256.as_deref())`)와 `check_subtitle_mismatch`를 추출하여 `collect_mismatches_outside_allowed` 폴백·`sweep_subtitle_track`·`naive_collect_mismatches` 세 경로가 모두 동일한 3튜플 생성 함수를 호출하도록 통일.
  - `sweep_diff_matches_naive_frame_scan_exactly`에 `font_sha256`만 변경된 `shorts_font_mod` 케이스 및 `DiffEngine::diff` mismatch 단언을 추가하여 스타일 단독 변경도 mismatch로 포착됨을 검증.
- `desktop/src/u11_harness.rs`:
  - `store.commit_manual(&mut tracked_session, cmd, save_snapshot: bool)` 시그니처(`engine/crates/montacut-core/src/store.rs:613`)에 맞춰 `S1_FILL_916`·`S2_SUB_UPDATE` 호출의 세 번째 인자(`&str` → `false`, 이어서 `save_generation` 호출 패턴은 `u08_harness.rs`와 동일)를 수정.
  - 반환된 `CommandOutcome`을 버리지 않고 공용 헬퍼 `verify_committed_outcome(outcome, "S1_FILL_916" | "S2_SUB_UPDATE")`로 `CommandOutcome::Committed` 및 `diff_report_all_pass(&diff_report)`(15개 불변량 + `first_mismatch.is_none()`) 검증을 수행하도록 강화.
- 맥 1호기 정적 확인(테스트/빌드/렌더 미실행 → `PENDING_MAC2_REVERIFY` 유지):
  - `rg`로 `diff.rs` 세 경로(`870`, `1022`, `1518`)가 모두 `check_subtitle_mismatch` → `subtitle_diff_key` 단일 함수를 호출함을 확인.
  - `rg`로 `u11_harness.rs` 내 `commit_manual` 호출 전수(2건: `320`, `339`)가 `(&mut Session, ManualCommand, bool)` 시그니처와 일치함을 확인.
  - `git diff --check` 종료 코드 `0`, 보호 파일 10종 SHA-256 불변 확인.

## 2-3. `DEV-U11a-FIX3` (2026-12-16 맥 2호기 `4e06174` 재검수 `E0271` 수정 내역, `PENDING_MAC2_REVERIFY`)

- **`engine/crates/montacut-core/src/diff.rs` (`1028`·`1032`행 `error[E0271]` 수정)**:
  - **원인**: `sweep_subtitle_track(tid, b_subs: &[&Subtitle], a_subs: &[&Subtitle], ...)`(`966`~`969`행)에서 `for s in b_subs` / `for s in a_subs`가 `s: &&Subtitle`을 바인딩해 `b_ranges`/`a_ranges`의 원소 타입이 `(i64, i64, &&Subtitle)`이 되었고, `1025`~`1032`행 `.iter().filter(...).map(|(_, _, s)| *s)`가 `&&Subtitle`을 반환해 `check_subtitle_mismatch<'a>(..., b_subs: impl IntoIterator<Item = &'a Subtitle>, a_subs: impl IntoIterator<Item = &'a Subtitle>)`(`945`~`950`행)의 `Item = &'a Subtitle` 요구와 불일치했다.
  - **수정**:
    - `983`·`998`행 루프 바인딩을 `for &s in b_subs` / `for &s in a_subs`로 변경하여 `s: &montacut_ir::model::Subtitle`을 직접 바인딩하고, `b_ranges`·`a_ranges`(`994`·`1009`행) 원소 타입을 `(i64, i64, &montacut_ir::model::Subtitle)`로 정규화했다.
    - `1028`·`1032`행 매핑 클로저를 `.map(|&(_, _, s)| s)`로 변경해 `&(i64, i64, &Subtitle)`에서 `&Subtitle`을 직접 추출·반환하도록 맞췄다.
  - **반환 타입 일치 근거**:
    - `check_subtitle_mismatch` 시그니처(`948`~`949`행): `impl IntoIterator<Item = &'a montacut_ir::model::Subtitle>`
    - `b_ranges`/`a_ranges` 원소 타입: `(i64, i64, &montacut_ir::model::Subtitle)` → `.iter().filter(...)`의 `Item = &(i64, i64, &montacut_ir::model::Subtitle)` → `.map(|&(_, _, s)| s)`의 `Item = &montacut_ir::model::Subtitle` (동일한 1단계 참조 `&Subtitle`, 두 입력 모두 함수 본문 내 공통 수명 `'a`로 공변 수렴; `870`·`1518`행 호출부와 3튜플·`font_sha256` 감지·`u11_harness.rs` `bool` 인자 수정 전부 유지).
  - **맥 1호기 정적 확인(빌드·테스트·렌더 미실행 → `PENDING_MAC2_REVERIFY` 유지)**: `git diff --check` 종료 코드 `0`, `rg`로 세 `check_subtitle_mismatch` 호출부(`870`, `1022`, `1518`) 및 `sweep_subtitle_track` 바인딩/맵 타입 일치 확인, 보호 파일 10종 SHA-256 불변 확인.

## 2-4. `DEV-U11a-FIX4` (2026-12-16 맥 2호기 `080d3f3` 재검수 쇼츠 SW/HW 불일치 수정 내역, `PENDING_MAC2_REVERIFY`)

- **`engine/crates/montacut-media/tests/shorts_916_render_and_mix.rs` (`232`~`265`행 `Sw vs HwDecodeExact failed` 수정)**:
  - **원인 (코드·로그 실측 근거)**:
    1. **모드 혼합 검증 계약 위반**: `shorts_916_render_and_mix.rs`가 `HwDecodeExact` 단독 실행 1회(`hw_run`)만 생성한 뒤 `verify_render_pair(&run_a.out_mp4, ..., &hw_run.out_mp4, ..., mode: Some(CompareMode::HwDecodeExact))`에 `SwBitExact` 출력(`libx264 -crf 18`, `render.rs:556-585`)과 `HwDecodeExact` 출력(`h264_videotoolbox -b:v 8M`, `render.rs:586-608`)을 교차 투입했다. 두 서로 다른 손실 H.264 인코더는 양자화·레이트 제어·디블로킹이 달라 디코드 YUV420p 프레임(`decoded_video_framemd5_sha256`)이 0번 프레임부터 일치할 수 없으며, 이는 정본 설계(`DEV-ROADMAP-JOINT.md` §3, `DEV-U05-SPEC-NEON.md` §0.3 65행: "`SwBitExact` 출력과 `HwDecodeExact` 출력 간에 MP4 바이트 일치를 요구하거나, 두 모드를 섞어 동일 모드 반복처럼 집계하는 행위를 금한다", `DEV-U09U11-SPEC-NEON.md` §2.3 344행: "`SwBitExact` 2회 + `HwDecodeExact` 2회 렌더") 및 기존 테스트(`render_and_verify_dual.rs:101-154`, `htp_46cuts_readonly.rs:794-843`, `u11_harness.rs:617-632`)와 어긋났다.
    2. **`cut_boundary_max_frame_diff == 1` 파생 원인**: 해당 호출은 `check_synthetic_cuts: false`였음에도 `verify.rs:563-569`가 `!decoded_video_framemd5_equal`일 때 최초 불일치 프레임 인덱스 `i`에 대해 `(i as i64 + 1)`을 기록하므로, 0번 프레임(`i == 0`)의 `libx264` vs `h264_videotoolbox` 디코드 MD5 불일치가 즉시 `cut_boundary_max_frame_diff == 1`로 보고되었다. (실제로 동일 `080d3f3` 맥 2호기 검수에서 `u11_harness`의 `U11-A05`(SW 2회), `U11-A06`(HW 2회), `U11-A07`(SW/HW 프리뷰 vs 출력 컷 경계 `0f` 정합) 및 `render_and_verify_dual`은 모두 통과했고, `U11-A02` 내 `shorts_916_render_and_mix`만 실패했다.)
    3. **렌더/컷 경계 자체 무결함 확인**: `render.rs`에서 `SwBitExact`와 `HwDecodeExact`는 동일한 `compile_scripts`·WAV 선렌더·`-filter_complex` 그래프(`[vout]` 및 `overlay=...:enable='between(n,start,end_inclusive)'`)를 공유하며, 컷 경계/자막 프레임 계산 오프바이원은 존재하지 않는다.
  - **수정 (단언 완화·게이트 약화 없이 정본 `HwDecodeExact` 2회 + SW/HW 교차 불변량 검증으로 정렬)**:
    - `HwDecodeExact` 2회 독립 렌더(`hw_a`, `hw_b`)를 실행하고 `verify_render_pair(&hw_a, &hw_b, ..., mode: Some(CompareMode::HwDecodeExact), check_synthetic_cuts: true)`로 `wav_bytes_equal`, `raw_pcm_equal`, `decoded_video_framemd5_equal`, `decoded_audio_pcm_equal`, `meta_equal`, `cut_boundary_max_frame_diff == 0`, 금지 톤 `[1320.0, 1760.0]` 부재를 전수 검증한다.
    - 추가로 SW(`report.run_a`)와 HW(`hw_rep.run_a`) 사이에서 반드시 일치해야 하는 결정적 산출물(`wav_sha256`, `raw_pcm_sha256`, `decoded_audio_pcm_sha256`, `video_stream_meta` [해상도/색공간/FPS/450f/PTS 목록 해시], `audio_stream_meta`, `cut_boundaries` 0f 경계) 동등성을 단언하고, `hw_a.out_mp4`에 대해서도 Fill 9:16 상하단 픽셀(`r > 120`) 및 프레임 400 vs 240 한글 자막 흰 픽셀 증가(`> +150`)를 SW와 동일 루프로 검증한다.
  - **맥 1호기 정적 확인(빌드·테스트·렌더 미실행 → `PENDING_MAC2_REVERIFY` 유지)**: `git diff --check` 종료 코드 `0`, 소유 범위 외 수정 0건, 보호 파일 10종 SHA-256 불변 확인.

---

## 3. 맥 2호기 (Muse) 재실행 명령 및 기대 증거 (`PENDING_MAC2_REVERIFY`)

맥 2호기에서 `git archive` 동기화 사본(`/Volumes/montacut-vol/work/...`) 위에서 아래 순서대로 실행하십시오(모든 명령에 워치독/타임아웃 권장):

```bash
# 맥 2호기 사본 디렉토리 기준 (예: cd /Volumes/montacut-vol/work/u11a-<SHORT_SHA>)

# 1. 기존 회귀 게이트 전체 검증
npm ci --offline || npm ci
./scripts/test-all.sh

# 2. U11a Rust 핵심/미디어/데스크톱 단위·E2E 테스트
cargo test --manifest-path engine/Cargo.toml --offline -p montacut-core --test shorts_cases --test shorts_manual_mix_transform --test mv_normal_flow
cargo test --manifest-path engine/Cargo.toml --offline -p montacut-media subtitle_png
cargo test --manifest-path engine/Cargo.toml --offline -p montacut-media --test shorts_916_render_and_mix --test render_and_verify_dual
cargo test --manifest-path desktop/Cargo.toml --offline --lib u11_harness

# 3. Frontend 정적 검사 · 단위 테스트 · 웹 빌드 (desktop harness 자산 포함)
npm run check
npm test
npm run build:web

# 4. 데스크톱 release 빌드 (run_u11_evidence.mjs의 --desktop-bin 입력용)
cargo build --manifest-path desktop/Cargo.toml --offline --release --bin montacut_desktop

# 5. U11a 통합 자동 증거 하네스 (U11-A01~A08 종합 JSON 산출, --desktop-bin 명시)
node scripts/u11/run_u11_evidence.mjs \
  --out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u11 \
  --desktop-bin desktop/target/release/montacut_desktop \
  --watchdog-secs 900
```

### 기대 자동 증거 (`u11-evidence-report.json`, `U11-A01` ~ `U11-A08`)

| 항목 | 기대 검증 기준 |
| --- | --- |
| `U11-A01` | 9:16 `Fit`(`fit_top_bar_luma < 20`) vs `Fill 9:16`(`fill_top_bar_red > 120 && fill_bottom_bar_red > 120`) 픽셀 실측 통과 |
| `U11-A02` | 한글 3줄 PNG 자막 흰 픽셀 증가(`subtitle_white_pixels_with > subtitle_white_pixels_without + 150`) + `cargo-montacut-media-e2e` 내 4줄 이상/Safe Area 이탈 Pre-Render 차단 통과 |
| `U11-A03` | `master_wav_is_none == true`, Dialogue(`330Hz > 0.02`) + SFX(`1000Hz > 0.01`) + BGM(`165Hz > 0.01`) 합성 및 `VocalGuide`/`Embedded`(`1320/1760 Hz`) 무음(`clean == true`) |
| `U11-A04` | `LOCK-05` 4개 네거티브 전부 거부 + 별도 프로세스 Store Reopen(`S2->S1->S0->S1->S2`) + Undo/Redo 해시 라운드트립 일치 |
| `U11-A05` | `SwBitExact` Run A/B `1080×1920`, `nb_frames == 450`, `mp4_bytes_equal == true`, `wav_bytes_equal == true` |
| `U11-A06` | `HwDecodeExact` `1080×1920`, `nb_frames == 450`, `decoded_video_framemd5_equal == true`, `decoded_audio_pcm_equal == true` |
| `U11-A07` | Preview vs Output 컷 경계 0f 정합 (`sw_render.preview_vs_output.all_zero_frame_aligned == true && hw_render.preview_vs_output.all_zero_frame_aligned == true`) |
| `U11-A08` | 보호 9개 파일 + `shorts.project.json` SHA-256 변동 0 + `stagingAudit.source_hash_diff_count == 0` (`real_shorts_status: "MISSING_APPROVED_SHORTS_COPY"`) |

---

## 4. `PENDING_HUMAN_CHECK` & 이월 상태 (`OPEN-R14-3/6` 준수)

- **U11b 신규 사람 확인 (`S-01` ~ `S-05`, 모두 `PENDING_HUMAN_CHECK` 유지 — 자동화 대체·위장 금지)**:
  - `S-01`: 실제 낙원당구장 쇼츠 원본 1개 스튜디오 스테이징 및 9:16 리프레임 시각 구도 확인 (`MISSING_APPROVED_SHORTS_COPY` — 승인 사본 확보 후 U11b에서 진행)
  - `S-02`: 한글 자막 줄바꿈·Safe Area 여백·가독성·IME 입력 실감 확인
  - `S-03`: 대화/효과음/BGM 다중 트랙 믹싱 밸런스·페이드 청취 및 가이드 미노출 확인
  - `S-04`: 프리뷰 vs 실렌더 9:16 결과물(`SwBitExact`/`HwDecodeExact`) 컷 전환 0f 체감 동기 확인
  - `S-05`: `LOCK-05` 상대 타이밍 보호 규칙 체감 및 수동 Undo/Redo 복원 확인
- **선행 단위 이월 비차단 `PENDING_HUMAN_CHECK`**:
  - U07 `H-01` ~ `H-04`: `PENDING_HUMAN_CHECK`
  - U08b `M-01` ~ `M-05`: `PENDING_HUMAN_CHECK`
  - U09 `C-01` ~ `C-02`: `PENDING_HUMAN_CHECK`

---

## 5. `U10` / `U11b` 인계

- **U10 인계**: `ManualCommand::{SetClipTransform, SetClipAudioMix, AddSubtitle, DeleteSubtitle}`가 `montacut-core` 정본 커맨드·Diff·Store에 추가되었으므로 U10 어댑터 매핑 시 `command.rs`의 4종 variant를 참조할 것 (`engine/crates/montacut-cli`는 U11a에서 무수정 유지).
- **U11b 인계**: 실제 낙원당구장 승인 쇼츠 사본 매니페스트(`--manifest <path>`) 준비 시 `node scripts/u11/stage_shorts.mjs stage --manifest <path> --stage-dir <isolated_dir>`로 원본 SHA-256 불변 격리 사본을 생성한 뒤 실창 사람 검수(`S-01`~`S-05`) 및 `HumanCheckDrawer` `U11b` 내보내기를 수행한다.
