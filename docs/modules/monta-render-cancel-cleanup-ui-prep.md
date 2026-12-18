# 연결 지점 (monta-render-cancel-cleanup-ui-prep)

DOM·FS 의존 없는 순수 ES 모듈. 실제 삭제는 하지 않고 판정 결과만 반환한다.

## 연결 지점
- 내보내기 진행 상태 UI: `createSession` → 취소 버튼에서 `applyCommand(s, { op: 'requestCancel' })`
- 취소 후 정리 단계: `applyCommand(s, { op: 'beginCleanup' })` 후 `cleanupTargets(s)`로 삭제 대상 목록만 표시/전달
- 정리 완료: `applyCommand(s, { op: 'completeCleanup' })`
- 재시작/폐기 선택 UI: `choose(s, 'restart' | 'discard')` (또는 동일 op의 `applyCommand`)
- 저장/복원: `serialize(s)` / `deserialize(json)` (검증 실패 시 `RenderCancelError.code`)
- AI API·레시피: `describeOperations()`로 op 스키마 노출, `applyRecipe(s, [{ op, ... }])`로 동일 연산 순차 실행

## API 요약
- 상수: `STATES`, `KINDS`, `CLEANUP_KINDS`, `DECISIONS`, `SCHEMA_VERSION`, `PLATFORM`, `OPERATIONS`
- 함수: `createSession({ runId, outputs })`, `assertSession(s)`, `applyCommand(s, cmd)`, `applyRecipe(s, cmds)`, `choose(s, choice)`, `cleanupTargets(s)`, `serialize(s)`, `deserialize(json)`, `describeOperations()`, `normalizePath(p)`
- `outputs` 항목: `{ path, kind: 'final' | 'temp' | 'partial', bytes? }`
- 정리 규칙: `temp`/`partial`만 대상, `final` 제외, 같은 경로가 `final`에도 있으면 제외, 중복 제거·정렬
- 오류: `RenderCancelError` (`INVALID_*`, `UNKNOWN_OP`, `INVALID_TRANSITION`, `INVALID_SERIALIZED`)

## 플랫폼 경계
- 맥 기준. 경로 구분자·정규화는 `normalizePath` 한 곳에만 존재(`PLATFORM`에 표시). FS·삭제·인코더는 소비자 몫.
