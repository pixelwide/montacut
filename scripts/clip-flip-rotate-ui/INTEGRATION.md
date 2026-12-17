# clip-flip-rotate-ui 통합 메모

## 연결 지점
- 클립 상태 저장소: `clip.state = { flipX, flipY, rotation }` 필드를 그대로 사용.
- UI 버튼(좌우/상하 반전, 시계/반시계 90도 회전): 클릭 시 `applyCommand(clip.state, COMMANDS.*)` 결과를 새 상태로 커밋.
- 캔버스/미리보기 렌더러: `getStateDisplaySize(state, { width, height })`로 표시 박스 크기 결정 후 CSS `transform`에 반전·회전 반영.
- 프로젝트 저장/불러오기: `serializeState(state)` / `deserializeState(raw)` 사용 (JSON 문자열 또는 객체 허용, `version: 1`).
- AI/API 레시피: 명령 이름 배열을 `applyCommands(state, ['flipX','rotateCW',...])`로 일괄 적용.

## API 요약
- 상수: `ROTATIONS`, `COMMANDS` (`flipX`, `flipY`, `rotateCW`, `rotateCCW`)
- 상태: `createState`, `normalizeState`, `normalizeRotation`
- 전이: `toggleFlip(state,'x'|'y')`, `rotate(state, ±90 배수)`, `applyCommand`, `applyCommands`
- 크기: `getDisplaySize({width,height}, rotation)`, `getStateDisplaySize(state, size)`
- 직렬화: `serializeState`, `deserializeState`

## 주의점
- 모든 함수는 입력을 변경하지 않고 새 동결 객체를 반환.
- 회전은 90의 배수만 허용, 0/90/180/270으로 자동 정규화(4회 회전 시 원상 복귀). 잘못된 회전값·명령 이름·축은 예외.
- 반전은 표시 크기에 영향 없음. 90/270도에서만 가로·세로 교환.
- 표시 크기는 원본 비율을 유지한 순수 치환값이므로 실제 픽셀 래스터화/리사이즈는 렌더러 책임.
- DOM/브라우저 API 의존 없음 (Node 및 브라우저 번들 모두 사용 가능).
