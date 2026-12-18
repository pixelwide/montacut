# 몬타컷 완료 모듈 통합 배치 AU 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-au` (맥2 독립)
- 기준 배치: AT 통합 (`cb/integrate-20261219-at`, HEAD `8bceefb`, 통합 커밋 `831b552`, 테스트 633/633)
- 통합 브랜치: `cb/integrate-20261219-au`
- 통합 커밋(모듈·테스트·인덱스·문서): `2338f4106ad24e506a15cbc417c54d64fe1c347b`
- 본체 main 수정·병합·push 없음 (AT 로컬 저장소 클론 기반 독립 작업, push 없음)
- 신규 모듈 소스·보존 문서·테스트는 `~/cb-work/` 원본과 바이트 동일하다.
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 1. 통합 모듈 목록 (신규 2개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 위치 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-frame-step-timecode-jump-ui-prep | 프레임 단위 이동(±1/±10프레임)·NDF 타임코드 입력 점프·재생 중 일시정지·오류 표시 및 원래 값 복원·상태 직렬화(맥 플랫폼 경계) | `src/modules/frame-step-timecode-jump/` (6파일) | 15/15 | 로그 `EXIT:0`(08:40), 재실행 통과 | 신규 채택 | 대상 |
| monta-preview-playback-speed-ui-prep | 미리보기 재생 속도 선택(0.5/1/1.5/2배속)·순환/단축키·위치 유지·피치 유지 표시·렌더 출력 무영향 경계·상태 직렬화(맥 플랫폼 경계) | `src/modules/preview-playback-speed/` (6파일) | 12/12 | 로그 `EXIT:0`(08:45), 재실행 통과 | 신규 채택 | 대상 |

- 원본 `INTEGRATION.md` 2개를 `docs/modules/frame-step-timecode-jump.md`, `docs/modules/preview-playback-speed.md`에 보존했다(원본과 바이트 동일).
- 원본 소스 디렉토리 2개(총 12파일)와 테스트 2개는 원본과 바이트 동일하다.
- 원본 로그 2개 전원 `EXIT:0`, 맥2에서 개별 `node --test` 재실행 전원 통과.

## 2. 지시서 명시 대상 및 실행 시점 신규 모듈 처리

- 지시서에 명시된 2개 모듈을 모두 신규 통합했다.
  - 프레임 단위 이동·타임코드 점프 UI → `monta-frame-step-timecode-jump-ui-prep`
  - 미리보기 재생 속도 선택 UI → `monta-preview-playback-speed-ui-prep`
- 실행 시점(2026-12-19 08:45 KST)까지 AT(08:33) 이후 완료 확인된 추가 신규 모듈은 위 2개가 전부다.
  - `~/cb-work/`에서 AT 이후 생성된 디렉토리는 `monta-frame-step-timecode-jump-ui-prep`, `monta-preview-playback-speed-ui-prep`, `monta-review-batch-at`, `monta-integrate-batch-at`, `monta-integrate-batch-au`이며, 이 중 모듈은 위 2개뿐이다.
  - AT `src/modules/`의 기존 63개 모듈과 디렉토리명·기능이 겹치지 않는다.

## 3. 통합 구조

- `src/modules/` — 기존 AT 63개 모듈 + AU 신규 2개 디렉토리 모듈(내부 12파일)
- `src/index.mjs` — 기존 63개 + AU 신규 2개 네임스페이스 export (총 65개)
- `tests/` — 기존 테스트 64개 + AU 신규 2개 + index 스모크 갱신 1개 (총 66파일)
- `docs/modules/` — 기존 63개 + AU 신규 2개 (총 65개)
- `package.json` — `name: monta-integrate-batch-au`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 테스트 조정

- 파일명: 신규 디렉토리 `frame-step-timecode-jump`, `preview-playback-speed` 및 테스트 파일명 모두 기존 AT 모듈·테스트·문서와 충돌 없음.
- export 이름 충돌: 신규 2개는 모듈별 네임스페이스로 분리해 기존 63개와 충돌하지 않는다.
  - `frameStepTimecodeJump` — `monta-frame-step-timecode-jump-ui-prep` (`src/modules/frame-step-timecode-jump/index.mjs`)
  - `previewPlaybackSpeed` — `monta-preview-playback-speed-ui-prep` (`src/modules/preview-playback-speed/index.mjs`)
  - 기존 `previewPlaybackSpeedStep` 네임스페이스와 이름·기능이 구분된다(단계적 증감 모듈 vs 0.5~2배속 선택 UI 모듈).
- `tests/index.test.mjs`에서 네임스페이스 구성(65개)과 신규 2개 API 호출을 검증한다.
- 신규 모듈 테스트 2개는 원본 그대로이며 조정 없이 통과했다(상대 import 경로가 통합 저장소와 동일).
- 기존 AT 63개 모듈·테스트·문서는 변경하지 않았다.

## 5. 전수 테스트 결과

실행: `node --test` (작업 위치 루트, Node v26.8.1), 개별 모듈 실행 후 전체 실행

- 총 테스트: 662
- 통과: 662
- 실패: 0
- cancelled/skipped/todo: 0
- exit code: 0
- 전체 로그: `/tmp/batch-au-test.log`
- 내역: AT 누적 633 + AU 신규 모듈 27 (15+12) + index 스모크 신규 2 = 662
- 모듈 단위 실행 결과(신규 2개 + index):
  - `tests/frame-step-timecode-jump.test.mjs`: 15 tests / 15 pass / 0 fail, EXIT:0
  - `tests/preview-playback-speed.test.mjs`: 12 tests / 12 pass / 0 fail, EXIT:0
  - `tests/index.test.mjs`: 66 tests / 66 pass / 0 fail, EXIT:0

## 6. 제외 사유

- 미완료로 제외한 대상 없음.
- `monta-review-batch-at`은 검수 보고서 산출물(`REVIEW-AT.md`, 모듈 아님)이므로 통합 대상에서 제외했다.
- `monta-integrate-batch-at`은 AT 통합 작업 저장소 자체이므로 제외했다.
- 기존 A~AT 통합분(AT 기준 63개)은 중복 통합하지 않았다.
- 신규 2개는 원본 로그 전원 `EXIT:0`이며 failed 표시 단위 없음. 모두 맥2 재실행 전원 통과 증거를 확보했다.

## 7. 플랫폼 원칙 확인 (맥 기준)

- 신규 2개 모두 DOM·타이머·Node FS·OS 분기 의존 없는 순수 ESM.
- `frame-step-timecode-jump/platform.mjs`: 단축키 바인딩(Arrow ±1, Shift+Arrow ±10), 경로 구분자 `/`, 인코더 소유권(호스트)을 한곳에 모으고 `PLATFORM_DEV_BASELINE='macos'`·`MAC_ONLY_FEATURES` 목록화, `fallback` 프로필은 미검증 예외 스텁.
- `preview-playback-speed/platform.mjs`: 단축키 바인딩(`-`/`=`/`0`, `⌘` 수정자 우선순위), 경로 구분자 `/`, 인코더 소유권(호스트)을 `PLATFORM_PROFILES`에 모으고 `PLATFORM_DEV_BASELINE='macos'`·`MAC_ONLY_FEATURES` 목록화, `generic` 프로필은 미래용 스텁.
- Windows·Linux 빌드·테스트는 수행하지 않았다.

## 8. 커밋 및 GLM 사후 검수 대상 표시

- 통합 브랜치: `cb/integrate-20261219-au`
- 통합 커밋(모듈·테스트·인덱스·문서): `2338f4106ad24e506a15cbc417c54d64fe1c347b`
- 보고서 커밋: 이 보고서를 포함한 후속 docs 커밋.
- **GLM 사후 검수 대상**: 아래 2개 모듈의 소스·테스트·보존 문서, `src/index.mjs` AU 2개 export, `tests/index.test.mjs` AU 네임스페이스·스모크 2건, `INTEGRATION-REPORT.md` 수치 주장.
  - `monta-frame-step-timecode-jump-ui-prep` (`src/modules/frame-step-timecode-jump/`, `docs/modules/frame-step-timecode-jump.md`) — 대상 (신규)
  - `monta-preview-playback-speed-ui-prep` (`src/modules/preview-playback-speed/`, `docs/modules/preview-playback-speed.md`) — 대상 (신규)
- **본 보고서(`INTEGRATION-REPORT.md`)**: GLM 사후 검수 대상.
