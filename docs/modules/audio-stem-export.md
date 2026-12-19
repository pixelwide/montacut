# audio-stem-export-ui 통합 노트

타임라인 오디오를 트랙별·역할별(대사/음악/효과음) 스템으로 분리 내보내는 UI 상태 순수 모듈.
DOM·fs·타이머·인코더 의존 없음. 실제 렌더·인코딩·파일 쓰기는 하지 않고 상태 전이와 계획만 다룬다.
입력은 변경하지 않으며 모든 반환 상태/계획/UI/스냅샷은 동결(불변)이다.

- 모듈 진입점: `src/modules/audio-stem-export/index.mjs` (배럴)
- 테스트: `tests/audio-stem-export.test.mjs` (`node --test`)
- 실행 증거: `support/node-test-output.txt` — **28 tests, 28 pass, 0 fail**
- 기준 본체: `~/montacut-publish` (읽기만 함). 본체 `main` 수정·병합·push 없음.
- 개인 절대 경로 없음(문서·코드·테스트 모두 `~` 또는 `/Users/tester` 사용).

## 1. 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/audio-stem-export/constants.mjs` | 역할 3종, 기본 그룹, 한계값, 오류/경고/차단 코드, UI 아이콘 계약 |
| `src/modules/audio-stem-export/errors.mjs` | `StemExportError`, `isStemExportError`, `failStemExport` |
| `src/modules/audio-stem-export/platform.mjs` | 맥 기준 플랫폼 경계(경로 어댑터, 맥 전용 목록) — 플랫폼 의존 코드는 이 파일 한 곳에만 둔다 |
| `src/modules/audio-stem-export/filename.mjs` | 파일명 템플릿·정규화·충돌 판정(`suffix`/`overwrite`/`cancel`) |
| `src/modules/audio-stem-export/state.mjs` | 상태 모델, 그룹/트랙/배정/믹스/타이밍/파일명 전이, undo 스냅샷, 직렬화, 명령·레시피 |
| `src/modules/audio-stem-export/plan.mjs` | 배정 경고 분석, 스템별 내보내기 계획, 아이콘 중심 UI 모델, 큐/라우드니스 인계 |
| `src/modules/audio-stem-export/recipe.mjs` | AI 레시피·MCP용 액션 경계(`runStemExportRecipe`)와 지원 목록 |
| `src/modules/audio-stem-export/index.mjs` | 공개 배럴(82개 export, 전부 `StemExport`/`STEM_EXPORT_`/`stemExport` 접두사) |
| `tests/audio-stem-export.test.mjs` | 단위·경계·충돌·계획·UI·레시피·오류 계약 테스트 28개 |

## 2. 본체 연결 지점

| 본체 영역 | 연결 API | 비고 |
| --- | --- | --- |
| 타임라인 오디오 트랙 → 스템 상태 | `createStemExportState({ projectName, tracks, assignments })`, `addStemExportTrack`, `updateStemExportTrack` | 본체 `JsonTrack.track_id` → `id`, `export_enabled` → `exportEnabled` 별칭 허용. 트랙 `volumeDb`/`pan`/`muted`를 그대로 전달 |
| 스템 그룹 정의(대사/음악/효과음) | `defineStemExportGroup`, `updateStemExportGroup`, `removeStemExportGroup` | 기본 그룹 3종(`dialogue`/`music`/`effects`)이 자동 생성됨. 같은 역할의 추가 그룹(예: `dialogue-alt`) 정의 가능 |
| 트랙 배정 UI | `assignStemExportTrack`, `unassignStemExportTrack`, `setStemExportTrackGroups`, `analyzeStemExportAssignments` | 같은 트랙을 여러 그룹에 배정하면 `DUPLICATE_ASSIGNMENT` 경고, 미배정 트랙은 `UNASSIGNED_TRACK` 경고, 빈 그룹은 `EMPTY_GROUP` 경고 |
| 그룹 음소거/솔로·믹스 승계 | `setStemExportGroupMuted`, `setStemExportGroupSolo`, `setStemExportGroupMix` | `inheritVolume`/`inheritPan`이 `true`면 트랙 값 승계, `false`면 그룹 `volumeDb`/`pan` 오버라이드. 솔로 활성 시 비솔로 그룹은 `NOT_SOLO`로 제외 |
| 시작 오프셋·리버브 테일 | `setStemExportTiming({ startOffsetMs?, tailMs? })`, `setStemExportTimelineDuration` | 계획의 `timing`에 `startMs`/`endMs`/`durationMs` 산출. 타임라인 길이 미설정 시 `null` |
| 파일명 규칙·충돌 판정 | `setStemExportFilenameRule`, `setStemExportExistingFiles`, `setStemExportFormat`, `resolveStemExportFilenames` | 템플릿 토큰 `{project}` `{role}` `{group}` `{name}` `{index}`, 확장자는 `wav`/`mp3`. macOS 기본 NFC+대소문자 비구분 |
| 내보내기 계획/차단 사유 | `buildStemExportPlan(state)` | 스템별 `includedTracks`, `excludedTracks`, `blockedReasons`, `collision`, `filename`, `queueItems` 산출 |
| 아이콘 중심 UI 렌더 | `getStemExportUi(state)` | 그룹 행 `icon`/`statusIcon`/`badges`/`actions[].icon`, 툴바 `toolbar[].icon`, 트랙 `warningIcons`, 경고/충돌 `icon` 제공. 텍스트는 짧은 라벨/배지 최소화 |
| 되돌리기 | 각 전이가 `state.undo`에 이전 스냅샷 보관. `undoStemExportState`, `canUndoStemExport`, `clearStemExportUndo`, `takeStemExportSnapshot`, `restoreStemExportSnapshot` | 자동 undo 1단계 + 명시적 스냅샷 스택은 호스트가 관리 |
| 저장/복원 | `serializeStemExportState`, `deserializeStemExportState` | `schema: "monta.audioStemExport.v1"`, `version: 1`, undo 포함 JSON 왕복 |
| AI 레시피·MCP | `executeStemExportCommand`, `applyStemExportRecipe`, `runStemExportRecipe`, `describeStemExportOperations` | UI와 같은 순수 함수를 액션 이름으로 호출. `state`는 객체 또는 직렬화 JSON 문자열 허용 |
| 기존 출력 큐 재사용 | `toStemExportQueueItems(stateOrPlan)` | `src/modules/export-queue-ui.mjs`의 `createQueue`/`addItem`이 받는 `{ id, presetName, outputFileName, weight }` 형태만 산출. 큐 상태 전이는 기존 모듈 담당(중복 구현 없음) |
| 기존 라우드니스 재사용 | `setStemExportLoudness`, `createStemExportLoudnessHandoff(stateOrPlan)` | 라우드니스 설정(`preset`/`target`/`scope`)을 그대로 보관·인계만 함. 게인/LUFS 계산은 `src/modules/loudness-normalize-ui.mjs` 담당(중복 구현 없음) |

### 최소 연결 예시 (macOS)

```js
import {
  createStemExportState,
  assignStemExportTrack,
  setStemExportTiming,
  buildStemExportPlan,
  getStemExportUi,
  toStemExportQueueItems,
  createStemExportLoudnessHandoff,
} from "./src/modules/audio-stem-export/index.mjs";

let state = createStemExportState({
  projectName: "sunday-cut",
  timelineDurationMs: 120000,
  tracks: [
    { id: "a1", name: "대사 마이크", volumeDb: -2, pan: 0 },
    { id: "a2", name: "BGM", volumeDb: -6, pan: 0 },
    { id: "a3", name: "효과음", volumeDb: -3, pan: 0 },
  ],
  assignments: { dialogue: ["a1"], music: ["a2"], effects: ["a3"] },
  loudness: { preset: "youtube", target: { lufs: -14, truePeakCeiling: -1 }, scope: "track" },
});

state = setStemExportTiming(state, { startOffsetMs: 250, tailMs: 1200 });
state = assignStemExportTrack(state, "a3", "music"); // 중복 배정 경고 대상

const plan = buildStemExportPlan(state);
// plan.stems: 스템별 포함 트랙·차단 사유·파일명/충돌
// plan.queueItems: 기존 export-queue-ui createQueue/addItem 입력으로 그대로 전달
const queueItems = toStemExportQueueItems(plan);
const loudnessRequest = createStemExportLoudnessHandoff(plan);
const ui = getStemExportUi(state); // 아이콘 중심 UI 모델
```

## 3. 상태 전이

### 상태 구조 (`state`)

```js
{
  version: 1, schema: "monta.audioStemExport.v1", moduleId: "audio-stem-export-ui",
  projectName, format: "wav" | "mp3", outputDir, timelineDurationMs: number | null,
  timing: { startOffsetMs, tailMs },
  filenameRule: { template, collisionPolicy, suffixSeparator, suffixStart, maxSuffix, caseSensitive, unicodeForm, maxFilenameLength },
  existingFiles: string[],
  loudness: { preset, target: { lufs, truePeakCeiling }, scope } | null,
  tracks: [{ id, name, volumeDb, pan, muted, exportEnabled }],
  groups: [{ id, role, name, icon, color, muted, solo, inheritVolume, inheritPan, volumeDb, pan, trackIds }],
  undo: snapshot | null,
}
```

### 전이 요약

| 영역 | 전이 | 차단/경고 |
| --- | --- | --- |
| 그룹 | `defineGroup` → `updateGroup` → `removeGroup` | 중복 id `DUPLICATE_GROUP_ID`, 미지원 역할 `UNKNOWN_ROLE` |
| 트랙 | `addTrack` → `updateTrack` → `removeTrack` | 중복 id `DUPLICATE_TRACK_ID`, 삭제 시 모든 그룹 배정 정리 |
| 배정 | `assignTrack` / `unassignTrack` / `setTrackGroups` | 중복 배정·미배정·빈 그룹은 **경고**(차단 아님) |
| 음소거/솔로 | `setGroupMuted` / `setGroupSolo` | 음소거 `GROUP_MUTED`, 솔로 활성 시 비솔로 `NOT_SOLO` |
| 믹스 승계 | `setGroupMix` | `inheritVolume`/`inheritPan` 해제 시 그룹 `volumeDb`/`pan` 사용 |
| 타이밍 | `setTiming` | `startOffsetMs` -60000..600000, `tailMs` 0..60000 |
| 파일명 | `setFilenameRule` / `setExistingFiles` / `setFormat` | 충돌 시 정책별 `ok`/`renumbered`/`overwrite`/`cancelled`/`error` |
| 라우드니스 | `setLoudness` | 계산 없이 통과, `null`로 해제 |
| 되돌리기 | 모든 변경이 이전 스냅샷을 `undo`에 보관, `undo` 명령으로 복원 | 스냅샷 없으면 `NO_UNDO` |
| 직렬화 | `serialize` ↔ `deserialize` | 버전/스키마 불일치 `UNSUPPORTED_VERSION` |

### 내보내기 계획 차단 사유 (`blockedReasons[].code`)

- `GROUP_MUTED`: 그룹 음소거
- `NOT_SOLO`: 솔로 활성 상태에서 비솔로 그룹
- `NO_TRACKS`: 배정된 트랙 없음
- `NO_AUDIBLE_TRACKS`: 배정 트랙이 모두 음소거 또는 `exportEnabled=false`
- `FILENAME_COLLISION`: `cancel` 정책 충돌 또는 접미사 한도(`SUFFIX_LIMIT`) 초과

`canExport`는 `readyCount > 0`일 때 `true`. 경고(`DUPLICATE_ASSIGNMENT`, `UNASSIGNED_TRACK`, `EMPTY_GROUP`, `FILENAME_RENUMBERED`, `FILENAME_OVERWRITE`)는 차단하지 않는다.

## 4. 파일명 규칙·충돌 판정

- 기본 템플릿: `{project}_{group}`, 기본 확장자 `.wav`(`mp3` 선택 시 `.mp3`).
- 금지 문자(`\ / : * ? " < > |`, 제어 문자)와 공백은 `-`로 정규화, Windows 예약어(`CON`, `NUL` 등)는 `_` 접미사, 길이 제한은 코드 포인트 기준.
- 충돌 비교 키는 macOS 기본값 **NFC + 대소문자 비구분**(`caseSensitive: true`로 해제). 기존 `monta-export-filename-collision-ui-prep` 계열 모듈 의미와 정렬.
- 정책: `suffix`(기본, `suffixStart`부터 번호 부여), `overwrite`(덮어쓰기 경고), `cancel`(해당 스템 차단).
- 사유 코드: `EXISTS`(기존 파일), `BATCH_DUPLICATE`(배치 내 중복), `SUFFIX_LIMIT`(번호 한도 초과).
- 음소거/솔로/트랙 없음으로 제외된 그룹은 충돌 이름을 점유하지 않는다.

## 5. AI 레시피·MCP 경계

`runStemExportRecipe({ action, ... })` 액션:
`create`, `command`, `recipe`, `plan`, `query`(= `ui`), `assignments`, `filenames`, `serialize`, `deserialize`, `snapshot`, `restore`, `undo`, `queueItems`, `loudnessHandoff`, `operations`, `platform`.

명령 타입:
`defineGroup`, `updateGroup`, `removeGroup`, `addTrack`, `updateTrack`, `removeTrack`, `assignTrack`, `unassignTrack`, `setTrackGroups`, `setGroupMuted`, `setGroupSolo`, `setGroupMix`, `setTiming`, `setFilenameRule`, `setExistingFiles`, `setFormat`, `setProjectName`, `setTimelineDuration`, `setOutputDir`, `setLoudness`, `undo`, `clearUndo`.

```json
{
  "action": "recipe",
  "state": "<serializeStemExportState 결과 또는 상태 객체>",
  "recipe": {
    "version": 1,
    "steps": [
      { "type": "setTiming", "startOffsetMs": 250, "tailMs": 1200 },
      { "type": "setGroupSolo", "groupId": "dialogue", "solo": true },
      { "type": "setFilenameRule", "template": "{project}_{group}" }
    ]
  }
}
```

`runStemExportRecipe({ action: "query", state })`는 `getStemExportUi(state)`와 완전히 같은 뷰를 반환한다(테스트 검증).

## 6. 플랫폼 경계 (2026-12-18 원칙)

- 개발·검증 기준: **macOS(darwin)**. Windows/Linux 빌드·테스트는 하지 않는다.
- 플랫폼 의존 코드는 `platform.mjs` 한 곳에 모았다. `createStemExportPathAdapter("posix" | "win32")`, `normalizeStemExportPath`, `getStemExportPlatformInfo`.
- 맥 전용 표시·목록: `STEM_EXPORT_MAC_ONLY` / `getStemExportPlatformInfo().macOnly`
  - APFS/HFS+ 기본 대소문자 비구분 + NFC 충돌 비교
  - 기본 출력 경로 `~/Movies/MontaCut/Stems`
  - POSIX `/` 구분자, 외부 볼륨 `/Volumes/<name>`
  - 빌드·테스트 대상 `darwin` 단일
- 실제 ffmpeg/인코더 실행, 경로 유니코드 파일시스템 처리, Windows/Linux 빌드는 범위 밖.

## 7. 디자인 원칙 반영 (2026-12-19 지시)

- 아이콘 중심 UI 계약: `getStemExportUi`는 각 그룹/트랙/툴바/경고/충돌에 `icon`을 제공하고, 액션은 `icon`+짧은 `label`/`badge`만 둔다.
- 텍스트 위주 화면 제거: 그룹 상태는 `statusIcon`, `badges[].icon`, `blockedCodes`, `actions[].icon`으로 표현.
- 캡컷·파이널컷 흐름: 상단 `toolbar`(내보내기/되돌리기) → 그룹 목록(아이콘·음소거/솔로/믹스/배정) → 트랙 배정 상태(경고 아이콘) → 요약/충돌 목록 순서로 한눈에 파악 가능.

## 8. export 이름 충돌 확인 (본체 미수정, 읽기 전용 확인)

- 기준 스냅샷 `~/cb-work/monta-integrate-batch-be`: `src/modules/` 223개, `src/index.mjs` 네임스페이스 223개.
- `audio-stem-export` 파일명·`audioStemExport` 네임스페이스 모두 미존재 → 충돌 없음.
- 공개 export 82개 전부 `StemExport`/`STEM_EXPORT_`/`stemExport` 접두사, 중복 0, 스냅샷 모듈의 직접 export 이름과 일치 0건.
- 테스트 `export 이름 충돌 확인`이 고유성·접두사 규칙과 형제 모듈 대표 이름(`createState`, `applyCommand`, `serializeState`, `VERSION`, `STATES`, `applyRecipe`, `getUi`) 비충돌을 검증한다.

## 9. 오류 계약

- 타입 오류: `TypeError` (예: 문자열 대신 숫자, NaN, 잘못된 boolean)
- 범위 오류: `RangeError` (예: `tailMs < 0`, `pan > 1`, `maxSuffix < suffixStart`)
- 도메인 오류: `StemExportError` (`name: "StemExportError"`, `code`, `details`) — `isStemExportError`로 판별.
  주요 코드: `INVALID_STATE`, `UNSUPPORTED_VERSION`, `DUPLICATE_GROUP_ID`, `GROUP_NOT_FOUND`, `UNKNOWN_ROLE`, `DUPLICATE_TRACK_ID`, `TRACK_NOT_FOUND`, `INVALID_TIMING`, `INVALID_FILENAME_RULE`, `INVALID_FORMAT`, `INVALID_LOUDNESS`, `INVALID_COMMAND`, `INVALID_RECIPE`, `INVALID_ACTION`, `INVALID_SNAPSHOT`, `NO_UNDO`.

## 10. 주의점 / 한계

- 모든 전이는 새 동결 객체를 반환한다. 반환 상태를 반드시 재대입할 것.
- 자동 undo는 1단계만 보관한다. 여러 단계 되돌리기는 `takeStemExportSnapshot`으로 호스트가 스택 관리.
- 중복 배정·미배정은 경고이며 계획을 차단하지 않는다. 파일명 `cancel`/접미사 한도 초과만 계획을 차단한다.
- 실제 렌더·인코딩·파일 존재 확인(fs stat)은 하지 않는다. `existingFiles`는 호스트가 전달한다.
- 출력 큐 상태 전이와 라우드니스 게인 계산은 기존 모듈을 재사용한다(이 모듈은 인계 데이터만 생성).

## 11. GLM 사후 검수 대상 (OpenCode Go 경유 GLM)

- 대상 모델/경로: **OpenCode Go 경유 GLM `opencode-go/glm-5.3-flash`**. Z.AI GLM Coding Plan 경로 사용 금지.
- GLM 통과 전 본체 `main` 병합·push 금지.
- 검수 체크리스트:
  - [ ] 순수 함수 경계(DOM/fs/타이머/플랫폼 API 없음, 입력 불변·출력 동결) 확인
  - [ ] 스템 그룹 정의·트랙 배정 중복/미배정/빈 그룹 경고 동작 확인
  - [ ] 그룹별 음소거/솔로 및 볼륨/팬 승계(`inheritVolume`/`inheritPan`) 동작 확인
  - [ ] 시작 오프셋·꼬리(리버브 테일) 길이와 계획 타임라인 계산 확인
  - [ ] 파일명 규칙·토큰·금지 문자·NFC/대소문자 비구분·충돌 정책/차단 확인
  - [ ] 내보내기 계획의 스템별 포함 트랙·차단 사유·경고 확인
  - [ ] 되돌리기 스냅샷(자동 1단계 + 명시적 스냅샷)과 직렬화 왕복 확인
  - [ ] AI 레시피·MCP `runStemExportRecipe`가 UI와 같은 결과 반환하는지 확인
  - [ ] 기존 출력 큐·라우드니스 모듈 재사용(중복 구현 없음) 확인
  - [ ] 플랫폼 경계(`platform.mjs` 단일화, 맥 전용 목록 표시, Windows/Linux 빌드·테스트 없음) 확인
  - [ ] 아이콘 중심 UI 모델(아이콘/배지/짧은 라벨) 확인
  - [ ] export 이름 충돌 0건 및 개인 절대 경로 미포함 확인
  - [ ] `node --test` 28/28 통과 증거(`support/node-test-output.txt`) 확인
  - [ ] 본체 `main` 미수정·미병합·미push 확인
