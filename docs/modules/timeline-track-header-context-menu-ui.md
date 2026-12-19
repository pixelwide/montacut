# 몬타컷 타임라인 트랙 헤더 우클릭 메뉴 UI 상태 모듈 통합 메모

작업 위치: `monta-timeline-track-header-context-menu-ui-prep` (독립 작업, 본체 `main` 수정·병합·push 없음)

DOM·프레임워크·플랫폼 API 의존 없는 순수 ESM 상태 모듈. 실제 렌더·미디어 처리는 하지 않고
트랙 종류별 우클릭 메뉴 구성, 비활성 판정, 메뉴 열기/닫기·키보드 탐색, 선택 시 실행 요청 액션 생성,
AI 레시피/MCP 조회 경계까지만 다룬다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/timeline-track-header-context-menu-ui.mjs` | 트랙 헤더 우클릭 메뉴 UI 상태 모듈 + AI/MCP 순수 경계 (공개 export 31개) |
| `tests/timeline-track-header-context-menu-ui.test.mjs` | `node --test` 단위 테스트 26개 |
| `tests/node-test.log` | `node --test` 전원 통과 실행 증거 (26 pass / 0 fail) |
| `src/modules/track-header-ui.mjs` | 기존 트랙 헤더 모듈 재사용 스냅샷(원본과 바이트 동일) |
| `src/modules/track-height-collapse-ui.mjs` | 기존 트랙 높이/접기 모듈 재사용 스냅샷(원본과 바이트 동일) |
| `package.json` | `type: module`, `npm test` = `node --test` |

## 기존 모듈 재사용 (중복 구현 없음)

- **트랙 헤더 `track-header-ui.mjs`**
  - `ALLOWED_FLAGS`를 재사용해 트랙 종류별 플래그 지원을 판정한다: `video`는 `muted/locked/hidden`(솔로 없음),
    `audio`는 `muted/solo/locked/hidden`, `text`는 `locked/hidden`(음소거/솔로 없음). `subtitle`은 같은 규칙의
    `locked/hidden`으로 확장한다. 메뉴의 음소거/솔로 항목 노출 여부를 자체 표로 중복 정의하지 않는다.
- **트랙 높이 `track-height-collapse-ui.mjs`**
  - `STAGE_ORDER`(`collapsed/small/normal/large`)와 `DEFAULT_STAGE_HEIGHTS`(`24/48/72/120`)를 높이 프리셋 항목과
    현재 단계(가장 가까운 단계, 접힘 우선) 판정에 재사용한다. 높이 상수·클램프 규칙을 새로 만들지 않는다.
- **클립 우클릭 메뉴와 역할 경계**
  - 기존 클립 우클릭 메뉴(`monta-timeline-clip-context-menu-ui-prep.mjs`)는 클립 선택(영상/오디오/자막/텍스트)과
    사운드 정렬·분할·속성 열기 명령을 소유한다. 이 모듈은 트랙 헤더 단위(이름/복제/삭제 요청/순서/잠금/음소거·솔로/높이)만
    소유하며 클립 메뉴 상태 기계를 복제하지 않는다. 액션 요청은 `{ type, source, payload }` 형태로 같은 호스트 디스패처에 연결한다.
  - 두 스냅샷은 본체 누적 모듈 트리의 동일 경로 파일과 `cmp` 바이트 동일이다. 본체 반영 시 상대 import
    (`./track-header-ui.mjs`, `./track-height-collapse-ui.mjs`)가 그대로 동작한다. 기존 export를 재수출하지 않는다.

## 데이터 계약

```js
// 트랙 입력 (호스트 어댑터에서 프로젝트 트랙을 변환해 전달)
{
  id: 't2',
  kind: 'video' | 'audio' | 'subtitle' | 'text', // type 별칭 허용
  name: 'Video 2',        // 선택
  locked: false,
  muted: false,
  solo: false,
  height: 72,             // 생략 시 normal 단계 높이
  collapsed: false,       // 선택
  clips: [...],           // clipCount / empty / isEmpty 별칭 허용, clips: []면 빈 트랙
}

// 입력 묶음
{
  track,                  // 또는 trackId + tracks
  tracks: [track, ...],   // 전체 트랙 순서(마지막/첫 트랙 판정)
  trackId: 't2',          // 선택
  index: 1, trackCount: 3, // tracks 생략 시 위치/개수 보조
  x: 120, y: 64,          // 메뉴 열기 좌표
}

// 메뉴 모델 (getTrackHeaderMenuModel / queryTrackHeaderMenu)
{
  version: 1,
  kind: 'timeline-track-header-context-menu-view',
  operationId: 'montacut.timeline.trackHeaderMenu',
  trackId, trackKind, trackKindLabel, trackIndex, trackCount, hasClips, emptyTarget,
  activeStage: 'collapsed' | 'small' | 'normal' | 'large' | null,
  items: [{
    id, group: 'edit'|'order'|'flags'|'height', label, icon, shortcut,
    destructive, visible, enabled, reason, reasonText, ariaLabel,
    // 항목별 추가 필드
    field/currentName, position, requiresConfirmation,
    direction/fromIndex/toIndex, flag/from/to, stage/height,
    checked, pressed,
  }],
  enabledIds: [...], disabledIds: [...], defaultActiveId,
}

// 메뉴 상태 (openTrackHeaderMenu)
{
  version: 1,
  kind: 'timeline-track-header-context-menu',
  open: true | false,
  x, y,
  track: normalizedTrack | null,
  trackIndex, trackCount,
  items: [...],
  activeIndex: -1 | number,   // 열면 첫 활성 항목, 닫으면 -1
  lastAction: null | ActionRequest,
  actionSeq: 0 | number,
  revision: 0 | number,
}

// 실행 요청 액션 (executeTrackHeaderMenuAction 결과 action)
{
  type: 'track.rename' | 'track.duplicate' | 'track.deleteRequest' |
        'track.moveUp' | 'track.moveDown' |
        'track.toggleLock' | 'track.toggleMute' | 'track.toggleSolo' | 'track.setHeight',
  itemId: 'rename' | 'duplicate' | 'delete' | 'moveUp' | 'moveDown' |
          'toggleLock' | 'toggleMute' | 'toggleSolo' |
          'heightCollapsed' | 'heightSmall' | 'heightNormal' | 'heightLarge',
  trackId, trackKind, trackIndex, trackCount,
  seq: 1 | number,
  source: 'track-header-context-menu',
  payload: { ... },       // 항목별 아래 표 참조
}
```

### 트랙 종류별 메뉴 구성

| 트랙 종류 | 이름 바꾸기·복제·삭제 요청·위로/아래로·잠금 토글·높이 4단계 | 음소거 | 솔로 |
| --- | --- | --- | --- |
| `video` | 포함 | 포함 | 없음 |
| `audio` | 포함 | 포함 | 포함 |
| `subtitle` | 포함 | 없음 | 없음 |
| `text` | 포함 | 없음 | 없음 |

- 높이 프리셋 항목 ID: `heightCollapsed`(접기, 24) / `heightSmall`(작게, 48) / `heightNormal`(보통, 72) / `heightLarge`(크게, 120).
- 현재 높이가 속한 단계(가장 가까운 단계, `collapsed` 우선)에 `checked/pressed: true`.
- 토글 항목은 현재 상태에 따라 라벨·아이콘이 바뀐다(예: 잠금 ↔ 잠금 해제, `lock` ↔ `lock-open`).

### 비활성 판정 (`enabled:false` 사유 코드)

| 상황 | 비활성 항목 | `reason` | `reasonText` |
| --- | --- | --- | --- |
| 트랙 대상 없음(빈 타임라인/대상 없음) | 전체 항목 | `empty-track` | 트랙이 없습니다 |
| 빈 트랙(`clips: []`, `clipCount: 0`, `empty: true`) | `duplicate`만 | `empty-track` | 빈 트랙은 복제할 내용이 없습니다 |
| 잠긴 트랙 | `rename`, `duplicate`, `delete`, `moveUp`, `moveDown`, 높이 4종 | `track-locked` | 잠긴 트랙입니다 |
| 첫 번째 트랙 | `moveUp` | `first-track` | 첫 번째 트랙입니다 |
| 마지막 트랙(위치) | `moveDown` | `last-track` | 마지막 트랙입니다 |
| 마지막 남은 트랙(개수 1) | `delete` | `last-track` | 마지막 트랙은 삭제할 수 없습니다 |

- 잠긴 트랙에서도 `toggleLock`(해제), `toggleMute`, `toggleSolo`는 활성 상태다(기존 `track-header-ui` 플래그 토글과 동일한 의미).
- 빈 트랙에서도 `delete`·`rename`·`toggleLock`은 활성 상태다(빈 트랙 정리 가능).
- 비활성 사유가 겹치면 잠금 → 빈 트랙 → 경계 순으로 먼저 기록된 사유를 유지한다.

### 항목별 액션 `type`·`payload`

| 항목 ID | 액션 `type` | `payload` |
| --- | --- | --- |
| `rename` | `track.rename` | `{ field: 'name', currentName }` |
| `duplicate` | `track.duplicate` | `{ position: 'below' }` |
| `delete` | `track.deleteRequest` | `{ requiresConfirmation: hasClips }` |
| `moveUp` / `moveDown` | `track.moveUp` / `track.moveDown` | `{ direction, fromIndex, toIndex }` |
| `toggleLock` | `track.toggleLock` | `{ flag: 'locked', from, to }` |
| `toggleMute` | `track.toggleMute` | `{ flag: 'muted', from, to }` |
| `toggleSolo` | `track.toggleSolo` | `{ flag: 'solo', from, to }` |
| `height*` | `track.setHeight` | `{ stage, height }` |

## 상태 전이

```
getTrackHeaderMenuModel / queryTrackHeaderMenu   (순수 조회: 열지 않고 구성·활성 판정)
openTrackHeaderMenu(input)
  ├─ activeIndex = 첫 활성 항목 (활성 항목 없으면 -1)
  ├─ moveTrackHeaderMenuActive(state, 'up'|'down'|'next'|'prev'|'home'|'end')
  │    └─ 비활성 항목 건너뛰고 순환, 변경 없으면 같은 state 참조 반환
  ├─ handleTrackHeaderMenuKey(state, key)
  │    ├─ ArrowUp/Up/ArrowDown/Down → activeIndex 이동
  │    ├─ Enter/Return → 활성 항목 실행(닫힘 + action 반환)
  │    ├─ Escape/Esc → 닫힘(activeIndex -1)
  │    └─ 알 수 없는 키/닫힌 상태 이동 키 → { handled:false, state 유지 }
  ├─ executeTrackHeaderMenuAction(state, itemId?) / activateTrackHeaderMenuActive
  │    ├─ 비활성 항목 → TrackHeaderMenuError('ITEM_DISABLED', reason 포함)
  │    ├─ 성공 → open:false, activeIndex:-1, lastAction:action, actionSeq+1, revision+1
  │    └─ 반환 { state, action }
  └─ closeTrackHeaderMenu(state) → open:false, activeIndex:-1 (이미 닫힘+activeIndex -1이면 같은 참조)
serializeTrackHeaderMenuState / deserializeTrackHeaderMenuState  (열림·닫힘·lastAction 왕복)
```

- 모든 상태/항목/액션은 동결된 새 객체이며 입력을 변경하지 않는다. 변경이 없는 전이는 같은 state 참조를 반환한다.
- 모든 오류는 `TrackHeaderMenuError`(`code`/`message`/선택 `detail`)로 던진다:
  `INVALID_INPUT`, `INVALID_TRACK`, `INVALID_TRACK_KIND`, `TRACK_NOT_FOUND`, `INVALID_POSITION`,
  `INVALID_STATE`, `UNSUPPORTED_VERSION`, `MENU_CLOSED`, `INVALID_DIRECTION`, `UNKNOWN_ITEM`, `ITEM_DISABLED`,
  `INVALID_ACTION`, `INVALID_SERIALIZATION`, `UNKNOWN_INTENT`.

## AI 레시피 / MCP 순수 경계

- 조회(메뉴 열지 않고 구성·활성 판정): `getTrackHeaderMenuModel(input)` / `queryTrackHeaderMenu(input)`.
- 인텐트 실행: `runTrackHeaderMenuIntent(intent, payload)`.
  - `build` / `query`: `{ track?, tracks?, trackId?, index?, trackCount? }` → 메뉴 모델
  - `open`: 입력 + `{ x?, y? }` → 메뉴 상태
  - `close`: `{ state }` → 닫힌 상태
  - `move`: `{ state, direction }` → 활성 이동 상태
  - `key`: `{ state, key }` → `{ state, handled, action }`
  - `execute`: `{ state, itemId? }` → `{ state, action }`
  - `view`: `{ state }` → 아이콘 중심 뷰
  - `serialize` / `deserialize`: 상태 JSON 왕복
- API 설명자: `TRACK_HEADER_MENU_API`(`version`, `operationId`, `intents`).
- UI와 AI/MCP가 `getTrackHeaderMenuModel`·`openTrackHeaderMenu`를 공유하므로 같은 입력에서 항목 구성과 활성 판정이 동일하다.

## 아이콘 중심 뷰 (디자인 원칙)

`buildTrackHeaderMenuView(state)`는 텍스트 목록 위주 화면 없이 아이콘·짧은 라벨 그룹으로 렌더할 수 있는 데이터를 반환한다.

- `iconOnly: true`, 각 항목 `icon` + 짧은 한국어 `label` + `ariaLabel`(단축키 포함).
- 그룹 순서: `edit`(이름/복제/삭제 요청, `sliders-horizontal`) → `order`(위/아래, `arrow-up-down`) →
  `flags`(잠금/음소거/솔로, `flag`) → `height`(접기/작게/보통/크게, `rows-3`).
- `activeItemId`/`activeLabel`, `statusText`, `groups[].items`로 캡컷·파이널컷처럼 한눈에 메뉴 흐름을 표시한다.

## 본체 연결 지점

1. **트랙 헤더 `contextmenu` 핸들러 (`TimelineDom.svelte` 등)**
   - 우클릭한 트랙과 전체 트랙 순서를 모아 `openTrackHeaderMenu({ track, tracks, x, y })` 호출.
   - 반환 state의 `items[].enabled/reasonText/icon/checked`로 항목 렌더, `activeIndex`로 활성 표시.
2. **키보드 핸들러**
   - `ArrowUp/ArrowDown/Enter/Esc`를 `handleTrackHeaderMenuKey(state, key)`로 전달.
   - `handled:true`일 때 `result.state`를 스토어에 커밋하고, `result.action`이 있으면 아래 액션 디스패처로 전달.
3. **액션 디스패처 / 편집 스토어**
   - `action.type`과 `action.payload`로 기존 트랙 편집 연산에 연결한다.
     - `track.rename` → 이름 편집기 열기(`currentName` 초기값)
     - `track.duplicate` → 기존 트랙 복제 연산(아래 위치)
     - `track.deleteRequest` → `requiresConfirmation`이면 클립 처리 확인 모달, 아니면 즉시 삭제 요청
     - `track.moveUp/Down` → `track-header-control.moveTrack` 등 기존 순서 이동 연산
     - `track.toggleLock/Mute/Solo` → `track-header-ui.toggleFlag` 또는 `track-header-control.toggleTrackFlag`
     - `track.setHeight` → `track-height-collapse-ui.setStage` 또는 `track-header-ui.setHeight`
   - 메뉴 자체는 상태를 변경하지 않고 요청만 생성한다. 실행 결과/실패 사유는 호스트가 처리한다.
4. **조회/AI·MCP 도구**
   - `runTrackHeaderMenuIntent('query', { tracks, trackId })`로 열지 않고도 메뉴 구성·활성 항목·비활성 사유를 조회.
   - `TRACK_HEADER_MENU_API.intents`로 인텐트/입출력 계약을 노출.
5. **저장/복원**
   - `serializeTrackHeaderMenuState(state)` 저장, 복원 시 `deserializeTrackHeaderMenuState(text)`.
   - 메뉴 상태는 호스트 스토어의 일시 UI 상태이며 프로젝트 저장에는 필수 아님(세션 복원용 선택).
6. **본체 반영 시 복사 대상**
   - `src/modules/timeline-track-header-context-menu-ui.mjs` 1개 + 테스트 1개.
   - 상대 import 대상 `track-header-ui.mjs`, `track-height-collapse-ui.mjs`는 본체에 이미 존재(스냅샷과 바이트 동일)하므로 추가 복사 불필요.
7. **플랫폼 경계**
   - OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이라 맥/윈도우/리눅스 동일하게 동작한다.
   - 맥 전용 단축키 표기(예: F2/Delete)는 항목 `shortcut`/`ariaLabel` 문자열로만 노출하고 실제 단축키 매핑은 호스트 어댑터에 위임한다.
   - 맥 기준 개발·검증만 수행하고 Windows·Linux 빌드·테스트는 수행하지 않는다.

## 확인 사항

- **export 이름 충돌 확인**: 이 모듈 공개 export 31개를 본체 `src/modules/` 최상위 `.mjs` 229개 공개 export와 대조해 충돌 0.
  재사용 스냅샷(`track-header-ui.mjs`, `track-height-collapse-ui.mjs`)의 export는 재수출하지 않는다(테스트로도 확인).
- **바이트 동일 스냅샷**: `cmp src/modules/track-header-ui.mjs <본체>/src/modules/track-header-ui.mjs` 및
  `cmp src/modules/track-height-collapse-ui.mjs <본체>/src/modules/track-height-collapse-ui.mjs` 일치.
- **테스트 증거**: `node --test` 실행 결과 26 tests / 26 pass / 0 fail. 전체 출력은 `tests/node-test.log`에 보존.
- **개인 절대 경로 없음**: 산출물 내 경로는 모두 저장소 상대 경로 또는 일반 경로 표기.

## GLM 사후 검수 대상

- 이 모듈·테스트·통합 메모는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다.
- Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 검수 통과 전 본체 `main` 병합·push를 수행하지 않는다.
