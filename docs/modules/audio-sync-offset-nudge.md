# 연결 지점 (monta-audio-sync-offset-nudge-ui-prep)

DOM·플랫폼 의존 없는 순수 ESM 상태 모듈. 오프셋 단위는 ms이며, 모든 반환 상태/결과는 동결(불변)이고 입력은 변경하지 않는다.
맥 기준 개발·검증만 수행했고 플랫폼 전용 코드는 없다(경로·단축키·아이콘 매핑은 호스트 어댑터 경계).

## 파일
- 모듈: `src/modules/audio-sync-offset-nudge.mjs`
- 테스트: `src/modules/audio-sync-offset-nudge.test.mjs`
- 통합 시 권장 네임스페이스: `audioSyncOffsetNudge` (`src/index.mjs`에 `export * as audioSyncOffsetNudge from './modules/audio-sync-offset-nudge.mjs';`)

## 연결 지점
- **상태 초기화**: 프로젝트 로드/선택 클립 진입 시 `createOffsetNudgeState({ offsetMs, fps, stepMs })`. `offsetMs`는 ±2000ms로 클램프, `fps`는 24/25/30/60만 허용(없으면 `null`), `stepMs` 기본 10.
- **아이콘 -/+ UI**: 현재 오프셋 표시는 `getNudgeView(state)`의 `label`(예: `"+12 ms"`, `"-50 ms"`, `"0 ms"`)과 `canIncrease`/`canDecrease`를 그대로 사용. `-`/`+` 버튼은 `nudgeOffset(state, stepMs, -1 | 1)`에 연결하고 단계 선택은 `setStep(state, 1 | 5 | 10 | 50)`. 0 초기화는 `resetOffset(state)`. 직접 값 설정은 `setOffset(state, ms)`.
- **프레임 변환**: `msToFrames(ms, fps)` / `framesToMs(frames, fps)` / `snapOffsetToFrame(ms, fps)`. 반올림 정책은 0에서 먼 쪽(half away from zero)이며 `framesToMs`는 소수 3자리, `snapOffsetToFrame`은 ±2000ms 클램프. 지원 fps(24/25/30/60) 외 값은 `RangeError`, 문자열·null·NaN은 `TypeError`.
- **선택 클립 일괄 적용**: `applyBatchOffset(clips, offsetMs, { mode: "relative" | "absolute", minMs?, maxMs? })`.
  - `relative`: 클립별 기존 `offsetMs`(없으면 0)에 상대 가산.
  - `absolute`: 모든 클립을 `offsetMs`로 설정.
  - 반환 `{ mode, appliedMs, clips, outOfRange: [{ id, requestedMs, clampedMs }], changedCount }`. 범위를 넘은 클립은 클램프되고 `outOfRange`에 나열된다.
  - 단계 증감 일괄은 `nudgeBatchOffset(clips, stepMs, direction)`(상대 모드 전용).
- **저장/복원**: 프로젝트 저장은 `serializeOffsetNudgeState(state)`(JSON 문자열), 복원은 `deserializeOffsetNudgeState(jsonOrObject)`(schema `version: 1`, 범위 초과 오프셋은 클램프, 손상 입력은 예외).
- **AI/API·레시피**:
  - 상태: `executeOffsetNudgeCommand(state, command)` / `runOffsetNudgeRecipe(state, recipeOrJson)`.
  - 클립 일괄: `executeBatchOffsetCommand(clips, command)` / `runBatchOffsetRecipe(clips, recipeOrJson)`.
  - 명령 타입: 상태 `nudge`·`set`·`reset`·`setStep`·`setFps`, 배치 `apply`·`nudge`·`reset`.

## 공개 API
- 상수: `AUDIO_SYNC_OFFSET_NUDGE_VERSION`, `OFFSET_MIN_MS`, `OFFSET_MAX_MS`, `OFFSET_STEPS`, `DEFAULT_STEP_MS`, `SUPPORTED_FPS`, `BATCH_MODES`
- 검증/변환: `validateFps`, `validateStepMs`, `clampOffsetMs`, `msToFrames`, `framesToMs`, `snapOffsetToFrame`
- 상태: `createOffsetNudgeState`, `nudgeOffset`, `setOffset`, `resetOffset`, `setStep`, `setFps`, `formatOffsetMs`, `getNudgeView`
- 일괄: `applyBatchOffset`, `nudgeBatchOffset`
- API/레시피: `executeOffsetNudgeCommand`, `runOffsetNudgeRecipe`, `executeBatchOffsetCommand`, `runBatchOffsetRecipe`
- 저장/복원: `serializeOffsetNudgeState`, `deserializeOffsetNudgeState`

## 레시피 예시
```json
{
  "version": 1,
  "steps": [
    { "type": "setStep", "stepMs": 5 },
    { "type": "nudge", "stepMs": 50, "direction": -1 },
    { "type": "nudge", "stepMs": 1, "direction": 1 },
    { "type": "set", "offsetMs": 0 }
  ]
}
```

```json
{
  "version": 1,
  "steps": [
    { "type": "apply", "mode": "relative", "offsetMs": 25 },
    { "type": "nudge", "stepMs": 5, "direction": -1 }
  ]
}
```

## 오류 계약
잘못된 입력은 `TypeError`(타입: NaN·문자열·null·불리언 등) 또는 `RangeError`(범위·형식·미지원 fps/step/version/command)로 거부한다.

## export 이름 충돌 확인 (본체 미수정, 읽기 전용 확인)
- 기준 스냅샷 `cb-work/monta-integrate-batch-be`: `src/modules/` 223개, `src/index.mjs` 네임스페이스 223개(중복 0).
- `audio-sync-offset-nudge` 파일·`audioSyncOffsetNudge` 네임스페이스 모두 미존재 → 충돌 없음.
- 기존 `monta-sound-align-offset-finetune-ui-prep`과도 파일명·네임스페이스가 달라 병존 가능.

## 검증 증거
`node --test` (프로젝트 루트): 29 tests, 29 pass, 0 fail.
