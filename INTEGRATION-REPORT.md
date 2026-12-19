# 몬타컷 완료 모듈 브랜치 통합 배치 DU 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-du` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: DT (`cb/integrate-20261220-dt`, HEAD `088217a5baf1b07f72c071a52b9350ae75bd5b47`, DT 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-du`
- 통합 커밋: `e6fe6f97cb78abaa38eca4df3de48445bdf8001d` (`feat: integrate batch DU background remove UI module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (최종 HEAD)
- 본체 main 수정·병합·push 없음 (DT 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**DT(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(`monta-background-remove-ui-prep`, 배경 제거(인물/피사체 분리) UI)를 중복 없이 통합했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **1개** (`backgroundRemove` 네임스페이스, 단일 파일 `src/modules/background-remove-ui.mjs`, 공개 export 51개)
- 누적 구조(DU): `src/modules/` **261**개 엔트리, `src/index.mjs` **261**개 네임스페이스 export(중복 0·export 대상 파일 누락 0), `tests/` **263**개 엔트리(`*.test.mjs` 236개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **261**개 문서.
- 전체 테스트: `node --test` **6586/6586 통과, 실패 0, EXIT:0** (DT 6552 + 신규 모듈 테스트 33 + index 통합 테스트 1).
- 신규 모듈 단독: `node --test tests/background-remove-ui.test.mjs` **33/33 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **240/240 통과, 실패 0, EXIT:0** (DT 239 + `backgroundRemove` 통합 테스트 1).
- `INTEGRATION.md` 최상단에 배치 DU 절을 추가해 신규 모듈·본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 DT 보고서 커밋 `088217a` 2026-12-20 04:56:52 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 DT 보고서 커밋(04:56:52) 이후 실행 시점(2026-12-20 05:17~05:20)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- DT 이후 갱신된 모듈 소스·테스트·문서 전수 확인:
  - `~/cb-work/`에서 기준 시각(04:56:52) 이후 수정된 `*.mjs`·`*.js`·`*.json`·`*.py`·`*.md`를 통합/검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 조건으로 스캔 → **6개 파일 모두 `monta-background-remove-ui-prep` 소속**:
    - `src/modules/background-remove-ui.mjs`, `tests/background-remove-ui.test.mjs`, `INTEGRATION.md`, `package.json`, `src/modules/mask-edit-ui.mjs`, `src/modules/chroma-key-plan.mjs`
  - 같은 기간 갱신된 최상위 디렉토리는 `monta-background-remove-ui-prep`(신규 완료 모듈), `logs/`, `prompts/`, `monta-review-batch-dt/`(DT 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-du/`(본 배치)뿐이다. 다른 신규 모듈 디렉토리 0개다.
  - `logs/`에서 04:56:52 이후 갱신된 로그는 `monta-integrate-batch-dt.log`(04:57, 본 배치 DT), `monta-review-batch-dt.log`(04:59, 검수), `monta-background-remove-ui-prep.log`(05:11, 신규 완료 모듈), `monta-integrate-batch-du.log`(05:17, 본 배치)뿐이다.
- DT 저장소(`monta-integrate-batch-dt`) 최신 커밋은 DT 보고서 커밋 `088217a`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-dt` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 3건이며, 따라서 DT 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음. 신규 후보 `monta-background-remove-ui-prep`는 원본 로그 말미 `EXIT:0`·`tests/node-test.log` 33/33 통과로 완료 확인했다.

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| `monta-background-remove-ui-prep` (배경 제거 UI) | 완료 | 원본 `logs/monta-background-remove-ui-prep.log` 말미 `EXIT:0`, `tests/node-test.log` `tests 33 / pass 33 / fail 0`, 맥2 재실행 33/33 `EXIT:0` | **`backgroundRemove`로 통합** |
| 신규 완료 모듈 (DT 이후, 위 1개 외) | 없음 | 기준 시각 이후 모듈 소스 파일은 모두 위 디렉토리 소속, 다른 신규 모듈 디렉토리 0개 | 추가 통합 대상 없음 |
| `audioStemExport` (DT) | 기통합 | `src/modules/audio-stem-export/index.mjs`·`tests/audio-stem-export.test.mjs`·`docs/modules/audio-stem-export.md` 존재, DT 이후 변경 없음 | 재통합 안 함 |
| `transcriptTextEditRipple` (DQ) | 기통합 | `src/modules/transcript-text-edit-ripple-ui.mjs` 존재, DT 이후 변경 없음 | 재통합 안 함 |
| `clipReplaceTake` (DP) | 기통합 | `src/modules/clip-replace-take-ui.mjs` 존재 | 재통합 안 함 |
| `clipReplace` (소스 교체 액션 핸들러) | 기통합 | `src/modules/clip-replace.mjs` 존재 | 재통합 안 함 |
| `sceneCutReview` (DL) | 기통합 | `src/modules/scene-cut-review-ui.mjs` 존재 | 재통합 안 함 |
| 장면 전환 감지·분할 (`sceneDetectSplit`) | 기통합 | `src/modules/scene-detect-split-ui.mjs` 존재 | 재통합 안 함 |
| 효과 즐겨찾기·최근 사용 UI (`effectFavoritesRecent`, DH) | 기통합 | `src/modules/effect-favorites-recent-ui.mjs` 존재 | 재통합 안 함 |
| 텍스트 클립 인라인 편집 UI (`textClipInlineEdit`, CI) | 기통합 | `src/modules/monta-text-clip-inline-edit-ui.mjs` 존재 | 재통합 안 함 |
| 구돌이 클립 색상 라벨 (`clipColorLabelBatch`, BZ) | 완료·중복 판정 | BZ 보고서·커밋 `0c6376d`에서 기존 `clipColorLabelBatch`와 기능 영역 겹침으로 중복 판정. 원본은 맥2 미동기화 | 재통합 안 함(제외 사유: 중복, 원본 미동기화) |
| 타임라인 썸네일·파형 캐시 무효화·재생성 (`thumbnailCacheRegen`, BW) | 기통합 | `src/modules/thumbnail-cache-regen.mjs` 존재 | 재통합 안 함 |
| 픽돌이 클립 이름 일괄 변경 (`clipRename`, AW) | 기통합 | `src/modules/clip-rename.mjs` 존재 | 재통합 안 함 |
| 픽돌이 타임라인 루프 | 완료·중복 판정 | 전용 통합 작업 `monta-integrate-pikdori-loop` 보고서 커밋 `6d10a5d`에서 기존 `timelineLoopPlayback`과 기능 겹침으로 중복 판정 | 중복 제외 |
| `timeline-range-loop` | 겹침 | 별도 모듈 디렉토리 없음. 기존 `timelineAbLoopRange`와 기능 겹침 | 중복 통합 제외 |
| `monta-timeline-thumb-wave-ui-prep2` (`timelineThumbWave2`, AX) | 기통합 | 원본 로그 `EXIT:1`(rate limit)이나 맥2 재실행 47/47 `EXIT:0` 증거로 AX에서 통합 | 재통합 안 함 |
| `monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep` | 미완료/빈 디렉토리 | 각 디렉토리 빈 상태(`ls -A` 0개), 로그는 모델 출력 잘림 `EXIT:1`로 완료 모듈 산출물 없음(workspace dock은 `monta-workspace-dock-ui-prep2`가 `EXIT:0`으로 기통합) | 신규 후보 아님 |
| 미완료 모듈 | 없음 | DT 이후 미완료로 남은 신규 모듈 후보 없음 | 제외 사유 없음 |
| A~DT 누적 260개 모듈 | 기통합 | DT 기준선 `088217a`에 포함 | 재통합 안 함 |

### 1-3. 통합 내용·재사용·export 충돌 확인

- 통합 커밋 `e6fe6f9` 변경:
  - `src/modules/background-remove-ui.mjs` 추가(원본 준비 폴더와 바이트 동일)
  - `tests/background-remove-ui.test.mjs` 추가(원본 준비 폴더와 바이트 동일, 33개 테스트)
  - `docs/modules/background-remove-ui.md` 추가(원본 `INTEGRATION.md` 계약·상태 전이·본체 연결 지점·플랫폼 경계·GLM 검수 대상 보존)
  - `src/index.mjs`에 `export * as backgroundRemove from './modules/background-remove-ui.mjs';` 1줄(+ 주석 1줄) 추가
  - `tests/index.test.mjs` 네임스페이스 목록에 `backgroundRemove` 추가 + `backgroundRemove` 통합 테스트 1개 추가
  - `INTEGRATION.md` 최상단 배치 DU 절 추가(기존 DT 이하 절 무변경)
  - `package.json` 작업 이름 `monta-integrate-batch-dt` → `monta-integrate-batch-du` 1줄
- 재사용(중복 구현 없음):
  - 신규 모듈은 기존 `mask-edit-ui`의 `DEFAULT_FEATHER_MAX`/`clamp01`/`computeFeatherBoundary`로 페더 경계를 계산하고 자체 페더 px 계산식을 새로 만들지 않는다.
  - 기존 `chroma-key-plan`의 `parseHexColor`/`validateIntensity`/`clamp`로 단색 배경 파싱·강도 검증·클램프를 재사용한다.
  - 두 기존 모듈은 통합 저장소의 `src/modules/mask-edit-ui.mjs`·`src/modules/chroma-key-plan.mjs`와 `cmp` 바이트 동일이며, 상대 import만 사용하고 기존 export를 재수출하지 않는다.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **261**개·고유 네임스페이스 261개·고유 대상 경로 261개·export 대상 파일 누락 0개.
  - `tests/index.test.mjs` 네임스페이스 목록(261개)과 런타임 export 목록 일치(누락 0·초과 0, 테스트 통과로 확인).
  - 신규 네임스페이스 `backgroundRemove`는 기존 260개 네임스페이스와 중복 없음. 모듈 공개 export 51개 전부 `BACKGROUND_REMOVE_`/`BackgroundRemove`/`backgroundRemove` 토큰을 포함하며 중복 0.
- 플랫폼·디자인 원칙:
  - OS 분기·경로 API·타이머·파일 시스템·인코더 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 경로 표시·파일 접근·단축키·GPU 워커는 호스트 어댑터로 위임한다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
  - 아이콘 중심 심플 UI: `buildBackgroundRemoveView`가 모드 탭·가장자리 컨트롤·배경 옵션·미리보기 모드·큐 상태·액션 아이콘과 짧은 배지 중심 데이터를 반환한다.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/du-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6586
ℹ suites 0
ℹ pass 6586
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **240/240 통과, 실패 0, EXIT:0** (로그 `/tmp/du-index-test.log`, 말미 `EXIT:0` 기록)
- `node --test tests/background-remove-ui.test.mjs` → **33/33 통과, 실패 0, EXIT:0** (로그 `/tmp/du-bg-test.log`, 말미 `EXIT:0` 기록)
- 구조 검증: `src/modules/` 261개 엔트리, `src/index.mjs` `export * as` 261개, 고유 네임스페이스 261·고유 대상 경로 261, export 대상 파일 누락 0, `tests/` 263개 엔트리(`*.test.mjs` 236개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` 261개.

## 2. 누적 구조

| 항목 | DU 값 | DT 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 261 | 260 | +1 |
| `src/index.mjs` export | 261 | 260 | +1 |
| `tests/` 엔트리 | 263 | 262 | +1 |
| `docs/modules/` 문서 | 261 | 260 | +1 |
| 전체 테스트 | 6586/6586 통과 | 6552/6552 통과 | +34 |
| `tests/index.test.mjs` | 240/240 통과 | 239/239 통과 | +1 |

## 3. 제외 사유 요약

- **신규 완료 모듈**: `monta-background-remove-ui-prep` 1개만 통합. DT 이후 다른 신규 모듈 디렉토리·소스 파일 없음.
- **미완료 모듈**: DT 이후 미완료로 남은 신규 모듈 후보 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **중복 제외**: `audioStemExport`(DT 기통합), `transcriptTextEditRipple`(DQ 기통합), `clipReplaceTake`(DP 기통합), `clipReplace`, `sceneCutReview`(DL 기통합), `sceneDetectSplit`, `effectFavoritesRecent`(DH 기통합), `textClipInlineEdit`(CI 기통합), 구돌이 클립 색상 라벨(BZ `0c6376d`, 기존 `clipColorLabelBatch`와 겹침·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`6d10a5d`, 기존 `timelineLoopPlayback`과 겹침), `timeline-range-loop`(기존 `timelineAbLoopRange`와 겹침), `timelineThumbWave2`(AX).
- **기통합**: A~DT 누적 260개.
- **DT 검수 지적 수정 커밋 없음**: DT HEAD `088217a` 이후 추가 커밋 없음, `monta-review-batch-dt` 판정 통과(수정 필요 0·차단 0·비차단 참고 3건, 모두 조치 불요).

## 4. 본체 연결 지점

- `INTEGRATION.md` 최상단 `배치 DU` 절에 신규 `backgroundRemove` 모듈의 본체 연결 지점(클립 선택·구간, 분리 모드·페더/수축·확장·스필, 배경 대체 4종, 미리보기, 처리 큐 FIFO·재시도·취소, 비파괴 적용·최초 원본 되돌리기, 직렬화, AI 레시피·MCP, 기존 `mask-edit-ui`/`chroma-key-plan` 재사용, 플랫폼 경계)을 명시했다.
- `src/index.mjs` 261개 export와 `tests/index.test.mjs` 261개 네임스페이스 목록을 맞췄고, 기존 260개 export는 그대로 유지한다. 본체는 `docs/modules/background-remove-ui.md`의 계약과 `INTEGRATION.md`의 배치 DU·DT·DS·DR·DQ… 표를 사용한다.
- 플랫폼 원칙: 신규 모듈은 플랫폼 의존 코드가 없는 순수 ESM이며 경로·인코더·단축키 차이는 호스트 어댑터 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 심플 UI 원칙 유지.

## 5. GLM 사후 검수 대상

- 이 DU 통합 결과(`cb/integrate-20261220-du`, 통합 커밋 `e6fe6f9` 및 본 보고서 커밋)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` DU 절·`docs/modules/background-remove-ui.md`·신규 모듈/테스트는 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다(Z.AI GLM Coding Plan 경로 미사용).
- **GLM 통과 전 main 병합·push 금지.**
