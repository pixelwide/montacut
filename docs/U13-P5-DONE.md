# U13-P5 완료 보고 — 하드웨어 프로브 · 다중 CPU/GPU 풀 스케줄러 · Level 3 실기표 수집기

1. **기준선 / 워커 / 기계**
   - 기준 커밋(`before`): `76ccca5` (`par/cb-u13p5`, 보호 파일 9종은 설계서 §0.2 기준 해시와 일치)
   - 완료 커밋(`after`): 이 문서를 포함한 `feat(par-cb): u13-p5 hardware probe, device pool, level3 matrix` 커밋 (정확한 해시는 `design-collab/CB-U13P5-DONE.md`에 기록)
   - 워커 라인: `CoralBricks DeepSeek` (DeepSeek-B 소유 범위, 신규 파일 중심)
   - 작업 기계: `mac1-worker` / 로컬 `montacut-bench` 단위 테스트 실행, 맥 2호기 고속 검수 명령은 Muse 실행 대기

2. **변경 파일 목록 및 소유권 확인 (§2.2 위반 0건)**
   - `engine/crates/montacut-bench/src/hardware_probe.rs` (신규)
   - `engine/crates/montacut-bench/src/device_pool.rs` (신규)
   - `engine/crates/montacut-bench/tests/hardware_and_pool.rs` (신규)
   - `scripts/u13/collect_level3_matrix.mjs` (신규)
   - `docs/U13-LEVEL3-MATRIX-TEMPLATE.md` (신규)
   - `docs/U13-P5-DONE.md` (신규)
   - `engine/crates/montacut-bench/src/lib.rs` (신규, 최소 연결 선언만)
     - **사유**: 기존 `montacut-bench`에는 `lib.rs`가 없고 `main.rs` 내부 `mod generator; mod runner;`만 있었다. 통합 테스트 `tests/hardware_and_pool.rs`에서 `hardware_probe`/`device_pool`을 중복 include 없이 공유하기 위해 `pub mod device_pool; pub mod hardware_probe;` 두 줄만 담은 `lib.rs`를 추가했다. `main.rs` 및 기존 `generator.rs`/`runner.rs`는 무수정이며 기존 바이너리·테스트 동작을 바꾸지 않는다.
   - §2.2 배타 소유권 위반 0건 (`engine/crates/montacut-{ir,core,cli,media,solver}/**`, `desktop/**`, `src/**`, 보호 파일 9종 무수정)
   - `node scripts/u13/verify_protected_hashes.mjs` → `PROTECTED_HASHES_OK checked=9 matched=9`, 종료코드 `0`

3. **맥 1호기 정적 점검 결과**
   - `node --check scripts/u13/collect_level3_matrix.mjs` → 통과, 종료코드 `0`
   - `node scripts/u13/collect_level3_matrix.mjs --machine-tag mac2-muse --out-dir /tmp/u13p5-matrix-test` → 종료코드 `0`, `matched=L3-MAC-ARM measured=1 unverified=6` (로컬 arm64 머신에서 명세 예시 태그로 실행)
   - `git diff --check` → 통과
   - `node scripts/u13/verify_protected_hashes.mjs` → 통과
   - `npm run build`/`test-all` 미실행. `cargo`는 아래 `montacut-bench` 단위 테스트 1회만 실행.
   - 테스트 전 부하 확인: `uptime` load average `3.26 3.69 3.74` (16 logical cores), `df -k /Volumes/HDD1` 여유 `1,336,646,660 KiB` (약 66% 사용). `/Volumes/montacut-vol`은 mac1에 마운트되어 있지 않아 미측정.

4. **단위 테스트 결과 (§3.5 고속 검수 대상)**
   - 명령:
     ```bash
     cd engine && CARGO_NET_OFFLINE=true cargo test -p montacut-bench --test hardware_and_pool --locked --offline
     ```
   - 종료코드: `0`
   - 결과: `11 passed; 0 failed; 0 ignored` (테스트 실행 `0.38s`, 컴파일 포함 `1m 55s`)
   - 커버 내용:
     - 실측 프로브: `os`/`arch`/논리 코어/메모리/GPU/FFmpeg HW 코덱 필드, PII(홈 경로) 미포함, JSON 왕복
     - macOS sysctl 파싱 및 탐지 실패 시 `None`
     - macOS `system_profiler` GPU 파싱: 이름 sanitize, display serial 미포함
     - Linux `lspci` GPU 파싱: GPU 외 항목 제외
     - FFmpeg `-encoders`/`-decoders` 파싱: HW 코덱만 추출·정렬·중복 제거
     - `CompareMode::SwBitExact`: `threads=1`, `gpu=none` 강제 고정
     - 가상 2 CPU(2소켓 표현)·2 GPU 토폴로지: 라운드로빈 분배 및 작업 쏠림 방지(스큐 `<= 1`)
     - 오류 격리: 실패 GPU 격리 후 다음 정상 GPU로 현재 작업 재시도, 전체 장치 소진 시 무패닉 실패 기록
   - 맥 2호기 고속 검수 명령 (Muse 실행 대기):
     ```bash
     set -euo pipefail
     export CARGO_NET_OFFLINE=true CARGO_TARGET_DIR=/Volumes/montacut-vol/cache/montacut-cargo-target
     (cd engine && cargo test -p montacut-bench --test hardware_and_pool --locked --offline)
     node scripts/u13/collect_level3_matrix.mjs --machine-tag mac2-muse --out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u13-p5
     ```

5. **실기 미검증 항목 (`UNVERIFIED` — 추정 PASS 0건)**

   | 항목 | 상태 | 근거 |
   |---|---|---|
   | `L3-MAC-X64` (Intel Mac) | `UNVERIFIED (NO_PHYSICAL_DEVICE)` | 실기 장비 없음, 스크립트가 자동 기록 |
   | `L3-WIN-NV` (Windows NVIDIA) | `UNVERIFIED (NO_PHYSICAL_DEVICE)` | 실기 장비 없음, 스크립트가 자동 기록 |
   | `L3-WIN-IA` (Windows Intel/AMD) | `UNVERIFIED (NO_PHYSICAL_DEVICE)` | 실기 장비 없음, 스크립트가 자동 기록 |
   | `L3-LNX-NV` (Linux NVIDIA/VAAPI) | `UNVERIFIED (NO_PHYSICAL_DEVICE)` | 실기 장비 없음, 스크립트가 자동 기록 |
   | `L3-MULTI-GPU` (2+ GPU) | `UNVERIFIED (NO_PHYSICAL_DEVICE)` | 실기 장비 없음, 스크립트가 자동 기록 |
   | `L3-MULTI-CPU` (2+ CPU 소켓) | `UNVERIFIED (NO_PHYSICAL_DEVICE)` | 실기 장비 없음, 스크립트가 자동 기록 |
   | 다중 GPU/CPU 처리량 배수 (`1.5x` / `1.4x`) | `UNVERIFIED_UNTIL_U13_H2` | 실기 `U13-H2` 전까지 `throughput_multiplier: null` 고정, 측정값 기록 금지 |
   | Windows/Linux 실제 프로브 탐지 (GPU/소켓/물리 코어) | `UNVERIFIED` | 코드 경로만 작성·파서 단위 테스트만 수행, 해당 OS 실기 실행 전 |
   | Windows/Linux 실기 GUI·IME·코덱·자막 | `UNVERIFIED` | `U13-H1` 실기 전까지 고정 |
   | `L3-MAC-ARM` U12c 사람 확인 | `U12c 사람 확인 대기` | 스크립트 행은 현재 머신 일치로 `MEASURED`이나 사람 확인 판정은 별도 게이트 |
   | 맥 2호기 Muse 고속 검수 | `PENDING_MUSE` | mac1 로컬 테스트만 수행, Muse 실행 전 |

6. **D10 비결정 준수 확인**
   - 이름·공개·라이선스 채택·비용·배포 결정 0건.
   - 삭제·배포·유료·외부 발송·공개·Hide·비밀/개인정보 입력 0건. 호스트명·사용자명·IP·시리얼·홈 경로 수집 0건 (`machine.pii_collected: false`).
