# Montacut DEV-U11a 완료 보고 (세로 9:16 쇼츠 수동 편집 경로 · 자동 증거 · 스테이징)

- 작성일: 2026-12-16 KST
- 작업 머신: 맥 1호기 (코드 작성·정적 확인·로컬 커밋 전용; 테스트·빌드·FFmpeg 렌더는 맥 2호기 `PENDING_MAC2_REVERIFY`)
- 기준 커밋(작업 전): `5925e4a60b6911b0379df5bfd446c7cb268628f9` (`HEAD`, 원격 0개)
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

---

## 3. 맥 2호기 (Muse) 실행 명령 및 기대 증거 (`PENDING_MAC2_REVERIFY`)

맥 2호기에서 정본 동기화 후 아래 순서대로 실행하십시오(모든 명령에 워치독/타임아웃 권장):

```bash
cd /Volumes/HDD1/AI-Software-Factory/projects/montacut

# 1. 기존 회귀 게이트 전체 검증
./scripts/test-all.sh

# 2. U11a Rust 핵심/미디어/데스크톱 단위·E2E 테스트
cargo test --manifest-path engine/Cargo.toml -p montacut-core --test shorts_cases --test shorts_manual_mix_transform --test mv_normal_flow
cargo test --manifest-path engine/Cargo.toml -p montacut-media subtitle_png
cargo test --manifest-path engine/Cargo.toml -p montacut-media --test shorts_916_render_and_mix --test render_and_verify_dual
cargo test --manifest-path desktop/Cargo.toml --lib u11_harness

# 3. Frontend 정적 검사 · 단위 테스트 · 웹 빌드 (desktop harness 자산 포함)
npm run check
npm test
npm run build:web

# 4. 데스크톱 headless U11 E2E 직접 실행 (또는 step 5 오케스트레이터가 자동 빌드/실행)
cargo build --manifest-path desktop/Cargo.toml --release --bin montacut_desktop
desktop/target/release/montacut_desktop \
  --headless-u11 \
  --autorun u11_shorts_e2e \
  --cache-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u11/cache \
  --media-root /Volumes/montacut-vol/cache/montacut-runtime-cache/u11/work \
  --out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u11/headless

# 5. U11a 통합 자동 증거 하네스 (U11-A01~A08 종합 JSON 산출)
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
