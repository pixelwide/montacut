# 연결 지점 (monta-still-frame-export-ui-prep)

DOM·플랫폼 의존 없는 순수 ESM 계획 모듈. 재생 헤드 위치의 프레임을 PNG/JPEG 스틸 이미지로 저장하는 파일명·포맷·품질·해상도·색공간/알파 안내·미디어 풀 재가져오기 계획을 계산한다. 실제 파일 쓰기/인코딩은 호스트가 `plan`을 받아 수행한다. 모든 반환 상태/계획은 동결(불변)이며 입력을 변경하지 않는다.

## 파일
- 모듈: `src/modules/still-frame-export.mjs`
- 테스트: `src/modules/still-frame-export.test.mjs`
- 통합 시 권장 네임스페이스: `stillFrameExport`
  - `src/index.mjs`에 `export * as stillFrameExport from './modules/still-frame-export.mjs';`

## 연결 지점
- **카메라 아이콘 버튼**: `getStillFrameExportView(stateOrPlan)`의 `icon: "camera"`, `label: "프레임 저장"`, `toggles.transparentBackground.available/enabled`, `toggles.addToMediaPool.enabled`를 그대로 버튼·토글에 연결. 텍스트 화면 없이 아이콘 중심 흐름 유지.
- **저장 계획 생성**: `createStillFrameExportPlan(input)`.
  - 입력: `{ projectName, fps, frame | timecode, sourceWidth, sourceHeight, timelineWidth?, timelineHeight?, format?, quality?, resolutionMode?, transparentBackground?, backgroundColor?, colorSpace?, outputDir?, existingFileNames?, addToMediaPool?, mediaPoolStillDurationSeconds?, platform? }`
  - 파일명: `프로젝트명_타임코드.ext` (예: `내_프로젝트_00-00-01-15.png`). 타임코드는 파일명 안전 구분자 `-` 사용, 표시용은 `:`.
  - 중복 시 `_2`, `_3` 순번 부여. 대소문자 무시·NFC 정규화·경로 성분 제거 후 비교.
  - 포맷: `png`(확장자 `.png`), `jpeg`/`jpg`(정규화 `jpeg`, 확장자 `.jpg`). JPEG 품질 기본 90, 1~100 정수. PNG 계획의 `quality`는 `null`.
  - 해상도: `original`(원본), `timeline`(타임라인), `half`(원본의 절반, 최소 1px).
  - 반환: `fileName`, `outputPath`, `format`, `quality`, `resolution`, `position`, `colorAndAlpha`, `encoder`, `mediaPool`, `platform` 등.
- **파일명만 단독 계산**: `createStillFileName({ projectName, fps, frame | timecode, format, existingFileNames })` → `{ fileName, sequence, ... }`.
- **색공간·알파 안내**: `getColorAndAlphaGuidance({ format, colorSpace, transparentBackground, backgroundColor })`.
  - `canPreserveTransparency`: PNG + 투명 배경 켜짐일 때만 `true`. JPEG는 알파가 없어 항상 `false`(`alphaMode: "flatten"`), `backgroundColor`로 합성.
  - `colorSpace`: `srgb`(기본), `display-p3`, `source`. JPEG+Display P3는 sRGB 권장 안내를 `notes`에 포함.
  - `notes`: UI 안내 문구로 그대로 사용 가능한 문자열 배열.
- **미디어 풀 스틸 재가져오기**: 계획의 `mediaPool`을 사용. `addToMediaPool: true`면 `mediaPool.enabled === true`이고 `mediaPool.clip`은 `{ type: "still", fileName, filePath, frame, fps, width, height, durationSeconds, durationFrames }`. 기본 길이 5초(설정 가능). 호스트는 저장 완료 후 이 클립을 미디어 풀에 추가.
- **플랫폼 경계**: 파일 하단 PLATFORM ADAPTER 구역에 분리.
  - 맥 전용 목록: `listMacOnlyFeatures()` (`defaultOutputDir: ~/Movies/MontaCut/Stills`, 단축키 `Cmd+Shift+S`, 인코더 id `imageio-png`/`imageio-jpeg`, 구분자 `/`).
  - 경로 조합: `joinOutputPath(outputDir, fileName, platform = "mac")`.
  - 교체 지점: `PLATFORM_ADAPTERS` / `getPlatformAdapter(platform)`. 현재 지원 플랫폼은 `mac`만이며, Windows/Linux는 미구현(추후 어댑터 추가로 교체).
- **AI/API·레시피**:
  - 상태 생성: `createStillFrameExportState(input)`.
  - 명령 실행: `executeStillFrameExportCommand(state, command)` → 새 상태. 명령 타입: `setProjectName`, `setFormat`, `setQuality`, `setResolution`, `setPosition`(`frame` 또는 `timecode`), `setTransparentBackground`, `setBackgroundColor`, `setColorSpace`, `setOutputDir`, `setExistingFileNames`, `setAddToMediaPool`, `setMediaPoolStillDuration`.
  - 레시피 실행: `runStillFrameExportRecipe(input, recipeOrJson)` → 최종 `plan`. `recipe = { version: 1, steps: [...] }`.
  - 명령·레시피는 `createStillFrameExportPlan`과 동일한 순수 계산을 호출하므로 결과가 일치한다.

## 레시피 예시
```json
{
  "version": 1,
  "steps": [
    { "type": "setProjectName", "projectName": "Recipe Clip" },
    { "type": "setFormat", "format": "jpeg" },
    { "type": "setQuality", "quality": 88 },
    { "type": "setResolution", "mode": "half" },
    { "type": "setPosition", "timecode": "00:00:00:12" },
    { "type": "setColorSpace", "colorSpace": "srgb" },
    { "type": "setAddToMediaPool", "enabled": true }
  ]
}
```

## 오류 계약
잘못된 입력은 `TypeError`(타입 오류: 문자열 아님·NaN·null·불리언 아님 등) 또는 `RangeError`(범위/형식 오류: 빈 프로젝트명, 음수 프레임·타임코드, 알 수 없는 포맷·해상도·색공간·플랫폼·명령, 품질 범위 밖, 잘못된 타임코드 등)로 거부한다.

## export 이름 충돌 확인 (본체 미수정, 읽기 전용 확인)
- 기준 스냅샷 `cb-work/monta-integrate-batch-bi`: `src/modules/` 227개, `src/index.mjs` 네임스페이스 227개.
- `still-frame-export` 파일명 및 `stillFrameExport` 네임스페이스 모두 미존재, `still`/`frame-export` 관련 기존 모듈 없음 → 충돌 없음.

## 검증 증거
`node --test` (프로젝트 루트): 27 tests, 27 pass, 0 fail.
