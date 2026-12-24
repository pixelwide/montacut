# p65 자동편집 레시피·호출 계약 (2026-12-25)

- 계약 모듈(JS): `src/modules/p65-batch-command-contract.mjs`
- 서버 실행 어댑터: `desktop/src/server.rs` (`POST /api/autoedit/recipe`, `POST /api/mcp/tools/call`)
- 계약 검증(Rust): `desktop/src/autoedit_host.rs`
- 단위 테스트: `tests/p65-autoedit-recipe.test.mjs`, `desktop/src/autoedit_host.rs` 테스트
- 실증: `evidence/p65-autoedit-contract/verify.json` (합성 소재, 15/15 PASS)

## 1. 입력 계약 (`montacut.auto-edit`, version 1)

정규화 함수 `normalizeAutoEditRecipe(input)`가 아래 형태로 고정한다(JSON-safe·결정적).

```json
{
  "version": 1,
  "kind": "montacut.auto-edit",
  "recipeId": "autoedit_synth_1",
  "clips": [
    { "clipId": "clp_a", "assetId": "ast_clip_a", "srcRange": { "start": 0, "end": 75 }, "role": null }
  ],
  "sound": { "assetId": "ast_master", "clipId": null, "role": "master_audio" },
  "rules": {
    "placement": "sequential",
    "startFrame": 0,
    "gapFrames": 0,
    "soundAlign": true,
    "layout": {
      "area": { "unit": "normalized", "x": 0, "y": 0, "w": 1, "h": 1 },
      "crop": { "top": 0, "right": 0, "bottom": 0, "left": 0 },
      "layers": [{ "id": "video", "type": "video", "order": 0, "enabled": true, "params": {} }]
    }
  },
  "render": { "enabled": true, "preset": "medium", "outDir": null, "exportSettings": null }
}
```

| 필드 | 규약 |
|---|---|
| `clips[]` | 1개 이상. `assetId` 필수, `srcRange`는 프레임 반열림 `[start,end)`(정수, `start>=0`, `end>start`). `clipId`는 선택·고유. |
| `sound` | `assetId` 또는 `clipId` 중 하나 이상. `role` 기본 `master_audio`. 타임라인에 마스터 클립이 없으면 오디오 트랙에 자동 삽입한다. |
| `rules.placement` | `sequential`(클립 순서대로 `startFrame`부터 `gapFrames` 간격 배치) 또는 `source`(`startFrame + srcRange.start`). |
| `rules.soundAlign` | `true`면 배치 후 기존 `plan_sound_align`(envelope NCC)으로 사운드 위치를 정렬한다. |
| `rules.layout` | **공통 레이아웃 단일 정의** `normalizeP65Layout()` 재사용. p65 배치 명령의 `area`/`crop`/`layers` 스키마와 동일하며 자동편집 레시피·AI API·MCP가 같은 정규화 결과를 소비한다. 2분할/PIP 구현은 하지 않는다(hold 유지). |
| `render` | `enabled:true`면 배치·정렬 후 기존 `/api/render/local` 경로(`execute_local_render`)로 MP4를 출력한다. |

## 2. 호출 인터페이스 (API/MCP/레시피 공통)

`buildAutoEditCall(transport, recipe)`가 만드는 봉투는 transport별 method/path/tool만 다르고 **payload는 동일한 정규화 레시피**다.

| transport | method / 경로·도구 | payload |
|---|---|---|
| `api` | `POST /api/autoedit/recipe` | 정규화 레시피 |
| `mcp` | `tools/call`, tool `montacut.auto_edit` (HTTP 브리지: `POST /api/mcp/tools/call` `{name, arguments}`) | 정규화 레시피 |
| `recipe` | `method: "apply"`, `kind: "montacut.auto-edit"` (`runAutoEditRecipe(recipe, adapter)`) | 정규화 레시피 |

`invokeAutoEditCall(transport, recipe, adapter)`는 transport 실패와 payload/결과 계약 실패를 분리한다.

## 3. 결과 계약

성공 응답(JSON):

```json
{
  "ok": true,
  "recipeId": "autoedit_synth_1",
  "recipe": { "...": "정규화 레시피 echo" },
  "applied": ["insert_sound:clp_auto_sound", "insert_clip:clp_a", "sound_align:2"],
  "placements": [
    { "clipId": "clp_a", "trackId": "trk_v1", "startFrame": 75, "endFrame": 150, "aligned": true }
  ],
  "soundAlign": {
    "applied": true, "moved": 2, "unplaced": 0, "mainClipId": "clp_auto_sound",
    "assignments": [], "unplacedItems": []
  },
  "render": { "ok": true, "run_a_mp4": "…/sw_bitexact_a.mp4", "mp4_sha256": "…", "nb_frames": 270 },
  "project": {}, "view_state": {}, "hashes": {},
  "dirty": true, "can_undo": true, "can_redo": false, "pre_render_gate": {}
}
```

- `placements[]`는 요청 클립의 최종 타임라인 위치(`startFrame`/`endFrame`, 반열림)와 정렬 적용 여부(`aligned`)를 담는다.
- `render`는 `render.enabled=false`면 `null`. 활성 시 기존 `LocalRenderResponse`를 그대로 싣는다.
- JS `validateAutoEditResult()`가 성공 결과의 필수 필드(`recipeId`, `applied`, `placements`, `soundAlign`, `render.ok`, `render.run_a_mp4`)를 검증한다.

## 4. 오류 계약

오류 응답은 HTTP 400 + JSON `{ "ok": false, "code": "...", "message": "...", "path": "$..." }`.

| 코드 | 의미 |
|---|---|
| `AUTO_EDIT_TRANSPORT_UNSUPPORTED` | 지원하지 않는 transport/MCP 도구 |
| `AUTO_EDIT_TRANSPORT_CALL_FAILED` | transport 호출 자체 실패(네트워크/예외) |
| `AUTO_EDIT_PAYLOAD_INVALID` | 레시피 객체/버전/kind/recipeId 형식 오류 |
| `AUTO_EDIT_CLIP_INVALID` | 클립 목록·assetId·srcRange·중복 clipId 오류 |
| `AUTO_EDIT_SOUND_INVALID` | 사운드 지정·참조 오류 |
| `AUTO_EDIT_RULES_INVALID` | placement/startFrame/gapFrames/soundAlign 오류 |
| `AUTO_EDIT_RENDER_INVALID` | render 옵션·exportSettings 오류 |
| `AUTO_EDIT_EXECUTION_FAILED` | 편집 커밋·사운드 정렬·렌더 실행 실패 |
| `AUTO_EDIT_RESULT_INVALID` | 성공 응답 결과 계약 위반 |
| `P65_AREA_INVALID` / `P65_CROP_INVALID` / `P65_LAYER_INVALID` | 공통 레이아웃 정의 검증 오류(p65 배치 명령과 동일 코드) |

## 5. 실제 연결 실증 (합성 소재, 15/15 PASS)

- 재현: `node evidence/p65-autoedit-contract/verify.mjs`
- 합성 소재: 9초 마스터 WAV(고유 엔벨로프) + 2.5초 영상 클립 2개(마스터 2.5s·6.0s 구간 오디오 포함), 320×180 30fps, 270프레임.
- 결과(`evidence/p65-autoedit-contract/verify.json`):
  - 레시피 정규화·공통 레이아웃 왕복 일치, API/MCP/레시피 payload 동일.
  - 초기 순차 배치 0f/75f → 사운드 정렬 후 `clp_a` 75..150f(score 0.994), `clp_b` 180..255f(score 0.901), 미배치 0, `moved=2`.
  - 마스터 사운드 `clp_auto_sound`가 `trk_a1` 0..270f에 배치.
  - MP4 `sw_bitexact_a.mp4` 실측: H.264 320×180 30fps 270프레임, AAC 48kHz, 9.000s, 231,962 bytes.
  - MCP HTTP 브리지 호출도 동일 배치(75f/180f, moved=2) 확인.
  - 잘못된 레시피(`clips:[]`) → HTTP 400 `AUTO_EDIT_CLIP_INVALID` `$.clips` JSON 오류.
- MV 제작 파일 수정 0건(합성 소재만 생성).
- 분리 검수(2026-12-25): JS `normalizeP65Layout()`과 Rust `validate_layout`의 필수 필드·오류 코드·path(`$.rules.layout.*`) 일치, 빈 `recipeId`/`sound.role`/`render.preset` 거부, 타입 오류의 섹션별 코드(`AUTO_EDIT_RULES/RENDER_INVALID`) 일치 회귀 추가. `node evidence/p65-autoedit-contract/verify.mjs` **20/20 PASS**(오류 parity 5건 포함), 최신 main 완주 회귀 `evidence/p65-review-regression/verification.json` **18/18 PASS**.

## 6. 124초 MV 첫 인수검사 조건 (문서화)

MV 제작 파일은 수정하지 않고 읽기 전용/복사본으로 검사한다.

### 입력
- 대상: 124초 MV 프로젝트(프로젝트 fps 기준 총 프레임 = `round(124 * fps)`), 마스터 사운드 자산 1개, 배치할 클립 목록(각 `assetId` + `srcRange`).
- 레시피: `kind: montacut.auto-edit`, `clips`에 MV 클립 목록, `sound`에 마스터 사운드 자산, `rules = { placement: "sequential", startFrame: 0, gapFrames: 0, soundAlign: true, layout: full-canvas 단일 레이어 }`, `render.enabled: true`.
- 공통 레이아웃: `normalizeP65Layout()` 기본값(area 0,0,1,1 / crop 0 / layer `video`). 2분할·PIP 레이어 없음(hold).

### 기대 배치
- 각 클립의 최종 `startFrame`은 사운드 정렬 결과 `assignments[].startFrame`과 프레임 단위로 일치(허용 오차 0f).
- 정렬 불가 클립은 `unplacedItems`에 사유와 함께 남고, 배치된 클립과 겹치지 않는다.
- 마스터 사운드 클립은 오디오 트랙 0프레임부터 MV 전체 길이까지 존재한다.
- 시퀀스 총 길이는 124초(프로젝트 fps 기준 프레임 수)와 일치한다.

### 판정 항목
1. 레시피 정규화 및 공통 레이아웃이 `normalizeP65Layout()` 결과와 동일하다.
2. API·MCP·레시피 세 경로 payload가 동일하고 결과 계약(`placements`/`soundAlign`/`render`)을 만족한다.
3. 클립별 배치 프레임이 기대 배치와 0f 오차, `soundAlign.unplaced` 처리 결과가 기록돼 있다.
4. 렌더 MP4가 ffprobe 실측으로 시퀀스 해상도·fps·총 프레임·124초 길이·오디오 스트림을 만족한다.
5. MV 제작 파일 해시가 검사 전후 동일하다(수정 0건).
6. 잘못된 레시피에 대해 JSON 오류 코드·path 계약이 유지된다.
