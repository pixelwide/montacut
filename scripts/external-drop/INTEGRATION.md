# 몬타컷 외부 파일 드래그앤드롭 수정 — 통합 안내

## 증상과 원인
- 증상: 맥앱 편집 화면에 Finder에서 영상 파일을 드롭하면 클립이 배치되지 않고 웹뷰가 파일로 이동해 바로 재생됨.
- 원인:
  1. `TimelineDom.svelte`의 드롭 핸들러는 내부 자산 JSON(`application/montacut-asset`)만 처리한다.
  2. 전역 `dragover`/`drop` `preventDefault()`가 없어 웹뷰 기본 파일 열기 동작이 남아 있다.
  3. wry `WebViewBuilder`에 `with_drag_drop_handler`가 없어 macOS WKWebView가 Finder 파일 드롭을 OS 기본 동작으로 넘긴다.
  4. 앱 세션 안에서 외부 파일을 현재 프로젝트 자산 풀에 등록하는 호출 경로가 없었다.

## 수정 요약
1. **웹뷰 기본 동작 차단 (이중 방어)**
   - `src/components/editor/EditorShell.svelte`: 전역 `dragover`/`drop`에서 `preventDefault()`, 파일 드롭은 `dropEffect='copy'`.
   - `desktop/src/platform_drag_drop.rs` + `desktop/src/bin/montacut_desktop.rs`: wry `with_drag_drop_handler` 설치. 파일 드래그 Enter/Over/Drop에서 `true`를 반환해 OS 기본 이동/재생을 막고, 드롭 경로·좌표를 `montacut:external-drop` CustomEvent로 에디터에 전달.
2. **기존 자산 등록 경로 재사용**
   - `desktop/src/project_host.rs::import_media_files`: 기존 `ingest_manifest` + `probe_to_media_asset` 경로로 프로브·해시·길이를 계산하고, 기존 canonical `ManualCommand` 파이프라인에 추가한 `AddAsset`으로 현재 세션에 등록한다.
   - `media_root` 밖의 파일은 `<media_root>/imported/`로 복사해 기존 상대경로 규칙을 유지한다. `media_root`가 없으면 `<cache_dir>/media`를 사용하고 `media_root`로 설정한다.
   - 영상·오디오·이미지 확장자 지원. 이미지는 5초 길이 스틸 자산으로 등록한다.
3. **기존 클립 배치 명령 경로 재사용**
   - `src/lib/editor/externalDrop.ts::buildExternalDropPlacements`가 기존 `DropAssetOverwrite` 포인터 인텐트를 생성한다.
   - 드롭이 타임라인 트랙 위이면 드롭 X 좌표(190px 트랙 헤더 보정, 스크롤/줌 반영)와 스냅 규칙으로 시작 프레임을 계산해 그 위치에 배치한다.
   - 여러 파일은 같은 트랙에서 드롭 지점부터 길이만큼 순차 배치된다. 오디오/영상이 트랙 종류와 다르면 기존 트랙 순서에서 호환 트랙(오디오는 가이드 제외 우선)으로 배치한다.
   - 미디어 빈이나 타임라인 밖에 떨어뜨리면 자산 등록만 하고 클립은 만들지 않는다.
4. **여러 파일 + 미지원 확장자 표시**
   - 지원 확장자는 `SUPPORTED_MEDIA_EXTENSIONS`에 정의(영상/오디오/이미지). 지원하지 않거나 확장자가 없으면 조용히 버리지 않고 상태 배너에 `파일명: 지원하지 않는 파일 형식(...)` 이유를 표시한다.
   - 백엔드도 같은 규칙으로 검증해 API 직접 호출 시 거부 사유를 `rejected[]`로 돌려준다.
5. **AI/API·레시피 경로**
   - `POST /api/media/import` (`{"paths":["..."]}`) → 기존 ingest + `AddAsset` 커맨드 파이프라인 실행. 응답에 `assets`, `rejected`, 최신 `project`/`hashes`/`pre_render_gate` 포함.
   - 배치는 기존 `POST /api/session/pointer`의 `DropAssetOverwrite`를 그대로 호출한다.
   - 순수 모듈 `buildExternalDropRecipe(input)`로 UI와 동일한 분류·배치 계획을 결정적 JSON 레시피로 얻는다.

## 건드린 파일
- `src/lib/editor/externalDrop.ts` (신규): DOM 없는 드롭 분류·좌표·트랙 선택·스냅·`DropAssetOverwrite` 계획·상태 문구·AI 레시피.
- `src/lib/editor/api.ts`: `importMediaFiles()` 및 응답 타입.
- `src/components/editor/EditorShell.svelte`: 전역 drag/drop 방지, wry 네이티브 드롭 이벤트 수신, 가져오기→배치 오케스트레이션, 거부 사유 상태 배너.
- `src/components/editor/TimelineDom.svelte`: 트랙 행에 `data-track-id`/`data-track-kind` 추가(드롭 대상 판별용). 기존 내부 자산 드롭 경로 유지.
- `desktop/src/platform_drag_drop.rs` (신규): wry 드래그드롭 핸들러와 JS 이벤트 스크립트. macOS WKWebView 기준 구현(비맥은 동일 wry 계약 폴백, 미검증).
- `desktop/src/bin/montacut_desktop.rs`: wry 핸들러 설치, `HostEvent::ExternalFilesDropped`를 웹뷰 JS 이벤트로 전달.
- `desktop/src/server.rs`: `HostEvent::ExternalFilesDropped`, `POST /api/media/import` 라우트/핸들러.
- `desktop/src/lib.rs`: `platform_drag_drop` 모듈 노출.
- `desktop/src/project_host.rs`: `import_media_files()` (기존 ingest/probe 재사용 + 파일 복사 + `AddAsset` 커밋).
- `engine/crates/montacut-core/src/command.rs`: `ManualCommand::AddAsset { asset }` 추가.
- `engine/crates/montacut-core/src/manual.rs`: `AddAsset` 실행(중복 id/0 길이 거부, 자산 추가, 기존 impact/diff/undo 경로 사용).
- `engine/crates/montacut-core/src/impact.rs`: `AddAsset` impact 분기.
- `engine/crates/montacut-media/src/probe.rs`: 이미지 파일 프로브 시 VFR 패킷 검사 생략, `probe_to_media_asset`의 `MediaKind::Image` 변환(5초 스틸).
- `scripts/external-drop/external-drop.test.mjs` (신규): 드롭 처리 로직 `node --test` 단위 테스트 11개.
- `scripts/external-drop/node-test.log` (신규): 통과 로그.
- `scripts/external-drop/INTEGRATION.md`, `INTEGRATION.md` (신규): 본 문서.

## 본체 통합 방법
본체 main은 수정·커밋하지 않았다. 별도 통합 단위에서 아래를 적용한다.
1. 위 변경 파일을 본체 동일 경로에 반영한다(신규 파일 포함).
2. `desktop/Cargo.toml` 변경은 없다. `desktop/Cargo.lock`은 커밋하지 않아도 된다(빌드 시 cargo가 재정렬할 수 있음).
3. 프론트엔드 타입/체크:
   - `npm run check` (0 errors)
4. 데스크톱 컴파일 확인:
   - `cd desktop && cargo check` (통과, 경고는 기존 코드 기준)
5. 테스트:
   - `node --test scripts/external-drop/external-drop.test.mjs`
   - 통과 로그: `scripts/external-drop/node-test.log` (11 pass / 0 fail).
6. 데스크톱 빌드 후 Finder에서 영상·오디오·이미지 다중 드롭을 확인한다:
   - 미디어 빈 위 드롭: 웹뷰 이동 없이 자산만 등록.
   - 타임라인 트랙 위 드롭: 해당 위치(또는 호환 트랙)에 클립 배치.
   - `.txt` 등 미지원 파일 동시 드롭: 상태 배너에 이유 표시.

## API/레시피 예시
```http
POST /api/media/import
Content-Type: application/json

{"paths":["/absolute/path/clip.mov","/absolute/path/song.wav"]}
```
응답의 `assets[].asset_id`/`duration`으로 기존 포인터 명령을 호출한다.
```http
POST /api/session/pointer
Content-Type: application/json

{"DropAssetOverwrite":{"track_id":"trk_v1","target_time":{"num":60,"timebase":30,"rate_den":1},"duration":{"num":60,"timebase":30,"rate_den":1},"asset_id":"ast_drop_clip","src_range":{"start":{"num":0,"timebase":30,"rate_den":1},"end":{"num":60,"timebase":30,"rate_den":1}},"new_clip_id":"clp_drop_recipe_0","role_hint":"other","snap_targets":[]}}
```

## 주의점
- **macOS 기준 개발**: 네이티브 드래그드롭은 macOS WKWebView에서 검증된 wry 계약을 사용한다. Windows/Linux는 같은 wry 핸들러 시그니처로 컴파일되지만 실제 드롭 동작은 미검증이다.
- **파일 복사**: `media_root` 밖 파일은 `<media_root>/imported/`에 복사된다. 같은 이름이 있으면 `_2`, `_3` 접미사를 붙인다. 같은 `rel_path`가 이미 프로젝트에 있으면 기존 자산을 재사용한다.
- **이미지**: `ffprobe`가 이미지 스트림을 읽을 수 있어야 하며, 등록 길이는 시퀀스 fps 기준 5초다.
- **중복 이벤트 방지**: wry 네이티브 드롭과 DOM 드롭이 동시에 올 경우 800ms 가드로 한 번만 처리한다. 내부 자산 드래그(`application/montacut-asset`)는 `files.length === 0`이라 기존 TimelineDom 핸들러가 그대로 처리한다.
- **AddAsset**: 자산 풀 등록도 기존 `ManualCommand` 파이프라인(개정/해시/Undo)을 타도록 최소 변형만 추가했다. 클립 배치는 새 명령을 만들지 않고 기존 `DropAssetOverwrite`를 사용한다.
- **미지원 확장자**: 프론트에서 먼저 거르고 사유를 표시하며, API 직접 호출 시에도 백엔드가 같은 사유로 `rejected[]`에 넣는다.
