# 몬타컷 완료 모듈 브랜치 통합 배치 DZ 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-dz` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: DY (`cb/integrate-20261220-dy`, HEAD `56e6b5128d49ff381c3336c6ee5d90b6addafb3e`, DY 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-dz`
- 기준선 준비 커밋: `f017afaa40eef1b80ff53d9d660a1b1f996d643c` (`chore: prepare batch DZ baseline (no new modules)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (`docs: record batch DZ integration report`, 최종 HEAD)
- 본체 main 수정·병합·push 없음 (DY 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**DY(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 262개 구조를 그대로 승계했다.** 미완료 신규 모듈도 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **0개**
- 누적 구조(DZ): `src/modules/` **262**개 엔트리, `src/index.mjs` **262**개 네임스페이스 export(중복 0·export 대상 파일 누락 0), `tests/` **264**개 엔트리(`*.test.mjs` 237개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **262**개 문서.
- 전체 테스트: `node --test` **6615/6615 통과, 실패 0, EXIT:0** (DY와 동일).
- `tests/index.test.mjs` 단독: **241/241 통과, 실패 0, EXIT:0** (DY와 동일).
- `INTEGRATION.md` 최상단에 배치 DZ 절을 추가해 신규 모듈 0개·본체 연결 지점 승계·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 DY 보고서 커밋 `56e6b51` 2026-12-20 06:50:27 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 DY 보고서 커밋(06:50:27) 이후 실행 시점(2026-12-20 06:57~)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- DY 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `~/cb-work/`에서 기준 시각(06:50:27) 이후 수정된 `*.mjs`·`*.js`·`*.json`·`*.md`·`*.py`를 통합/검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 조건으로 스캔 → **0개 파일**.
  - 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-dy/`(DY 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-dz/`(본 배치)뿐이다. 신규 모듈 디렉토리 0개다.
  - `logs/`에서 06:50:27 이후 갱신된 로그는 `monta-review-batch-dy.log`(06:53, DY 독립 검수), `monta-integrate-batch-dz.log`(06:57, 본 배치)뿐이다. 신규 모듈 완료 로그 0개다.
- `~/cb-work/`의 모든 `monta-*-prep*` 모듈 소스(`src/modules/*.mjs`, 테스트 제외) 49개를 DY `src/modules/` 262개와 대조 → 누락 0개(모두 기통합).
- DY 저장소(`monta-integrate-batch-dy`) 최신 커밋은 DY 보고서 커밋 `56e6b51`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-dy` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 1건(보고서 export 총계 표기)이며 조치 불요이므로 DY 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(DY 이후 신규 후보 자체가 없음). 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 확인했다(1-2 표 참고).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| 신규 완료 모듈 (DY 이후) | 없음 | DY 보고서 커밋(06:50:27) 이후 `~/cb-work/` 신규·갱신 모듈 소스 파일 0개, 신규 모듈 디렉토리 0개 | 추가 통합 대상 없음 |
| `timelineHealthWarning` (`monta-timeline-health-warning-ui-prep`, DY) | 기통합 | DY 모듈 통합 커밋 `9359dac`·`src/modules/timeline-health-warning-ui.mjs`·`tests/timeline-health-warning-ui.test.mjs`·`docs/modules/timeline-health-warning-ui.md` 존재 | 재통합 안 함 |
| `backgroundRemove` (`monta-background-remove-ui-prep`, DU) | 기통합 | `src/modules/background-remove-ui.mjs` 존재 | 재통합 안 함 |
| `audioStemExport` (DT) | 기통합 | `src/modules/audio-stem-export/index.mjs` 존재 | 재통합 안 함 |
| `transcriptTextEditRipple` (DQ) | 기통합 | `src/modules/transcript-text-edit-ripple-ui.mjs` 존재 | 재통합 안 함 |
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
| `timelineThumbWave2` (`monta-timeline-thumb-wave-ui-prep2`, AX) | 기통합 | 원본 로그 `EXIT:1`(rate limit)이나 맥2 재실행 47/47 `EXIT:0` 증거로 AX에서 통합 | 재통합 안 함 |
| `monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep` | 미완료/빈 디렉토리 | 각 디렉토리 빈 상태(`ls -A` 0개), 로그는 모델 출력 잘림 `EXIT:1`로 완료 모듈 산출물 없음(workspace dock은 `monta-workspace-dock-ui-prep2`가 `EXIT:0`으로 기통합) | 신규 후보 아님(제외 사유: 산출물 없음) |
| 미완료 모듈 | 없음 | DY 이후 미완료로 남은 신규 모듈 후보 없음 | 제외 사유 없음 |
| A~DY 누적 262개 모듈 | 기통합 | DY 기준선 `56e6b51`에 포함 | 재통합 안 함 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `56e6b51` 대비 기준선 준비 커밋 `f017afa` 변경: `package.json`(작업 이름 `monta-integrate-batch-dy` → `monta-integrate-batch-dz`) 1줄, `INTEGRATION.md` 최상단 배치 DZ 절 43줄 추가. 기존 DY 이하 절 무변경.
- 모듈 소스·테스트·문서·`src/index.mjs`·`tests/index.test.mjs`는 DY와 바이트 동일(변경 없음).
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **262**개·고유 네임스페이스 262개·고유 대상 경로 262개·export 대상 파일 누락 0개, 런타임 export 키 262개 고유(누락 0·초과 0).
  - `tests/index.test.mjs` 네임스페이스 목록과 런타임 export 목록 일치(누락 0·초과 0).
- 파일명 충돌 없음: 신규 파일 0개.
- 플랫폼·디자인 원칙: 기존 모듈 구조 그대로 승계(OS 분기·경로 API 등 플랫폼 의존 코드는 호스트 어댑터 경계, 맥 기준 개발·Windows/Linux 빌드·테스트 미수행, 아이콘 중심 심플 UI 유지).

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/dz-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6615
ℹ suites 0
ℹ pass 6615
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **241/241 통과, 실패 0, EXIT:0** (로그 `/tmp/dz-index-test.log`, 말미 `EXIT:0` 기록)
- 구조 검증: `src/modules/` 262개 엔트리, `src/index.mjs` `export * as` 262개, 런타임 export 키 262 고유, export 대상 파일 누락 0, `tests/` 264개 엔트리(`*.test.mjs` 237개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` 262개.

## 2. 누적 구조

| 항목 | DZ 값 | DY 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 262 | 262 | 0 |
| `src/index.mjs` export | 262 | 262 | 0 |
| `tests/` 엔트리 | 264 | 264 | 0 |
| `docs/modules/` 문서 | 262 | 262 | 0 |
| 전체 테스트 | 6615/6615 통과 | 6615/6615 통과 | 0 |
| `tests/index.test.mjs` | 241/241 통과 | 241/241 통과 | 0 |

## 3. 제외 사유 요약

- **DY 이후 신규 완료 모듈**: 없음(신규 모듈 디렉토리·소스 파일 0개). 따라서 통합 0개, 부적합한 새 모듈 생성 없음.
- **미완료 모듈**: DY 이후 미완료로 남은 신규 모듈 후보 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **`failed` 표시 후 완료 취급**: 신규 단위 없음. 기존 `timelineThumbWave2`(AX)는 이미 기통합되어 재통합하지 않는다.
- **중복 제외**: `timelineHealthWarning`(DY 기통합), `backgroundRemove`(DU 기통합), `audioStemExport`(DT 기통합), `transcriptTextEditRipple`(DQ 기통합), `clipReplaceTake`(DP 기통합), `clipReplace`, `sceneCutReview`(DL 기통합), `sceneDetectSplit`, `effectFavoritesRecent`(DH 기통합), `textClipInlineEdit`(CI 기통합), 구돌이 클립 색상 라벨(BZ `0c6376d`, 기존 `clipColorLabelBatch`와 겹침·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`6d10a5d`, 기존 `timelineLoopPlayback`과 겹침), `timeline-range-loop`(기존 `timelineAbLoopRange`와 겹침), `timelineThumbWave2`(AX).
- **기통합**: A~DY 누적 262개. `~/cb-work/`의 `monta-*-prep*` 모듈 소스 49개 전부가 DY `src/modules/`에 포함되어 추가 통합 대상이 없다.
- **DY 검수 지적 수정 커밋 없음**: DY HEAD `56e6b51` 이후 추가 커밋 없음, `monta-review-batch-dy` 판정 통과(수정 필요 0·차단 0·비차단 참고 1건, 조치 불요).

## 4. 본체 연결 지점

- `INTEGRATION.md` 최상단 `배치 DZ` 절에 누적 262개 구조와 DY 승계 본체 연결 지점을 명시했다.
- 기존 `src/index.mjs` 262개 export와 `tests/index.test.mjs` 262개 네임스페이스 목록을 그대로 유지하므로, 본체는 각 `docs/modules/<문서>`의 계약과 `INTEGRATION.md`의 배치 DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK… 표를 그대로 사용한다.
- DY 신규 모듈 `timelineHealthWarning`의 연결 지점(타임라인/경고 목록 UI, 필터/집계 바, 무시/해결 표시, 내보내기 모달, 저장/복원·실행 취소, AI/API·MCP, 기존 모듈 재사용, 플랫폼 경계)을 `INTEGRATION.md` 배치 DZ 절에 승계했다.
- 플랫폼 원칙: 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 심플 UI 원칙 유지.

## 5. GLM 사후 검수 대상

- 이 DZ 통합 결과(`cb/integrate-20261220-dz`, 기준선 준비 커밋 `f017afa`, 보고서 커밋 최종 HEAD)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` DZ 절·기준선 준비 커밋(`f017afa`) 변경분은 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다(Z.AI GLM Coding Plan 경로 미사용).
- **GLM 통과 전 main 병합·push 금지.**
