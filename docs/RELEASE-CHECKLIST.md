# Montacut 릴리스 체크리스트 (초안)

- 작성일: 2026-12-16 KST
- 범위: **내부판(로컬 비공개 인계)** 과 **공개 후보(외부 배포 전)** 릴리스 점검 항목
- 기준: 이 워크트리 `par/cb-releasecheck`의 소스·문서·감사 기록. 이 문서는 체크리스트 초안이며 어떤 공개·배포·라이선스·비용 결정도 대신하지 않는다.
- 상태 표기:
  - `완료` — 소스/문서/자동 기록으로 근거가 확인됨 (실기·공개 승인을 뜻하지 않음)
  - `대기` — 아직 실행·수집·검증되지 않음
  - `사장님 승인 필요` — 공개·배포·유료·라이선스·명칭 등 D10 결정 또는 예산 승인 필요
- 원칙: 하지 않은 검증을 `완료`로 쓰지 않는다. `완료`도 릴리스 시점의 재현 기록을 대체하지 않는다.
- 참고 문서: `docs/U13-D10-BOSS-DOCKET.md`, `docs/U13-RIGHTS-AUDIT.md`, `docs/U13-P6-DONE.md`, `docs/template-provenance.md`, `docs/USER-GUIDE.md`, `docs/onestore-release.md`, `design-collab/HUMAN-CHECK-PACKAGE.md`, `design-collab/DEV-ROADMAP-JOINT.md`, `design-collab/BOSS-DECISIONS.md`

---

## 0. 현재 기준선 요약

| 항목 | 현재 사실 | 상태 | 근거 |
|---|---|---|---|
| 제품/저장소 | Montacut, Svelte 5 + Vite + Rust 데스크톱 호스트, 백엔드 없음, 로컬 Git 전용(`git remote` 0) | 완료 | `project.yaml`, `docs/architecture.md`, `docs/template-provenance.md` |
| 선택 플랫폼 | `project.yaml`: web만 `desired: true`, toss/android/ios는 `desired: false` | 완료(현 선언) | `project.yaml` |
| 릴리스 선언 | `release.yaml` 없음 (Factory release-mobile 채널 선언 미작성) | 대기 | 저장소 루트 `release.yaml` 부재 |
| 코드 라이선스 | `engine/Cargo.toml` `UNLICENSED`, `package.json`·`desktop/Cargo.toml` license 미기재 | 대기 | `docs/U13-RIGHTS-AUDIT.md` §2~4 |
| D10 결정 | D10-1~D10-5 모두 `OPEN-BOSS_UNDECIDED` | 사장님 승인 필요 | `docs/U13-D10-BOSS-DOCKET.md`, `design-collab/BOSS-DECISIONS.md` |
| 사람 확인 23건 | 23건 전부 `PENDING_HUMAN_CHECK` | 대기 | `design-collab/HUMAN-CHECK-PACKAGE.md` §5 |
| 실기 검증 | Apple Silicon macOS 1종만 실측, Win/Linux/Intel Mac/멀티 GPU·CPU 미검증 | 대기 | `docs/U13-LEVEL3-MATRIX-TEMPLATE.md`, `docs/U13-P5-DONE.md` |

---

## 1. 빌드·품질·보안

| ID | 항목 | 상태 | 근거 파일 |
|---|---|---|---|
| B-01 | 웹/프런트 정적 점검·테스트 명령 정의 (`check`, `test`, `test:scripts`, `build:web`) | 완료 | `package.json`, `project.yaml` |
| B-02 | 데스크톱 빌드 명령·실행 옵션 문서화 (`cargo build --release --bin montacut_desktop`) | 완료 | `docs/USER-GUIDE.md` §1, `desktop/Cargo.toml` |
| B-03 | **현 릴리스 후보 커밋 기준** 통합 빌드·테스트 재현 기록 (`npm run check`, `npm test`, `npm run build:web`, `scripts/test-all.sh`, desktop `cargo test/build`) | 대기 — 단위별 과거 기록은 있으나 현 HEAD 통합 릴리스 빌드 증거 미첨부 | `docs/U07B-DONE.md`, `docs/U12A-DONE.md`, `docs/U13-P3-DONE.md`, `docs/U13-P6-DONE.md` |
| B-04 | 보호 파일 9종 SHA-256 매니페스트·점검기 | 완료(도구·기준선) / 릴리스 직전 재실행 대기 | `scripts/u13/protected_hashes.json`, `scripts/u13/verify_protected_hashes.mjs`, `docs/U13-P6-DONE.md` |
| B-05 | 경로 이식성 점검기 (절대경로·구분자·대소문자 충돌 등) | 완료(도구) / 최종 후보 재실행 대기 | `scripts/u13/check_path_portability.mjs`, `scripts/preflight/cross_platform_preflight.mjs`, `docs/U13-P1-DONE.md` |
| B-06 | 개발 전용 의존성 보안 권고 기록 (`GHSA-w5hq-g745-h8pq`, dev-only) | 완료(기록) / 릴리스 전 재검토 대기 | `docs/npm-audit-dev.json`, `docs/template-provenance.md` |
| B-07 | 릴리스 후보 빌드 산출물(`dist/web`, `montacut_desktop`) 생성·해시 기록 | 대기 — 산출물은 `.gitignore` 대상, 릴리스 아티팩트 미생성 | `.gitignore`, `docs/template-provenance.md` |

---

## 2. 패키징·서명·공증

| ID | 항목 | 상태 | 근거 파일 |
|---|---|---|---|
| S-01 | macOS 서명·공증 예산/집행 결정 (Apple Developer ID 등) | 사장님 승인 필요 | `docs/U13-D10-BOSS-DOCKET.md` D10-4 |
| S-02 | Windows 코드 서명 인증서/서비스 예산·방식 결정 | 사장님 승인 필요 | `docs/U13-D10-BOSS-DOCKET.md` D10-4 |
| S-03 | macOS `.dmg`/앱 번들 패키징 및 코드 서명 | 대기 — 패키징 미생성, 서명 미수행 | `docs/U13-D10-BOSS-DOCKET.md` D10-5, `docs/template-provenance.md` |
| S-04 | macOS 공증(notarization)·stapling 및 Gatekeeper 실기 확인 | 대기 | `docs/U13-D10-BOSS-DOCKET.md` D10-4·D10-5 |
| S-05 | Windows `.msi`/설치본 패키징·서명·SmartScreen 확인 | 대기 | `docs/U13-D10-BOSS-DOCKET.md` D10-4·D10-5 |
| S-06 | Linux `.AppImage`/패키지 생성 | 대기 | `docs/U13-D10-BOSS-DOCKET.md` D10-5 |
| S-07 | 릴리스 아티팩트 체크섬·버전·커밋 SHA 기록 | 대기 | `docs/template-provenance.md` |
| S-08 | 서명·공증 없이 사내 배포할지 여부 결정 | 사장님 승인 필요 | `docs/U13-D10-BOSS-DOCKET.md` D10-5 |

---

## 3. 라이선스 고지·SBOM

| ID | 항목 | 상태 | 근거 파일 |
|---|---|---|---|
| L-01 | 오프라인 의존성·라이선스 감사 실행 및 SBOM 수치 기록 | 완료 | `docs/U13-RIGHTS-AUDIT.md`, `scripts/u13/audit_licenses_sbom.mjs`, `docs/U13-P6-DONE.md` |
| L-02 | npm 320개 패키지 라이선스 분포 확인 (MIT 243 등, `UNKNOWN` 2건) | 완료(수집) / `UNKNOWN` 2건 해소 대기 | `docs/U13-RIGHTS-AUDIT.md` §2 |
| L-03 | `engine/Cargo.lock` 27개 라이선스 확인 (`UNKNOWN` 0) | 완료 | `docs/U13-RIGHTS-AUDIT.md` §3 |
| L-04 | `desktop/Cargo.lock` 338개 라이선스 확인 (`UNKNOWN` 117건, 오프라인 캐시 한계) | 대기 — 네트워크/캐시 보완 조사 필요 | `docs/U13-RIGHTS-AUDIT.md` §4, `docs/U13-P6-DONE.md` §5 |
| L-05 | 앱 자체 라이선스 필드 확정 (`package.json`, `desktop/Cargo.toml` 미기재, `engine` `UNLICENSED`) | 사장님 승인 필요 (D10-3) | `docs/U13-D10-BOSS-DOCKET.md` D10-3, `docs/U13-RIGHTS-AUDIT.md` |
| L-06 | FFmpeg 사용 방식 결정: 사용자 설치 호출 유지 vs LGPL-only/OpenH264/OS HW 번들 | 사장님 승인 필요 (D10-3) | `docs/U13-D10-BOSS-DOCKET.md` D10-3 |
| L-07 | FFmpeg 실측 고지: 로컬 `ffmpeg 9.0.2`, `--enable-gpl`, `--enable-libx264`, `--enable-version3`, `--enable-nonfree` 아님 → GPL/LGPL 의무 검토 | 대기 — 법률 검토 미완료 | `docs/U13-RIGHTS-AUDIT.md` §5, `docs/U05-DONE.md` §8.2 |
| L-08 | 제3자 고지 파일(THIRD-PARTY-NOTICES 등) 작성·패키지 포함 | 대기 | `docs/U13-RIGHTS-AUDIT.md` §7 |
| L-09 | 시스템 폰트 참조 권리 확인 (macOS `AppleSDGothicNeo.ttc` 재배포 불가, Win/Linux 폰트 후보) | 대기 — OS 참조만 허용, 재배포 범위 확인 필요 | `docs/U13-RIGHTS-AUDIT.md` §6, `docs/U13-P2-DONE.md` |
| L-10 | 스캐폴드 잔존 의존성(`@apps-in-toss/*`, `@capacitor/*`) 유지/제거 결정 | 대기 | `package.json`, `docs/U13-D10-BOSS-DOCKET.md` D10-3 |
| L-11 | 향후 AI 모델 가중치 도입 시 라이선스 확인 (현재 0건) | 완료(현재 0건) / 도입 시 재확인 | `docs/U13-D10-BOSS-DOCKET.md` D10-3 |
| L-12 | 라이선스 채택·고지 의무 법률 검토 | 사장님 승인 필요 | `docs/U13-D10-BOSS-DOCKET.md` D10-3, `docs/U13-RIGHTS-AUDIT.md` §7 |

---

## 4. 개인정보·권리 확인

| ID | 항목 | 상태 | 근거 파일 |
|---|---|---|---|
| P-01 | 백엔드·계정·인증·결제·광고 없음, 로컬 저장 중심 구조 | 완료 | `project.yaml`, `docs/template-provenance.md`, `docs/architecture.md` |
| P-02 | 원격 저장소·외부 전송 0건(로컬 Git, 네트워크 호출 없는 감사) | 완료(현재 기준) | `docs/architecture.md`, `docs/U13-RIGHTS-AUDIT.md` |
| P-03 | 사람 확인 기록 비PII 규칙 문서화 | 완료(규칙) / 실제 기록 검증 대기 | `design-collab/HUMAN-CHECK-PACKAGE.md` §0.3, `docs/USER-GUIDE.md` |
| P-04 | 공개 전 소스·의존성·자산·이력 비밀정보·경로 전수 감사 | 대기 | `docs/U13-D10-BOSS-DOCKET.md` D10-2 |
| P-05 | 개인정보 처리방침/수집 항목·보관·삭제 안내 작성 (공개 배포 시) | 대기 | `docs/U13-D10-BOSS-DOCKET.md` D10-2, `docs/template-provenance.md` |
| P-06 | 승인 사본(HTP 후렴·전곡, 낙원 쇼츠)의 사용 범위·재배포 권리 확인 | 대기 — 현재 승인은 검증용 사본 반입 범위 | `design-collab/BOSS-DECISIONS.md` 2026-12-16, `design-collab/HUMAN-CHECK-PACKAGE.md` §0.1 |
| P-07 | 사람 확인 23건 기록·로그·내보내기에 비밀·개인정보 미기재 | 대기 — 실제 세션 기록 후 확인 | `design-collab/HUMAN-CHECK-PACKAGE.md` §4.2 |
| P-08 | 공개 범위 결정 (내부 비공개 / 제한 외부 테스트 / 오픈소스) | 사장님 승인 필요 (D10-2) | `docs/U13-D10-BOSS-DOCKET.md` D10-2 |

---

## 5. 사람 확인 23건 (`HUMAN-CHECK-PACKAGE`)

- 상태 요약: **23건 전부 `PENDING_HUMAN_CHECK`** (자동 `PASS` 금지). 패키지·수집기는 준비 완료, 사람 판정은 전부 대기.
- 공통 근거: `design-collab/HUMAN-CHECK-PACKAGE.md`, `docs/HUMAN-CHECK-COLLECTOR-DONE.md`, `scripts/human-check/collect_evidence.mjs`, `scripts/human-check/README.md`
- 사전 조건: 맥 2호기 빌드·승인 사본 반입. `htp-chorus-30s`는 반입 확인, `htp-full-song`·`nakwon-shorts-ep1`은 맥 2호기 반입 대기(`PENDING_MAC2_TRANSFER`). `C-01`/`C-02`, `R-01`/`R-02` 정의 문구 정본 확정 필요.

| # | ID | 묶음 | 상태 | 근거(주) |
|---|---|---|---|---|
| 1 | `H-01` | U07 한글 IME 실입력 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.1 |
| 2 | `H-02` | U07 물리 모니터 드래그·배율·Safe Area | 대기 (`PENDING_HUMAN_CHECK`, 2모니터 없으면 미검증) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.1 |
| 3 | `H-03` | U07 60초 실제 재생·A/V 동기 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.1 |
| 4 | `H-04` | U07 ADR-05 최종 잠금 수동 서명 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.1, `docs/ADR-05-SURFACE-SELECTION.md` |
| 5 | `M-01` | U08 HTP 후렴 비트 마커 수동 정정 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.2 |
| 6 | `M-02` | U08 가창 입모양 앵커 확인 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.2 |
| 7 | `M-03` | U08 실창만으로 2회 수정·저장·재열기·출력 완주 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.2 |
| 8 | `M-04` | U08 최종 출력 30.00초 전편 시청·청취 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.2 |
| 9 | `M-05` | U08 Level 1 알파 수동 서명 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.2 |
| 10 | `C-01` | U09/U10 후보 A/B 비교 효용 | 대기 (`PENDING_HUMAN_CHECK`, 문구 정본 확인 필요) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.3·§4.1 |
| 11 | `C-02` | U09/U10 개선 체감·불능/0-해/단일해 안내 | 대기 (`PENDING_HUMAN_CHECK`, 문구 정본 확인 필요) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.3·§4.1 |
| 12 | `R-01` | U10 동일 헤드 원안/A/B 즉각 전환 | 대기 (`PENDING_HUMAN_CHECK`, 문구 정본 확인 필요) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.3·§4.1 |
| 13 | `R-02` | U10 차이·종속·플래시·자동잠금·충돌 모달 복귀 | 대기 (`PENDING_HUMAN_CHECK`, 문구 정본 확인 필요) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.3·§4.1 |
| 14 | `R-03` | U10 실제 HTP 후렴 2차 수정 결과물 전편 시청·청취 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.3 |
| 15 | `S-01` | U11b 낙원 쇼츠 화자 구간·대사 끝 | 대기 (`PENDING_HUMAN_CHECK`, 사본 반입·U11b 완주 전제) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.4 |
| 16 | `S-02` | U11b 웃음/침묵 정지 타이밍 | 대기 (`PENDING_HUMAN_CHECK`, 동일 전제) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.4 |
| 17 | `S-03` | U11b 반전 첫 프레임·9:16 구도 | 대기 (`PENDING_HUMAN_CHECK`, 동일 전제) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.4 |
| 18 | `S-04` | U11b 한글 자막 줄바꿈·안전영역·가독성 | 대기 (`PENDING_HUMAN_CHECK`, 동일 전제) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.4 |
| 19 | `S-05` | U11b 대사·SFX·BGM 밸런스·페이드 (BGM 부재 정책 전제) | 대기 (`PENDING_HUMAN_CHECK`, 동일 전제) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.4 |
| 20 | `L2-01` | U12 전곡 MV·쇼츠 최종 출력물 전편 시청·청취 | 대기 (`PENDING_HUMAN_CHECK`, U12b 실작품 게이트 전제) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.5 |
| 21 | `L2-02` | U12 400~500컷 장시간 편집·재생 체감 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.5 |
| 22 | `L2-03` | U12 저장·강제종료·재열기·Undo/Redo·충돌 복귀 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.5 |
| 23 | `L2-04` | U12 규칙 이식·`NEEDS_HUMAN_PICK`·오프라인 재출력 | 대기 (`PENDING_HUMAN_CHECK`) | `design-collab/HUMAN-CHECK-PACKAGE.md` §2.5 |

- 서명 전 확인: `C-01`/`C-02`·`R-01`/`R-02` 정의 문구 정본 확정, `R-04` 범위 외 표기, U12b 자동 게이트·실작품 4종 PASS 확인.
- 수집기 자체 테스트(15/15)는 도구 검증이며 사람 확인 23건 판정이 아니다.

---

## 6. 실기 검증 (Windows / Linux / Intel Mac 등)

기준 표: `docs/U13-LEVEL3-MATRIX-TEMPLATE.md`, 수집기: `scripts/u13/collect_level3_matrix.mjs`, 교차 컴파일 점검기: `scripts/u13/cross_check_matrix.mjs`

| ID | 구성 | 현재 상태 | 근거 파일 |
|---|---|---|---|
| V-01 | `L3-MAC-ARM` (macOS ARM64, Apple Silicon) | 대기 — 스크립트 행은 실측 가능하나 사람 확인(`U12c`)·최종 릴리스 실기 기록 미완 | `docs/U13-LEVEL3-MATRIX-TEMPLATE.md` §1, `docs/U13-P5-DONE.md` §5 |
| V-02 | `L3-MAC-X64` (Intel Mac) | 대기 — `UNVERIFIED (NO_PHYSICAL_DEVICE)`, 컴파일 점검은 런타임 검증 아님 | `docs/U13-LEVEL3-MATRIX-TEMPLATE.md` §1, `docs/U13-P6-DONE.md` §5 |
| V-03 | `L3-WIN-NV` (Windows 11 x64 + NVIDIA) | 대기 — `UNVERIFIED (NO_PHYSICAL_DEVICE)` | `docs/U13-LEVEL3-MATRIX-TEMPLATE.md` §1 |
| V-04 | `L3-WIN-IA` (Windows 11 x64 + Intel/AMD GPU) | 대기 — `UNVERIFIED (NO_PHYSICAL_DEVICE)` | `docs/U13-LEVEL3-MATRIX-TEMPLATE.md` §1 |
| V-05 | `L3-LNX-NV` (Linux x64 + NVIDIA/VAAPI) | 대기 — `UNVERIFIED (NO_PHYSICAL_DEVICE)` | `docs/U13-LEVEL3-MATRIX-TEMPLATE.md` §1 |
| V-06 | `L3-MULTI-GPU` (2+ GPU) | 대기 — `UNVERIFIED`, 처리량 배수는 U13-H2 전 기록 금지 | `docs/U13-LEVEL3-MATRIX-TEMPLATE.md` §1~2 |
| V-07 | `L3-MULTI-CPU` (2+ CPU 소켓) | 대기 — `UNVERIFIED`, 처리량 배수는 U13-H2 전 기록 금지 | `docs/U13-LEVEL3-MATRIX-TEMPLATE.md` §1~2 |
| V-08 | Windows/Linux 타겟 컴파일 확인 (`rust-std` 미설치) | 대기 — `TARGET_STD_NOT_INSTALLED (UNVERIFIED)` | `docs/U13-P6-DONE.md` §5 |
| V-09 | Windows/Linux 실기 GUI·IME·코덱·자막 픽셀 래스터 | 대기 — `UNVERIFIED`, 비-macOS 오디오는 monotonic fallback | `docs/U13-P2-DONE.md` §5, `docs/U13-P3-DONE.md` §5, `docs/U13-P4-DONE.md` §5 |
| V-10 | 실기 장비 확보 방식·예산 (구매/클라우드 대여/미검증 유지) | 사장님 승인 필요 (D10-4) | `docs/U13-D10-BOSS-DOCKET.md` D10-4 |

---

## 7. 이름·상표·도메인 (D10)

| ID | 항목 | 상태 | 근거 파일 |
|---|---|---|---|
| N-01 | 1차 상표 DB 조회: KIPRIS(`MONTACUT`·`몬타컷`·`MONTA CUT`), USPTO(`MONTACUT`), WIPO(`MONTACUT`) 모두 0건 (2026-12-15) | 완료(1차 조회) — 법률 의견 아님 | `design-collab/BOSS-DECISIONS.md`, `docs/U13-D10-BOSS-DOCKET.md` D10-1 |
| N-02 | 유사 표장·도형 표장·미공개 출원·국가별 류 충돌 법률 조사·출원 | 사장님 승인 필요 (비용) | `docs/U13-D10-BOSS-DOCKET.md` D10-1·D10-4 |
| N-03 | 최종 제품명 확정 (`Montacut` 가칭 유지 vs 공식 조사/출원 vs 대체 후보) | 사장님 승인 필요 (D10-1) | `docs/U13-D10-BOSS-DOCKET.md` D10-1 |
| N-04 | 도메인 확인·등록 (`.io` 등 일부 미확인) | 사장님 승인 필요 (비용) | `docs/U13-D10-BOSS-DOCKET.md` D10-1 |
| N-05 | 공개 전 상표·도메인·패키지 메타데이터 일관성 최종 확인 | 대기 | `docs/U13-D10-BOSS-DOCKET.md` D10-1 |

---

## 8. 배포 채널

| ID | 항목 | 상태 | 근거 파일 |
|---|---|---|---|
| C-01 | 웹 빌드(`dist/web`) 대상 선언 | 완료(선언) / 릴리스 아티팩트 생성·검증 대기 | `project.yaml`, `README.md`, `docs/template-provenance.md` |
| C-02 | 데스크톱 바이너리 직접 배포 경로 | 대기 — 패키징·서명·공증·배포 절차 미확정 | `docs/USER-GUIDE.md` §1, `docs/U13-D10-BOSS-DOCKET.md` D10-5 |
| C-03 | `release.yaml` 작성 및 채널별 선택 검사·아티팩트 선언 | 대기 — 파일 없음 | 저장소 루트 `release.yaml` 부재, `AGENTS.md` |
| C-04 | Factory `release-mobile` 명령 사용 가능 상태(릴리스 선언 기반) | 대기 — `release.yaml` 없음 | `AGENTS.md`, `docs/onestore-release.md` |
| C-05 | ONE store 채널 준비 | 대기 — 관리 문서만 존재, 계정·SDK·서명키·제출 패킷 없음 | `docs/onestore-release.md` |
| C-06 | Toss/Android/iOS 채널 | 완료(현 선언상 대상 아님: `desired: false`) / 채널 추가는 사장님 승인 필요 | `project.yaml`, `docs/template-provenance.md` |
| C-07 | Google Play/App Store/ONE store 채널 선택·제출·심사·공개 | 사장님 승인 필요 | `docs/U13-D10-BOSS-DOCKET.md` D10-5, `AGENTS.md` |
| C-08 | 원격 저장소 생성·공개 여부 (현재 remote 0) | 사장님 승인 필요 (D10-5) | `docs/U13-D10-BOSS-DOCKET.md` D10-5, `docs/architecture.md` |
| C-09 | 배포 채널별 기기·스토어 수락 증거 분리 보관 (웹 빌드는 네이티브 수락 아님) | 대기 | `AGENTS.md`, `docs/template-provenance.md` |

---

## 9. 롤백·복구

| ID | 항목 | 상태 | 근거 파일 |
|---|---|---|---|
| R-01 | 릴리스 기준 커밋 SHA·버전·태그/보관 아카이브 기록 | 대기 — 릴리스 태그·아카이브 미생성 | `docs/architecture.md`, `.gitignore` |
| R-02 | 이전 릴리스 아티팩트·체크섬 보관 및 재설치 절차 | 대기 — 패키징 전 | `docs/U13-D10-BOSS-DOCKET.md` D10-5 |
| R-03 | 프로젝트 저장소 복구 구조(세대 스냅샷, `CURRENT`, `quarantine`, `backups`, 원자 커밋) | 완료(구현·단위 기록) / 릴리스 롤백 리허설 대기 | `docs/U04-DONE.md`, `docs/architecture.md` |
| R-04 | 손상 스냅샷 보존 원칙(사용자 확인 전 삭제 금지) | 완료(원칙·구현) | `AGENTS.md`, `docs/USER-GUIDE.md` §2, `docs/U04-DONE.md` |
| R-05 | 승인 사본 무결성(읽기 전용 `chmod 444`, 매니페스트 SHA-256) 복원 절차 | 대기 — `htp-full-song`·`nakwon-shorts-ep1` 맥 2호기 반입 전 | `design-collab/HUMAN-CHECK-PACKAGE.md` §0.1·§4.2 |
| R-06 | 구버전 바이너리로 최신 저장소 열기(다운그레이드 호환) 검증 | 대기 — 미검증 | `docs/U04-DONE.md` |
| R-07 | 롤백 발동 기준·책임자·내부판/공개판 절차 문서화 | 완료(본 절차 초안) / 실제 훈련 대기 | 본 문서 §9.1 |
| R-08 | 공개 배포 후 채널 롤백(스토어 버전 회수/비공개 전환) | 사장님 승인 필요 | `docs/U13-D10-BOSS-DOCKET.md` D10-5 |

### 9.1 롤백 절차 초안 (실행 전 승인 필요)

1. **기준선 고정**: 릴리스 후보 커밋 SHA, 보호 파일 해시, 빌드 명령·툴체인 버전, 아티팩트 SHA-256을 릴리스 기록에 남긴다.
2. **내부판 롤백**: 직전 정상 커밋/아티팩트로 되돌리고 `npm run check`, `npm test`, `npm run build:web`, desktop 빌드를 재현한 뒤 보호 파일 해시를 재확인한다.
3. **데이터 보존**: 롤백 전 프로젝트 저장소의 `CURRENT`/`generations`/`quarantine`/`backups`를 삭제하지 않고 백업한다. 손상 스냅샷은 사용자 확인 전까지 보존한다.
4. **승인 사본**: 매니페스트 SHA-256과 `chmod 444`를 대조해 원본·사본 변조 여부를 확인한다.
5. **공개판 롤백**: 채널별 이전 아티팩트 재배포/스토어 비공개 전환은 사장님 승인 후 수행하고, 채널별 증거를 별도로 기록한다.

---

## 10. 릴리스 게이트 요약

| 게이트 | 포함 범위 | 현재 상태 |
|---|---|---|
| **내부판 (로컬 비공개 인계)** | 현 후보 빌드·테스트 재현, 보호 해시 확인, SBOM 기록 확인, 롤백 절차·아티팩트 체크섬, 필요 시 사람 확인 23건(내부 알파 서명 포함) | 대기 — 최종 빌드 재현·아티팩트·사람 확인 기록 필요 |
| **공개 후보 (외부 배포 전)** | 내부판 전체 + 라이선스 결정·고지 파일·법률 검토, 개인정보/권리 확인, 서명·공증·패키징, Win/Linux/Intel Mac 실기, 명칭·상표·도메인, 배포 채널·원격 저장소, 공개 승인 | 사장님 승인 필요 + 다수 대기 |

- 공개·배포·유료·외부 발송·원격 저장소 변경은 모두 사장님 승인 범위다.
- 릴리스 직전 갱신 규칙: 항목을 `완료`로 바꿀 때 근거 파일 경로(또는 커밋 SHA·증거 JSON)를 함께 남긴다. 수정이 발생하면 영향받은 사람 확인 항목은 다시 `PENDING_HUMAN_CHECK`로 되돌린다.
