# 몬타컷 완료 모듈 브랜치 통합 배치 BA 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ba` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: AZ 통합 (`cb/integrate-20261219-az`, HEAD `16b1638ca67209c6e401a723fe7f3fcb76d1518c`, 누적 217모듈·5522/5522)
- 통합 브랜치: `cb/integrate-20261219-ba`
- 통합 커밋: `d333b5a917155563f36a518975a882c6d779f720` (`feat: integrate batch BA completed module (preview fullscreen/theater)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (AZ 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**배치 AZ 이후 완료된 신규 모듈 1개(미리보기 전체화면·시어터 모드)를 통합했다.**

- 통합 모듈: `monta-preview-fullscreen-theater-ui-prep` → 네임스페이스 `previewFullscreenTheater`
- 누적 구조: `src/modules/` **218**개 엔트리, `src/index.mjs` **218**개 네임스페이스 export(중복 0), `tests/` **219**개 엔트리, `docs/modules/` **218**개 문서.
- 전체 테스트: `node --test` **5543/5543 통과, 실패 0, EXIT:0** (기존 AZ 5522 + 신규 모듈 20 + index 스모크 1).
- 지시서의 미리보기 전체화면·시어터 모드 모듈을 포함했으며, AZ에 이미 통합된 217개는 중복 통합하지 않았다.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 실행 시점: 2026-12-19 11:17~11:20 KST (AZ 보고서 커밋 11:03, 미리보기 전체화면·시어터 모듈 완료 11:11~11:12 이후)
- 탐색 대상: `~/cb-work/` 전체 `monta-*` 디렉토리 및 그 하위 소스·테스트·`INTEGRATION.md`·`logs/`·`prompts/`
- AZ 이후 새로 생성·변경된 `~/cb-work/` 항목 전수 확인 결과:
  - `monta-preview-fullscreen-theater-ui-prep/` (11:11): `preview-fullscreen-theater.mjs`, `preview-fullscreen-theater.test.mjs`, `INTEGRATION.md`, `package.json` — **완료 모듈 1개**
  - `monta-integrate-batch-ba/` (11:17): 본 작업 저장소
  - `logs/`·`prompts/`: 작업 로그·지시서 (`monta-integrate-batch-ba.log`는 작업 시작 시점 빈 파일)
- **AZ 이후 새로 완료된 `monta-*` 모듈 디렉토리: 1개** (`monta-preview-fullscreen-theater-ui-prep`)

### 1-2. 미통합 완료 모듈 전수 대조

`~/cb-work/`에서 `INTEGRATION.md` + 구현 소스(`*.mjs`/`*.js`) + 테스트(`*.test.mjs`/`*.test.js`)를 모두 갖춘 `monta-*` 모듈 후보는 총 **360개**다.

- 360개 전원을 AZ 저장소의 `src/modules/`·`tests/`와 파일명 및 파일 내용 SHA-256으로 대조하고, A~AZ 통합 보고서 전체와 교차 확인했다.
- AZ 저장소와 파일 해시가 일치하는 후보 217개는 기통합분이다.
- 파일 해시가 직접 일치하지 않는 143개는 A~AZ 보고서에 기통합(통합 시 파일명 변경)·원본/재시도본 비채택·초안 제외로 이미 기록된 분이다.
- **AZ에 없는 완료 모듈: 1개** (`monta-preview-fullscreen-theater-ui-prep`, 11:11 완료) → 본 배치에서 통합.
- 미리보기 전체화면·시어터 모듈은 원본 로그(`~/cb-work/logs/monta-preview-fullscreen-theater-ui-prep.log`)에 `tests 20 / pass 20 / fail 0 / EXIT:0`으로 기록되어 있으며, 맥2에서 재실행해도 20/20 `EXIT:0`으로 확인했다.
- `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(대상 모듈은 원본 로그부터 `EXIT:0`).

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (Node v26.8.1), 로그 `/tmp/batch-ba-test.log`

```
ℹ tests 5543
ℹ suites 0
ℹ pass 5543
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `tests/index.test.mjs` 단독 재실행: **219/219 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-ba-index-test.log`)
- 신규 모듈 `tests/preview-fullscreen-theater.test.mjs` 단독 재실행: **20/20 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-ba-fullscreen-test.log`)
- 테스트 수 증가: 5522(AZ) + 20(신규 모듈) + 1(index 스모크) = **5543**

## 2. 통합 모듈 상세

| 항목 | 내용 |
|---|---|
| 원본 디렉토리 | `~/cb-work/monta-preview-fullscreen-theater-ui-prep/` |
| 네임스페이스 (`src/index.mjs`) | `previewFullscreenTheater` |
| 모듈 위치 | `src/modules/preview-fullscreen-theater.mjs` |
| 테스트 위치 | `tests/preview-fullscreen-theater.test.mjs` (import 경로를 `../src/modules/preview-fullscreen-theater.mjs`로 조정) |
| 보존 문서 | `docs/modules/monta-preview-fullscreen-theater-ui-prep.md` (원본 `INTEGRATION.md` 바이트 보존) |
| 테스트 수 | 20/20 통과, `EXIT:0` |
| export 수 | 55개(모두 `PREVIEW_FULLSCREEN_*` / `previewFullscreen*` / `PreviewFullscreen*` 접두), 기존 모듈 export와 이름 충돌 0 |
| 구현 범위 | 일반/시어터/전체화면 3단계 모드 전이, 전체화면 종료(Esc 포함) 시 직전 모드 복원, 중복 전이 no-op, 재생 상태·표시 옵션 유지, 전체화면 컨트롤 자동 숨김 판정, 레터박스 계산(잘못된 입력 방어), 아이콘 토글 모델, 저장/복원, AI 액션 레시피, macOS 플랫폼 경계 목록화 |
| 디자인 원칙 | 텍스트 버튼 없이 `getPreviewFullscreenToggleModel`이 `icon`·`pressed`·`iconOnly:true`·`ariaLabel`만 노출 |

## 3. 누적 구조

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 218 | AZ 217 + 신규 1 |
| `src/index.mjs` 네임스페이스 export | 218 | 중복 0, export 대상 파일 누락 0 |
| `tests/` 엔트리 | 219 | `tests/index.test.mjs` + 신규 모듈 테스트 포함 |
| `docs/modules/` 보존 문서 | 218 | AZ 217 + 신규 1 |
| 루트 `INTEGRATION.md` | 배치 BA 절 추가 | 신규 모듈 연결 지점 명시, 기존 AZ·AW·AX·AY 연결 지점 유지 |
| `package.json` | `name: monta-integrate-batch-ba` | `type: module`, `npm test` = `node --test` |

- export 이름·파일명 충돌: 신규 네임스페이스 `previewFullscreenTheater` 중복 0, 신규 모듈 55개 export 이름이 기존 통합 모듈 export와 충돌 0.
- 개인 절대 경로 치환: 신규·수정 문서 및 소스·테스트 모두 `~/cb-work/...` 일반 경로만 사용.

## 4. 제외 사유

- **AZ 기통합 217개 중복 제외**: A~AZ 누적 통합분은 재통합하지 않았다.
- **이전 배치 기통합·대체·초안 제외**: 파일명/해시 대조에서 AZ 저장소에 직접 일치하지 않는 143개 디렉토리는 모두 A~AZ 보고서에 기록된 기통합분(통합 시 파일명 변경 포함), 원본/재시도본 쌍의 비채택본, 초안 파일이다.
- **미완료 제외**: 배치 BA 대상 중 미완료로 제외한 완료 후보 모듈 없음. AZ 이후 새로 완료된 모듈 1개는 전부 통합했다.
- **모듈이 아닌 디렉토리 제외**: `monta-*-workflow`·`monta-*-edit`·`monta-*-catalog`·`monta-*-templates`·`monta-*-cheatsheet`·`monta-*-notes`·`monta-*-support`·`monta-*-kit`·`monta-*-qc`·`monta-*-guide` 등 소스·테스트 없는 가이드/워크플로 디렉토리, `monta-review-batch-*`·`monta-integrate-batch-*`·`monta-fix-*`·`logs`·`prompts`.

## 5. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| `src/modules/preview-fullscreen-theater.mjs` | 신규 모듈 추가(원본 바이트 동일) |
| `tests/preview-fullscreen-theater.test.mjs` | 신규 테스트 추가(import 경로만 통합 저장소 구조에 맞게 조정) |
| `docs/modules/monta-preview-fullscreen-theater-ui-prep.md` | 원본 `INTEGRATION.md` 보존 |
| `src/index.mjs` | `previewFullscreenTheater` 네임스페이스 export 추가 |
| `tests/index.test.mjs` | 네임스페이스 목록에 `previewFullscreenTheater` 추가, index 스모크 테스트 1개 추가 |
| `package.json` | 배치 이름 `monta-integrate-batch-ba`로 갱신 |
| `INTEGRATION.md` | 배치 BA 절 추가(신규 모듈 연결 지점 명시) |
| `INTEGRATION-REPORT.md` | 본 BA 보고서 작성(AZ 보고서는 AZ 저장소에 보존) |

## 6. 플랫폼 원칙(맥 기준) 확인

- 신규 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM이며, 플랫폼 의존 코드를 `PREVIEW_FULLSCREEN_PLATFORM_PROFILE`/`PREVIEW_FULLSCREEN_PLATFORM_BOUNDARY` 한곳에 모아 분리했다.
- 맥 전용/호스트 소유 항목(Esc 종료 키, 네이티브 전체화면 API, 자동 숨김 타이머, 시어터 패널 레이아웃 폭, 인코더 소유권)은 `PREVIEW_FULLSCREEN_MAC_ONLY_FEATURES`에 목록화했다.
- 경로·인코더·단축키 차이는 호스트 어댑터 경계에 두고, 맥 기준 개발 원칙을 준수했으며 Windows·Linux 빌드·테스트는 수행하지 않았다.

## 7. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상 (배치 BA 변경분)**:
  - `src/modules/preview-fullscreen-theater.mjs` (신규 모듈 55 export, 상태 전이·레터박스·플랫폼 경계)
  - `tests/preview-fullscreen-theater.test.mjs` (20 테스트, import 경로 조정)
  - `docs/modules/monta-preview-fullscreen-theater-ui-prep.md` (원본 통합 메모 보존)
  - `src/index.mjs` (`previewFullscreenTheater` export 추가)
  - `tests/index.test.mjs` (네임스페이스 목록·스모크 테스트 추가)
  - `INTEGRATION.md` 배치 BA 절
  - `INTEGRATION-REPORT.md` (본 BA 보고서: 통합 모듈 1개·테스트 5543/5543·제외 사유·브랜치·커밋)
  - `package.json` 배치 이름 변경
