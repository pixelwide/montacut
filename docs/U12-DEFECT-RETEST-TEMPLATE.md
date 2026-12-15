# Montacut U12 결함·재시험 추적표 (`U12-DEFECT-RETEST-TEMPLATE`)

> 실사용 통합 검수(`U12a` / `U12b` / `U12c`) 중 발견되는 모든 기능 결함, Stop-Line 위반, 또는 성능 설계 천장 초과(`PERF_CEILING_EXCEEDED`)는 본 추적표에 등록하고, **수정 커밋 + 회귀 테스트 추가 + 재시험 통과 증거**가 모두 채워질 때까지 종결(`CLOSED`)하지 않는다.

---

## 1. 심각도 및 분류 기준

- `Blocker`: Stop-Line 위반(`master_audio_corrupted`, `lock_breach`, `unintended_change`, `undo_failure`), M5 크래시 복구 실패, 절대경로 누출, 100ms 이상 UI/화면 멈춤·오디오 언더런·입력 누락·드래그 잔상·RSS/디스크 무제한 증가.
- `Major`: 규격서 이식 누출(`PORT-*`), `NEEDS_HUMAN_PICK` 누락/강제 채우기, 레시피 이식 불일치, 실작품 렌더/싱크 결함.
- `Minor`: UX 문구/표시 오류, 템플릿 누락, 사소한 레이아웃 이상.
- `PerfWarning`: Hard Fail(< 100ms 등) 미만이지만 설계 천장(예: 500컷/20분 스크럽 33ms, 동시 부하 등)을 초과한 항목. 수치를 숨기지 않고 원인·ADR 후보와 함께 기록한다.

---

## 2. 결함·재시험 기록표

| 결함 ID | 발견 단위 (`U12a`/`U12b`/`U12c`) | 작품 구분 (`SYNTHETIC`/`MV_CHORUS_2ND`/`MV_FULL_SONG`/`SHORTS_REAL`) | 심각도 | 증상 및 재현 절차 | 근본 원인 (Root Cause) | 수정 커밋 (`commit_sha`) | 추가된 회귀 테스트 | 재시험 실행 명령 | 재시험 결과 (`OPEN`/`FIXED_PENDING_MAC2`/`PASS`/`FAIL`) | 영향 받는 사람 확인 (`H/M/C/R/S/L2`) |
|---|---|---|---|---|---|---|---|---|---|---|
| `DEF-U12-000` (예시행·삭제 금지) | `U12a` | `SYNTHETIC` | `Minor` | 예시 항목: 실 결함 발생 시 본 형식을 복사해 `DEF-U12-001`부터 번호 부여 | 템플릿 예시 | `-` | `-` | `-` | `OPEN` | `NONE` |

---

## 3. 성능 설계 천장 초과(`PERF_CEILING_EXCEEDED`) 및 ADR 후보 기록

> `OPEN-R16-4` 결정: 20분(36,000프레임) / 500컷 / 8트랙 동시 부하에서 설계 목표 천장(예: `worst_scrub_ms <= 33ms`, `worst_save_ms <= 20ms`)을 초과하되 Hard Fail 기준(`>= 100ms` UI/화면 정지, 오디오 언더런, 입력 누락, 드래그 잔상, RSS/디스크 무제한 누수) 미만인 경우, 임의로 기준을 완화해 합격으로 위장하지 않고 아래 표에 정직하게 기록한다.

| 항목 ID | 측정 항목 | 설계 목표 | 실제 측정 (`Mac 2`) | Hard Fail 여부 | ADR/최적화 후보 제안 | 상태 |
|---|---|---|---:|---|---|---|
| `PERF-CAND-001` | 500컷 20분 동시 부하 `p99` 스크럽/저장 지연 | `<= 33ms` / `<= 20ms` | `PENDING_MAC2_REVERIFY` | `PENDING_MAC2_REVERIFY` | 맥 2호기 실측치 확인 후 필요 시 워커 캐시·스냅샷 주기 ADR 작성 | `PENDING_MAC2_REVERIFY` |

---

## 4. 종결 체크리스트

- [ ] 모든 `Blocker` / `Major` 결함이 `PASS`로 전환되었는가?
- [ ] 회귀 테스트(`cargo test` / `vitest`)가 보호 파일·단언 완화 없이 추가되었는가?
- [ ] 영향 받은 사람 확인 항목(`H/M/C/R/S/L2`)이 재확인 예정(`PENDING_HUMAN_CHECK` -> 재실사)으로 반영되었는가?
- [ ] 최종 증거(`u12_evidence_summary.json`)가 재시험 결과를 반영해 재생성되었는가?
