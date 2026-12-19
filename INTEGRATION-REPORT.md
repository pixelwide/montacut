# 몬타컷 완료 모듈 브랜치 통합 배치 BW 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bw` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BV 통합 (`cb/integrate-20261219-bv`, HEAD `852913b2ca588eb2a3ac1c6f53de257a36f75aa6`, BV 독립 검수 통과·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-bw`
- 통합 커밋: `47dbd248fcc835e9badfb256460b7e62f570a793` (`feat: integrate batch BW thumbnail cache regen module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BV 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BV(검수 통과, 수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(타임라인 썸네일·파형 캐시 무효화·재생성)를 통합했다.**

- 신규 통합 모듈: **1개** (`thumbnailCacheRegen` ← `monta-thumbnail-cache-regen-ui-prep`, 원본 테스트 24/24 통과·`EXIT:0`)
- 누적 구조(BW): `src/modules/` **253**개 엔트리, `src/index.mjs` **253**개 네임스페이스 export(중복 0·export 대상 파일 누락 0), `tests/` **254**개 엔트리, `docs/modules/` **253**개 문서.
- 전체 테스트: `node --test` **6386/6386 통과, 실패 0, EXIT:0** (BV 6362 + 신규 24).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (253개 네임스페이스 목록과 런타임 export 키 완전 일치).
- `tests/thumbnail-cache-regen.test.mjs` 단독: **24/24 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 BW 절을 추가해 신규 모듈의 본체 연결 지점·API·플랫폼 경계와 제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BV 보고서 커밋 `852913b` 2026-12-19 19:51, BV 독립 검수 보고서 20:10(판정: 통과, 수정 필요 0, 수정 커밋 없음).
- 탐색 대상: `~/cb-work/` 전체에서 BV 보고서 커밋(19:51) 이후 생성·갱신된 디렉토리·파일과 `logs/`, `prompts/` (logs/prompts 제외).
- BV 이후 갱신된 산출물 전수 확인:
  - `monta-thumbnail-cache-regen-ui-prep/` (20:17~20:18) — **완료 신규 모듈**: `src/modules/thumbnail-cache-regen.mjs`, `src/modules/thumbnail-cache-regen.test.mjs`, `INTEGRATION.md`, `package.json`, 로그 `EXIT:0`·테스트 24/24 통과
  - `monta-integrate-pikdori-loop/` (20:05~20:08) — 전용 통합 작업: 기존 `loop-playback-ui`와 중복 판정, 모듈 추가 0, 보고서 커밋 `6d10a5d`, 로그 `EXIT:0`
  - `monta-review-batch-bv/` (20:09~20:10) — BV 검수 보고서만 존재(모듈 아님)
  - `monta-merge-bt-main/` (20:20~20:21) — BT main 병합 준비 보고서만 존재(모듈 아님)
  - `monta-integrate-batch-bw/` (20:21~) — 본 배치 작업 저장소
  - `logs/`, `prompts/` — 작업 로그·지시서
- BV 이후 `~/cb-work/`에서 새로 완료된 모듈 소스·테스트(`*.mjs`, 19:51 이후): **1개**(`thumbnail-cache-regen`).
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 모듈은 처음부터 `EXIT:0`).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| 타임라인 썸네일·파형 캐시 무효화·재생성 (`monta-thumbnail-cache-regen-ui-prep`) | 완료 | `logs/monta-thumbnail-cache-regen-ui-prep.log` `EXIT:0`, 원본 테스트 24/24 통과·실패 0, 소스 `thumbnail-cache-regen.mjs`·`thumbnail-cache-regen.test.mjs`·`INTEGRATION.md` 존재 | **통합** (`thumbnailCacheRegen`) |
| 픽돌이 타임라인 루프 (`pikdori-timeline-loop`, `scripts/timeline-loop/`, 커밋 `29a97ab`) | 완료·중복 판정 | 전용 통합 작업 `monta-integrate-pikdori-loop` 보고서 커밋 `6d10a5d`·로그 `EXIT:0`에서 기존 `timelineLoopPlayback`(`loop-playback-ui.mjs`)과 기능 영역 겹침으로 중복 판정. 원본 맥1 워크트리 소스는 맥2에 미동기화 | 중복 제외 |
| `timeline-range-loop` | 겹침 | 별도 모듈 디렉토리 없음. 기존 `timelineAbLoopRange`(`src/modules/timeline-ab-loop-range.mjs`, 타임라인 선택 구간 A-B 반복)와 기능 겹침 | 중복 통합 제외 |
| A~BV 누적 252개 모듈 | 기통합 | BV 기준선 `852913b`에 포함 | 재통합 안 함 |

### 1-3. 신규 모듈 원본 대조

- 소스: `src/modules/thumbnail-cache-regen.mjs`는 원본 `monta-thumbnail-cache-regen-ui-prep/src/modules/thumbnail-cache-regen.mjs`와 `cmp` 바이트 동일(1296줄).
- 문서: `docs/modules/thumbnail-cache-regen.md`는 원본 `INTEGRATION.md`와 `cmp` 바이트 동일.
- 테스트: `tests/thumbnail-cache-regen.test.mjs`는 원본 테스트와 diff 1줄(import 경로 `./thumbnail-cache-regen.mjs` → `../src/modules/thumbnail-cache-regen.mjs`)만 다르고 나머지 동일.
- export: `src/index.mjs`에 `export * as thumbnailCacheRegen from './modules/thumbnail-cache-regen.mjs';` 추가. `tests/index.test.mjs` 네임스페이스 목록에 `thumbnailCacheRegen` 추가. 신규 파일명·export 이름 충돌 없음.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/bw-full-test2.log`)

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

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/bw-index2.log`)
- `node --test tests/thumbnail-cache-regen.test.mjs` → **24/24 통과, 실패 0, EXIT:0** (로그 `/tmp/bw-thumb2.log`)
- 구조 검증: `src/modules/` 253개, `src/index.mjs` `export * as` 253개, 런타임 export 키 253 고유, export 대상 파일 누락 0, `tests/` 254개 엔트리, `docs/modules/` 253개.
- 기준 BV 대비 `src/modules/`·`tests/`·`docs/modules/`·`src/index.mjs` 변경은 신규 모듈 1개 추가분과 index 목록 1줄뿐이며 기존 252개 모듈 소스·테스트·문서 변경 0건.

## 2. 누적 구조

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 253 | BV 252 + 신규 1 |
| `src/index.mjs` 네임스페이스 export | 253 | 중복 0, export 대상 파일 누락 0, 런타임 키 253 고유 |
| `tests/` 엔트리 | 254 | `tests/index.test.mjs` + 신규 모듈 테스트 포함 |
| `docs/modules/` 보존 문서 | 253 | BV 252 + 신규 1 |
| 루트 `INTEGRATION.md` | 배치 BW 절 추가 | 신규 모듈 연결 지점·제외 사유 명시 |
| `package.json` | `name: monta-integrate-batch-bw` | `type: module`, `npm test` = `node --test` |

## 3. 플랫폼·디자인 원칙 확인

- 신규 모듈은 DOM·프레임워크·Node API 의존 없는 순수 ESM이며, 경로 차이는 `createPathAdapter` 경계 뒤에 분리했다. 기본 `MAC_PATH_ADAPTER`는 POSIX `/`, 대소문자 구분, Unicode NFC이며 APFS 대소문자 무시 환경은 `createPathAdapter({ id: 'mac-casefold', caseSensitive: false })`로 교체한다. 맥 기준 개발·검증만 수행하며 Windows·Linux 빌드·테스트는 하지 않는다.
- 아이콘 중심 심플 UI 원칙에 맞춰 새로고침 아이콘 버튼 하나로 `planCacheRegen`·`applyRegenAction` 흐름을 실행하고 결과는 `getRegenQueueSnapshot`의 짧은 배지·개수로 표시하는 연결 지점을 `INTEGRATION.md`에 적었다.

## 4. 변경 파일

| 상태 | 파일 |
|---|---|
| A | `src/modules/thumbnail-cache-regen.mjs` |
| A | `tests/thumbnail-cache-regen.test.mjs` |
| A | `docs/modules/thumbnail-cache-regen.md` |
| M | `src/index.mjs` |
| M | `tests/index.test.mjs` |
| M | `INTEGRATION.md` |
| M | `package.json` |
| M | `INTEGRATION-REPORT.md` (본 보고서, 후속 docs 커밋) |

## 5. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상 (배치 BW 변경분)**:
  - `src/modules/thumbnail-cache-regen.mjs` (신규 모듈, 1296줄)
  - `tests/thumbnail-cache-regen.test.mjs` (신규 테스트 24개, 805줄)
  - `docs/modules/thumbnail-cache-regen.md` (보존 문서)
  - `src/index.mjs` (`thumbnailCacheRegen` export 1개 추가)
  - `tests/index.test.mjs` (네임스페이스 목록 1개 추가)
  - `INTEGRATION.md` 배치 BW 절
  - `INTEGRATION-REPORT.md` (본 보고서)
  - `package.json` 배치 이름 변경
  - 브랜치 `cb/integrate-20261219-bw`, 통합 커밋 `47dbd248fcc835e9badfb256460b7e62f570a793` 및 보고서 docs 커밋
- **GLM 사후 검수 경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 대상. Z.AI GLM Coding Plan 경로는 사용하지 않는다. GLM 통과 전 main 병합·push 금지.
