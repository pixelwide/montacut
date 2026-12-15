# Montacut AI Solver Pipeline (P2 정본 — 3단 결정적 솔버 계약)

- Status: Authoritative P2 Reference (`montacut-solver/0.1.0`, DEV-U09)
- Upstream Specs: `design-collab/DEV-U09U11-SPEC-NEON.md` (§1, OPEN-R14-4/5/6), `design-collab/DEV-U09U11-SPEC-ASTRA.md` (§1·2·4·5), `design-collab/BOSS-DECISIONS.md`
- Scope: MV / Shorts 독립 편집 엔진의 AI 후보 생성(A/B 분기 + `NoSolution` 증명) 계약. D9/NLE/웹서버 무결합.

---

## 1. 3단 파이프라인 구조 요약

```text
Stage 1 (로컬 결정적 전처리·자격 게이트)
  - Project 무수정 복제(Clone) 위에서 동작
  - beat_offset / manual_beats / delete_beat / vocal_anchor / segment_tag 오버라이드 반영
  - beat_grid_status == Missing + --master-wav 지정 시 순수 Rust 16-bit PCM WAV 에너지 플럭스 온셋 추출 -> PartialCuesOnly + beat_grid_unverified=true
  - UnusableQuarantined / Offline / ReferenceIsolated / ReserveUnselected / Unusable 태그 제외
  - Explicit tag 없을 때만 ActiveValid+Online 자산 암묵 세그먼트 폴백(require_explicit_tags=false일 때)
  - Canonical SHA-256 (`stage1_sha256`) 산출
        │
        ▼ Stage1Summary (타임스탬프/프레임 번호 구조적 제외)
Stage 2 (오프라인 규칙·가설 플래너 & 포터빌리티 게이트)
  - `validate_ruleset_gate`: `montacut_ir::lint::lint_ruleset` + 비어있지 않음/양수 분수 검증
  - 린트 실패 시 `RulesetLintFailed` 반환 -> **Stage 3 진입 자체 차단 (`stage3_entered=false`)**
  - `IntentPlannerPlugin` (`plan_hypotheses(&EditIntent, &MontageRuleset, &Stage1Summary)`)
    * `Stage1Summary`, `AbstractHypothesisPlan`, `PlannedSlotIntent`에 프레임/타임스탬프/초/`RationalTime`/`TimeRange` 필드 0개
    * 플러그인 실패·오류·잘못된 계획 시 `OfflineRulePlanner` A/B 규칙으로 자동 폴백 (`planner_fallback_used=true`)
        │
        ▼ [AbstractHypothesisPlan A, B]
Stage 3 (결정적 제약 검증·탐색 & Clone E2E 검증)
  - `BTreeMap` / `BTreeSet` 전용 (HashMap/HashSet, RNG, wall-clock 0개)
  - 사전 제약 검증(stale rev, target tracks, allowed_ranges, locks, CPS, adjacent transitions, <=3f flash frames)
  - 경계 분할(Allowed range + beat grid) 및 유한 DFS 탐색 (기본 노드 예산 `100_000`, 분할 슬롯 연속 동일 에셋 금지)
  - 각 후보 분기에 대해 `apply_bundles_on_clone` + `DiffEngine::diff_with_confirmations`(15개 불변식 전수 PASS) + 개별 번들 단독 적용 검증
  - A와 B는 서로 다른 rendered `frame_map_hash` 보장. 제2 대조안 불능 시 `SingleSolution` + `second_branch_blockers` 반환.
        │
        ▼ Compare & Serialize
SolverResult (`montacut_ir::canon::hash_value` 정수 정본 SHA-256 `canonical_sha256`, float 0개)
```

---

## 2. Stage별 입출력 및 불변 계약

### 2.1 Stage 1 (`stage1.rs`)
- 입력: `&Project`, `Option<&Path>` (`master_wav_path`), `&Stage1Overrides`
- 출력: `Stage1Context { prepared_project, eligible_segments, excluded_sources, wav_beats_generated, beat_grid_unverified, stage1_sha256 }`
- 불변 계약:
  1. 호출자 `Project`를 절대 변경하지 않는다 (`prepare_stage1`은 `project.clone()` 위에서만 작업).
  2. 격리(`UnusableQuarantined`), 오프라인/미온라인(`status != Online`), `ReserveUnselected`, `ReferenceIsolated`, `Usability::Unusable` 태그는 모두 `excluded_sources`로 기록되며 후보 풀에서 제외된다.
  3. WAV 온셋 추출은 외부 바이너리(`ffmpeg`/`ffprobe`)나 외부 DSP 크레이트 없이 순수 Rust integer energy flux(`16-bit PCM RIFF/WAVE`)로 수행된다.

### 2.2 Stage 2 (`stage2.rs`)
- 입력: `&Stage1Context`, `&EditIntent`, `&MontageRuleset`, `Option<&dyn IntentPlannerPlugin>`
- 출력: `Stage2Outcome::Planned { summary, plans, planner_fallback_used } | Stage2Outcome::LintFailed { diagnostics }`
- 구조적 차단:
  - `Stage1Summary`는 `sequence_kind`, `target_track_count`, `allowed_range_count`, `section_labels`, `available_roles`, `available_sub_roles`, `beat_count`, `vocal_anchor_count`, `has_verified_beats`만 포함한다.
  - `AbstractHypothesisPlan` / `PlannedSlotIntent`는 `target_role`, `preferred_sub_role`, `relative_weight: Fraction`, `AlignmentPolicy`, `max_cuts_hint`, `prefer_fresh_asset` 등 추상 비율·역할·정렬 정책만 표현한다. 타임스탬프·프레임 직접 생성을 타입 수준에서 금지한다.
  - 포터빌리티 린트(`lint_ruleset` + 구조 검증) 실패 시 Stage 3를 실행하지 않는다 (`stage3_entered == false`).

### 2.3 Stage 3 (`stage3.rs`)
- 입력: `&Stage1Context`, `&EditIntent`, `&[AbstractHypothesisPlan]`, `node_budget: usize`
- 출력:
  - `Stage3Outcome::Feasible { branches: [A, B], verifications: [VerA, VerB] }` (`VerA.frame_map_hash != VerB.frame_map_hash`, 모두 15 불변식 및 개별 번들 적용 PASS)
  - `Stage3Outcome::SingleSolution { branch, verification, second_branch_blockers }`
  - `Stage3Outcome::NoSolution { report: NoSolutionReport }` (`project_mutated == false`, `original_state_hash == after_state_hash`, `primary_diagnostics`, `excluded_candidates`, `manual_alternatives`)

---

## 3. 불능 사례(IMP-01 ~ IMP-20) ↔ IR `ConflictCode` 정본 매핑

| Case ID | 조건 | IR `ConflictCode` / 결과 |
|---|---|---|
| `IMP-01` | `allowed_ranges`가 HardLock 구간 내부 | `LockViolation` |
| `IMP-02` | `allowed_ranges`가 `AI_GUARD` 잠금 구간 내부 | `LockViolation` (`UNLOCK_AI_GUARD` 대안) |
| `IMP-03` | `allowed_ranges` 비어 있음 | `BoundaryIntrusion` |
| `IMP-04` | 역전/빈 `allowed_ranges` (`start >= end`) | `GapOrDuration` (+ `BoundaryIntrusion`) |
| `IMP-05` | `allowed_ranges`가 `target_duration` 초과 | `BoundaryIntrusion` (+ `GapOrDuration`) |
| `IMP-06` | `target_tracks` 비어 있거나 미존재 트랙 | `GapOrDuration` |
| `IMP-07` | `AudioMaster` / `AudioVocalGuide` / `AudioMrGuide`를 편집 대상 지정 | `GuideAudioLeak` |
| `IMP-08` | 후보 역할 자산이 전부 `UnusableQuarantined` | `UnusableOrIsolated` |
| `IMP-09` | 후보 역할 자산이 전부 `Offline` | `AssetOffline` |
| `IMP-10` | 모든 명시적 `SegmentTag`가 `Usability::Unusable` | `UnusableOrIsolated` |
| `IMP-11` | 슬롯 길이 대비 가용 소스 길이 부족 | `SourceShortage` |
| `IMP-12` | Human `VocalSyncAnchor`가 소스/슬롯 범위 밖 정렬 불가 | `SyncDrift` |
| `IMP-13` | 동일 테이크 내 상충하는 Human `VocalSyncAnchor` | `SyncDrift` |
| `IMP-14` | 미승인 `<= 3f` 플래시 프레임 구간 | `FlashFrame` |
| `IMP-15` | 분할 결과 `<= 3f` 잔여 플래시 조각 발생 | `FlashFrame` |
| `IMP-16` | 인접 전환/L-cut/스피드램프가 `guard_adjacent_transition` 잠금 경계 침범 | `BoundaryIntrusion` |
| `IMP-17` | 포터빌리티 규칙셋 린트 실패 | `SolverOutcomeKind::RulesetLintFailed` (`stage3_entered=false`) |
| `IMP-18` | `CumulativeProtectedSet` / `preserve_clip_id` 클립 부분 편집 | `LockViolation` |
| `IMP-19` | `intent.base_rev != project.current_rev` | `StaleRevision` |
| `IMP-20` | 유일 해 1개만 존재하고 대조 2안 불가 | `SolverOutcomeKind::SingleSolution` (`second_branch_blockers` 보고) |

---

## 4. `D_beat_role_only` 대조 기준선 (`baseline.rs`)
- 탐욕적(Greedy) 비트 분할 + 역할 일치만 수행(잠금·격리·오프라인·Unusable 태그·보컬 앵커 오프셋·길이 부족·중복 에셋 연속 방지·15 불변식 전부 미검사).
- AI 후보안(A, B)과 동일한 지표(`feasible`, `lock_violation_count`, `infeasible_slots`, `vocal_anchors_total`, `vocal_anchors_within_2f`, `designated_beats_total`, `designated_beats_within_1f`, `unique_assets_used`, `total_cuts`, `consecutive_same_asset_repeats`, `shot_diversity_permille`, `frame_map_hash`)로 비교한다.
- 모든 수치는 정수/퍼밀(`i64`/`usize`)로 기록하여 `SolverResult`의 `canonical_normalized` 해시 무결성을 유지한다.

---

## 5. U10(Apply/Review) 인계 스키마

`montacut-cli solve --out <result.json> --out-branch-a <br_a.json> --out-request-a <req_a.json>`:
1. `SolverResult.branches[i]` (`CandidateBranch`)는 `montacut-ir::model::CandidateBranch` 정본 타입 그대로 출력된다.
2. `--out-request-a` / `--out-request-b`는 `montacut_ir::canon::payload_hash(branch, selected_bundle_ids, &[])`를 미리 계산한 `ApplyRequest` (`ApprovalSource::CliHuman`)를 출력한다.
3. U10은 `montacut-cli store apply --dir <store> --intent <intent.json> --branch <br_a.json> --request <req_a.json>` 또는 `montacut_core::Session::apply_bundles`로 즉시 적용할 수 있다.
4. `montacut-cli solve-verify`로 적용 전후 15 불변식 및 `payload_hash` 무결성을 독립 재검증할 수 있다.
