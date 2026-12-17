# clip-duplicate-array-ui 통합 메모

## 모듈
- `clip-duplicate-array-ui.mjs` (DOM/프레임워크 의존 없음, 순수 ESM)

## 공개 API
- `validateClip(clip)` → `{ ok, errors }`
  - clip 필수 필드: `id`, `trackId`(비어 있지 않은 문자열), `start >= 0`, `duration > 0`
- `validateDuplicateOptions(options, clip?)` → `{ ok, errors, value }`
  - `count`: 정수 `1..MAX_COUNT(50)`, 기본 1
  - `interval`: 클립 간 간격(>= 0, 기본 0). 다음 시작 = 이전 시작 + duration + interval
  - `direction`: `'after' | 'before' | 'parallel'`, 기본 `'after'`
  - `targetTrackId`: `parallel`이면 필수이며 원본 트랙과 달라야 함. `after`/`before`는 생략하거나 원본 트랙과 같아야 함
  - `overlapPolicy`: `'shift' | 'reject'`, 기본 `'shift'`
  - `propertyPolicy`: `'inherit' | 'reset'`, 기본 `'inherit'`
  - `resetFields`: 문자열 배열, 기본 `Object.keys(RESET_DEFAULTS)` (`name`, `color`, `opacity`, `locked`). `reset` 시 알려진 필드는 기본값으로, 모르는 필드는 삭제
- `planDuplicateArray(selection, options?, context?)` → `{ ok: true, plan } | { ok: false, errors }`
  - `selection`: 단일 clip 객체 또는 길이 1 배열 (빈 배열은 `EMPTY_SELECTION`)
  - `context.clips`: 기존 타임라인 클립 배열(겹침 판정 및 id 충돌 회피용)
  - `plan`: `{ version, sourceId, sourceTrackId, options, copies, rejected, undo }`
  - id 규칙: `` `${source.id}__dup${n}` `` (n=1부터, 기존/이미 발급된 id 건너뜀)
  - `shift`: 후보 시작에서 겹치는 클립 끝으로 순차 밀어냄(항상 뒤로). `reject`: 해당 사본을 `rejected[{ index, trackId, start, reason: 'overlap' }]`에 기록하고 제외
  - `undo`: `{ type: 'delete-clips', clipIds, restoreSelectionId }`
- `validatePlan(plan)` → `errors[]`
- `serializePlan(plan)` → JSON 문자열 (유효하지 않으면 `TypeError`)
- `deserializePlan(text)` → `{ ok: true, plan } | { ok: false, errors }` (버전/형태 검증)

## 본체 연결 지점
1. UI 복제 다이얼로그/단축키: 옵션을 `validateDuplicateOptions`로 검증해 필드별 에러 표시.
2. 적용 전 미리보기: `planDuplicateArray` 결과의 `copies`/`rejected`를 그대로 렌더링. DOM은 본체에서만 사용.
3. 적용: `plan.copies`를 타임라인 클립 목록에 추가하고, 되돌리기 스택에는 `plan.undo`를 push.
4. API/레시피: 요청 본문을 그대로 `planDuplicateArray`에 전달하고, 저장/전송 시 `serializePlan`, 복원 시 `deserializePlan` 사용.

## 주의점
- `interval`은 시작 간격이 아니라 **클립 간 간격(gap)** 이다.
- `before`에서 시작이 0 미만이면 0으로 클램프되며, `shift`가 겹침을 뒤로 밀 수 있다.
- `shift`는 항상 시간 증가 방향으로만 이동한다.
- `reject`에서 거부된 사본은 id를 소비하지 않는다.
- 입력 클립/컨텍스트는 변경하지 않는다(불변).
- 스키마 변경 시 `VERSION`을 올리고 `validatePlan`/`deserializePlan`을 함께 갱신할 것.
- 본 모듈은 클립 분할·병합, 일반 복사/붙여넣기, 실제 타임라인 상태 저장을 다루지 않는다.
