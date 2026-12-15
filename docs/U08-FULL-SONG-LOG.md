# DEV-U08 Full-Song Trial Log (Level 2 — Separate Annex)

> **Status**: `DEFERRED_TO_L2 / NOT_RUN`  
> **Scope Separation (Muse R13 Issue 4 Decision)**:
> - **Level 1 (Mandatory U08 Completion Bar)**: Hold That Pose 30s chorus (`[905, 1625)` @ 24fps = `720f`, 46 active cuts + 3 WAVs + 2 quarantined/isolated). Covered in `DEV-U08a` + `DEV-U08b`.
> - **Level 2 (Full Song Annex, This Document)**: Separated into this annex so full-song sourcing/assembly does not block U08a/U08b. Full MV/Shorts integration is declared **only after both Level 2 MV and Level 2 Shorts pass**.

---

## 1. Pre-Requisites (NOT_RUN in U08a)

| 항목 | 현재 상태 | 충족 조건 |
|---|---|---|
| 전곡 마스터 WAV + 전체 구간 비트 그리드 | `DEFERRED_TO_L2 / NOT_RUN` | 전곡 마스터 WAV 해시 확정 + 다운비트/구간(`intro/verse/chorus/bridge/outro`) 경계 확정 |
| 후렴 외 파트(Intro/Verse/Bridge/Outro) 리뷰 컷 | `DEFERRED_TO_L2 / NOT_RUN` | 승인 사본 스테이징 + 46컷 외 추가 컷 `IngestManifest` 등록 및 무변조 SHA-256 감사 |
| 전곡 편집 시나리오(V0→V1→V2 + Lock + Render) | `DEFERRED_TO_L2 / NOT_RUN` | `OriginBinding` 기반 전곡 타임라인·`LOCK-01..05`·이중 출력(`SwBitExact`/`HwDecodeExact`) 완주 |

---

## 2. Run Records (`DEFERRED_TO_L2 / NOT_RUN`)

| Run ID | 범위(섹션/컷 수) | 실행 상태 | 자동 증거(`A-01`~`A-08`) | 사람 확인(`M-01`~`M-05`) | 비고 |
|---|---|---|---|---|---|
| `L2-MV-FULL-01` | Hold That Pose 전곡 (MV 7:4) | `DEFERRED_TO_L2 / NOT_RUN` | `NOT_RUN` | `PENDING_HUMAN_CHECK` | U08b Level 1 완료 및 후속 에셋 확보 후 개시 |
| `L2-SHORTS-01` | Hold That Pose Shorts 연계 (`U09` 범위) | `DEFERRED_TO_L2 / NOT_RUN` | `NOT_RUN` | `PENDING_HUMAN_CHECK` | Level 2 통합 선언은 MV/Shorts 양축 통과 시에만 허용 |

---

## 3. Baseline Reference Matrix (BOSS-DECISIONS D9 — Non-Gate Reference)

| 비교군 / 지표 | 목적 | 게이트 여부 | 상태 |
|---|---|---|---|
| `Method A` (수동 FCP / 수동 기준 편집) | 작업 시간·수정 횟수·정확도 대비 기준 참고 | Non-Gate (`D9`: 참고용) | `DEFERRED_TO_L2 / NOT_RUN` |
| `Method B` (단순 컷 연결 / Concat) | 연속 전환/오디오 기준 대비 | Non-Gate (`D9`: 참고용) | `DEFERRED_TO_L2 / NOT_RUN` |
| `Method C` (Montacut 제안 편집기) | 잠금 보호·무단 리타임 0·이중 출력 실측 | Non-Gate (`D9`: 참고용) | `DEFERRED_TO_L2 / NOT_RUN` |
| `Method D` (Beat/Role only 자동) | 비트·역할 기반 자동 대비 립싱크/감정 결함 참고 | Non-Gate (`D9`: 참고용) | `DEFERRED_TO_L2 / NOT_RUN` |
