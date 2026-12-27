# 몬타컷 N85 D84 실 Neon 반려 중요 4건 수정 보고

- 수행 시각: 2026-12-27 08:35 ~ 10:05 KST (상한 90분)
- 작업 위치: `$HOME/cb-work/monta-neon-n85-d84-ui` (독립 worktree, main 병합 없음)
- 브랜치: `fix/monta-neon-n85-d84-ui`
- 기준 main: `7f045f71fd4f2fbd46925fa221ca9ce1fc4b8feb`
- 최종 커밋: **HEAD (단일 커밋, base `7f045f71`, 작성자 `pixelwide <16252344+pixelwide@users.noreply.github.com>`)**
  - 제품 코드 커밋: `cf045430fcd9fd3ee021203660adf48d965b32b7` (증거·보고서 번들 갱신은 동일 제품 코드로 amend; `evidence/d84-ui-fixes/report.json`의 `sourceCommit`은 제품 코드 커밋 `cf045430…`, `sourceCommitNote`에 amend 경위 명시)
- 빌드 산출물: `desktop/target/release/montacut_desktop` SHA-256 `844c1f75dc376de2b91d489cf7fd0fcb5d5a976a4927f69261e6c0ff3ad4f54e`, `dist/web/index.html` 재빌드 포함.
- **결과: 실 Neon 반려 중요 4건 전부 해소 · 실제 앱 캡처/프레임 대조 17/17 PASS · 전수 테스트 통과 · Sol PASS(치명0/중요0/경미1=증거 커밋 표기) · Luna 치명0/중요0/경미1 + 실 Neon 재판정 대기.**

## 1. 차단 4건 해소 증거 (실제 앱 캡처 + 프레임 대조)

증거 생성 스크립트: `acceptance/verify-d84-ui-fixes.mjs` (실제 D84 웨딩 소재·프로젝트, headless 앱 + 실제 UI 클릭/입력 + 저장·서버 재시작·재개).
증거 번들: `evidence/d84-ui-fixes/` (`report.json` 17/17 PASS, 캡처 PNG, 프리뷰/MP4 프레임 PNG, 타이틀 오버레이 PNG).

| 차단 | 해소 내용 | 실측 증거 / 캡처 |
|---|---|---|
| 1. 프리뷰 타이틀 고딕 vs MP4 명조 불일치 | 프리뷰 오버레이·미리보기 프레임·MP4 모두 동일 Rust `render_title_plate_frame_rgba` 경로와 절대 경로 번들 `Noto Serif KR`(`NotoSerifKR-Medium.ttf`)을 사용. 프리뷰 오버레이를 베이스 프리뷰와 같은 960×540으로 결정적 box downscale해 브라우저 3.68배 축소로 명조 획이 뭉개지던 문제 해소. | `evidence/d84-ui-fixes/02-preview-vs-mp4-title-crop.png`(좌=프리뷰 프레임, 우=MP4 프레임), `02b-app-preview-title-zoom.png`(앱 캡처 확대). 024프레임 프리뷰↔MP4 사이드카 **RGBA SHA-256 `1790a9af…5fca` 정확 일치**, **DrawList `828b3dc5…d192` 정확 일치**, 프레임 SSIM 전체 `0.906755`·타이틀 영역 `0.951287`(H.264 veryfast 압축 손실 포함). 폰트 id `Noto Serif KR`, 절대경로 true, 파일 SHA-256 `acc4e1e1…8085` 일치. |
| 2. 세이프존 가이드(93/90%)·비주얼라이저가 16:9 경계 이탈 + MP4 미포함 구분 부재 | `.preview-layers`를 stage contain-fit 16:9 실제 영상 사각형으로 정확히 계산·클리핑(`overflow:hidden`). 가이드·비주얼라이저·타이틀 오버레이 모두 동일 사각형에만 표시. 가이드에 `가이드 · 프리뷰 전용` 배지(`data-preview-only=true`), 비주얼라이저에 `미리보기 전용`/`출력 포함` 배지(타임라인 투명 webm 클립 활성 여부) 표시. | `evidence/d84-ui-fixes/01-preview-title-guides-visualizer.png`. DOM 실측: 영상 콘텐츠 `(683,166,524,295)`, 가이드 오버레이·비주얼라이저 캔버스·타이틀 오버레이 모두 `(683,166,524,295)`로 경계 일치, 액션 93%/자막 90% 사각형 전부 콘텐츠 내부, 배지 `가이드 · 프리뷰 전용` / `미리보기 전용`(data-included=false). |
| 3. 타이틀이 신랑·신부 얼굴 가림 + 대비 보호 부재 + 구분자 `·` 행말 고아 | 기본 위치를 하단 3분의 1(`y=0.66`, 위치 프리셋 `lower`)로 변경. 공유 렌더러에 반투명 검정 라운드 스크림(기본 alpha 160, padding 18px, radius 16px)을 추가해 밝은 배경에서도 가독성 확보. UI가 실제 미리보기 프레임 픽셀에 스크림을 합성한 **최악 대비를 실측**해 `배경 대비 6.4:1 통과`로 표시(가정값 아님). 한글 줄바꿈에서 신랑/신부가 다른 행으로 나뉠 때 `·`를 행 끝/행 첫에 남기지 않도록 Rust·JS 동일 수정. | `evidence/d84-ui-fixes/01-preview-title-guides-visualizer.png`, `02b-app-preview-title-zoom.png`. 타이틀 박스 `(359,562,1201,302)`, 얼굴 밴드(y 100~530)와 겹침 0px·하단 여유 32px. 스크림 RGBA 픽셀 검출(오버레이 PNG 직접 디코딩), 024 프레임 90,751표본 독립 재계산 **최악 6.39:1·평균 15.06:1**, DOM 배지 `배경 대비 6.4:1 통과`. 줄바꿈 결과 `["가나다라마바사아자차카타파하 김민준","아주길고긴이름을가진신부님","2027-05-22"]` — `·` 고아 0. 세이프존 15% 통과. |
| 4. 타임라인 타이틀 트랙/구간 미표시, 재개 복원 확인 불가 | 타임라인에 `타이틀` 트랙 행과 활성 타이틀 구간(`startFrame..startFrame+durationFrames`, 이름·구간 라벨)을 표시. 타이틀 스토어가 서버 재시작 후 사이드카에서 복원되면 구간이 즉시 재표시되고, 구간 클릭으로 타이틀 패널·실시간 프리뷰 복원. | `evidence/d84-ui-fixes/01-preview-title-guides-visualizer.png`(저장 전 타이틀 트랙 `tp_566e0ea1650f`, 0–150f, active=true), `03-resumed-title-timeline.png`(서버 재시작·재개 후 동일 구간 표시), `03b-resumed-title-open.png`(재개 후 구간 클릭 → 타이틀 패널·오버레이 Noto Serif KR·F:00024). 재개 전후 프로젝트 `stateHash` `sha256:c64f192b…c260` 동일, 타이틀 필드·위치 0.66·스크림 160·layerEnabled=true 복원. |

## 2. 전수 테스트 / 검증

| 항목 | 결과 | 근거 |
|---|---|---|
| 실제 앱 4건 증거 | **17/17 PASS** | `evidence/d84-ui-fixes/report.json`, `/tmp/verify-d84-fixes.log` (작업 폴더 `evidence/d84-ui-fixes/`) |
| npm test (vitest+node, gate:selfcheck 포함) | **7021/7021 PASS** | `npm-test.log` |
| npm run test:scripts | **6795/6795 PASS** | `npm-test-scripts.log` |
| npm run check | **0 errors** (경고 20) | `npm-check.log` |
| Rust montacut-media 전체 | **PASS** | `cargo-test-media.log` (`MONTACUT_U05_CACHE=/tmp/u05cache`, ffmpeg PATH 포함) |
| Rust desktop 전체 | **PASS** (unit 165 + integration) | `cargo-test-desktop.log` (`--locked`, `desktop/Cargo.lock` 보호 해시 유지) |
| 민감정보 | 변경 코드·증거·보고서에서 이메일/전화/토큰/`/Users/gudossi` 경로 0건 | grep 스캔 |

참고: `desktop/Cargo.lock`은 변경하지 않았고(`--locked`), `scripts/fix-waveform-import/waveform-evidence.json` 같은 테스트 부산물은 제거했다.

## 3. GPT 분리 검수 (GLM 미사용)

- **Luna(`gpt-6-luna`, read-only)**: `gpt-luna-last.txt` / `gpt-luna.jsonl`
  - 판정: `CHANGES_NEEDED — 치명 0 / 중요 0 / 경미 1` (중요 0은 실 Neon 재판정 대기 외 없음; 실 Neon은 맥1 게이트).
  - 코드·캡처에서 4건 해소, 프리뷰=MP4 서체·렌더, 16:9 경계, 대비·구분자, 타임라인·재개 복원 확인. 경미 1은 `report.json`의 `sourceCommit` 표기(제품 코드 커밋 `cf045430` vs 증거 amend 커밋) — `sourceCommitNote`로 경위 명시.
- **Sol(`gpt-6.2-sol`, read-only)**: `gpt-sol-last.txt` / `gpt-sol.jsonl`
  - **PASS — 미해결 치명 0 / 중요 0 / 경미 1, push 및 맥1 실 Neon 재판정 진행 적격.**
  - Sol 1차 지적(대비 표시가 실제 합성 배경 미측정) 반영 후 재검수: 스크림 alpha 160 + 실제 프레임 90,751표본 독립 재계산 최악 **6.39:1**·평균 **15.06:1**이 DOM `배경 대비 6.4:1 통과`와 일치, 프리뷰/MP4 RGBA·DrawList 해시 일치, 16:9 클리핑, 얼굴 비차폐, 저장·재개 상태 해시 일치, 전수 테스트·범위·민감정보 0 확인.
  - Sol은 실 Neon PASS를 대신하지 않으므로 **최종 인수 4/15는 맥1 실 Neon 재판정 PASS 후 별도 확정**이며, main 병합은 별도.

## 4. Git·산출물

- 단일 커밋 HEAD (base main `7f045f71…`, 작성자 pixelwide; 제품 코드 커밋 `cf045430…`). main 병합·push 없음(독립 브랜치).
- 증거: `evidence/d84-ui-fixes/{report.json,01-preview-title-guides-visualizer.png,02-preview-vs-mp4-title-crop.png,02b-app-preview-title-zoom.png,03-resumed-title-timeline.png,03b-resumed-title-open.png,preview-frame-024.png,mp4-frame-024.png,base-frame-024.png,preview-overlay-1920x1080.png,preview-overlay-960x540.png}`
- 스크립트: `acceptance/verify-d84-ui-fixes.mjs`
- 로그/검수 번들(작업 폴더): `npm-test.log`, `npm-test-scripts.log`, `npm-check.log`, `cargo-test-media.log`, `cargo-test-desktop.log`, `GPT-LUNA-PROMPT.md`, `gpt-luna-last.txt`, `gpt-luna.jsonl`, `GPT-SOL-PROMPT.md`, `gpt-sol-last.txt`, `gpt-sol.jsonl`, `/tmp/verify-d84-fixes.log`.
- 변경 파일: `engine/crates/montacut-media/src/title_plate.rs`(기본 위치·스크림 렌더·구분자 고아 제거·검증), `desktop/src/title_plate_host.rs`(프리뷰 해상도 다운스케일), `src/components/editor/ViewerPanel.svelte`(16:9 콘텐츠 클리핑·프리뷰 전용/출력 포함 배지·실제 대비 실측), `src/components/editor/TimelineDom.svelte`(타이틀 트랙/구간), `src/components/editor/TitlePlateInspector.svelte`(실측 대비 배지), `src/lib/editor/titlePlateStore.svelte.ts`, `src/modules/montacut-titleplate.mjs`, `tests/montacut-titleplate.test.mjs`.
- 경미 5건은 차단 해소 과정에서 닿은 범위만 처리(신규 모듈·PT02·화면분할·hold7 해제 없음).

## 5. 남은 조치

1. 맥1 실 Neon 재판정: HEAD(제품 코드 `cf045430…`)와 캡처 세트로 D84/PT01 실 Neon PASS 확보.
2. 실 Neon PASS + Sol 최종 확정 후 main 병합 별도 판단(현재 main 병합 없음).
