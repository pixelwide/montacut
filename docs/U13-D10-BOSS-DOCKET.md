# U13 D10 사장님 상정 목록 (결정 금지)

- decision_status: `OPEN-BOSS_UNDECIDED`
- 원칙: 이름·공개·라이선스·비용·배포(D10)는 사장님 결정 사항이며, 워커·Muse·Neon은 결정하거나 선집행하지 않는다.
- 근거: `DEV-U13-SPEC-NEON.md` §7 + `scripts/u13/audit_licenses_sbom.mjs` 오프라인 감사 결과.

## 실측 참고 수치 (감사 결과)

- npm 패키지 수: 320
- `engine/Cargo.lock` 패키지 수: 27
- `desktop/Cargo.lock` 패키지 수: 338
- FFmpeg `--enable-gpl`: 예
- FFmpeg `--enable-libx264`: 예

## 상정 목록 (D10-1 ~ D10-5)

### D10-1 — 명칭 (`Montacut` 가칭)

- **객관 사실**: 2026-12-15 1차 DB 조회: KIPRIS(`MONTACUT`·`몬타컷`·`MONTA CUT`) 0건, USPTO(`MONTACUT`) 0건, WIPO Global Brand Database(`MONTACUT`) 0건 (`BOSS-DECISIONS.md`).
- **미확인 / 리스크**: 유사 표장·도형 표장·미공개 출원·국가별 9류/42류 충돌을 보장하는 법률 의견이 아님; `.io` 등 도메인 일부 미확인.
- **사장님 상정 선택지 (결정 대기)**: (a) 내부 가칭 `Montacut` 유지 (비용 0, 외부 공개 전까지 유예) vs (b) 변리사 공식 상표 조사·출원 착수 (유료, 대외 브랜드 선점) vs (c) 대체 후보명 병행 검토

### D10-2 — 공개 범위

- **객관 사실**: 현재 제품 저장소 원격 `0` (완전 로컬 비공개), 외부 발송·공개 0건.
- **미확인 / 리스크**: 공개 시 소스·의존성·자산·이력 전체의 권리·보안·비밀정보 전수 감사 선행 필수.
- **사장님 상정 선택지 (결정 대기)**: (a) 내부 비공개 전용 유지 vs (b) 제한된 외부 테스트(비공개 바이너리) vs (c) 오픈소스 공개

### D10-3 — 라이선스 및 서드파티 권리 확인 목록

- **객관 사실**: 코드 실측: (1) `engine/Cargo.toml` 현행 `license = "UNLICENSED"`, `engine/` 의존성 3종(`serde`/`serde_json`/`sha2`, MIT/Apache-2.0) (2) `montacut-media`는 외부 `ffmpeg` 실행기를 호출하되 `SwBitExact`·`proxy`에서 `libx264`(GPL) 사용 (3) `subtitle_png.rs`는 macOS 시스템 폰트 `AppleSDGothicNeo.ttc`(재배포 불가, OS 참조만 허용) 사용 (4) `package.json`에 앱공장 스캐폴드 잔존 `@apps-in-toss/web-framework`, `@capacitor/*` 의존성 포함 (5) AI 모델 가중치 현 시점 0건. 본 감사 상세 수치는 `docs/U13-RIGHTS-AUDIT.md` 및 `sbom_summary.json` 참조.
- **미확인 / 리스크**: 외부 사용자 설치 FFmpeg 호출 vs LGPL-only FFmpeg+OpenH264/HW 번들 vs GPL 배포별 법무 검토 미완료; `desktop/Cargo.lock`·`package-lock.json` 전체 SBOM 원문 고지 의무 미확정; 향후 Phase B 모델 채택 시 개별 가중치 라이선스.
- **사장님 상정 선택지 (결정 대기)**: (a) 내부 전용 `UNLICENSED` + 사용자 설치 FFmpeg 호출 유지 vs (b) 배포 시 FFmpeg 미번들(사용자 설치 안내) + 자체 코드 라이선스(독점/Apache-2.0/MIT/AGPL-3.0) 선택 vs (c) LGPL FFmpeg + OpenH264/OS HW 전용 빌드 검증 후 번들 검토 *(법률 검토 필요)*

### D10-4 — 비용 집행 (실기 장비 · 서명 · 공증)

- **객관 사실**: 현재 보유 검증기: Apple Silicon macOS(맥 2호기 `mac2-muse`) 1종. Windows/Linux/Intel Mac/2소켓 CPU/2+ GPU 실기 미보유. 코드 서명·공증 미수행.
- **미확인 / 리스크**: Windows/Linux/다중 GPU 실기 구매 또는 클라우드 단기 대여 비용 미산정; Apple Developer ID(연 $99)·Windows 코드 서명 인증서(EV/OV 또는 Azure Trusted Signing)·공증 비용 미승인; 상표 변리사 비용 미산정.
- **사장님 상정 선택지 (결정 대기)**: 항목별 개별 예산 승인 상정: (1) Win/Linux/멀티GPU 실기 확보 방식(보유 장비 투입 vs 단기 클라우드 대여 vs 미검증 유지) (2) macOS/Windows 서명·공증 집행 시점 (3) 상표 법률 조사 집행 여부

### D10-5 — 배포 · 외부 발송 · 원격 저장소

- **객관 사실**: 로컬 Git 전용(`git remote | wc -l` = `0`), 패키징(`.dmg`/`.msi`/`.AppImage`) 미생성.
- **미확인 / 리스크**: 서명·공증 없는 바이너리는 macOS Gatekeeper / Windows SmartScreen 경고 발생; 원격 저장소 생성 전 비밀정보·경로 감사 필수.
- **사장님 상정 선택지 (결정 대기)**: (a) 로컬 전용·내부 `git archive` 인계 유지 vs (b) 비공개 사내 원격 저장소·서명 없는 사내 배포 vs (c) 정식 서명·공증·외부 배포 파이프라인 승인

## 비결정 확인

- 상태: `OPEN-BOSS_UNDECIDED` (모든 D10 항목 미결정)
- 라이선스 채택·배포 가능 선언 문구 없음.
