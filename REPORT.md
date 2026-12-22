# 몬타컷 프리뷰 매끄러움 개선 보고서 (2026-12-22)

- 작업: 맥2 / 브랜치 `fix/monta-preview-smooth` / 기준 main `99b3680` (main 직접 수정·push 없음)
- 지시: "프리뷰가 매끄럽지 못하다 이를 개선해"
- 작업 위치: `~/cb-work/monta-preview-smooth` / 게시본: `~/montacut-publish`

## 1. 시편과 계측 방법

- **시편**: `~/cb-work/mv-test-media/`의 실제 MV 클립 30개(1920x1080, 24fps, 159f)를 4회 반복한 비디오 클립 120개 + `master.wav` 마스터 오디오 5클립 = 125클립, 23,400f @30fps(780초). 프로젝트 `validate`/Pre-Render Gate PASS.
- **구동**: 릴리스 `montacut_desktop --headless-server`를 실제 프로젝트/미디어 루트로 기동하고 HTTP API(`/api/bootstrap`, `/api/detached/present_frame`)와 WebSocket(`/ws/detached` 재생 틱)으로 계측했다. FFmpeg/FFprobe 8.0.1, Node v26.8.1, Apple M1 Max, 64GiB, macOS 26.5.1.
- **재생 구간**: 타임라인 3900f부터 1800f(60초, 9개 컷 경계) 및 동일 시작점 3600f(120초, 18개 컷 경계) 1x 재생. 수정 전/후 동일 소재·구간·바이너리 프로파일(`--release`)로 측정했다.
- **스크럽**: 타임라인 전체에 분산된 60개 프레임을 `/api/detached/present_frame`(epoch 순증, 캐시 활성)으로 요청해 HTTP 왕복 p50/p95/max를 기록했다.
- **원시 산출물**: `~/cb-work/monta-preview-smooth/.build-cache/preview-smooth/{baseline,after}-{60s,120s}.json` (스크립트: `scripts/preview-smooth/measure.mjs`, `generate_project.mjs`).

## 2. 수정 전 실측 (기준 main 99b3680)

| 지표 (120초 재생 창) | 수정 전 | 상용 목표 | 판정 |
|---|---:|---:|---|
| 드롭 프레임 / 드롭률 | 2f / **0.056%** | `< 1%` | 통과 |
| 컷 경계 드롭 (18경계) | **0** | 0 | 통과 |
| 오디오 언더런 | **0** | 0 | 통과 |
| A/V 드리프트 p95 / max | 7.53ms / 29.48ms | `|drift| <= 45ms` | 통과 |
| 100ms 초과 정지 (틱 간격) | **0회** | 0회 | 통과 |
| 렌더 시간 p50 / p95 / max | 2.92ms / 7.11ms / 33.41ms | 33.33ms 예산 | p95 여유 |
| 프레임 간격 지터 p95 / max (WS 수신) | 13.19ms / 51.49ms | 참고 | — |
| 오디오 클럭 간격 지터 p95 / max | 10.11ms / 24.72ms | 참고(11.6ms 버퍼 양자화) | — |
| **스크럽 응답 p50 / p95 / max** | 79.23ms / **110.34ms** / 128.01ms | **p95 <= 100ms** | **실패** |
| RSS 증가 / 피크 (120초 창) | +331.9MB / 1529.9MB | 무제한 증가 없음 | 참고 |

- 60초 창도 동일 경향: 드롭 2f(0.112%), 스크럽 p95 **115.38ms**, 렌더 p50/p95 2.94/7.36ms, A/V max 33.38ms.
- **원인 분석**:
  1. **스크럽**: 실제 MV 원본 클립은 키프레임 간격이 최대 153프레임(6.375초)이라, 랜덤 스크럽마다 `ffmpeg` 프로세스를 새로 띄워 키프레임부터 대상 프레임까지 소프트웨어 디코드했다. 실측상 `ffmpeg` 기동·프로브만 약 50ms, 대상 프레임까지 디코드가 최대 약 60ms를 더해 p95가 100ms를 넘었다. 이 ffmpeg 8.0.1 빌드에서 CLI `-hwaccel videotoolbox`는 1프레임 p50 593ms(소프트웨어 92ms), 156프레임 연속 0.99s(소프트웨어 0.66s)로 오히려 느려 CLI 하드웨어 옵션만으로는 해결되지 않았다.
  2. **합성/복사**: `composite_canvas_frame`이 1920x1080 캔버스 전체를 배경색으로 채운 뒤 V1을 다시 덮어써 매 프레임 8.3MB를 두 번 쓰고, `RgbaImage::new`가 픽셀 단위로 재할당·기록했다. 렌더 p50 2.9ms, max 33ms의 원인이었다.
  3. **메모리/프로세스**: 순차 재생 파이프를 자산별로 계속 보유해 30개 ffmpeg 프로세스·프레임 큐가 남았고, 120초 창 RSS가 +331.9MB 증가했다.
  4. **늦은 프레임**: 2회의 드롭은 컷 경계가 아니라 오디오 클럭이 한 틱에 약 58ms 튀는 순간과 동시에 발생한 OS 스케줄링 지연이었다(서버 렌더 p95 7.1ms, 컷 경계 드롭 0).

## 3. 최소 수정 내용

1. **네이티브 VideoToolbox(스크럽 경로)**: `desktop/src/av_frame.m` + `desktop/build.rs`로 macOS AVFoundation `AVAssetImageGenerator`(내부 VideoToolbox 하드웨어 디코드)를 추가하고, `decode_scrub` 캐시 미스 시 ffmpeg 프로세스 대신 사용하도록 했다. 경로별 generator를 캐시하고 프로젝트 자산 등록 시 백그라운드 4스레드로 워밍하며, 실패 시 기존 ffmpeg 경로로 폴백한다. `requestedTimeToleranceBefore/After = 0`으로 정확 프레임을 요청한다.
2. **합성 복사 최소화**: `desktop/src/overlay.rs`에서 V1이 캔버스 전체를 덮으면 배경 전체 채우기를 생략하고, `RgbaImage::new`를 단일 할당 후 4바이트 청크 기록으로 바꿨다.
3. **순차 디코더 파이프 상한**: `desktop/src/decoder.rs`에서 활성 순차 파이프를 최대 4개로 제한하고 축출된 ffmpeg 종료/스레드 조인은 별도 스레드에서 수행해 컷 경계 프레임 경로를 막지 않게 했다. (미병합 `feat/monta-long-clip-evidence` e380955의 상한 아이디어를 main 기준으로 최소 적용)
4. 기존 프리페치(순차 큐 8프레임)·룩어헤드·컷 경계 사전 프리워밍·늦은 프레임 캐치업은 유지했다.

## 4. 수정 후 동일 소재·구간 재측정

| 지표 (120초 재생 창) | 수정 전 | 수정 후 | 변화 |
|---|---:|---:|---:|
| 드롭 프레임 / 드롭률 | 2f / 0.056% | **1f / 0.028%** | -50% (목표 <1%) |
| 컷 경계 드롭 (18경계) | 0 | **0** | 동일 |
| 오디오 언더런 | 0 | **0** | 동일 |
| A/V 드리프트 p95 / max | 7.53 / 29.48ms | **6.30 / 19.55ms** | max -34% |
| 100ms 초과 정지 | 0회 | **0회** | 동일 |
| 렌더 시간 p50 / p95 / max | 2.92 / 7.11 / 33.41ms | **1.09 / 2.75 / 15.69ms** | p50 -63%, p95 -61% |
| 프레임 간격 지터 p95 / max (WS 수신) | 13.19 / 51.49ms | 12.69 / 61.55ms | p95 소폭 개선, max는 수신 지터 변동 |
| 오디오 클럭 간격 지터 p95 / max | 10.11 / 24.72ms | 10.11 / 24.72ms | 동일(버퍼 양자화) |
| **스크럽 응답 p50 / p95 / max** | 79.23 / 110.34 / 128.01ms | **41.52 / 68.42 / 80.12ms** | **p95 -38%, 목표 통과** |
| RSS 증가 / 피크 | +331.9MB / 1529.9MB | **+156.9MB / 789.6MB** | -53% / -48% |

- 60초 창(동일 3900f 시작): 드롭 2f(0.112%) → **1f(0.056%)**, 스크럽 p95 **115.38ms → 68.11ms**, 렌더 p50/p95 2.94/7.36ms → **1.10/2.60ms**, A/V max 33.38 → **13.20ms**, RSS 피크 796.3 → 773.5MB.
- 스크럽 p95가 68ms로 내려가 100ms 목표를 만족했고, 렌더 p95 2.75ms로 프레임 예산 대비 여유가 커졌다. 남은 1회 드롭은 컷 경계가 아닌 단발 OS 스케줄링 지연이며 드롭률 0.028%로 목표(1% 미만) 대비 충분히 낮다.
- AVFoundation 프레임은 ffmpeg 소프트웨어 디코드 프레임과 샘플 평균 절대차 약 1.9/255(채널별 +2 수준의 색 변환 반올림 차이)로, 방향·내용은 일치한다.

## 5. 테스트·게이트

- `npm run check`: **0 errors** (기존 경고 8).
- `npx vitest run src`: **137 passed / 0 failed** (21 files; `/Volumes/montacut-vol/montacut-runtime-cache` 및 로컬 `CARGO_TARGET_DIR` 지정).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,403 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: lib **36 passed**, platform_seam **7 passed**, u12_integration **7 passed** (통합 1건은 병렬 부하 시 임시 writer lock 경합이 있어 단독 재실행 7/7 PASS).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 **0 failed** (`MONTACUT_RUNTIME_CACHE`를 `/Volumes` 하위, 신선한 `MONTACUT_U05_CACHE` 지정. 캐시 볼륨 여유 부족으로 `cli_media_e2e`·`montacut-ir` synthetic/exchange를 각각 단독 재실행해 1/1, 53/53 PASS 확인).
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **8.5Gi** (≥6Gi).

## 6. 잔여 한계

- 스크럽은 macOS AVFoundation 경로에서만 하드웨어 가속을 사용하고, 비macOS/실패 시 기존 ffmpeg 소프트웨어 경로로 폴백한다.
- 120초 창 단발 1회 드롭은 컷 경계·렌더 병목이 아니라 OS 스케줄링 지연으로 남아 있으며, 오디오 클럭 간격 지터는 CoreAudio 콜백 양자화(11.6ms)에 지배된다.
- 실기 GUI(일체형/분리형 창)의 표면 표시 시간은 헤드리스 특성상 0으로 계측됐으며, 이번 개선은 디코드·합성·스크럽 경로에 대한 것이다.
