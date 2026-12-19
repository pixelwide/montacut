# 몬타컷 완료 모듈 브랜치 통합 배치 ED 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ed` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: EC (`cb/integrate-20261220-ec`, HEAD `ff92682164cb2d40091ef09caf2340b2605e2387`, EC 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-ed`
- 기준선 준비 커밋: `bf7ef4c9ce6b580ec5c7e5e384c827a03455fc06` (`chore: prepare batch ED baseline (no new modules)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (`docs: record batch ED integration report`, 최종 HEAD)
- 본체 main 수정·병합·push 없음 (EC 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**EC(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 263개 구조를 그대로 승계했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **0개**
- 누적 구조(ED): `src/modules/` **263**개 엔트리, `src/index.mjs` **263**개 네임스페이스 export(중복 0·export 대상 파일 누락 0·런타임 export 키 263개 고유), `tests/` **265**개 엔트리(`*.test.mjs` 238개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **263**개 문서.
- 전체 테스트: `node --test` **6642/6642 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **242/242 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 ED 절을 추가해 신규 모듈 0개·EC 승계 본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 EC 보고서 커밋 `ff92682` 2026-12-20 07:34:54 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 EC 보고서 커밋(07:34:54) 이후 실행 시점(2026-12-20 07:37)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- EC 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `~/cb-work/`에서 기준 시각(07:34:54) 이후 수정된 `*.mjs`·`*.js`·`*.json`·`*.md`·`*.py`를 통합/검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 조건으로 스캔 → **0개**.
  - 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-ec/`(EC 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-ed/`(본 배치)뿐이다.
  - `logs/`에서 07:34:54 이후 갱신된 로그는 `monta-integrate-batch-ec.log`(07:35, EC 통합), `monta-review-batch-ec.log`(07:36, EC 독립 검수, 말미 `EXIT:0`), `monta-integrate-batch-ed.log`(07:36, 본 배치)뿐이다.
  - EC 이후 신규 모듈 완료 로그(`*ui-prep*.log` 등)는 없다.
- EC 저장소(`monta-integrate-batch-ec`) 최신 커밋은 EC 보고서 커밋 `ff92682`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-ec` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 2건(보고서 커밋 해시 표기·`docs/modules` 파일명 불일치 8건 승계)이며 조치 불요이므로 EC 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 후보 자체가 없음).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| EC 이후 신규 완료 모듈 | 없음 | 기준 시각(07:34:54) 이후 수정된 모듈 소스·테스트·문서 파일 0개, 신규 모듈 완료 로그 0개 | 신규 통합 0개 |
| `timelineTrackHeaderContextMenu` (EB) | 기통합 | `src/modules/timeline-track-header-context-menu-ui.mjs` 존재, EC 기준선 `ff92682`에 포함 | 재통합 안 함 |
| A~EC 누적 263개 모듈 | 기통합 | EC 기준선 `ff92682`에 포함 | 재통합 안 함 |
| 미완료 신규 모듈 | 없음 | EC 이후 신규 모듈 디렉토리·소스 파일 0개 | 제외 사유 없음 |
| 기존 빈 디렉토리 3건 (`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`) | 미완료/산출물 없음 | 각 디렉토리 빈 상태(0 엔트리), 완료 모듈 산출물 없음(EC 보고서 승계) | 제외 사유: 산출물 없음 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `ff92682` 대비 기준선 준비 커밋 `bf7ef4c` 변경: `package.json`(작업 이름 `monta-integrate-batch-ec` → `monta-integrate-batch-ed`) 1줄, `INTEGRATION.md` 최상단 배치 ED 절 41줄 추가. 기존 모듈 소스·테스트·문서·`src/index.mjs`·`tests/index.test.mjs` 변경 없음.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **263**개·고유 네임스페이스 263개·고유 대상 경로 263개·export 대상 파일 누락 0개, 런타임 export 키 263개 고유(누락 0·초과 0).
  - `tests/index.test.mjs` 네임스페이스 목록과 런타임 export 목록 일치(누락 0·초과 0).
- 파일명 충돌 없음: 신규 파일 0개(기존 EC 기준선 파일 그대로).
- 플랫폼·디자인 원칙: 기존 모듈은 OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 맥 전용 단축키 표기는 문자열로만 노출하고 실제 매핑은 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 심플 UI 원칙에 따라 기존 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/ed-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6642
ℹ suites 0
ℹ pass 6642
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **242/242 통과, 실패 0, EXIT:0** (로그 `/tmp/ed-index-test.log`)
- 구조 검증: `src/modules/` 263개 엔트리, `src/index.mjs` `export * as` 263개, 런타임 export 키 263 고유, export 대상 파일 누락 0, `tests/` 265개 엔트리(`*.test.mjs` 238개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` 263개.

## 2. 누적 구조

| 항목 | ED 값 | EC 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 263 | 263 | 0 |
| `src/index.mjs` export | 263 | 263 | 0 |
| `tests/` 엔트리 | 265 | 265 | 0 |
| `docs/modules/` 문서 | 263 | 263 | 0 |
| 전체 테스트 | 6642/6642 통과 | 6642/6642 통과 | 0 |
| `tests/index.test.mjs` | 242/242 통과 | 242/242 통과 | 0 |

## 3. 제외 사유 요약

- **미완료 모듈**: EC 이후 미완료로 남은 신규 모듈 후보 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **`failed` 표시 후 완료 취급**: 신규 단위 없음(EC 이후 신규 후보 자체가 없음).
- **중복 제외**: A~EC 누적 263개 모듈(`timelineTrackHeaderContextMenu` 포함)은 재통합하지 않는다.
- **EC 검수 지적 수정 커밋 없음**: EC HEAD `ff92682` 이후 추가 커밋 없음, `monta-review-batch-ec` 판정 통과(수정 필요 0·차단 0·비차단 참고 2건, 조치 불요).

## 4. 본체 연결 지점

- `INTEGRATION.md` 최상단 `배치 ED` 절에 EC 승계 본체 연결 지점을 명시했다:
  1. 트랙 헤더 `contextmenu` 핸들러에서 `openTrackHeaderMenu({ track, tracks, x, y })` 호출·`items[].enabled/reasonText/icon/checked` 렌더.
  2. 키보드 핸들러에서 `handleTrackHeaderMenuKey(state, key)`로 `ArrowUp/ArrowDown/Enter/Esc` 전달.
  3. 액션 디스패처에서 `track.rename`/`track.duplicate`/`track.deleteRequest`/`track.moveUp|Down`/`track.toggleLock|Mute|Solo`/`track.setHeight`를 기존 트랙 편집 연산에 연결.
  4. 조회/AI·MCP는 `queryTrackHeaderMenu`/`getTrackHeaderMenuModel`/`runTrackHeaderMenuIntent`/`TRACK_HEADER_MENU_API` 사용.
  5. 저장/복원은 `serializeTrackHeaderMenuState`/`deserializeTrackHeaderMenuState` 사용(선택).
  6. 기존 `track-header-ui.mjs`(`ALLOWED_FLAGS`)·`track-height-collapse-ui.mjs`(`STAGE_ORDER`/`DEFAULT_STAGE_HEIGHTS`)를 상대 import로 재사용(재수출 없음).
- 상세 계약은 `docs/modules/timeline-track-header-context-menu-ui.md`에 원본 `INTEGRATION.md`를 바이트 동일하게 보존했다.
- 플랫폼 원칙: 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 심플 UI 원칙 유지.

## 5. GLM 사후 검수 대상

- 이 ED 통합 결과(`cb/integrate-20261220-ed`, 기준선 준비 커밋 `bf7ef4c`, 보고서 커밋 최종 HEAD)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` ED 절·기준선 준비 커밋(`bf7ef4c`) 변경분은 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다(Z.AI GLM Coding Plan 경로 미사용).
- **GLM 통과 전 main 병합·push 금지.**
