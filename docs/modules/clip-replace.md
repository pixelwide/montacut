# 몬타컷 클립 교체 모듈 연결 지점

모듈: `clip-replace.mjs` (순수 함수, 의존성 없음) / 테스트: `node --test clip-replace.test.mjs`

## 본체 연결 지점

1. **소스 교체 액션 핸들러** (클립 교체 UI/커맨드 진입점)
   - `validateReplaceInput({ clip, newSource })`로 사전 검증.
   - `buildReplacePlan({ clip, newSource, options })` 호출.
   - `plan.ok === false`이면 `plan.reason`으로 사용자 안내:
     - `CLIP_LOCKED` → 잠금 해제 요청
     - `SOURCE_TOO_SHORT` → 더 긴 소스 요구
     - `TRIM_DISABLED` → 트림 허용 옵션 안내
     - `INVALID_INPUT` → `plan.errors` 표시
2. **타임라인 상태 갱신**
   - 성공 시 `applyReplacePlan(clip, plan)` 결과를 클립 목록에 반영 (원본 불변).
   - `plan.range`(start/end)가 새 소스 기준 트림 구간, `plan.preserved`가 효과·전환·마커.
3. **되돌리기(Undo) 스택**
   - 실행 직전 `plan.snapshot`을 Undo 엔트리에 저장.
   - Undo 시 `restoreFromSnapshot(snapshot)` 결과로 클립 복원.
4. **옵션 매핑**
   - `allowTrim`(기본 true), `minDuration`(기본 0.1초), `preserveEffects`/`preserveTransitions`/`preserveMarkers`(기본 true).
   - 잠금 클립 정책은 현재 "교체 차단"이며, 잠금 무시가 필요하면 핸들러에서 `clip.locked=false` 사본을 넘기면 된다.
