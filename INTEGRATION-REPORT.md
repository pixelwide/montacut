# 몬타컷 완료 모듈 브랜치 통합 배치 DQ 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-dq` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: DP (`cb/integrate-20261220-dp`, HEAD `1527dcc448ce642fe620a06e138d5e6ad55c900d`, DP 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-dq`
- 기준선 준비 커밋: `d3496b181fd8f521404f705725850158c278f7f5` (`chore: prepare batch DQ baseline`)
- 통합 커밋: `1bdd71d15b77c7d450c6f9319efef08e1f080717` (`feat: integrate batch DQ transcript text edit ripple UI module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (최종 HEAD)
- 본체 main 수정·병합·push 없음 (DP 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**DP(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(`monta-transcript-text-edit-ripple-ui-prep`, 대본 텍스트 기반 편집·문장 삭제 리플 UI)를 중복 없이 통합했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **1개** (`transcriptTextEditRipple` 네임스페이스)
- 누적 구조(DQ): `src/modules/` **259**개 엔트리, `src/index.mjs` **259**개 네임스페이스 export(중복 0·export 대상 파일 누락 0), `tests/` **261**개 엔트리(`*.test.mjs` 234개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **259**개 문서.
- 전체 테스트: `node --test` **6523/6523 통과, 실패 0, EXIT:0** (DP 6493 + 신규 모듈 테스트 29 + index 통합 테스트 1).
- 신규 모듈 단독: `node --test tests/transcript-text-edit-ripple-ui.test.mjs` **29/29 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **238/238 통과, 실패 0, EXIT:0** (DP 237 + `transcriptTextEditRipple` 통합 테스트 1).
- `INTEGRATION.md` 최상단에 배치 DQ 절을 추가해 신규 모듈·본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 DP 보고서 커밋 `1527dcc` 2026-12-20 03:47:44 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 DP 보고서 커밋(03:47:44) 이후 실행 시점(2026-12-20 04:14)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 본 배치 저장소·통합/검수 저장소 클론 제외, `node_modules` 제외).
- DP 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `~/cb-work/`에서 기준 시각(03:47:44) 이후 수정된 `*.mjs`·`*.js`·`*.json`·`*.py`를 통합/검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 조건으로 스캔 → **6개 파일 모두 `monta-transcript-text-edit-ripple-ui-prep` 소속**:
    - `package.json`, `src/modules/transcript-text-edit-ripple-ui.mjs`, `tests/transcript-text-edit-ripple-ui.test.mjs`
    - `src/modules/silence-trim-ui.mjs`, `src/modules/range-lift-extract-ui.mjs`, `src/modules/subtitle-edit-ui.mjs` (기존 모듈 재사용 스냅샷, 통합 저장소 기존 파일과 `cmp` 바이트 동일)
  - 같은 기간 갱신된 최상위 디렉토리는 `monta-transcript-text-edit-ripple-ui-prep`(신규 완료 모듈), `logs/`, `prompts/`, `monta-integrate-batch-dp/`, `monta-review-batch-dp/`, `monta-integrate-batch-dq/`뿐이다. 다른 신규 모듈 디렉토리 0개다.
  - `logs/`에서 03:47:44 이후 갱신된 로그는 `monta-transcript-text-edit-ripple-ui-prep.log`(04:09, 신규 완료 모듈), `monta-review-batch-dp.log`(04:14, 검수), `monta-integrate-batch-dq.log`(04:14, 본 배치)뿐이다.
- DP 저장소(`monta-integrate-batch-dp`) 최신 커밋은 DP 보고서 커밋 `1527dcc`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-dp` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 4건이며, 따라서 DP 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음. 신규 후보 `monta-transcript-text-edit-ripple-ui-prep`는 원본 로그 `EXIT:0`·`tests/node-test.log` 29/29 통과로 완료 확인했다.

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| `monta-transcript-text-edit-ripple-ui-prep` (대본 텍스트 기반 편집·문장 삭제 리플 UI) | 완료 | 원본 `logs/monta-transcript-text-edit-ripple-ui-prep.log` 말미 `EXIT:0`, `tests/node-test.log` `tests 29 / pass 29 / fail 0`, 맥2 재실행 29/29 `EXIT:0` | **`transcriptTextEditRipple`로 통합** |
| 신규 완료 모듈 (DP 이후, 위 1개 외) | 없음 | 기준 시각 이후 모듈 소스 파일은 모두 위 디렉토리 소속, 다른 신규 모듈 디렉토리 0개 | 추가 통합 대상 없음 |
| `monta-clip-replace-take-ui-prep` (`clipReplaceTake`) | 기통합(DP) | DP 통합 커밋 `02e53e0`·`src/modules/clip-replace-take-ui.mjs`·`tests/clip-replace-take-ui.test.mjs`·`docs/modules/clip-replace-take-ui.md` 존재, DP 이후 변경 없음 | 재통합 안 함 |
| `clipReplace` (소스 교체 액션 핸들러) | 기통합 | `src/modules/clip-replace.mjs` 존재. DP 검수 참고대로 단일 클립 소스 교체 영역 일부 겹치나 신규 모듈은 대본 토큰 선택·리플 삭제·동반 정책·삭제 기록/복원 담당으로 역할 경계 분리 | 재통합 안 함 |
| `sceneCutReview` (DL) | 기통합 | `src/modules/scene-cut-review-ui.mjs` 존재, DP 이후 변경 없음 | 재통합 안 함 |
| 장면 전환 감지·분할 (`sceneDetectSplit`) | 기통합 | `src/modules/scene-detect-split-ui.mjs` 존재, DP 이후 변경 없음 | 재통합 안 함 |
| 효과 즐겨찾기·최근 사용 UI (`effectFavoritesRecent`, DH) | 기통합 | `src/modules/effect-favorites-recent-ui.mjs` 존재 | 재통합 안 함 |
| 텍스트 클립 인라인 편집 UI (`textClipInlineEdit`, CI) | 기통합 | `src/modules/monta-text-clip-inline-edit-ui.mjs` 존재 | 재통합 안 함 |
| 구돌이 클립 색상 라벨 (`clipColorLabelBatch`, BZ) | 완료·중복 판정 | BZ 보고서·커밋 `0c6376d`에서 기존 `clipColorLabelBatch`와 기능 영역 겹침으로 중복 판정. 원본은 맥2 미동기화 | 재통합 안 함(제외 사유: 중복, 원본 미동기화) |
| 타임라인 썸네일·파형 캐시 무효화·재생성 (`thumbnailCacheRegen`, BW) | 기통합 | `src/modules/thumbnail-cache-regen.mjs` 존재 | 재통합 안 함 |
| 픽돌이 클립 이름 일괄 변경 (`clipRename`, AW) | 기통합 | `src/modules/clip-rename.mjs` 존재 | 재통합 안 함 |
| 픽돌이 타임라인 루프 | 완료·중복 판정 | 전용 통합 작업 `monta-integrate-pikdori-loop` 보고서 커밋 `6d10a5d`에서 기존 `timelineLoopPlayback`과 기능 겹침으로 중복 판정 | 중복 제외 |
| `timeline-range-loop` | 겹침 | 별도 모듈 디렉토리 없음. 기존 `timelineAbLoopRange`와 기능 겹침 | 중복 통합 제외 |
| `monta-timeline-thumb-wave-ui-prep2` (`timelineThumbWave2`, AX) | 기통합 | 원본 로그 `EXIT:1`(rate limit)이나 맥2 재실행 47/47 `EXIT:0` 증거로 AX에서 통합 | 재통합 안 함 |
| `monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep` | 미완료/빈 디렉토리 | 각 디렉토리 빈 상태(`ls -A` 0개), 로그는 모델 출력 잘림 `EXIT:1`로 완료 모듈 산출물 없음(workspace dock은 `monta-workspace-dock-ui-prep2`가 `EXIT:0`으로 기통합) | 신규 후보 아님 |
| 미완료 모듈 | 없음 | DP 이후 미완료로 남은 신규 모듈 후보 없음 | 제외 사유 없음 |
| A~DP 누적 258개 모듈 | 기통합 | DP 기준선 `1527dcc`에 포함 | 재통합 안 함 |

### 1-3. 통합 내용·재사용·export 충돌 확인

- 기준선 `1527dcc` 대비 기준선 준비 커밋 `d3496b1` 변경: `package.json`(작업 이름 `monta-integrate-batch-dp` → `monta-integrate-batch-dq`) 1줄.
- 통합 커밋 `1bdd71d` 변경:
  - `src/modules/transcript-text-edit-ripple-ui.mjs` 추가(원본 준비 폴더와 바이트 동일)
  - `tests/transcript-text-edit-ripple-ui.test.mjs` 추가(원본 준비 폴더와 바이트 동일, 29개 테스트)
  - `docs/modules/transcript-text-edit-ripple-ui.md` 추가(계약·상태 전이·본체 연결 지점·GLM 검수 대상)
  - `src/index.mjs`에 `export * as transcriptTextEditRipple from './modules/transcript-text-edit-ripple-ui.mjs';` 1줄(+ 주석 1줄) 추가
  - `tests/index.test.mjs` 네임스페이스 목록에 `transcriptTextEditRipple` 추가 + `transcriptTextEditRipple` 통합 테스트 1개 추가
  - `INTEGRATION.md` 최상단 배치 DQ 절 추가(기존 DP 이하 절 무변경)
- 재사용(중복 구현 없음):
  - `src/modules/transcript-text-edit-ripple-ui.mjs`는 `./silence-trim-ui.mjs`의 `createState`/`setSelected`/`applyTrim`, `./range-lift-extract-ui.mjs`의 `extractRange`, `./subtitle-edit-ui.mjs`의 `createCue`를 상대 import로 재사용한다.
  - 세 기존 파일은 통합 저장소에 이미 존재하며 원본 준비 폴더 스냅샷과 `cmp` 바이트 동일(차이 0)이므로 별도 스냅샷을 추가하지 않았다.
  - 기존 export는 재수출하지 않고 내부 import만 하므로 이름 충돌 없음.
  - 기존 `subtitleEdit`·`silenceTrim`·`rangeLiftExtract`와 역할 경계: 자막 큐 목록 편집, 무음 구간 트림, 클립 구간 리플 삭제 엔진은 각 기존 모듈 책임이고, 신규 모듈은 대본 토큰 선택·동반 정책·삭제 기록/복원·UI 뷰·AI/MCP 경계를 담당한다.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **259**개·고유 네임스페이스 259개·고유 대상 경로 259개·export 대상 파일 누락 0개, 런타임 export 키 259개 고유.
  - `tests/index.test.mjs` 네임스페이스 목록(259개)과 런타임 export 목록 일치(누락 0·초과 0).
  - 신규 네임스페이스 `transcriptTextEditRipple`은 기존 258개 네임스페이스와 중복 없음.
  - 신규 모듈 명명 export 41개 + `default` 1개 = 런타임 키 42개, 모듈 내부 중복 0.
- 파일명 충돌 없음: `src/modules/transcript-text-edit-ripple-ui.mjs`, `tests/transcript-text-edit-ripple-ui.test.mjs`, `docs/modules/transcript-text-edit-ripple-ui.md` 모두 신규 1개씩.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/dq-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6523
ℹ suites 0
ℹ pass 6523
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **238/238 통과, 실패 0, EXIT:0** (로그 `/tmp/dq-index-test.log`, 말미 `EXIT:0` 기록)
- `node --test tests/transcript-text-edit-ripple-ui.test.mjs` → **29/29 통과, 실패 0, EXIT:0** (로그 `/tmp/dq-module-test.log`, 말미 `EXIT:0` 기록)
- 원본 준비 폴더 재실행: `node --test tests/transcript-text-edit-ripple-ui.test.mjs` → **29/29 통과, 실패 0, EXIT:0**
- 구조 검증: `src/modules/` 259개 엔트리, `src/index.mjs` `export * as` 259개, 런타임 export 키 259 고유, export 대상 파일 누락 0, `tests/` 261개 엔트리(`*.test.mjs` 234개 + `*.test.js` 2개 + 하위 디렉토리 25개), `docs/modules/` 259개.

## 2. 누적 구조

| 항목 | DQ 값 | DP 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 259 | 258 | +1 |
| `src/index.mjs` export | 259 | 258 | +1 |
| `tests/` 엔트리 | 261 | 260 | +1 |
| `docs/modules/` 문서 | 259 | 258 | +1 |
| 전체 테스트 | 6523/6523 통과 | 6493/6493 통과 | +30 |
| `tests/index.test.mjs` | 238/238 통과 | 237/237 통과 | +1 |

## 3. 제외 사유 요약

- **신규 통합**: `monta-transcript-text-edit-ripple-ui-prep` 1개(`transcriptTextEditRipple`). 원본 완료 로그 `EXIT:0`·29/29 통과, DP 이후 유일한 신규 완료 모듈.
- **미완료 모듈**: 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **중복 제외**: 구돌이 클립 색상 라벨(BZ `0c6376d`, 기존 `clipColorLabelBatch`와 겹침·원본 맥2 미동기화), 픽돌이 타임라인 루프(`6d10a5d`, 기존 `timelineLoopPlayback`과 겹침), `timeline-range-loop`(기존 `timelineAbLoopRange`와 겹침).
- **기통합**: `clipReplaceTake`(DP), `clipReplace`, `sceneCutReview`(DL), `sceneDetectSplit`, `thumbnailCacheRegen`(BW), `clipRename`(AW), `timelineThumbWave2`(AX), `textClipInlineEdit`(CI), `effectFavoritesRecent`(DH), A~DP 누적 258개.
- **DP 검수 지적 수정 커밋 없음**: DP HEAD `1527dcc` 이후 추가 커밋 없음, `monta-review-batch-dp` 판정 통과(수정 필요 0·차단 0·비차단 참고 4건, 모두 조치 불요).

## 4. 본체 연결 지점

- `INTEGRATION.md` 최상단 `배치 DQ` 절에 신규 모듈 `transcriptTextEditRipple`와 본체 연결 지점을 명시했다.
- `docs/modules/transcript-text-edit-ripple-ui.md`에 데이터 계약·상태 전이·오류 코드·공개 API·본체 연결 지점(전사/정렬 어댑터, 대본 패널, 선택 UI, 삭제 계획/적용, 되돌리기/개별 복원, 저장/복원, AI/MCP, 플랫폼 경계)을 기록했다.
- 기존 `src/index.mjs` 258개 export와 `tests/index.test.mjs` 258개 네임스페이스 목록은 유지하고 `transcriptTextEditRipple` 1개만 추가했다. 본체는 각 `docs/modules/<문서>`의 계약과 `INTEGRATION.md`의 배치 표를 그대로 사용한다.
- 플랫폼 원칙: 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 신규 모듈은 OS 분기·파일 시스템 접근 없이 맥 단축키 라벨을 `TRANSCRIPT_PLATFORM_BOUNDARY` 한곳에 모은 순수 ESM이다.
- 아이콘 중심 심플 UI 원칙: 신규 모듈은 `buildTranscriptEditView`로 아이콘 액션(`scissors`/`undo-2`/`x`)·정책 아이콘(`captions`/`flag`/`diamond`/`lock`)·삭제 목록 아이콘(`rotate-ccw`) 중심 뷰 모델만 노출한다.

## 5. GLM 사후 검수 대상

- 이 DQ 통합 결과(`cb/integrate-20261220-dq`, 통합 커밋 `1bdd71d`)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` DQ 절·`docs/modules/transcript-text-edit-ripple-ui.md`·기준선 준비 커밋(`d3496b1`) 변경분은 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다(Z.AI GLM Coding Plan 경로 미사용).
- **GLM 통과 전 main 병합·push 금지.**
