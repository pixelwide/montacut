# 분할화면·PIP 레이아웃 모듈 통합 노트

파일: `split-pip-layout-ui.mjs` (순수 상태/연산, DOM·의존성 없음), `split-pip-layout-ui.test.mjs`.
좌표 단위는 캔버스 논리 픽셀이며, 모든 연산은 새 상태를 반환한다(입력 불변).

## 본체 연결 지점
- **편집 상태 스토어**: 프로젝트/타임라인 상태에 `layout` 필드를 추가하고 `createLayout`으로 초기화. 변경은 `applyOp(state, op)`로만 수행하고 반환된 `{ state, inverse }`를 히스토리에 push, 되돌리기는 `applyOp(current, inverse)`.
- **캔버스 렌더러**: `getActiveCells(state)`로 활성 셀과 `clipId`를 얻어 클립을 배치. 셀별 `content` rect에 `computeCrop(sourceSize, content, 'cover'|'contain')` 결과의 `dest`/`source`를 적용. `radius`, `borderWidth`는 셀 스타일로 그대로 사용.
- **PIP 드래그/리사이즈 핸들**: 드래그 종료 시 `movePip`, 리사이즈 시 `resizePip(…, { keepAspect })`. 스냅 미리보기는 `snapPip`의 `guides` 사용(적용 후 `state` 반환).
- **프리셋/클립 선택 UI**: 프리셋 버튼 → `setPreset`(할당은 셀 id 기준 보존), 셀 선택 → `assignClip`/`clearCell`/`assignClips`. 셀 id는 `split-*`/`grid-*`는 `a,b,c,d`, PIP는 `main,pip`.
- **AI API·레시피 계층**: `applyOp` op 객체(`assign`, `clear`, `movePip`, `resizePip`, `setPreset`, `setStyle`, `setPipAspect`)를 그대로 노출하거나 JSON 레시피로 매핑. 저장/불러오기는 `serializeLayout`/`deserializeLayout` 사용.

## 공개 API 요약
- 생성/검증: `createLayout`, `clampPipRect`, `PRESETS`
- 기하/크롭: `computeCellRects`, `getActiveCells`, `computeCrop`
- 할당/프리셋/스타일: `assignClip`, `clearCell`, `assignClips`, `setPreset`, `setStyle`, `setPipAspect`
- PIP: `movePip`, `resizePip`, `getSnapTargets`, `snapPip`
- 직렬화/히스토리: `serializeLayout`, `deserializeLayout`, `applyOp`

## 통합 시 주의점
- 잘못된 입력(0 이하 캔버스/셀/PIP 크기, 여백·간격·테두리가 캔버스를 잠식, 알 수 없는 프리셋/셀/op, 음수 스타일)은 `RangeError`/`TypeError`를 던진다. UI에서는 호출 전에 잡아 토스트 처리.
- `assignments`는 현재 프리셋에 없는 셀 id도 보존한다(예: grid-4 → split-v → grid-4 복원). `getActiveCells`만 렌더 대상으로 사용할 것.
- `resizePip`는 `pipAspect`가 있으면 기본적으로 비율을 잠그고(폭 기준), 캔버스 크기로 상한 클램프한다. 비율 해제는 `setPipAspect(state, null)`.
- 기존 크롭·변형 UI, 마스크 편집 UI와 상태가 겹치지 않도록 `layout`은 셀 배치·기하·클립 할당만 소유한다. 클립 내부 변형은 기존 모듈에 위임.
- `deserializeLayout`은 `version: 1`만 허용하며, 복원 시 PIP 위치/크기를 캔버스 안으로 클램프한다.
