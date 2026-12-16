# U13-P1 완료 보고 — 경로 이식성 정리 & 경로 점검기

1. **기준선 / 워커 / 기계**
   - 기준 커밋(`before`): `18395cdb3d575fcf8b6a193826852f1dd3d6ade4` (`par/cb-u13p1`, 보호 파일 9종은 `7d93781` 기준 해시와 일치)
   - 완료 커밋(`after`): 이 문서를 포함한 `feat(par-cb): u13-p1 path portability` 커밋 (정확한 해시는 `design-collab/CB-U13P1-DONE.md`에 기록)
   - 워커 라인: `DeepSeek-A` (CoralBricks DeepSeek)
   - 작업 기계: `mac1-worker` / 로컬 경량 정적·Node 자체 테스트만 실행, 맥 2호기 고속 검수는 Muse 실행 대기

2. **변경 파일 목록 및 소유권 확인**
   - 신규:
     - `scripts/u13/check_path_portability.mjs` (점검기 + 내장 `node --test` 자체 테스트 5건)
     - `docs/U13-P1-DONE.md`
   - 수정 (`PATH-AUDIT.md` 등재 `/Volumes/HDD1` 기본값 라인):
     - `src/lib/ir/roundtrip.test.ts` — `BUILD_CACHE` 절대경로 제거, `MONTACUT_RUNTIME_CACHE` → `<os.tmpdir()>/montacut-runtime-cache` 폴백, `CARGO_TARGET_DIR`은 설정 시에만 전달
     - `engine/crates/montacut-cli/tests/cli_media_e2e.rs` — `MONTACUT_U05_CACHE` → `MONTACUT_RUNTIME_CACHE/u05` → `std::env::temp_dir()/montacut-runtime-cache/u05`
     - `scripts/u08/stage_htp.mjs` — `MONTACUT_HTP_SOURCE_ROOT` / `MONTACUT_HTP_AUDIO_DIR` / `MONTACUT_HTP_REF_MP4` / `MONTACUT_HTP_BASELINE_SHA` 환경변수화(기본값 빈 문자열), `audit-mac1`·`stage-copy` 실행 시 필수 환경변수 누락을 명확한 오류로 중단
   - 기본값 변경 문서화: 위 3개 파일은 이제 기계 고정 `/Volumes/HDD1` 기본값 없이 OS 임시경로(`os.tmpdir()` / `std::env::temp_dir()`) 또는 환경변수를 사용한다. `stage_htp.mjs`의 `audit-mac1`/`stage-copy`는 `MONTACUT_HTP_SOURCE_ROOT`, `MONTACUT_HTP_AUDIO_DIR`, `MONTACUT_HTP_REF_MP4`를 명시해야 한다. `audit-copy`/`verify-diff`/`init-project`는 `--copy-root`만으로 동작한다.
   - §2.2 배타 소유권 위반 0건: `engine/crates/montacut-media/**`, `src/lib/editor/**`, `src/components/**`, `desktop/**`, 보호 파일 9종 무수정.
   - `node scripts/u13/verify_protected_hashes.mjs` → `PROTECTED_HASHES_OK checked=9 matched=9`, 종료코드 `0`

3. **맥 1호기 정적 점검 결과 (`cargo`/`npm run build`/`test-all`/`ffmpeg` 미실행)**
   - `node --check scripts/u13/check_path_portability.mjs` → 통과, 종료코드 `0`
   - `node --test scripts/u13/check_path_portability.mjs` → 5 pass / 0 fail, 종료코드 `0`
   - `node scripts/u13/check_path_portability.mjs` → `PATH_PORTABILITY_OK scanned=182 whitelisted=15 findings=0`, 종료코드 `0`
   - 임시 루트에 `/Volumes/HDD1/cache` 파일 생성 후 `--root` 실행 → JSON `file:line` 출력 및 종료코드 `1` 확인
   - `stage_htp.mjs` 환경변수 경로 해석 스모크: `collectOriginalsManifestList()` 51건, `MONTACUT_HTP_REF_MP4`·`MONTACUT_HTP_SOURCE_ROOT` 반영 확인; 미설정 `audit-mac1`은 필수 환경변수 오류로 중단 확인
   - `git diff --check` → 통과, 종료코드 `0`

4. **맥 2호기 고속 검수 명령 (Muse 실행 대기 · 설계서 §3.1)**
   ```bash
   set -euo pipefail
   export CARGO_NET_OFFLINE=true CARGO_TARGET_DIR=/Volumes/montacut-vol/cache/montacut-cargo-target
   node scripts/u13/check_path_portability.mjs
   npx vitest run src/lib/ir/roundtrip.test.ts
   (cd engine && cargo test -p montacut-cli --test cli_media_e2e --locked --offline)
   ```
   - `montacut-vol` 잔여 용량: 맥 2호기 실행 시 `df -k /Volumes/montacut-vol >= 6 GiB` 확인 필요 (mac1에서는 미측정)

5. **실기 미검증 항목 (`UNVERIFIED` — 추정 PASS 0건)**

   | 항목 | 상태 | 근거 |
   |---|---|---|
   | 맥 2호기 고속 검수 (`vitest` roundtrip, `cli_media_e2e`) | `PENDING_MAC2_FAST_GATE (UNVERIFIED)` | 맥 1호기에서는 `cargo`/`vitest` 무거운 실행 생략 |
   | Windows/Linux 실기 경로 동작 | `UNVERIFIED` | U13-H1 실기 전까지 고정 |
   | `stage_htp.mjs` 실 HTP 원본 대상 `audit-mac1`/`stage-copy` | `UNVERIFIED` | 환경변수 경로 해석만 스모크 확인, 실원본 파일 접근은 맥 2호기/실환경 대기 |
   | `check_path_portability.mjs` 화이트리스트 외 잔여 항목 | `DEFERRED_BY_OWNERSHIP` | `PATH-AUDIT.md` A-1/B-1/B-4/B-5/C-1은 타 U13 단위 소유 파일이라 명시적 화이트리스트로 분리 |

6. **D10 비결정 준수 확인**
   - 이름·공개·라이선스·비용·배포 결정 0건.
   - 삭제·배포·유료·외부 발송·공개·Hide·비밀/개인정보 입력 0건. 원격 push 0건.
