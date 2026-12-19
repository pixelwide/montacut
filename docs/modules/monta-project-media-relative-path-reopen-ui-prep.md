# project-media-relative-path 통합 노트

DOM·fs·네트워크 의존 없는 순수 ESM 모듈(`src/modules/project-media-relative-path.mjs`).
실제 파일 이동·삭제·탐색은 하지 않고, 저장 시 상대경로 기록과 재개 시 탐색/누락/재연결 상태만 계산한다.
파일 존재 여부는 호출자가 `exists(path)`로 주입한다(테스트/미리보기는 `createMediaFileIndex`, 실앱은 `existsSync` 등).

## 1. 본체 연결 지점

| 본체 영역 | 호출 API | 비고 |
|---|---|---|
| 프로젝트 저장 직전 | `buildSavedProject({ project, projectFilePath, exists? })` | 프로젝트 파일 경로 기준(폴더 = dirname)으로 각 `media[].relativePath`·`pathMode` 기록. `pathStyle` 기본 `posix`(macOS) |
| 미디어 1건 저장 레코드 | `prepareMediaForSave({ media, projectFilePath })` | 같은 폴더 `clip.mp4`, 하위 `media/clip.mp4`, 상위 `../shared/a.mp4`, 다른 볼륨 `relativePath:null` + `pathMode:'absolute'` + `relativeStatus:'different-volume'` |
| 프로젝트 열기/재개 | `reopenProject({ project, projectFilePath, exists })` | 상대경로 우선 탐색 → 실패 시 저장된 절대경로 폴백. 결과 `items[]`, `missing[]`, `summary`, `ui` |
| 누락 미디어 목록 UI | `session.ui.missingList` / `session.missing` | 항목별 `displayStatus`, `displayLabel`, `reason`, `reasonLabel`, `attempts[]`, `actions.{relink,reveal,removeFromProject}` |
| 재연결 다이얼로그 | `relinkInSession(session, { mediaId, newPath, applyToProject })` | `applyToProject:true`면 프로젝트 레코드(`path`,`savedAbsolutePath`,`relativePath`,`pathMode`) 갱신, `false`면 이번 세션 `resolvedPath`만 사용하고 프로젝트는 유지 |
| 저장/종료 | `finalizeReopenSession(session)` | `{ project, projectChanged, updatedMediaIds, missing, summary }`. `project`를 그대로 프로젝트 파일에 저장 |
| 세션 영속화 | `serializeMediaPathState` / `deserializeMediaPathState` | 버전 `MEDIA_PATH_STATE_VERSION=1` JSON. 버전 불일치 시 `UNSUPPORTED_MEDIA_PATH_VERSION` |
| AI/CLI 레시피 | `runMediaPathRecipe(recipe)` | `action: relative \| prepare-media \| save-project \| resolve-media \| reopen \| relink \| finalize` — API와 동일한 순수 함수 호출 |
| 실제 파일 존재 확인 | `exists: (p) => existsSync(adapter.toNative(p))` | 모듈은 fs를 import하지 않는다. `adapter.toNative`는 macOS에서 그대로 경로 반환 |

### 최소 연결 예시 (macOS)

```js
import { existsSync } from 'node:fs';
import {
  buildSavedProject,
  reopenProject,
  relinkInSession,
  finalizeReopenSession,
} from './src/modules/project-media-relative-path.mjs';

const exists = (p) => existsSync(p);

// 1) 저장: 프로젝트 파일 옆에 상대경로 기록
const savedProject = buildSavedProject({ project, projectFilePath: '/Users/me/Movies/demo/project.monta.json' });

// 2) 폴더 이동 후 재개: 새 프로젝트 파일 위치 기준
let session = reopenProject({
  project: savedProject,
  projectFilePath: '/Users/me/Desktop/moved/demo/project.monta.json',
  exists,
});
// session.ui.missingList → 누락 목록 렌더

// 3) 사용자가 누락 파일 재연결 + "프로젝트에 반영" 체크 여부 전달
session = relinkInSession(session, {
  mediaId: 'm2',
  newPath: '/Users/me/Desktop/moved/demo/media/new-clip.mp4',
  applyToProject: true,
});

// 4) 저장
const { project: projectToSave, projectChanged } = finalizeReopenSession(session);
```

## 2. 상태 모델 핵심

### 저장 레코드 (`media[]`)

```js
{
  id, name, path,              // 원본 필드 보존. path는 정규화된 절대경로(가능한 경우)
  savedAbsolutePath,           // 저장 시점 절대경로 (폴백용)
  relativePath,                // 프로젝트 파일 폴더 기준 상대경로. 볼륨이 다르면 null
  pathMode,                    // 'relative' | 'absolute' | null
  relativizable,               // boolean
  relativeStatus,              // 'ok' | 'different-volume' | 'no-path' | 'project-not-absolute'
}
```

### 재개 세션 (`reopenProject` 반환)

```js
{
  version: 1,
  projectFilePath, projectDir,
  project,                     // 입력 불변 복사본(새 위치 메타로 갱신). relink 반영 시 여기 media가 바뀜
  items: [{
    id, mediaIndex, name,
    status,                    // 'resolved' | 'missing'
    resolvedFrom,              // 'relative' | 'absolute-fallback' | 'relinked' | null
    resolvedPath, savedAbsolutePath, relativePath, pathMode, relativeStatus,
    changed,                   // 해석된 경로가 저장된 절대경로와 다름
    relinked, decision,        // decision: { applyToProject, newPath, relativePath, pathMode, relativizable, relativeStatus }
    attempts: [{ source: 'relative' | 'absolute' | 'relinked', path, exists }],
    reason,                    // 누락 사유 코드
    displayStatus, displayLabel, reasonLabel,
    actions: { relink, reveal, removeFromProject },
  }],
  missing: [...],              // 누락 목록 UI용(시도 경로·사유·액션 포함)
  summary: { total, resolved, missing, fromRelative, fromAbsoluteFallback, relinked, changedPaths },
  projectDirty, updatedMediaIds,
  ui: { hasMissing, allResolved, missingList },
}
```

### 누락 사유 코드 (`MISSING_REASONS`)

| 코드 | 의미 |
|---|---|
| `RELATIVE_AND_ABSOLUTE_MISSING` | 상대경로·저장 절대경로 모두 실패 |
| `DIFFERENT_VOLUME_ABSOLUTE_MISSING` | 볼륨이 달라 상대경로 없음 + 절대경로 실패 |
| `RELATIVE_MISSING` | 상대경로만 있는데 실패 |
| `ABSOLUTE_MISSING` | 절대경로만 있는데 실패 |
| `NO_PATH` | 경로 정보 없음 |

## 3. 재개 탐색 우선순위

1. `relativePath`가 있으면 `projectDir + relativePath`를 먼저 확인한다.
2. 실패하면 `savedAbsolutePath`를 확인한다.
3. 둘 다 실패하면 `missing`에 넣고 `attempts[]`에 시도 순서대로 기록한다.
4. 상대/절대 후보가 같은 정규화 경로면 한 번만 확인한다.
5. 볼륨이 달라 `relativePath`가 `null`이면 절대경로만 확인한다.

## 4. 플랫폼 경계 (2026-12-18 원칙)

- **경로 구분자·볼륨 판정·native 변환**은 `createMediaPathAdapter(style)` / `MEDIA_PATH_ADAPTERS` 한 곳에 모아 두었다.
  - 기본/개발 기준: `posix` (macOS).
  - `win32` 어댑터는 드라이브 문자(`C:` vs `D:`)와 UNC(`//server/share`) 볼륨 판정을 위해 순수 함수로만 준비해 두었다(빌드·테스트는 macOS에서 실행).
- 모듈 내부 저장 경로는 `/` 구분자로 통일한다. 실 파일시스템 호출 시 `adapter.toNative(path)`를 거치면 경로 차이를 흡수할 수 있다.
- **mac 전용 표시·목록**:
  - 기본 어댑터가 `posix`이고 macOS 외장 볼륨(`/Volumes/<name>`)을 별도 볼륨으로 취급한다.
  - `createMediaFileIndex(..., { caseInsensitive })`의 기본값은 `false`다. macOS 기본 APFS(대소문자 무시)를 따르려면 호출자가 `true`를 넘긴다.
  - 유니코드 NFD/NFC 정규화는 이 모듈 범위 밖이다(파일명 비교는 문자열 그대로). 필요 시 호출자/어댑터 경계에서 처리.
- **현재 하지 않은 것**: Windows/Linux 빌드·테스트, 인코더·단축키 처리(이 모듈 범위 밖).

## 5. 레시피 예시 (AI/CLI)

```json
{
  "action": "relink",
  "project": {
    "media": [
      { "id": "m1", "path": "/Users/me/Movies/demo/clip.mp4" }
    ]
  },
  "projectFilePath": "/Users/me/Desktop/moved/demo/project.monta.json",
  "files": [],
  "mediaId": "m1",
  "newPath": "/Users/me/Desktop/moved/demo/clip.mp4",
  "applyToProject": true,
  "verifyNewPath": true
}
```

`files`는 합성/수집된 존재 경로 목록이며, 실제 fs 접근 없이 `createMediaFileIndex`로 `exists`를 만든다.
`action:'relative'`는 `{ projectFilePath|projectDir, mediaPath }`로 상대경로/볼륨 차이 판정을 그대로 호출한다.

## 6. export 이름 충돌 확인

형제 모듈(`project-media-consolidate-ui.mjs`, `media-relink-ui.mjs`, `media-offline-relink-ui.mjs`)의 공개 export와 비교해
일반 이름(`normalizePath`, `basename`, `dirnameOf`, `DISPLAY_STATUS`, `serializeState` 등)과 겹치지 않도록
`ProjectMediaPath`/`MediaPath` 접두사 또는 고유 상수명(`MEDIA_PATH_*`, `MISSING_REASONS` 등)을 사용했다.
테스트 `export 이름 충돌 확인`에서 형제 모듈 export 목록과의 충돌이 없음을 검증한다.

## 7. 주의점 / 한계

- 모든 함수는 입력을 변경하지 않는다(새 객체 반환). `relinkInSession` 결과는 반드시 재대입할 것.
- 프로젝트 파일 경로가 상대경로이면 절대 미디어와의 상대화는 `PROJECT_NOT_ABSOLUTE`로 실패 처리한다.
- `relinkInSession`은 `exists`를 넘긴 경우에만 새 경로 존재를 검증한다(`RELINK_PATH_NOT_FOUND`).
- 실제 파일 복사/이동/삭제, 미디어 재생, 타임라인 편집, MP4 출력은 이 모듈 범위 밖이다.
