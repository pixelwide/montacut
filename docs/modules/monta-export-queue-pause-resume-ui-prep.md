# Integration (monta-export-queue-pause-resume-ui-prep)

DOM/플랫폼 의존 없는 순수 모듈. UI, AI API, 레시피가 같은 명령 객체를 사용한다.

## 연결 지점
- 큐 렌더링: `createQueue(items)` 결과를 그대로 상태로 사용 (`id`, `status`, 원본 필드 보존).
- 버튼/단축키: `createCommand(...)` → `applyCommand(queue, command)` → 반환된 새 큐로 교체.
- AI API/레시피: `serializeCommand`로 JSON 문자열 전송, 수신 측에서 `deserializeCommand` 후 `applyCommands`로 일괄 적용.
- 실행기 연동: `status === 'running'` 항목은 pause 외 이동/제거 불가. pause 성공 시 실행기 일시정지, resume 성공 시 재개 호출.

## API
- `STATES`: `waiting | running | paused`
- `createQueue(items)`: 검증·정규화(중복 ID/잘못된 상태 거부, 기본 `waiting`). 항목은 동결됨.
- `createCommand(type, id, { direction }?)`: `type`은 `pause | resume | move | remove`, `move`만 `direction: 'up' | 'down'`.
- `serializeCommand(command)` / `deserializeCommand(json)`: 정규화된 JSON 명령 상호 변환.
- `applyCommand(queue, command)`: 불변 갱신. 검증 실패 시 `Error` throw.
- `applyCommands(queue, commands)`: 순서대로 적용.

## 규칙
- 전이: `running → paused`(pause), `paused → running`(resume)만 허용.
- 이동: `waiting` 항목만, 인접 `waiting` 항목과만 교환. 경계이거나 인접 항목이 `running`/`paused`면 변경 없는 no-op 반환.
- 제거: `running` 항목 거부, `waiting`/`paused` 허용.
- 모든 연산은 원본 큐를 변경하지 않는다.
