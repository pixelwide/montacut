# 몬타컷 완료 모듈 브랜치 통합 배치 BP 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bp` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BO 통합 (`cb/integrate-20261219-bo`, HEAD `2f8a3f572205ac8a5a0d2378f5f66314e8ae23c3`, BO 독립 검수 통과·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-bp`
- 통합 커밋: `f9e311e6415ae061079f61f26d5397006d9b701b` (`feat: integrate batch BP timeline marquee select module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BO `2f8a3f5` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BO(검수 통과, 수정 커밋 없음) 이후 완료된 신규 모듈 1개를 중복 없이 BP에 통합했다.**

- BP 신규 통합 모듈: **1개**
  - `timelineMarqueeSelect` — 타임라인 드래그 범위 선택(마퀴) (`src/modules/timeline-marquee-select.mjs`)
- BO까지 통합된 243개 모듈은 기준선에 그대로 승계했으며 중복 통합하지 않았다.
- 누적 구조(BP): `src/modules/` **244**개 엔트리, `src/index.mjs` **244**개 네임스페이스 export(중복 0·런타임 키 244개 고유·export 대상 파일 누락 0), `tests/` **245**개 엔트리, `docs/modules/` **244**개 문서.
- 전체 테스트: `node --test` **6177/6177 통과, 실패 0, EXIT:0** (BO 6151 + 신규 1개 테스트 26).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (244개 네임스페이스 목록과 런타임 export 키 완전 일치 확인).
- 신규 모듈 집중 재실행: **26/26 통과, 실패 0, EXIT:0**.
- 미완료로 제외한 신규 모듈: 없음.
- 중복이라 제외한 완료 단위: 없음.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 단위: 없음(통합 단위 원본 로그 `EXIT:0`).
- `INTEGRATION.md` 최상단에 배치 BP 절을 추가해 신규 모듈의 본체 연결 지점과 누적 244개 구조를 명시했다.
- BO 독립 검수(`monta-review-batch-bo`) 판정: 통과, 수정 필요 0, BO 검수 지적 수정 커밋 없음(`monta-fix-batch-bo-review` 없음).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BO 보고서 커밋 `2f8a3f5` 2026-12-19 17:27:28, BO 독립 검수 보고서 2026-12-19 17:35(판정: 통과, 차단 사유 없음, 수정 필요 항목 없음).
- 탐색 대상: `~/cb-work/` 전체에서 2026-12-19 17:27 이후 생성·갱신된 `monta-*` 디렉토리, `logs/`, `prompts/` (logs/prompts 제외).
- BO(17:27) 이후 갱신된 모듈·통합 산출물:
  - `monta-timeline-marquee-select-ui-prep/` (프롬프트 17:30, 모듈·테스트·문서 17:31~17:33, 로그 17:33) — 타임라인 마퀴 선택 모듈 1개, 로그 `EXIT:0`, 26/26 통과
  - `monta-review-batch-bo/` (17:35) — BO 독립 검수 보고서만 존재(모듈 아님, 지적 수정 커밋 없음)
  - `monta-integrate-batch-bp/` (17:35) — 본 배치 작업 저장소
- BO 이후 완료 모듈은 위 1개 단위뿐이며 완료 증거가 있다. 미완료 모듈 없음, 중복 단위 없음.
- **BP 신규 통합: 1개**, 미완료 제외 0개, 중복 제외 0개.

### 1-2. 완료 증거·원본 테스트

| 원본/통합 단위 | 로그 | 로그 EXIT | 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-timeline-marquee-select-ui-prep` (`timeline-marquee-select`) | `~/cb-work/logs/monta-timeline-marquee-select-ui-prep.log` | 0 | `tests/timeline-marquee-select.test.mjs` 26 | `timelineMarqueeSelect` |

- 원본 `node --test` 재실행에서도 26/26 통과·`EXIT:0` 확인(로그 `~/cb-work/logs/monta-timeline-marquee-select-ui-prep.log`의 `tests 26 / pass 26 / fail 0 / EXIT:0`과 일치).
- 신규 모듈 소스·문서는 원본과 `cmp` 바이트 동일하게 보존했다. 테스트는 통합 위치(`tests/`)에서 `../src/modules/...`를 가리키도록 import 경로만 조정했고(1줄), 테스트 내용·개수는 원본과 동일하다.
- BO까지 통합된 243개 모듈은 BO 기준선(`2f8a3f5`)에 그대로 포함되어 있으며 소스·테스트·문서 변경 없음.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bp-test.log`)

```
ℹ tests 6177
ℹ suites 0
ℹ pass 6177
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bp-index.log`)
- 신규 1개 집중 재실행 → **26/26 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bp-new.log`)
- 수치 정합: BO 6151 + 26 = **6177**.
- 구조 검증: `src/modules/` 244개, `tests/` 245개 엔트리, `docs/modules/` 244개, `src/index.mjs` export 244개, 런타임 키 244개 고유(중복 0), export 대상 파일 누락 0.
- export 이름 충돌: 신규 네임스페이스 `timelineMarqueeSelect`는 기존 `src/index.mjs`·`tests/index.test.mjs` 목록에 없었고, 모듈 파일 경로 `timeline-marquee-select`도 기존 `src/modules/`·`tests/`·`docs/modules/`와 겹침 0건. 모듈 내부 export 식별자는 네임스페이스로 격리된다.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `timelineMarqueeSelect` | `src/modules/timeline-marquee-select.mjs` | `tests/timeline-marquee-select.test.mjs` (26개) | `docs/modules/timeline-marquee-select.md` |

### 타임라인 드래그 범위 선택·마퀴 (`timelineMarqueeSelect`)

- **데이터 계약**: 클립 `{ id, trackId, bounds: { left, top, right, bottom }, locked?, enabled? }`(호스트가 프레임/트랙행을 CSS px로 변환), 드래그 `{ startX, startY, currentX, currentY }`, 상태 `{ version: 1, selectedIds: [], drag: null, mode: 'intersect', minDragDistancePx: 4 }`. 입력 불변, 새 JSON 직렬화 가능 객체 반환.
- **마퀴 기하**: `normalizeMarqueeRect`(역방향·혼합 드래그 정규화), `getDragDistance`, `normalizeClipBounds`(`left/top/right/bottom`, `x/y/width/height`, `rect`/`bounds` 래퍼 지원), `rectsIntersect`(`intersect` 부분 교차·경계 접촉 포함 / `contain` 완전 포함).
- **수식키**: `normalizeMarqueeModifiers` — 기본 `replace`, Shift `add`, Alt `subtract`(둘 다면 Alt 우선), `applyMarqueeSelection`이 `added`/`removed`/`selectionChanged` 계산.
- **제외 규칙**: `evaluateClipHits` — 잠긴 트랙(`tracks` 배열/맵 또는 클립 `locked`)·비활성 클립 제외, 마퀴와 겹치는 제외 항목만 `excluded`에 사유(`locked-track`/`disabled-clip`/`invalid-bounds`) 기록, `includeLocked`/`includeDisabled` 오버라이드.
- **클릭 폴백**: `computeMarqueeSelection` — 최소 드래그 거리(기본 4px) 미만이면 `fallback: true`로 시작 지점 클릭 선택(`resolveClickTargetAtPoint`) 또는 명시 `clickTargetId` 사용.
- **상태·직렬화**: `createMarqueeState`/`normalizeMarqueeState`/`beginMarquee`/`moveMarquee`/`finishMarquee`/`cancelMarquee`/`setMarqueeSelection`/`setMarqueeMode`/`setMinDragDistance`, `serializeMarqueeState`/`deserializeMarqueeState`(손상·버전 불일치 시 `null`).
- **AI/API·레시피**: `executeMarqueeCommand`(`begin`/`move`/`finish`/`cancel`/`select`/`setMode`/`setMinDragDistance`/`evaluate`/`serialize`/`deserialize`), `runMarqueeRecipe`(배열/`{steps}`/JSON, 첫 차단 단계 중단).
- **아이콘 중심 UI**: 선택 상태는 클립 외곽선·작은 아이콘으로만 표시, 마퀴 사각형은 얇은 점선(텍스트 라벨 없음).
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. `node:`/`process`/`require` 의존 없음. 프레임/fps 변환·트랙 행 좌표·아이콘 매핑은 호스트 어댑터 계층에 둔다.

## 3. 제외 사유

| 단위 | 사유 |
|---|---|
| 미완료 모듈 | 없음. |
| 중복 모듈 | 없음. |

## 4. GLM 사후 검수 인계

- 이 통합 결과는 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 main 병합·push 금지.
- 검수 대상: `~/cb-work/monta-integrate-batch-bp`, 브랜치 `cb/integrate-20261219-bp`, 기준선 `cb/integrate-20261219-bo` `2f8a3f5`.
- 재현 명령: 대상 저장소 루트에서 `node --test` (6177/6177, EXIT:0), `node --test tests/index.test.mjs` (233/233), `node --test tests/timeline-marquee-select.test.mjs` (26/26).
