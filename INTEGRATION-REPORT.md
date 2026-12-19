# 몬타컷 완료 모듈 브랜치 통합 배치 BO 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bo` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BN 통합 (`cb/integrate-20261219-bn`, HEAD `ef1a36c2b710727d703bc3a0272461353a1c6901`, BN 독립 검수 통과·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-bo`
- 통합 커밋: `78d9fcc9d5827730ce7938433acb648c010dc0c5` (`feat: integrate batch BO clip group/ungroup module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BN `ef1a36c` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BN(검수 통과, 수정 커밋 없음) 이후 완료된 신규 모듈 1개를 중복 없이 BO에 통합했다.**

- BO 신규 통합 모듈: **1개**
  - `clipGroupUngroup` — 클립 그룹화·그룹 해제 (`src/modules/clip-group-ungroup.mjs`)
- BN까지 통합된 242개 모듈은 기준선에 그대로 승계했으며 중복 통합하지 않았다.
- 누적 구조(BO): `src/modules/` **243**개 엔트리, `src/index.mjs` **243**개 네임스페이스 export(중복 0·런타임 키 243개 고유·export 대상 파일 누락 0), `tests/` **244**개 엔트리, `docs/modules/` **243**개 문서.
- 전체 테스트: `node --test` **6151/6151 통과, 실패 0, EXIT:0** (BN 6126 + 신규 1개 테스트 25).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (243개 네임스페이스 목록과 런타임 export 키 완전 일치 확인).
- 신규 모듈 집중 재실행: **25/25 통과, 실패 0, EXIT:0**.
- 미완료로 제외한 신규 모듈: 없음.
- 중복이라 제외한 완료 단위: `monta-clip-freeze-frame-hold-ui-prep-retry` (BN에 이미 통합된 `clip-freeze-frame-hold`와 모듈·테스트 바이트 동일, 아래 1-2 참고).
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 단위: 없음(통합 단위 모두 원본 로그 `EXIT:0`).
- `INTEGRATION.md` 최상단에 배치 BO 절을 추가해 신규 모듈의 본체 연결 지점과 누적 243개 구조를 명시했다.
- BN 독립 검수(`monta-review-batch-bn`) 판정: 통과, 수정 필요 0, BN 검수 지적 수정 커밋 없음(`monta-fix-batch-bn-review` 없음).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BN 보고서 커밋 `ef1a36c` 2026-12-19 17:16:19, BN 독립 검수 보고서 2026-12-19 17:18(판정: 통과, 차단 사유 없음, 수정 필요 항목 없음).
- 탐색 대상: `~/cb-work/` 전체에서 2026-12-19 17:16 이후 생성·갱신된 `monta-*` 디렉토리, `logs/`, `prompts/` (logs/prompts 제외).
- BN(17:16) 이후 갱신된 모듈·통합 산출물:
  - `monta-clip-group-ungroup-ui-prep/` (프롬프트 17:18, 모듈·문서 17:21~17:23, 로그 17:24) — 클립 그룹화·그룹 해제 모듈 1개, 로그 `EXIT:0`, 25/25 통과
  - `monta-clip-freeze-frame-hold-ui-prep-retry/` (프롬프트 17:24, 모듈·테스트 17:24~17:25, 로그 17:25) — 클립 정지 화면 구간 삽입 재등록 모듈 1개, 로그 `EXIT:0`, 26/26 통과. BN에 이미 통합된 `clip-freeze-frame-hold`와 모듈이 바이트 동일하고 테스트도 import 경로 외 동일하므로 중복 통합하지 않았다.
  - `monta-review-batch-bn/` (17:18) — BN 독립 검수 보고서만 존재(모듈 아님, 지적 수정 커밋 없음)
  - `monta-integrate-batch-bo/` (17:25) — 본 배치 작업 저장소
- BN 이후 완료 모듈은 위 2개 단위(신규 1개 + 기존 모듈 재등록 1개)뿐이며 모두 완료 증거가 있다. 미완료 모듈 없음.
- **BO 신규 통합: 1개**, 미완료 제외 0개, 중복 제외 1개.

### 1-2. 완료 증거·원본 테스트

| 원본/통합 단위 | 로그 | 로그 EXIT | 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-clip-group-ungroup-ui-prep` (`clip-group-ungroup`) | `~/cb-work/logs/monta-clip-group-ungroup-ui-prep.log` | 0 | `tests/clip-group-ungroup.test.mjs` 25 | `clipGroupUngroup` |
| `monta-clip-freeze-frame-hold-ui-prep-retry` (`clip-freeze-frame-hold`) | `~/cb-work/logs/monta-clip-freeze-frame-hold-ui-prep-retry.log` | 0 | 원본 26 (BN `tests/clip-freeze-frame-hold.test.mjs`와 동일) | BN `clipFreezeFrameHold`로 기통합(중복 제외) |

- 2개 원본 단위 모두 `node --test` 전원 통과·`EXIT:0` 로그 확인.
- 신규 모듈 소스·문서는 원본과 `cmp` 바이트 동일하게 보존했다. 테스트는 통합 위치(`tests/`)에서 `../src/modules/...`를 가리키도록 import 경로만 조정했고(1줄), 테스트 내용·개수는 원본과 동일하다.
- 재등록 단위 확인: `cmp monta-clip-freeze-frame-hold-ui-prep-retry/src/modules/clip-freeze-frame-hold.mjs monta-integrate-batch-bn/src/modules/clip-freeze-frame-hold.mjs` → 바이트 동일(exit 0). 원본 테스트는 import 경로(`'./clip-freeze-frame-hold.mjs'` → `'../src/modules/clip-freeze-frame-hold.mjs'`) 정규화 후 BN `tests/clip-freeze-frame-hold.test.mjs`와 diff 0.
- BN까지 통합된 242개 모듈은 BN 기준선(`ef1a36c`)에 그대로 포함되어 있으며 소스·테스트·문서 변경 없음.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bo-test.log`)

```
ℹ tests 6151
ℹ suites 0
ℹ pass 6151
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bo-index.log`)
- 신규 1개 집중 재실행 → **25/25 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bo-new.log`)
- 수치 정합: BN 6126 + 25 = **6151**.
- 구조 검증: `src/modules/` 243개, `tests/` 244개 엔트리, `docs/modules/` 243개, `src/index.mjs` export 243개, 런타임 키 243개 고유(중복 0), export 대상 파일 누락 0.
- export 이름 충돌: 신규 네임스페이스 `clipGroupUngroup`은 기존 `src/index.mjs`·`tests/index.test.mjs` 목록에 없었고, 모듈 파일 경로 `clip-group-ungroup`도 기존 `src/modules/`·`tests/`·`docs/modules/`와 겹침 0건(기존 `clip-link-group-ui`는 별도 모듈·별도 네임스페이스 `clipLinkGroup`). 모듈 내부 export 식별자는 네임스페이스로 격리된다.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `clipGroupUngroup` | `src/modules/clip-group-ungroup.mjs` | `tests/clip-group-ungroup.test.mjs` (25개) | `docs/modules/clip-group-ungroup.md` |

### 클립 그룹화·그룹 해제 (`clipGroupUngroup`)

- **데이터 계약**: 클립 `{ id, track, start, end, locked?, trackLocked? }`, 그룹 상태 `{ version: 1, groups: [{ id, clipIds }] }`. 클립 순서는 `트랙 → 시작 → 끝 → id` 결정적 정렬, `start`/`end` 역순은 정규화.
- **그룹 생성**: `groupClips(state, clips, selectedIds, { id? })` — 최소 2개, 중복 ID·잠긴 클립/트랙·이미 그룹 소속(`NESTED_GROUP`)·그룹 ID 충돌 방어, `bounds`/`tracks` 계산.
- **그룹 이동**: `moveGroup(state, clips, groupId, delta, { bounds?, lockedClipIds?, lockedTrackIds? })` — 상대 오프셋 유지, 경계 클램프, 잠금 차단(`LOCKED_CLIP`), 다른 클립 겹침 판정(`GROUP_COLLISION`), 맞닿은 경계 허용.
- **그룹 삭제**: `deleteGroup(state, clips, groupId)` — 잠긴 클립 포함 시 전체 차단, 성공 시 그룹·소속 클립 일괄 제거.
- **그룹 해제**: `ungroupClips(state, clips, groupIdOrClipId)` — 클립 위치·속성 그대로 복원, 중첩 그룹 명시적 차단.
- **아이콘 중심 UI**: `computeGroupOverlays(clips, state)` — `icon: 'group'`, `badge: { icon: 'group', size: 'small' }`, `outline: { style: 'thin' }`, 텍스트 라벨 없음.
- **저장·AI/API**: `serializeState`/`deserializeState`(version 1), `applyCommand`/`applyRecipe`(`group`, `ungroup`, `moveGroup`, `deleteGroup`).
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. `node:`/`process`/`require` 의존 없음.

## 3. 제외 사유

| 단위 | 사유 |
|---|---|
| `monta-clip-freeze-frame-hold-ui-prep-retry` | BN에 이미 통합된 `clip-freeze-frame-hold`와 모듈·테스트가 바이트 동일(import 경로 제외)해 중복 통합하지 않음. 완료 증거: 로그 `EXIT:0`, 26/26 통과. |
| 미완료 모듈 | 없음. |

## 4. GLM 사후 검수 인계

- 이 통합 결과는 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 main 병합·push 금지.
- 검수 대상: `~/cb-work/monta-integrate-batch-bo`, 브랜치 `cb/integrate-20261219-bo`, 기준선 `cb/integrate-20261219-bn` `ef1a36c`.
- 재현 명령: 대상 저장소 루트에서 `node --test` (6151/6151, EXIT:0), `node --test tests/index.test.mjs` (233/233), `node --test tests/clip-group-ungroup.test.mjs` (25/25).
