# 통합 메모: 텍스트 스타일 프리셋 일괄/부분 적용

모듈: `monta-text-style-preset-apply-ui-prep.mjs` (순수 ESM, DOM/플랫폼 의존 없음)

## 연결 지점

1. **프리셋 패널 "선택 클립에 적용" 버튼**
   - 선택된 텍스트 클립 id 목록으로 `createOp({ type: OP_TYPE, preset, clipIds, props?, force? })` 생성
   - `applyPreset(clips, op)` 결과의 `clips`를 편집기 상태에 반영
   - `diff`는 되돌리기 스택에 push, `skipped`는 "잠금/개별 수정으로 건너뜀" 안내 표시에 사용
2. **되돌리기(Undo)**
   - 저장한 `diff`에 대해 `applyDiff(currentClips, invertDiff(diff))` 실행
   - 되돌리기 이력은 `serializeDiff(diff)` 문자열로 저장/복원 가능
3. **AI API / 레시피 실행기**
   - 수신한 JSON 명령을 `parseOp(text)`로 검증·정규화 후 `applyPreset(clips, op)` 실행
   - 명령 스키마: `{ type: "apply-text-style-preset", preset: { id?, name?, style }, clipIds?, props?, force? }`
4. **직렬화 경계**
   - op: `serializeOp` / `parseOp`, diff: `serializeDiff` / `parseDiff`
   - 잘못된 입력(미지 prop·키, 잘못된 색/정렬/크기, 중복 id, 잘못된 JSON 등)은 `TypeError`로 거부

## 핵심 API

- `STYLE_PROPS`, `OP_TYPE`
- `createOp` (= `normalizeOp`), `normalizePreset`
- `applyPreset(clips, op) -> { clips, diff, skipped }` (입력 불변)
- `invertDiff(diff)`, `applyDiff(clips, diff)`
- `serializeOp`, `parseOp`, `serializeDiff`, `parseDiff`

## 결정 규칙

- 적용 대상 prop = `op.props`(없으면 전체) ∩ `preset.style` ∩ `STYLE_PROPS`
- 클립별 `locked` prop은 항상 보존 (`skipped.reason = "locked"`)
- `modified` prop은 `force: true`가 아니면 보존 (`skipped.reason = "modified"`), `locked`가 우선
- 프리셋에 없는 요청 prop은 `skipped.reason = "not-in-preset"`
- 값이 이미 같으면 diff에 넣지 않음
- diff의 `before: null`은 원래 속성이 없었음을 뜻하며, 되돌리기 시 속성을 삭제
- 클립 스타일은 `{ fontFamily, fontSize, color, align, shadow }` (모두 선택적), `locked`/`modified`는 prop 이름 배열

## 플랫폼 참고

순수 JS 모듈이라 Mac/Windows/Linux 차이 없음. 경로·인코더·단축키 의존 코드 없음.
