# 몬타컷 완료 모듈 브랜치 통합 배치 BT 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bt` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BS 통합 (`cb/integrate-20261219-bs`, HEAD `d3b27c12a7d27b0f7f134382acc458870ce87f3d`, BS 독립 검수 통과·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-bt`
- 통합 커밋: `b51496e624d8b188802f2010881bf18c63eb12ca` (`feat: integrate batch BT subtitle auto line split module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BS `d3b27c1` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BS(검수 통과, 수정 커밋 없음) 이후 완료된 신규 모듈 1개를 중복 없이 BT에 통합했다.**

- BT 신규 통합 모듈: **1개**
  - `subtitleAutoLineSplit` — 자막 자동 줄바꿈·분할 (`src/modules/subtitle-auto-line-split.mjs`)
- BS까지 통합된 251개 모듈은 기준선에 그대로 승계했으며 중복 통합하지 않았다.
- 누적 구조(BT): `src/modules/` **252**개 엔트리, `src/index.mjs` **252**개 네임스페이스 export(중복 0·런타임 키 252개 고유·export 대상 파일 누락 0), `tests/` **253**개 엔트리, `docs/modules/` **252**개 문서.
- 전체 테스트: `node --test` **6362/6362 통과, 실패 0, EXIT:0** (BS 6335 + 신규 테스트 27).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (252개 네임스페이스 목록과 런타임 export 키 완전 일치 확인).
- 신규 모듈 집중 재실행: **27/27 통과, 실패 0, EXIT:0**.
- 미완료로 제외한 신규 모듈: 없음.
- 중복이라 제외한 완료 단위: 없음.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 단위: 없음(통합 1개 단위 원본 로그 `EXIT:0`, 원본 테스트 재실행도 통과).
- `INTEGRATION.md` 최상단에 배치 BT 절을 추가해 신규 모듈의 본체 연결 지점과 누적 252개 구조를 명시했다.
- BS 독립 검수(`monta-review-batch-bs`) 판정: 통과, 수정 필요 0, BS 검수 지적 수정 커밋 없음(`monta-fix-batch-bs-review` 없음).
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BS 보고서 커밋 `d3b27c1` 2026-12-19 18:37, BS 독립 검수 보고서 18:47(판정: 통과, 수정 필요 항목 없음, BS 검수 지적 수정 커밋 없음).
- 탐색 대상: `~/cb-work/` 전체에서 BS 보고서 커밋(18:37) 이후 생성·갱신된 `monta-*` 디렉토리와 `logs/`, `prompts/` (logs/prompts 제외).
- BS 이후 갱신된 모듈·통합·검수 산출물:
  - `monta-subtitle-auto-line-split-ui-prep/` (프롬프트 18:41, 모듈·테스트·문서 18:45, 로그 18:45) — 자막 자동 줄바꿈·분할 모듈 1개, 로그 `EXIT:0`, 27/27 통과
  - `monta-review-batch-bs/` (18:47) — BS 독립 검수 보고서만 존재(모듈 아님, 지적 수정 커밋 없음)
  - `monta-integrate-batch-bt/` (18:47) — 본 배치 작업 저장소
- BS 이후 완료 모듈은 위 1개 단위뿐이며 완료 증거가 있다. 미완료 모듈 없음, 중복 단위 없음.
- **BT 신규 통합: 1개**, 미완료 제외 0개, 중복 제외 0개.

### 1-2. 완료 증거·원본 테스트

| 원본/통합 단위 | 로그 | 로그 EXIT | 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-subtitle-auto-line-split-ui-prep` (`subtitle-auto-line-split`) | `~/cb-work/logs/monta-subtitle-auto-line-split-ui-prep.log` | 0 | `tests/subtitle-auto-line-split.test.mjs` 27 | `subtitleAutoLineSplit` |

- 원본 `node --test src/modules/subtitle-auto-line-split.test.mjs` 재실행에서 27/27 통과·`EXIT:0` 확인(원본 로그의 `tests 27 / pass 27 / fail 0 / EXIT:0`과 일치).
- 신규 모듈 소스·문서는 원본과 `cmp` 바이트 동일하게 보존했다. 테스트는 통합 위치(`tests/`)에서 `../src/modules/subtitle-auto-line-split.mjs`를 가리키도록 import 경로만 조정했고(1줄), 테스트 내용·개수는 원본과 동일하다.
- BS까지 통합된 251개 모듈은 BS 기준선(`d3b27c1`)에 그대로 포함되어 있으며 소스·테스트·문서 변경 없음.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bt-test.log`)

```
ℹ tests 6362
ℹ suites 0
ℹ pass 6362
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bt-index.log`)
- 신규 모듈 집중 재실행 → **27/27 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bt-new.log`)
- 수치 정합: BS 6335 + 27 = **6362**.
- 구조 검증: `src/modules/` 252개, `tests/` 253개 엔트리, `docs/modules/` 252개, `src/index.mjs` export 252개, 런타임 키 252개 고유(중복 0), export 대상 파일 누락 0, `tests/index.test.mjs` 목록 252개와 런타임 키 완전 일치(목록 누락 0·초과 0).
- export 이름 충돌: 신규 네임스페이스 `subtitleAutoLineSplit`은 기존 `src/index.mjs`·`tests/index.test.mjs` 목록에 없었고, 모듈 파일 경로 `subtitle-auto-line-split`도 기존 `src/modules/`·`tests/`·`docs/modules/`와 겹침 0건(기존 `subtitle-*` 모듈과 별개 파일). 모듈 내부 export 식별자(19개)는 네임스페이스로 격리된다.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `subtitleAutoLineSplit` | `src/modules/subtitle-auto-line-split.mjs` | `tests/subtitle-auto-line-split.test.mjs` (27개) | `docs/modules/subtitle-auto-line-split.md` |

### 자막 자동 줄바꿈·분할 (`subtitleAutoLineSplit`)

- **데이터 계약**: 상태는 `{ schemaVersion, config, cues }` JSON 직렬화 가능. 기본 설정 `maxCharsPerLine 32`(한국어 가중 2·영어 가중 1), `maxLines 2`, `minDisplayMs 800`, `durationWeight 'chars'|'width'`, `allowExtendForMinDuration true`. 입력 불변.
- **줄바꿈·분할 판정**: `measureSubtitleWeight`·`wrapSubtitleText`(단어 중간 절단 방지, 2줄 균형 분할, 과도하게 긴 단어만 그래핌 강제 분할), `analyzeSubtitleLineSplit`/`findSubtitleSplitPoint`가 `keep`/`wrap`/`split`/`empty`와 2줄 초과 시 분할안을 제시한다.
- **시간 배분**: `allocateSplitTiming`이 원래 구간을 글자 수/가중 폭 비례로 나누고 `minDisplayMs` 보장(앞뒤 빈 간격 확장) 및 인접 큐 겹침 방지까지 수행한다. `planAutoLineSplit`이 큐 배열 전체에 일괄 적용한다.
- **AI/API·저장/복원**: `serializeAutoLineSplitState`/`deserializeAutoLineSplitState` 라운드트립, `applyAutoLineSplitRecipe`/`planAutoLineSplitRecipe`(`default`/`shorts`/`longform`/`english-heavy`), `describeAutoLineSplitApi`.
- **본체 연결**: 자막 편집 패널의 자동 정리 아이콘 버튼 1개에 `planAutoLineSplit({ config, cues })`를 연결해 결과 `cues`로 타임라인 자막 큐 목록을 교체하고, 미리보기·판정만 필요하면 `analyzeSubtitleLineSplit`을 사용한다. 상세는 `INTEGRATION.md` 배치 BT 절과 `docs/modules/subtitle-auto-line-split.md`.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음(맥/윈도우 공통). `Intl.Segmenter` 미지원 환경은 코드 포인트 분할로 폴백한다.

## 3. 확인 근거

### 3-1. 원본 대비 바이트 동일성·중복 여부

- `~/cb-work/monta-subtitle-auto-line-split-ui-prep/src/modules/subtitle-auto-line-split.mjs` ↔ `src/modules/subtitle-auto-line-split.mjs`: **바이트 동일**(`cmp` exit 0), 문서 `INTEGRATION.md` ↔ `docs/modules/subtitle-auto-line-split.md` **바이트 동일**.
- 원본 테스트 ↔ 통합 테스트: import 경로 1줄(`'./subtitle-auto-line-split.mjs'` → `'../src/modules/subtitle-auto-line-split.mjs'`) 외 diff 0, `test(` 블록 27개 동일.
- 원본 로그 `~/cb-work/logs/monta-subtitle-auto-line-split-ui-prep.log`(27/27, `EXIT:0`) 확인.
- BS 보고서 커밋(18:37) 이후 BT 작업 시작 전 완료된 `monta-*` 디렉토리 전수 확인: 완료 모듈 단위는 위 1개뿐(나머지는 BS 검수·BT 통합 산출물). BT가 누락한 완료 모듈 없음, 중복 통합 없음.

### 3-2. export·중복·겹침

- `src/index.mjs` `export * as` 252개, 런타임 import 키 252개/고유 252개(중복 0), 신규 네임스페이스 정상 노출.
- `tests/index.test.mjs` 네임스페이스 목록 252개(고유 252) ↔ 런타임 키 252개 완전 일치(목록 누락 0, 초과 0). 신규 `subtitleAutoLineSplit`은 알파벳 순 위치(`subtitleBgboxPadding` 앞)에 반영, `src/index.mjs` 말미 배치 BT 절에 export.
- `src/index.mjs` export 대상 파일 누락 0건.
- 신규 모듈 내부에 `node:`/`require`/`process`/`window`/`document`/`navigator`/`localStorage`/`performance.` 의존 0건(플랫폼 경계 위반 없음). 맥 전용 값 없음.

### 3-3. 개인 절대 경로·비밀·개인정보

- 신규 파일 3개 및 `INTEGRATION.md`·`INTEGRATION-REPORT.md`, 전체 diff 추가행에서 사용자 홈·볼륨 절대 경로 패턴 0건.
- 신규 파일에 API 키·토큰·비밀번호·이메일·전화번호 등 비밀·인증·결제·개인정보 0건.
- 검수·통합 중 비밀·인증·결제·개인정보 입력 없음.

## 4. 제외 사유

- 미완료 제외: 없음.
- 중복 제외: 없음.
- `failed` 표시 후 완료 취급: 없음.
