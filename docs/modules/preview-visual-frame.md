# 미리보기 비주얼 프레임 판정 모듈 (`preview-visual-frame`)

미리보기 이미지 요청이 어느 타임라인 프레임을 향해야 하는지, 그리고 "빈 프레임(gap)"인지 판정하는 로직을 전용 모듈로 분리한 것이다.
호스트(`src/components/editor/ViewerPanel.svelte`)에는 **호출 3줄만** 남는다.

## 1. 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/preview-visual-frame.mjs` | 순수 ESM 판정 모듈(DOM·I/O·플랫폼 API 없음). 상수 5종 + 순수 함수 7종 |
| `tests/preview-visual-frame.test.mjs` | 판정 규칙·경계값·호스트 위임(중복 로직 0) 회귀 테스트 12개 |
| `docs/modules/preview-visual-frame.md` | 이 문서(계약·호출 지점·규칙) |

## 2. 본체 연결 지점 (`ViewerPanel.svelte`)

| 본체 위치 | 호출 | 비고 |
| --- | --- | --- |
| `previewUrlFrame` (`$derived`) | `resolvePreviewUrlFrame({ project, previewFrame, playheadFrame })` | 드래그 중 초안 프레임이 빈 구간이면 `playheadFrame` 유지. `previewFrame`이 `null`/`undefined`면 `playheadFrame` |
| `previewFrameHasVisual` (`$derived`) | `projectHasPreviewVisualAtFrame(project, previewUrlFrame)` | 비주얼 트랙과 비활성 클립 판정은 모듈이 담당 |
| 프리뷰 상태 콜백 (`$effect`) | `describePreviewGap({ status, hasFrame, project, frame }) ?? previewError ?? undefined` | 이전 인라인 `status === 'ready' && hasFrame && !previewFrameHasVisual ? 'gap' : ...`를 그대로 대체 |
| import | `from '../../modules/preview-visual-frame.mjs'` | 호스트는 판정 로직을 직접 갖지 않는다 |

호스트 3줄 예시:

```ts
import {
  describePreviewGap,
  projectHasPreviewVisualAtFrame,
  resolvePreviewUrlFrame,
} from '../../modules/preview-visual-frame.mjs';

const previewUrlFrame = $derived(
  resolvePreviewUrlFrame({ project, previewFrame: previewFrame ?? null, playheadFrame: previewFrameValue })
);
const previewFrameHasVisual = $derived(projectHasPreviewVisualAtFrame(project, previewUrlFrame));
const detail = describePreviewGap({ status, hasFrame: previewHasFrame, project, frame: previewUrlFrame }) ?? previewError ?? undefined;
```

## 3. 판정 규칙

- 비주얼 트랙 종류: `video_primary`, `video_overlay` (IR enum 표기 `VideoPrimary`/`VideoOverlay`도 허용).
- 텍스트 트랙 종류: `subtitle`. 비주얼 프레임 판정(`projectHasPreviewVisualAtFrame`)에서는 제외하고, 초안 프레임 유지 판정(`projectHasPreviewContentAtFrame`)에서도 제외한다(자막만 있는 프레임은 커버가 아니며 플레이헤드로 되돌리는 추출 전 동작을 유지한다).
- 클립 커버리지: `clip.enabled !== false`, 비주얼/텍스트 트랙 id 포함, `tl_range.start.num <= frame < tl_range.end.num`.
- `frame`은 유한 수여야 하며, `tl_range`의 `start/end`가 유한 수가 아니면 미커버로 본다.
- 오디오만 있는 프로젝트/프레임은 비주얼 프레임이 아니다(이전 인라인 로직과 동일한 동작을 유지한다).
- gap 사유 코드: `PREVIEW_VISUAL_GAP_REASON.NO_VISUAL_CLIP = 'gap'` (UI 문구 `빈 프레임` 표시 조건과 일치).

## 4. 공개 API

상수: `PREVIEW_VISUAL_FRAME_VERSION`, `PREVIEW_VISUAL_TRACK_KINDS`, `PREVIEW_VISUAL_TRACK_KINDS_IR`, `PREVIEW_TEXT_TRACK_KINDS`, `PREVIEW_VISUAL_GAP_REASON`.
함수: `isPreviewVisualTrackKind`, `visualTrackIds`, `subtitleTrackIds`, `projectHasPreviewVisualAtFrame`, `projectHasPreviewContentAtFrame`, `resolvePreviewUrlFrame`, `describePreviewGap`.

`src/index.mjs`에는 `previewVisualFrame` 네임스페이스로 노출한다(`tests/index.test.mjs` 목록에 등록).

## 5. 주의점 / 한계

- 이 모듈은 판정만 담당하며 렌더·이미지 재사용(이중 레이어 스왑)은 호스트(`ViewerPanel.svelte`) 책임이다.
- 비주얼 트랙 목록은 기존 호스트 동작을 그대로 승계한다(오디오/가이드 트랙 제외). 필터·이펙트 트랙 도입 시 `PREVIEW_VISUAL_TRACK_KINDS`만 갱신하면 호스트 수정 없이 반영된다.
- 렌더/출력 판정(`engine/crates/montacut-media/src/recipe.rs`)과는 별개 축이다. 이 모듈은 미리보기 프레임 선택만 다룬다.
