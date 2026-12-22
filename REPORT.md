# 몬타컷 타임라인 선택 메뉴 출현 시 레이아웃 변동 수정 보고서 (2026-12-22, 맥2)

- 작업: 맥2 전용 / 브랜치 `fix/monta-timeline-toolbar-shift` / 기준 main `dcb23a59b6a2f615da6cc14e8613ad5c18eb9a27` (main 직접 수정·push 없음)
- 작업 위치: `~/cb-work/monta-timeline-toolbar-shift` / 테스트 소재: `~/cb-work/mv-test-media/`만 사용
- 산출물: `src/components/editor/TimelineDom.svelte`, `tests/timeline-toolbar-shift.test.mjs`, `REPORT.md`
- 증거(작업 폴더): `evidence/layout-baseline.json`, `evidence/layout-fixed.json`, `evidence/baseline-*.png`, `evidence/fixed-*.png`, `evidence/setup_project.mjs`, `evidence/probe_layout.mjs`

## 1. 재현 (선택 전후 DOM 좌표·스크린샷)

원인: 타임라인 상단의 구간 선택 툴바(`range-bar`)와 안내문(`range-hint`)이 조건부로 서로 교체되는데, 두 요소의 높이가 달랐다(안내문 20px, 선택 툴바 40px, 좁은 폭에서는 줄바꿈으로 70px). 선택 시 툴바가 나타나면 아래 `tl-viewport`가 밀려 내려가고 높이가 줄었으며, 해제 시 다시 올라왔다.

실제 미디어(24fps·159f 프로젝트, `clp_real_video`/`clp_real_audio`)를 headless 데스크톱 호스트 + Chrome CDP로 열어 눈금자 드래그 선택/빈 영역 클릭 해제를 반복 측정했다.

| 시나리오 | 선택 전 viewport (y / h) | 선택 후 viewport (y / h) | 변화 |
|---|---|---|---|
| 데스크톱 1480×920 (기준) | 416.88 / 303.13 | 436.88 / 283.13 | y **+20**, h **−20** |
| 데스크톱 선택→해제 (기준) | 436.88 / 283.13 | 416.88 / 303.13 | y **−20**, h **+20** |
| 좁은 폭 1024×768 (기준) | 438.95 / 329.05 | 488.95 / 279.05 | y **+50**, h **−50** (툴바 2줄 70px) |

증거: `evidence/layout-baseline.json`, `evidence/baseline-initial.png`, `evidence/baseline-selected.png`, `evidence/baseline-narrow-selected.png`

## 2. 수정 (고정 높이 영역 예약 + 툴바 줄바꿈 제거)

- `TimelineDom.svelte`: `range-bar`/`range-hint` 조건부 교체를 항상 렌더되는 `.range-slot`(고정 높이 40px, `min/max-height` 동일, `overflow: hidden`) 안에 넣어 선택 여부와 무관하게 영역을 상시 예약했다.
- `.range-bar`: `flex-wrap: nowrap`, `height: 100%`, `overflow-x: auto`(숨김 스크롤바)로 좁은 폭에서도 줄바꿈 없이 고정 높이를 유지한다. 선택 해제 시 `.range-hint`도 `height: 100%`, `white-space: nowrap`, 말줄임으로 같은 높이를 차지한다.
- 선택/해제뿐 아니라 클립 클릭·Esc 해제·구간 분할 후에도 동일 슬롯 높이가 유지되어 타임라인 y좌표·높이 변동이 0이다.

## 3. 수정 후 검증 (레이아웃 불변 + 기존 조작 회귀)

`evidence/layout-fixed.json` (동일 프로브 재실행):

| 시나리오 | 선택 전 viewport (y / h) | 선택 후 viewport (y / h) | 변화 |
|---|---|---|---|
| 데스크톱 1480×920 | 436.88 / 283.13 | 436.88 / 283.13 | y **0**, h **0** |
| 데스크톱 선택→해제 | 436.88 / 283.13 | 436.88 / 283.13 | y **0**, h **0** |
| 데스크톱 클립 클릭 | 436.88 / 283.13 | 436.88 / 283.13 | y **0**, h **0** |
| 데스크톱 Esc 해제 | 436.88 / 283.13 | 436.88 / 283.13 | y **0**, h **0** |
| 좁은 폭 1024×768 선택/해제 | 458.95 / 309.05 | 458.95 / 309.05 | y **0**, h **0** |

같은 실행에서 기존 조작 회귀도 확인(PASS):
- 눈금자 클릭 seek: 60f (`aria-valuenow=60`)
- 클립 클릭: 선택(`aria-pressed=true`) + 클릭 지점 seek 20f
- 빈 트랙 클릭: 구간 선택 해제 + 클릭 지점 seek 159f
- 구간 선택 후 툴바 `분할`: rev 0→4, 클립 2→6
- 선택/해제/분할/클립 클릭 전 구간 `tl-viewport` y·h 변화 0

증거: `evidence/layout-fixed.json`, `evidence/fixed-initial.png`, `evidence/fixed-selected.png`, `evidence/fixed-narrow-selected.png`

## 4. 테스트·게이트

- `npm run check`: **0 errors**, 10 warnings (기존 3파일 경고)
- `npx vitest run src`: **148 passed / 0 failed** (23파일, 신규 테스트 포함)
  - `/Volumes/HDD1` 만패(32Mi)로 IR 라운드트립 1건이 먼저 실패했으나, 로컬 `CARGO_TARGET_DIR` + `/Volumes/montacut-vol` 런타임 캐시로 재실행 **148/148 PASS**
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"` (`MONTACUT_DESKTOP_BIN` 지정): **13,414 passed / 0 failed**
- `cargo test --manifest-path desktop/Cargo.toml --release --locked --offline`: **57 passed / 0 failed** (lib 40 + platform 7 + range_host 3 + u12 7)
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 0 failed 확인, `htp_46cuts_readonly`는 330초 상한 내 미완료되어 단독 재실행 **1 passed (191.77s)**
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**
- 디스크 게이트: 착수 시 `/System/Volumes/Data` 여유 **31Gi** (≥6Gi), 종료 시 **32Gi** (≥6Gi)
- 커밋: `pixelwide` 명의로 `fix/monta-timeline-toolbar-shift` 브랜치에 커밋 (main 미변경)
