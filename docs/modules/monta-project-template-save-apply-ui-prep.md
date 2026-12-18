# 연결 지점 · API

파일: `monta-project-template-save-apply-ui-prep.mjs` (DOM·Node 전용 API 의존 없는 순수 ESM, 테스트: `monta-project-template-save-apply-ui-prep.test.mjs`, `node --test` 전원 통과)

## 템플릿 레코드 (version 1)
```json
{
  "version": 1,
  "name": "쇼츠 기본",
  "canvas": { "width": 1080, "height": 1920, "fps": 30, "aspectRatio": "9:16", "colorSpace": "bt709" },
  "tracks": [
    { "id": "v1", "kind": "video", "role": "main", "locked": true, "status": "ready" },
    { "id": "t1", "kind": "subtitle", "role": "main-subtitle", "locked": false, "status": "ready" }
  ],
  "textStyle": { "fontId": "default-sans", "fontSizePx": 44, "color": "#ffffff", "outlineColor": "#000000", "maxLines": 2, "maxCps": 17, "position": "bottom-center" },
  "export": { "presetId": "youtube-shorts-vertical", "format": "mp4", "codec": "h264", "bitrateKbps": 12000 },
  "warnings": []
}
```
- 포함 대상은 **캔버스 · 트랙 구성 · 텍스트 스타일 · 내보내기 설정**뿐이다.
- 미디어 자산(`media`/`clips`), 절대 경로(`/Users/...`, `outputPath`), 프로젝트 메모(`notes`)는 허용 목록 추출로 **강제 제외**된다. 템플릿 필드에 절대 경로 문자열이 있으면 `TypeError`로 거부한다.
- `tracks[].kind`: `video` · `overlay` · `audio` · `subtitle`
- `tracks[].status`: `ready` · `prep` · `manual`
- `canvas.fps`: `24` · `25` · `30` · `60`, `canvas.width/height`: 16 이상 짝수

## 공개 API
| 함수 | 입력 | 출력 |
| --- | --- | --- |
| `normalizeTemplate(input, { platform? })` | 템플릿(일부 필드만 있어도 됨) | 검증·동결된 템플릿 |
| `extractTemplate(project, { name?, platform? })` | 현재 프로젝트 | 허용 목록만 추출한 템플릿 |
| `applyTemplate(project, template, { platform? })` | 프로젝트 + 템플릿 | 적용된 새 프로젝트(입력 불변) |
| `uniqueName(base, existing)` | 원하는 이름, 기존 이름 배열 | 중복 시 `이름 (2)`, `이름 (3)` … |
| `saveTemplate(templates, template, { platform? })` | 템플릿 목록 + 템플릿 | `{ template, templates }` (중복 이름 자동 변경) |
| `serializeTemplate(template)` / `deserializeTemplate(json)` | 템플릿 / JSON 문자열 | 버전 1 JSON 문자열 / 템플릿 (왕복 보장) |
| `runOperation(op, payload)` | op 이름, JSON payload | JSON 직렬화 가능 결과 |
| `runInstruction(json)` | `{"op":...,"payload":...}` JSON 문자열 | `runOperation` 결과 |

`OPERATIONS`: `extract` · `normalize` · `apply` · `unique-name` · `save` · `serialize` · `deserialize`

## 추출 제외 규칙 (강제)
- `project`에서 `canvas`, `tracks`, `textStyle`, `export`의 허용 키만 복사한다.
- `project.media`, `tracks[].clips`, `project.notes`, `project.paths`, `export.outputPath`, 섹션의 기타 확장 키는 결과에 들어가지 않는다.
- 템플릿 이름은 `options.name` 우선, 없으면 `project.name`. 둘 다 없으면 거부.

## 적용 · 덮어쓰기 · 병합 규칙
- `canvas` · `textStyle` · `export`: 템플릿 값이 기존 프로젝트 값을 **덮어쓴다**. 템플릿에 없는 키는 기본값(`DEFAULTS`)으로 채운 뒤 덮어쓴다.
- 프로젝트에만 있는 확장 키(예: `canvas.extra`, `textStyle.extraText`, `export.outputPath`)는 **보존**된다.
- `tracks`: 템플릿의 트랙 순서·구성이 기준이다. 같은 `id`의 기존 트랙에 붙은 비설정 데이터(예: `clips`)는 보존하고 설정 필드(`kind`/`role`/`locked`/`status`)는 템플릿 값으로 덮어쓴다. 템플릿에 없는 기존 트랙은 제거된다.
- `media` · `notes` · `paths` 등 템플릿 밖 프로젝트 데이터는 그대로 보존된다.
- 결과에 `template: { name, version }`과 `warnings`를 기록한다. 입력 프로젝트/템플릿은 변경하지 않는다.

## 버전 불일치 · 누락 필드 기본값
- `version` 누락 → `1`로 간주하고 `warnings: ["missing-version"]`.
- `version`이 `1`이 아니면 → 1로 정규화하고 `warnings: ["version-mismatch:<old>->1"]`.
- 섹션/필드 누락 → `DEFAULTS` 값 사용.
- 알 수 없는 필드(미디어·메모·경로 포함)는 정규화 시 버려진다.
- 음수/비정수 버전, 잘못된 타입·범위·중복 트랙 id·알 수 없는 트랙 종류/상태·절대 경로는 `TypeError`.

## 연결 지점
1. **템플릿 저장 버튼**: 현재 프로젝트로 `extractTemplate(project, { name })` → `saveTemplate(templates, template)`로 중복 이름을 자동 회피해 목록에 추가.
2. **새 프로젝트에 적용**: `applyTemplate(newProject, template)` 결과를 새 프로젝트 상태로 채택. 반환된 `warnings`가 비어 있지 않으면 버전/누락 필드 안내 배지 표시.
3. **템플릿 목록 저장/불러오기**: `serializeTemplate` / `deserializeTemplate`로 JSON 왕복. 잘못된 JSON·버전·필드는 `TypeError`.
4. **AI API·레시피**: `runOperation(op, payload)` 또는 `runInstruction(JSON.stringify({ op, payload }))`로 UI와 동일 연산 지시.

## 플랫폼 경계 (맥 기준)
- 플랫폼 의존 코드는 `PLATFORMS` 한 곳에 모음(절대 경로 판별 `isAbsolutePath`). 기본값 `darwin`(테스트됨).
- `linux`/`win32` 항목은 미검증 스텁이며 `PLATFORMS[platform]` 교체로 확장. `platform` 미지정 시 `darwin`.
- 맥 전용/미검증 항목은 `MAC_ONLY` 배열에 표시.
- 파일 IO·미디어 재연결·경로 취득은 호출부 어댑터 경계 밖에 둔다(모듈은 문자열/숫자만 다룸).
- 잘못된 입력(비객체, 빈 이름, 잘못된 버전/필드/트랙/플랫폼, 알 수 없는 op, 잘못된 instruction)은 `TypeError`로 거부.
