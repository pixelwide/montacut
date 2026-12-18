# 몬타컷 완료 모듈 통합 배치 AP 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ap` (맥2 독립)
- 기준 배치: AO (`cb/integrate-20261219-ao`, `22d6556ec36982e7f4128d0cc2ddcdf891668085`)
- 통합 브랜치: `cb/integrate-20261219-ap`
- 통합 커밋(모듈·테스트·인덱스·문서): `cda67a0b2f3172664c4282b33f1f3baee8c7ac03`
- 본체 main 수정·병합·push 없음 (로컬 독립 저장소)
- 모든 모듈·테스트: `~/cb-work/` 원본에서 복사, 테스트 import만 `../src/modules/<모듈>.mjs`로 조정
- 개인 절대 경로 치환 대상 없음(신규 통합 파일에서 `gudossi`·`MacStudio`·`cb-work`·`/home/`·`/Users/` 없음)

## 1. 통합 모듈 목록 (3개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 모듈 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-timeline-gap-find-nav-ui-prep | 타임라인 빈 구간 찾기·다음/이전 이동·표시 | monta-timeline-gap-find-nav-ui-prep.mjs | 8/8 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |
| monta-project-canvas-resize-reframe-ui-prep | 프로젝트 캔버스 크기 변경 시 클립 재배치·미리보기·되돌리기 | monta-project-canvas-resize-reframe-ui-prep.mjs | 8/8 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |
| monta-timeline-clip-duration-badge-gap-ui-prep | 타임라인 클립 길이·이웃 간격 수치 배지 표시 | monta-timeline-clip-duration-badge-gap-ui-prep.mjs | 6/6 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |

- 배치 AO 완료 시점(2026-12-19 03:25) 이후 이 단위 실행 시점(04:13)까지 완료된 신규 모듈 중 A~AO 미통합분 3개를 모두 통합했다.
- 큐 recover의 failed 표시와 무관하게 3개 전부 맥2 로그 `EXIT:0` 및 테스트 통과 증거를 확인해 완료로 취급했다.
- 원본 `INTEGRATION.md` 3개를 `docs/modules/*.md`에 보존했다.

## 2. 지시서 명시 대상 처리

- 지시서 명시 8개 중 아래 5개는 이미 배치 AO에 통합되어 있어 중복 통합하지 않았다:
  - 세션 복원 뷰(`monta-session-restore-view-ui-prep`, AO)
  - 내보내기 사전 점검(`monta-export-preflight-missing-media-ui-prep`, AO)
  - 타임라인 일괄 트림·간격(`monta-timeline-batch-trim-gap-ui-prep`, AO)
  - 오디오만 내보내기(`monta-export-audio-only-format-ui-prep`, AO)
  - 미디어 풀 미사용 정리(`monta-media-pool-unused-cleanup-ui-prep`, AO)
- 지시서 명시 대상 중 A~AO 미통합분 3개를 이번에 통합했다:
  - 타임라인 빈 구간 찾기·이동(`monta-timeline-gap-find-nav-ui-prep`)
  - 프로젝트 캔버스 크기 변경 재배치(`monta-project-canvas-resize-reframe-ui-prep`)
  - 타임라인 클립 길이·간격 수치 표시(`monta-timeline-clip-duration-badge-gap-ui-prep`)
- 관련 선행 모듈 `monta-timeline-gap-jump-ui-prep`는 배치 AB에 이미 통합되어 있어 재통합하지 않았다.
- 신규 모듈 파일명은 A~AO 통합 모듈과 겹침 없음.

## 3. 통합 구조

- `src/modules/` — AO 32개 + AP 신규 3개 (총 35개)
- `src/index.mjs` — 모듈별 네임스페이스 export 35개
- `tests/*.test.mjs` — AO 34개 + AP 모듈 테스트 3개 + 확장 index 스모크 테스트
- `docs/modules/*.md` — AO 32개 + AP 3개 보존
- `package.json` — `name: monta-integrate-batch-ap`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 해결

- 파일명: 신규 3개 모듈·테스트 파일명 모두 고유, AO 및 상호 충돌 없음.
- export 이름 충돌: `findGaps`·`resolveCanvas`·`computeClipBadge` 등 공통 함수명이 기존 모듈과 겹치므로 `src/index.mjs`에서 모듈별 네임스페이스로 분리:
  - `timelineGapFindNav`, `projectCanvasResizeReframe`, `timelineClipDurationBadgeGap`
- `tests/index.test.mjs`에서 네임스페이스 구성(35개)과 신규 3개 API 호출을 검증.

## 5. 플랫폼 원칙 확인 (맥 기준)

- 신규 3개 모두 DOM·Node FS·플랫폼 분기 의존 없는 순수 ESM.
- `monta-timeline-gap-find-nav-ui-prep.mjs`: 플랫폼 의존 없음(시간 값은 호스트 타임라인 단위 그대로 사용).
- `monta-project-canvas-resize-reframe-ui-prep.mjs`: 플랫폼 의존 없음(캔버스 프리셋·좌표 정규화 순수 계산).
- `monta-timeline-clip-duration-badge-gap-ui-prep.mjs`: 프레임률 테이블(`FRAME_RATES`)로 계산, OS 의존 없음.
- Windows·Linux 빌드·테스트는 수행하지 않음.

## 6. 전수 테스트 결과

실행: `node --test` (작업 위치 루트)

- 총 테스트: 346
- 통과: 346
- 실패: 0
- cancelled/skipped/todo: 0
- 내역: AO 누적 321 + AP 모듈 테스트 22 (8+8+6) + AP index 스모크 3 = 346
- exit code: 0
- 로그: `/tmp/batch-ap-test.log`

## 7. 제외 사유

- 미완료로 제외한 대상 없음.
- 지시서 명시 대상 중 배치 AO 기통합 5개는 중복 방지를 위해 제외했다.
- `monta-clip-replace-keep-trim-ui-prep`은 이 단위 실행 시점(04:12)에 완료·갱신됐으나 배치 AI에 이미 통합된 모듈이라 중복 방지를 위해 제외했다(로그 `EXIT:0`, 13/13 통과 확인).
- 관련 선행 모듈 `monta-timeline-gap-jump-ui-prep`은 배치 AB 기통합이라 제외했다.
- 개인 절대 경로 치환 대상 없음.
