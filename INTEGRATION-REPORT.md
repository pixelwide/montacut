# 몬타컷 완료 모듈 브랜치 통합 배치 DP 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-dp` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: DO (`cb/integrate-20261220-do`, HEAD `9bc7d8ef93f9a2e43845d42642d9102b7e55a264`, DO 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-dp`
- 기준선 준비 커밋: `6279e08` (`chore: prepare batch DP baseline`)
- 통합 커밋: `02e53e088cd379485c3c670e37414b4ef5aa9197` (`feat: integrate batch DP clip replace take UI module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (최종 HEAD)
- 본체 main 수정·병합·push 없음 (DO 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**DO(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(`monta-clip-replace-take-ui-prep`, 클립 일괄 교체·테이크 교체 UI)를 중복 없이 통합했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **1개** (`clipReplaceTake` 네임스페이스)
- 누적 구조(DP): `src/modules/` **258**개 엔트리, `src/index.mjs` **258**개 네임스페이스 export(중복 0·export 대상 파일 누락 0), `tests/` **260**개 엔트리(`*.test.mjs` 233개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **258**개 문서.
- 전체 테스트: `node --test` **6493/6493 통과, 실패 0, EXIT:0** (DO 6462 + 신규 모듈 테스트 30 + index 통합 테스트 1).
- 신규 모듈 단독: `node --test tests/clip-replace-take-ui.test.mjs` **30/30 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **237/237 통과, 실패 0, EXIT:0** (DO 236 + `clipReplaceTake` 통합 테스트 1).
- `INTEGRATION.md` 최상단에 배치 DP 절을 추가해 신규 모듈·본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 DO 보고서 커밋 `9bc7d8e` 2026-12-20 03:25:54 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 DO 보고서 커밋(03:25:54) 이후 실행 시점(2026-12-20 03:43)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 본 배치 저장소·통합/검수 저장소 클론 제외, `node_modules` 제외).
- DO 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `~/cb-work/`에서 기준 시각(03:25:55) 이후 수정된 `*.mjs`·`*.js`·`*.json`·`*.py`를 통합/검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 조건으로 스캔 → **5개 파일 모두 `monta-clip-replace-take-ui-prep` 소속**:
    - `package.json`, `src/modules/clip-replace-take-ui.mjs`, `tests/clip-replace-take-ui.test.mjs`
    - `src/modules/clip-duplicate-array-ui.mjs`, `src/modules/media-relink-ui.mjs` (기존 모듈 재사용 스냅샷, 통합 저장소 기존 파일과 `cmp` 바이트 동일)
  - 같은 기간 갱신된 최상위 디렉토리는 `monta-clip-replace-take-ui-prep`(신규 완료 모듈), `logs/`, `prompts/`, `monta-integrate-batch-do/`, `monta-integrate-batch-dp/`, `monta-review-batch-do/`뿐이다. 다른 신규 모듈 디렉토리 0개다.
- DO 저장소(`monta-integrate-batch-do`) 최신 커밋은 DO 보고서 커밋 `9bc7d8e`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-do` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 2건이며, 따라서 DO 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음. 신규 후보 `monta-clip-replace-take-ui-prep`는 원본 로그 `EXIT:0`·`tests/node-test.log` 30/30 통과로 완료 확인했다.

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| `monta-clip-replace-take-ui-prep` (클립 일괄 교체·테이크 교체 UI) | 완료 | 원본 `logs/monta-clip-replace-take-ui-prep.log` 말미 `EXIT:0`, `tests/node-test.log` `tests 30 / pass 30 / fail 0`, 맥2 재실행 30/30 `EXIT:0` | **`clipReplaceTake`로 통합** |
| 신규 완료 모듈 (DO 이후, 위 1개 외) | 없음 | 기준 시각 이후 모듈 소스 파일은 모두 위 디렉토리 소속, 다른 신규 모듈 디렉토리 0개 | 추가 통합 대상 없음 |
| `monta-scene-cut-review-ui-prep` (`sceneCutReview`) | 기통합(DL) | DL 통합 커밋 `c72a07a`·`src/modules/scene-cut-review-ui.mjs`·`tests/scene-cut-review-ui.test.mjs`·`docs/modules/scene-cut-review-ui.md` 존재, DO 이후 변경 없음 | 재통합 안 함 |
| 장면 전환 감지·분할 (`sceneDetectSplit`) | 기통합 | `src/modules/scene-detect-split-ui.mjs` 존재, DO 이후 변경 없음 | 재통합 안 함 |
| 효과 즐겨찾기·최근 사용 UI (`effectFavoritesRecent`) | 기통합(DH) | DH 통합 커밋 `900f7c7`·`src/modules/effect-favorites-recent-ui.mjs` 존재 | 재통합 안 함 |
| 텍스트 클립 인라인 편집 UI (`textClipInlineEdit`) | 기통합(CI) | CI에서 `textClipInlineEdit`로 통합, `src/modules/monta-text-clip-inline-edit-ui.mjs` 존재 | 재통합 안 함 |
| 구돌이 클립 색상 라벨 (`scripts/clip-color-label/`, 커밋 `0371808`) | 완료·중복 판정 | BZ 보고서·커밋 `0c6376d`에서 기존 `clipColorLabelBatch`와 기능 영역 겹침으로 중복 판정. 원본은 맥2 미동기화 | 재통합 안 함(제외 사유: 중복, 원본 미동기화) |
| 타임라인 썸네일·파형 캐시 무효화·재생성 (`thumbnailCacheRegen`) | 기통합(BW) | BW 통합 커밋 `47dbd24`·`src/modules/thumbnail-cache-regen.mjs` 존재 | 재통합 안 함 |
| 픽돌이 클립 이름 일괄 변경 (`monta-integrate-pikdori-rename`, `scripts/clip-rename/`) | 기통합(AW) | AW 통합 보고서·`clipRename`으로 통합, 원본 테스트 12/12 `EXIT:0`, `src/modules/clip-rename.mjs`와 바이트 동일 | 재통합 안 함 |
| 픽돌이 타임라인 루프 (`pikdori-timeline-loop`, `scripts/timeline-loop/`, 커밋 `29a97ab`) | 완료·중복 판정 | 전용 통합 작업 `monta-integrate-pikdori-loop` 보고서 커밋 `6d10a5d`에서 기존 `timelineLoopPlayback`과 기능 겹침으로 중복 판정 | 중복 제외 |
| `timeline-range-loop` | 겹침 | 별도 모듈 디렉토리 없음. 기존 `timelineAbLoopRange`와 기능 겹침 | 중복 통합 제외 |
| `monta-timeline-thumb-wave-ui-prep2` | 기통합(AX) | 원본 로그 `EXIT:1`(rate limit)이나 맥2 재실행 47/47 `EXIT:0` 증거로 AX에서 `timelineThumbWave2`로 통합 | 재통합 안 함 |
| `monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep` | 미완료/빈 디렉토리 | 각 디렉토리 빈 상태(`ls -A` 0개), 로그는 모델 출력 잘림 `EXIT:1`로 완료 모듈 산출물 없음(workspace dock은 `monta-workspace-dock-ui-prep2`가 `EXIT:0`으로 기통합) | 신규 후보 아님 |
| 미완료 모듈 | 없음 | DO 이후 미완료로 남은 신규 모듈 후보 없음 | 제외 사유 없음 |
| A~DO 누적 257개 모듈 | 기통합 | DO 기준선 `9bc7d8e`에 포함 | 재통합 안 함 |

### 1-3. 통합 내용·재사용·export 충돌 확인

- 기준선 `9bc7d8e` 대비 기준선 준비 커밋 `6279e08` 변경: `package.json`(작업 이름 `monta-integrate-batch-do` → `monta-integrate-batch-dp`) 1줄.
- 통합 커밋 `02e53e0` 변경:
  - `src/modules/clip-replace-take-ui.mjs` 추가(원본 준비 폴더와 바이트 동일)
  - `tests/clip-replace-take-ui.test.mjs` 추가(원본 준비 폴더와 바이트 동일, 30개 테스트)
  - `docs/modules/clip-replace-take-ui.md` 추가(계약·상태 전이·본체 연결 지점·GLM 검수 대상)
  - `src/index.mjs`에 `export * as clipReplaceTake from './modules/clip-replace-take-ui.mjs';` 1줄 추가
  - `tests/index.test.mjs` 네임스페이스 목록에 `clipReplaceTake` 추가 + `clipReplaceTake` 통합 테스트 1개 추가
  - `INTEGRATION.md` 최상단 배치 DP 절 추가(기존 DO 이하 절 무변경)
- 재사용(중복 구현 없음):
  - `src/modules/clip-replace-take-ui.mjs`는 `./clip-duplicate-array-ui.mjs`의 `validateClip`과 `./media-relink-ui.mjs`의 `getBlockedReason`·`normalizePath`·`basenameOf`를 상대 import로 재사용한다.
  - 두 기존 파일은 통합 저장소에 이미 존재하며 원본 준비 폴더 스냅샷과 `cmp` 바이트 동일(차이 0)이므로 별도 스냅샷을 추가하지 않았다.
  - 기존 export는 재수출하지 않고 내부 import만 하므로 이름 충돌 없음.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **258**개·고유 네임스페이스 258개·고유 대상 경로 258개·export 대상 파일 누락 0개, 런타임 export 키 258개 고유.
  - `tests/index.test.mjs` 네임스페이스 목록(258개, 고유 258개)과 런타임 export 목록 일치(누락 0·초과 0).
  - 신규 네임스페이스 `clipReplaceTake`는 기존 257개 네임스페이스와 중복 없음.
- 파일명 충돌 없음: `src/modules/clip-replace-take-ui.mjs`, `tests/clip-replace-take-ui.test.mjs`, `docs/modules/clip-replace-take-ui.md` 모두 신규 1개씩.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/dp-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6493
ℹ suites 0
ℹ pass 6493
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **237/237 통과, 실패 0, EXIT:0** (로그 `/tmp/dp-index-test.log`, 말미 `EXIT:0` 기록)
- `node --test tests/clip-replace-take-ui.test.mjs` → **30/30 통과, 실패 0, EXIT:0** (로그 `/tmp/dp-module-test.log`, 말미 `EXIT:0` 기록)
- 원본 준비 폴더 재실행: `node --test tests/*.test.mjs` → **30/30 통과, 실패 0, EXIT:0** (로그 `/tmp/dp-source-test.log`)
- 구조 검증: `src/modules/` 258개 엔트리, `src/index.mjs` `export * as` 258개, 런타임 export 키 258 고유, export 대상 파일 누락 0, `tests/` 260개 엔트리(`*.test.mjs` 233개 + `*.test.js` 2개 + 하위 디렉토리 25개), `docs/modules/` 258개.

## 2. 누적 구조

| 항목 | DP 값 | DO 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 258 | 257 | +1 |
| `src/index.mjs` export | 258 | 257 | +1 |
| `tests/` 엔트리 | 260 | 259 | +1 |
| `docs/modules/` 문서 | 258 | 257 | +1 |
| 전체 테스트 | 6493/6493 통과 | 6462/6462 통과 | +31 |
| `tests/index.test.mjs` | 237/237 통과 | 236/236 통과 | +1 |

## 3. 제외 사유 요약

- **신규 통합**: `monta-clip-replace-take-ui-prep` 1개(`clipReplaceTake`). 원본 완료 로그 `EXIT:0`·30/30 통과, DO 이후 유일한 신규 완료 모듈.
- **미완료 모듈**: 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **중복 제외**: 장면 전환 검토 UI(`sceneCutReview`, DL 기통합), 효과 즐겨찾기·최근 사용 UI(DH 기통합), 텍스트 클립 인라인 편집 UI(CI 기통합), 구돌이 클립 색상 라벨(BZ `0c6376d`, 기존 `clipColorLabelBatch`와 겹침·원본 맥2 미동기화), 픽돌이 타임라인 루프(`6d10a5d`, 기존 `timelineLoopPlayback`과 겹침), `timeline-range-loop`(기존 `timelineAbLoopRange`와 겹침).
- **기통합**: `sceneCutReview`(DL), `sceneDetectSplit`, `thumbnailCacheRegen`(BW), `clipRename`(AW), `timelineThumbWave2`(AX), `textClipInlineEdit`(CI), `effectFavoritesRecent`(DH), A~DO 누적 257개.
- **DO 검수 지적 수정 커밋 없음**: DO HEAD `9bc7d8e` 이후 추가 커밋 없음, `monta-review-batch-do` 판정 통과(수정 필요 0·차단 0·비차단 참고 2건, 모두 조치 불요).

## 4. 본체 연결 지점

- `INTEGRATION.md` 최상단 `배치 DP` 절에 신규 모듈 `clipReplaceTake`와 본체 연결 지점을 명시했다.
- `docs/modules/clip-replace-take-ui.md`에 데이터 계약·상태 전이·오류 코드·공개 API·본체 연결 지점(타임라인 선택/컨텍스트 메뉴, 미디어 빈/테이크 목록, 정책·승계 토글, 적용/되돌리기, 호스트 어댑터, AI/MCP)을 기록했다.
- 기존 `src/index.mjs` 257개 export와 `tests/index.test.mjs` 257개 네임스페이스 목록은 유지하고 `clipReplaceTake` 1개만 추가했다. 본체는 각 `docs/modules/<문서>`의 계약과 `INTEGRATION.md`의 배치 표를 그대로 사용한다.
- 플랫폼 원칙: 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 신규 모듈은 OS 분기·경로 API·인코더·단축키·파일 시스템 접근이 없는 순수 ESM이다.
- 아이콘 중심 심플 UI 원칙: 신규 모듈은 `buildClipReplaceTakeView`로 아이콘·배지(`check`/`scissors`/`snowflake`/`ban`)와 아이콘 액션(`replace`/`undo`/`list-checks`) 중심 뷰 모델만 노출한다.

## 5. GLM 사후 검수 대상

- 이 DP 통합 결과(`cb/integrate-20261220-dp`, 통합 커밋 `02e53e0`)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` DP 절·`docs/modules/clip-replace-take-ui.md`·기준선 준비 커밋(`6279e08`) 변경분은 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다(Z.AI GLM Coding Plan 경로 미사용).
- **GLM 통과 전 main 병합·push 금지.**
