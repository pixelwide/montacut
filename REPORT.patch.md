# OG Santa 병렬 레인 — 패치 분리 구조 개선 (`og/patch`)

기준: `main` `33098ba` (fix: persist view-only playhead changes and assert offscreen thumb test)
브랜치: `og/patch` — **push·main 병합 안 함**(레인 규칙).
지시: 사장님 2026-12-24 08:39 KST "그 구조를 배워서 개선하자. 패치 분리구조 좋아" / 참고 키트 Concat V 토글(업스트림 1~3줄 호출, 판정 로직 전용 모듈, 릴리스마다 패치 스택 재적용).

## 1. 구조 점검 결과 (편집 전)

| 코어 파일 | 기능 로직이 섞인 부분 | 줄 수 | 판정 |
| --- | --- | --- | --- |
| `src/components/editor/ViewerPanel.svelte` | 미리보기 프레임 커버리지 판정 2블록(`previewUrlFrame`, `previewFrameHasVisual`) + gap 표시 삼항 + 트랙 종류 리터럴 2회 | 859 | **분리 대상** |
| `desktop/src/track_host.rs` | 트랙 mute/solo·출력 상태 판정이 이미 일반 host 함수(`execute_track_control`, `track_output_state`)로 분리됨 | 223 | 유지(이미 분리 구조) |
| `engine/crates/montacut-media/src/recipe.rs` | `clip_has_export_audio`가 이미 1줄 판정 함수(주석 포함) | 1148 | 유지(이미 분리 구조) |
| `src/lib/editor/u10Review.ts` | 리뷰/후보 오버레이 판정은 이미 전용 필터·1줄 판정 | 640 | 유지 |

→ 이번 배치에서는 **ViewerPanel.svelte의 미리보기 프레임 판정**을 전용 모듈로 분리했다.

## 2. 구현

- 신규 모듈: `src/modules/preview-visual-frame.mjs` (순수 ESM, DOM·I/O·플랫폼 API 없음)
  - 상수: `PREVIEW_VISUAL_FRAME_VERSION`, `PREVIEW_VISUAL_TRACK_KINDS`, `PREVIEW_VISUAL_TRACK_KINDS_IR`, `PREVIEW_TEXT_TRACK_KINDS`, `PREVIEW_VISUAL_GAP_REASON`
  - 함수: `isPreviewVisualTrackKind`, `visualTrackIds`, `subtitleTrackIds`, `projectHasPreviewVisualAtFrame`, `projectHasPreviewContentAtFrame`, `resolvePreviewUrlFrame`, `describePreviewGap`
  - 동작은 분리 전 호스트 인라인 로직과 동일하다(비활성 클립 제외, 비주얼 트랙만 커버리지, 드래그 초안 프레임이 빈 구간이면 플레이헤드 유지, `status=ready && hasFrame && !visual` → `'gap'`).
  - 자막(`subtitle`) 트랙은 비주얼 프레임 판정과 초안 프레임 유지 판정 모두에서 제외한다(자막만 있는 프레임은 커버가 아니며, 플레이헤드로 되돌리는 추출 전 동작을 유지한다. 2026-12-24 사전검수 수정).
- 호스트: `src/components/editor/ViewerPanel.svelte`에는 import 1줄 + 호출 3줄만 남았다(+21 / -34, 인라인 판정 블록·중복 트랙 필터 삭제).
- 노출: `src/index.mjs`에 `previewVisualFrame` 네임스페이스 1줄, `tests/index.test.mjs`의 `namespaces` 목록에 `previewVisualFrame` 등록.
- 규칙 문서: `docs/PATCH-SPLIT-STRUCTURE.md`(세 계층, 새 기능 단위 추가 6단계, 코어 변경 최소화 체크리스트, `patch-split:` 커밋 접두사) + `docs/modules/preview-visual-frame.md`(파일 구성·호출 지점 표·판정 규칙·한계) + `docs/architecture.md`에 패치 분리 절 1개 추가.
- 회귀 테스트: `tests/preview-visual-frame.test.mjs` 12개(규칙·경계값·이전 동작·**호스트 위임 테스트**: 호스트에 `t.kind === 'video_primary'`·`visualTrackIds`가 남지 않음을 검증).
- 기존 계약 테스트 1건만 호출 형태에 맞춰 갱신: `tests/preview-integrated-default.test.mjs`의 `const previewUrlFrame = $derived.by` / `return covered ? ...` 정규식을 `$derived(resolvePreviewUrlFrame({ ... }))` 호출 검증으로 교체(같은 동작 보장 목적).

## 3. 분리 전후 파일별 변경 줄 수

| 파일 | 전 | 후 | 증감 |
| --- | --- | --- | --- |
| `src/components/editor/ViewerPanel.svelte` | 859 | 846 | **+21 / -34** (판정 블록 29줄 삭제, 호출·import 21줄) |
| `src/modules/preview-visual-frame.mjs` | 없음 | 121 | 신규(순수 판정 모듈) |
| `tests/preview-visual-frame.test.mjs` | 없음 | 140 | 신규(위임 테스트 포함) |
| `docs/modules/preview-visual-frame.md` | 없음 | 59 | 신규(계약·호출 지점 표) |
| `docs/PATCH-SPLIT-STRUCTURE.md` | 없음 | 47 | 신규(패치 분리 규칙) |
| `docs/architecture.md` | 24 | 29 | +5(패치 분리 절 1개) |
| `src/index.mjs` | 333 | 336 | +3(주석·네임스페이스 export) |
| `tests/index.test.mjs` | 2033 | 2034 | +1(`previewVisualFrame` 등록) |
| `tests/preview-integrated-default.test.mjs` | 55 | 55 | +4 / -2(인라인 판정 정규식 → 호출 형태 검증) |

호스트(코어) 변경은 `ViewerPanel.svelte` 1개 파일, **호출·import 21줄**뿐이며 추가한 판정 분기·보조 함수는 0개다.

## 4. 테스트 (관련 범위)

전수 테스트 대신 변경 영향 범위만 실행했다(레인 규칙: 관련 테스트 위주 + 범위 명시).

| 명령 | 결과 |
| --- | --- |
| `node --test tests/preview-visual-frame.test.mjs` | **10 pass / 0 fail** |
| `node --test tests/preview-visual-frame.test.mjs tests/index.test.mjs` | **253 pass / 0 fail** (모듈 surface 10 + 네임스페이스 목록 243) |
| `node --test tests/playhead-preview-control.test.mjs tests/preview-integrated-default.test.mjs tests/monta-timeline-bottom-seek-gap-razor.test.mjs tests/ui-ux-design.test.mjs tests/luna-screen-fix.test.mjs tests/p13-language-integrate-neon.test.mjs tests/preview-visual-frame.test.mjs` | **76 pass / 0 fail** (ViewerPanel을 읽거나 미리보기를 계약으로 검증하는 테스트 전부) |
| `node --test tests/empty-project-import-cta.test.mjs tests/recent-project-recovery-banner.test.mjs` | **59 pass / 0 fail** (`src/modules`·`src/components` 디렉토리 전수 스캔 테스트 2건) |
| `npm run check` | **실행 불가** — 이 워크트리에 `node_modules`가 없다(`svelte-check: not found`). 의존성 설치(`npm ci`)는 lock/디스크 영향 때문에 레인 규칙상 하지 않았고, `svelte-check`가 볼 판정 로직 이동은 호스트 위임 테스트로 검증했다. |
| `npm test`, `node --test "tests/**/*.test.mjs"`, desktop/engine cargo test | **미실행**(레인 규칙: 무거운 전수 테스트는 관련 테스트 위주. 변경 파일이 `ViewerPanel.svelte` + 신규 `.mjs` 1개뿐이라 위 범위가 영향 전부다) |

- 민감정보 검사: 새로 추가한 `.mjs`·`.md`·테스트에서 이메일·토큰·비밀번호·인증정보·홈 절대경로 0건.
- MV 원본 수정 없음: 이 작업은 저장소 내부 파일만 수정했고 외부 MV/미디어 저장소를 읽거나 쓰지 않았다.
- 의존성 설치·빌드 산출물 없음(`dist/`, `node_modules/` 미생성).

## 5. 다른 병렬 단위와 겹칠 수 있는 파일

| 파일 | 겹침 |
| --- | --- |
| `src/components/editor/ViewerPanel.svelte` | **주의** — 미리보기/플레이백 UI 병렬 단위와 같은 파일을 다룰 수 있다. 이번 변경은 판정 블록 2개 + gap 삼항만 호출로 치환한 국소 변경이며 레이어 스왑·retry·토글 UI는 미변경 |
| `src/index.mjs`, `tests/index.test.mjs` | 모든 신규 모듈 병렬 단위가 1줄씩 추가하는 파일 — 병합 시 충돌 가능(파일 끝 1줄 추가 형태로 최소화) |
| `docs/architecture.md` | 절 1개 추가(다른 단위가 절을 이어 붙이면 문맥 충돌 가능) |
| `tests/preview-integrated-default.test.mjs` | 미리보기 관련 단위가 같은 정규식을 수정할 수 있음(호출 형태로만 갱신) |
| `REPORT.md` / `REPORT.patch.md` | 이 레인은 `REPORT.md`를 덮어쓰지 않고 `REPORT.patch.md`로 남겼다(병렬 레인 보고서 병합 충돌 회피). 최종 병합 시 `REPORT.md`에 이 내용을 합쳐야 한다 |

그 외(`desktop/`, `engine/`, `src/lib/editor/`, `TimelineDom.svelte`, `EditorShell.svelte`, `InspectorPanel.svelte`)는 **건드리지 않았다**.

## 6. 커밋

브랜치 `og/patch`, 커밋 메시지 `patch-split: extract preview visual frame resolution into its own module`. push·main 병합 없음.
