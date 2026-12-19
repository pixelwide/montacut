# 몬타컷 완료 모듈 브랜치 통합 배치 BI 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bi` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BH 통합 (`cb/integrate-20261219-bh`, HEAD `e158431`, 누적 227모듈·5750/5750)
- 통합 브랜치: `cb/integrate-20261219-bi`
- 기준선 커밋: `67003e08e77ff7b8d8e5efd87a1ff6cfeca63ef5` (`chore: prepare batch BI baseline`, `package.json` 배치명 갱신·`INTEGRATION.md` BI 절 추가)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BH 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**배치 BH 이후 완료된 신규 모듈이 없어 모듈 추가 없이 누적 227개 모듈과 테스트를 그대로 유지했다.**

- 신규 통합 모듈: **0개** (부적합한 새 모듈을 만들지 않음)
- 누적 구조: `src/modules/` **227**개 엔트리, `src/index.mjs` **227**개 네임스페이스 export(중복 0), `tests/` **228**개 엔트리, `docs/modules/` **227**개 문서.
- 전체 테스트: `node --test` **5750/5750 통과, 실패 0, EXIT:0** (BH 기준과 동일, 회귀 0).
- `tests/index.test.mjs` 단독: **228/228 통과, 실패 0, EXIT:0**.
- 지시서 예시로 든 가져오기 코덱 지원 판정 모듈은 BH에 이미 포함되어 있어 재통합하지 않았다(`src/modules/import-codec-support.mjs`, 네임스페이스 `importCodecSupport`, BH 통합 커밋 `18f31d5`).
- `INTEGRATION.md` 최상단에 배치 BI 절을 추가해 신규 모듈 0과 누적 227개 연결 지점 유지(BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표와 `docs/modules/<문서>` 원본 계약)를 명시했다.
- GLM BC 사후 검수 지적(과잉 주장 "모든 모듈은 … Node I/O 의존 없는") 잔존 0건을 grep으로 재확인했다(아래 6절).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 실행 시점: 2026-12-19 14:13~14:16 KST (BH 보고서 커밋 14:12 이후)
- 탐색 대상: `~/cb-work/` 전체 `monta-*` 디렉토리 및 그 하위 소스·테스트·`INTEGRATION.md`·`logs/`·`prompts/`
- BH 보고서 커밋(14:12) 이후 `~/cb-work/`에 새로 생성·변경된 항목 전수 확인 결과:
  - `logs/monta-integrate-batch-bh.log` (14:12): BH 통합 로그 — 모듈 아님
  - `logs/monta-integrate-batch-bi.log` (14:12, 빈 작업 로그) — 모듈 아님
  - `prompts/PROMPT-monta-integrate-batch-bi.md` (14:12): BI 지시서 — 모듈 아님
  - `monta-integrate-batch-bi/` (14:12): 본 작업 저장소 — 모듈 아님
- `~/cb-work/`에서 `INTEGRATION.md`가 2026-12-19 14:09(BH 기준 소스 시각) 이후 갱신된 모듈 디렉토리: **0개** (검색 결과 없음).
- `INTEGRATION.md` + 구현 소스(`*.mjs`/`*.js`) + 테스트를 모두 갖춘 `monta-*` 모듈 후보 **364개** 중 BH 기준 시각 이후 수정된 후보: **0개**.
- 모듈 디렉토리 최신 완료 시각은 BH에 통합된 `monta-import-codec-support-ui-prep`(14:08)과 `monta-workspace-layout-preset-ui-prep`(13:58)이며, 둘 다 BH 통합분이다.
- **BH 이후 새로 완료된 `monta-*` 모듈 디렉토리: 0개**

### 1-2. 미통합 완료 모듈 전수 대조

- `~/cb-work/`의 완료 모듈 후보 364개를 BH 저장소 `src/modules/` 파일 내용 SHA-256과 대조했다.
- BH 저장소와 파일 해시가 일치하는 후보 **198개**는 BH에 그대로 들어 있는 기통합분이다.
- 파일 해시가 직접 일치하지 않는 **166개**는 A~BH 배치 보고서에 기통합(통합 시 파일명 변경·이동 포함), 별도 배치 계보(A~AM 개별 배치 보고서)에 기통합 기록, 원본/재시도본 비채택, 초안 제외로 이미 기록된 분이며 2026-12-19 14:09 이전 완료분이다.
- **BH 이후 신규 완료 모듈: 0개** → 본 배치에서 추가 통합 없음.
- `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(BH 이후 신규 완료 단위 자체가 없음).
- BH에 이미 포함된 가져오기 코덱 지원 판정 모듈(`importCodecSupport`)과 작업 공간 레이아웃 프리셋(`workspaceLayoutPreset`)은 중복 통합하지 않았다.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bi-test.log`)

```
ℹ tests 5750
ℹ suites 0
ℹ pass 5750
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `tests/index.test.mjs` 단독 재실행: **228/228 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bi-index-test.log`)
- 테스트 수: BH 기준 5750 유지(신규 모듈 0, index 스모크 추가 0).

## 2. 통합 모듈 상세

배치 BI 신규 통합 모듈 없음.

- BH에서 통합된 최신 모듈 `workspaceLayoutPreset`(`src/modules/workspace-layout-preset.mjs`, 테스트 37개, 보존 문서 `docs/modules/workspace-layout-preset.md`)과 `importCodecSupport`(`src/modules/import-codec-support.mjs`, 테스트 22개, 보존 문서 `docs/modules/import-codec-support.md`)를 포함한 누적 227개 모듈은 BH 저장소와 바이트 동일하게 유지했다.
- 신규 export 추가 없음 → export 이름 충돌 0, `src/index.mjs` export 대상 파일 누락 0.
- `src/index.mjs` 런타임 키 227개·중복 0, `src/modules/` 227개 엔트리, `docs/modules/` 227개 문서 일치.

## 3. 누적 구조

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 227 | BH 227 유지 |
| `src/index.mjs` 네임스페이스 export | 227 | 중복 0, 런타임 키 227개(중복 0), export 대상 파일 누락 0 |
| `tests/` 엔트리 | 228 | `tests/index.test.mjs` + 모듈 테스트 포함 |
| `docs/modules/` 보존 문서 | 227 | BH 227 유지 |
| 루트 `INTEGRATION.md` | 배치 BI 절 추가 | 신규 모듈 0 명시, 기존 BH~AY 연결 지점 유지 |
| `package.json` | `name: monta-integrate-batch-bi` | `type: module`, `npm test` = `node --test` |

- export 이름·파일명 충돌: 신규 추가 없음, 기존 227개 네임스페이스 중복 0.
- 개인 절대 경로 치환: 신규·수정 문서 및 소스·테스트 모두 `~/cb-work/...` 일반 경로만 사용.

## 4. 제외 사유

- **A~BH 기통합 227개 중복 제외**: BH 저장소의 누적 227개 모듈은 재통합하지 않았다.
- **BH 이후 신규 완료 후보 없음**: 2026-12-19 14:09 이후 완료된 `monta-*` 모듈 디렉토리 0개, 미완료로 제외한 완료 후보 없음.
- **이전 배치 기통합·대체·초안 제외**: 파일 해시 대조에서 BH 저장소에 직접 일치하지 않는 166개 디렉토리는 A~BH 배치 보고서에 기록된 기통합분(통합 시 파일명 변경 포함), 별도 배치 계보(A~AM) 기통합분, 원본/재시도본 쌍의 비채택본, 초안 파일이다.
- **모듈이 아닌 디렉토리 제외**: `monta-*-workflow`·`monta-*-edit`·`monta-*-catalog`·`monta-*-templates`·`monta-*-cheatsheet`·`monta-*-notes`·`monta-*-support`·`monta-*-kit`·`monta-*-qc`·`monta-*-guide` 등 소스·테스트 없는 가이드/워크플로 디렉토리, `monta-review-batch-*`·`monta-integrate-batch-*`·`monta-fix-*`·`logs`·`prompts`.

## 5. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| `package.json` | 배치 이름 `monta-integrate-batch-bi`로 갱신 |
| `INTEGRATION.md` | 배치 BI 절 추가(신규 모듈 0, 누적 227개 연결 지점 유지 명시, 정정 문구 사용) |
| `INTEGRATION-REPORT.md` | 본 BI 보고서 작성(BH 보고서 대체, 배치 BI 결과·증거·제외 사유·브랜치·커밋) |

- 기존 227개 모듈 소스·테스트·보존 문서·`src/index.mjs`·`tests/index.test.mjs` 변경 0.

## 6. GLM BC 사후 검수 지적 확인

- 지적: `INTEGRATION.md`의 "모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM" 과잉 주장.
- 확인: BB·BC 절을 포함해 `INTEGRATION.md` 전체에서 과잉 표현이 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다`로 교체되어 있다(잔존 0). BI 절도 동일 정정 문구를 사용했고 기존 문구 수정은 하지 않았다.
- grep 증거 (`INTEGRATION.md`):
  - `grep -c '모든 모듈은' INTEGRATION.md` → **0**
  - `grep -c 'DOM·프레임워크·Node I/O 의존 없는' INTEGRATION.md` → **0**
  - 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다` → **11건**(BH·BG·BF·BE·BD·BC·BB·BA·AZ·AX·BI 절, BB·BC 절 포함 확인). `grep -c` 실측 11건이며, 누락되어 있던 290행 배치 AX 절을 절 목록에 추가했다.

## 7. 플랫폼 원칙(맥 기준) 확인

- 신규 모듈 추가가 없어 기존 227개 모듈의 플랫폼 경계(DOM·프레임워크 의존 없는 순수 ESM, 일부 기존 모듈의 Node I/O는 호스트/CLI 경계, 플랫폼 차이는 호스트 어댑터 경계)를 그대로 유지했다.
- 맥 기준 개발 원칙을 준수했으며 Windows·Linux 빌드·테스트는 수행하지 않았다.

## 8. GLM 사후 검수 대상 표시

- **검수 대상**: 본 배치 BI 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bi`
  - 기준선 커밋: `67003e08e77ff7b8d8e5efd87a1ff6cfeca63ef5`
  - 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
  - 변경 파일 3개: `INTEGRATION-REPORT.md`(본 BI 보고서: 신규 모듈 0·테스트 5750/5750·제외 사유·브랜치·커밋), `INTEGRATION.md` 배치 BI 절, `package.json` 배치 이름 변경
- **검수 경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **통과 전 금지**: GLM 통과 전 본체 main 병합·push 금지.
- **검수 확인 포인트**: 신규 모듈 0 근거, 전체 `node --test` 5750/5750, index 228/228, export/네임스페이스 충돌 0, 개인 절대 경로 0, 본체 main 미변경, GLM BC 지적 과잉 표현 잔존 0.
- 기존 BH·BG 227개 모듈과 `src/index.mjs`·`tests/index.test.mjs`는 기통합분이며 이번 BI 변경분은 없다.
