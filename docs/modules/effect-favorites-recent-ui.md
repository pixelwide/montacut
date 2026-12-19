# effect-favorites-recent-ui 통합 가이드

DOM·저장소·플랫폼 의존 없는 순수 ESM 상태 모듈. 실제 효과 적용·미리보기·렌더는 하지 않고
상태 전이와 아이콘 중심 뷰 모델만 제공한다. 본체 `main`은 수정·병합·push하지 않았다.

## 파일

- `src/modules/effect-favorites-recent-ui.mjs` — 효과 패널 즐겨찾기/최근 사용/즐겨찾기만 보기 상태 모듈
- `tests/effect-favorites-recent-ui.test.mjs` — `node --test` 테스트 19개 전원 통과
- `tests/monta-effect-preset-favorites-ui.test.mjs` — 재사용 의존 스크립트 테스트 8개 전원 통과
- `scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs` — 재사용 의존 스크립트(본체 원본과 바이트 동일)

## 기존 모듈 재사용

- 기존 `scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs`를 그대로 import해
  `createPresetCatalog`(프리셋 검증·검색·카테고리/종류 필터·정렬·즐겨찾기만 보기)와
  `normalizeState`(즐겨찾기/usage 정규화)를 재사용한다. 같은 필터/정렬 로직을 중복 구현하지 않는다.
- 기존 상태 형태(`favorites`, `usage`)와 호환되며, 새로 필요한 `recent`, `recentLimit`, `favoritesOnly`만 추가한다.
- 통합 저장소의 `src/modules/effect-favorites-recent-ui.mjs`는 상대 경로
  `../../scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs`로 참조한다.
  의존 스크립트는 본체 `scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs`와
  바이트 동일하게 `scripts/monta-effect-preset-favorites-ui/`에 복사했으며, 모듈 쪽 import 경로만 조정했다.
- 의존 스크립트 테스트는 `tests/monta-effect-preset-favorites-ui.test.mjs`(8개)로 함께 검증한다.
- 기존 `monta-effect-stack-panel-ui`(이펙트 스택 파라미터/히스토리)와는 역할이 겹치지 않는다.
  이 모듈은 "패널 목록의 즐겨찾기·최근·필터 상태"만 담당한다.

## 상태 모델

```js
{
  version: 1,
  favorites: ['fx-glow'],              // trim·중복 제거, 입력 순서 유지
  recent: ['fx-zoom', 'fx-glow'],      // 최신 사용이 index 0, 중복 제거, recentLimit 상한
  recentLimit: 8,                      // 기본 8, 0..50 정수 (0이면 최근 목록 비움)
  favoritesOnly: false,                // 즐겨찾기만 보기 필터
  usage: { 'fx-zoom': 3 },             // 기존 프리셋 카탈로그 usage와 호환
}
```

모든 전이 함수는 입력을 변경하지 않고 동결된 새 상태를 반환한다. 상태가 이미 정규화되어 있고
변화가 없으면 같은 내용의 정규화 상태를 돌려준다. `recent`는 항상 최신순이며 별도 타임스탬프를 저장하지 않는다.

## 상태 전이

| 함수 | 동작 |
| --- | --- |
| `createEffectPanelState(initial?)` | 기본값/저장 상태 정규화(즐겨찾기·최근 trim/중복 제거/상한, `recentLimit` 검증) |
| `toggleEffectFavorite(state, id)` | 즐겨찾기 추가/제거 |
| `setEffectFavorite(state, id, bool)` | 즐겨찾기 명시 설정 |
| `isEffectFavorite(state, id)` | 즐겨찾기 여부 |
| `recordRecentEffect(state, id)` | 사용 기록: 맨 앞으로 이동, 중복 제거, `recentLimit` 초과 시 오래된 항목 제거 |
| `clearRecentEffects(state)` | 최근 목록만 비움(즐겨찾기 유지) |
| `setFavoritesOnlyFilter(state, bool)` / `toggleFavoritesOnlyFilter(state)` | 즐겨찾기만 보기 필터 전환 |
| `resolveRecentEffects(state, effects)` | 최근 id를 현재 효과 목록과 매칭. 없는 id는 `missingIds`로 보고 |
| `queryEffectPanelEffects(presets, state, opts?)` | 기존 카탈로그로 검색·카테고리·종류·정렬 수행 + 상태의 `favoritesOnly` 적용 |
| `buildEffectPanelView(presets, state, opts?)` | 아이콘 중심 뷰 모델(필터 토글, 최근 섹션, 즐겨찾기 섹션, 표시 목록, 카운트) |
| `serializeEffectPanelState` / `deserializeEffectPanelState` | `version: 1` JSON 문자열 왕복. 손상/버전 불일치 코드 제공 |
| `applyEffectPanelRecipe(state, recipe)` | AI/API용 액션 배열 실행(`favorite.toggle`, `favorite.set`, `recent.record`, `recent.clear`, `filter.favoritesOnly.set`, `filter.favoritesOnly.toggle`) |

### 오류 코드 (`EffectPanelStateError.code`)

- `INVALID_EFFECT_ID` — 빈/비문자열 효과 id
- `INVALID_RECENT_LIMIT` — `recentLimit`이 0..50 정수가 아님
- `INVALID_STATE` — 직렬화 입력이 문자열/JSON 객체가 아님
- `UNSUPPORTED_STATE_VERSION` — `version !== 1`
- `INVALID_RECIPE` — 레시피/액션 형식 오류 또는 알 수 없는 액션

기존 카탈로그의 `PresetCatalogError`(`DUPLICATE_PRESET_ID`, `UNKNOWN_PRESET_ID`, `INVALID_SORT` 등)는
`queryEffectPanelEffects`/`buildEffectPanelView`에서 그대로 전파된다.

## 본체 연결 지점

1. **효과 패널 (`src/components/editor/EffectsPanel.svelte`)**
   - 패널 상태를 `createEffectPanelState(saved)`로 초기화하고, 패널 상단에 아이콘 중심 그룹으로 배치한다.
     - 즐겨찾기만 보기 토글: `view.favoritesOnlyToggle`의 `icon`/`filterIcon`/`active`/`ariaLabel`을 그대로 바인딩하고
       클릭 시 `toggleFavoritesOnlyFilter(state)` 결과로 상태 교체.
     - 최근 사용 섹션: `view.recentSection`(`icon: 'clock'`, `label`, `count`, `items`, `missingIds`)를 가로 아이콘 목록으로 렌더.
       항목 클릭 시 호스트가 실제 효과를 적용하고, 이 모듈에는 `recordRecentEffect(state, id)`만 반영.
     - 즐겨찾기 섹션: `view.favoritesSection`(`icon: 'star'`)을 아이콘 그리드로 렌더.
     - 메인 효과 그리드: `view.visible`을 그대로 렌더. 각 항목의 별 버튼은 `isEffectFavorite(state, id)`로 활성 표시하고
       클릭 시 `toggleEffectFavorite(state, id)`.
   - 실제 효과 적용/미리보기/`renderFilterPlan` 호출은 기존 `EffectsPanel.svelte`/`effectPlan.ts` 흐름을 그대로 두고,
     적용 성공 시 `recordRecentEffect`만 호출한다. 이 모듈은 `onCommand`를 호출하지 않는다.

2. **프리셋 목록 로딩 (`effectPlan.ts`의 `COLOR_PRESETS`/`STYLE_LOOKS` 등)**
   - `presets`를 기존 `monta-effect-preset-favorites-ui`가 기대하는 `{ id, name, category, kind }` 형태로 매핑해
     `queryEffectPanelEffects(presets, state, { q, category, kind, sort })`와
     `buildEffectPanelView(presets, state, { q, category, kind, sort })`에 전달한다.
   - 검색/카테고리/정렬 UI는 기존 카탈로그 옵션을 그대로 전달하므로 별도 필터 구현이 필요 없다.

3. **영속화**
   - 기존 저장 키(`montacut-effect-recipes` 등)와 별개로 패널 UI 상태 전용 키(예: `montacut-effect-panel-ui`)에
     `serializeEffectPanelState(state)` 문자열을 저장하고, 로드 시 `deserializeEffectPanelState`로 복원한다.
   - 손상/버전 불일치 시 `EffectPanelStateError.code`를 확인해 `createEffectPanelState()` 기본값으로 폴백한다.

4. **AI/API·레시피**
   - `applyEffectPanelRecipe(state, { actions: [...] })`로 즐겨찾기/최근/필터를 일괄 지시하고 결과 상태를 저장한다.
   - 조회는 DOM 없이 `buildEffectPanelView(presets, state, options)` 또는 `queryEffectPanelEffects`를 직접 호출한다.

## 플랫폼 원칙 (맥 기준)

- 경로·인코더·단축키·OS 분기 코드가 없다. 플랫폼 의존 코드는 0곳이며 맥 전용 부분도 없다.
- 상대 import 경로 1곳(위 "기존 모듈 재사용")만 본체 배치 시 조정하면 macOS/Windows/Linux 어댑터에서 동일하게 동작한다.
- Windows/Linux 빌드·테스트는 이번 작업 범위에서 수행하지 않았다.

## export 이름 충돌 확인

- 이 모듈의 공개 export 20개:
  `EFFECT_PANEL_STATE_VERSION`, `DEFAULT_RECENT_EFFECT_LIMIT`, `MAX_RECENT_EFFECT_LIMIT`, `EFFECT_PANEL_ICONS`,
  `EffectPanelStateError`, `normalizeEffectId`, `createEffectPanelState`, `isEffectFavorite`, `setEffectFavorite`,
  `toggleEffectFavorite`, `recordRecentEffect`, `clearRecentEffects`, `setFavoritesOnlyFilter`,
  `toggleFavoritesOnlyFilter`, `serializeEffectPanelState`, `deserializeEffectPanelState`, `resolveRecentEffects`,
  `queryEffectPanelEffects`, `buildEffectPanelView`, `applyEffectPanelRecipe`.
- 본체 `monta-media-manager`의 `src/`, `scripts/`, `desktop/`, `engine/` 전체 선언과 겹침 0건.
- 기존 형제 효과 모듈(`monta-effect-preset-favorites-ui`, `monta-effect-stack-panel-ui`) export와도 겹침 0건.

## 테스트 증거

- 실행: 통합 저장소 루트에서 `node --test` 및 `node --test tests/effect-favorites-recent-ui.test.mjs tests/monta-effect-preset-favorites-ui.test.mjs`
- 결과: 모듈 자체 테스트 19/19, 의존 스크립트 테스트 8/8, `tests/index.test.mjs` 네임스페이스 테스트 포함 전체 통과(`EXIT:0` 증거는 `INTEGRATION-REPORT.md` 참고)
- 범위: 상수/아이콘, id 정규화, 상태 정규화·중복 제거·상한·불변성, 즐겨찾기 토글/설정, 최근 사용 최신순·중복 제거·상한·0 제한,
  최근 비우기, 즐겨찾기만 보기 필터, 직렬화 왕복·손상/버전 오류, 최근 항목 해석·누락 보고, 기존 카탈로그 필터/정렬 재사용,
  아이콘 중심 뷰 모델(섹션·카운트·빈 상태), AI 레시피 전이·오류, 입력 불변성.

## GLM 사후 검수 대상 표시

> **GLM 사후 검수 대상** — OpenCode Go 경유 `opencode-go/glm-5.3-flash`로 검수한다.
> Z.AI GLM Coding Plan 경로는 사용하지 않는다. GLM 통과 전 `main` 병합·push 금지.

검수 초점:
1. 기존 `monta-effect-preset-favorites-ui` 재사용이 중복 구현 없이 이뤄졌는지(import 경로 1곳 조정 포함)
2. 최근 사용 목록의 최신순·중복 제거·상한(`recentLimit`, 기본 8, 0..50) 경계 동작
3. 즐겨찾기만 보기 필터가 상태 전이와 `queryEffectPanelEffects`/`buildEffectPanelView`에 일관되게 반영되는지
4. 모든 전이의 불변성·동결 반환, 직렬화 왕복, 오류 코드 처리
5. 본체 `EffectsPanel.svelte` 연결 지점이 실제 효과 적용/렌더와 분리되어 있는지
6. export 이름 충돌 0건 및 `node --test` 19/19 통과 증거(`node-test.log`)
