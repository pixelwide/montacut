# U12a 완료 보고 (실사용 통합 자동 단위 — 스트레스·복구·이식·합성 쇼츠 후보 연동)

- 기준 커밋(before): `abea9215898c265256d1437d9d012a24f508699f`
- 완료 커밋(after): 본 문서 포함 U12a 소유 파일 로컬 커밋(`HEAD`는 `design-collab/DEV-U12A-DONE.md` 및 `git rev-parse HEAD` 참조)
- 작업 기계: `mac1-worker` (코드·경량 정적 점검·로컬 커밋 전용; `scripts/test-all.sh` / `cargo` / `npm test/build` / `ffmpeg` 미실행)
- 검증 기계: `mac2-muse` (**`PENDING_MAC2_REVERIFY`** — 아래 §2.2 맥 2호기 독립 검수 명령 참조)
- 채택 설계 정본: `/Volumes/HDD1/AI-Work/projects/montacut-experiment-20261215/design-collab/DEV-U12-SPEC-NEON.md` (`BOSS-DECISIONS.md` 정본 기준, Muse R16 판정)

---

## 0. OPEN 결정 반영 명세 (`OPEN-R15-6`, `OPEN-R16-1`~`5`)

| 항목 | 채택 결정 (Neon 기본안) | U12a 구현 근거 |
|---|---|---|
| `OPEN-R15-6` | 입력 독립 `U12a` 즉시 선행 후, 승인 HTP·쇼츠 사본 확보 시 `U10-A08`·`U11b` 실행해 `U12b`로 합류 | `run_u12_e2e`가 합성 `U12-A01..A08`을 선행 실행하고, `--u10-htp-copy` / `--u12-mv-copy` / `--u12-shorts-copy` 미전달 시 실작품 게이트를 `NOT_RUN(MISSING_APPROVED_*)`로 보존 |
| `OPEN-R16-1` | `U12a` → `U12b` → `U12c` 3단 분할 | `u12_evidence_summary.json` `sub_unit: "U12a"` 및 `WORKLOG`/`DEFECT-RETEST` 템플릿 3단계 구분 |
| `OPEN-R16-2` | `NEEDS_HUMAN_PICK` 하니스 래퍼 구현 (`engine/crates/**` 무수정 유지) | `desktop/src/u12_harness.rs::evaluate_ruleset_transfer_with_human_pick`가 `Stage1Summary.available_roles` vs `MontageRuleset.section_role_rules` 교차 검사 및 폴백(`fallback_order`)을 통해 누락 역할별 `NEEDS_HUMAN_PICK` 마커 산출 |
| `OPEN-R16-3` | `LEVEL_2_MV_ONLY` 중간 표기 금지, 3열 분리 표기(`auto`/`real`/`human`) | `src/lib/editor/u12Level2.ts` 및 `desktop/src/u12_harness.rs`의 8행 판정표는 `auto` / `real` / `human`을 분리하며 종합 상태는 `PENDING_REAL_WORKS_AND_HUMAN_CHECK` (또는 실패 시 `FAIL`, 전 3열 통과 시에만 `PASS`)로 고정 |
| `OPEN-R16-4` | 목표 지연 초과(`<=16ms`/`200ms`/`1000ms`)는 결함 재시험표/ADR 후보(`perf_warnings`) 처리, `>=100ms` 정지·음 끊김·데이터 손실·무제한 누수만 Hard Fail | `u12_harness.rs::run_u12_a02_perf_and_load` + `docs/U12-DEFECT-RETEST-TEMPLATE.md`에 `PerfWarning` / ADR 후보 기록 경로 분리 |
| `OPEN-R16-5` | 전곡 사본 용량 게이트는 `U12b` 착수 시 재판정; `U12a`는 `montacut-vol` 여유 `>= 6Gi` 및 최신 사본 1개 규칙 우선 적용 | `scripts/u12/run_u12_evidence.mjs` `ENOSPC_GUARD` (`free_kb < 6291456` 시 exit `28`) + `scripts/u12/prune_mac2_work.mjs` (`--dry-run` 기본, `--apply` 명시 시에만 구 사본 정리) |

---

## 1. 변경 파일 및 보호 파일 무결성 (`DEV-U12-SPEC-NEON.md §1.4` 배타 소유 범위)

### 1.1 소유 범위 내 생성/수정 파일

- **신규 파일 (8개)**:
  - `docs/U12-WORKLOG-TEMPLATE.md` — 전곡·쇼츠 실사용 일지 양식 (D9 Non-Gate 표, Level 2 0건 무결성 계수, 성능·오디오 지표, 23건 `PENDING_HUMAN_CHECK` 서명란)
  - `docs/U12-DEFECT-RETEST-TEMPLATE.md` — 결함 재시험표 양식 및 성능 천장(`PERF_CEILING_EXCEEDED`) / ADR 후보 기록표
  - `docs/U12A-DONE.md` — 본 완료 보고서
  - `desktop/src/u12_harness.rs` — `U12-A01`~`U12-A08` 자동 증거 하니스 + `U10-A08`/`U12-R01..R03` 경로 준비(`NOT_RUN` 유지) + `NEEDS_HUMAN_PICK` 래퍼 + `montacut.u12.evidence.v1` JSON 생성 + Level 2 8행 스코어카드 + 단위 테스트 5건
  - `desktop/tests/u12_integration.rs` — `u12_harness` 통합 테스트 5건 (`NEEDS_HUMAN_PICK`, 쇼츠 U10 후보+LOCK-05+자막, 오프라인 레시피 디렉토리 이식 재출력, M5 100회 중단·0.2.0 마이그레이션, 20분·500컷+Level 2 8행·23건 사람 확인)
  - `src/lib/editor/u12Level2.ts` — Level 2 8행 3열(`auto`/`real`/`human`) 순수 집계기, `LEVEL_2_MV_ONLY` 금지, 23건 `PENDING_HUMAN_CHECK` 불변화(`sanitizeAllHumanChecksPending`), 일지/결함표 검증기
  - `src/lib/editor/u12Level2.test.ts` — `u12Level2.ts` Vitest 단위 테스트
  - `scripts/u12/run_u12_evidence.mjs`, `scripts/u12/prune_mac2_work.mjs` — 맥 2호기 U12 증거 수집기(`>=6Gi` `ENOSPC_GUARD`, 1800s 워치독, 비PII `machine_profile`, 보호 SHA-256 대조) 및 최신 사본 1개 정리 유틸(`--dry-run` 기본)
  *(신규 파일 총 9개)*
- **수정 파일 (7개)**:
  - `desktop/src/lib.rs` (`pub mod u12_harness;`)
  - `desktop/src/server.rs` (`BootstrapResp.u12_human_checks`, `HostRuntimeConfig` U12 사본 경로 필드, `POST /api/u12/export_human_check`, `GET /api/u12/level2_matrix`)
  - `desktop/src/bin/montacut_desktop.rs` (`--headless-u12`, `--verify-reopen-u12`, `--u12-mv-copy`, `--u12-shorts-copy` CLI 플래그 및 헤드리스 디스패치)
  - `src/lib/editor/types.ts` (`BootstrapResp.u12_human_checks`)
  - `src/lib/editor/api.ts` (`exportU12HumanCheckPackage`, `fetchU12Level2Matrix`)
  - `src/components/editor/HumanCheckDrawer.svelte` (`l2` 통합 탭, 8행 판정표 미리보기, 23건 `PENDING_HUMAN_CHECK` 목록, 통합 내보내기 버튼)
  - `src/components/editor/EditorShell.svelte` (`u12Checks={boot.u12_human_checks ?? []}` 전달)

### 1.2 보호 파일 9종 SHA-256 대조 (`abea921`과 100% 일치)

| 파일 | 실측 SHA-256 (`mac1-worker`) | 상태 |
|---|---|---|
| `project.yaml` | `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699` | **불변 (일치)** |
| `scaffold.lock.json` | `2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad` | **불변 (일치)** |
| `scripts/test-all.sh` | `73ac477883c34bb4d57653f265917f0334bdfcb54e8ed9307a8609821d686488` | **불변 (일치)** |
| `package.json` | `6ab88c87852ba1424d896b5779dec60e42ff413e5b016fb9f3e19a2bce28b648` | **불변 (일치)** |
| `package-lock.json` | `0542e735d5a189589568244d853178ba0335450757c02c1140307b0936beca8e` | **불변 (일치)** |
| `engine/Cargo.toml` | `a599690b2d193505286c99c745da5b04d1a59efd5d64fa8f5f0410d897e9cec` | **불변 (일치)** |
| `engine/Cargo.lock` | `123d7796c2815bbb99ce0dbc8dda7245b2e8ec2abf7c23aa4994c123f0ce0ac` | **불변 (일치)** |
| `desktop/Cargo.toml` | `0203d50700a2c2d5aeee08ba69b494a376f8f2468ab9bd32c7e3d970cd01576d` | **불변 (일치)** |
| `desktop/Cargo.lock` | `ed05b5df1b0aefe729dc7e9be9554865e20686a29c43da018ac0314ec31c0a0b` | **불변 (일치)** |

- `engine/crates/**` 변경 건수: **0건** (`git diff --name-only engine/` 출력 0줄)
- 기존 MV 제작 파일 / 낙원당구장 쇼츠 원본 접근·사본 생성·수정 건수: **0건**
- 원격 저장소 개수: **0** (`git remote | wc -l` = `0`)

---

## 2. 점검 현황 (`mac1-worker` 정적 점검 완료 / `PENDING_MAC2_REVERIFY`)

### 2.1 맥 1호기(`mac1-worker`) 정적 점검 실측
- `node --check scripts/u12/run_u12_evidence.mjs` → **PASS** (`NODE_CHECK_OK`)
- `node --check scripts/u12/prune_mac2_work.mjs` → **PASS** (`NODE_CHECK_OK`)
- `git diff --check` → **PASS** (공백/충돌 마커 오류 0건)
- `git diff --name-only engine/` → **0줄**
- `shasum -a 256` (보호 파일 9종) → **9/9 일치**
- 실행 기계 분리 준수에 따라 맥 1호기에서 `cargo`, `npm run check/test/build`, `scripts/test-all.sh`, `ffmpeg`는 실행하지 않음 → 상태 **`PENDING_MAC2_REVERIFY`**

### 2.2 맥 2호기(`mac2-muse`) 독립 검수 재실행 명령 (Neon §4.2 순서, `6Gi` 게이트·최신 검수 사본 1개 규칙)

```bash
set -euo pipefail
: "${SHA:?}" "${ARCHIVE:?}" "${ARCHIVE_SHA256:?}"

# 0. 아카이브 SHA-256 검증
test "$(shasum -a 256 "$ARCHIVE" | awk '{print $1}')" = "$ARCHIVE_SHA256"

# 1. montacut-vol 여유 용량 >= 6Gi 게이트 (ENOSPC_GUARD, 6291456 KB)
df -h /Volumes/montacut-vol
FREE_KB=$(df -k /Volumes/montacut-vol | awk 'NR==2 {print $4}')
test "$FREE_KB" -ge 6291456 || { echo "ENOSPC_GUARD: < 6Gi free on /Volumes/montacut-vol"; exit 28; }

WORKDIR="/Volumes/montacut-vol/work/u12a-${SHA:0:7}"
mkdir -p "$WORKDIR/src" "$WORKDIR/logs"
tar -xf "$ARCHIVE" -C "$WORKDIR/src"
cd "$WORKDIR/src"

export CARGO_NET_OFFLINE=true
export CARGO_TARGET_DIR="/Volumes/montacut-vol/cache/montacut-cargo-target"
export MONTACUT_MACHINE_ID="mac2-muse"

# 2. 최신 검수 사본 1개 유지 규칙 확인 (dry-run 기본; 정리는 Muse 승인 후 --apply)
node scripts/u12/prune_mac2_work.mjs --work-root /Volumes/montacut-vol/work --keep-latest 1 --dry-run

# 3. 프론트엔드 · 엔진 · 데스크톱 전체 회귀 및 바이너리 빌드
npm ci --offline
npm run check
npm test
npm run build
./scripts/test-all.sh
cargo test --manifest-path desktop/Cargo.toml --locked --offline
cargo build --manifest-path desktop/Cargo.toml --release --bin montacut_desktop --locked --offline

# 4. U12a 자동 증거 수집 (U12-A01~U12-A08, 승인 사본 미확보 시 실작품은 NOT_RUN 유지)
node scripts/u12/run_u12_evidence.mjs \
  --machine-tag mac2-muse \
  --out-dir "$WORKDIR/u12-evidence" \
  --watchdog-secs 1800 \
  ${APPROVED_HTP_CHORUS_COPY:+--u10-htp-copy "$APPROVED_HTP_CHORUS_COPY"} \
  ${APPROVED_HTP_FULL_COPY:+--u12-mv-copy "$APPROVED_HTP_FULL_COPY"} \
  ${APPROVED_SHORTS_COPY:+--u12-shorts-copy "$APPROVED_SHORTS_COPY"}

# 5. 기존 U10 / U11a 회귀 재확인
node scripts/u10/run_u10_evidence.mjs --machine-tag mac2-muse --out-dir "$WORKDIR/u10-reg" \
  ${APPROVED_HTP_CHORUS_COPY:+--u10-htp-copy "$APPROVED_HTP_CHORUS_COPY"}
node scripts/u11/run_u11_evidence.mjs --out-dir "$WORKDIR/u11-reg" --watchdog-secs 900

# 6. 사후 여유 용량 확인
df -h /Volumes/montacut-vol
```

---

## 3. 실작품 완주 현황 (작품별 분리, 합산 금지 — `NOT_RUN` 정직 유지)

| 게이트 ID | 대상 | 상태 (`U12a` 종료 시점) | 비고 |
|---|---|---|---|
| `U10-A08_htp_chorus_2nd` | HTP 후렴 2차 실작품 | `NOT_RUN` (`MISSING_APPROVED_HTP_COPY`) | `--u10-htp-copy` 입력 시 실행 경로 준비 완료 (`U12b` 합류 예정) |
| `U12-R01_htp_full_song` | HTP 전곡(400~500+클립) | `NOT_RUN` (`MISSING_APPROVED_HTP_FULL_COPY`) | `--u12-mv-copy` 입력 경로·일지 양식 준비 완료 (`U12b` 합류 예정) |
| `U12-R02_nakwon_shorts` | 낙원당구장 실제 쇼츠 | `NOT_RUN` (`MISSING_APPROVED_SHORTS_COPY`) | `--u12-shorts-copy` 입력 경로·후보 연동 준비 완료 (`U12b` 합류 예정) |
| `U12-R03_cross_work_ruleset_transfer` | 타 곡/타 에피소드 실규칙 이식 | `NOT_RUN` (`MISSING_SECOND_APPROVED_WORK`) | `U12a`에서는 합성 Song B(`U12-A05`)로 검증 |

---

## 4. Level 2 8축 스코어카드 (자동 / 실소재 / 사람 확인 3열 분리)

| 축 | 자동 (`U12-A01..A08`) | 실소재 (`U10-A08`, `U12-R01..R03`) | 사람 확인 | 현재 행 판정 |
|---|---|---|---|---|
| 1. 장기 타임라인 안정성 (`U12-A01`) | `PENDING_MAC2_REVERIFY` | `NOT_RUN` | `PENDING_HUMAN_CHECK` (`M-01, L2-01`) | `PENDING_REAL_WORKS_AND_HUMAN_CHECK` |
| 2. 성능·동시 부하 천장 (`U12-A02`) | `PENDING_MAC2_REVERIFY` | `NOT_RUN` | `PENDING_HUMAN_CHECK` (`H-03, M-04, S-01`) | `PENDING_REAL_WORKS_AND_HUMAN_CHECK` |
| 3. 크래시/손상/이관 복구 (`U12-A03`) | `PENDING_MAC2_REVERIFY` | `NOT_RUN` | `PENDING_HUMAN_CHECK` (`C-02, R-03, S-05`) | `PENDING_REAL_WORKS_AND_HUMAN_CHECK` |
| 4. 오프라인 이식성 (`U12-A04`) | `PENDING_MAC2_REVERIFY` | `NOT_RUN` | `PENDING_HUMAN_CHECK` (`M-02, R-02, S-04`) | `PENDING_REAL_WORKS_AND_HUMAN_CHECK` |
| 5. 규칙/규격서 교차 일반화 (`U12-A05`) | `PENDING_MAC2_REVERIFY` | `NOT_RUN` | `PENDING_HUMAN_CHECK` (`L2-03`) | `PENDING_REAL_WORKS_AND_HUMAN_CHECK` |
| 6. 실편집 기능 완결성 (`U12-A06`) | `PENDING_MAC2_REVERIFY` | `NOT_RUN` | `PENDING_HUMAN_CHECK` (`M-05, R-01, S-02, S-03`) | `PENDING_REAL_WORKS_AND_HUMAN_CHECK` |
| 7. 회귀 100% 무결성 (`U12-A07..A08`) | `PENDING_MAC2_REVERIFY` | `NOT_RUN` | `PENDING_HUMAN_CHECK` (`H-01, H-02, H-04, C-01, M-03`) | `PENDING_REAL_WORKS_AND_HUMAN_CHECK` |
| 8. 실사용 완료 서명 (`ALL`) | `PENDING_MAC2_REVERIFY` | `NOT_RUN` | `PENDING_HUMAN_CHECK` (전 23건) | `PENDING_REAL_WORKS_AND_HUMAN_CHECK` |

---

## 5. 사람 확인 상태 (총 23건 — 자동 PASS 금지, 전부 `PENDING_HUMAN_CHECK` 고정)

- **U07 (4건)**: `H-01`, `H-02`, `H-03`, `H-04` → `PENDING_HUMAN_CHECK`
- **U08 (5건)**: `M-01`, `M-02`, `M-03`, `M-04`, `M-05` → `PENDING_HUMAN_CHECK`
- **U10 (5건)**: `C-01`, `C-02`, `R-01`, `R-02`, `R-03` → `PENDING_HUMAN_CHECK`
- **U11b (5건)**: `S-01`, `S-02`, `S-03`, `S-04`, `S-05` → `PENDING_HUMAN_CHECK`
- **U12 Level 2 신규 (4건)**: `L2-01`, `L2-02`, `L2-03`, `L2-04` → `PENDING_HUMAN_CHECK`

---

## 6. U13 인계 조건 충족 여부 및 잔여 리스크

- **U13 인계 가능 여부**: **아니오 (`NOT_READY`)** — 맥 2호기 `U12a` 컴파일/테스트/실행 검증(`PENDING_MAC2_REVERIFY`), 승인 실작품(`U12b`), 23건 사람 확인(`U12c`)이 남아 있음.
- **잔여 리스크**:
  1. 맥 1호기에서는 실행 분리 원칙상 Rust/Vitest/FFmpeg 컴파일·실행을 수행하지 않았으므로 맥 2호기 최초 실행 시 컴파일 또는 성능 경고(`PerfWarning`)가 발견될 수 있음 → 발견 시 `docs/U12-DEFECT-RETEST-TEMPLATE.md` 기반으로 보완 후 재시험.
  2. `montacut-vol` (20Gi) 용량 제약 및 전곡 사본 6Gi 상한 여부는 `U12b` 착수 시 실측 후 별도 판정(`OPEN-R16-5`).
