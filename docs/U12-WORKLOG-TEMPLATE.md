# Montacut U12 실사용 일지 양식 (`U12-WORKLOG-TEMPLATE`)

> 본 일지는 **Montacut Level 2 실전 통합 검수**(U12a 합성·U12b 1차 실작품·U12c 교차 작품 통합)에서 사람 확인자와 자동 증거를 함께 기록하기 위한 정본 양식이다.
> **원칙**:
> 1. `auto_pass_prohibited`: 자동화 지표만으로 사람 확인(`H/M/C/R/S/L2`) 23건을 `PASS` 처리하지 않는다.
> 2. **원본 무변경 원칙**: 기존 MV 제작 파일·낙원당구장 원본·승인 HTP 사본의 해시는 실행 전/후가 100% 동일해야 한다.
> 3. **Metric-Not-Gate (ADR-09 / D9)**: 시간 계측 지표(`①`, `②`, `①-a`, `②-a`)는 실무 효율 관측 및 개선 참고용이며, 합격/불합격 게이트로 사용하지 않는다.
> 4. 개인정보·비밀 정보(실사용자 이름, 호스트명, IP, 홈 디렉터리 전체 경로, 계정 토큰 등)는 기록하지 않는다.

---

## 1. 세션 메타데이터

| 항목 | 값 |
|---|---|
| 일시 (ISO-8601) | `YYYY-MM-DDTHH:MM:SS+09:00` |
| 확인자 역할 태그 | `human-reviewer` |
| 실행 기기 태그 (`machine_tag`) | `mac2-muse` / `mac1-canonical` |
| 검증 단위 | `U12a` / `U12b` / `U12c` |
| 작품 구분 (`work_kind`) | `SYNTHETIC_U12A` \| `MV_CHORUS_2ND` \| `MV_FULL_SONG` \| `SHORTS_REAL` |
| 앱 커밋 SHA (`git_head`) | `<commit-sha>` |
| 보호 파일 9종 SHA-256 일치 | `PENDING_CHECK` \| `VERIFIED` |

### 입력 사본 및 원본 무변경 확인

| 역할 | 사본 식별자 (상대/비식별 경로) | 실행 전 SHA-256 | 실행 후 SHA-256 | 일치 여부 |
|---|---|---|---|---|
| 주 영상/마스터 사본 | `<copy-id>` | `<sha256>` | `<sha256>` | `OK` \| `MISMATCH` \| `MISSING_APPROVED_COPY` |
| 추가 사본 (오디오/쇼츠) | `<copy-id>` | `<sha256>` | `<sha256>` | `OK` \| `MISMATCH` \| `MISSING_APPROVED_COPY` |

---

## 2. D9 시간 계측표 (Metric-Not-Gate · ADR-09 준수)

> 주의: 아래 수치는 참고·개선 계측 지표일 뿐 합격 게이트가 아니다.

| 지표 ID | 항목 | 측정값 (ms) | 측정 조건 / 비고 |
|---|---|---|---|
| `D9-1` (`①`) | 사람 활성 수정 시간 (`human_active_ms`) | `0` | 순수 사람이 판단·클릭·수정 조작에 쓴 활성 시간 |
| `D9-2` (`②`) | AI 호출·렌더 대기 포함 전체 경과 (`elapsed_total_ms`) | `0` | 3단계 솔버 + 프리뷰 비교 + 로컬 렌더 포함 총 경과 |
| `D9-1a` (`①-a`) | 자동 후보 + 리뷰 수정 총시간 | `0` | U10/U12 자동 후보 생성 후 사람 선택·조정 완료까지 |
| `D9-2a` (`②-a`) | 처음부터 직접 수동 편집 비교시간 (`existing_manual_ms`) | `0` | 동일 구간을 처음부터 수동 타임라인 편집으로 완료한 기준 시간 |
| `D9-saving` | 참고 절감 비율 (`(②-a - ②) / ②-a`) | `-` | 합격 게이트 아님 (관측 메모 기재) |

---

## 3. 결함·무결성 0건 카운터 (Stop-Line / Zero-Leak)

| 카운터 | 기대값 | 관측값 | 판정 | 비고 |
|---|---:|---:|---|---|
| `master_audio_corrupted` | `0` | `0` | `PENDING_CHECK` | 마스터 WAV PCM 손상·드리프트 |
| `lock_breach` | `0` | `0` | `PENDING_CHECK` | L1~L4 / LOCK-05 침해 건수 |
| `unintended_change` | `0` | `0` | `PENDING_CHECK` | 승인 범위·트랙 외 의도치 않은 변경 |
| `undo_failure` | `0` | `0` | `PENDING_CHECK` | Undo/Redo + 재실행 4-State 불일치 |
| `abs_path_leak_count` | `0` | `0` | `PENDING_CHECK` | Project / RenderRecipe / Ruleset 내 절대경로 누출 |
| `ime_leak_count` | `0` | `0` | `PENDING_CHECK` | 한글 IME 조합 중 단축키 오동작 건수 |
| `stale_preview_count` | `0` | `0` | `PENDING_CHECK` | 커밋 이후 구프리뷰 잔존 건수 |

---

## 4. 성능·리소스 관측 기록 (20분/500컷·다중 부하)

> `PERF_CEILING_EXCEEDED`: 설계 천장을 넘은 수치는 숨기지 않고 경고로 기록하고 결함표·ADR 후보로 넘긴다. 단, `>= 100ms` UI/렌더 멈춤, 오디오 언더런, 입력 누락, 드래그 잔상, RSS/디스크 무제한 증가는 즉시 `FAIL`이다.

| 지표 | 관측값 | 설계 목표 / Hard Fail 한계 | 상태 (`OK` \| `PERF_CEILING_EXCEEDED` \| `HARD_FAIL` \| `NOT_RUN`) |
|---|---:|---|---|
| `worst_scrub_ms` (p95 / max) | `- / -` | 목표 `<= 33ms` / Hard Fail `>= 100ms` | `NOT_RUN` |
| `worst_ui_stall_ms` | `-` | 목표 `< 50ms` / Hard Fail `>= 100ms` | `NOT_RUN` |
| `audio_underrun_count` | `-` | Hard Fail `> 0` | `NOT_RUN` |
| `drop_frames` | `-` | Hard Fail: 입력 누락·비정상 드롭 지속 | `NOT_RUN` |
| `rss_start_mb` -> `rss_end_mb` (10회+ 샘플) | `- -> -` | 무제한 증가(`> 2x` 또는 단조 증가) 시 `HARD_FAIL` | `NOT_RUN` |
| `disk_delta_mb` / `montacut-vol` 여유 | `- / >= 6Gi` | `df < 6Gi` 시 `ENOSPC_GUARD` 차단 | `NOT_RUN` |

---

## 5. 증거 산출물 링크

- 자동 증거 요약 JSON: `outputs/u12/summary/u12_evidence_summary.json`
- U12 헤드리스 리포트: `outputs/u12/u12_harness_report.json`
- 사람 판정 내보내기 패키지: `outputs/u12/summary/u12_human_check_package.json`
- SW / HW 비교 렌더 산출물: `outputs/u12/<work_kind>/*.mp4`, `*.wav`, `*.recipe.json`
- 연결된 결함 번호 (`U12-DEFECT-RETEST-TEMPLATE.md`): `NONE` | `DEF-U12-...`

---

## 6. 사람 확인 체크박스 (23건 전체 · 자동 PASS 금지)

> 모든 항목의 초기 상태는 `PENDING_HUMAN_CHECK` 이다. 실제 맥 실창/실청취/실시청 후에만 `PASS` 또는 `FAIL`로 기입한다.

### A. U07 코어 조작·가독성 (`H-01` ~ `H-04`, 4건)
- [ ] `H-01` (`PENDING_HUMAN_CHECK`) 리타임·립싱크 보컬/안무 인지 정합성 확인 — 메모:
- [ ] `H-02` (`PENDING_HUMAN_CHECK`) 다해상도 실창 가독성 및 90% Safe Area 여백 확인 — 메모:
- [ ] `H-03` (`PENDING_HUMAN_CHECK`) 실제 편집 작업 중 키보드/마우스 조작감 확인 — 메모:
- [ ] `H-04` (`PENDING_HUMAN_CHECK`) Shorts/MV 다화면 종횡비 크롭·레터박스 정책 확인 — 메모:

### B. U08 HTP 후렴 1차 편집 (`M-01` ~ `M-05`, 5건)
- [ ] `M-01` (`PENDING_HUMAN_CHECK`) HTP 후렴 24fps→30fps 감각/리듬·스크럽 반응 실물 확인 — 메모:
- [ ] `M-02` (`PENDING_HUMAN_CHECK`) 프리뷰 vs 실렌더(SwBitExact / HwDecodeExact) 색상·프레임 일치 실물 확인 — 메모:
- [ ] `M-03` (`PENDING_HUMAN_CHECK`) 한글 IME 입력 + 단축키 전환 시 오동작 없음 실물 확인 — 메모:
- [ ] `M-04` (`PENDING_HUMAN_CHECK`) 타임라인 마우스 드래그/트림/리플/줌 조작감 실물 확인 — 메모:
- [ ] `M-05` (`PENDING_HUMAN_CHECK`) 마스터 오디오 vs 믹싱 출력 위상/립싱크 청취 확인 — 메모:

### C. U10/U11a 2차 리뷰 + 후보 적용 (`C-01` ~ `C-02`, `R-01` ~ `R-03`, 5건)
- [ ] `C-01` (`PENDING_HUMAN_CHECK`) 1차 잠금(L1~L4) 체감 보호 + 후렴 보컬/댄스 싱크 유지 — 메모:
- [ ] `C-02` (`PENDING_HUMAN_CHECK`) 2차 리뷰 후보안(안 1/안 2/안 3) 편집 리듬/서사 품질 평가 — 메모:
- [ ] `R-01` (`PENDING_HUMAN_CHECK`) 프리뷰 비교(전/후/번갈아) 전환 자연스러움 및 체감 동기 — 메모:
- [ ] `R-02` (`PENDING_HUMAN_CHECK`) 최종 승인 적용 후 실렌더 A/B 차이 및 컷 정밀도 확인 — 메모:
- [ ] `R-03` (`PENDING_HUMAN_CHECK`) 거절 사유·보호 잠금 누적·Undo 복원 UX 만족도 확인 — 메모:

### D. U11b 쇼츠 (`S-01` ~ `S-05`, 5건)
- [ ] `S-01` (`PENDING_HUMAN_CHECK`) 실제 낙원당구장 쇼츠 원본 1개 스튜디오 스테이징 및 9:16 리프레임 시각 구도 확인 — 메모:
- [ ] `S-02` (`PENDING_HUMAN_CHECK`) 한글 자막 줄바꿈·Safe Area 여백·가독성·IME 입력 실감 확인 — 메모:
- [ ] `S-03` (`PENDING_HUMAN_CHECK`) 대화/효과음/BGM 다중 트랙 믹싱 밸런스·페이드 청취 및 가이드 미노출 확인 — 메모:
- [ ] `S-04` (`PENDING_HUMAN_CHECK`) 프리뷰 vs 실렌더 9:16 결과물(SwBitExact/HwDecodeExact) 컷 전환 0f 체감 동기 확인 — 메모:
- [ ] `S-05` (`PENDING_HUMAN_CHECK`) LOCK-05 상대 타이밍 보호 규칙 체감 및 수동 Undo/Redo 복원 확인 — 메모:

### E. U12 Level 2 통합 판정 (`L2-01` ~ `L2-04`, 4건)
- [ ] `L2-01` (`PENDING_HUMAN_CHECK`) HTP 후렴 2차(U10-A08) + 전곡(U12-R01) 결과물 리듬/싱크/보컬 정합 실물 확인 — 메모:
- [ ] `L2-02` (`PENDING_HUMAN_CHECK`) 낙원당구장 실물 쇼츠(U12-R02) 9:16 자막/음성/리액션/리타임 품질 실물 확인 — 메모:
- [ ] `L2-03` (`PENDING_HUMAN_CHECK`) 규격서 이식 결과(`U12-R03`)의 창작 의도 부합성 및 `NEEDS_HUMAN_PICK` 수용성 확인 — 메모:
- [ ] `L2-04` (`PENDING_HUMAN_CHECK`) "다음 실제 MV·쇼츠 편집을 이 앱으로 끝까지 진행할 수 있는가?" 최종 Go/No-Go 서명 — 메모:

---

## 7. 최종 확인 요약

- 자동 게이트 상태: `NOT_RUN` \| `PARTIAL_AUTO_ONLY` \| `PASS` \| `FAIL`
- 실작품 사본 확보 상태: `MISSING_APPROVED_COPIES` \| `PARTIAL` \| `ALL_READY`
- 사람 확인 상태 (23건): `PENDING_HUMAN_CHECK` (`0 / 23` 완료)
- 최종 비고:
