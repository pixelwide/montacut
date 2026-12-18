# monta-project-canvas-resize-reframe-ui-prep 통합 메모

DOM/프레임워크 의존 없는 순수 ES 모듈(플랫폼 의존 코드 없음, 맥 전용 분기 없음). 본체 연결 지점과 API만 정리한다.

## 좌표·모드 규약
- 클립 `rect = {x, y, w, h}`: 캔버스 기준 정규화 좌표(0..1), `(x,y)`는 좌상단, `w,h > 0`.
- 캔버스 프리셋: `16:9`(1920×1080), `9:16`(1080×1920), `1:1`(1080×1080), `4:5`(1080×1350). 커스텀은 정수 `{width,height}` (16..16384).
- 모드(`RESIZE_MODES`):
  - `keep-ratio`(비율 유지): 클립 중심의 정규화 위치 유지, 면적 기하평균 `sqrt((NW/OW)*(NH/OH))`로 균일 스케일 → 클립 자체 화면비 보존.
  - `fit`(맞춤): `min(NW/OW, NH/OH)` 균일 스케일 후 캔버스 중앙 배치, 경계 안으로 클램프(전체 보임).
  - `fill`(채우기): `max(NW/OW, NH/OH)` 균일 스케일 후 중앙 배치, 캔버스를 덮도록 부족분 확대(초과분 크롭).
  - 별칭: `proportional→keep-ratio`, `contain→fit`, `cover→fill`.
- 자막·텍스트(`kind: 'text' | 'subtitle'`): 대상 캔버스 안전 여백(`SAFE_MARGINS`) 안으로 위치·크기를 클램프하고 `safeAdjusted`로 표시. 비디오·이미지는 미적용.

## API
| 함수/상수 | 용도 |
| --- | --- |
| `CANVAS_PRESETS`, `SAFE_MARGINS`, `RESIZE_MODES`, `SAFE_KINDS`, `SCHEMA_VERSION` | 상수 |
| `resolveCanvas(input)` | 프리셋 이름·`{preset}`·`{width,height}` 검증 후 `{name,width,height,aspect}` |
| `safeMarginsFor(canvas)` | 대상 캔버스의 자막·텍스트 안전 여백(커스텀은 화면비로 근사) |
| `normalizeRect`, `normalizeProject` | 입력 검증·정규화(중복 id·비정상 rect·kind 거부) |
| `reframeClip(clip, fromCanvas, toCanvas, {mode})` | 클립 1개 재배치 결과(`rect`, `scale`, `safeAdjusted`) |
| `previewCanvasResize(project, target, {mode, clipModes})` | 변경 전후 정규화·픽셀 값, 클립별 모드 오버라이드, `changedCount` |
| `applyCanvasResize(project, target, options)` | `{project, preview, undo}` 반환(원본 불변, 동결) |
| `serializeResizeUndo(undo)`, `deserializeResizeUndo(json)` | 되돌리기 상태 JSON 왕복(버전·rect·mode 검증) |
| `revertCanvasResize(project, undo)` | 이전 캔버스·클립 rect/kind 복원, 클립 id 집합 불일치 시 RangeError |
| `runResizeRecipe(project, recipe)` | `{type:'resizeCanvas', canvas, mode?, clipModes?, op?:'apply'|'preview'}` |

## 본체 연결 지점
- 캔버스 비율 변경 UI: 프리셋/커스텀 입력 → `previewCanvasResize`로 전후 미리보기 표시 → 확정 시 `applyCanvasResize`.
- Undo/Redo 스택: `applyCanvasResize`의 `undo`를 저장(필요 시 `serializeResizeUndo`로 프로젝트 히스토리에 보관), 되돌리기 시 `revertCanvasResize`.
- AI API/레시피: `runResizeRecipe(project, {type:'resizeCanvas', canvas:'9:16', mode:'fit'})` 직접 호출, `op:'preview'`로 미리보기만 가능.
- 프로젝트 저장/불러오기: `undo`는 `SCHEMA_VERSION` 포함 JSON 문자열로 저장 후 `deserializeResizeUndo`로 복원.

## 주의점
- `applyCanvasResize`는 프로젝트/클립을 얕은 복사 후 동결한다. 클립의 다른 중첩 필드는 공유되므로 본체에서 불변 업데이트할 것.
- 안전 여백은 권장값이며 최종 프레이밍·플랫폼 가림 판정은 사람 확인 항목이다.
- `revertCanvasResize`는 undo의 클립 id 집합과 현재 프로젝트 클립 id 집합이 같아야 한다(추가·삭제 후에는 별도 처리).
- 범위 밖: 자동 리프레임(피사체 추적), 블러 배경 생성, 키프레임 보정.
