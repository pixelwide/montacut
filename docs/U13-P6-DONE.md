# U13-P6 완료 보고 — 크로스컴파일 매트릭스 · 오프라인 권리/SBOM 감사 · 보호해시 단일화

1. **기준선 / 워커 / 기계**
   - 기준 커밋(`before`): `39e9493` (`par/cb-u13p6`, 보호 파일 9종은 설계서 §0.2 `7d93781` 기준 해시와 일치)
   - 완료 커밋(`after`): 이 문서를 포함한 `feat(par-cb): u13-p6 cross-check, sbom audit, protected hashes` 커밋 (정확한 해시는 `design-collab/CB-U13P6-DONE.md`에 기록)
   - 워커 라인: `Hydrogen` (CoralBricks DeepSeek, 신규 파일만)
   - 작업 기계: `mac1-worker` / 로컬 `node --test` 자체 검증 실행, 맥 2호기 고속 검수 명령은 Muse 실행 대기

2. **변경 파일 목록 (기존 파일 수정 0건, 전부 신규)**
   - `scripts/u13/cross_check_matrix.mjs`
   - `scripts/u13/cross_check_matrix.test.mjs`
   - `scripts/u13/audit_licenses_sbom.mjs`
   - `scripts/u13/audit_licenses_sbom.test.mjs`
   - `scripts/u13/verify_protected_hashes.mjs`
   - `scripts/u13/verify_protected_hashes.test.mjs`
   - `scripts/u13/protected_hashes.json`
   - `docs/U13-RIGHTS-AUDIT.md`
   - `docs/U13-D10-BOSS-DOCKET.md`
   - `docs/U13-P6-DONE.md`
   - §2.2 배타 소유권 위반 0건 (`engine/**`, `desktop/**`, `src/**`, 보호 파일 9종 무수정)
   - `node scripts/u13/verify_protected_hashes.mjs` → `PROTECTED_HASHES_OK checked=9 matched=9`, 종료코드 `0`

3. **맥 1호기 정적 점검 결과 (`cargo`/`npm run build`/`test-all` 미실행)**
   - `node --check scripts/u13/cross_check_matrix.mjs scripts/u13/audit_licenses_sbom.mjs scripts/u13/verify_protected_hashes.mjs` → 통과, 종료코드 `0`
   - `node --test scripts/u13/*.test.mjs` → 24 pass / 0 fail, 종료코드 `0`
   - `node scripts/u13/verify_protected_hashes.mjs` → 종료코드 `0`
   - `node scripts/u13/cross_check_matrix.mjs --skip-compile --out-dir /tmp/u13p6-cross` → 종료코드 `0` (맥1호기 `cargo` 금지 준수를 위해 컴파일 생략 모드; 기본 모드는 설치 타겟에 한해 오프라인 `cargo check` 실행)
   - `node scripts/u13/audit_licenses_sbom.mjs --out-dir /tmp/u13p6-sbom --write-docs` → 종료코드 `0` (`network_used=false`, `decision_status=OPEN-BOSS_UNDECIDED`)
   - `git diff --check` → 통과 (기존 파일 수정 0건)

4. **맥 2호기 고속 검수 명령 (Muse 실행 대기 · §3.6)**
   ```bash
   set -euo pipefail
   export CARGO_NET_OFFLINE=true CARGO_TARGET_DIR=/Volumes/montacut-vol/cache/montacut-cargo-target
   node scripts/u13/verify_protected_hashes.mjs
   node scripts/u13/cross_check_matrix.mjs --out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u13-p6
   node scripts/u13/audit_licenses_sbom.mjs --out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u13-p6
   ```
   - 자체 테스트: `node --test scripts/u13/*.test.mjs` (종료코드 `0`, 24/24 pass)
   - `montacut-vol` 잔여 용량: 맥 2호기 실행 시 `df -k /Volumes/montacut-vol >= 6 GiB` 확인 필요 (mac1에서는 미측정)

5. **실기 미검증 항목 (`UNVERIFIED` — 추정 PASS 0건)**

   | 항목 | 상태 | 근거 |
   |---|---|---|
   | Windows MSVC / Linux x86_64 / Linux aarch64 컴파일·실행 | `TARGET_STD_NOT_INSTALLED (UNVERIFIED)` | `rustup target list --installed`에 3개 타겟 미설치, 네트워크 다운로드 0회 |
   | macOS `x86_64-apple-darwin` 런타임 | `RUNTIME_UNVERIFIED_ON_X86_64` | 컴파일 점검과 실기 실행은 별개 (`compile_only_not_runtime_verified: true`) |
   | Windows/Linux 실기 GUI·IME·코덱·자막 래스터 | `UNVERIFIED` | U13-H1 실기 전까지 고정 |
   | npm 라이선스 미기재 2건 | `UNKNOWN` (오프라인 lockfile 기준) | `package-lock.json`에 license 필드 없음, 네트워크 조회 금지 |
   | `desktop/Cargo.lock` 라이선스 미확인 117건 | `UNKNOWN_OFFLINE` | 로컬 cargo registry src 캐시에 메타데이터 없음, 네트워크 조회 금지 |
   | FFmpeg 라이선스 의무 법률 검토 | `OPEN` | 로컬 실측 `--enable-gpl`, `--enable-libx264` 확인만 수행 |
   | D10-1 ~ D10-5 (명칭·공개·라이선스·비용·배포) | `OPEN-BOSS_UNDECIDED` | 결정·선집행 0건, `docs/U13-D10-BOSS-DOCKET.md` 상정만 |

6. **D10 비결정 준수 확인**
   - 이름·공개·라이선스 채택·비용·배포 결정 0건 (`decision_status: "OPEN-BOSS_UNDECIDED"` 고정).
   - 삭제·배포·유료·외부 발송·공개·Hide·비밀/개인정보 입력 0건. 네트워크 호출 0건.
