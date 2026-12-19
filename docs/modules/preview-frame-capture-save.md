# INTEGRATION — preview-frame-capture-save.mjs

미리보기 현재 프레임을 이미지로 저장할 때의 판정(파일명·형식/품질·출력 크기·오버레이 토글·덮어쓰기 확인)을 계산하는 DOM·플랫폼 비의존 순수 ESM 모듈. 실제 캔버스 렌더/파일 쓰기/인코딩은 호스트가 `plan`을 받아 수행한다. 모든 반환 상태/계획은 동결(불변)이며 입력을 변경하지 않는다. 맥 기준 개발·검증만 수행했고 플랫폼 전용 값은 파일 하단 PLATFORM ADAPTER 구역에 분리했다.

## 파일
- 모듈: `src/modules/preview-frame-capture-save.mjs`
- 테스트: `src/modules/preview-frame-capture-save.test.mjs`
- 테스트 스크립트: `package.json` (`npm test` → `node --test`)
- 통합 시 권장 네임스페이스: `previewFrameCaptureSave`
  - `src/index.mjs`에 `export * as previewFrameCaptureSave from './modules/preview-frame-capture-save.mjs';`

## 연결 지점
- **카메라 아이콘 버튼**: `getCaptureSaveView(state)`의 `icon: "camera"`, `iconButton`(icon/label/tooltip)을 작은 카메라 아이콘 버튼에 그대로 연결. 텍스트 화면 없이 아이콘 중심 흐름 유지.
  - `toggles.guides` / `toggles.safeArea`의 `icon`·`label`·`enabled`를 오버레이 토글 아이콘에 연결.
  - `sizeLabel`, `orientationLabel`, `qualityLabel`, `formatOptions`, `saveButton.requiresOverwriteConfirm`를 상태 표시/저장 버튼에 사용.
- **파일명 생성**: `createCaptureFileName({ projectName, fps, frame | timecode, format, quality, existingFileNames, conflictPolicy })`
  - 파일명: `프로젝트명_타임코드.ext` (예: `내_프로젝트_00-00-01-15.png`). 타임코드는 파일명 안전 구분자 `-`, 표시용은 `:`.
  - 충돌 시 기본 `conflictPolicy: "sequence"`로 `_2`, `_3` 순번 부여. 대소문자 무시·NFC 정규화·경로 성분 제거 후 basename 비교.
  - `conflictPolicy: "overwrite"`면 기본 파일명 유지, 기존 파일이 있을 때 `overwriteRequired: true`.
- **형식·품질 검증**:
  - `normalizeCaptureFormat`: `png` / `jpg`(`jpeg`·`.jpg` 별칭 정규화 `jpg`). 확장자 `.png`/`.jpg`, MIME `image/png`/`image/jpeg`.
  - `validateCaptureQuality(format, quality)`: JPG는 정수 1..100(기본 90), PNG는 `null`(품질 미적용). PNG에도 숫자를 넘기면 범위 검증은 수행.
  - `getCaptureFormatMeta`, `resolveCaptureFormatOptions`로 UI/인코더 메타 조회.
- **출력 크기 계산**: `resolveOutputSize({ canvas | canvasWidth/canvasHeight, scale?, maxEdge?, orientation? })`
  - 캔버스 해상도·종횡비 기준. `orientation`은 `landscape`/`portrait`/`square`로 자동 판정(가로/세로/정사각 라벨 포함).
  - `scale`: `"full"`(1) / `"half"`(0.5) / `"quarter"`(0.25) 또는 0.25..2 숫자.
  - `maxEdge`: 긴 변 상한. 비율 유지하며 정수 픽셀로 반올림, 최소 1px. 적용 여부 `maxEdge.applied`.
  - 반환: `width`, `height`, `orientation`, `orientationLabel`, `aspect: { width, height, ratio, decimal }`, `scale: { requested, effective, mode }`, `maxEdge: { limit, applied }`, `pixelCount`.
- **가이드·안전영역 오버레이 토글 판정**: `resolveOverlayDecision({ includeGuides, includeSafeArea })`
  - 기본값 둘 다 `false`(깨끗한 프레임). 결과: `enabled`, `layers`(`guides`/`safeArea`), `captureMode`(`clean-frame` | `composited-with-overlay`), `summary`.
  - 호스트는 `captureMode === "composited-with-overlay"`일 때만 미리보기 오버레이 레이어를 캔버스에 합성해 캡처한다.
- **덮어쓰기 확인**:
  - `resolveOverwriteConfirmation({ fileName, existingFileNames })` → `{ exists, matchedFileName, requiresConfirmation }`. 저장 직전 임의 파일명 확인용.
  - 계획의 `overwrite`: `{ policy, collision, matchedFileName, requiresConfirmation, fileName }`. `requiresConfirmation`이 `true`면 저장 전 확인 다이얼로그를 띄운다.
- **계획 생성**:
  - `createCaptureSaveState(input)` → 정규화·동결 상태.
  - `createCaptureSavePlan(input)` / `getCaptureSavePlan(state, { platform? })` → `fileName`, `outputPath`, `format`, `quality`, `position`, `size`, `overlay`, `overwrite`, `encoder: { id, quality }`, `platform`, `state` 포함 동결 계획.
  - 상태 입력 주요 키: `projectName`, `fps`, `frame` | `timecode`, `format`, `quality`, `canvas: { width, height }`, `scale`, `maxEdge`, `includeGuides`, `includeSafeArea`, `outputDir`, `existingFileNames`, `onConflict`.
- **AI/API·레시피**:
  - 명령 실행: `executeCaptureSaveCommand(state, command)` → 새 상태(불변).
  - 명령 타입: `setProjectName`, `setFormat`, `setQuality`, `setFrame`, `setTimecode`, `setFps`, `setCanvasSize`, `setScale`, `setMaxEdge`, `setIncludeGuides`, `setIncludeSafeArea`, `setOutputDir`, `setExistingFileNames`, `setOnConflict`.
  - 레시피 실행: `runCaptureSaveRecipe(input, recipeOrJson)` → 최종 `plan`. `recipe = { version: 1, steps: [...] }`(객체 또는 JSON 문자열).
  - 명령·레시피는 `createCaptureSavePlan`과 동일한 순수 계산을 호출하므로 결과가 일치한다.
- **저장/복원**: `serializeCaptureSaveState(state)`(JSON 문자열), `deserializeCaptureSaveState(jsonOrObject)`(`kind`/`version` 검증, 손상 입력 예외). 라운드트립 동일.
- **플랫폼 경계**:
  - `getCapturePlatformAdapter(platform = "mac")`, `listMacOnlyCaptureFeatures()`, `joinCapturePath(outputDir, fileName, platform)`.
  - 맥 전용 목록(`listMacOnlyCaptureFeatures()`): 기본 저장 폴더 `~/Movies/MontaCut/Captures`, 단축키 `Cmd+Shift+C`, 인코더 id `imageio-png`/`imageio-jpeg`, 경로 구분자 `/`.
  - 현재 지원 플랫폼은 `mac`만. Windows/Linux는 미구현이며 어댑터 추가로 교체(현재는 `RangeError`).

## 공개 API 요약
- 상수: `PREVIEW_FRAME_CAPTURE_SAVE_VERSION`, `CAPTURE_STATE_KIND`, `CAPTURE_PLAN_KIND`, `CAPTURE_FORMATS`, `SUPPORTED_CAPTURE_FORMATS`, `CAPTURE_QUALITY_MIN/MAX`, `DEFAULT_CAPTURE_FORMAT/QUALITY`, `CAPTURE_SCALE_MODES/FACTORS/MIN/MAX`, `CAPTURE_ORIENTATIONS`, `CAPTURE_ORIENTATION_LABELS`, `CAPTURE_CONFLICT_POLICIES`, `DEFAULT_CONFLICT_POLICY`, `DEFAULT_OVERLAY_TOGGLES`, `DEFAULT_CAPTURE_FPS`, `DEFAULT_CAPTURE_CANVAS`, `CAPTURE_PLATFORM_ADAPTERS`, `MAC_ONLY_CAPTURE_FEATURES`
- 검증/변환: `normalizeCaptureFormat`, `getCaptureFormatMeta`, `validateCaptureQuality`, `resolveCaptureFormatOptions`, `validateCaptureProjectName`, `validateCaptureFps`, `formatCaptureTimecode`, `parseCaptureTimecode`, `resolveCapturePosition`, `resolveOverwriteConfirmation`, `normalizeCaptureScale`
- 계산: `createCaptureFileName`, `resolveOutputSize`, `resolveOverlayDecision`
- 상태/계획/뷰: `createCaptureSaveState`, `createCaptureSavePlan`, `getCaptureSavePlan`, `getCaptureSaveView`
- AI/API: `executeCaptureSaveCommand`, `runCaptureSaveRecipe`
- 저장/복원: `serializeCaptureSaveState`, `deserializeCaptureSaveState`
- 플랫폼: `getCapturePlatformAdapter`, `listMacOnlyCaptureFeatures`, `joinCapturePath`

## 레시피 예시
```json
{
  "version": 1,
  "steps": [
    { "type": "setProjectName", "projectName": "릴스 캡처" },
    { "type": "setFormat", "format": "jpg", "quality": 88 },
    { "type": "setTimecode", "timecode": "00:00:01:15" },
    { "type": "setCanvasSize", "canvas": { "width": 1080, "height": 1920 } },
    { "type": "setScale", "scale": "half" },
    { "type": "setIncludeSafeArea", "enabled": true }
  ]
}
```

## 오류 계약
잘못된 입력은 `TypeError`(타입 오류: 문자열/숫자/불리언/객체 아님, NaN, 필수 명령 필드 누락 등) 또는 `RangeError`(범위·형식 오류: 빈 프로젝트명, 잘못된 타임코드·fps·캔버스·스케일·maxEdge·품질 범위, 알 수 없는 포맷/방향/충돌 정책/명령/키/버전/플랫폼, 손상 JSON 등)로 거부한다.

## export 이름 충돌 확인 (본체 미수정, 읽기 전용 확인)
- 기준 스냅샷 `monta-integrate-batch-br`: `src/modules/` 249개, `src/index.mjs` 네임스페이스 249개.
- `preview-frame-capture-save.mjs` 파일명 미존재, `previewFrameCaptureSave` 네임스페이스 미존재.
- 모듈 공개 export 47개 식별자 전체를 스냅샷 `src/modules/**/*.mjs`에서 검색 → 0건 충돌.

## 검증 증거
`node --test` (프로젝트 루트): 32 tests, 32 pass, 0 fail.
