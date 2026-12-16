# Montacut 성능 예산·계측 문서 (`PERFORMANCE-BUDGET`)

> 기준 저장소: 이 워크트리 (`par/cb-perfdoc`)
> 목적: 성능 목표(프레임 예산·400/500컷·재열기·스크롤·편집·오디오), 지금까지 **문서에 기록된 실측값**과 실행 기계, 재현 가능한 계측 방법, 회귀 판정 기준 제안을 한곳에 정리한다.
> 표기 원칙: **[실측]**은 원시 로그/완료 보고서에 기록된 값, **[목표]**는 스펙·ADR의 목표/판정선, **[미측정/미기록]**은 아직 수치가 없거나 이 저장소 문서에 기록되지 않은 항목이다. 없는 수치를 만들지 않으며, 서로 다른 기계·시편·캐시 상태의 값을 섞지 않는다.

---

## 1. 프레임 예산 (계산된 목표 예산)

프레임 예산은 실측값이 아니라 주사율·프레임레이트에서 계산한 **목표 예산**이다.

| 구분 | 계산 | 목표 예산 | 적용 예 |
|---|---:|---:|---|
| 60Hz UI 프레임 | `1000 / 60` | **16.67ms** | U06/U07 스크롤·UI 오버헤드 목표 상한과 정합 (`ui_overhead p95 <= 16.0ms`) |
| 75Hz UI 프레임 (U06 계측 디스플레이) | `1000 / 75` | **13.33ms** | U06 Display 2 (`LG QHD`, 1x 75Hz) 참고 |
| 30fps 영상 프레임 | `1000 / 30` | **33.33ms** | TL400/TL500(30fps), U12 20분/500컷(30fps), U12-A02 스크럽 천장 `p95 <= 33ms` |
| 24fps 영상 프레임 | `1000 / 24` | **41.67ms** | HTP 후렴 720f(24fps) |
| 25fps 영상 프레임 | `1000 / 25` | **40.00ms** | 낙원 쇼츠 25fps 실소재 |
| 즉시 결함 정지선 | 고정 | **100ms** | `>=100ms` UI/표면 정지 1건부터 Hard Fail |

추가 표면 예산: **표면 전달 `p95 <= 3.0ms`** [목표, U06/U07/U12]. 편집은 엔진 코어 몫과 UI 몫을 분리해 **UI 오버헤드 `p95 <= 16.0ms`** [목표]로 판정하고, 전체 편집 목표(`p95 <= 50ms`, `p99 <= 80ms`)는 참고선으로 병기한다.

---

## 2. 성능 목표·판정선

### 2.1 400/500컷 부하·재생·편집

| 항목 | 목표/판정선 | 강도 | 근거 |
|---|---:|---|---|
| 400·500컷 60초 스크롤·줌 | `p95 <= 20ms` | Soft 목표 | U06/U07/U12 스펙 |
| `>=100ms` UI/표면 정지 | `0건` | **Hard Fail** | U06/U07/U12 |
| 정상 1x 재생 드롭 | 목표 `0f`; 비컷 고립 `1f`는 `WARN_SINGLE_DROP` | Soft/Hard 분리 | U06 `OPEN-R11-2`, U07 |
| 컷 경계 드롭 | `0f` | Hard Fail | U06/U07 |
| 연속 드롭 | `< 2f` | Hard Fail | U06 |
| 오디오 끊김(underrun) | `0건` | **Hard Fail** | U06/U07/U12 |
| A/V 드리프트 | `|drift| <= 45ms` (p95/max 기록) | Hard Fail | U06/U07 |
| 표면 전달 (`surface_present_ms`) | `p95 <= 3.0ms` | Soft 목표 | U06/U07/U12 |
| 스크럽(캐시 포함) | `p95 <= 50ms` (`decode`/`present` 분리) | Soft 목표 | U06/U07 |
| 스크럽(캐시 없음, `-g 15`) | 병기 기록(개선 여부 투명 대조) | 참고 | U07 `OPEN-R12-5` |
| 편집 전체 응답 | `p95 <= 50ms`, `p99 <= 80ms` | Soft 목표 | U06/U07/U12 |
| 편집 UI 오버헤드 (`total - engine_core`) | `p95 <= 16.0ms` | Soft 목표 | U06 `OPEN-R11-1`, U07 |
| 캐시 재열기(Warm) | `p95 <= 2,000ms` (Cold 별도 기록) | Soft 목표 | U06/U07/U12 |
| 메모리(RSS) | 무제한 증가 없음; U06은 단조 증가 없음, U12-A02는 `end <= start*3 + 256MB` | Hard Fail(무제한 누수) | U06, U12-A02 |
| 500원본 솔버 규칙 재실행 / 전체 탐색 | `p95 <= 100ms / 500ms` | 목표 | U09 |
| 20분·500컷 동시 부하(U12-A02) 스크럽 | 목표 `p95 <= 33ms`, `max >= 100ms` 시 Hard Fail | 설계 천장 + Hard Fail | U12-A02, `OPEN-R16-4` |
| 20분·500컷 동시 부하(U12-A02) 저장 편집+Undo | 목표 `p95 <= 20ms`, `max >= 100ms` 시 Hard Fail | 설계 천장 + Hard Fail | U12-A02, `OPEN-R16-4` |
| 500컷 20분 스크럽/저장 p99 | 목표 `<= 33ms / <= 20ms` 초과 시 `PERF_CEILING_EXCEEDED` 기록 | PerfWarning | `docs/U12-DEFECT-RETEST-TEMPLATE.md` |

> `OPEN-R16-4`: Hard Fail은 `>=100ms` 정지·오디오 끊김·데이터 손실·입력 유실·무제한 누수로 고정하고, 잠정 `p95/p99` 상한 초과는 `PerfWarning`/ADR 후보로 기록한다.

### 2.2 시편·부하 정의(혼용 금지)

| 시편/부하 | 구성 | 용도 |
|---|---|---|
| `TL400` | 400 cuts / `24,032f` (U06 `tl400.project.json`) | 400컷 타임라인 부하 |
| `TL500` | 500 cuts / `36,000f` = 20분 @30fps (U06 `tl500.project.json`) | 500컷 타임라인 부하 |
| `L-POOL500` | 500원본 카탈로그(순환 50스위치; 실제 500개 고유 원본 디스크 풀 `SRC500`은 미존재) | 원본 탐색 대체 부하 |
| `montacut-bench` 400/500컷 | 8트랙 합성 프로젝트; 400컷 `24,032f`(533 clips, 81 locks), 500컷 `30,020f`(666 clips, 101 locks) | 헤드리스 코어 지연 |
| U09 500-asset pool | 500 assets / 1,500 tags / 8 tracks / 20 locks, 2,400f(80s) | 솔버 지연 |
| U12 20분·500컷 | 500 video cuts + 1 master audio, `36,000f` @30fps, 8 tracks, 20 locks | 장시간 동시 부하·복구 |

> `TL500`(36,000f)과 `montacut-bench` 500컷(30,020f)은 서로 다른 시편이다. 수치 비교 시 시편을 명시한다.

---

## 3. 지금까지 기록된 실측값과 실행 기계

### 3.1 실행 기계·환경

| 태그 | 스펙(문서 기록, PII 0) | 사용 기록 |
|---|---|---|
| U06 계측기 (`Mac16,9`) | `Mac16,9`, Apple M4 Max 16코어(12P+4E), GPU 40코어, Metal 4, RAM 64GiB, macOS 26.4.1(25E253), Darwin 25.4.0 arm64, rustc/cargo 1.93.1, Node v26.8.1, npm 11.19.0, ffmpeg/ffprobe 9.0.2 | U06 4조합 스파이크 + `S4-DM` Retest 2 (Display 2 `LG QHD` 2560x1440 1x 75Hz, 가시 모니터 자동 배치) |
| U04 벤치 환경 | Apple M4 Max 16코어, RAM 64GiB, macOS 26.4.1 arm64, rustc 1.93.1, Node v26.8.1, npm 11.19.0 | `montacut-bench --release`, `seed=20261215`, `warmup=3`, `iterations=25`, 8트랙, 스크래치 저장소는 내장 NVMe `temp_dir()` |
| U09 `mac2-muse` | 맥 2호기 독립 검수 로그 기준 | `montacut-cli --release solve-bench --pool 500 --repeat 50` |
| `mac1-worker` | 코드 작성·경량 정적 점검용 | U12a 등은 코드/정적 점검만 수행, 대규모 실행은 맥 2호기 대기 |

원시 산출물 경로(외장 캐시, Git 비추적):
- U04: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u04/bench/m1-bench-{100,400,500,1000,all}.json`
- U06: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u06/summary/{baseline,retest1,retest2}/`, `summary/matrix_comparison.json`, `raw/`, `screens/`, `repro/`
- U07b: `$MONTACUT_U07_CACHE/{raw,summary,screens,logs}/` (`load_400_500_<tag>.json`, `raw/load_<spec>_<tag>.jsonl`)
- U12a: `<out-dir>/u12_harness_report.json`, `summary/u12_evidence_summary.json`

### 3.2 U04 헤드리스 코어 벤치 (`montacut-bench`, 실측)

실행: `--release`, Apple M4 Max 16코어, `seed=20261215`, `warmup=3`, `iterations=25`, 8트랙. 단위 `ms` (`p50 / p95 / p99 / max`).

| 연산 | 400 cuts (`24,032f`) | 500 cuts (`30,020f`) |
|---|---|---|
| `validate_project` | 12.727 / 13.392 / 13.753 / 13.753 | 17.530 / 18.859 / 19.763 / 19.763 |
| `canonical_state_hash` | 11.235 / 11.833 / 13.463 / 13.463 | 13.741 / 15.016 / 15.252 / 15.252 |
| `frame_map_hash` | 5.802 / 6.148 / 6.272 / 6.272 | 7.160 / 7.688 / 7.699 / 7.699 |
| `diff_engine` | 0.959 / 1.059 / 1.181 / 1.181 | 1.161 / 1.295 / 1.380 / 1.380 |
| `manual_edit_and_lock_eval` | 54.257 / 57.445 / 58.341 / 58.341 | 68.449 / 70.692 / 73.091 / 73.091 |
| `apply_bundles` | 64.879 / 68.525 / 71.045 / 71.045 | 82.348 / 87.432 / 87.896 / 87.896 |
| `undo_redo` | 34.455 / 36.868 / 37.061 / 37.061 | 42.092 / 45.485 / 45.709 / 45.709 |
| `store_init_commit_save_open` | 459.835 / 514.211 / 1050.763 / 1050.763 | 552.021 / 567.731 / 587.858 / 587.858 |

참고: 100컷/1,000컷 원시값은 `docs/U04-DONE.md` §8에 있다. `store_init_commit_save_open`은 init+commit+save+open 합산이며 순수 재열기 단독 수치가 아니다. macOS `File::sync_all()`은 `F_FULLFSYNC`를 호출한다.

### 3.3 U06 표면 선택 스파이크 (`S4-DM` Retest 2, 실측)

기계: `Mac16,9`/64GiB/macOS 26.4.1, Display 2 1x 75Hz, 공통 입력 `playback_manifest.json` (`seed=20261215`, SHA-256 `42e2c7b4...bf5a668`, 정규 해시 `sha256:c4b71bfe...e762f4`). 조건: Cold 1 + Warm 3, `S4-DM` = 분리 Metal 미리보기 + 가상화 DOM 타임라인.

| 지표 | `S4-DM` Baseline | **`S4-DM` Retest 2 (채택)** | 판정선 |
|---|---:|---:|---|
| Hard Gate / Soft p95 | FAIL / PASS | **PASS / COND_FAIL** | Hard FAIL 0 / Soft <= 목표 |
| `SC-01` cold / warm p95 | 478ms / 28ms | **260ms / 32ms** | warm `p95 <= 2,000ms` |
| `SC-02` `L-TL400` 드롭 | 42f | **0f** | 목표 0 (`<=0.1%`) |
| `SC-02` `L-TL500` 드롭 (`1,800f x 4`) | 140f | **1f (0.014%)** | 목표 0 (`<=0.1%`) |
| `SC-02` 최대 연속 드롭 | 4f | **1f** | `< 2f` |
| `SC-02` 컷 경계 드롭 | 96f | **0f** | `0f` |
| `SC-02` 오디오 underrun / drift p95 / max | 0 / 41.67 / 112.19ms | **0 / 8.71 / 24.58ms** | underrun 0, `|drift| <= 45ms` |
| `SC-02` `surface_present_ms` p95 | 1.88ms | **1.55ms** | `p95 <= 3ms` |
| `SC-03` `L-TL400` / `L-TL500` scroll p95 | 15ms / 15ms | **14ms / 17ms** | `p95 <= 20ms` |
| `SC-03` `>=100ms` UI 정지 | 0건 | **0건** | `0건` |
| `SC-04` 스크럽 total p95 (decode p95) | 49ms (42.86ms) | **51ms (45.87ms)** | `p95 <= 50ms` (Soft 경고 1건) |
| `SC-04` surface present p95 (Retest2) | — | **1.19ms** | `<= 3ms` |
| `SC-05` `edit_total` p95 / p99 | 98ms / 101ms | **100ms / 104ms** | 참고(코어 포함 전체) |
| `SC-05` `engine_core` p95 | 96.83ms | **98.02ms** | U04 실측 기반 분리 |
| `SC-05` `ui_overhead` p95 (`ipc`+`paint`) | 9.99ms | **16.00ms** | `<= 16.0ms` |
| `SC-06` 100회 내구 결함(drift/z/focus/cancel/ime) | 0/0/0/0/0 | **0/0/0/0/0** | 각 0건 |
| `SC-06` 프리뷰-출력 불일치 (`6 cuts`) | 0 / 6 | **0 / 6 (`0.00 diff`)** | `0 / 6` |
| `SC-07` 백그라운드 부하 드롭 / 정지 / tl p95 | 26 / 0 / 15ms | **1 / 0 / 18ms** | 보조 참고 |
| RSS 시작 → 종료 (증가율) | 171→255 MB (+8.43/m) | **172→213 MB (+4.09/m)** | 단조 증가 없음 |

잔여 Soft 경고: `SC-04 scrub_total p95 = 51.0ms` (목표 `<= 50ms`). 원인은 `-g 15` 프록시를 매 스크럽마다 `ffmpeg` 단일 프로세스로 시크 디코드하는 비용(`decode p95 45.87ms`)으로 기록됐고, `surface_present`는 정상(1.19ms)이다. U07에서 256f LRU 캐시·인접 GOP 파이프 재사용·epoch coalescing으로 개선 여부를 `cached`/`uncached`로 분리 재계측하도록 인계됐다.

다른 조합 Baseline 요약(동일 부하): `S1-EC` Hard FAIL(정지 66건, 프리뷰 6/6 불일치), `S2-EM` Hard FAIL(프리뷰 6/6 불일치), `S3-DC` Hard FAIL(정지 38건, TL500 드롭 116f). 상세는 `docs/ADR-05-SURFACE-SELECTION.md` §2.

### 3.4 U09 500-asset 풀 솔버 벤치 (실측)

기계: `mac2-muse` 독립 검수 로그, 릴리스 CLI `solve-bench --pool 500 --repeat 50`, 시편 500 assets / 1,500 tags / 8 tracks / 20 locks.

| 지표 | 실측 | 목표 |
|---|---:|---:|
| `ruleset_only` p95 | **2.811ms** | `<= 100ms` |
| `full_search` p95 | **43.618ms** | `<= 500ms` |
| `feasible_runs` | **50 / 50** | 전회 실행 가능 |
| `distinct_branch_a_hashes` | 1 | 결정성 |

과거 디버그 빌드(`opt-level=0`) 실패 이력: `ruleset_only p95=135.115ms`, `full_search p95=595.036ms` (FIX3 최적화 전, 현재 릴리스 수치와 혼용 금지).

### 3.5 U07b·U12a 실측 상태

| 항목 | 상태 | 비고 |
|---|---|---|
| U07b `load_400_500` 정본 수치 (`TL400`/`TL500` Cold 1 + Warm 3, `SC-01`~`SC-05`, `cached`/`uncached` 분리, `rss_mb`) | **[미기록]** | 하네스·스크립트는 구현됨(`docs/U07B-DONE.md`). 이 저장소 문서에는 `load_400_500_mac2.json` 실수치가 기록되어 있지 않다. U06 `S4-DM` 수치를 U07b 성적으로 대용하지 않는다. |
| U07b `parity_ux20` / `L-UX20` | 자동 하네스 구현, 실측 수치는 문서 미기록 | `percentile_ms` = `ceil(p*N)-1` 인덱스 규약은 단위 테스트로 고정 |
| U12a `U12-A02` 20분/500컷 동시 부하 수치 | **[미기록/PENDING]** | `desktop/src/u12_harness.rs`가 스크럽·저장 편집+Undo·파형·백그라운드 렌더·100회 화면 변화·RSS/디스크 샘플을 계측하도록 구현. 완료 보고서에는 수치 대신 `PENDING_MAC2_REVERIFY`로 남아 있다. |
| U12b 실소재 완주 | 기능 완주 메트릭만 문서화(지연 분포 없음) | `full_song_total_frames ~4,529f`, `timeline_slot_count 42`, `active_video_pool_cuts 252`, `sw/hw_passed true`, `sw_master_pcm_max_abs_diff 0` 등. 성능 지연 수치로 대용하지 않는다. |
| H-03 60초 실청취·체감 | `PENDING_HUMAN_CHECK` | 자동 수치는 U06 Retest 2만 존재 |

### 3.6 아직 미검증/이연 경계

- 500개 고유 원본 디스크 풀(`SRC500`) 미존재 → `L-POOL500`은 카탈로그 순환 50스위치 대체.
- Windows/Linux/Intel Mac/멀티 GPU·CPU 실기: `UNVERIFIED` (`docs/U13-LEVEL3-MATRIX-TEMPLATE.md`). 2 GPU `1.5x`, 2소켓 CPU `1.4x`는 잠정 목표이며 `throughput_multiplier`는 실기 전 `null`/`UNVERIFIED`.
- U07b `SC-04` 캐시 개선 효과(`51ms → ?`)는 위 미기록 항목으로 재계측 필요.
- `montacut-core` 500컷 편집 코어 `p95 98.02ms`는 `<= 50ms` 목표 대비 초과 상태이며 U07/U12 코어 최적화 백로그로 남아 있다.

---

## 4. 계측 방법·벤치 스크립트 목록

### 4.1 공통 계측 규약

- **백분위수**: 오름차순 정렬 후 0-기반 `ceil(p * N) - 1` (nearest-rank). U04 `montacut-bench`·U07b `percentile_ms`·U12 `summarize_latency_ms`·U09 `summarize_samples` 모두 동일 규약.
- **분리 기록**: Cold/Warm, cached/uncached, `decode_ms`/`surface_present_ms`/`total_ms`, `engine_core_ms`/`ui_overhead_ms`, 기계 태그(`machine_tag`), 시편 해시, 프록시 규격(`<=640px`, `-bf 0 -g 15 -crf 23`), 원시 로그 경로를 함께 남긴다.
- **기계 혼용 금지**: `mac1-worker` 수치와 `mac2`/`mac2-muse` 수치를 합산하지 않는다. 실기 전 타 OS/장비 수치를 기입하지 않는다.
- **워치독**: U06/U07b/U12 러너는 내부+외부 타임아웃을 둔다(U06 1200s/90s+1260s, U07b 1200s/90s+1260s, U12 1800s).
- **사람 확인 분리**: `H-01`~`H-04` 등 23건은 자동 수치로 `PASS` 처리하지 않는다.
- **환경 프로파일**: 호스트명·사용자명·홈 경로 등 PII 없이 OS/CPU/GPU/RAM/도구 버전만 기록한다.

### 4.2 벤치·계측 스크립트/하네스

| 대상 | 실행 경로 | 측정 내용 | 산출물 |
|---|---|---|---|
| 헤드리스 코어 벤치 | `engine/crates/montacut-bench` (`main.rs`, `runner.rs`, `generator.rs`) | 100/400/500/1,000컷 × 8연산 `p50/p95/p99/max` (validate, state hash, frame map hash, diff, manual edit/lock, apply bundles, undo/redo, store init+commit+save+open) | `m1-bench-<scale>.json` |
| 솔버 500풀 벤치 | `engine/crates/montacut-cli solve-bench` + `engine/crates/montacut-solver/src/bench.rs` | 500 assets/1,500 tags/8 tracks/20 locks, `ruleset_only`/`full_search` p50/p95/p99/max, feasible 수, 후보 해시 결정성 | `u09_a05_bench_500.json` |
| U06 표면 스파이크 | `spike/u06-surface` (`u06_prepare`/`u06_host`/`u06_analyze`) | 4조합(내장/분리 × Canvas/DOM) `L-POOL500`/`L-TL400`/`L-TL500`/`L-UX20`, SC-01~SC-07, 프리뷰-출력 픽셀 대조, 100회 내구 | `summary/`, `raw/`, `screens/`, `repro/` |
| U07b 실창 부하 | `scripts/u07/run.mjs` + `src/lib/editor/u07Runner.ts` + `desktop/src/server.rs` | `TL400`/`TL500` Cold 1 + Warm 3: SC-01 로드, SC-02 20단계 스크롤+프레임 제시, SC-03 재생(1800f/300f), SC-04 cached 120점 + uncached 60점(+stale epoch 4점), SC-05 분할 8회 `engine_core`/`ui_overhead`, RSS/CPU | `raw/load_<spec>_<tag>.jsonl`, `summary/load_400_500_<tag>.json`, `u07_summary_<tag>.json` |
| U07b 패리티·조작 | `scripts/u07/run.mjs parity` + `desktop/src/u07_harness.rs` | KP-01~KP-10, IR-09, MV-X4-PROD, L-UX20(분할/점프/Undo/트림 각 20회), 고정 A/B 20회, `ceil(p*N)-1` 단위 테스트 | `raw/core_parity_ux20.json`, `summary/parity_ux20_<tag>.json`, 스크린샷 |
| U12a 통합 부하 | `scripts/u12/run_u12_evidence.mjs` + `desktop/src/u12_harness.rs` (`--headless-u12`) | U12-A02: 20분/500컷/8트랙에서 프록시 스크럽 20회 + 저장 RollEdit/Undo 20회 + 파형 LOD + 백그라운드 렌더 + 100회 화면 상태 변화 + RSS/디스크 10+ 샘플. 목표 초과는 `perf_warnings` | `u12_harness_report.json`, `summary/u12_evidence_summary.json` |
| U12 통합 회귀 | `scripts/u12/run_u12_evidence.mjs` | U12-A01~A08, U07 패리티, U09 500풀 벤치, U10/U11 회귀, 실작품 R01~R03 | 위와 동일 + `real_work_gates` |
| U09 증거 수집 | `scripts/u09/run_u09_evidence.mjs` | U09-A01~A07: 결정성 100회, 불능 20종, 500풀 벤치 50회, store apply/verify | `u09_a05_bench_500.json` 등 |
| U13 Level 3 매트릭스 | `scripts/u13/collect_level3_matrix.mjs` | 실행 머신 1행만 `MEASURED`, 나머지 `UNVERIFIED`; 처리량 배수는 U13-H2 전 `null` | `level3-matrix.json` |
| 기능 E2E(지연 벤치 아님) | `scripts/u08/run.mjs`, `scripts/u10/run_u10_evidence.mjs`, `scripts/u11/run_u11_evidence.mjs`, `scripts/u13/*.test.mjs` | 기능·무결성·출력 일치·회귀 | 각 러너 요약 JSON/MD |

### 4.3 재현 명령 예시

```sh
# 1) U04 헤드리스 코어 벤치 (릴리스)
(cd engine && cargo run --offline --release -p montacut-bench -- \
  run --scales 100,400,500,1000 --seed 20261215 --warmup 3 --iterations 25 \
  --out-dir <out-dir>)

# 2) U09 500-asset 풀 벤치 (릴리스 CLI)
engine/target/release/montacut-cli solve-bench \
  --pool 500 --repeat 50 --seed 42 --machine-id mac2-muse \
  --out <out-dir>/u09_a05_bench_500.json --pretty

# 3) U09 증거 일괄 수집
node scripts/u09/run_u09_evidence.mjs \
  --cli engine/target/release/montacut-cli \
  --out-dir <out-dir> --watchdog-secs 60 --repeat-det 100 --repeat-bench 50

# 4) U07b 실창 부하 (Mac 2, manifest 필요)
export MONTACUT_MACHINE_TAG=mac2
export MONTACUT_U07_CACHE=<u07-cache>
export MONTACUT_U06_CACHE=<u06-cache-with-inputs/playback_manifest.json>
node scripts/u07/run.mjs prepare --machine-tag mac2
node scripts/u07/run.mjs load --machine-tag mac2 --cold-runs 1 --warm-runs 3
node scripts/u07/run.mjs summarize --machine-tag mac2

# 5) U12a 증거 수집 (>=6Gi 여유 필요)
node scripts/u12/run_u12_evidence.mjs \
  --machine-tag mac2-muse --out-dir <out-dir> --watchdog-secs 1800
```

U06 스파이크 재현은 `u06_prepare --seed 20261215` → `u06_host --combo S4-DM --surface detached --timeline dom --autorun all --cold-runs 1 --warm-runs 3` → `u06_analyze` 순서이며, 외장 캐시 `$MONTACUT_U06_CACHE`와 입력 매니페스트 해시를 고정한다.

---

## 5. 회귀 판정 기준 제안

아래는 **제안**이며, 기존 스펙의 Hard Fail/목표선을 완화하지 않는다. 새 기준을 적용하기 전까지 기존 판정선(`docs/ADR-05-SURFACE-SELECTION.md`, `docs/U12-DEFECT-RETEST-TEMPLATE.md`, `docs/U13-LEVEL3-MATRIX-TEMPLATE.md`)이 우선한다.

### 5.1 2단 판정

1. **Hard Fail (즉시 회귀)**: 아래 중 1건 이상 발생 시 성능 회귀 실패.
   - `>=100ms` UI/표면 정지, 오디오 underrun, 컷 경계 드롭, 연속 `>=2f` 드롭, 프리뷰-출력 프레임 불일치, 프레임 ID 불일치, 입력 유실/위치 오류, 데이터 손실, 재열기 실패, RSS/디스크 무제한 증가(`>3x + 256MB` 또는 단조 무한 증가).
2. **Soft p95 목표 초과 (`PerfWarning`)**:
   - 1회차 초과는 즉시 탈락시키지 않고 원시값·구간·±2초 컨텍스트를 보존하며 동일 조건 3회 재시험한다.
   - 같은 지표가 3회 중 2회 이상 초과하거나, 동일 기계·동일 시편의 직전 승인 기준선 대비 `p95`가 **15% 이상(또는 2ms 중 큰 값) 악화**되면 회귀 실패로 승격한다.
   - 단발 고립 1f 드롭은 `WARN_SINGLE_DROP`으로 기록하고, 재시험에서 2/3 재발 또는 2f 이상 누락 시 실패로 승격한다.
   - 초과 항목은 `docs/U12-DEFECT-RETEST-TEMPLATE.md` §3(`PERF_CEILING_EXCEEDED`)에 기록하고, 기준 완화가 필요하면 실측 근거와 함께 ADR 후보로 남긴다.

### 5.2 비교 가능성 체크리스트

회귀 비교 전 아래가 모두 같아야 한다. 하나라도 다르면 "회귀"가 아니라 "별도 측정"으로 표기한다.

- `machine_tag`와 하드웨어/OS/도구 버전, 디스플레이 배율·주사율
- 시편·매니페스트 SHA-256, `seed`, 프록시 규격(`<=640px -g 15`), 캐시 Cold/Warm 상태
- 실행 바이너리 프로파일(`--release` vs 디버그), 스레드/백그라운드 부하 조건
- 표본 수와 백분위수 규약(`ceil(p*N)-1`), 원시 로그 보존 여부

### 5.3 변경 유형별 최소 검증 제안

| 변경 유형 | 최소 성능 검증 |
|---|---|
| 문서·문구만 | 벤치 불필요(기존 기록 유지) |
| UI/CSS/가상화 타임라인 | U07b `parity` + `load`(TL400/TL500 Cold 1 + Warm 3), 스크롤/정지/UI 오버헤드 확인 |
| 코어 편집·잠금·해시·저장 | U04 `montacut-bench` 400/500(필요 시 1,000) + 해당 U12 회귀 |
| 디코더·표면·오디오 | U06 또는 U07b `load`의 `SC-02`~`SC-04`(cached/uncached, underrun, A/V drift, surface present) |
| 솔버 | U09 `solve-bench --pool 500 --repeat 50` + 불능 20종/결정성 |
| 20분/500컷·장시간·복구 | U12a `run_u12_evidence.mjs`(A02 포함) + 필요 시 U12b 실소재 |
| 멀티 GPU/CPU·타 OS | U13 Level 3 실기(`U13-H1`/`H2`) 전까지 `UNVERIFIED`, 배수 미기입 |

### 5.4 보고 형식 제안

각 성능 변경 보고에는 `기계 태그 / 시편 해시 / Cold·Warm / 표본 수 / p50·p95·p99·max / 이전 기준선 대비 / Hard·Soft 판정 / 원시 로그 경로 / 미측정 항목`을 명시한다. 측정하지 않은 항목은 `0`이 아니라 `NOT_RUN` 또는 `미기록`으로 남긴다.
