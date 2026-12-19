# 몬타컷 완료 모듈 브랜치 통합 배치 EB 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-eb` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: EA (`cb/integrate-20261220-ea`, HEAD `15ab5607125570386cf13c1eea6f9b53acd710d2`, EA 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-eb`
- 통합 커밋: `93f56d5d81c9e16eaec078e2c4a07d9f39f8b77e` (`feat: integrate batch EB timeline track header context menu UI module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (`docs: record batch EB integration report`, 최종 HEAD)
- 본체 main 수정·병합·push 없음 (EA 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**EA(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(타임라인 트랙 헤더 우클릭 메뉴 UI 상태)를 중복 없이 통합했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **1개** (`timelineTrackHeaderContextMenu`)
- 누적 구조(EB): `src/modules/` **263**개 엔트리, `src/index.mjs` **263**개 네임스페이스 export(중복 0·export 대상 파일 누락 0·런타임 export 키 263개 고유), `tests/` **265**개 엔트리(`*.test.mjs` 238개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **263**개 문서.
- 전체 테스트: `node --test` **6642/6642 통과, 실패 0, EXIT:0** (EA 6615 + 신규 모듈 테스트 26 + index 통합 테스트 1).
- `tests/index.test.mjs` 단독: **242/242 통과, 실패 0, EXIT:0** (EA 241 + 1).
- 신규 모듈 단독: `tests/timeline-track-header-context-menu-ui.test.mjs` **26/26 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 EB 절을 추가해 신규 모듈 1개·본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 EA 보고서 커밋 `15ab560` 2026-12-20 07:16:43 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 EA 보고서 커밋(07:16:43) 이후 실행 시점(2026-12-20 07:28)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- EA 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `~/cb-work/`에서 기준 시각(07:16:45) 이후 수정된 `*.mjs`·`*.js`·`*.json`·`*.md`·`*.py`를 통합/검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 조건으로 스캔 → `monta-timeline-track-header-context-menu-ui-prep`의 7개 파일뿐이다.
  - 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-ea/`(EA 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-eb/`(본 배치), `monta-timeline-track-header-context-menu-ui-prep/`(신규 모듈)뿐이다.
  - `logs/`에서 07:16:45 이후 갱신된 로그는 `monta-review-batch-ea.log`(07:18, EA 독립 검수), `monta-integrate-batch-eb.log`(07:28, 본 배치), `monta-timeline-track-header-context-menu-ui-prep.log`(07:28, 신규 모듈 완료, 말미 `EXIT:0`)뿐이다.
- EA 저장소(`monta-integrate-batch-ea`) 최신 커밋은 EA 보고서 커밋 `15ab560`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-ea` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 2건(보고서 커밋 해시 표기·prep 모듈 수치 표기)이며 조치 불요이므로 EA 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 후보 자체가 `EXIT:0` 완료).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| `timelineTrackHeaderContextMenu` (`monta-timeline-track-header-context-menu-ui-prep`, 완료 07:27) | 신규 완료 | 원본 로그 말미 `EXIT:0`, `tests/node-test.log` 26/26 통과, `src/modules/timeline-track-header-context-menu-ui.mjs`(공개 export 31개)·테스트 26개·`INTEGRATION.md` 존재. EA `src/modules/`에 동일 파일 없음 | **통합** (`src/modules/`, `tests/`, `docs/modules/`, `src/index.mjs`, `tests/index.test.mjs`) |
| 기존 재사용 `track-header-ui.mjs` | 기통합·바이트 동일 | `cmp`로 신규 모듈 스냅샷과 EA `src/modules/track-header-ui.mjs` 일치 | 재복사·재통합 안 함 |
| 기존 재사용 `track-height-collapse-ui.mjs` | 기통합·바이트 동일 | `cmp`로 신규 모듈 스냅샷과 EA `src/modules/track-height-collapse-ui.mjs` 일치 | 재복사·재통합 안 함 |
| `timelineHealthWarning` (DY) | 기통합 | `src/modules/timeline-health-warning-ui.mjs` 존재 | 재통합 안 함 |
| A~EA 누적 262개 모듈 | 기통합 | EA 기준선 `15ab560`에 포함 | 재통합 안 함 |
| 미완료 신규 모듈 | 없음 | EA 이후 신규 완료 후보 1개 외 다른 모듈 디렉토리·소스 파일 0개 | 제외 사유 없음 |
| 기존 빈 디렉토리 3건 (`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`) | 미완료/산출물 없음 | 각 디렉토리 빈 상태, 완료 모듈 산출물 없음(EA 보고서 승계) | 제외 사유: 산출물 없음 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `15ab560` 대비 통합 커밋 `93f56d5` 변경: `package.json`(작업 이름 `monta-integrate-batch-ea` → `monta-integrate-batch-eb`) 1줄, `INTEGRATION.md` 최상단 배치 EB 절 44줄 추가, `src/index.mjs` export 1개 추가, `tests/index.test.mjs` 네임스페이스 1개·통합 테스트 1개 추가, 신규 모듈·테스트·보존 문서 3파일 추가. 기존 모듈 소스·테스트·문서는 변경 없음.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **263**개·고유 네임스페이스 263개·고유 대상 경로 263개·export 대상 파일 누락 0개, 런타임 export 키 263개 고유(누락 0·초과 0).
  - `tests/index.test.mjs` 네임스페이스 목록과 런타임 export 목록 일치(누락 0·초과 0).
- 파일명 충돌 없음: 신규 파일 3개(`timeline-track-header-context-menu-ui.mjs`, `.test.mjs`, `.md`) 모두 신규.
- 플랫폼·디자인 원칙: 신규 모듈은 OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이다. 맥 전용 단축키 표기는 문자열로만 노출하고 실제 매핑은 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 뷰(`buildTrackHeaderMenuView`, `iconOnly: true`) 제공.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/eb-full-test.log`, 말미 `EXIT:0` 기록)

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

- `node --test tests/index.test.mjs` → **242/242 통과, 실패 0, EXIT:0** (로그 `/tmp/eb-index-test.log`)
- `node --test tests/timeline-track-header-context-menu-ui.test.mjs` → **26/26 통과, 실패 0, EXIT:0** (로그 `/tmp/eb-module-test.log`)
- 구조 검증: `src/modules/` 263개 엔트리, `src/index.mjs` `export * as` 263개, 런타임 export 키 263 고유, export 대상 파일 누락 0, `tests/` 265개 엔트리(`*.test.mjs` 238개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` 263개.

## 2. 누적 구조

| 항목 | EB 값 | EA 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 263 | 262 | +1 |
| `src/index.mjs` export | 263 | 262 | +1 |
| `tests/` 엔트리 | 265 | 264 | +1 |
| `docs/modules/` 문서 | 263 | 262 | +1 |
| 전체 테스트 | 6642/6642 통과 | 6615/6615 통과 | +27 |
| `tests/index.test.mjs` | 242/242 통과 | 241/241 통과 | +1 |

## 3. 제외 사유 요약

- **미완료 모듈**: EA 이후 미완료로 남은 신규 모듈 후보 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **`failed` 표시 후 완료 취급**: 신규 단위 없음(신규 후보 `monta-timeline-track-header-context-menu-ui-prep`는 원본 로그 `EXIT:0`·26/26 테스트 통과).
- **중복 제외**: A~EA 누적 262개 모듈(기존 `trackHeader`·`trackHeightCollapse`·`timelineHealthWarning` 포함)은 재통합하지 않는다.
- **EA 검수 지적 수정 커밋 없음**: EA HEAD `15ab560` 이후 추가 커밋 없음, `monta-review-batch-ea` 판정 통과(수정 필요 0·차단 0·비차단 참고 2건, 조치 불요).

## 4. 본체 연결 지점

- `INTEGRATION.md` 최상단 `배치 EB` 절에 신규 모듈 1개(`timelineTrackHeaderContextMenu`)의 연결 지점을 명시했다:
  1. 트랙 헤더 `contextmenu` 핸들러에서 `openTrackHeaderMenu({ track, tracks, x, y })` 호출·`items[].enabled/reasonText/icon/checked` 렌더.
  2. 키보드 핸들러에서 `handleTrackHeaderMenuKey(state, key)`로 `ArrowUp/ArrowDown/Enter/Esc` 전달.
  3. 액션 디스패처에서 `track.rename`/`track.duplicate`/`track.deleteRequest`/`track.moveUp|Down`/`track.toggleLock|Mute|Solo`/`track.setHeight`를 기존 트랙 편집 연산에 연결.
  4. 조회/AI·MCP는 `queryTrackHeaderMenu`/`getTrackHeaderMenuModel`/`runTrackHeaderMenuIntent`/`TRACK_HEADER_MENU_API` 사용.
  5. 저장/복원은 `serializeTrackHeaderMenuState`/`deserializeTrackHeaderMenuState` 사용(선택).
  6. 기존 `track-header-ui.mjs`(`ALLOWED_FLAGS`)·`track-height-collapse-ui.mjs`(`STAGE_ORDER`/`DEFAULT_STAGE_HEIGHTS`)를 상대 import로 재사용(재수출 없음).
- 상세 계약은 `docs/modules/timeline-track-header-context-menu-ui.md`에 원본 `INTEGRATION.md`를 바이트 동일하게 보존했다.
- 플랫폼 원칙: 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 심플 UI 원칙 유지.

## 5. GLM 사후 검수 대상

- 이 EB 통합 결과(`cb/integrate-20261220-eb`, 통합 커밋 `93f56d5`, 보고서 커밋 최종 HEAD)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` EB 절·통합 커밋(`93f56d5`) 변경분은 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다(Z.AI GLM Coding Plan 경로 미사용).
- **GLM 통과 전 main 병합·push 금지.**
