# INTEGRATION — workspace-dock-ui

순수 모듈(무DOM, 불변 상태). 편집 화면의 패널 배치/크기/접힘/숨김/프리셋만 담당하며 패널 내부 기능은 다루지 않는다.

## 연결 지점

- 편집 화면 컨테이너가 `createState()`로 상태를 보관하고, 레이아웃이 바뀔 때만 다시 렌더한다.
- 렌더러는 `layout.root`(split/panel 트리)를 재귀 렌더한다.
  - `split`: `direction`(row=가로 배치, col=세로 배치), `ratio`로 flex/grid 비율 적용.
  - `panel`: `panels[id]`의 `hidden`이면 미표시, `collapsed`면 `COLLAPSED_SIZE`(32px)로 접고 헤더만 표시.
- 드래그 도킹: `movePanel(layout, id, targetId, direction, ratio)`.
- 스플리터 드래그: 드래그 경로(`['first'|'second', ...]`)와 컨테이너 픽셀 폭을 `resizeSplit(layout, path, ratio, totalPx)`에 전달. 최소 크기 클램프는 모듈이 처리.
- 접기/숨김 버튼: `setCollapsed`, `togglePanel`, `setHidden`.
- 반응형: 컨테이너 폭 변경 시 `planNarrow(layout, width)` → 반환된 `collapsed` 목록을 보관, 폭이 복원되면 `restoreAutoCollapsed(layout, ids)`.
- 프리셋 UI: `listPresets(state)`로 목록 표시, `applyPreset`/`savePreset`/`deletePreset`. 저장/적용 결과는 새 `state`이므로 그대로 교체.
- 영속화: `serializeState`/`deserializeState`(또는 레이아웃만 `serializeLayout`/`deserializeLayout`). 손상 데이터는 throw.

## 주의

- 모든 연산은 불변: 변경이 없으면 **같은 객체 참조**를 반환하므로 `next !== prev`로 재렌더 여부 판단 가능.
- 잘못된 패널 id/경로/프리셋 이름, 중복·내장 프리셋 이름 재사용은 `Error`를 던진다. UI에서 try/catch로 사용자 메시지 처리.
- 패널 추가/제거 API는 없다. 패널 집합은 `PANEL_SPECS`(media, preview, inspector, timeline, mixer) 기준이며, 새 패널이 필요하면 `createLayout`/`PANEL_SPECS`를 확장하고 `assertLayout` 규칙(트리의 모든 패널은 `panels`에 정확히 1회 존재)을 지킬 것.
- AI/레시피 연동 시 `applyPreset(state, name)`, `setHidden`, `setCollapsed`, `movePanel`, `resizeSplit`을 직렬화 가능한 인자만으로 호출하면 된다.
