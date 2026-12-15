# Montacut DEV-U05 완료 보고 (`U05-DONE`)

- 실행 정본: `design-collab/DEV-U05-SPEC-NEON.md` (§0 FFmpeg 9.0.2 실측·쟁점 7 판정 `SwBitExact` + `HwDecodeExact` 이중 비교 모드, §7 `OPEN-R10-1~6` Neon 기본안 전수 채택)
- 보완 정본: `design-collab/DEV-U05-SPEC-ASTRA.md` (Neon 침묵 지점에 대한 보완 기준 적용; 충돌 시 Neon 우선)
- 작업 형태: 단일 U05 완주 (인제스트·VFR·프록시·파형·실파일 재연결 → `RenderRecipe`/`RenderPlan`·사전 차단 게이트·로컬 이중 렌더·§3 대조표 순차 완결, 신규 외부 크레이트 0)

---

## 1. 기준 커밋과 환경

| 항목 | 실측 값 |
|---|---|
| U04 기준 커밋 (`HEAD`) | `dc954c34e4ada2ddba76bee0981416c33464a1a1` (`dc954c3`) |
| U05 로컬 커밋 | 이 문서(`docs/U05-DONE.md`)가 포함되는 `main` 단일 로컬 커밋 (원격 추가·push 없음; 확정 커밋 해시는 커밋 직후 `design-collab/DEV-U05-DONE.md`에 병기) |
| Git 원격 수 (`git remote \| wc -l`) | `0` |
| OS / 커널 / 아키텍처 | `Darwin Homeui-MacStudio.local 25.4.0` (`RELEASE_ARM64_T6041 arm64`), `Apple M4 Max`, `16` cores, `68719476736` bytes (`64 GiB`) |
| Rust 도구 | `rustc 1.93.1 (01f6ddf75 2026-02-11)`, `cargo 1.93.1 (083ac5135 2025-12-15)` |
| Node / npm | Node `v26.8.1`, npm `11.19.0` |
| FFmpeg / ffprobe | `ffmpeg version 9.0.2`, `ffprobe version 9.0.2` (Homebrew `/opt/homebrew/Cellar/ffmpeg/9.0.2`, Apple clang `21.0.0`, `--enable-libx264 --enable-videotoolbox --enable-audiotoolbox --enable-neon`; `drawtext`/`subtitles`/`ass` 필터 부재 실측 반영) |
| `CARGO_TARGET_DIR` | `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target` (`1.8G`, 레포 내부 `engine/target` 미존재) |
| U05 런타임/로그/캐시 루트 | `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u05/` (`618M`) |
| 무변경 보호 파일 SHA-256 (`shasum -a 256`) | `project.yaml`: `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699`<br>`scaffold.lock.json`: `2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad`<br>`scripts/test-all.sh`: `73ac477883c34bb4d57653f265917f0334bdfcb54e8ed9307a8609821d686488` |
| 보호 경로 `git diff --name-only` | `engine/crates/montacut-ir/`, `engine/crates/montacut-core/`, `engine/crates/montacut-bench/`, `src/`, `fixtures/synthetic/`, `scripts/`, `project.yaml`, `scaffold.lock.json`, `package*.json` 전부 `0`줄 변경 |

---

## 2. 변경 경로와 의존성

### 2.1 수정 파일 (제품 기존 경로)
- `engine/Cargo.toml` (15줄): 워크스페이스 `members`에 `"crates/montacut-media"` 추가
- `engine/Cargo.lock`: 오프라인 Cargo 해결 결과 로컬 크레이트 `montacut-media` 1건(`+name = "montacut-media"`) 및 `montacut-cli` → `montacut-media` 링크만 반영 (**신규 외부 크레이트 0건**, `--offline` 전 명령 통과)
- `engine/crates/montacut-cli/Cargo.toml` (14줄): `montacut-media = { path = "../montacut-media" }` 및 dev-dependency `montacut-media` 추가
- `engine/crates/montacut-cli/src/main.rs` (74줄): 무인자 실행 시 기존 배너 `montacut-cli 0.1.0 (ir 0.1.0)` 유지, `ingest`·`relink`·`render`·`verify-render` 4개 서브커맨드 및 `--help` 분기 추가 (`diff`/`validate`/`inspect`/`store` 그대로 보존)

### 2.2 신규 추가 파일
- `engine/crates/montacut-media/Cargo.toml` (13줄): 기존 워크스페이스 의존성만 사용 (`montacut-ir`, `montacut-core`, `serde`, `serde_json`, `sha2`)
- `engine/crates/montacut-media/src/` (9개 모듈, 총 `3,892`줄 + `Cargo.toml`):
  - `lib.rs` (329줄): `MediaError`, 경로 안전 해석/순회 차단(`resolve_safe_media_path`, `validate_rel_path_syntax`), PID+원자 카운터 기반 안전 임시 경로(`unique_tmp_path`, `atomic_write_bytes`, `commit_temp_file`), 서브프로세스 실행 및 도구 버전 검출(`run_tool`, `detect_tool_versions`)
  - `vfr.rs` (330줄): `ffprobe -show_packets` B프레임 PTS 재정렬·단조성/역행/중복/`N/A` 차단(`parse_packet_pts_json`, `inspect_video_vfr`), VFR↔CFR `i128` 유리수 `upper_bound - 1` 양방향 매핑(`source_pts_for_frame`, `frame_index_for_cfr_time`)
  - `probe.rs` (503줄): 64 KiB 스트리밍 `sha256` (`hash_file_streaming`), `attached_pic == 0` 필터링 기반 `ffprobe` 메타 추출(`probe_media_file`), 매니페스트 기반 실미디어 인제스트·`stream_timebase` 원값 기록(`ingest_manifest`, `probe_to_media_asset`)
  - `proxy.rs` (529줄): 최대 가로 `640px`·짝수 치수·`-bf 0 -g 15 -crf 23` CFR H.264 프록시 & `proxy_map.json` 사이드카(`generate_proxy`), 48kHz 2ch `s16le` 스트리밍 다중 LOD `[256, 1024, 4096]` `(min,max,rms)` 6B 바이너리 `.wfpeaks` + `.wfindex.json` + 공개 로더 `load_waveform_lod`
  - `relink_fs.rs` (198줄): `montacut-core` `VirtualMediaFile`/`RelinkCandidate`/`relink_asset` 실파일 어댑터(`scan_project_media_on_disk`, `probe_relink_candidate`, `relink_asset_from_disk`)
  - `recipe.rs` (674줄): IR `RenderRecipe` + `canon::recipe_hash` 및 비-IR 보조 계획 `RenderPlan`(`CompareMode::{SwBitExact, HwDecodeExact}`, `RenderProfile::{SwStrict1, HwDecode1}`) 구성·사전 차단 게이트(`check_pre_render_gate`, `build_render_plan`)
  - `render.rs` (546줄): `-filter_complex` 그래프 컴파일(`compile_scripts`), `SOURCE_CHANGED` 전후 재해시 가드, WAV 선렌더 후 AAC 패스스루 MP4 이중 출력(`render_project_local`, `replay_recipe_local`), 차단 시 출력 파일 0바이트/미생성 보장
  - `verify.rs` (647줄): `VerifyRenderConfig` / `VerifyRenderReport` §3 이중 대조 검증기 (`mp4`/`wav`/`raw_pcm`/디코드 `framemd5`/디코드 오디오 PCM 해시, 스트림 메타·`pts_list_sha256`, `master_pcm_max_abs_diff`, 컷 경계 픽셀 diff, L/R 비소멸 Goertzel 금지음 탐지)
  - `synthetic.rs` (525줄): `drawtext` 없이 `color` + `testsrc2` `overlay=16:16` + `sine` 조합 `lavfi` 결정적 합성기 (`DirFileLock` 병렬 생성 잠금 포함; MV V2 / Shorts / VFR 69f / 24fps 불일치 시편)
- `engine/crates/montacut-media/tests/` (4개 통합 테스트 + 공용 헬퍼 1개, 총 `2,105`줄):
  - `common/mod.rs` (68줄), `synthetic_ingest_proxy_waveform.rs` (395줄), `relink_and_gates.rs` (516줄), `render_and_verify_dual.rs` (268줄), `htp_46cuts_readonly.rs` (858줄)
- `engine/crates/montacut-cli/src/cli_media.rs` (568줄), `engine/crates/montacut-cli/tests/cli_media_e2e.rs` (342줄)
- `docs/U05-DONE.md` (본 문서)

---

## 3. 명령별 종료 코드와 테스트 건수 표

원시 로그 및 리포트 JSON은 `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u05/logs/`에 보존했다.

| 순서 | 실행 명령 | Exit Code | 통과 / 실패 / 스킵 | 원시 로그 / 출력 |
|---|---|---|---|---|
| 1 | `(cd engine && cargo fmt --all -- --check)` | `0` | 포맷 검사 통과 | `01_fmt.log` |
| 2 | `(cd engine && cargo clippy --offline --workspace --all-targets -- -D warnings)` | `0` | 경고 0건 (5개 크레이트 전 타겟) | `02_clippy.log` |
| 3 | `(cd engine && cargo test --offline -p montacut-ir)` | `0` | `51 passed / 0 failed / 0 ignored` | `03_ir.log` |
| 4 | `(cd engine && cargo test --offline -p montacut-core)` | `0` | `14 passed / 0 failed / 0 ignored` | `04_core.log` |
| 5 | `(cd engine && cargo test --offline -p montacut-media --test synthetic_ingest_proxy_waveform -- --nocapture)` | `0` | `2 passed / 0 failed / 0 ignored` (`35.44s`) | `05_syn_ingest.log` |
| 6 | `(cd engine && cargo test --offline -p montacut-media --test relink_and_gates -- --nocapture)` | `0` | `3 passed / 0 failed / 0 ignored` (`68.57s`) | `06_relink_gates.log` |
| 7 | `(cd engine && cargo test --offline -p montacut-media --test render_and_verify_dual -- --nocapture)` | `0` | `2 passed / 0 failed / 0 ignored` (`53.37s`) | `07_dual_render.log`, `test_mv_v2_{sw,hw}_report.json`, `test_shorts_sw_report.json` |
| 8 | `(cd engine && cargo test --offline -p montacut-media --test htp_46cuts_readonly -- --nocapture)` | `0` | `1 passed / 0 failed / 0 ignored` (`224.14s`) | `08_htp_46cuts.log`, `test_htp_{sw,hw}_report.json` |
| 9 | `(cd engine && cargo test --offline -p montacut-cli -- --nocapture)` | `0` | `4 passed / 0 failed / 0 ignored` (`cli_media_e2e` `105.11s` 포함) | `09_cli.log` |
| 10 | `(cd engine && cargo test --offline --workspace)` | `0` | `85 passed / 0 failed / 0 ignored` (`ir 51 + core 14 + media 14 [unit 6 + int 8] + cli 4 + bench 2`) | `10_workspace.log` |
| 11 | `(cd engine && cargo build --offline --release -p montacut-cli)` | `0` | 릴리스 바이너리 빌드 (`33.23s`) + 실CLI MV V2/HTP SW·HW & `--replay-recipe` | `11_release_build.log`, `cli_mv_v2_{sw,hw}_report.json`, `cli_htp_{sw,hw}_report.json`, `cli_mv_replay.json` |
| 12 | `./scripts/test-all.sh` | `0` | `svelte-check 0 err/0 warn` + Vitest `13 passed` (`2 files`) + Vite `114 modules` + Cargo `85 passed` (`ALL CHECKS PASSED`) | `12_test_all.log` |
| 13 | `diff -u htp_originals_before.sha256 htp_originals_after.sha256` & `git diff --check` | `0` | 51개 원본 SHA-256 변동 0건, 공백/마커 0건, `test ! -d engine/target` 통과 | `htp_originals_{before,after}.sha256` |

---

## 4. 합성 소재(`lavfi`) & VFR PTS 맵 검증표

출력 로그(`05_syn_ingest.log`):
- `SYN_INGEST_PROXY_WAVEFORM: MV + 쇼츠 + VFR 인제스트·캐시 멱등성 PASS`
- `VFR_PTS_MAP: is_vfr=true, 단조 PTS, 프록시/렌더 프레임 대응 일치 PASS`

| 시편 / 테스트 케이스 | 생성/검증 대상 | 실측 결과 |
|---|---|---|
| MV 합성 16소스 (`mv.spec.json`: 영상 13 + 오디오 3) | `ffprobe` 메타·스트리밍 SHA-256·CFR 프록시(`<=640px`, `-bf 0 -g 15`) + `.wfpeaks` 다중 LOD `[256, 1024, 4096]` | 전원 인제스트·해시 일치·2차 재호출 캐시 100% 멱등 (`u05/proxies` 65 MP4/JSON, `u05/waveforms` 70 `.wfpeaks`/JSON 누적 풀 포함) |
| Shorts 합성 (`shorts.spec.json`: 1080×1920, 450f) | 세로 `1080×1920` 소스 → `360×640` 짝수 프록시 + 오디오 파형 생성·재호출 멱등성 | 짝수 치수 보존·프록시/파형 2차 캐시 적중 PASS |
| VFR 3구간 혼합 시편 (`69` frames: 15fps+30fps+24fps) | `inspect_video_vfr`(`is_vfr=true`, `nb_frames=69`, 엄격 단조 PTS) → 프록시(30fps CFR `floor`/`upper_bound - 1` `proxy_map.json`) + `render_project_local` CFR 30fps `90`f 출력 | 90프레임 매핑 100% 일치·B프레임 패킷 PTS 재정렬 통과·중복 PTS 입력 거부(`MediaError::PtsInvalid`) 단위 테스트 통과 |
| 파형 경계/역위상 단위 (`waveform_remainder_tail_and_out_of_phase_stereo_t07`) | 잔여 샘플 513 (`[256, 256, 1]`) & L/R 역위상 사인파 | 마지막 불완전 빈 보존 & L/R 독립 절대 피크/RMS 비소멸(`max_abs > 0`, `rms > 0`) PASS |

---

## 5. 승인 사본 `Hold That Pose` 46컷 검증표

출력 로그(`08_htp_46cuts.log`):
`HTP_46CUTS_RO: cuts=46/46, frames=720, master_pcm_max_abs_diff=0, originals_sha256_diff=0 PASS`

| 항목 | 실측 값 |
|---|---|
| 원본 51파일 감사 | `S1_C09..16` (8) + `S2_C09..16` (8) + `D1_C09..16` (8) + `D2_C09..16` (8) + `D3_C09..16` (8) + `DR1_C09..16` (6, C16/09..15 포함 6종) = **46컷** + 오디오 `3`종 (`original_30s.wav`, `vocal_30s.wav`, `mr_30s.wav`) + `quarantine_ref` `2`종 = **총 51개 원본 파일** 전후 SHA-256 `0`건 변동 (`diff -u` exit `0`) |
| 스테이징 & 권한 | 외장 캐시 `u05/htp-approved-copy/`로 사본 복사 후 전 파일 `chmod 444` (`-r--r--r--`) 잠금 |
| 46컷 전수 인제스트 | 46개 영상(`1344×768`, `stream_timebase=12288`, 24fps) + `original_30s.wav`(`48kHz 2ch`) + 격리 2종(`PoolStatus::UnusableQuarantined` / `ReferenceIsolated`) 인제스트 완료; 46컷 프록시/파형 생성 완료 |
| 대표 7컷(30초 `720f` @ `24fps`) 타임라인 | `htp_s1_c10 [0,64)` → `htp_d1_c11 [64,173)` → `htp_dr1_c12 [173,299)` → `htp_s2_c13 [299,432)` → `htp_d2_c14 [432,530)` → `htp_d3_c15 [530,650)` → `htp_s1_c16 [650,720)` (`1440000` samples `original_30s.wav`) |
| HTP 음향/불량 게이트 | `htp_unusable_raw` 투입 → `UnusableOrIsolated` 차단(출력 미생성), `htp_blind_ref` 투입 → `UnusableOrIsolated` 차단, `clp_1.audio_link.muted = false` → `GuideAudioLeak` 차단 |
| HTP 마스터 WAV 차이 | `SwBitExact`·`HwDecodeExact` 모두 `master_pcm_max_abs_diff == 0`, 컷 경계 6지점 모두 `frame_diff_at_boundary == 0` |

---

## 6. 실파일 누락·변조·오재연결 거부 4종·복구 & 사전 차단 게이트 결과표

출력 로그(`06_relink_gates.log`):
`RELINK_AND_GATES: offline/tamper=BLOCKED, wrong_relink=4/4 REJECTED, valid_relink+reopen+render=PASS, forbidden_audio=3/3 BLOCKED, unusable_isolated=2/2 BLOCKED`

| 검증 그룹 | 세부 시나리오 | 기대/실측 결과 |
|---|---|---|
| 실파일 누락 & 1바이트 변조 차단 | 샌드박스 미디어 루트에서 `ast_end_L.mp4` 삭제(`AssetStatus::Offline`) / `ast_conn_B.mp4` 끝부분 1바이트 반전(`AssetStatus::HashMismatch`) 후 `render_project_local` & `montacut-cli render` 실행 | 누락·변조 각각 `AssetOffline` 계열 사전 차단 + 출력 `.mp4`/`.wav` 파일 미생성(0건) |
| 오재연결 거부 4종 (`relink_asset_from_disk`) | ① 잘못된 SHA-256 바이트(`HashMismatch`), ② 오디오 WAV를 영상 자산에 연결(`MediaKindMismatch`), ③ 24fps(`tb=12288`) 파일을 30fps(`tb=15360`) 자산에 연결(`TimebaseMismatch`), ④ 짧은 58f 영상을 65f 자산에 연결(`DurationInsufficient`) | **4/4 Fail-Closed 거부** + `ProjectStore` 상태·타임라인·`LockTable`·`CPS`·4종 해시 불변 |
| 정재연결 복구·저장·재열기·렌더 | 정상 파일 복구 경로로 `relink_asset_from_disk` 커밋 → 새 프로세스(`montacut-cli`) `ProjectStore::open` 재열기 → `SwBitExact` 렌더 | `Online` 복구 + 재연결 후 `render` 2회 바이트/프레임 100% PASS |
| 금지음 차단 게이트 3종 (`gate_blocks_3_forbidden_audio_cases`) | ① `trk_a_vocal_guide.export_enabled = true`, ② `trk_a_mr_guide.export_enabled = true`, ③ 영상 클립 `clp_intro_I.audio_link.muted = false` | **3/3 `ConflictCode::GuideAudioLeak` 사전 차단** + 출력 파일 미생성 |
| 불량/격리 소스 차단 게이트 2종 (`gate_blocks_2_unusable_and_isolated_cases`) | ① `PoolStatus::UnusableQuarantined` (`ast_bad_take`) 활성 클립 투입, ② `PoolStatus::ReferenceIsolated` (`ast_ref_final`) 활성 클립 투입 | **2/2 `ConflictCode::UnusableOrIsolated` 사전 차단** + 출력 파일 미생성 |

---

## 7. 두 출력의 §3 대조표 (`SwBitExact` vs `HwDecodeExact` & `--replay-recipe`)

원시 리포트: `cli_mv_v2_{sw,hw}_report.json`, `cli_htp_{sw,hw}_report.json`, `test_shorts_sw_report.json`, `cli_mv_replay.json`

| 대상 / 모드 | `mp4_sha256` (Run A / Run B / Equal) | `wav_sha256` (Equal) | `decoded_video_framemd5_sha256` (Equal) | `decoded_audio_pcm_sha256` (Equal) | 메타 & 컷 경계 & 마스터 PCM | 금지음 (`1760/880/440Hz` 또는 `1320Hz`) | 종합 |
|---|---|---|---|---|---|---|---|
| **MV V2 (30fps, 900f)** · `SwBitExact` | `17c823ea...8f7d3` / 동일 / **`true`** | `1cab590b...4122a` (**`true`**) | `2fe1fc5a...4e236e` (**`true`**) | `c63f9ac9...2a3a9d` (**`true`**) | `1344×768 bt709`, `nb_frames=900`, 6경계 `max_frame_diff=0`, `master_pcm_max_abs_diff=0` | `clean: true` (WAV max ratio `<=1.02e-15`, MP4 `<=2.63e-6`) | **PASS** |
| **MV V2 `--replay-recipe`** (`SwBitExact`) | `17c823ea...8f7d3` (**원본 Run A와 바이트 동일**) | `1cab590b...4122a` (**동일**) | — | — | `recipe_hash=sha256:28fba17afd240df1506de961454c3c4dd14525fafe7b07a9772727bf4357275a` 재현 | — | **PASS** |
| **MV V2 (30fps, 900f)** · `HwDecodeExact` | `a191a2d9...9d55a` / `aa759239...dc284` / **`false`** (양쪽 해시 상시 기록) | `1cab590b...4122a` (**`true`**) | `c33b948e...b74b8` (**`true`**) | `c63f9ac9...2a3a9d` (**`true`**) | `1344×768 bt709`, `nb_frames=900`, 6경계 `max_frame_diff=0`, `master_pcm_max_abs_diff=0` | `clean: true` | **PASS** |
| **Shorts V0 (30fps, 450f, 다중 트랙 `amix`)** · `SwBitExact` | `35e5eb57...09682` / 동일 / **`true`** | `b3706c99...70425` (**`true`**) | `76899d58...8bca5` (**`true`**) | `eb7d9174...4cdb` (**`true`**) | `1080×1920 bt709`, `nb_frames=450`, 3경계 `max_frame_diff=0`, `peak_abs=5794`, clipped `0` | `1320Hz` `clean: true` (WAV `2.51e-16`) | **PASS** |
| **HTP 46컷 (24fps, 720f)** · `SwBitExact` | `a5f3686d...dd5e4` / 동일 / **`true`** | `bec63167...7094d` (**`true`**) | `5b1d07f5...9c840` (**`true`**) | `dff33cb6...6410f` (**`true`**) | `1344×768 bt709`, `nb_frames=720`, 6경계 `max_frame_diff=0`, `master_pcm_max_abs_diff=0` (`recipe_hash=sha256:ccfd8a70...9e604`) | 해당 없음 (`[]`) | **PASS** |
| **HTP 46컷 (24fps, 720f)** · `HwDecodeExact` | `819ccfa5...ab9bc` / `86e69a6e...ef34a` / **`false`** (양쪽 해시 상시 기록) | `bec63167...7094d` (**`true`**) | `d51c6204...7ca838` (**`true`**) | `dff33cb6...6410f` (**`true`**) | `1344×768 bt709`, `nb_frames=720`, 6경계 `max_frame_diff=0`, `master_pcm_max_abs_diff=0` | 해당 없음 (`[]`) | **PASS** |

---

## 8. 미합의 쟁점 채택 결과 (`OPEN-R10-1..6`) 및 Neon vs Astra 충돌/실측 제약 보고

### 8.1 `OPEN-R10-1..6` 채택 및 Neon vs Astra 충돌·보완 해소 (Muse 채택 정본 기준)

| ID / 항목 | 채택 결과 (Neon 정본 우선) | Neon vs Astra 충돌 지점 및 보완 내역 |
|---|---|---|
| `OPEN-R10-1` (크레이트 분리) | **신규 5번째 크레이트 `engine/crates/montacut-media`** 신설 (`montacut-ir`/`montacut-core` 순수 무-FFmpeg 격리 유지, 외부 크레이트 0) | 양측 대체로 일치; IR `RenderRecipe` 스키마(`deny_unknown_fields`)를 건드리지 않고 별도 비-IR `RenderPlan`을 둔 점은 Astra 보완안과 합치 |
| `OPEN-R10-2` (쟁점 7 HW/SW 비교 모드) | **`SwBitExact` + `HwDecodeExact` 이중 모드 + MP4·WAV 상시 이중 출력 + 양쪽 파일 해시 & 디코드 `framemd5`/PCM 해시 상시 기록** | **충돌 지점**: Astra는 `SW-STRICT-1` 필수 / `HW-DECODE-1` 선택(`§0` 예외 한정)을 제안했으나, Muse 채택에 따라 두 모드를 동등한 정규 검증 표면으로 구현·검증. 실제 M4 Max에서도 `h264_videotoolbox` Run A/B MP4 바이트가 다름(`mp4_bytes_equal: false`)과 디코드 `framemd5` 완전 일치(`true`)를 재입증 |
| `OPEN-R10-3` (프록시 & 파형 포맷) | 프록시 `<=640px` 짝수 CFR H.264(`-bf 0 -g 15 -crf 23`, `proxy_map.json`) + 파형 48kHz 2ch `s16le` 다중 LOD `[256, 1024, 4096]` `(min,max,rms)` 6B `.wfpeaks` + `.wfindex.json` | **충돌 지점**: Astra의 `960px` all-I P1 프록시·`u128` 제곱합 W1 대신 Neon §7 기본안 채택 |
| `OPEN-R10-4` (`stream_timebase` 규약) | `ffprobe` 주 스트림 `time_base` 분모 원값 기록(HTP `12288`, MV `15360`, WAV `48000`) | **충돌 지점**: Astra는 CFR 명목 fps(`24`/`30`)와 원본 `a/b` 분리 기록을 선호했으나 `ingest`/`relink_fs` 양쪽에서 Neon 원값 분모 규약을 일관 적용 |
| `OPEN-R10-5` (HTP 46컷 스테이징) | 외장 캐시 `u05/htp-approved-copy/` 사본 복사 + `chmod 444` 읽기 전용 잠금 + 원본 51파일 전후 SHA-256 감사 | **충돌 지점**: Astra의 원 경로 직접 읽기 대신 복사+`chmod 444` 채택으로 원본 오염 원천 차단 |
| `OPEN-R10-6` (단일 U05 완주) | **추가 U번호 분할 없이 단일 U05 완주** (`U05a`/`U05b`는 내부 진행 단계로 흡수) | Muse 최종 결정 반영 완료 |
| Astra 보완 적용 지점 | CLI 서브커맨드는 `ingest`/`relink`/`render`/`verify-render`를 유지하되, 내부적으로 `RenderPlan`(비-IR 실행 계획), `SOURCE_CHANGED` 전후 재해시 가드, 64 KiB 스트리밍 `BufReader` 해시, L/R 비소멸 파형·Goertzel 검사를 보완 수용 | — |

### 8.2 FFmpeg 9.0.2 실측 제약 (`drawtext` / `subtitles` / `ass` 부재)
- Homebrew `ffmpeg 9.0.2` 빌드에 `libfreetype`/`libass`가 없어 `drawtext`, `subtitles`, `ass` 필터가 존재하지 않으며, `-filter_complex_script` 역시 본 바이너리에서 미지원(`Unrecognized option 'filter_complex_script'`)임을 실측했다.
- 대응: U05 합성 소재 생성은 `color` + `testsrc2` `overlay=16:16` + `sine` 조합으로만 구성했고, 46컷 그래프까지 인라인 `-filter_complex`로 일관 컴파일했다. 한글 자막 버닝(`drawtext`/`ass`)은 U11 단계에서 사전 래스터 RGBA PNG 오버레이(`overlay`) 또는 `mov_text`/별도 빌드 전략으로 처리하도록 인계한다.

---

## 9. U06 / U11 인계 목록

1. **U06 (재생/UI 표면 성능 스파이크) 인계**:
   - `montacut-media::proxy::generate_proxy`가 생성한 `<=640px` CFR 키프레임(`-g 15 -bf 0`) MP4와 `proxy_map.json`
   - `montacut-media::proxy::load_waveform_lod(wfpeaks_path, index, lod)` 다중 LOD `[256, 1024, 4096]` 바이너리 로더
   - 합성 65개 프록시 & 70개 파형 풀 및 `u05/htp-approved-copy/` 메타(`htp_project.json`)는 외장 캐시에 보존
2. **U07 / U08 (실창 편집기 & 로컬 내보내기/재연결 UI) 인계**:
   - `montacut-media::{ingest_manifest, relink_asset_from_disk, check_pre_render_gate, render_project_local, replay_recipe_local, verify_render_pair}`
   - `montacut-cli` 4종 신규 서브커맨드 (`ingest`, `relink`, `render`, `verify-render`) JSON 출력 계약
3. **U11 (쇼츠 한글 자막 & 맹검 후속) 인계**:
   - `RenderRecipe.fonts` / `RenderPlan.has_unrendered_subtitles` 가드는 유지하되, FFmpeg 9.0.2 `libfreetype`/`libass` 부재 환경에 맞춰 사전 래스터 PNG 오버레이 필터 노드 삽입 경로를 U11에서 구현한다.
