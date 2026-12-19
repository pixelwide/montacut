# 연동 메모 — privacy-blur-track-ui

파일: `privacy-blur-track-ui.mjs` (순수 모듈, DOM/브라우저 의존 없음), `privacy-blur-track-ui.test.mjs`.

## 본체 연결 지점

1. **타임라인 프레임 렌더러**
   - `activeRegionsAt(stateOrRegions, frame)`으로 해당 프레임의 활성 영역과 보간된 정규화 사각형(`{x,y,w,h}`)을 받아 캔버스 크기로 곱해 블러/모자이크 적용.
   - 결과 항목: `{ id, kind, label, mode, strength, rect, frame }`. 좌표·강도 모두 0~1.
2. **영역 편집 UI**
   - 선택: `select(state, id|ids)` → `beginEdit(state, id)` → 드래그/리사이즈 중 `preview(state, patch)` → `commit(state)` 또는 `cancel(state)`.
   - 미리보기 화면은 `resolveStateRegions(state)`(또는 `activeRegionsAt`)를 사용하면 확정 전 초안이 반영된다. `state.regions` 원본은 확정 전까지 변하지 않음.
   - 좌표 입력은 `normalizeRect`/`createRegion`이 0~1로 클램프하고 NaN/역전 구간을 거부.
3. **구간 편집 도구**
   - 분할 `splitRegion(region, frame)` (분할 경계에 보간 키프레임 자동 보강), 병합 `mergeRegions(a,b)`, 구간 조정 `resizeRegion(region,{startFrame,endFrame})`, 겹침 일괄 병합 `mergeOverlapping(regions)`.
   - 키프레임: `addKeyframe`/`updateKeyframe`(동일 프레임 교체), `removeKeyframe`.
4. **일괄 조작**
   - `setStrength(state, strength, ids?)`(기본 선택 영역), `setKindEnabled(state, kind, enabled)`.
5. **저장/복원 및 AI 레시피**
   - `serializeState`/`deserializeState`(선택 상태 포함, draft 제외), `serialize`/`deserialize`(영역 배열만).
   - AI/레시피는 DOM 없이 동일 함수 호출로 영역 생성·구간 편집·강도 변경 가능.

## 주의점

- 프레임은 0 이상 정수, 구간은 `startFrame <= frame <= endFrame` **양끝 포함**. 잘못된 프레임/역전 구간은 예외.
- `strength`는 0~1로 클램프, 좌표는 0~1 정규화 및 캔버스 밖으로 나가지 않게 클램프(면적 0이 되면 거부).
- 변경이 없으면 상태 함수는 **동일 객체**를 반환하므로 참조 비교로 리렌더 스킵 가능. 단, `commit`은 draft 제거를 위해 새 상태를 반환.
- `mergeOverlapping`은 **같은 `kind`**의 겹침/인접 구간을 병합한다(얼굴 여러 명을 개별 유지하려면 직접 병합하지 말 것).
- 키프레임 중복 프레임은 나중 값 우선. `splitRegion`은 경계 보간을 보존하도록 경계 키프레임을 추가할 수 있다.
- 상태는 불변 갱신이며 입력 region/state를 직접 변형하지 않는다.
