# 몬타컷 최근 프로젝트·자동복구 배너 UI 연결 가이드

모듈 위치: `src/modules/recent-project-recovery-banner/`
테스트: `node --test` (루트 `package.json`의 `npm test`)

DOM·파일시스템·타이머 의존 없는 순수 ESM 모듈이다. 맥 기준 Node에서 그대로 import 한다.
본체 `main` 수정·병합·push는 하지 않았고, 모듈·테스트·이 문서만 산출했다.

## 1. 모듈 구성

| 파일 | 역할 |
| --- | --- |
| `errors.mjs` | 공통 오류(`RecentRecoveryError`, `error.code` 분기) |
| `time.mjs` | 시각 입력 정규화(`parseTimestampMs`, ISO 변환) |
| `platform.mjs` | 맥 기준 플랫폼 경계(경로 NFC·슬래시 정규화, 대소문자 무시 키, 시각 표기, 단축키, 맥 전용 기능 목록) |
| `recents.mjs` | 최근 프로젝트 정규화·정렬·중복 제거·없는 파일 표시·개수 제한·다시 열기 |
| `recovery.mjs` | 복구 지점 시각 비교, 원본보다 최신인지/원본 없음 판정, 복구 키, 선택지 계약 |
| `model.mjs` | 상태 검증·초기화·순수 리듀서·배너 표시 판정·직렬화 |
| `view.mjs` | 아이콘 중심 뷰 모델(최근 목록 아이템, 배너, 선택지 3개, 닫기 버튼) |
| `recipes.mjs` | AI/API용 결정 함수·레시피(`RECOVERY_RECIPES`, `runRecoveryRecipe`)·API 메타데이터 |
| `index.mjs` | 배럴 export (이름 충돌 없음 테스트로 검증) |

## 2. 본체 연결 지점

1. **최근 프로젝트 저장소 (main 프로세스, macOS Application Support)**
   - 프로젝트를 열거나 저장할 때 `{ path, name?, lastOpenedAt, exists }`를 모아
     `buildRecentProjectList(entries, { platform: 'darwin', limit })` 또는
     `recordRecentProject(entries, project, { platform: 'darwin', limit })`로 목록을 만든다.
   - 파일 존재 확인(`exists`)은 main 프로세스의 macOS 파일 시스템 검사 결과를 넘긴다.
     없는 파일은 목록에서 지우지 않고 `missing: true`로 남겨 UI에 표시한다.
   - 정렬은 `lastOpenedAt` 내림차순, 동률이면 이름·경로 오름차순으로 결정적이다.
     같은 경로는 맥 기준 NFC·대소문자 무시 키로 중복 제거하며 최신 열람 항목이 이긴다.
   - 저장 목록은 최대 `MAX_RECENT_PROJECTS`(10)개다. `limit`으로 조정할 수 있다.

2. **최근 프로젝트 화면·드롭다운 (`EditorShell.svelte`, 시작 화면)**
   - 상태는 `createRecoveryUiState({ recents, recovery, original, dismissedRecoveryKeys, platform: 'darwin' })`로
     만들고 `buildRecoveryUiViewModel(state, { timeZone })` 결과를 렌더링한다.
   - `view.recents.items`의 각 항목은 `icon`·`statusIcon`·`badgeIcon`·`missingLabel`·`actions`를 제공한다.
     - 정상 항목: `icon: 'film'`, `actions[0]`(열기, `folder-open`, 활성)만 사용한다.
     - 없는 파일: `missing: true`, `icon: 'file-warning'`, `badgeIcon: 'alert-triangle'`,
       `missingLabel: '파일 없음'`, 열기 비활성, `actions[1]`(Finder에서 보기, `folder-search`) 활성.
   - 열기 단축키 표기는 `view.recents.openShortcut`(맥 `⌘O`)만 쓴다.
   - 항목 클릭으로 프로젝트를 열면 `reduceRecoveryUi(state, { type: 'record-open', project })`로
     최근 목록을 갱신한다.

3. **비정상 종료 감지와 자동복구 배너 (앱 시작 시)**
   - 자동저장 스냅샷이 있으면 `{ recovery: { projectPath, savedAt, snapshotId? }, original: { path, exists, updatedAt } }`을
     `reduceRecoveryUi(state, { type: 'set-recovery', recovery, original, timeZone })`로 넣는다.
   - 판정 규칙(`evaluateRecoveryCandidate`):
     - 복구 지점 `savedAt`이 원본 `updatedAt`보다 **엄격히 최신**이면 `available: true`, `reason: 'newer-than-original'`.
     - 원본이 없으면(`original: null`, `exists: false`, 또는 시각 없는 원본) `available: true`, `reason: 'original-missing'`.
     - 같거나 더 오래되면 `available: false`, `status: 'not-newer'`이며 배너를 자동 표시하지 않는다.
   - 배너 표시 여부는 항상 `isRecoveryBannerVisible(state)` 또는 `view.banner.visible`만 본다.
   - `view.banner`는 `icon`·짧은 `title`/`detail`·`choices`·`dismiss`만 담는다(문장형 설명 없음).
     - 선택지는 `recover`(복구, `rotate-ccw`, 기본 강조), `open-original`(원본 열기, `folder-open`),
       `discard`(버리기, `trash-2`) 3개이며 아이콘과 짧은 라벨로 렌더링한다.
     - 오래된 복구 지점에서는 `recover`가 `enabled: false`다.
     - 닫기 버튼은 `view.banner.dismiss`(`x`, `배너 닫기`)를 쓴다.

4. **배너 닫기·선택 처리 (이벤트 → 효과 실행)**
   - 닫기 클릭: `{ type: 'dismiss-banner' }` → 배너가 숨겨지고 복구 키가 `dismissedRecoveryKeys`에 기록된다.
     같은 복구 지점이 다시 통보돼도(`set-recovery`) 배너는 재표시되지 않는다.
     더 새로운 `savedAt`의 복구 지점은 새 키가 되어 다시 표시될 수 있다.
   - 복구 클릭: `{ type: 'choose-recovery', choice: 'recover' }`
     → 효과 `open-recovered-project`를 받아 복구 스냅샷 프로젝트를 연다.
   - 원본 열기 클릭: `{ type: 'choose-recovery', choice: 'open-original' }`
     → 효과 `open-original-project`를 받아 원본 프로젝트를 연다.
   - 버리기 클릭: `{ type: 'choose-recovery', choice: 'discard' }`
     → 효과 `discard-recovery-snapshot`을 받아 복구 스냅샷을 정리한다.
   - 세 선택 모두 복구 지점을 정리하고 키를 닫힘 목록에 기록하며 `lastResolution`을 남긴다.
     효과의 `projectPath`·`snapshotId`·`recoverySavedAt`·`recoveryKey`를 그대로 실제 열기/삭제 계층에 넘긴다.
   - 상태는 불변이다. 리듀서는 새 상태 객체와 `effects` 배열을 반환하고, 변경이 없으면 같은 상태 객체를 돌려준다.

5. **상태 저장·복원**
   - `serializeRecoveryUiState(state)` / `deserializeRecoveryUiState(json)`로 JSON 왕복한다.
     `dismissedRecoveryKeys`와 `lastResolution`이 함께 보존되므로 앱을 재시작해도 닫은 배너가 다시 뜨지 않는다.
     손상된 값은 `INVALID_SERIALIZATION`으로 거부한다.
   - 프로젝트를 완전히 닫거나 새 세션을 시작할 때는 `{ type: 'reset', ... }`를 쓴다.

6. **AI/API가 같은 판정을 호출하는 지점**
   - 직접 함수: `evaluateRecoveryDecision({ recovery, original, dismissedRecoveryKeys, platform, timeZone })`이
     UI와 동일한 `candidate`·`dismissed`·`bannerVisible`·`recommendedChoice`·`choices`를 돌려준다.
   - 레시피: `runRecoveryRecipe(id, input)`으로 같은 순수 함수를 호출한다.
     - `list-recents`: 최근 목록 정렬·중복 제거·없는 파일 표시
     - `evaluate-recovery`: 복구 지점 시각 비교·배너 표시·추천 선택지 판정
     - `apply-event`: `{ state, event }` 순수 상태 전이
     - `simulate-flow`: 초기 상태 + 이벤트 열 → `{ state, effects, view }`
     - `build-view`: 상태 → 아이콘 중심 뷰 모델
   - 계약 메타데이터: `RECOVERY_API`(이벤트·선택지·레시피·공개 함수 이름),
     `RECOVERY_EVENT_TYPES`, `RECOVERY_CHOICES`, `RECOVERY_CHOICE_RULES`, `RECOVERY_ICONS`.
   - AI 응답·자동화는 별도 판정 로직을 복제하지 말고 `evaluateRecoveryDecision` 또는 `runRecoveryRecipe`만 호출한다.

## 3. 상태·전이 계약

```js
{
  version: 1,
  platform: 'darwin',
  limit: 10,
  recents: [                  // buildRecentProjectList 결과(정렬·중복 제거·missing 표시 완료)
    {
      id, name, path, pathKey,
      lastOpenedAt, lastOpenedAtMs,
      missing, icon, statusIcon,
    },
  ],
  recovery: null | {          // evaluateRecoveryCandidate 결과
    present: true,
    key,                      // `recovery:<맥 경로 키>:<savedAtMs>`
    projectPath, projectPathKey, snapshotId,
    status: 'available' | 'not-newer',
    available, isNewerThanOriginal, originalMissing, reason,
    recoverySavedAt, recoverySavedAtMs, recoverySavedAtDisplay,
    originalPath, originalPathKey,
    originalUpdatedAt, originalUpdatedAtMs, originalUpdatedAtDisplay,
  },
  dismissedRecoveryKeys: [],  // 닫기·선택으로 닫힌 복구 키(중복 금지, 순서 보존)
  lastResolution: null | {
    action: 'recover' | 'open-original' | 'discard',
    key, projectPath, snapshotId, recoverySavedAt,
    opened: 'recovered' | 'original' | null,
  },
}
```

- 이벤트: `set-recents`, `record-open`, `set-recovery`, `dismiss-banner`, `choose-recovery`, `reset`
- 효과: `dismiss-recovery-banner`, `open-recovered-project`, `open-original-project`, `discard-recovery-snapshot`
- 오류 코드: `INVALID_INPUT`, `INVALID_EVENT`, `INVALID_TRANSITION`, `INVALID_SERIALIZATION`,
  `INVALID_RECIPE`, `UNSUPPORTED_PLATFORM`

## 4. 플랫폼 경계 (맥 기준)

- `PLATFORM_RULES.darwin.baseline === true`, `macOnly === true`로 맥 기준임을 표시한다.
- 경로 정규화(NFC, `\`→`/`, 연속 `/` 축소, 끝 `/` 제거)와 대소문자 무시 비교는
  `getPlatformAdapter(platform).normalizePath/pathKey`만 사용한다.
- 시각 표기(`YYYY-MM-DD HH:mm`)는 `adapter.formatDateTime(ms, timeZone)`만 사용한다.
  UI/테스트에서 날짜 포맷을 직접 만들지 않는다.
- 프로젝트 열기 단축키 표기(`⌘O`)와 없는 파일·Finder 라벨은 어댑터 값을 쓴다.
- 맥 전용 표시·목록화가 필요한 곳은 `MAC_ONLY_FEATURES`(Application Support 최근 목록,
  Finder에서 보기, macOS 파일 존재 확인, 수정자 단축키, 파일명 NFC 정규화)를 사용한다.
- 현재 지원 플랫폼은 `darwin`뿐이며 다른 플랫폼은 `UnsupportedPlatformError`를 던진다.
  Windows/Linux 어댑터는 지금 빌드·테스트하지 않으며, 추가 시 `platform.mjs`의 `PLATFORM_RULES`만 확장한다.

## 5. export 이름 충돌 확인

- 모듈 파일 export와 `index.mjs` 배럴 export가 1:1이며 중복이 없음을 테스트가 확인한다.
- 공개 이름은 최근 프로젝트·복구 도메인 접두어(`RECENT_*`, `RECOVERY_*`, `buildRecentProjectList`,
  `evaluateRecovery*`, `reduceRecoveryUi`, `createRecoveryUiState` 등)를 사용해 본체의 일반 이름과 충돌을 피했다.
- 본체에서 합칠 때는 `import * as recoveryBanner from '.../src/modules/recent-project-recovery-banner/index.mjs'`
  처럼 네임스페이스 import를 쓰면 다른 모듈과 이름 충돌이 없다.

## 6. 검증

- `node --test` 실행 결과 **31개 테스트 전원 통과** (`pass 31`, `fail 0`).
- 커버 범위: 플랫폼 경계(경로·시각·단축키·맥 전용 목록), 최근 목록 정렬·중복 제거·없는 파일 표시·제한·다시 열기,
  복구 지점 최신/동일/오래됨/원본 없음 판정과 키 안정성, 배너 표시·닫기 후 재표시 금지·새 복구 지점 재표시,
  복구/원본 열기/버리기 선택 효과와 오래된 복구 거부, 상태 불변성, 아이콘 중심 뷰 모델, 직렬화 왕복·손상 거부,
  AI 결정 함수·레시피 동일 판정, export 이름 충돌 없음, 일요일 저녁 체크 실사용 흐름.
