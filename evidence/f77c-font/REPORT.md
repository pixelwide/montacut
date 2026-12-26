# F77-C MP4·모니터 자막 Noto Serif KR WYSIWYG (아스트라76)

- 기준: `a5fd6980823f43fbc7f5fe21e5c785fa0f2254f1` (독립 worktree `~/cb-work/f77c-font`)
- 수정: 단일 커밋 (push 금지, I77 통합 대상)
- 범위: 자막 폰트 해석 경로·앱 번들 바인딩·무음 대체 제거·편집/모니터/MP4 동일 래스터라이저 경로 확인

## 원인과 수정

1. **앱 번들에 한글 세리프 폰트가 바인딩되지 않음**
   - `scripts/package-mac-bundle.mjs`가 `Contents/Resources/dist/web`만 복사하고 `assets/fonts`를 복사하지 않았다.
   - Rust 리졸버는 exe/cwd 조상의 `assets/fonts`만 찾아, 저장소 밖 번들(예: 설치된 `.app`)에서는 Noto Serif KR을 찾지 못했다.
   - 수정: 번들에 `Contents/Resources/assets/fonts/**`를 복사하고 매니페스트에 폰트 목록을 기록한다.
   - 수정: 리졸버가 `assets/fonts`, `Resources/assets/fonts`, `Resources/dist/web/assets`, `dist/web/assets`를 exe/cwd 조상 기준으로 탐색한다(해시 붙은 웹 번들 폰트 `NotoSerifKR-Medium-DyCRPD4I.ttf`도 family 패턴으로 매칭).

2. **폰트 누락 시 무음 대체**
   - `resolve_subtitle_font_info_for_family`가 실패 시 `AppleSDGothicNeo`(산세리프)로 무음 대체했다.
   - `decoder.rs` 미리보기가 자막 래스터 오류를 `.ok()`로 삼켜 5x7 폴백 박스를 그렸다.
   - 수정: `resolve_font_family_required`/`try_resolve_subtitle_font_info_for_family`로 명시 family 누락을 오류로 반환한다.
   - 수정: 미리보기(`render_timeline_frame`)가 자막 래스터 오류를 그대로 반환한다. 폰트가 없으면 HTTP 500과 함께 family/탐색 경로를 명시한다.
   - 수정: `recipe.rs`의 `fonts` 메타데이터가 기본 산세리프가 아니라 각 자막 style의 실제 해석 폰트(`Noto Serif KR` + TTF SHA-256)를 기록한다.

3. **편집화면/모니터/MP4 일관성**
   - `WeddingBoard.svelte` 편집 미리보기는 고정 `Noto Serif KR` 500 굵기·무박스·중앙 정렬을 유지하고, 줄바꿈은 `pre-wrap`으로 실제 번인 줄바꿈과 일치하도록 했다.
   - 모니터(`/api/preview/frame.png`)와 MP4(`/api/render/local`)는 같은 `montacut_media::subtitle_png` 래스터라이저·같은 `wedding_subtitle_style`을 사용한다.

## 완료 증거

### 1) 재현 전후 프레임 (저장소 밖으로 복사한 번들, cwd에 `assets/fonts` 없음)
- before: `before/monitor-f240.png` — 기존 게시본 번들에서 폰트 미바인딩으로 Noto Serif KR이 아닌 폴백 오버레이(하단 5x7 박스)가 표시됨. (`before/monitor-f240-crop.png`)
- after: `after/monitor-f240.png` — 수정 번들에서 `우리, 결혼합니다`가 Noto Serif KR 세리프로 표시됨. (`after/monitor-f240-crop.png`)

### 2) 동일 타임코드 모니터 vs MP4 (frame 12)
- `after/monitor-f12.png` (모니터 프리뷰)
- `after/mp4-f12.png` (`/api/render/local` 24f SW bit-exact MP4에서 frame 12 디코드)
- 흰 자막 bbox: monitor `(784, 835)-(1134, 883)` 351×49, MP4 `(784, 835)-(1134, 883)` 351×49 — 동일.
- `after/monitor-f12-crop.png`, `after/mp4-f12-crop.png` 동일 crop.

### 3) 폰트 경로·해시·번들 바인딩
- Rust 테스트 출력: `checks/rust-lib-test.txt`
  - `F77C_FONT_EVIDENCE id=Noto Serif KR path=/Users/gudossi/cb-work/f77c-font/assets/fonts/NotoSerifKR-Medium.ttf sha256=acc4e1e15e538578bc35391941970b741a2c29b8388e658fb99dcdca89e58085 box=(804,835,312,67)`
- 번들 매니페스트: `after/package-manifest.json`
  - `Contents/Resources/assets/fonts/NotoSerifKR-Medium.ttf` SHA-256 `acc4e1e...58085` (UI 웹 번들 `dist/web/assets/NotoSerifKR-Medium-DyCRPD4I.ttf`와 동일 해시)
- 렌더 레시피: `after/recipe.json` — `fonts: [{"font_id":"Noto Serif KR","sha256":"acc4e1e..."}]`

### 4) 폰트 누락 시 명시 오류
- 번들에서 `Resources/assets/fonts`와 웹 번들 `*.ttf`를 제거한 뒤 프리뷰 요청: HTTP 500
- 본문: `after/missing-font-error.txt`
  - `required wedding serif font 'Noto Serif KR' was not found; searched: ... Install the OFL font files NotoSerifKR-Medium.ttf or CormorantGaramond-Medium.ttf, or set MONTACUT_FONT_DIR.`

### 5) 국소 검사
- Rust `montacut-media --lib`: 40 passed / 0 failed (`checks/rust-lib-test.txt`)
- Rust `codec_and_font_profile`: 9 passed / 0 failed (`checks/rust-codec-test.txt`)
- Rust desktop `wedding_subtitle`: 2 passed / 0 failed (`checks/rust-desktop-test.txt`)
- `npm run build:web`: PASS (`checks/build-web.txt`)
- `npm run check` (svelte-check): 0 errors (`checks/check.txt`)
- `npx vitest run`: 180 passed / 0 failed (`checks/vitest.txt`)
- `node --test tests/**/*.test.mjs tests/**/*.test.js`: 7010 passed / 0 failed (`checks/node-tests.txt`)
