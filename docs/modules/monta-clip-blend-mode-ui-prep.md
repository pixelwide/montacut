# INTEGRATION — monta-clip-blend-mode-ui-prep.mjs

DOM/프레임워크 의존 없는 순수 ESM 모듈. UI·미리보기·AI API/레시피가 같은 연산을 사용한다.

## 연결 지점

1. **인스펙터 드롭다운 / 미리보기 라벨**
   - 선택지: `BLEND_MODES` + `getBlendModeInfo(mode)` (`label`, `previewLabel`, `css`).
   - 미리보기 레이어에 `info.css`를 `mix-blend-mode` 힌트로 전달(문자열만 노출, DOM 의존 없음).
   - 입력값은 `normalizeBlendMode(raw)`로 안전화, 저장 전 `validateBlendMode(mode)`.
2. **단축 순환**
   - `nextBlendMode` / `prevBlendMode` / `cycleBlendMode(mode, step)` (정수 step, 순환 랩어라운드).
   - 플랫폼 단축키 표시는 `getCycleShortcut(step, platform)` 한 곳에서만 처리. 맥 기준 `PLATFORM_SHORTCUTS.mac`(`Option+B` / `Option+Shift+B`), 타 플랫폼은 `other`로 교체.
3. **트랙 기본값 상속 / 클립 덮어쓰기**
   - 상태 형태: `{ track: { blendMode }, clips: { [clipId]: blendMode } }` (`clips`에는 덮어쓴 클립만 존재).
   - `createBlendState()`, `setTrackBlendMode(state, mode)`, `setClipBlendMode(state, clipId, mode|null)`, `resolveClipBlendMode(state, clipId)`.
   - `mode=null`로 덮어쓰기 해제 시 트랙 기본값 상속. 모든 함수는 불변(새 객체 반환).
   - 유효 모드: `normal`(일반), `multiply`(곱하기), `screen`(스크린), `overlay`(오버레이), `lighten`(밝게), `darken`(어둡게).
4. **저장 / AI API / 레시피**
   - `serializeBlendState(state)` → `{ version: 1, track, clips }` JSON(키 정렬), `deserializeBlendState(text)`로 복원. 버전 불일치·잘못된 JSON·잘못된 모드는 throw.
   - `AI_SCHEMA`로 모드 목록·액션 시그니처 노출: `blendMode.setTrack`, `blendMode.setClip`, `blendMode.cycleTrack`, `blendMode.cycleClip`.
   - `applyBlendAction(state, action)`가 UI와 동일한 연산 수행. 잘못된 액션/인자 throw.

## 주의점

- 모듈은 상태를 저장하지 않음(순수 함수). 상태 갱신은 반환값으로 교체.
- 알 수 없는 모드·비정수 step·빈 clipId는 throw → UI에서 catch 후 폴백.
- 테스트: `node --test monta-clip-blend-mode-ui-prep.test.mjs`
