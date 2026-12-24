# 몬타컷 다중 마우스 편집 효과

실제 편집 동작(명령·포인터/키보드 의도·AI/API 레시피 응답)을 여러 마우스 커서의
동시 이동·클릭 지점·완료 시각으로 1:1 변환해 화면에 표시한다. 홍보용 애니메이션이
아니라 실제 클립 DOM 위치를 목표로 삼고, 작업이 끝나는 시점에 효과도 끝난다.

## 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/multi-mouse-edit.mjs` | 설정 정규화·명령/레시피 분류·다중 커서 계획·시간 상태·API 옵션 순수 모듈 |
| `src/components/editor/MultiMouseOverlay.svelte` | 다중 커서·경로·클릭 링·동작 라벨·건너뛰기 오버레이 |
| `src/components/editor/EditorShell.svelte` | 실제 편집 시작/완료에 맞춘 효과 재생, 설정 UI, 레시피 옵션 전달 |
| `src/components/editor/InspectorPanel.svelte` | 비트/AI 레시피 호출 시 `multi_mouse` 옵션 전달 |
| `desktop/src/multi_mouse.rs` | API `multi_mouse` 옵션 파싱, `applied`/명령 → 커서 동작 변환 |
| `desktop/src/server.rs` | `/api/range/edit`, `/api/selection/edit`, `/api/beat/edit`, `/api/effects/*` 응답에 계획 포함 |

## 설정

더보기 메뉴(`more-menu`)의 **다중 마우스** 설정에서 조절하며 `localStorage` 키
`montacut-multi-mouse-settings`에 저장된다.

- `enabled`: 전체 on/off (기본 on)
- `ai`: AI 자율 편집/레시피 표시 (기본 on)
- `batch`: 사용자 일괄 편집(다중 선택 이동, 전체 효과 적용 등) 표시 (기본 on)
- `single`: 단일 사용자 편집 표시 (기본 off)
- `speed`: 0.25×~4× 속도 배율 (기본 1×)
- `cursorCount`: 1~6 커서 수 (기본 4)
- `showTrail`: 이동 궤적/클릭 링 표시 (기본 on)

효과 재생 중 배지의 **건너뛰기** 버튼(`data-testid="multi-mouse-skip-btn"`)으로 즉시
숨길 수 있다. 효과는 편집 요청과 병렬로 재생되며 요청 완료 시점에 맞춰 종료되고,
최소 표시 시간(240ms ÷ speed)만 보장한다. 편집 커밋을 지연시키지 않는다.

## 실제 편집 연결

- `runCommand` / `runKeyboardIntent` / `runPointerIntent`: 명령을 분류해 시작 시점에
  커서를 출발시키고 응답 완료 시점에 종료한다.
  - `MoveClips`(다중 선택 이동) → 클립별 `move` 동작 동시 출발
  - `ApplyClipEffects` / `PasteClipEffects` / `ClearClipEffects` / `RemoveEffectFromClips`
    → 대상(전체면 프로젝트 전체 클립)별 `effect` 동작
  - `Split*`/`Razor*` → `cut`, `DragEdge`/`Trim*` → `trim`, `RangeDelete` → `delete`,
    `DuplicateClips` → `duplicate`
- `runRangeAction`: 구간 분할·삭제·붙여넣기·일괄 속도/볼륨/스타일 적용을 구간 내 실제
  클립별 동작으로 변환한다.
- `runAudioDetachAction`, 사운드 정렬, 복제, AI 후보 적용, 비트 레시피 응답도 동일한
  오버레이로 표시한다.
- 목표 좌표는 `[data-clip-id="..."]`의 실제 화면 사각형 중심을 사용한다(클립이 없으면
  인스펙터 효과 패널/타임라인 패널 중심으로 폴백).

## API·레시피 옵션

레시피 요청 본문에 `multi_mouse`를 추가하면 응답의 `multi_mouse` 필드에 정규화된
옵션과 실제 적용 결과에서 만든 커서 동작 목록이 포함된다.

```json
{
  "operations": [{ "op": "move", "clip_ids": ["clp_a", "clp_b"], "delta_frames": 12 }],
  "multi_mouse": { "enabled": true, "speed": 1.5, "cursor_count": 4, "show_trail": true }
}
```

지원 엔드포인트: `/api/range/edit`, `/api/selection/edit`, `/api/beat/edit`,
`/api/effects/set`, `/api/effects/apply`, `/api/effects/remove`, `/api/effects/move`,
`/api/effects/enable`, `/api/effects/params`, `/api/effects/copy`, `/api/effects/paste`,
`/api/effects/remove_all`, `/api/effects/clear`.

응답 예:

```json
{
  "multi_mouse": {
    "enabled": true,
    "speed": 1.5,
    "cursor_count": 3,
    "show_trail": true,
    "actions": [
      { "id": "mm-1-move", "kind": "move", "label": "클립 이동", "clip_id": "clp_a", "scope": "clip", "duration_ms": 213 }
    ]
  }
}
```

`multi_mouse: true|false` 불리언도 허용한다. 옵션을 생략하면 응답에 `multi_mouse`가
포함되지 않아 기존 API 소비자와 호환된다.

## 검증

- 순수 모듈/UI 배선 테스트: `tests/multi-mouse-edit.test.mjs`
- Rust 단위 테스트: `desktop/src/multi_mouse.rs` (`cargo test --manifest-path desktop/Cargo.toml --offline`)
- 전후 스크린샷·동작 영상·API 실측: `evidence/multi-mouse/` (`node evidence/multi-mouse/verify.mjs`)
