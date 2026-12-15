# ADR-05: Montacut 독립 편집기 뷰어 표면 및 타임라인 렌더러 선정

- **상태**: `PROPOSED_PENDING_HUMAN_CHECK` (`H-01` ~ `H-04` 사람 확인 대기)
- **결정일**: 2026-12-15 KST
- **기준 커밋**: `d71c54810df8443b3e9e064f8fe20d6ff31f3485` (`M2 U05` 완료 직후, 원격 `0`)
- **기준기 사양 요약 (PII/시리얼 0)**:
  - 모델/OS: `Mac16,9`, `macOS 26.4.1 (25E253)`, `Darwin 25.4.0 arm64`
  - 연산/메모리: CPU `16코어(12P + 4E)`, GPU `40코어`, `Metal 4`, RAM `64 GiB` (`68,719,476,736 B`)
  - 디스플레이: Display 1 `V28UE` (`5120x2880`, 논리 `2560x1440`, `60Hz`, `2x`) + Display 2 `LG QHD` (`2560x1440`, 논리 `2560x1440`, `75Hz`, `1x`).
    - 주: 자동 벤치마크 실행 시 Display 1 `(0,0)`이 macOS `occlusionState = 8192` 비가시 상태였기 때문에 `u06_host`가 `occlusionState & 2 != 0`인 활성 Display 2(`-2560,0`, `1x 75Hz`)에 자동 배치해 실측했다. Display 1↔2 물리 드래그 및 2x 배율 검증은 `H-02`(`PENDING_HUMAN_CHECK`)로 분리 보존했다.
  - 툴체인: `rustc 1.93.1`, `cargo 1.93.1`, `Node v26.8.1`, `npm 11.19.0`, `ffmpeg 9.0.2`, `ffprobe 9.0.2`, `cargo-tauri 2.12.4` (스파이크는 `tao + wry + wgpu` 독립 호스트 사용)
- **공통 입력 매니페스트 SHA-256**: `sha256:c4b71bfee16b82dda58430080396c57ddb48e0ce54d8b48e67bfd85ca2e762f4` (`seed = 20261215`, `playback_manifest.json` SHA-256 `42e2c7b40173b38101c37d7f7381d6e780e51318c9cfda5c275137a4fbf5a668`)

---

## 1. 선정 결과 요약

M2 U06 표면 선택 스파이크의 4조합 동일 부하 정량 비교(`L-POOL500` · `L-TL400` · `L-TL500` · `L-UX20`) 및 원인별 2차 재시험(`S4-DM`) 결과, **잠정 선정 조합으로 `S4-DM` (분리 Metal 네이티브 미리보기 창 `Detached` + 가상화 `DOM` 타임라인)** 을 채택한다. 데스크톱 셸은 **로컬 Rust 호스트(`tao` + `wry` WKWebView 주 편집 창 + `wgpu` Metal 4 분리 미리보기 창 + `cpal` CoreAudio 48kHz 마스터 시계 + `ffmpeg` 프록시 순차 파이프 선행 프리워밍)** 구조를 채택하며, Svelte 5 UI는 가상화 DOM 타임라인(`TimelineDom.svelte`)을 승격한다. 2차 재시험 후 `S4-DM`은 유일하게 Hard Gate 전 항목을 통과(`PASS`: `L-TL400` 드롭 `0`, `L-TL500` 드롭 `1 / 7,200f = 0.014%`, 연속 드롭 `1 < 2`, 컷 경계 드롭 `0`, A/V 편차 최대 `24.58ms <= 45ms`, `>=100ms` 정지 `0`, 프리뷰-출력 픽셀 불일치 `0 / 6`, 내구 100회 결함 `0`)했다. 사람 확인 `H-01`~`H-04` 완료 전까지 문서 상태는 `PROPOSED_PENDING_HUMAN_CHECK`로 유지한다.

---

## 2. 4조합 동일 부하 정량 비교표 (Cold 1 + Warm 3)

| 지표 | `S1-EC` (Baseline) | `S2-EM` (Baseline) | `S3-DC` (Baseline) | `S4-DM` (Baseline) | **`S4-DM` (Retest 2, 채택)** | 판정선 (NEON §0.3) |
|---|---|---|---|---|---|---|
| Hard Gate / Soft p95 | FAIL / COND_FAIL | FAIL / PASS | FAIL / COND_FAIL | FAIL / PASS | **`PASS / COND_FAIL`** | Hard FAIL 0 / Soft <= 목표 |
| 원시 이벤트 수 | 28,940 | 30,815 | 34,560 | 35,743 | **32,452** | 누락 0 |
| `SC-01` cold / warm p95 | 1103ms / 25ms | 306ms / 25ms | 491ms / 28ms (est) | 478ms / 28ms | **260ms / 32ms** | warm p95 <= 2,000ms |
| `SC-02` `L-TL400` 드롭 | 28f | 3f | 65f | 42f | **0f** | 목표 0 (`<=0.1%`) |
| `SC-02` `L-TL500` 드롭 (`1,800f x 4`) | 60f | 12f | 116f | 140f | **1f (0.014%)** | 목표 0 (`<=0.1%`) |
| `SC-02` 최대 연속 드롭 | 12f | 2f | 36f | 4f | **1f** | `< 2f` |
| `SC-02` 컷 경계(`cut ±1f`) 드롭 | 26f | 12f | 89f | 96f | **0f** | `0f` |
| `SC-02` 오디오 underrun / drift p95 / max | 0 / 8.00 / 409.33ms | 0 / 8.00 / 60.00ms | 0 / 35.21 / 924.58ms | 0 / 41.67 / 112.19ms | **0 / 8.71 / 24.58ms** | und=0, \|drift\| <= 45ms |
| `SC-02` `surface_present_ms` p95 | 1.00ms | 2.00ms | 1.45ms | 1.88ms | **1.55ms** | p95 <= 3ms (표면 전달) |
| `SC-03` `L-TL400` / `L-TL500` scroll p95 | 15ms / 16ms | 15ms / 15ms | 15ms / 15ms | 15ms / 15ms | **14ms / 17ms** | p95 <= 20ms |
| `SC-03` `>=100ms` UI 정지 | **66건** (최대 279ms) | 0건 | **38건** (최대 409ms) | 0건 | **0건** | **0건** (Hard Gate) |
| `SC-04` 스크럽 `total` p95 (`decode` p95) | 27ms (19ms) | 27ms (19ms) | **53ms** (43.70ms) | 49ms (42.86ms) | **51ms** (45.87ms) | p95 <= 50ms |
| `SC-05` `edit_total` p95 / p99 | 106ms / 128ms | 97ms / 99ms | 106ms / 116ms | 98ms / 101ms | **100ms / 104ms** | 코어 포함 전체 |
| `SC-05` `engine_core` p95 | 96.21ms | 95.77ms | 97.51ms | 96.83ms | **98.02ms** | U04 실측 기반 분리 |
| `SC-05` `ui_overhead` p95 (`ipc`+`paint`) | **18.22ms** | 10.00ms | **16.67ms** | 9.99ms | **16.00ms** | `<= 16.0ms` |
| `SC-06` 100회 내구 결함 (drift/z/focus/cancel/ime) | 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | **0 / 0 / 0 / 0 / 0** | 각 0건 |
| `SC-06` 프리뷰-출력 불일치 (`6 cuts`) | **6 / 6** | **6 / 6** | 0 / 6 | 0 / 6 | **0 / 6 (`0.00 diff`)** | **0 / 6** (Hard Gate) |
| `SC-07` 백그라운드 부하 드롭 / 정지 / tl p95 | 0 / 14 / 40ms | 0 / 0 / 15ms | 123 / 11 / 27ms | 26 / 0 / 15ms | **1 / 0 / 18ms** | 보조 참고 |
| RSS 시작 → 종료 (증가율) | 145→137 MB (0) | 146→162 MB (+1.65/m) | 172→192 MB (+1.96/m) | 171→255 MB (+8.43/m) | **172→213 MB (+4.09/m)** | 단조 증가 없음 |

---

## 3. 조합별 상세 평가 · 실패 재현 · 탈락 이유

1. **`S1-EC` (Embedded + Canvas) — 탈락**
   - 실패 게이트(5건): `HG_STALL_100MS` (`>=100ms` 정지 66건), `HG_AUDIO_DESYNC` (최대 409.33ms), `HG_PLAYBACK_DROP` (`L-TL500` 60드롭/연속 12/컷 26), `HG_STRESS100_OR_PARITY` (6/6 컷 픽셀 불일치), `SOFT_EDIT_UI_OVERHEAD_P95` (18.22ms > 16ms).
   - 원인: HTML5 `<video>`+웹 합성기가 프레임 정확한 멀티트랙 PIP·자막 합성 출력과 불일치(`mean_abs_diff 4.65~9.65`, ~972k 픽셀 차이)했고, Canvas 전체 재그리기가 500컷 줌/편집에서 `>=100ms` UI 정지를 66회 유발.
   - 재현/증거: `$MONTACUT_U06_CACHE/repro/S1-EC_*.json`, `screens/S1-EC/parity_cut_01..06_diff.png`, `screens/S1-EC/tl500_overview.png` (`u06_host --combo S1-EC --surface embedded --timeline canvas --autorun all`).

2. **`S2-EM` (Embedded + DOM) — 탈락**
   - 실패 게이트(3건): `HG_STRESS100_OR_PARITY` (**6/6 컷 프리뷰-출력 불일치**), `HG_PLAYBACK_DROP` (`L-TL500` 12드롭/연속 2/컷 12), `HG_AUDIO_DESYNC` (최대 60.00ms).
   - 특징/한계: 가상화 DOM 덕분에 UI 정지는 0건(`ui_overhead_p95 = 10.00ms`)이었으나, `<video>` 내장 표면의 구조적 한계로 컷 전환·타임코드·자막 합성 출력 동등성(`DR-05`)을 달성하지 못했다.
   - 재현/증거: `$MONTACUT_U06_CACHE/repro/S2-EM_*.json`, `screens/S2-EM/parity_cut_01..06_diff.png` (`u06_host --combo S2-EM --surface embedded --timeline dom --autorun all`).

3. **`S3-DC` (Detached + Canvas) — 탈락**
   - 실패 게이트(5건): `HG_STALL_100MS` (38건), `HG_AUDIO_DESYNC` (최대 924.58ms), `HG_PLAYBACK_DROP` (`L-TL500` 116드롭/연속 36/컷 89), `SOFT_EDIT_UI_OVERHEAD_P95` (16.67ms > 16ms), `SOFT_SCRUB_P95` (53ms).
   - 원인: Metal 분리 표면으로 프리뷰-출력 6/6 완전 일치(`0.00 diff`)를 달성했으나, `TimelineCanvas`의 메인 스레드 재그리기 부하가 100ms+ UI 정지 38건과 UI 오버헤드 초과를 일으켰다.
   - 재현/증거: `$MONTACUT_U06_CACHE/repro/S3-DC_*.json`, `screens/S3-DC/tl500_overview.png` (`u06_host --combo S3-DC --surface detached --timeline canvas --autorun all`).

4. **`S4-DM` (Detached + DOM) — 잠정 선정**
   - Baseline 에서는 `SC-02`만 실패(140드롭, 컷 96드롭, A/V max 112.19ms)했으나 Soft p95(`scrub 49ms`, `ui_overhead 9.99ms`, `stalls 0`), 프리뷰 일치(`6/6`), 내구(`0`결함) 모두 우위였고, 2차 원인별 재시험 후 **4조합 중 유일하게 Hard Gate 전 항목 통과(`PASS`)** 를 달성했다.
   - 잔여 Soft 1건: `SC-04 scrub_total_stats.p95 = 51.0ms` (목표 `<= 50.0ms`, `scrub_decode_p95_ms = 45.87ms`, `surface_present_p95 = 1.19ms`). 이는 U05 H.264 `-g 15` 프록시를 스크럽마다 `ffmpeg` 단일 프로세스로 시크 디코드할 때 발생하는 디코드 비용이며(`Baseline`에서는 49ms), `SPEC §0.3(3)` 및 `OPEN-R11-5` 기준에 따라 U07에서 상주 디코더/선택적 all-I 캐시 최적화 대상으로 인계한다.

---

## 4. 원인별 재시험 기록 (`S4-DM`, `SPEC §8.2(5)`)

4조합 Baseline 전원 Hard Gate `FAIL` 판정 후, 가장 유력한 `S4-DM`의 유일한 실패 원인(`SC-02`)을 3단계 계층으로 분리해 2회 재시험했다(원본 Baseline 스냅샷은 `$MONTACUT_U06_CACHE/summary/baseline/` 및 `repro/baseline/`에 보존):

1. **원인 분해 (Baseline → Retest 1 → Retest 2)**:
   - **병목 A (`decoder.rs`)**: `decode_sequential`이 컷 경계마다 동기 `ClipSequentialPipe::open`(`ffmpeg`)를 호출해 `33.7~60.8ms` 지연 → `prewarmed_pipes` 백그라운드 선행 프리워밍 큐(+180프레임 룩어헤드, 시작 프레임 사전 프라이밍) 도입.
   - **병목 B (`audio_out.rs` + `server.rs`)**: `1024` 고정소수점 반올림 오차(48k/44.1k 변환 시 선형 드리프트) 및 벽시계 단독 페이싱 → `1_048_576`(`1<<20`) 정밀도 상향, CoreAudio `played_hw_frames / hw_rate` 실측 기반 `clock_drift_ms` 폐루프 보정.
   - **병목 C (`server.rs` → Retest 2)**: Retest 1에서 120프레임마다 playback 루프 안에서 `/Volumes/HDD1`로 동기 `append_jsonl`을 flush해 `seq=240/600/1080/1320`에서 `73~361ms` 디스크 정지 발생 → 루프 종료 후 일괄 flush로 전환.

| 단계 | `L-TL400` 드롭 | `L-TL500` 드롭 (`7,200f`) | 최대 연속 드롭 | 컷 경계 드롭 | `av_drift` p95 / max | `SC-06` 불일치 | Hard Gate | 스냅샷 |
|---|---|---|---|---|---|---|---|---|
| Baseline (`S4-DM`) | 42f | 140f | 4f | 96f | 41.67ms / 112.19ms | 0 / 6 | FAIL | `summary/baseline/` |
| Retest 1 (`S4-DM`) | 15f | 22f | 15f | 3f | 9.80ms / 361.72ms | 0 / 6 | FAIL | `summary/retest1/` |
| **Retest 2 (`S4-DM`)** | **0f** | **1f (0.014%)** | **1f** | **0f** | **8.71ms / 24.58ms** | **0 / 6** | **`PASS`** | `summary/retest2/` |

---

## 5. Neon vs Astra R11 차이 및 실제 적용 기록

- **일치 구현**: 동일 바이너리 릴리스 CLI 분기, 합성 전용 입력 동결(`seed 20261215`, 640×366 H.264 `-g 15`, 48kHz PCM), Metal vs FFmpeg 픽셀 대조(`0.00 diff`), epoch 기반 구프레임 폐기, 메모리 버퍼 JSONL 기록(`memory -> flush`).
- **Neon 기준 적용(`OPEN-R11-1~7`)**: 2-티어 게이트(Hard Gate vs Soft p95, `edit_ui_overhead <= 16ms`와 `engine_core` 분리), 비컷 단발 1f 경고(`WARN_SINGLE_DROP`), `spike/u06-surface/` 독립 워크스페이스 격리, U05 `-g 15` 프록시 우선 유지, `H-01`~`H-04` `PENDING_HUMAN_CHECK` 분리.
- **미실측/이연 경계**: HTML 투명 WKWebView 오버레이 교차 24회 및 800 창 왕복(`ASTRA §5`), `500` 고유 원본 디스크 풀(`SRC500` 미존재, `L-POOL500` 카탈로그 순환 50스위치로 대체)은 본 스파이크 범위 밖으로 기록하며 U07/차후 과제로 승계한다.

---

## 6. 사람 확인 체크리스트 (`H-01` ~ `H-04`)

자동 측정으로 대체·위장하지 않고 아래 4항목을 모두 `PENDING_HUMAN_CHECK`로 유지한다:

| ID | 항목 | 상태 | 관찰 메모 / 실행 방법 |
|---|---|---|---|
| `H-01` | macOS 한글 IME 실입력(‘가창’ 조합·확정·Esc 취소·Space/방향키 단축키 비누수) | `PENDING_HUMAN_CHECK` | `u06_host --combo S4-DM --surface detached --timeline dom --autorun off` 기동 후 수동 확인 |
| `H-02` | V28UE(5K 2x) ↔ LG QHD(1x) 물리 모니터 드래그·창 배율/좌표/포커스 복귀 | `PENDING_HUMAN_CHECK` | 자동 계측은 Display 2(`1x 75Hz`) 고정 실행; 주/보조 모니터 간 실드래그 사람 확인 필요 |
| `H-03` | 60초 실청취 A/V 싱크·끊김 및 타임라인 스크롤/스크럽 체감 | `PENDING_HUMAN_CHECK` | 자동 `av_drift_max=24.58ms`, `underrun=0` 확인; 실청각·체감 확인 대기 |
| `H-04` | `ADR-05` 최종 잠금 서명 (`PROPOSED_PENDING_HUMAN_CHECK` → `ACCEPTED`) | `PENDING_HUMAN_CHECK` | `H-01`~`H-03` 통과 확인 후 Muse/오퍼레이터 잠금 |

---

## 7. U07 (`M3` 수동 실창) 이관 계약 & 재검토 트리거

1. **승격 컴포넌트 경계**:
   - **데스크톱 셸 (`src-tauri/` 또는 네이티브 호스트)**: `spike/u06-surface/host/src/{metal_preview.rs, audio_out.rs, decoder.rs, overlay.rs, server.rs}` 의 Metal `Detached` 미리보기 창, CoreAudio 48kHz 마스터 시계, 룩어헤드 프리워밍 디코더 파이프, epoch 취소, macOS App Nap 해제·비가시 모니터 감지 가드를 정식 셸 계층으로 이관.
   - **프런트 (`src/`)**: `spike/u06-surface/web/components/{TimelineDom.svelte, DetachedController.svelte, ConflictModalAndIme.svelte}` 및 `web/lib/telemetry.ts`·타입 계약을 U07 `KEYMAP-UX-SPEC`과 통합.
2. **엔진 코어 및 디코더 백로그**:
   - `montacut-core` 500컷 편집 코어 레이턴시(`edit_engine_core_p95_ms = 98.02ms`): `validate_project` 부분 검증 및 `canonical_state_hash` 증분 해싱으로 `<= 50ms` 단축 필요.
   - `SC-04` 랜덤 스크럽(`51ms`, `decode_p95 = 45.87ms`): 매 시크마다 새 `ffmpeg` 프로세스 기동 대신 상주 디코더 세션(VideoToolbox / libavcodec) 또는 필요 시 `-g 1` all-I 프록시 키프레임 전환 검토.
3. **재검토 트리거**:
   - `H-01`~`H-03`에서 분리 창 포커스·한글 IME·5K↔QHD 스케일 결함 발견 시 `S2-EM` 기반 네이티브 합성/재시험 재검토.
   - `U13` Windows(Direct3D12/WASAPI)/Linux(Vulkan/PipeWire) 이식 시 분리 창 Z-order/DPI 이동 및 하드웨어 디코드 재검증.
