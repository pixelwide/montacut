# 몬타컷 구돌이 클립 색상 라벨 모듈 통합 보고서

- 작업 위치: `~/cb-work/monta-integrate-gudori-color-label` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 통합 브랜치: `cb/integrate-20261219-by` (`e1515eb`, 배치 BY)
- 통합 브랜치: `cb/integrate-20261219-bz`
- 대상: 커밋 `0371808`, `scripts/clip-color-label/` (Muse 독립 재실행 통과 전제)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 `montacut-publish` main 수정·병합·push 없음. GLM 검수 게이트 유지.

## 0. 결론

**기존 `clip-color-label-ui`와 기능이 겹쳐 중복으로 판정했고, 지시서에 따라 모듈을 추가 통합하지 않았다.**

- 신규 통합 모듈: **0개** (중복 제외 1건)
- 누적 구조(BZ): `src/modules/` **253**개 엔트리, `src/index.mjs` **253**개 네임스페이스 export(중복 0), `tests/` **254**개 엔트리, `docs/modules/` **253**개 문서.
- 전체 테스트: `node --test` **6386/6386 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 전용 통합 절을 추가해 중복 판정 사유와 기존 `clipColorLabelBatch`·`clipMetadataTag` 연결 지점을 명시했다.

## 1. 중복 대조

### 1-1. 대상 확인

- 지시서 대상: 커밋 `0371808`, `scripts/clip-color-label/`, Muse 재실행 통과.
- 대상 원본이 맥2 로컬 저장소·마운트 볼륨에 없어 파일 단위 바이트 대조는 수행하지 못했고, 지시서가 요구한 기존 모듈과의 기능 영역 대조를 우선 수행했다.

### 1-2. 기존 `clip-color-label-ui`와 대조

기존 원본: `scripts/clip-color-label-ui/clip-color-label-ui.mjs` (선행 준비 모듈), 통합본: `src/modules/clip-color-label-batch.mjs` (`clipColorLabelBatch`).

| 기능 영역 | 기존 `clip-color-label-ui` 제공 내용 | 기존 `clipColorLabelBatch` 제공 내용 | 판정 |
|---|---|---|---|
| 라벨 팔레트 | `DEFAULT_PALETTE` 7색(red/orange/yellow/green/blue/purple/gray) + hex 검증·정규화 | `CLIP_COLOR_LABEL_PALETTE` 동일 7색 + 키/이름/색상 메타 | 동일 영역 |
| 라벨 관리 | `createLabel` / `renameLabel` / `removeLabel` | 고정 팔레트 키 + 메타 조회 | 동일 영역 |
| 단일·일괄 지정/해제 | `applyLabel` / `clearLabel` (`propagate`·`sources` 지원), 빈 선택 no-op | `assignClipColorLabel` / `clearClipColorLabel` / `applyClipColorLabelBatch` / `clearClipColorLabelBatch` | 동일 영역 |
| 되돌리기 | `undo(state, undoInfo)` | `createClipColorLabelSnapshot` / `restoreClipColorLabelSnapshot` / `undoClipColorLabel` | 동일 영역 |
| 조회·집계 | `getClipLabel`, `countByLabel` | `getClipColorLabel`, `getClipColorLabelMeta`, `countClipsByColorLabel` | 동일 영역 |
| 필터·강조 | `filterClips`(include/exclude/unlabeled), `isHighlighted` | `filterClipIdsByColorLabel`(all/include/exclude/unlabeled/labeled) | 동일 영역 |
| 저장/복원 | `serializeState` / `deserializeState` (version 1), `resetState` | `serializeClipColorLabelState` / `deserializeClipColorLabelState` (version 1) | 동일 영역 |
| AI/API 레시피 | `applyAction`, `runRecipe` | `runClipColorLabelRecipe`(assign/clear/undo/restore/filter/count) | 동일 영역 |
| UI 힌트 | 색상 라벨·필터 모델 | `CLIP_COLOR_LABEL_UI_HINTS`(작은 색 점 + 우클릭 메뉴), 잠금·비활성 실패 분리 | 동일 영역 |

- 색상 라벨 기능군은 이미 선행 `clip-color-label-ui`와 통합본 `clipColorLabelBatch` 두 계층이 존재한다.
- 따라서 구돌이 클립 색상 라벨 모듈을 새 네임스페이스로 추가하면 세 번째 중복 계층이 되므로 통합하지 않았다.

### 1-3. 기존 `clip-metadata-tag-ui`와 대조

| 기능 영역 | 기존 `clip-metadata-tag-ui` (`clipMetadataTag`) 제공 내용 | 판정 |
|---|---|---|
| 제목 | `normalizeTitle`, 제목 접두·접미 일괄 적용 | 색상 라벨과 직접 겹침 없음 |
| 태그 | `normalizeTags`, 태그 추가/제거/교체, 사용 횟수·자동완성 | 색상 라벨과 직접 겹침 없음 |
| 메모·평점·즐겨찾기 | `normalizeMemo`, `normalizeRating`(0~5), `normalizeFavorite` | 색상 라벨과 직접 겹침 없음 |
| 일괄 편집·되돌리기 | `applyBulkEdit`의 diff·inverse, `applyInverse` | 색상 라벨과 직접 겹침 없음 |
| 색상 라벨 필드 | 없음(제목·태그·메모·평점·즐겨찾기만 다룸) | 별도 도메인, 중복 아님 |

- `clip-metadata-tag-ui`는 클립 메타데이터 편집 전용이며 색상 라벨 필드를 다루지 않아 대상 모듈과 직접 겹치지 않는다.
- 다만 클립 메타데이터 편집 맥락은 인접하므로 연결 시 `clipMetadataTag`와 `clipColorLabelBatch`를 각각 호출하고 필드를 섞지 않는다.

### 1-4. 제외 사유

- **중복 제외**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`) — 기존 `clip-color-label-ui` 및 이미 통합된 `clipColorLabelBatch`와 기능 영역이 겹침.
- **원본 미동기화**: 대상 커밋과 원본 디렉터리가 맥2 로컬 저장소·마운트 볼륨에 없어 파일 단위 바이트 대조는 수행하지 못했다. 원본 동기화 시 API 단위 재대조가 필요하다.

## 2. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/gudori-color-label-test.log`)

```
ℹ tests 6386
ℹ suites 0
ℹ pass 6386
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/gudori-color-label-index.log`)
- 구조 검증: `src/modules/` 253개, `src/index.mjs` `export * as` 253개, `tests/` 254개 엔트리, `docs/modules/` 253개.
- 기준 BY와 `src/modules/`·`tests/`·`docs/modules/`·`src/index.mjs` 바이트 동일(변경 없음).

## 3. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| `package.json` | 전용 작업 이름 `monta-integrate-gudori-color-label`로 갱신 |
| `INTEGRATION.md` | 최상단에 구돌이 클립 색상 라벨 중복 판정 절 추가(누적 253개 연결 지점 유지) |
| `INTEGRATION-REPORT.md` | 본 보고서 작성 |

- 모듈 소스·테스트·보존 문서(`src/modules/`, `tests/`, `docs/modules/`, `src/index.mjs`)는 BY와 바이트 동일하며 변경하지 않았다.

## 4. 플랫폼·디자인 원칙 확인

- 신규 모듈 코드 0개로 플랫폼 의존 코드 추가 없음.
- 기존 253개 모듈의 플랫폼 경계와 아이콘 중심 심플 UI 흐름을 그대로 유지한다.
- 색상 라벨 UI는 기존 `clipColorLabelBatch`의 작은 색 점·우클릭 메뉴·짧은 배지 흐름을 그대로 사용한다.

## 5. GLM 사후 검수 대상

- 검수 대상: 본 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bz`
  - 기준선: `cb/integrate-20261219-by` `e1515eb`
- 검수 경로: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 main 병합·push 금지.
- 확인 포인트: 중복 판정 근거(`clip-color-label-ui`·`clip-metadata-tag-ui` 대조), 전체 6386/6386, index 233/233, 구조 253/253/254/253 유지, 개인 절대 경로 0, 본체 main 미변경.
