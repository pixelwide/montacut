# 미디어 영역 탭·텍스트 클립 (2026-12-25)

## 개요
- 좌측 상단 미디어 영역(`MediaBin.svelte`)을 **미디어 / 텍스트** 탭으로 전환한다.
- 텍스트 탭은 6종 프리셋(`big_title`, `title`, `subtitle`, `lyric`, `lower_third`, `caption`)을 제공하며, 클릭 시 현재 재생헤드 위치에 텍스트 클립(자막 트랙 항목)을 추가한다.
- 텍스트 클립 스타일은 `JsonSubtitle.style`(IR `Subtitle.style`, 선택 필드)에 저장되며 내용·폰트·크기·색상·위치·배경·외곽선을 인스펙터에서 편집할 수 있다.
- 미리보기(`/api/preview/frame.png`)와 MP4 출력(`/api/render/local`)은 동일한 `montacut_media::subtitle_png` 스타일 래스터라이저를 사용한다.

## 순수 모듈
`src/modules/monta-media-tabs-text.mjs`
- `TEXT_CLIP_PRESETS`, `TEXT_CLIP_FONT_OPTIONS`, `TEXT_CLIP_POSITION_OPTIONS`
- `normalizeTextClipStyle()` (camelCase/snake_case 입력 모두 지원)
- `buildAddTextClipCommand()` → `AddSubtitle`
- `buildUpdateTextClipCommand()` → `UpdateSubtitle` (`new_style` 포함)
- `buildTextClipRecipeCall()` → `POST /api/text-clips/recipe`
- `normalizeTextClipRecipe()`

## AI/API·레시피
1. **세션 명령 API** `POST /api/session/edit`
   - 추가: `{ "AddSubtitle": { "subtitle": { "subtitle_id": "...", "track_id": "trk_sub", "tl_range": {...}, "text": "...", "language": "ko", "font_sha256": null, "style": { ... } } } }`
   - 수정: `{ "UpdateSubtitle": { "subtitle_id": "...", "new_tl_range": {...}, "new_text": "...", "new_style": { ... } } }`
2. **텍스트 전용 레시피 API** `POST /api/text-clips/recipe`
   ```json
   {
     "textClips": [
       {
         "subtitleId": "sub_optional_existing_id",
         "text": "레시피 텍스트",
         "startFrame": 0,
         "endFrame": 45,
         "preset": "title",
         "style": { "color": "#ffcc00", "fontSizePx": 64, "position": "top_center" }
       }
     ]
   }
   ```
   - `subtitleId`가 기존 항목과 일치하면 수정, 없으면 추가한다. 스타일은 부분 입력 시 기본값으로 정규화된다.
3. **자동편집 레시피** `POST /api/autoedit/recipe` 및 MCP `montacut.auto_edit`
   - 기존 레시피에 선택 필드 `textClips: [...]`를 추가할 수 있다. 응답에는 `textClips` 배치 결과가 포함된다.

## 테스트
- `tests/monta-media-tabs-text.test.mjs`: 프리셋·정규화·명령·레시피·UI 배선
- `src/lib/ir/textClipStyle.test.ts`: IR 스타일 직렬화(무스타일 자막은 `style` 생략)
- `engine/crates/montacut-media/src/subtitle_png.rs`: 스타일 폰트·색상·위치 렌더 단위 테스트
- `evidence/media-tabs-text/verify.mjs`: 전후 캡처·미리보기/MP4 스타일 반영·API 레시피 실앱 검증
