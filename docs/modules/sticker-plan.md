# INTEGRATION — 몬타컷 스티커 배치 계획 모듈 연결 지점

본체(`~/montacut-publish/`)는 읽기만 했고 수정하지 않았다. 이 폴더의 `sticker-plan.mjs`를
본체 `scripts/sticker/`로 복사해 쓰는 것을 전제로 한다. 외부 패키지·이미지 다운로드 없음.

## 모듈 요약

좌표계는 캔버스 픽셀, 원점 좌상단 `(0,0)`, x 오른쪽 / y 아래쪽. 스티커 `x`/`y`는 회전 전
사각형의 **중심점**, `rotation`은 시계방향 도(degree)이며 `(-180, 180]`로 정규화된다.
모든 함수는 입력을 변경하지 않는 순수 함수다.

- `normalizeRotation(deg)` — 회전 각도 정규화. `NaN`/`Infinity`는 `RangeError`.
- `rotatedBounds({x,y,width,height}, rotationDeg)` — 회전 사각형의 축 정렬 경계 상자(AABB).
- `resolveSafeArea(canvas, safeArea?, margin?)` — 안전영역을 캔버스와 교집합 후 margin만큼 안쪽 축소.
- `clampToSafeArea(sticker, safeArea, {margin?})` — 회전 AABB 기준으로 중심을 안전영역에 클램프.
  안전영역보다 큰 스티커는 해당 축 중앙 배치 + `overflow`/`overflowX`/`overflowY` 표시.
- `validateTiming({startMs,endMs}, {durationMs?,fps?,minDurationMs?})` — 구간 순서·범위·최소 길이 검증,
  `fps` 지정 시 프레임 경계 정렬 경고(`TIMING_FRAME_MISALIGNED`).
- `validateStickerSpec(input, context?)` — id/assetId/x/y/width/height/rotation/opacity/zIndex/flip/
  타이밍 검증·정규화. `assetId` 대신 `src` 별칭 허용. 오류 시 `spec: null`, 경고는 실패로 보지 않음.
- `buildStickerPlan({canvas,durationMs,stickers,safeArea?,safeAreaMargin?,fps?,minDurationMs?,
  clampToSafeArea?,clampTiming?})` — 스티커 배열을 검증·클램프·정렬(`zIndex` 오름차순 →
  `startMs` 오름차순 → 입력 순서)해 배치 계획으로 만든다. 잘못된 스티커는 건너뛰고 `errors`에 남기며,
  중복 id는 `DUPLICATE_ID` 오류, `clampTiming: true`는 구간을 `[0, durationMs]`로 자르고 경고한다.
- `msToFrameIndex(ms, fps)` / `frameToMs(frame, fps)` — 프레임 인덱스 변환(반올림).
- `mapToRenderOverlays(plan, {fps?, atMs?})` — 배치 계획을 렌더 오버레이 목록으로 매핑.
  각 오버레이에 `rect`(중심 기준 좌상단 픽셀), `rotatedBounds`, `startFrame`/`endFrame`(반열린 구간),
  `transform`, `normalized`(캔버스 대비 비율)를 담는다. `endFrame <= startFrame`이면 `startFrame+1`로 보정.
- `activeOverlaysAt(overlaysOrPlan, timeMs)` — `[startMs, endMs)` 반열린 구간 기준 활성 오버레이,
  `zIndex` 오름차순 정렬.

오류/경고 코드는 `ISSUE_CODES`로 고정되어 있고, 항목별 이슈에는 `stickerId`, `index`가 붙는다.
`buildStickerPlan`의 반환은 `{ok, canvas, durationMs, fps, safeArea, safeAreaMargin, stickers,
errors, warnings}`이며 `ok`는 오류가 없을 때만 `true`다.

## 사용 예시

```js
import { buildStickerPlan, mapToRenderOverlays } from './scripts/sticker/sticker-plan.mjs';

const plan = buildStickerPlan({
  canvas: { width: 1080, height: 1920 },
  durationMs: 8000,
  fps: 30,
  safeArea: { x: 40, y: 80, width: 1000, height: 1500 }, // 하단 플랫폼 UI 제외
  safeAreaMargin: 20,
  stickers: [
    {
      id: 'cta', assetId: 'sticker-cta', x: 1000, y: 1700,
      width: 300, height: 160, rotation: 355, opacity: 0.9,
      startMs: 1000, endMs: 5000, zIndex: 3,
    },
  ],
});
if (!plan.ok) console.error(plan.errors);

const render = mapToRenderOverlays(plan, { atMs: 1500 });
for (const overlay of render.activeOverlays) {
  // overlay.rect / overlay.rotationDeg / overlay.opacity / overlay.startFrame / overlay.endFrame
}
```

## 1) InspectorPanel 스티커 편집 UI

- 파일: `src/components/editor/ViewerPanel.svelte` (현재 `overlay-toggles` 토글만 있고 스티커 편집 UI 없음),
  `src/components/editor/InspectorPanel.svelte` (현재 전환 UI 없음).
- `validateStickerSpec`로 입력 필드 오류를 즉시 표시하고, 미리보기 좌표는 `clampToSafeArea` 또는
  `buildStickerPlan` 결과를 사용한다.
- 프레임 단위 타임라인 드래그는 `validateTiming(..., {fps})`로 정렬 경고를 보여주고
  `msToFrameIndex`/`frameToMs`로 스냅한다.

## 2) 엔진 IR 모델 (`engine/crates/montacut-ir/src/model.rs`)

- 현재 `Project`/`Clip`/`Subtitle`만 있고 **스티커(오버레이 이미지) 엔티티와 에셋 타입이 없다**.
  `Subtitle`과 유사한 `Sticker { sticker_id, track_id, tl_range, asset_id, x_px, y_px, width_px,
  height_px, rotation_milli_deg, opacity_micro, z_index, flip_x, flip_y }` 추가(또는 `Transform` 확장)가 필요하다.
- 현재 `Transform`은 `x_micro`, `y_micro`, `scale_x_micro`, `scale_y_micro`, `crop`, `opacity_micro`,
  `keyframes`만 있고 **회전 필드가 없다**. 스티커 회전을 IR로 옮기려면 `rotation_micro`(또는 밀리도) 추가와
  `#[serde(deny_unknown_fields)]` 유지가 필요하다.
- `engine/crates/montacut-media/src/recipe.rs`의 `compute_transform_layout`은 `x_micro`/`y_micro`를
  캔버스 대비 오프셋 비율, `scale_*_micro`를 fit 사각형 대비 배율, `opacity_micro`를 불투명도로 해석한다.
  이 모듈의 `overlay.normalized`(중심/크기 비율)와 `overlay.transform.opacity`를 그대로 대응시키고,
  픽셀 크기는 에셋 원본 크기로 나눠 `scale_*_micro`를 계산하면 된다.
- `engine/crates/montacut-ir/src/validate.rs`에 스티커 타이밍(`tl_range`가 프로젝트 길이 안),
  중복 `sticker_id`, 안전영역 이탈 검증을 추가한다.

## 3) render_host / 렌더 파이프라인 반영

- 파일: `desktop/src/overlay.rs` (`RgbaImage`, `blend_pixel`, `blit_scaled_rgb_into` 등 소프트웨어 합성 유틸),
  `desktop/src/render_host.rs` (로컬 렌더 실행), `desktop/src/preview_surface.rs` (프리뷰 표면).
- 현재 `desktop/src/overlay.rs`의 합성 경로에는 회전·스티커 전용 블렌딩이 없다. `mapToRenderOverlays`의
  `rect`/`rotatedBounds`로 클리핑 영역을 잡고, `rotationDeg`가 0이 아니면 역회전 샘플링(또는
  `Transform` 확장 후 렌더러 회전 지원)을 추가한다. `opacity`는 `blend_pixel`의 알파에 곱한다.
- 내보내기(`engine/crates/montacut-media/src/render.rs`)는 `mapToRenderOverlays`의 `startFrame`/`endFrame`
  반열린 구간으로 스티커 PNG를 해당 프레임에만 합성한다. `fps`는 프로젝트 `Fps`에서 넘기고,
  `frameToMs`/`msToFrameIndex` 규칙(반올림)을 렌더러와 동일하게 맞춘다.
- `desktop/src/render_host.rs`의 `compare_preview_vs_output_cuts`는 현재 오버레이 비활성 비교이므로,
  스티커 합성 경로를 추가하면 프리뷰/출력 비교 대상에 스티커 레이어를 포함할지 별도 정책으로 정한다.

## 4) 타이밍·정렬 규칙 메모

- 표시 구간은 `[startMs, endMs)` 반열린 구간이며 `activeOverlaysAt`도 동일 규칙이다.
- 렌더 프레임은 `Math.round(ms * fps / 1000)` 반올림이고, 0프레임 길이로 접히면 `endFrame = startFrame + 1`.
- `buildStickerPlan`은 `zIndex` 오름차순(뒤→앞)으로 정렬하므로 렌더러는 배열 순서대로 그리면 된다.
- 안전영역은 `resolveSafeArea`에서 캔버스와 교집합하므로 캔버스 밖 safeArea를 줘도 안전하게 축소된다.
