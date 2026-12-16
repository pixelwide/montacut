# CMX3600 EDL ↔ Montacut IR/타임라인 매핑 설계 메모

이 문서는 `scripts/edl/`의 순수 EDL 모듈과 Montacut의 실제 IR/타임라인 구조 사이의
향후 어댑터 설계를 정리합니다. **기존 파일은 수정하지 않았고**, 근거는 현재 저장소 코드입니다.

## 1. 근거가 되는 실제 구조

### TypeScript IR (UI/검증 쪽)

- `src/lib/ir/types.ts`
  - `Project` (L473): `schema_version`, `project_id`, `current_rev`, `assets`,
    `timeline`, `lock_table`, `cumulative_protected_set` 등 최상위 문서.
  - `TimelineState` (L464): `sequence`, `tracks`, `clips`, `subtitles`, `markers`.
  - `Sequence` (L165): `name`, `kind`(`mv`|`shorts`), `fps { num, den }`,
    `audio_sample_rate`, `target_duration`, `output_policy`.
  - `Track` (L209): `track_id`, `kind`, `order`, `magnetic_mode`, `muted`,
    `export_enabled`. `TrackKind` (L25)은 `video_primary`, `video_overlay`,
    `audio_master`, `audio_vocal_guide`, `audio_mr_guide`, `audio_sfx`,
    `audio_dialogue`, `audio_bgm`, `subtitle`.
  - `Clip` (L293): `clip_id`, `track_id`, `asset_id`, `src_range`, `tl_range`,
    `speed`, `freeze_pad_frames`, `transform`, `audio_link`, `sync_parent`,
    `transition_in`, `transition_out`, `speed_ramp`, `origin`.
  - `Transition` (L266): `kind`(`dissolve`|`wipe`|`fade_in`|`fade_out`),
    `duration`, `spans_adjacent_frames`, `approved`.
  - `Subtitle` (L315), `RationalTime` (L136: `num`, `timebase`, `rate_den`),
    `Fps` (L130), `TimeRange` (L245).
- `src/lib/ir/schema.ts`
  - 모든 멤버 필수/null 규칙, **unknown member 오류**, 정수만 허용(i64는 `bigint`),
    canonical JSON/해시 규칙. 따라서 IR JSON에 EDL 전용 필드를 임의로 추가할 수 없습니다.
- `src/lib/ir/hashes.ts`
  - `frameIndex` (L64): `seconds(t) * fps.num / fps.den`이 **정확한 정수**가 아니면 오류.
  - `trackRuns` (L105) / `frameMap` (L180): 비디오 트랙은 프레임, 오디오 트랙은
    `audio_sample_rate` 기준 샘플로 프레임 맵을 만듭니다. `isVideo` (L103)는
    `video_primary`/`video_overlay`만 비디오로 봅니다.
  - `stateHash` (L214), `frameMapHash` 등 해시는 정렬/정규화된 IR 값에서 계산됩니다.
- `src/lib/editor/types.ts`
  - UI가 쓰는 JSON DTO: `JsonProject` (L196), `JsonClip` (L70), `JsonTransition` (L43),
    `JsonTrack` (L17), `JsonRationalTime` (L1).
- `src/lib/editor/timelineMath.ts`
  - `makeRationalTime` (L7): `{ num: frame, timebase: fps.num, rate_den: fps.den }`.
  - `makeTimeRange` (L15), `fpsToFloat` (L3).
  - 기존 `formatTimecode` (L22)는 `Math.round(fpsToFloat(fps))` 기반의 논드롭 표시용이며
    드롭프레임을 처리하지 않습니다. EDL 교환에는 `scripts/edl/timecode.mjs`를 사용해야 합니다.

### Rust IR twin (엔진 쪽)

- `engine/crates/montacut-ir/src/model.rs`
  - `Sequence` (L136), `Track` (L186), `Transition` (L274), `Clip` (L300),
    `TimelineState` (L500), `Project` (L510).
- `engine/crates/montacut-ir/src/time.rs`
  - `RationalTime` (L199): 초 = `num * rate_den / timebase` (정확한 유리수, 반올림 없음).
  - `TimeRange` (L310): `start < end`만 허용(빈/역전 범위 오류).
  - `Fps` (L379): `{ num, den }`.
- `engine/crates/montacut-ir/src/validate.rs`
  - `check_overlaps` (L530-566): 같은 트랙 클립 겹침은 **나중 클립의 `transition_in`이
    `approved: true`이고 겹침 길이와 `duration`이 정확히 같을 때만** 허용됩니다.
- 실제 합성 시편 예:
  - `fixtures/synthetic/exchange/mv_v0.project.json`: 30fps, 트랙 `trk_v1`
    (`video_primary`), `trk_a_master`(`audio_master`), `trk_a_vocal_guide`,
    `trk_a_mr_guide`. 비디오 `tl_range`/`src_range`는 timebase 30 프레임, 오디오
    `src_range`는 timebase 48000 샘플, `tl_range`는 timebase 30 프레임.
  - `fixtures/synthetic/exchange/shorts.project.json`: `audio_bgm`, `audio_dialogue`,
    `audio_vocal_guide`, `audio_sfx`, `subtitle`, `video_primary` 트랙.
  - `fixtures/synthetic/exchange/manifest.json`: `state_hash`/`frame_map_hash` 기준값.

## 2. EDL → Montacut 타임라인 (가져오기)

### 2.1 문서/시퀀스

| EDL | Montacut IR | 비고 |
|---|---|---|
| `TITLE` | `timeline.sequence.name` | 없으면 `sequence_id`/파일명 기반 기본값 |
| `FCM` + 호출자 `fps` | `timeline.sequence.fps` | `{ num, den }`; EDL에는 fps가 없으므로 프로젝트 시퀀스 fps를 호출자가 공급 |
| EDL 절대 프레임 인덱스 | `RationalTime` | `makeRationalTime(frame, fps)` = `{ num: frame, timebase: fps.num, rate_den: fps.den }` (`src/lib/editor/timelineMath.ts` L7) |
| `doc.comments` | 어댑터 sidecar | IR `Project`에 문서 주석 필드 없음(`schema.ts` unknown member 금지) |
| 이벤트 `comments` | 어댑터 sidecar(이벤트/클립 ID 키) | `* FROM CLIP NAME`은 에셋 해석 힌트로도 사용 |

- 드롭프레임 `FCM`은 **타임코드 라벨**의 규칙입니다. `parseEdl`이 돌려주는 절대 프레임 인덱스는
  연속된 프레임 수이므로 IR의 `num`(프레임)으로 그대로 사용합니다. 예: 29.97 DF의
  `00:01:00;02` → `1800` 프레임 → `RationalTime { num: 1800, timebase: 30000, rate_den: 1001 }`.
- `frameIndex`(`src/lib/ir/hashes.ts` L64)는 정확한 정수만 허용하므로, 오디오 샘플 등
  다른 timebase에서 프레임으로 변환할 때는 반올림하지 말고 정확한 `seconds` 비율을 먼저
  확인해야 합니다. 정수가 아니면 `SchemaError`가 납니다.

### 2.2 트랙 매핑

EDL의 `track` 토큰은 채널/역할을 세밀하게 구분하지 못하므로(예: `A`, `AA`, `A2`),
IR의 `TrackKind`(9종)와 1:1이 아닙니다. 결정적 기본 규칙과 명시적 매핑을 함께 둡니다.

| EDL track | 기본 IR `TrackKind` | 비고 |
|---|---|---|
| `V`, `V1` | `video_primary` | `timeline.tracks`에서 `order` 순 첫 비디오 트랙 |
| `V2`, `V3`, … | `video_overlay` | 비디오 트랙을 `order` 순으로 정렬해 순번 부여 |
| `A`, `A1` | `audio_master` | 오디오 트랙을 `order` 순으로 정렬해 순번 부여 |
| `A2`, `A3`, … | 오디오 트랙 순번에 따른 `TrackKind` | `Track.kind`가 이미 있으면 그 값을 우선 사용 |
| `AA` | 첫 오디오 트랙(스테레오 쌍은 `A`/`A2`로 분리) | EDL 관례상 양 채널 표기; IR에는 채널 쌍 개념이 없음 |
| `AA/V`, `V/A`, `A/V` | 비디오 이벤트 + 오디오 이벤트로 분리 | 같은 `asset_id`를 참조하는 두 클립으로 만들고 `audio_link.linked_audio_clip_id`로 연결 제안 |
| `B`, `G` | 보조 비디오/오디오 트랙으로 매핑하거나 어댑터 옵션 | 기본값은 명시 필요 |

- `Track`의 `track_id`, `kind`, `order`, `muted`, `export_enabled`는 EDL에 없으므로
  가져오기 시 새로 생성하거나 기존 프로젝트 트랙에 매핑합니다.
- `* FROM CLIP NAME`/`* MONTACUT TRACK: <track_id>` 같은 주석을 어댑터 확장으로 읽으면
  왕복 시 트랙 ID/역할 손실을 줄일 수 있습니다. 단, 표준 `*` 주석은 `edl.mjs`가 그대로
  보존하므로 어댑터가 해석만 하면 됩니다.

### 2.3 클립 매핑

EDL 이벤트 1개 → IR `Clip` 1개(결합 트랙 `AA/V`는 2개로 분리) 제안:

| IR `Clip` 필드 | EDL에서의 값 |
|---|---|
| `clip_id` | `clp_edl_<eventNumber>` 등 결정적 ID(기존 프로젝트와 충돌 회피) |
| `track_id` | 2.2의 트랙 매핑 결과 |
| `asset_id` | `reel`/`FROM CLIP NAME`/`SOURCE FILE` 주석 → `MediaAsset.asset_id` 또는 `rel_path` 매칭 |
| `src_range` | `makeTimeRange(srcIn, srcOut, fps)`; 오디오 에셋은 `source_start`와 timebase 변환 필요 |
| `tl_range` | `makeTimeRange(recIn, recOut, fps)`; 타임라인은 프레임 timebase |
| `speed` | `{ num: 1, den: 1 }` (CMX3600은 속도 미표현) |
| `speed_approved` | `false` 또는 정책값 |
| `freeze_pad_frames` | `0`, `freeze_pad_approved: false` |
| `transform` | identity (`x/y=0`, `scale=1_000_000`, `opacity=1_000_000`, crop 0, keyframes `[]`) |
| `audio_link` | 기본값(`linked_audio_clip_id: null`, `gain_milli_db: 0`, `muted: false`, `l_cut_offset: 0`, `audio_tail_range: null`) |
| `sync_parent` | `{ parent_clip_id: null, offset: 0 }` |
| `transition_in`/`transition_out` | 2.4 참조 |
| `speed_ramp` | `null` |
| `origin` | `{ created_by: 'human', created_at_rev: project.current_rev, split_from_clip_id: null }` |
| `role_hint`/`sub_role_hint` | `asset.role`/`asset.sub_role`에서 채움(EDL 자체에는 없음) |

에셋 해석 순서 제안:
1. 어댑터가 제공한 명시적 reel/클립명 → `asset_id` 테이블.
2. `* FROM CLIP NAME:`(및 `* TO CLIP NAME:`, `* SOURCE FILE:`) 값과 `MediaAsset.rel_path`
   basename/`asset_id` 매칭.
3. `reel` 토큰과 `asset_id`/파일명 앞 8자 매칭.
4. 미해석 시 플레이스홀더 에셋을 만들지 말고 진단/오류로 보고(또는 정책 옵션).

### 2.4 디졸브/와이프 매핑

- `D` 이벤트의 `transitionDuration`(프레임) → `Transition`:
  ```json
  {
    "kind": "dissolve",
    "duration": { "num": 24, "timebase": 30, "rate_den": 1 },
    "spans_adjacent_frames": 24,
    "approved": true
  }
  ```
- `W` → `kind: "wipe"`. `wipePattern`은 IR `Transition`에 필드가 없으므로 어댑터
  sidecar/주석(`* MONTACUT WIPE: 001`)으로 보존합니다.
- 같은 트랙에서 인접 클립의 `tl_range`가 실제로 겹칠 경우, `validate.rs` L530-566의
  INV-04에 따라 **나중 클립의 `transition_in`이 `approved: true`이고 `duration`이
  겹침 길이와 정확히 같아야** 합니다. 겹치지 않는 인접 컷에 전환 메타데이터만 붙이는
  경우는 `approved` 정책을 어댑터가 정합니다.
- `transition_out`은 이전 클립에 중복 기록할지, 아니면 `transition_in`만 쓸지 어댑터
  규칙으로 고정합니다(왕복 시 중복 방지).
- `BL`(black) 릴 + 디졸브는 IR `fade_in`/`fade_out`으로 매핑할 수 있지만 CMX3600
  표기 관례이므로 옵션으로 두고 기본은 `dissolve`로 둡니다.
- 자막(`timeline.subtitles`)과 마커(`timeline.markers`)는 CMX3600에 문법이 없으므로
  EDL 가져오기에서는 생성하지 않습니다.

## 3. Montacut 타임라인 → EDL (내보내기)

1. `sequence.fps`를 `fps`로 넘기고, 29.97/59.94에서 드롭프레임을 쓸지 옵션으로 정합니다
   (`FCM`). `title = sequence.name`.
2. `timeline.tracks`를 `Track.order` 순으로 정렬하고 2.2의 역방향 규칙으로 EDL 트랙 토큰을
   배정합니다. `subtitle` 트랙은 CMX3600에 표현이 없으므로 기본 제외(또는 옵션).
3. `timeline.clips`를 트랙별 `tl_range.start` 순(동시각은 `clip_id` 순)으로 정렬해 이벤트
   번호를 1부터 부여합니다. `recIn/recOut`은 `tl_range`, `srcIn/srcOut`은 `src_range`를
   정확한 프레임 인덱스로 변환합니다(`frameIndex`, `src/lib/ir/hashes.ts` L64).
4. `reel`은 `asset_id` 또는 `rel_path` basename에서 공백 제거 후 8자 이내로 안정적으로
   절단하고, 원본 파일명은 `* FROM CLIP NAME: <basename>`으로, 필요 시
   `* MONTACUT CLIP: <clip_id>` / `* MONTACUT TRACK: <track_id>` 주석을 추가합니다.
5. `transition_in`이 있는 클립은 `D`/`W` 이벤트와 duration으로 출력합니다. 겹침이 있는
   클립은 `parseEdl`이 소스/레코드 길이 동일을 요구하므로, 내보내기 전에 전환 구간을
   포함한 `tl_range`/`src_range` 길이가 같은지 확인해야 합니다.
6. **손실 표현 주의**: CMX3600은 `speed != 1/1`, `freeze_pad_frames != 0`, 키프레임/변환,
   오디오 게인/뮤트/링크, 자막, 마커, 락/브랜치를 표현하지 못합니다. 내보내기 정책은
   다음 중 하나로 고정해야 합니다.
   - 전제조건 검사 후 미지원 속성은 오류/경고(권장: `speed != 1` 또는 `freeze_pad != 0`이면
     거부 또는 사전 conform).
   - 또는 주석 확장 + 손실 허용 모드.
7. 생성된 EDL을 다시 `parseEdl`해 `tl_range`/`src_range` 프레임과 `FROM CLIP NAME` 주석이
   보존되는지 왕복 검증합니다(해시/상태 해시는 EDL에 포함되지 않으므로 별도).

## 4. 설계상 경계와 후속 작업

- 이 모듈은 **순수 텍스트/프레임 변환**만 담당하고, IR/에셋/프로젝트 상태는 건드리지 않습니다.
- 실제 어댑터(`edlToProject`, `projectToEdl`)를 추가할 때는 `src/lib/ir/schema.ts`의
  unknown-member 규칙을 지켜 `Project`를 구성하고, `frameIndex`/`frameMapHash`로 정합성을
  검증하는 별도 단위 테스트가 필요합니다.
- 오디오 샘플 timebase(`MediaAsset.source_start`/`src_range`)와 EDL 타임코드의 정확한
  변환은 에셋 샘플레이트/프레임레이트의 유리수 관계에 따라 달라지므로, 비정수 변환 시
  정책(거부 또는 명시적 반올림 규칙)을 먼저 확정해야 합니다.
