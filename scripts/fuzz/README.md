# IR 명령 퍼즈 하네스 (`scripts/fuzz`)

Montacut IR 0.2.1 프로젝트(`fixtures/synthetic/exchange/mv_v0.project.json`)를 기준으로
편집 명령 무작위 시퀀스를 재생하고, 매 명령 뒤 불변식을 검사하는 시드 기반 퍼즈 하네스입니다.
Node.js 내장 모듈만 사용하므로 `npm install` 없이 실행됩니다.

## 구성

| 파일 | 역할 |
|---|---|
| `rng.mjs` | 시드 기반 결정적 난수(mulberry32), 정수/불리언/가중 선택/셔플 |
| `model.mjs` | IR 시간·프레임 변환, 기준 프로젝트 로드, 불변식 검사 |
| `commands.mjs` | 명령 실행기(실제 `ManualCommand`/후보 번들 명령 체계 기준) |
| `generator.mjs` | 상태 기반 명령 생성기와 `CorruptState` 자가진단 주입 |
| `shrink.mjs` | 실패 명령 시퀀스 델타 디버깅 축소(ddmin + 1-minimal) |
| `runner.mjs` | 퍼즈 캠페인 실행, 재생, 통계, 실패 리포트 |
| `fuzz_ir.mjs` | CLI 진입점 (`--seed`, `--steps`, `--runs`, `--fault`, `--out`, `--json`) |
| `fuzz_ir.test.mjs` | `node:test` 단위·CLI 테스트 |

## 지원 명령

명령 이름은 `engine/crates/montacut-core/src/command.rs`의 `ManualCommand`와
`ReviewBundle` 후보 연산을 따르며, 시간 필드는 결정적 재현을 위해 정수 프레임으로 표현합니다.

- 추가/삭제: `InsertClip`, `DeleteClip`, `AddSubtitle`, `DeleteSubtitle`
- 분할/교체: `SplitClip`, `ReplaceSameLength`, `OverwriteClip`
- 이동/트림/롤: `MoveClip`, `TrimEdge`, `RollEdit`
- 잠금: `LockHard`, `SetAiGuard`, `UnlockHard`
- 후보 채택: `ApplyCandidateBundle` (`SPLIT_CLIP`, `REPLACE_CLIP`, `TRIM_EDGE`, `MOVE_CLIP`, `DELETE_CLIP` + `auto_locks_on_accept`)
- 부가 편집: `SetClipAttachment`, `SetClipTransform`, `SetClipAudioMix`, `UpdateSubtitle`
- 정책/마커: `PromoteAsset`, `VerifyVocalAnchor`, `SetTrackMagneticMode`, `SetTrackExportEnabled`, `UpsertBeatMarker`, `DeleteBeatMarker`
- 자가진단 주입: `CorruptState` (`overlap|lock|length|reference`)

명령은 트랜잭션으로 적용됩니다. 거부된 명령은 프로젝트를 변경하지 않으며, 수락된 명령은
리비전 카운터와 `AI_GUARD` 스코프/지문을 갱신합니다.

## 불변식 검사

`checkInvariants(project, { before, command, directClipIds })`가 다음을 검사합니다.

- `time_overlap`: 같은 트랙 클립의 시간 겹침(승인된 전환으로 정확히 덮인 경우 제외), 범위 유효성
- `lock_violation`: `HARD_LOCK` 클립 불변, `AI_GUARD` 직접 편집만 허용/간접 변경 금지,
  잠금 스코프·참조·CPS(누적 보호 집합) 일관성, 잠금 형태
- `total_length`: `video_primary` 트랙의 `[0, target_duration)` 연속 커버리지와 총 길이 보존
- `reference_integrity`: 클립/트랙/에셋/자막/잠금/앵커/비트 참조와 중복 ID 무결성
- 추가 검사: `range_validity`(프레임 그리드, 소스 범위/길이), `asset_policy`(active/online, 트랙 종류),
  `output_policy`(가이드 트랙 미출력, 임베디드 오디오 음소거, 승인된 속도/프리즈 패드)

## 실행 예시

```sh
# 기본 캠페인 (시드 20261215, 5회 × 80명령)
node scripts/fuzz/fuzz_ir.mjs --seed 20261215 --steps 80 --runs 5

# 다른 시드로 더 길게, JSON 리포트 저장
node scripts/fuzz/fuzz_ir.mjs --seed cb-fuzz-1 --steps 200 --runs 20 \
  --out /tmp/cb-fuzz-report.json

# 실패 축소/JSON 리포트 경로 확인용: 1개 명령에 겹침 결함 주입
node scripts/fuzz/fuzz_ir.mjs --seed 20261215 --steps 40 --runs 1 \
  --fault overlap --json --out /tmp/cb-fuzz-overlap.json

# 다른 결함 종류: lock | length | reference
node scripts/fuzz/fuzz_ir.mjs --seed 7 --steps 30 --runs 1 --fault lock --json
```

- 정상이면 종료 코드 `0`, 불변식 위반이 발견되면 `1`을 반환합니다.
- 실패 시 원본 명령 시퀀스와 축소된 `shrunk_commands`, 위반 목록을 JSON 리포트에 담습니다.
- `--no-shrink`로 축소를 끌 수 있습니다.

## JSON 리포트 요약

```json
{
  "schema_version": 1,
  "harness": "montacut-ir-command-fuzz",
  "seed": 20261215,
  "steps": 40,
  "runs": 1,
  "fault": "lock",
  "base_project": "fixtures/synthetic/exchange/mv_v0.project.json",
  "ok": false,
  "stats": { "total_commands": 12, "accepted": 8, "rejected": 4, "by_type": {}, "accepted_by_type": {} },
  "runs_summary": [],
  "failures": [
    {
      "run_index": 0,
      "seed": 20261215,
      "step": 5,
      "failure_kinds": ["lock_violation"],
      "original_command_count": 6,
      "shrunk_command_count": 1,
      "shrink_attempts": 4,
      "original_commands": [],
      "shrunk_commands": [],
      "violations": [],
      "shrunk_violations": [],
      "shrunk_replay_ok": false
    }
  ]
}
```

## 테스트

```sh
node --test scripts/fuzz/fuzz_ir.test.mjs
# 또는 저장소 스크립트 테스트 전체
npm run test:scripts
```

테스트는 시드 재현성, 네 가지 핵심 불변식 검출, 잠금/후보 채택/트랙 정책/자막 명령,
축소 알고리즘(1-minimal 및 2명령 최소화), CLI 종료 코드와 JSON 리포트를 검증합니다.
