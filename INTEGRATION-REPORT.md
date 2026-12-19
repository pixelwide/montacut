# 몬타컷 완료 모듈 브랜치 통합 배치 CH 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ch` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: CG (`cb/integrate-20261219-cg`, HEAD `f66f6ce4f4b9bb0a16c5f41695c5e93059dde474`, CG 독립 검수 통과·수정 필요 0, CG 검수 지적 수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-ch`
- 기준선 준비 커밋: `b8a1c026f806f264a697658c9add9563b59fb18f` (`chore: prepare batch CH baseline (no new modules)`)
- 신규 모듈 통합 커밋: 없음 (모듈 추가 0개, CG 구조 그대로 승계)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (CG 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준).

## 0. 결론

**CG(통과·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 기존 254개 구조와 테스트 전원 통과를 확인했다.** 부적합한 새 모듈은 만들지 않았다.

- 신규 통합 모듈: **0개**
- 누적 구조(CH): `src/modules/` **254**개 엔트리, `src/index.mjs` **254**개 네임스페이스 export(중복 0·export 대상 파일 누락 0), `tests/` **255**개 엔트리, `docs/modules/` **254**개 문서.
- 전체 테스트: `node --test` **6399/6399 통과, 실패 0, EXIT:0** (CG와 동일).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 CH 절을 추가해 신규 0개·제외 사유·본체 연결 지점 유지를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 CG 보고서 커밋 `f66f6ce` 2026-12-19 22:48:41 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 CG 보고서 커밋(22:48:41) 이후 실행 시점(2026-12-19 23:03)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외).
- CG 이후 갱신된 산출물 전수 확인 (`find ~/cb-work -type f \( -name '*.mjs' -o -name '*.js' -o -name '*.json' \) -newermt '2026-12-19 22:19:37'`, prompts·`.git`·CG 저장소·CH 저장소·CG 검수 저장소 제외):
  - `logs/monta-integrate-batch-ch.log` (본 배치 로그)
  - `monta-review-batch-cg/REVIEW-REPORT.md` (CG 독립 검수 보고서, 모듈 아님)
  - 위 목록 외 신규·갱신 모듈 소스·테스트·설정 파일 **0개**.
- CG 저장소(`monta-integrate-batch-cg`) 최신 커밋은 CG 보고서 커밋 `f66f6ce`이며 이후 수정 커밋 없음.
- CG 검수 보고서(`monta-review-batch-cg`, 22:53) 판정은 **통과**, 수정 필요 **0건**(차단 0, 비차단 참고 3건)이라 CG 검수 지적 수정 커밋이 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 후보 자체가 없음). 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 확인했다(1-2 표 참고).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| 신규 완료 모듈 (CG 이후) | 없음 | CG 보고서 커밋 `f66f6ce`(22:48:41) 이후 `~/cb-work/` 신규·갱신 모듈 소스 `*.mjs`·`*.js` 0개, 갱신 산출물은 본 배치 저장소·로그·지시서·CG 검수 보고서뿐 | 통합 대상 없음 |
| 구돌이 클립 색상 라벨 (`scripts/clip-color-label/`, 커밋 `0371808`) | 완료·중복 판정 | BZ 보고서·커밋 `0c6376d`에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 기능 영역 겹침으로 중복 판정. 원본 `scripts/clip-color-label/`·커밋 `0371808`은 맥2 미동기화(로컬·마운트 볼륨 탐색 결과 `scripts/clip-color-label/` 없음) | 재통합 안 함(제외 사유: 중복, 원본 미동기화) |
| 타임라인 썸네일·파형 캐시 무효화·재생성 (`thumbnailCacheRegen`) | 기통합(BW) | BW 통합 커밋 `47dbd24`·모듈 존재 | 재통합 안 함 |
| 픽돌이 클립 이름 일괄 변경 (`monta-integrate-pikdori-rename`, `scripts/clip-rename/`) | 기통합(AW) | AW 통합 보고서·`clipRename`으로 통합. 통합 로그는 `EXIT:143`이나 원본 테스트 12/12 통과·`EXIT:0` 증거 있고 `src/modules/clip-rename.mjs`와 바이트 동일해 중복 | 재통합 안 함 |
| 픽돌이 타임라인 루프 (`pikdori-timeline-loop`, `scripts/timeline-loop/`, 커밋 `29a97ab`) | 완료·중복 판정 | 전용 통합 작업 `monta-integrate-pikdori-loop` 보고서 커밋 `6d10a5d`·로그 `EXIT:0`에서 기존 `timelineLoopPlayback`(`loop-playback-ui.mjs`)과 기능 영역 겹침으로 중복 판정. 원본 맥1 워크트리 소스는 맥2에 미동기화 | 중복 제외 |
| `timeline-range-loop` | 겹침 | 별도 모듈 디렉토리 없음. 기존 `timelineAbLoopRange`(`src/modules/timeline-ab-loop-range.mjs`)와 기능 겹침 | 중복 통합 제외 |
| `monta-timeline-thumb-wave-ui-prep2` | 기통합(AX) | 원본 로그 `EXIT:1`(rate limit)이나 맥2 재실행 47/47 `EXIT:0` 증거로 AX에서 `timelineThumbWave2`로 통합 | 재통합 안 함 |
| `monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep` | 미완료/빈 디렉토리 | 각 디렉토리 빈 상태, 로그는 모델 출력 잘림 `EXIT:1`로 완료 모듈 산출물 없음(workspace dock은 `monta-workspace-dock-ui-prep2`가 `EXIT:0`으로 기통합) | 신규 후보 아님 |
| 미완료 모듈 | 없음 | CG 이후 미완료로 남은 신규 모듈 후보 없음 | 제외 사유 없음 |
| A~CG 누적 254개 모듈 | 기통합 | CG 기준선 `f66f6ce`에 포함 | 재통합 안 함 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `f66f6ce` 대비 기준선 준비 커밋 `b8a1c02` 변경: `package.json`(작업 이름 `monta-integrate-batch-ch`), `INTEGRATION.md`(최상단 배치 CH 절 추가). 모듈 소스·테스트·문서·`src/index.mjs`·`tests/index.test.mjs`는 CG와 바이트 동일(변경 0).
- export 이름 충돌 없음: 신규 export 0개, `src/index.mjs` `export * as` **254**개·고유 네임스페이스 254개·고유 대상 경로 254개·export 대상 파일 누락 0개, 런타임 export 키 254개 고유.
- `tests/index.test.mjs` 네임스페이스 목록과 런타임 export 목록 일치(누락 0·초과 0).
- 파일명 충돌 없음: 신규 파일 0개.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/ch-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6399
ℹ suites 0
ℹ pass 6399
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/ch-index-test.log`)
- 구조 검증: `src/modules/` 254개 엔트리, `src/index.mjs` `export * as` 254개, 런타임 export 키 254 고유, export 대상 파일 누락 0, `tests/` 255개 엔트리, `docs/modules/` 254개.

## 2. 누적 구조

| 항목 | CH 값 | CG 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 254 | 254 | 0 |
| `src/index.mjs` export | 254 | 254 | 0 |
| `tests/` 엔트리 | 255 | 255 | 0 |
| `docs/modules/` 문서 | 254 | 254 | 0 |
| 전체 테스트 | 6399/6399 통과 | 6399/6399 통과 | 0 |

## 3. 제외 사유 요약

- **신규 완료 모듈 없음**: CG 보고서 커밋(22:48:41) 이후 `~/cb-work/` 신규·갱신 모듈 소스 `*.mjs`·`*.js` 0개.
- **중복 제외**: 구돌이 클립 색상 라벨(BZ `0c6376d`, 기존 `clipColorLabelBatch`와 겹침·원본 맥2 미동기화), 픽돌이 타임라인 루프(`6d10a5d`, 기존 `timelineLoopPlayback`과 겹침), `timeline-range-loop`(기존 `timelineAbLoopRange`와 겹침).
- **기통합**: `thumbnailCacheRegen`(BW), `clipRename`(AW), `timelineThumbWave2`(AX), A~CG 누적 254개.
- **미완료/빈 디렉토리**: `monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`(산출물 없음).
- **CG 검수 지적 수정 커밋 없음**: `monta-review-batch-cg` 통과, 수정 필요 0(차단 0, 비차단 참고 3건).

## 4. 플랫폼·디자인 원칙 확인

- 신규 모듈 코드 0개로 플랫폼 의존 코드 추가 없음. 기존 모듈의 플랫폼 차이는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 5. 산출물 및 GLM 사후 검수 대상 표시

- `INTEGRATION-REPORT.md` (본 문서)
- `INTEGRATION.md` 최상단 배치 CH 절
- `package.json` (`name: monta-integrate-batch-ch`)
- 브랜치 `cb/integrate-20261219-ch`, 기준선 준비 커밋 `b8a1c02`, 보고서 커밋은 후속 docs 커밋
- **GLM 사후 검수 대상**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **GLM 통과 전 본체 main 병합·push 금지.**
