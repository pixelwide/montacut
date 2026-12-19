# 몬타컷 완료 모듈 브랜치 통합 배치 DT 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-dt` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: DS (`cb/integrate-20261220-ds`, HEAD `9bd279020946a8bd389a606274509332c869490b`, DS 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-dt`
- 통합 커밋: `29825ff69a581504043fa1297a3127353a411e5a` (`feat: integrate batch DT audio stem export UI module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (최종 HEAD)
- 본체 main 수정·병합·push 없음 (DS 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**DS(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(`monta-audio-stem-export-ui-prep`, 오디오 스템(트랙별·역할별) 내보내기 UI)를 중복 없이 통합했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **1개** (`audioStemExport` 네임스페이스, 디렉토리 모듈 `src/modules/audio-stem-export/` 8파일, 배럴 export 82개)
- 누적 구조(DT): `src/modules/` **260**개 엔트리, `src/index.mjs` **260**개 네임스페이스 export(중복 0·export 대상 파일 누락 0), `tests/` **262**개 엔트리(`*.test.mjs` 235개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **260**개 문서.
- 전체 테스트: `node --test` **6552/6552 통과, 실패 0, EXIT:0** (DS 6523 + 신규 모듈 테스트 28 + index 통합 테스트 1).
- 신규 모듈 단독: `node --test tests/audio-stem-export.test.mjs` **28/28 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **239/239 통과, 실패 0, EXIT:0** (DS 238 + `audioStemExport` 통합 테스트 1).
- `INTEGRATION.md` 최상단에 배치 DT 절을 추가해 신규 모듈·본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 DS 보고서 커밋 `9bd2790` 2026-12-20 04:28:48 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 DS 보고서 커밋(04:28:48) 이후 실행 시점(2026-12-20 04:53~04:56)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- DS 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `~/cb-work/`에서 기준 시각(04:28:48) 이후 수정된 `*.mjs`·`*.js`·`*.json`·`*.py`를 통합/검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 조건으로 스캔 → **2개 파일 모두 `monta-audio-stem-export-ui-prep` 소속**:
    - `package.json`, `tests/audio-stem-export.test.mjs` (그 외 모듈 소스 8개는 04:39~04:50 생성)
  - 같은 기간 갱신된 최상위 디렉토리는 `monta-audio-stem-export-ui-prep`(신규 완료 모듈), `logs/`, `prompts/`, `monta-review-batch-ds/`(DS 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-dt/`(본 배치)뿐이다. 다른 신규 모듈 디렉토리 0개다.
  - `logs/`에서 04:28:48 이후 갱신된 로그는 `monta-audio-stem-export-ui-prep.log`(04:51, 신규 완료 모듈), `monta-review-batch-ds.log`(04:53, 검수), `monta-integrate-batch-dt.log`(04:53, 본 배치)뿐이다.
- DS 저장소(`monta-integrate-batch-ds`) 최신 커밋은 DS 보고서 커밋 `9bd2790`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-ds` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 2건이며, 따라서 DS 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음. 신규 후보 `monta-audio-stem-export-ui-prep`는 원본 로그 말미 `EXIT:0`·`support/node-test-output.txt` 28/28 통과로 완료 확인했다.

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| `monta-audio-stem-export-ui-prep` (오디오 스템 내보내기 UI) | 완료 | 원본 `logs/monta-audio-stem-export-ui-prep.log` 말미 `EXIT:0`, `support/node-test-output.txt` `tests 28 / pass 28 / fail 0`, 맥2 재실행 28/28 `EXIT:0` | **`audioStemExport`로 통합** |
| 신규 완료 모듈 (DS 이후, 위 1개 외) | 없음 | 기준 시각 이후 모듈 소스 파일은 모두 위 디렉토리 소속, 다른 신규 모듈 디렉토리 0개 | 추가 통합 대상 없음 |
| `transcriptTextEditRipple` (DQ) | 기통합 | `src/modules/transcript-text-edit-ripple-ui.mjs`·`tests/transcript-text-edit-ripple-ui.test.mjs`·`docs/modules/transcript-text-edit-ripple-ui.md` 존재, DS 이후 변경 없음 | 재통합 안 함 |
| `clipReplaceTake` (DP) | 기통합 | `src/modules/clip-replace-take-ui.mjs` 존재, DS 이후 변경 없음 | 재통합 안 함 |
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
| 미완료 모듈 | 없음 | DS 이후 미완료로 남은 신규 모듈 후보 없음 | 제외 사유 없음 |
| A~DS 누적 259개 모듈 | 기통합 | DS 기준선 `9bd2790`에 포함 | 재통합 안 함 |

### 1-3. 통합 내용·재사용·export 충돌 확인

- 통합 커밋 `29825ff` 변경:
  - `src/modules/audio-stem-export/` 디렉토리 모듈 8파일 추가(원본 준비 폴더와 바이트 동일): `index.mjs`, `constants.mjs`, `errors.mjs`, `platform.mjs`, `filename.mjs`, `state.mjs`, `plan.mjs`, `recipe.mjs`
  - `tests/audio-stem-export.test.mjs` 추가(원본 준비 폴더와 바이트 동일, 28개 테스트)
  - `docs/modules/audio-stem-export.md` 추가(계약·상태 전이·본체 연결 지점·플랫폼 경계·GLM 검수 대상, 통합 저장소 경로로 참조 갱신)
  - `src/index.mjs`에 `export * as audioStemExport from './modules/audio-stem-export/index.mjs';` 1줄(+ 주석 1줄) 추가
  - `tests/index.test.mjs` 네임스페이스 목록에 `audioStemExport` 추가 + `audioStemExport` 통합 테스트 1개 추가
  - `INTEGRATION.md` 최상단 배치 DT 절 추가(기존 DS 이하 절 무변경)
  - `package.json` 작업 이름 `monta-integrate-batch-ds` → `monta-integrate-batch-dt` 1줄
- 재사용(중복 구현 없음):
  - 신규 모듈은 기존 출력 큐(`src/modules/export-queue-ui.mjs`)와 라우드니스(`src/modules/loudness-normalize-ui.mjs`)에 상태 전이·게인 계산을 중복 구현하지 않고, `toStemExportQueueItems`/`createStemExportLoudnessHandoff`로 인계 데이터만 생성한다.
  - 내부 파일 간 상대 import(`./constants.mjs` 등)만 사용하며 기존 모듈 export 재수출 없음.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **260**개·고유 네임스페이스 260개·고유 대상 경로 260개·export 대상 파일 누락 0개, 런타임 export 키 260개 고유.
  - `tests/index.test.mjs` 네임스페이스 목록(260개)과 런타임 export 목록 일치(누락 0·초과 0).
  - 신규 네임스페이스 `audioStemExport`는 기존 259개 네임스페이스와 중복 없음. 모듈 공개 export 82개 전부 `StemExport`/`STEM_EXPORT_`/`stemExport` 접두사, 중복 0.
- 플랫폼·디자인 원칙:
  - 플랫폼 의존 코드는 `src/modules/audio-stem-export/platform.mjs` 한 곳에 모으고 맥 전용 목록(`STEM_EXPORT_MAC_ONLY`)을 표시·목록화했다. 경로 어댑터(`posix` 기본, `win32` 교체 가능) 뒤에 차이를 둔다. 맥 기준 개발, Windows·Linux 빌드·테스트 미수행.
  - 아이콘 중심 심플 UI: `getStemExportUi`가 그룹/트랙/툴바/경고/충돌 아이콘과 짧은 배지·액션만 노출한다.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/dt-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6552
ℹ suites 0
ℹ pass 6552
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **239/239 통과, 실패 0, EXIT:0** (로그 `/tmp/dt-index-test.log`, 말미 `EXIT:0` 기록)
- `node --test tests/audio-stem-export.test.mjs` → **28/28 통과, 실패 0, EXIT:0** (로그 `/tmp/dt-stem-test.log`, 말미 `EXIT:0` 기록)
- 구조 검증: `src/modules/` 260개 엔트리, `src/index.mjs` `export * as` 260개, 런타임 export 키 260 고유, export 대상 파일 누락 0, `tests/` 262개 엔트리(`*.test.mjs` 235개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` 260개.

## 2. 누적 구조

| 항목 | DT 값 | DS 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 260 | 259 | +1 |
| `src/index.mjs` export | 260 | 259 | +1 |
| `tests/` 엔트리 | 262 | 261 | +1 |
| `docs/modules/` 문서 | 260 | 259 | +1 |
| 전체 테스트 | 6552/6552 통과 | 6523/6523 통과 | +29 |
| `tests/index.test.mjs` | 239/239 통과 | 238/238 통과 | +1 |

## 3. 제외 사유 요약

- **신규 완료 모듈**: `monta-audio-stem-export-ui-prep` 1개만 통합. DS 이후 다른 신규 모듈 디렉토리·소스 파일 없음.
- **미완료 모듈**: DS 이후 미완료로 남은 신규 모듈 후보 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **중복 제외**: `transcriptTextEditRipple`(DQ 기통합), `clipReplaceTake`(DP 기통합), `clipReplace`, `sceneCutReview`(DL 기통합), `sceneDetectSplit`, `effectFavoritesRecent`(DH 기통합), `textClipInlineEdit`(CI 기통합), 구돌이 클립 색상 라벨(BZ `0c6376d`, 기존 `clipColorLabelBatch`와 겹침·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`6d10a5d`, 기존 `timelineLoopPlayback`과 겹침), `timeline-range-loop`(기존 `timelineAbLoopRange`와 겹침), `timelineThumbWave2`(AX).
- **기통합**: A~DS 누적 259개.
- **DS 검수 지적 수정 커밋 없음**: DS HEAD `9bd2790` 이후 추가 커밋 없음, `monta-review-batch-ds` 판정 통과(수정 필요 0·차단 0·비차단 참고 2건, 모두 조치 불요).

## 4. 본체 연결 지점

- `INTEGRATION.md` 최상단 `배치 DT` 절에 신규 `audioStemExport` 모듈의 본체 연결 지점(트랙→스템 상태, 배정 UI, 음소거/솔로·믹스 승계·타이밍, 파일명 규칙·충돌, 계획·UI, 기존 출력 큐/라우드니스 인계, undo·직렬화, AI 레시피·MCP, 플랫폼 경계)을 명시했다.
- `src/index.mjs` 260개 export와 `tests/index.test.mjs` 260개 네임스페이스 목록을 맞췄고, 기존 259개 export는 그대로 유지한다. 본체는 `docs/modules/audio-stem-export.md`의 계약과 `INTEGRATION.md`의 배치 DT·DS·DR·DQ… 표를 사용한다.
- 플랫폼 원칙: 플랫폼 의존 코드는 호스트 어댑터 경계(`platform.mjs`)에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 심플 UI 원칙 유지.

## 5. GLM 사후 검수 대상

- 이 DT 통합 결과(`cb/integrate-20261220-dt`, 통합 커밋 `29825ff` 및 본 보고서 커밋)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` DT 절·`docs/modules/audio-stem-export.md`·신규 모듈/테스트는 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다(Z.AI GLM Coding Plan 경로 미사용).
- **GLM 통과 전 main 병합·push 금지.**
