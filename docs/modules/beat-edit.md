# beat-edit — 비트 마커 자동 배치 · 에너지 기반 비트 동기화 편집

`src/modules/beat-edit.mjs`(순수 JS)와 `desktop/src/beat_host.rs`(오디오 분석/호스트)가
같은 옵션 정규화·컷 계획 수식을 공유한다. 시간 단위는 초, `frame` 필드는 타임라인 프레임이다.

## 기능
- **비트 검출**: ffmpeg로 곡 오디오를 모노 22.05kHz f32le로 디코드한 뒤 1024pt FFT 스펙트럴 플럭스,
  자기상관 + 콤(comb) 주기/위상 정밀 탐색으로 BPM과 비트 위치를 검출한다.
  4/4 마디 강박(`is_downbeat=true`)과 약박(`is_downbeat=false`)을 구분해 `Beat` 마커로 배치한다.
- **자석 스냅 연동**: 자동 배치된 비트 마커는 타임라인의 `beat:<beat_id>` 스냅 타깃이 되어
  클립 이동(자기 스냅 히스테리시스)·트림·컷(razor)·드롭이 비트에 스냅된다.
- **구간 에너지 곡선**: 0.5초 창 RMS 에너지를 0..1로 정규화해 반환한다.
- **에너지 기반 컷 조절**: `energy_strength`(0..1)로 목표 컷 길이를
  `base * (1 + strength * (0.5 - energy) * 1.5)`로 조절한다. 높은 에너지 구간은 짧게, 낮은 구간은 길게 컷한다.
- **AI 자동 편집 연동**: `/api/review/solve`가 `beat_sync`와 `energy_strength`를 받아
  분석 비트를 solver overrides에 주입하고 stage3 컷 분할에 에너지 곡선을 전달한다.

## API
- `POST /api/beat/analyze` — `{ asset_id?, clip_id?, options? }` → `{ ok, analysis }`
- `POST /api/beat/plan` — `{ asset_id?, clip_id?, plan_options }` → `{ ok, analysis, plan }`
- `POST /api/beat/edit` — `{ asset_id?, operations: [{op:'analyze'|'apply_markers'|'plan'|'apply_cuts', ...}] }`
  → 프로젝트/해시/적용 목록/분석/계획 반환 (마커·분할은 canonical `ManualCommand`로 커밋)

`apply_markers`는 `SyncBeatMarkers` 명령으로 기존 미검증 자동 `downbeat_grid` 마커만 교체하고 수동/문서/큐/검증 마커를 보존한다.
`apply_cuts`는 하드 잠금 클립을 건드리지 않고 비디오 트랙 클립을 계획 컷 프레임에서 분할하며, 한 `/api/beat/edit` 요청의 마커·분할 변경은 단일 원자 커밋(1회 undo)으로 적용된다.

## AI 레시피 (JS)
```js
import { buildBeatSyncEditRecipe, runBeatEditRecipe } from './src/modules/beat-edit.mjs';

const recipe = buildBeatSyncEditRecipe({
  asset_id: 'ast_master',
  beat_sync: true,
  energy_strength: 0.7,
  min_clip_sec: 0.5,
  max_clip_sec: 6,
});
// POST /api/beat/edit 로 recipe를 그대로 전송
await runBeatEditRecipe(recipe, (body) =>
  fetch('/api/beat/edit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())
);
```

## 테스트
- `tests/beat-edit.test.mjs` — 옵션/에너지 컷/마커/스냅 타깃/레시피 단위 테스트
- `src/lib/editor/timelineMath.test.ts` — 클립 이동·트림·razor 비트 스냅 테스트
- `desktop/tests/beat_host.rs` — 합성 120 BPM 클릭 트랙 분석 정확도·강박·에너지·컷 계획
- `desktop/tests/beat_edit_recipe.rs` — 분석→마커 배치→계획→컷 분할 레시피
- `engine/crates/montacut-core/tests/sync_beat_markers.rs` — 자동 마커 교체·보존·단일 undo
