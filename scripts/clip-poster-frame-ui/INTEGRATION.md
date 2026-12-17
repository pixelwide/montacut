# 통합 노트 — clip-poster-frame-ui.mjs

DOM/프레임워크 의존 없는 순수 모듈. 상태는 `{ [clipId]: { clipId, time, mode: 'custom'|'default', policy: 'first'|'middle'|null } }` 평범한 객체이며 모든 연산은 입력을 변경하지 않고 새 상태를 반환한다.

## 본체 연결 지점

- **클립 모델/스토어**: 클립별 `start`/`end`는 `{ id, start, end }` 형태로 전달. 상태는 프로젝트 타임라인 스토어(또는 클립 메타데이터)에 저장하고, 실행취소 스택에는 각 연산이 반환한 `inverse` 토큰을 푸시한다.
- **타임라인 UI**: 대표 프레임 배지/편집 핸들에서 `setPosterFrame` / `setPosterFrameFromPlayhead` 호출, 초기화 버튼은 `resetPosterFrame`, 다중 선택 초기화는 `resetAllPosters`.
- **트림/분할/복제 파이프라인**:
  - 트림 확정 후 `adjustPosterForTrim(state, updatedClip)`.
  - 복제 시 `inheritPosterForClone(state, sourceClip, targetClip)`.
  - 분할 시 `splitPoster(state, originalClip, splitTime, leftClip, rightClip, policy)`.
- **영속화/API/레시피**: `serializePosterState` / `deserializePosterState`로 JSON 왕복. AI/API는 클립 id + time(초)만으로 `setPosterFrame`을 지시할 수 있다.
- **되돌리기**: `applyInverse(currentState, inverse)`로 이전 상태 복원. `inverse`는 직렬화 가능한 일반 객체(`set`/`batch`/`noop`).

## API 요약

- 조회/정책: `clampTime`, `defaultPosterTime`, `createDefaultPoster`, `getPoster`
- 지정/초기화: `setPosterFrame`, `setPosterFrameFromPlayhead`, `resetPosterFrame`, `resetAllPosters`
- 편집 수명주기: `adjustPosterForTrim`, `inheritPosterForClone`, `splitPoster`
- 경계/직렬화/Undo: `serializePosterState`, `deserializePosterState`, `applyInverse`

## 주의점

- 잘못된 클립/시각은 `TypeError`/`RangeError`로 던진다. UI에서는 호출 전에 클립 범위를 아는 상태여야 하며, 범위 밖 유한 시각은 클램프된다.
- `mode: 'default'` 항목은 트림 시 정책(`first`/`middle`) 기준으로 재계산되고, `mode: 'custom'` 항목만 새 범위로 클램프된다.
- 분할 규칙: 왼쪽은 원본 상속(클램프), 오른쪽은 정책 기본값. 복제 규칙: 원본이 default면 대상 클립 정책 기본값, custom이면 대상 범위로 클램프된 동일 시각.
- `splitTime`은 원본 클립 범위 밖이면 거부된다. `leftClip.id`가 원본과 다르면 원본 항목은 상태에서 제거되며 `inverse`로 복원된다.
- `deserializePosterState`는 버전(`1`)·필드·중복 clipId를 검증하며 클램프는 하지 않는다(클립 범위를 모르므로). 로드 후 필요 시 `adjustPosterForTrim`으로 정합화할 것.
- 타임라인 썸네일/파형/프레임 추출 로직과는 무관하며, 대표 프레임 시각 상태 연산만 담당한다.
