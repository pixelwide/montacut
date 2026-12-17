# 정지 프레임·역재생 UI 모듈 통합 지점

`freeze-reverse-ui.mjs`는 DOM·디코딩·I/O가 없는 순수 ES 모듈이다. 모든 좌표는 **클립 기준 0-based 정수 프레임**, 구간은 반열림 `[start, end)`이다. 본체 수정은 하지 않았고 연결 지점만 정리한다.

## 본체 연결 지점

1. **클립 상태 매핑** — 본체 `JsonClip`의 `src_range`/`tl_range`를 프로젝트 fps로 프레임 환산해 모듈 클립으로 변환한다.
   ```js
   { id: clip.clip_id, sourceIn, sourceOut, direction: 'forward',
     segments: [{ kind: 'source', sourceIn, sourceOut }] }
   ```
   `freeze_pad_frames`는 정지 삽입 결과의 타임라인 증가분과 동기화하고, 결과 클립의 `tl_range`/`src_range`·역재생 플래그를 스토어에 반영한다.
2. **UI 정지 삽입** — 플레이헤드의 클립 상대 프레임 `at`, 지속 프레임 `duration`, 모드 `ripple`/`overwrite`로 `insertFreeze(clip, opts)` 호출. `ripple`은 뒤 클립을 민 경우 타임라인 뒤 클립들의 `tl_range`를 `duration`만큼 이동하고, `overwrite`는 클립 내부만 소비한다(뒤 클립 이동 없음).
3. **UI 역재생 토글** — `toggleReverse(clip)` 또는 `setDirection(clip, 'reverse'|'forward')`. 두 번 토글하면 원래 세그먼트 순서·방향으로 복원된다. 원본 in/out 반전은 `getSourceRange(clip)`의 `timelineSourceStart/End`로 표시한다.
4. **미리보기/렌더러** — `mapTimelineToSource(clip, t)`로 매 프레임 원본 프레임을 조회한다. `t`는 `0..getTimelineLength(clip)-1`만 유효하며 `length`(클립 아웃)는 `OUT_OF_RANGE`다. 정지 구간은 모든 프레임이 기준 원본 프레임을 반환한다.
5. **연결 오디오** — `getAudioPolicy(clip, { linked })`의 `rules`를 오디오 트랙에 적용한다. 정지 구간은 `mute`, 역재생은 `reverse`(또는 피치 보존 정책과 함께 렌더러에 전달). `linked:false`면 `action:'none'`.
6. **실행 취소/저장** — 연산 결과 `{ clip, inverse }`에서 `inverse`를 히스토리에 저장하고 `applyInverse(clip, inverse)`로 되돌린다. 저장은 `serializeClip`/`deserializeClip`로 JSON 왕복한다.
7. **AI/API 레시피** — `applyRecipe(clip, { type, ... })`:
   - `{ type:'insert-freeze', at, duration, mode?, linkedAudio? }`
   - `{ type:'reverse' }` / `{ type:'toggle-reverse' }` / `{ type:'set-direction', direction }`
   - `{ type:'freeze-all', duration?, frame? }`

## API 요약

| 함수 | 용도 |
| --- | --- |
| `createClip` / `validateClip` | 클립 생성·검증(불변 정규화) |
| `getTimelineLength` | 정지 구간 포함 타임라인 길이(프레임) |
| `mapTimelineToSource` / `mapSourceToTimeline` | 타임라인↔원본 프레임 매핑(경계·정지 포함) |
| `getSourceRange` | 원본 in/out과 재생 시작/끝 원본 프레임 |
| `insertFreeze` / `freezeWholeClip` | 정지 삽입(분할·ripple/overwrite)·전체 정지 |
| `toggleReverse` / `setDirection` | 역재생 전환·방향 지정 |
| `getAudioPolicy` | 연결 오디오 처리 규칙 목록 |
| `serializeClip` / `deserializeClip` | 직렬화 왕복 |
| `applyInverse` | 역연산 정보로 되돌리기 |
| `applyRecipe` | AI/API 레시피 실행(결과에 `audioPolicy` 포함) |

## 주의점

- 실패는 `FreezeReverseError.code`로 분기한다: `INVALID_DURATION`, `OUT_OF_RANGE`, `OUT_OF_SOURCE_RANGE`, `INVALID_MODE`, `INVALID_DIRECTION`, `INVALID_FREEZE_ID`, `INVALID_JSON`, `INVALID_RECIPE`, `INVALID_INVERSE`.
- `insertFreeze.at`은 `0..length-1`만 허용한다(클립 아웃 `length` 거부). `duration`은 1 이상 정수.
- `overwrite`는 기준 프레임 뒤 내용을 `duration`만큼 소비하고, 뒤가 부족하면 클립을 `at+duration`까지 연장한다.
- `mapSourceToTimeline`은 정지로 중복된 원본 프레임에 대해 실제 소스 구간을 우선하고, 소스 구간이 없으면 첫 정지 위치를, 없으면 `-1`을 반환한다.
- 세그먼트 경계 프레임은 다음 세그먼트에 귀속된다(반열림). 정지 구간의 마지막 프레임도 기준 원본 프레임이다.
- 이 모듈은 속도 램프·트림/리플 UI와 독립이며, 정지 삽입과 방향 전환·매핑만 담당한다.
