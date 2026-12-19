# 몬타컷 완료 모듈 브랜치 통합 배치 DH 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-dh` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: DG (`cb/integrate-20261220-dg`, HEAD `3cdca03279136277817164ae75737393933dfce2`, DG 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-dh`
- 기준선 준비 커밋: `b6bfd47f9c260bb7964b9963a453e228bc18c983` (`chore: prepare batch DH baseline`)
- 신규 모듈 통합 커밋: `900f7c794b24a8703891a52025ebbb5a17bc2adc` (`feat: integrate batch DH effect favorites recent UI module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (최종 HEAD)
- 본체 main 수정·병합·push 없음 (DG 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기).

## 0. 결론

**DG(검수 통과·수정 필요 0·수정 커밋 없음) 이후 완료된 신규 모듈 1개(효과 즐겨찾기·최근 사용 UI)를 중복 없이 통합했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **1개** (`effectFavoritesRecent` ← `monta-effect-favorites-recent-ui-prep`)
- 누적 구조(DH): `src/modules/` **256**개 엔트리, `src/index.mjs` **256**개 네임스페이스 export(중복 0·export 대상 파일 누락 0), `tests/` **258**개 엔트리(`*.test.mjs` 231개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **256**개 문서.
- 전체 테스트: `node --test` **6449/6449 통과, 실패 0, EXIT:0** (DG 6421 + 신규 모듈 자체 19 + 의존 스크립트 8 + index 네임스페이스 테스트 1).
- `tests/index.test.mjs` 단독: **235/235 통과, 실패 0, EXIT:0** (DG 234 + `effectFavoritesRecent` 1).
- `INTEGRATION.md` 최상단에 배치 DH 절을 추가해 통합 모듈·의존 스크립트·본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 DG 보고서 커밋 `3cdca03` 2026-12-20 02:03:08 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 DG 보고서 커밋(02:03:08) 이후 실행 시점(2026-12-20 02:14)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- DG 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `find ~/cb-work -type f \( -name '*.mjs' -o -name '*.js' -o -name '*.json' -o -name '*.py' \) -newermt '2026-12-20 02:03:08' -not -path '*/.git/*' -not -path '*/prompts/*' -not -path '*/logs/*' -not -path '*/monta-integrate-batch-*/*' -not -path '*/monta-review-batch-*/*' -not -path '*/node_modules/*'` → **3개 파일, 모두 `monta-effect-favorites-recent-ui-prep/` 소속**:
    - `package.json` (02:08)
    - `src/modules/effect-favorites-recent-ui.mjs` (02:08~02:09)
    - `tests/effect-favorites-recent-ui.test.mjs` (02:08~02:09)
  - 같은 디렉토리에 `INTEGRATION.md`(02:10), `node-test.log`(02:10)이 생성됐고 `~/cb-work/logs/monta-effect-favorites-recent-ui-prep.log` 말미는 `EXIT:0`이다.
  - `find ~/cb-work -maxdepth 1 -mindepth 1 -type d -newermt '2026-12-20 02:03:08'` 결과는 `logs`, `monta-effect-favorites-recent-ui-prep`, `monta-integrate-batch-dh`(본 배치), `monta-review-batch-dg`(DG 검수 저장소), `prompts`뿐이다. 신규 모듈 디렉토리는 `monta-effect-favorites-recent-ui-prep` 1개다.
- DG 저장소(`monta-integrate-batch-dg`) 최신 커밋은 DG 보고서 커밋 `3cdca03`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-dg` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 3건이며, 비차단 참고 3이 "검수 중(02:08~02:10) `monta-effect-favorites-recent-ui-prep` 신규 생성 — DG 보고서 커밋(02:03:08) 이후로 범위 밖, 후속 배치 인계 대상"으로 명시했다. 따라서 DG 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 후보 자체가 정상 완료). 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 확인했다(1-2 표 참고).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| `monta-effect-favorites-recent-ui-prep` | 신규 완료(DG 이후) | 02:08~02:10 생성, 자체 `node --test` **19/19 통과·fail 0**, `node-test.log` 및 `~/cb-work/logs/monta-effect-favorites-recent-ui-prep.log` `EXIT:0`, DG 검수 비차단 참고 3 인계 후보 | **통합**: `src/modules/effect-favorites-recent-ui.mjs`, export `effectFavoritesRecent`, 문서 `docs/modules/effect-favorites-recent-ui.md` |
| `monta-effect-preset-favorites-ui` (의존 스크립트) | 기존 본체 스크립트(완료) | 본체 `scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs`와 `monta-effect-preset-favorites-ui-prep` 파일이 바이트 동일, 자체 테스트 8/8 통과 | 별도 `src/modules/` 모듈이 아닌 **의존 스크립트**로 `scripts/monta-effect-preset-favorites-ui/`에 바이트 동일 복사, 테스트 8개도 `tests/`에 추가 검증 |
| 신규 완료 모듈 (그 외) | 없음 | DG 보고서 커밋(02:03:08) 이후 `~/cb-work/` 신규·갱신 모듈 소스 파일은 위 1개 디렉토리 3파일뿐 | 추가 통합 대상 없음 |
| 텍스트 클립 인라인 편집 UI (`monta-text-clip-inline-edit-ui-prep`) | 기통합(CI) | CI에서 `textClipInlineEdit`로 통합, DG에 `src/modules/monta-text-clip-inline-edit-ui.mjs`·문서·테스트 존재 | 중복 통합 안 함 |
| 구돌이 클립 색상 라벨 (`scripts/clip-color-label/`, 커밋 `0371808`) | 완료·중복 판정 | BZ 보고서·커밋 `0c6376d`에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 기능 영역 겹침으로 중복 판정. 원본 `scripts/clip-color-label/`·커밋 `0371808`은 맥2 미동기화 | 재통합 안 함(제외 사유: 중복, 원본 미동기화) |
| 타임라인 썸네일·파형 캐시 무효화·재생성 (`thumbnailCacheRegen`) | 기통합(BW) | BW 통합 커밋 `47dbd24`·`src/modules/thumbnail-cache-regen.mjs` 존재 | 재통합 안 함 |
| 픽돌이 클립 이름 일괄 변경 (`monta-integrate-pikdori-rename`, `scripts/clip-rename/`) | 기통합(AW) | AW 통합 보고서·`clipRename`으로 통합. 원본 테스트 12/12 통과·`EXIT:0` 증거 있고 `src/modules/clip-rename.mjs`와 바이트 동일해 중복 | 재통합 안 함 |
| 픽돌이 타임라인 루프 (`pikdori-timeline-loop`, `scripts/timeline-loop/`, 커밋 `29a97ab`) | 완료·중복 판정 | 전용 통합 작업 `monta-integrate-pikdori-loop` 보고서 커밋 `6d10a5d`·로그 `EXIT:0`에서 기존 `timelineLoopPlayback`(`loop-playback-ui.mjs`)과 기능 영역 겹침으로 중복 판정 | 중복 제외 |
| `timeline-range-loop` | 겹침 | 별도 모듈 디렉토리 없음. 기존 `timelineAbLoopRange`(`src/modules/timeline-ab-loop-range.mjs`)와 기능 겹침 | 중복 통합 제외 |
| `monta-timeline-thumb-wave-ui-prep2` | 기통합(AX) | 원본 로그 `EXIT:1`(rate limit)이나 맥2 재실행 47/47 `EXIT:0` 증거로 AX에서 `timelineThumbWave2`로 통합 | 재통합 안 함 |
| `monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep` | 미완료/빈 디렉토리 | 각 디렉토리 빈 상태(`ls -A` 0개), 로그는 모델 출력 잘림 `EXIT:1`로 완료 모듈 산출물 없음(workspace dock은 `monta-workspace-dock-ui-prep2`가 `EXIT:0`으로 기통합) | 신규 후보 아님 |
| 미완료 모듈 (DG 이후) | 없음 | DG 이후 신규 후보 `monta-effect-favorites-recent-ui-prep`는 완료(`EXIT:0`) | 제외 사유 없음 |
| A~DG 누적 255개 모듈 | 기통합 | DG 기준선 `3cdca03`에 포함 | 재통합 안 함 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `3cdca03` 대비 기준선 준비 커밋 `b6bfd47` 변경: `package.json`(작업 이름 `monta-integrate-batch-dh`) 1줄.
- 신규 통합 커밋 `900f7c7` 변경: `src/modules/effect-favorites-recent-ui.mjs`, `scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs`, `tests/effect-favorites-recent-ui.test.mjs`, `tests/monta-effect-preset-favorites-ui.test.mjs`, `tests/index.test.mjs`, `src/index.mjs`, `docs/modules/effect-favorites-recent-ui.md`, `INTEGRATION.md`.
- 원본 대비 조정: 신규 모듈 소스의 의존 import 경로 1곳(`../../../monta-media-manager/scripts/...` → `../../scripts/...`), 모듈 테스트의 의존 import 경로 1곳(`../../monta-media-manager/scripts/...` → `../scripts/...`), 의존 스크립트 테스트의 import 경로 1곳(`./...` → `../scripts/...`). 그 외 모듈·테스트 본문은 원본과 바이트 동일, 의존 스크립트는 본체 원본과 바이트 동일.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **256**개·고유 네임스페이스 256개·고유 대상 경로 256개·export 대상 파일 누락 0개, 런타임 export 키 256개 고유.
  - 신규 네임스페이스 `effectFavoritesRecent`는 기존 255개와 중복 없음.
  - 신규 모듈 공개 export 20개는 기존 모듈 선언 및 형제 효과 모듈(`effectStackPanel`, `monta-effect-preset-favorites-ui`)과 이름 겹침 0건.
- `tests/index.test.mjs` 네임스페이스 목록(256개, 고유 256개)과 런타임 export 목록 일치(누락 0·초과 0).
- 파일명 충돌 없음: 신규 파일 5개(`src/modules/effect-favorites-recent-ui.mjs`, `scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs`, `tests/effect-favorites-recent-ui.test.mjs`, `tests/monta-effect-preset-favorites-ui.test.mjs`, `docs/modules/effect-favorites-recent-ui.md`) 모두 기존 경로와 겹치지 않음. `INTEGRATION-REPORT.md`는 기존 보고서 파일 갱신.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/dh-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6449
ℹ suites 0
ℹ pass 6449
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **235/235 통과, 실패 0, EXIT:0** (로그 `/tmp/dh-index-test.log`, 말미 `EXIT:0` 기록)
- 신규 모듈 자체 테스트: `node --test tests/effect-favorites-recent-ui.test.mjs` → **19/19 통과, 실패 0** (원본 `node-test.log`와 동일 수치, 통합 저장소에서 재실행 확인)
- 의존 스크립트 테스트: `node --test tests/monta-effect-preset-favorites-ui.test.mjs` → **8/8 통과, 실패 0**
- 구조 검증: `src/modules/` 256개 엔트리, `src/index.mjs` `export * as` 256개, 런타임 export 키 256 고유, export 대상 파일 누락 0, `tests/` 258개 엔트리(`*.test.mjs` 231개 + `*.test.js` 2개 + 하위 디렉토리 25개), `docs/modules/` 256개.

## 2. 누적 구조

| 항목 | DH 값 | DG 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 256 | 255 | +1 |
| `src/index.mjs` export | 256 | 255 | +1 |
| `tests/` 엔트리 | 258 | 256 | +2 |
| `docs/modules/` 문서 | 256 | 255 | +1 |
| 전체 테스트 | 6449/6449 통과 | 6421/6421 통과 | +28 |
| `tests/index.test.mjs` | 235/235 통과 | 234/234 통과 | +1 |

- 보조 의존 스크립트 1개(`scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs`)와 그 테스트(8개)를 추가했다. 전체 테스트 증가 +28 = 모듈 자체 19 + 의존 스크립트 8 + index 네임스페이스 테스트 1.

## 3. 제외 사유 요약

- **DG 이후 신규 완료 모듈**: `monta-effect-favorites-recent-ui-prep` 1개 통합 완료.
- **미완료 모듈**: DG 이후 미완료로 남은 신규 모듈 후보 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **중복 제외**: 텍스트 클립 인라인 편집 UI(CI 기통합), 구돌이 클립 색상 라벨(BZ `0c6376d`, 기존 `clipColorLabelBatch`와 겹침·원본 맥2 미동기화), 픽돌이 타임라인 루프(`6d10a5d`, 기존 `timelineLoopPlayback`과 겹침), `timeline-range-loop`(기존 `timelineAbLoopRange`와 겹침).
- **기통합**: `thumbnailCacheRegen`(BW), `clipRename`(AW), `timelineThumbWave2`(AX), `textClipInlineEdit`(CI), A~DG 누적 255개.
- **DG 검수 지적 수정 커밋 없음**: DG HEAD `3cdca03` 이후 추가 커밋 없음, `monta-review-batch-dg` 판정 통과(수정 필요 0·차단 0·비차단 참고 3건, 비차단 참고 3은 본 배치 인계 후보로 통합).

## 4. 플랫폼·디자인 원칙 확인

- 신규 모듈은 DOM·저장소·플랫폼 의존 없는 순수 ESM이다. 경로·인코더·단축키·OS 분기 코드가 없고 플랫폼 의존 코드 0곳, 맥 전용 부분 0곳이다. 의존 스크립트 import 경로 1곳만 저장소 구조에 맞췄으며, Windows·Linux 빌드·테스트는 수행하지 않았다.
- 아이콘 중심 심플 UI 원칙에 따라 효과 패널의 즐겨찾기·최근 사용·즐겨찾기만 보기 필터는 `star`/`star-filled`/`clock`/`star-filter` 아이콘과 짧은 라벨·카운트·섹션으로 연결한다. 텍스트 위주 화면을 추가하지 않았다.
- 기존 255개 모듈의 플랫폼 경계·맥 전용 표시는 그대로 승계했다.

## 5. 민감정보·GLM 사후 검수

- 변경·추가 파일에 비밀·인증·결제·개인정보·개인 절대 경로 없음(신규·변경 파일 기준 `~/cb-work/...` 일반 경로만 사용).
- **GLM 사후 검수 대상**: 본 DH 통합 결과(`cb/integrate-20261220-dh`)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` DH 절·신규 모듈·의존 스크립트·테스트·문서 변경분.
- **경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 대상. Z.AI GLM Coding Plan 경로 미사용. **GLM 통과 전 main 병합·push 금지.**
