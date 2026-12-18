# 몬타컷 빈 프로젝트 첫 화면 가져오기 CTA UI 연결 가이드

모듈 위치: `src/modules/empty-project-import-cta/`
테스트: `node --test` (루트 `package.json`의 `npm test`)

DOM·파일시스템·타이머 의존 없는 순수 ESM 모듈이다. 맥 기준 Node에서 그대로 import 한다.
본체 `main` 수정·병합·push는 하지 않았고, 모듈·테스트·이 문서만 산출했다.

## 1. 모듈 구성

| 파일 | 역할 |
| --- | --- |
| `errors.mjs` | 공통 오류(`ImportCtaError`, `error.code` 분기) |
| `platform.mjs` | 맥 기준 플랫폼 경계(경로 정규화, 단축키 표기, 파일 선택 라벨, 맥 전용 기능 목록) |
| `formats.mjs` | 지원 형식 목록·`accept` 속성·짧은 안내 문구, 파일 분류·중복 제거 |
| `drop-targets.mjs` | 드롭 영역 판정(`resolveDropTarget`)과 드롭 역할 계약(재생 시작 안 함) |
| `model.mjs` | 첫 화면 상태·리듀서·드래그 강조·타임라인 전환·재생 클릭 소비·뷰 모델·직렬화 |
| `index.mjs` | 배럴 export (이름 충돌 없음 테스트로 검증) |

## 2. 본체 연결 지점

1. **빈 프로젝트 첫 화면 (`src/components/editor/EditorShell.svelte`)**
   - 프로젝트 로드 직후 미디어 유무로 `createInitialState({ hasMedia })`를 만든다.
   - `buildImportCtaViewModel(state, { platform })` 결과를 렌더링한다.
     - `model.dropzone.visible`이면 드래그앤드롭 영역과 `title`·`hint`·`accept`를 표시한다.
     - 같은 화면에 `model.filePickerCta.visible`이면 파일 선택 CTA 버튼을 나란히 노출한다.
       라벨은 `label`, 단축키는 `shortcut`(맥 `⌘O`), 접근성 라벨은 `ariaLabel`을 그대로 쓴다.
     - `model.dropHighlighted`가 `true`일 때 드롭 영역 테두리·배경 강조를 적용한다.
     - `model.error`/`model.rejected`가 있으면 첫 화면 안에 짧은 안내로 표시한다.
   - 파일 선택 CTA 클릭은 `reduceImportCta(state, { type: 'select-files', files })`로 보낸다.
     파일 배열은 `{ name, path? }` 형태면 충분하다(브라우저 `File`은 `name`, 데스크톱 경로는 `path`).

2. **드래그앤드롭·드롭 대상 판정 (`EditorShell.svelte`, `ViewerPanel.svelte`, `TimelineDom.svelte`)**
   - 렌더 시 각 드롭 영역의 화면 좌표 사각형을 모아 `regions` 배열로 넘긴다.
     `{ id, role, rect: { x, y, width, height } }` 형식이며 배열 뒤쪽이 z-order 상위다.
     `role`은 `DROP_ROLES`의 `import-dropzone`·`preview`·`timeline`·`play-button` 중 하나다.
   - `dragenter`/`dragover`에서 `resolveDropTarget({ x: event.clientX, y: event.clientY }, regions)`로
     대상을 판정한 뒤 그 결과를 그대로 `target`으로 넘긴다.
     ```js
     reduceImportCta(state, { type: 'drag-enter', target }); // 또는 'drag-over'
     reduceImportCta(state, { type: 'drag-leave' });
     reduceImportCta(state, { type: 'drop', target, files });
     ```
   - `dragenter`/`dragleave`는 중첩 요소에서 여러 번 발생하므로 리듀서의 `dragDepth`를 그대로 쓴다.
     강조 여부는 `isDropHighlighted(state)` 또는 `model.dropHighlighted`만 본다.
   - 드롭 대상 판정은 **드롭을 항상 가져오기(`action: 'import'`)로 해석**하며 `startsPlayback`은 항상 `false`다.
     미리보기·재생 버튼 위에 놓아도 재생이 아니라 가져오기로 처리한다.

3. **드롭이 재생으로 오인되지 않게 하는 클릭 처리 (`ViewerPanel.svelte`)**
   - 드롭 직후 브라우저가 같은 제스처로 클릭을 보낼 수 있으므로, 미리보기/재생 영역의 클릭 핸들러는
     재생 토글 전에 `handlePlaybackClick(state)`를 호출한다.
   - `play === false`이면 드롭 직후 클릭이므로 재생을 토글하지 않고 상태만 갱신한다.
   - `play === true`는 타임라인 화면의 일반 클릭일 때만 나온다. 빈 화면에서는 항상 `false`다.

4. **가져오기 실행과 완료 전환 (`EditorShell.svelte`, 미디어 가져오기 계층)**
   - 리듀서 효과 `effects` 중 `{ type: 'import-files', source, files, targetId, startsPlayback: false }`를 받아
     실제 파일 읽기/미디어 풀 추가를 시작한다. `source`는 `'drop'` 또는 `'picker'`다.
   - 완료 시 `reduceImportCta(state, { type: 'import-complete', imported })`를 호출하면
     화면이 `timeline`으로 바뀌고 `show-timeline` 효과가 나온다. 이때 타임라인 패널에 포커스를 주고
     첫 클립/플레이헤드를 보여주면 자연스럽다.
   - 실패 시 `{ type: 'import-failed', code, message }`, 사용자가 취소하면 `{ type: 'cancel-import' }`를 보낸다.
     실패는 빈 프로젝트면 첫 화면으로, 미디어가 있던 프로젝트면 타임라인으로 복귀한다.
   - 가져오기 중 드롭·파일 선택 이벤트는 리듀서가 무시하므로 버튼 비활성화는 `model.importing.visible`로 판단한다.

5. **지원 형식 안내 (`formats.mjs`)**
   - 지원 확장자는 본체 `src/lib/editor/api.ts`의 경로 검증 정규식과 같은 집합이다:
     영상 `mp4·mov·mkv·webm·avi`, 오디오 `wav·mp3·m4a`.
   - 첫 화면에는 `SUPPORTED_FORMAT_HINT`(한 줄, 점 없음)만 짧게 보여주고, `<input type="file">`에는
     `ACCEPT_ATTRIBUTE`를 붙인다. 실제 디코딩·인코더 차이는 본체 엔진/플랫폼 경계 뒤에 둔다.

6. **저장·재개·초기화**
   - `serializeImportCtaState(state)` / `deserializeImportCtaState(json)`로 상태를 JSON 왕복한다.
     손상된 값은 `INVALID_SERIALIZATION`으로 거부한다.
   - 프로젝트를 닫거나 새로 시작할 때 `{ type: 'reset', hasMedia: false }`로 초기화한다.

## 3. 상태·전이 계약

```js
{
  version: 1,
  screen: 'empty' | 'importing' | 'timeline',
  hasMedia: false,
  dragDepth: 0,
  hoverTarget: null,          // resolveDropTarget 결과(파일 수용 대상만)
  pendingFiles: [],           // 가져오기 중인 지원 파일 { name, path, kind, extension }
  rejectedFiles: [],          // 미지원 파일 { name, path, extension, reason }
  importedCount: 0,
  error: null,                // { code, message }
  suppressNextPlaybackClick: false,
}
```

- `empty` → (`drag-enter`/`drag-over`) 강조 → (`drop` 또는 `select-files`) `importing`
  → (`import-complete`) `timeline`
- `importing` → (`import-failed`/`cancel-import`) `empty`(또는 미디어가 있으면 `timeline`)
- 지원 파일이 하나도 없으면 화면을 유지하고 `error.code = 'NO_SUPPORTED_FILES'`를 남긴다.
- 모든 리듀서 호출은 입력 상태를 변경하지 않고 `{ state, effects }`를 반환한다.
  변경이 없으면 같은 상태 객체를 돌려준다.
- 오류 코드: `INVALID_INPUT`, `INVALID_EVENT`, `INVALID_TRANSITION`,
  `INVALID_SERIALIZATION`, `UNSUPPORTED_PLATFORM`.

## 4. 플랫폼 경계 (맥 기준)

- `PLATFORM_RULES.darwin.baseline === true`, `macOnly === true`로 맥 기준임을 표시한다.
- 경로 정규화(NFC, `\`→`/`, 연속 `/` 축소, 끝 `/` 제거)와 대소문자 무시 비교는
  `getPlatformAdapter(platform).normalizePath/pathKey`만 사용한다.
- 파일 선택 단축키 표기(`⌘O`)와 라벨은 어댑터의 `filePickerShortcutDisplay`·`pickerLabel`만 사용한다.
  UI 컴포넌트에서 `⌘`나 `'파일 선택'`을 직접 하드코딩하지 않는다.
- 맥 전용 표시·목록화가 필요한 곳은 `MAC_ONLY_FEATURES`(Finder 드롭, 파일 선택 시트,
  수정자 단축키, 파일명 NFC 정규화)를 사용한다.
- 현재 지원 플랫폼은 `darwin`뿐이며 다른 플랫폼은 `UnsupportedPlatformError`를 던진다.
  Windows/Linux 어댑터는 지금 빌드·테스트하지 않으며, 추가 시 `platform.mjs`의 `PLATFORM_RULES`만 확장한다.

## 5. 검증

- `node --test` 실행 결과 **28개 테스트 전원 통과**.
- export 이름 충돌 없음 테스트가 모듈 파일 export와 `index.mjs` 배럴 export가 1:1이며 중복이 없음을 확인한다.
- 커버 범위: 플랫폼 경계, 지원 형식 안내/분류, 드롭 대상 판정(겹침·바깥·재생 버튼),
  빈 화면 뷰 모델, 중첩 드래그 강조, 드롭→가져오기 효과(재생 효과 없음),
  드롭 직후 클릭 재생 억제, 미지원/중복 파일, 파일 선택 CTA, 완료→타임라인 전환,
  실패/취소/리셋, 직렬화 왕복과 손상 상태 거부.
