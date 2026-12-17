# J/L 컷 UI 모듈 통합 메모

파일: `jl-cut-ui.mjs` (DOM/의존성 없음, 순수 ESM), `jl-cut-ui.test.mjs` (`node --test`)

## 데이터 모델
- `state = { version: 1, clips: [{ id, duration, handles: { audioIn, audioOut, videoIn, videoOut } }], cuts: { "aId>bId": { audioOffset, videoOffset } } }`
- `clips`는 타임라인 순서, 인접 쌍 `(i, i+1)`만 편집 대상. `duration`은 클립 길이, `handles`는 소스 여유분(초).
- 오프셋은 명목 컷 지점 기준 초 단위. `+` = 오른쪽(늦게), `-` = 왼쪽(빠르게).
  - `audioOffset < videoOffset` → `'j'` (J컷, 다음 클립 소리가 먼저)
  - `audioOffset > videoOffset` → `'l'` (L컷, 다음 클립 화면이 먼저)
  - 같으면 `'none'`

## API (`jl-cut-ui.mjs`)
- `createState(clips)` — 검증·정규화. 클립 2개 이상, 고유 id, `duration > MIN_DURATION`, 핸들 ≥ 0.
- `classifyOffsets(audioOffset, videoOffset)` — `'j' | 'l' | 'none'`.
- `applyCut(state, aId, bId, { audioOffset, videoOffset })` — 지정(클램프). 누락 오프셋은 0.
- `releaseCut(state, aId, bId)` — 해제(0,0).
- `invertCut(state, aId, bId)` — J↔L(오디오/비디오 오프셋 교환 후 각 트랙 클램프).
- `nudgeCut(state, aId, bId, { track: 'audio'|'video'|'both', delta })` — 증감.
- `resetState(state)` — 모든 컷 초기화.
- `getCut(state, aId, bId)` / `timeline(state)` — 컷 정보 및 클립별 `audio`/`video` `{start,end}` 구간 산출.
- `serialize(state)` / `deserialize(json)` — JSON 왕복. 범위 밖/겹침/비인접 컷은 throw.
- `dispatch(state, cmd)` / `applyRecipe(state, commands)` — AI·레시피 지시용. `op`: `apply`, `release`(=`clear`), `invert`, `nudge`, `reset`, `restore`.

## 반환/에러 규칙
- 모든 변경 함수는 `{ ok, state, cut?, clamped?, inverse }` 또는 `{ ok: false, error, state }`.
- `error`: `not-adjacent`, `invalid-offset`, `invalid-track`, `invalid-command`, `unknown-op`, `invalid-cuts`, `no-valid-offset`.
- 클램프 범위: 이웃 경계 오프셋, 클립 길이(`MIN_DURATION` 이상), `B.*In` / `A.*Out` 핸들.
- `inverse`는 `dispatch(nextState, result.inverse)`로 직전 상태를 복원하는 명령. UI undo 스택에 그대로 저장 가능.
- `deserialize`는 유효 범위를 벗어난 저장 상태를 거부하므로, 클립/핸들 변경 후에는 `timeline` 기준으로 재검증하거나 새 `state`로 재구성할 것.

## 본체 연결 지점
1. 타임라인 클립 데이터 → `createState` 입력으로 변환(소스 핸들 계산 포함).
2. 컷 경계 드래그/키보드/레시피 → `applyCut`/`nudgeCut`/`invertCut`/`releaseCut` 호출, 결과 `state`를 스토어에 반영하고 `inverse`를 undo 스택에 push.
3. 렌더/플레이어 구간 계산 → `timeline(state)`의 클립별 `audio`/`video` 구간 사용.
4. 프로젝트 저장 → `serialize`, 로드 → `deserialize`. 버전 필드(`version: 1`) 마이그레이션 지점으로 사용.
