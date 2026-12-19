# 통합 가이드 (블렌드 모드 · 불투명도 UI)

## 파일
- `blend-opacity-ui.mjs` — DOM/합성 의존 없는 순수 상태·연산 모듈
- `blend-opacity-ui.test.mjs` — `node --test` 24개 테스트

## 본체 연결 지점
1. **속성 패널**: `describeCapabilities()`로 모드/그룹/기본값/명령 목록을 받아 셀렉트·슬라이더를 렌더링한다.
2. **클립/트랙 렌더**: 합성 직전에 `resolveBlendMode(clip, track)`와 `resolveOpacity(clip, track, { step })`로 유효값을 계산해 엔진에 전달한다. (우선순위: 클립 > 트랙 > 기본값, `enabled: false` 소스는 무시)
3. **편집 세션**: `createBlendOpacityState()` → `selectBlendMode` / `setOpacity` / `applyPresetToState`로 미리보기 갱신 → UI 확인 시 `commit`, 취소 시 `cancel`. 변경이 없으면 항상 동일 객체 참조가 반환되므로 리렌더 스킵에 그대로 사용 가능.
4. **프리셋**: `createPresetStore()`로 추가/삭제/조회, `serialize()` 결과를 설정에 저장하고 `deserializePresets()`로 복원. 손상 입력은 `PRESET_SERIALIZATION` 코드로 throw.
5. **AI/레시피**: `applyRecipe(commands, { state, presets })`에 `{type:'setBlendMode'|'setOpacity'|'applyPreset'|'addPreset'|'commit'|'cancel', ...}` 배열을 전달하면 새 `{state, presets}`를 반환한다(입력 불변).

## 주의점
- 모든 오류는 `BlendOpacityError`이며 `code`(`UNKNOWN_BLEND_MODE`, `INVALID_PRESET_NAME`, `PRESET_NAME_CONFLICT`, `PRESET_SERIALIZATION` 등)로 분기한다.
- 불투명도는 0~100 숫자만 유효하며 NaN/비숫자는 기본값 100으로 대체된다. 슬라이더는 `step` 옵션으로 스냅한다.
- 프리셋 이름은 trim 후 저장되며 기본 충돌 정책은 오류, `{onConflict:'suffix'}`는 `이름 (2)` 형식으로 자동 변경한다.
- 직렬화 형식은 `{version:1, presets:[...]}`이며 버전 불일치는 오류다.
- 크로마키·마스크·키프레임 상태는 다루지 않는다. 블렌드 모드/불투명도 값만 책임진다.
