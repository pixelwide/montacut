# Montacut W3 — 무드 LUT · 타이포 가드레일 (웨딩 M1 레시피 연결)

W2 M1 레시피 위에 웨딩 컷의 색감·타이포·자막 가드레일을 연결한다.

## 1. 그레이딩 3단 고정 블록 (효과 스택 최상단)

- 고정 순서: `lookLut` → `skinGuard` → `filmTexture` (효과 스택 최상단 4개 레이어로 삽입)
- Look LUT: `luts/montacut_m1_editorial_classic_33.cube` (33×33×33 `.cube`), Mix 자석 틱 `70%`(컬러 컷 기본) / `100%`(흑백 컷 기본)
- 피부톤 가드: 기본 ON, `표준` / `강함`
- 필름 질감: 그레인·비네트 분리 레이어, `Off` / `Subtle` / `Editorial`, `baked: false` (질감 베이킹 금지)
- 미리보기 CSS 필터와 출력 ffmpeg 필터는 동일한 effective 파라미터/서명에서 생성된다 (`buildWeddingGradePlan().match === true`).

## 2. 타이포 · 자막 가드레일

- 무드 추천 페어 고정 핀: M1/M2 `Noto Serif KR` + `Cormorant`, 나머지 폰트는 접힌 아코디언 (`accordionOpen: false`).
- 자막 편집 시 15% 세이프존(1920×1080 기준 1344×756) 가이드 자동 점등.
- 자막 절제 카운터: 7~9 권장, 10회 이상 앰버 경고.
- 검정 자막바 프리셋·토글 차단 (`subtitleBar.blackBar: false`, `toggleAllowed: false`, `blocked: true`).
- 타임라인 투영(W68): 웨딩 자막 목록은 `add_subtitle`/`remove_subtitle`/`clear_subtitles`와 `/api/wedding/state` 로드 시 `project.timeline.subtitles` 자막 트랙으로 동기화되어 최종 MP4에 번인된다. 단일 자막은 해당 슬롯 프레임 구간에 배치하고, 같은 슬롯에 여러 자막이 있으면 가독성을 위해 슬롯 시작을 앵커로 4초 표시+0.5초 간격으로 메인 타임라인 끝(뒤 리더 72f 전)까지 후속 구간에 순차 배치한다.

## 3. 금지 기본값 차단

- 핑크/골드 그라데이션 없음, 하트 아이콘 없음, 캘리그라피 기본 노출 없음, 원클릭 자동편집 버튼 없음.

## 4. 상태·호스트·화면

- 순수 코어: `src/modules/montacut-wedding-w3.mjs` (재수출: `src/modules/montacut-wedding.mjs`)
- 호스트: `desktop/src/wedding_host.rs` — W3 action 및 `wedding_state.json` 원자적 저장/복원
- 화면: `src/components/editor/WeddingBoard.svelte` (그레이딩 블록·비교 캡처·타이포·세이프존·자막 카운터·타임라인 스트립), `src/components/editor/EditorShell.svelte` (선택 클립 효과 스택 적용·세이프존 가이드 연결)
- 미리보기/출력 호환: `desktop/src/decoder.rs`, `engine/crates/montacut-media/src/effect_render.rs`, `src/modules/effect-stack.mjs`

지원 action: `set_look_lut`, `set_lut_mix`, `set_skin_guard`, `set_film_texture`, `apply_grade`, `set_subtitle_editing`, `add_subtitle`, `remove_subtitle`, `clear_subtitles`, `set_font_accordion`, `set_font_pair`.

## 5. 검증

- JS 단위 테스트: `tests/montacut-wedding-w3.test.mjs`, `tests/montacut-wedding.test.mjs`
- Rust 단위 테스트: `desktop/src/wedding_host.rs` (`cargo test --locked --lib wedding_host`)
- 실앱 증거: `evidence/wedding-w3/verify.mjs`, `verify.json`, `C06-color-mix70-before-after.png`, `C07-bw-mix100-before-after.png`, `C08-safe-zone-subtitle-counter.png`, `C09-resumed-w3.png`, `persisted/`
