# Montacut U06 완료 보고 (`docs/U06-DONE.md`)

작성일: 2026-12-15 KST

## 1. 기준·종료 상태 및 환경 실측

- **기준 커밋 SHA**: `d71c54810df8443b3e9e064f8fe20d6ff31f3485` (`M2 U05`)
- **원격 저장소 수**: `0` (`git remote | wc -l == 0`, 원격 추가/push 미실행)
- **`engine/target`**: 미존재 (`test ! -d engine/target` 통과)
- **보호 파일 SHA-256**:
  - `project.yaml`: `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699`
  - `scaffold.lock.json`: `2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad`
  - `scripts/test-all.sh`: `73ac477883c34bb4d57653f265917f0334bdfcb54e8ed9307a8609821d686488`
- **기준기·디스플레이·툴체인 실측 (PII 0)**:
  - 하드웨어/OS: `Mac16,9`, `macOS 26.4.1 (25E253)`, `Darwin 25.4.0 arm64`, CPU `16코어(12P+4E)`, GPU `40코어`, `Metal 4`, RAM `64 GiB`
  - 디스플레이: Display 1 `V28UE` (`5120x2880`, 논리 `2560x1440`, `60Hz`, `2x`, `main_display=true`) + Display 2 `LG QHD` (`2560x1440`, 논리 `2560x1440`, `75Hz`, `1x`, `main_display=false`)
    - 주: 자동 실행 시 Display 1이 macOS `occlusionState = 8192`(비가시)로 WebKit `requestAnimationFrame`이 정지(0fps)하는 현상을 진단했고, `u06_host.rs`가 활성(`occlusionState & 2 != 0`) 모니터(`LG QHD`)에 자동 배치해 4조합 계측을 완료했다.
  - 툴체인: `rustc 1.93.1`, `cargo 1.93.1`, `Node v26.8.1`, `npm 11.19.0`, `ffmpeg 9.0.2`, `ffprobe 9.0.2`, `cargo-tauri 2.12.4`
  - 상세 프로필: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u06/env/machine_profile.json`

## 2. 변경 경로 · 의존성 격리

- **보호 경로 `git diff`**: **0줄** (`engine/`, `src/`, `fixtures/`, `project.yaml`, `scaffold.lock.json`, `package.json`, `package-lock.json`, `scripts/test-all.sh` 일체 무변경)
- **수정/추가된 추적 대상 경로**:
  - `.gitignore` (스파이크 임시 산출물 예외 규칙 유지)
  - `spike/u06-surface/` (독립 Rust Cargo 워크스페이스 + 독립 Svelte 5 / Vite 번들)
    - Rust 호스트: `spike/u06-surface/host/src/{lib.rs, prepare.rs, decoder.rs, overlay.rs, metal_preview.rs, audio_out.rs, server.rs, analyze.rs}` 및 바이너리 `bin/{u06_prepare.rs, u06_host.rs, u06_analyze.rs}`
    - Web UI / 러너: `spike/u06-surface/index.html`, `tsconfig.spike.json`, `vite.spike.config.ts`, `web/{main.ts, AppSpike.svelte}`, `web/components/{EmbeddedViewer.svelte, DetachedController.svelte, TimelineCanvas.svelte, TimelineDom.svelte, ConflictModalAndIme.svelte}`, `web/lib/{types.ts, telemetry.ts, engineClient.ts, scenarioRunner.ts}`
  - `docs/ADR-05-SURFACE-SELECTION.md`
  - `docs/U06-DONE.md`
- **외장 런타임 캐시**: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u06/` (Cargo 타겟: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target`)

## 3. 명령별 종료 코드 · 실행 시간 · 원시 로그 경로 표

모든 `u06_host` 실행에는 내부 워치독(`--watchdog-secs 1200 --stall-secs 90`)과 외부 Python 포그라운드 타임아웃(`timeout=1260s`)을 이중 적용했다.

| 단계 / 명령 | 종료 코드 | 소요 시간 | 원시 로그 / 산출물 경로 |
|---|---|---|---|
| `npx tsc --noEmit -p spike/u06-surface/tsconfig.spike.json` + `svelte-check` + `vite build` | `0` | ~5s | `$MONTACUT_U06_CACHE/dist-spike/` (이월 및 최종 재검증) |
| `u06_prepare --seed 20261215` (이전 워커 산출 입력 무결성 확인) | `0` | — | `$MONTACUT_U06_CACHE/inputs/playback_manifest.json` |
| `cargo fmt --all -- --check` + `clippy --offline --all-targets -- -D warnings` + `cargo test --offline` (5 passed) + `cargo build --offline --release` | `0` | 4m56s (최종) | `$MONTACUT_U06_CACHE/logs/00_cargo_meta.json` |
| Baseline `u06_host --combo S1-EC --surface embedded --timeline canvas --autorun all --cold-runs 1 --warm-runs 3` | `0` | 11m48s | `$MONTACUT_U06_CACHE/logs/02_run_S1-EC.log` |
| Baseline `u06_host --combo S2-EM --surface embedded --timeline dom --autorun all --cold-runs 1 --warm-runs 3` | `0` | 11m43s | `$MONTACUT_U06_CACHE/logs/02_run_S2-EM.log` |
| Baseline `u06_host --combo S3-DC --surface detached --timeline canvas --autorun all --cold-runs 1 --warm-runs 3` | `0` | 11m56s | `$MONTACUT_U06_CACHE/logs/02_run_S3-DC.log` |
| Baseline `u06_host --combo S4-DM --surface detached --timeline dom --autorun all --cold-runs 1 --warm-runs 3` | `0` | 11m57s | `$MONTACUT_U06_CACHE/logs/02_run_S4-DM.log` |
| Baseline `u06_analyze` | `0` | ~18s | `$MONTACUT_U06_CACHE/logs/03_analyze.log`, `summary/baseline/matrix_comparison.json` |
| Retest 1 `u06_host --combo S4-DM` (프리워밍 + CoreAudio 클럭 연동) | `0` | 12m05s | `$MONTACUT_U06_CACHE/logs/04_retest_S4-DM.log`, `summary/retest1/` |
| Retest 2 `u06_host --combo S4-DM` (+ JSONL 루프 종료 일괄 flush) | `0` | 12m01s | `$MONTACUT_U06_CACHE/logs/06_retest2_S4-DM.log`, `summary/retest2/` |
| Retest 2 `u06_analyze` | `0` | ~17s | `$MONTACUT_U06_CACHE/logs/07_analyze_retest2.log`, `summary/matrix_comparison.json` |
| `./scripts/test-all.sh` + 무회귀 확인 | `0` | 최종 단계 확인 | 커밋 직전 최종 검증 실행 (`test-all.sh` 통과) |

## 4. 공통 입력 패키지 SHA-256 및 U05 캐시 무변경

- `playback_manifest.json`: `42e2c7b40173b38101c37d7f7381d6e780e51318c9cfda5c275137a4fbf5a668` (정규 매니페스트 해시: `sha256:c4b71bfee16b82dda58430080396c57ddb48e0ce54d8b48e67bfd85ca2e762f4`)
- `pool500_catalog.json` (`pool500 = 500`): `c7c5cf0a2a095ada41aa7e09102e6281d179dc919a7a135316f5fe2155e4357c`
- `tl400.project.json` (`tl400 = 400 cuts / 24,032f`): `0a33e62e84a2021d981610f97f460860eda115101e80bfac1fa2f577a9720064`
- `tl500.project.json` (`tl500 = 500 cuts / 36,000f`): `64851a9ddf09815a08d816947d147aee20e0e66cc34061c390652329968b1410`
- `master_60s_48k.wav` (48kHz stereo 60s): `a9ff86c3de943fb00a7e03f99d41b362dd36a0ea0c3eca9a24be35ebbcf16d07`
- `subtitle_tile.png`: `c7d4d28f47dd7bfb0886fbcf2ba306fecbe11c0d7caed59ebc3f795d4eaaad9d`
- U05 캐시(`$MONTACUT_U05_CACHE`): 읽기 전용 참조만 수행했으며 기존 생성 파일을 수정·삭제하지 않았다.

## 5. 4조합 종합 대조표 + 5구간 지연 분해표

| 조합 | Hard Gate | Soft p95 | `TL400` / `TL500` 드롭 | 연속 / 컷 드롭 | A/V p95 / max | 정지 `>=100ms` | 스크럽 p95 | `edit_total` p95 | `engine_core` p95 | `ipc` p95 | `paint` p95 | `ui_overhead` p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `S1-EC` (Baseline) | FAIL | COND_FAIL | 28 / 60 | 12 / 26 | 8.00 / 409.33ms | 66 | 27.0ms | 106.0ms | 96.21ms | 1.92ms | 17.0ms | 18.22ms |
| `S2-EM` (Baseline) | FAIL | PASS | 3 / 12 | 2 / 12 | 8.00 / 60.00ms | 0 | 27.0ms | 97.0ms | 95.77ms | 1.80ms | 9.0ms | 10.00ms |
| `S3-DC` (Baseline) | FAIL | COND_FAIL | 65 / 116 | 36 / 89 | 35.21 / 924.58ms | 38 | 53.0ms | 106.0ms | 97.51ms | 2.00ms | 15.0ms | 16.67ms |
| `S4-DM` (Baseline) | FAIL | PASS | 42 / 140 | 4 / 96 | 41.67 / 112.19ms | 0 | 49.0ms | 98.0ms | 96.83ms | 1.93ms | 8.0ms | 9.99ms |
| **`S4-DM` (Retest 2)** | **`PASS`** | COND_FAIL | **0 / 1** | **1 / 0** | **8.71 / 24.58ms** | **0** | 51.0ms | 100.0ms | 98.02ms | 2.00ms | 15.0ms | **16.00ms** |

## 6. `SC-06` 100회 내구 시험 + 프리뷰-출력 픽셀 대조표 + 화면 증거

- **100회 창/모달/포커스/IME/Epoch 내구 시험 (전 조합 0결함)**:
  - `S1-EC`: `drift=0, zorder=0, focus=0, cancel=0, ime=0, stale_epoch_rejected=25`
  - `S2-EM`: `drift=0, zorder=0, focus=0, cancel=0, ime=0, stale_epoch_rejected=25`
  - `S3-DC`: `drift=0, zorder=0, focus=0, cancel=0, ime=0, stale_epoch_rejected=25`
  - `S4-DM` (Retest 2): `drift=0, zorder=0, focus=0, cancel=0, ime=0, stale_epoch_rejected=25`
- **프리뷰 vs FFmpeg 기준 출력 6개 컷 경계 대조 (`L-TL500` frames `9058, 9104, 9163, 9255, 9533, 9954`)**:
  - `S1-EC`: **6/6 FAIL** (`mean_abs_diff 4.65~9.65`, `mismatch_pixels ~972k`)
  - `S2-EM`: **6/6 FAIL** (`mean_abs_diff 4.65~9.65`, `mismatch_pixels ~972k`)
  - `S3-DC`: **6/6 PASS** (`max_channel_diff=0, mean_abs_diff=0.0, mismatch_pixels=0`)
  - **`S4-DM`**: **6/6 PASS** (`max_channel_diff=0, mean_abs_diff=0.0, mismatch_pixels=0`)
- **화면 증거 경로 (`screens/<combo>/`, 각 조합 20개 PNG 완비)**:
  - `parity_cut_01..06_{preview,ffmpeg,diff}.png` (18장/조합) + `stress100_final.png` + `tl500_overview.png`

## 7. 실패 재현 패킷 및 원인별 재시험 결과

- **이전 워커 중단 원인 + 하네스 수정**:
  - `u06_host` 멈춤·타임아웃 원인: macOS App Nap·Display 1 비가시(`occlusionState=8192`) 상태에서 `WKWebView`의 `requestAnimationFrame` 정지 + `SC-05`의 갭 허용 트림 명령 거부(`RollEdit` 교정) + `SC-06` 리사이즈 비동기 보고.
  - 수정 후 4조합 Baseline + `S4-DM` Retest 1/2 전부 정상 `exit 0` 완주.
- **실패 재현 패킷 (`$MONTACUT_U06_CACHE/repro/`)**:
  - Baseline 스냅샷(`repro/baseline/`): `S1-EC_*` 5건, `S2-EM_*` 3건, `S3-DC_*` 5건, `S4-DM_*` 2건 (`HG_AUDIO_DESYNC`, `HG_PLAYBACK_DROP`).
  - Retest 2 최종(`repro/`): `S4-DM`에서는 Hard Gate 실패 패킷 **0건**(`S4-DM_WARN_SINGLE_DROP.json`, `S4-DM_SOFT_SCRUB_P95.json` 경고 2건만 존재).
- **원인별 재시험 효과 (`S4-DM` Baseline → Retest 2)**:
  - `L-TL400` 드롭 `42 → 0`, `L-TL500` 드롭 `140 → 1`, 컷 경계 드롭 `96 → 0`, 연속 드롭 `4 → 1`, A/V `av_drift_max` `112.19ms → 24.58ms`, Hard Gate `FAIL → PASS`.

## 8. 자동 측정 vs 사람 확인(`H-01`~`H-04`) 분리 및 `OPEN-R11-1`~`7` 적용값

- **`H-01` ~ `H-04`**: 모두 **`PENDING_HUMAN_CHECK`** 로 명시 분리 유지 (`docs/ADR-05-SURFACE-SELECTION.md` §6 참조).
- **`OPEN-R11-1` ~ `7` 실제 적용값**:
  - `OPEN-R11-1`: 2-티어 판정 적용 (`engine_core 98.02ms`와 `ui_overhead <= 16ms` 분리 계측).
  - `OPEN-R11-2`: `0f` 목표 + 비컷 고립 1f(`0.014%`) `WARN_SINGLE_DROP` 분류 적용.
  - `OPEN-R11-3`: `spike/u06-surface/` 독립 워크스페이스 격리 100% 준수.
  - `OPEN-R11-4`: Embedded(`wry WKWebView`) vs Detached(`tao + wgpu Metal 4 + CoreAudio`) 실측 완료.
  - `OPEN-R11-5`: U05 `-g 15` 프록시 우선 사용 유지, `SC-04` `51ms`는 U07 상주 디코더/선택적 all-I 백로그로 인계.
  - `OPEN-R11-6`: `PENDING_HUMAN_CHECK` 분리 보고 후 사람 서명으로 `ADR-05` 잠금.
  - `OPEN-R11-7`: 단일 `DEV-U06` 안에서 4조합 완주 + 원인별 2회 재시험 완결.

## 9. `ADR-05` 선정 요약 및 U07 인계 목록

- **잠정 선정**: **`S4-DM` (Detached Metal 분리 미리보기 + DOM 가상화 타임라인)** (`matrix_comparison.json` `recommended_combo = "S4-DM"`).
- **U07 인계 목록**:
  1. `spike/u06-surface/host/src/{metal_preview.rs, audio_out.rs, decoder.rs, overlay.rs, server.rs}` → `src-tauri/`(또는 채택 네이티브 호스트) 정식 승격.
  2. `spike/u06-surface/web/components/{TimelineDom.svelte, DetachedController.svelte, ConflictModalAndIme.svelte}` → `src/` 정식 승격 및 `KEYMAP-UX-SPEC` 연결.
  3. `montacut-core` `500컷` `validate_project`/`canonical_state_hash` 증분 최적화(`~98ms → <=50ms`) 및 `SC-04` 상주 디코더 시크 캐시 최적화 백로그.
  4. `H-01`~`H-04` 사람 확인 완료 후 `docs/ADR-05-SURFACE-SELECTION.md` 상태를 `ACCEPTED`로 잠금.
