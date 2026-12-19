# 몬타컷 완료 모듈 통합 배치 AV 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-av` (맥2 독립)
- 기준 배치: AU 통합 (`cb/integrate-20261219-au`, HEAD `b778baf`, 통합 커밋 `2338f41`, 테스트 662/662)
- 통합 브랜치: `cb/integrate-20261219-av`
- 통합 커밋(모듈·테스트·인덱스·문서): `d927c85a281f5e39e899955f88c6e7cd8c333a00`
- 본체 main 수정·병합·push 없음 (AU 로컬 저장소 클론 기반 독립 작업, push 없음)
- 신규 모듈 소스·보존 문서·테스트는 `~/cb-work/` 원본과 바이트 동일하다(테스트 3개는 import 경로 1행만 조정, §4 참조).
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 1. 통합 모듈 목록 (신규 5개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 위치 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-timeline-clip-drag-move-ui-prep | 타임라인 클립 드래그 이동·트랙 이동(자석 스냅, 같은 트랙 충돌 차단·원위치 복원, 잠긴 트랙, 다중 선택 그룹 이동, Escape 취소, AI/API 레시피, 직렬화, 맥 기준 플랫폼 키 바인딩) | `src/modules/monta-timeline-clip-drag-move.mjs` | 20/20 | 로그 `EXIT:0`(08:55), 재실행 통과 | 신규 채택 | 대상 |
| monta-source-monitor-inout-insert-ui-prep | 소스 모니터 In/Out 구간 검증·전체 구간 표시, ripple/overwrite 타임라인 삽입, 잠긴 트랙·클립 충돌 차단, 삽입 후 선택·재생헤드 이동, AI/API 명령·레시피, 직렬화, 맥 기준 단축키 경계 | `src/modules/monta-source-monitor-inout-insert.mjs` | 19/19 | 로그 `EXIT:0`(09:06), 재실행 통과 | 신규 채택 | 대상 |
| monta-project-media-relative-path-reopen-ui-prep | 프로젝트 파일 폴더 기준 미디어 상대경로 저장·볼륨 차이 판정, 재개 시 상대경로 우선 탐색·절대경로 폴백, 누락 사유·재연결(프로젝트 반영 선택), AI/CLI 레시피, 직렬화, posix/win32 경로 어댑터 경계 | `src/modules/project-media-relative-path.mjs` | 49/49 | 로그 `EXIT:0`(09:13), `support/node-test-output.txt`, 재실행 통과 | 신규 채택 | 대상 |
| monta-export-snapshot-edit-lock-ui-prep | 내보내기 시작 시점 프로젝트 스냅샷 고정, 렌더 중 편집 계속 허용·차이 추적, `'출력은 시작 시점 기준'` 안내, 취소 시 스냅샷 폐기, 완료 후 차이 요약, AI/API 레시피, 직렬화, 맥 기준 플랫폼 어댑터(경로·인코더·단축키) | `src/modules/export-snapshot-edit-lock/` (9파일) | 49/49 | 로그 `EXIT:0`(09:27), `support/node-test-output.txt`, 재실행 통과 | 신규 채택 | 대상 |
| monta-clip-speed-ripple-push-ui-prep | 클립 속도 변경 시 새 길이 계산(프레임 스냅), ripple 후속 클립 밀기·keep-gap 겹침 차단·원본 복원, 잠긴 클립/트랙·그룹 처리, LIFO 되돌리기 히스토리, AI/API 명령·레시피, 직렬화 | `src/modules/clip-speed-ripple-push.mjs` | 21/21 | 로그 `EXIT:0`(09:33), 재실행 통과 | 신규 채택 | 대상 |

- 원본 `INTEGRATION.md` 5개를 `docs/modules/<원본 디렉토리명>.md`에 보존했다(원본과 바이트 동일, 각 문서에 본체 연결 지점 포함).
- 원본 소스(단일 파일 4개 + 디렉토리 1개 9파일 = 13파일)와 테스트 5개는 원본과 바이트 동일하다(테스트 3개 import 경로 1행 제외).
- 원본 로그 5개 전원 `EXIT:0`, 맥2에서 개별 `node --test` 재실행 전원 통과.

## 2. 지시서 명시 대상 및 실행 시점 신규 모듈 처리

- 지시서 명시 대상: 타임라인 클립 드래그 이동·트랙 이동 UI → `monta-timeline-clip-drag-move-ui-prep` 신규 통합(클립 드래그와 트랙 이동을 한 모듈에서 다룸).
  - 별도 트랙 순서 드래그 모듈 `monta-track-reorder-drag-ui-prep`은 배치 O에서 이미 통합됨(`src/modules/monta-track-reorder-drag-ui.mjs`, `trackReorderDrag`) → 중복 통합하지 않았다.
- 실행 시점(2026-12-19 09:34 KST)까지 AU(08:46) 이후 완료 확인된 신규 모듈은 위 5개가 전부다.
  - `~/cb-work/`에서 AU 이후 생성된 디렉토리: 위 5개 모듈 + `monta-review-batch-au`, `monta-integrate-batch-au`, `monta-integrate-batch-av`, `logs`, `prompts`.
- AU `src/modules/`의 기존 65개 모듈과 디렉토리명·파일명·기능이 겹치지 않는다.

## 3. 통합 구조

- `src/modules/` — 기존 AU 65개 + AV 신규 5개(단일 `.mjs` 4개 + 디렉토리 1개 내부 9파일) = 70개
- `src/index.mjs` — 기존 65개 + AV 신규 5개 네임스페이스 export (총 70개)
- `tests/` — 기존 66개 + AV 신규 모듈 테스트 5개 + index 스모크 갱신 1개 (총 71파일)
- `docs/modules/` — 기존 65개 + AV 신규 5개 (총 70개)
- `package.json` — `name: monta-integrate-batch-av`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 테스트 조정

- 파일명: 신규 모듈 파일 `monta-timeline-clip-drag-move.mjs`, `monta-source-monitor-inout-insert.mjs`, `project-media-relative-path.mjs`, `export-snapshot-edit-lock/`, `clip-speed-ripple-push.mjs` 및 테스트 파일명 모두 기존 AU 모듈·테스트·문서와 충돌 없음.
- export 이름 충돌: 신규 5개는 모듈별 네임스페이스로 분리해 기존 65개와 충돌하지 않는다(네임스페이스 70개, 중복 0).
  - `timelineClipDragMove` — `monta-timeline-clip-drag-move-ui-prep`
  - `sourceMonitorInoutInsert` — `monta-source-monitor-inout-insert-ui-prep`
  - `projectMediaRelativePath` — `monta-project-media-relative-path-reopen-ui-prep`
  - `exportSnapshotEditLock` — `monta-export-snapshot-edit-lock-ui-prep`
  - `clipSpeedRipplePush` — `monta-clip-speed-ripple-push-ui-prep`
  - 신규 5개 내부 공개 export 이름 중 겹침은 `selectClips`(timelineClipDragMove, sourceMonitorInoutInsert) 1건이며, 네임스페이스 분리로 top-level 충돌은 없다.
- 테스트 조정: `tests/`로 옮기면서 상대 import 경로가 필요했던 3개 테스트의 import 경로 1행만 조정했다.
  - `tests/monta-timeline-clip-drag-move.test.mjs`: `'./monta-timeline-clip-drag-move.mjs'` → `'../src/modules/monta-timeline-clip-drag-move.mjs'`
  - `tests/monta-source-monitor-inout-insert.test.mjs`: `'./monta-source-monitor-inout-insert.mjs'` → `'../src/modules/monta-source-monitor-inout-insert.mjs'`
  - `tests/clip-speed-ripple-push.test.mjs`: `'./clip-speed-ripple-push.mjs'` → `'../src/modules/clip-speed-ripple-push.mjs'`
  - `tests/project-media-relative-path.test.mjs`, `tests/export-snapshot-edit-lock.test.mjs`는 조정 없이 통과(`../src/modules/...` 경로 동일).
- `tests/index.test.mjs`에서 네임스페이스 구성(70개)과 신규 5개 API 호출을 검증한다.
- 기존 AU 65개 모듈·테스트·문서는 변경하지 않았다.

## 5. 전수 테스트 결과

실행: `node --test` (작업 위치 루트, Node v26.8.1), 개별 모듈 실행 후 전체 실행

- 총 테스트: 825
- 통과: 825
- 실패: 0
- cancelled/skipped/todo: 0
- exit code: 0
- 전체 로그: `/tmp/batch-av-test.log`
- 내역: AU 누적 662 + AV 신규 모듈 158 (20+19+49+49+21) + index 스모크 신규 5 = 825
- 모듈 단위 실행 결과(신규 5개 + index):
  - `tests/monta-timeline-clip-drag-move.test.mjs`: 20 tests / 20 pass / 0 fail, EXIT:0
  - `tests/monta-source-monitor-inout-insert.test.mjs`: 19 tests / 19 pass / 0 fail, EXIT:0
  - `tests/project-media-relative-path.test.mjs`: 49 tests / 49 pass / 0 fail, EXIT:0
  - `tests/export-snapshot-edit-lock.test.mjs`: 49 tests / 49 pass / 0 fail, EXIT:0
  - `tests/clip-speed-ripple-push.test.mjs`: 21 tests / 21 pass / 0 fail, EXIT:0
  - `tests/index.test.mjs`: 71 tests / 71 pass / 0 fail, EXIT:0

## 6. 제외 사유

- 미완료로 제외한 대상 없음.
- `monta-review-batch-au`은 검수 보고서 산출물(`REVIEW-AU.md`, 모듈 아님)이므로 통합 대상에서 제외했다.
- `monta-integrate-batch-au`은 AU 통합 작업 저장소 자체이므로 제외했다.
- `logs`, `prompts`는 모듈이 아니므로 제외했다.
- 기존 A~AU 통합분(AU 기준 65개)은 중복 통합하지 않았다(트랙 순서 드래그 `monta-track-reorder-drag-ui-prep`은 배치 O 기통합).
- 신규 5개는 원본 로그 전원 `EXIT:0`이며 failed 표시 단위 없음. 모두 맥2 재실행 전원 통과 증거를 확보했다.

## 7. 플랫폼 원칙 확인 (맥 기준)

- `monta-timeline-clip-drag-move.mjs`: `PLATFORM_KEY_BINDINGS`/`getClipDragKeyBindings`/`detectDragPlatform`에 취소 키·스냅 해제 키를 모으고 `darwin` 기준 바인딩(`Escape`/`Option` 라벨)을 맥 전용으로 표시, `win32`/`linux`는 목록만 제공. 경로·인코더 의존 없음.
- `monta-source-monitor-inout-insert.mjs`: `SOURCE_INSERT_PLATFORM_BINDINGS`/`getSourceInsertKeyBindings`/`matchSourceInsertKey`/`detectSourceInsertPlatform`에 단축키를 모으고 `darwin` 기준(In `i`, Out `o`, 해제 `x`, ripple `F9`, overwrite `F10`)·기본값 `darwin`을 맥 전용으로 표시. 경로·인코더 의존 없음.
- `project-media-relative-path.mjs`: 경로 구분자·볼륨 판정·native 변환을 `createMediaPathAdapter`/`MEDIA_PATH_ADAPTERS` 한 곳에 모음. 기본/개발 기준 `posix`(macOS, `/Volumes/<name>` 별도 볼륨 처리), `win32` 어댑터는 교체 경계로만 준비. 내부 저장 경로는 `/` 통일.
- `export-snapshot-edit-lock/platform.mjs`: 경로·인코더·단축키 어댑터를 한 파일에 모으고 `EXPORT_SNAPSHOT_MAC_ONLY`/`getExportSnapshotPlatformInfo().macOnly`에 맥 전용(posix 경로, VideoToolbox, ⌘ 단축키, darwin 단일 빌드)을 목록화.
- `clip-speed-ripple-push.mjs`: 경로·인코더·단축키·OS 분기 의존 없음(주입된 `fps`만 사용). 맥 전용 부분 없음.
- Windows·Linux 빌드·테스트는 수행하지 않았다.

## 8. 커밋 및 GLM 사후 검수 대상 표시

- 통합 브랜치: `cb/integrate-20261219-av`
- 통합 커밋(모듈·테스트·인덱스·문서): `d927c85a281f5e39e899955f88c6e7cd8c333a00`
- 보고서 커밋: 이 보고서를 포함한 후속 docs 커밋.
- **GLM 사후 검수 대상**: 아래 5개 모듈의 소스·테스트·보존 문서, `src/index.mjs` AV 5개 export, `tests/index.test.mjs` AV 네임스페이스·스모크 5건, `INTEGRATION-REPORT.md` 수치 주장.
  - `monta-timeline-clip-drag-move-ui-prep` (`src/modules/monta-timeline-clip-drag-move.mjs`, `docs/modules/monta-timeline-clip-drag-move-ui-prep.md`) — 대상 (신규)
  - `monta-source-monitor-inout-insert-ui-prep` (`src/modules/monta-source-monitor-inout-insert.mjs`, `docs/modules/monta-source-monitor-inout-insert-ui-prep.md`) — 대상 (신규)
  - `monta-project-media-relative-path-reopen-ui-prep` (`src/modules/project-media-relative-path.mjs`, `docs/modules/monta-project-media-relative-path-reopen-ui-prep.md`) — 대상 (신규)
  - `monta-export-snapshot-edit-lock-ui-prep` (`src/modules/export-snapshot-edit-lock/`, `docs/modules/monta-export-snapshot-edit-lock-ui-prep.md`) — 대상 (신규)
  - `monta-clip-speed-ripple-push-ui-prep` (`src/modules/clip-speed-ripple-push.mjs`, `docs/modules/monta-clip-speed-ripple-push-ui-prep.md`) — 대상 (신규)
- **본 보고서(`INTEGRATION-REPORT.md`)**: GLM 사후 검수 대상.
