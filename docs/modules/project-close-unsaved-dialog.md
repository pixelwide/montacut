# 프로젝트 닫기 미저장 확인 대화상자 연동 지점

순수 모듈: `src/modules/project-close-unsaved-dialog.mjs`
테스트: `node --test src/modules/project-close-unsaved-dialog.test.mjs`

DOM·프레임워크·플랫폼 API 의존 없음. UI는 `buildCloseDialogModel(state)`의 아이콘·문구 키·액션 operation만 렌더하고, 판정과 전이는 모두 이 모듈이 계산한다.

## API 요약

- 상수: `CLOSE_PHASES`, `CLOSE_CHOICES`, `CLOSE_VERDICTS`, `CLOSE_INTENTS`, `CLOSE_ACTIVE_WORK`, `CLOSE_DIALOG_VARIANTS`, `CLOSE_ICONS`, `CLOSE_MESSAGE_KEYS`, `CLOSE_ERROR_CODES`
- 초기 상태: `createProjectCloseState({ projectId?, dirty?, open?, activeWork?, selection?, playheadFrame?, autosave?, projectRevision?, lastManualSaveRevision?, pendingIntent? })`
- 판정: `evaluateCloseRequest(state)` → `{ verdict, phase, autosaveLatest, dialogVariant, messageKey }`
- 닫기 요청: `requestProjectClose(state, { intent?: 'close' | 'open-new' })`
  - 변경 없음 → 즉시 `closed`
  - 미저장 변경 → `unsaved` 대화상자 상태
  - 자동저장본 최신 → `dialogVariant: 'autosave-latest'`, `noticeKey`로 안내 구분
  - 렌더·내보내기 진행 중 → `confirm-interrupt` 우선
- 중단 확인: `resolveCloseInterrupt(state, confirm)` (`false`면 작업 유지·편집 계속)
- 선택: `applyCloseChoice(state, 'save' | 'discard' | 'cancel')`
  - `save` → `saving` → `completeProjectCloseSave(state, { ok, error? })`
  - 실패 시 `save-failed` 유지(닫기 중단, `error` 보존), 재시도·저장 안 함·취소 가능
  - `discard` → `closed` (`discardedChanges: true`)
  - `cancel` → `editing`, `restorePlan`에 선택 영역·재생 위치 보존
- UI 모델: `buildCloseDialogModel(state)` → `{ visible, variant, titleKey, messageKey, noticeKey, icon, actions, busy, error, autosaveLatest, interruptedWork, intent }`
  - 각 `actions[].operation`을 그대로 `executeCloseOperation`에 넘기면 UI와 AI가 같은 전이를 사용
- AI·레시피: `executeCloseOperation(state, op)`, `runCloseRecipe(state, ops)`
  - op: `{ type: 'request-close', intent? }`, `{ type: 'resolve-interrupt', confirm }`, `{ type: 'choice', choice }`, `{ type: 'complete-save', ok, error? }`
- 직렬화: `serializeCloseState(state)`, `deserializeCloseState(json)`

## 본체 연결 지점

1. `src/components/editor/EditorShell.svelte`의 프로젝트 닫기·새 프로젝트 열기 요청
   - 현재 `boot.dirty`, 렌더/내보내기 진행 플래그, `boot.view_state.selected_clip_ids`/`selected_track_id`, `playheadFrame`, 자동저장 최신 여부로 `createProjectCloseState` 생성
   - 요청 시 `requestProjectClose` 호출 후 `buildCloseDialogModel`로 모달 표시
   - `actions[].operation` 실행: 저장 선택은 `saveProjectSnapshot()` 호출 후 성공/실패를 `completeProjectCloseSave`에 전달
   - 즉시 닫힘·닫힘 완료 시 기존 프로젝트 전환/창 닫기 흐름 실행, 취소 시 `restorePlan`의 선택 영역·재생 위치를 그대로 유지
2. `src/components/editor/ProjectOpenDialog.svelte`의 `current.dirty` 가드
   - 기존 `pendingAction` 분기를 이 모듈의 `unsaved` 대화상자 상태로 대체하거나 병행 가능
   - `intent: 'open-new'`로 새 프로젝트 열기 요청을 구분
3. `src/lib/editor/api.ts`
   - `ProjectSummary.dirty`·`saveProjectSnapshot()` 결과를 상태 입력으로 전달. 저장 실패 오류 객체/문자열을 `completeProjectCloseSave`의 `error`로 전달
4. 자동저장 최신 판정
   - 자동저장 계층에서 계산한 `autosave: { available, isLatest, revision?, savedAt? }`을 전달하거나, `projectRevision`·`lastManualSaveRevision`·`autosave.revision`을 넘겨 모듈이 계산
5. UI 원칙
   - `CLOSE_ICONS`와 짧은 `CLOSE_MESSAGE_KEYS`만 사용한 아이콘 버튼 3개(저장/저장 안 함/취소) 또는 2개(중단/계속 편집) 흐름. 문구는 i18n 키로 교체 가능
6. 플랫폼
   - 플랫폼 의존 코드 없음(맥 기준 개발, Windows/Linux 빌드·테스트는 범위 밖). 경로·인코더가 필요한 연동은 호출 계층에 둔다.

## export 이름 충돌 확인

본체 `src`, `desktop/src`에서 위 export 이름(`CLOSE_*`, `createProjectCloseState`, `requestProjectClose`, `runCloseRecipe` 등) 사용처 0건 확인.
