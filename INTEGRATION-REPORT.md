# 몬타컷 완료 모듈 브랜치 통합 배치 BN 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bn` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BM 통합 (`cb/integrate-20261219-bm`, HEAD `eba266d`, BM 독립 검수 통과·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-bn`
- 통합 커밋: `75c2de2f11be416d1ef1e4929aa204d43377cd2d` (`feat: integrate batch BN completed modules (reverse playback, marker chapter, freeze hold, poster pick, audio detach relink)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BM `eba266d` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BM(검수 통과, 수정 커밋 없음) 이후 완료된 신규 모듈 5개를 중복 없이 BN에 통합했다.**

- BN 신규 통합 모듈: **5개**
  - `clipReversePlayback` — 클립 역재생 토글 (`src/modules/clip-reverse-playback.mjs`)
  - `timelineMarkerChapter` — 타임라인 마커·챕터 (`src/modules/timeline-marker-chapter.mjs`)
  - `clipFreezeFrameHold` — 클립 정지 화면 구간 삽입 (`src/modules/clip-freeze-frame-hold.mjs`)
  - `clipPosterFramePick` — 클립 대표 썸네일 프레임 지정 (`src/modules/clip-poster-frame-pick.mjs`)
  - `clipAudioDetachRelink` — 클립 오디오 분리·재연결 (`src/modules/clip-audio-detach-relink.mjs`)
- BM까지 통합된 237개 모듈은 기준선에 그대로 승계했으며 중복 통합하지 않았다.
- 누적 구조(BN): `src/modules/` **242**개 엔트리, `src/index.mjs` **242**개 네임스페이스 export(중복 0·런타임 키 242개 고유·export 대상 파일 누락 0), `tests/` **243**개 엔트리, `docs/modules/` **242**개 문서.
- 전체 테스트: `node --test` **6126/6126 통과, 실패 0, EXIT:0** (BM 6023 + 신규 5개 테스트 103).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (242개 네임스페이스 목록과 런타임 export 키 완전 일치 확인).
- 신규 모듈 5개 집중 재실행: **103/103 통과, 실패 0, EXIT:0**.
- 미완료로 제외한 신규 모듈: 없음.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 단위: 없음(5개 단위 모두 원본 로그 `EXIT:0`).
- `INTEGRATION.md` 최상단에 배치 BN 절을 추가해 5개 모듈의 본체 연결 지점과 누적 242개 구조를 명시했다.
- GLM BC 사후 검수 지적(과잉 주장) 잔존 0건을 grep으로 재확인했다(아래 6절).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BM 보고서 커밋 `eba266d` 2026-12-19 16:39, BM 독립 검수 보고서 2026-12-19 16:41(판정: 통과, 차단 사유 없음, 수정 필요 0, BM 검수 지적 수정 커밋 없음, `monta-fix-batch-bm-review` 없음).
- 탐색 대상: `~/cb-work/` 전체에서 2026-12-19 16:37 이후 생성·갱신된 `monta-*` 디렉토리, `logs/`, `prompts/` (logs/prompts 제외).
- BM(16:39) 이후 갱신된 모듈·통합 산출물:
  - `monta-clip-audio-detach-relink-ui-prep/` (16:46~16:48) — 클립 오디오 분리·재연결 모듈 1개, 로그 `EXIT:0`, 23/23 통과
  - `monta-clip-poster-frame-pick-ui-prep/` (16:53~16:54) — 클립 대표 썸네일 프레임 지정 모듈 1개, 로그 `EXIT:0`, 16/16 통과
  - `monta-clip-freeze-frame-hold-ui-prep/` (17:01~17:05) — 클립 정지 화면 구간 삽입 모듈 1개, 로그 `EXIT:0`, 26/26 통과
  - `monta-timeline-marker-chapter-ui-prep/` (17:08~17:10) — 타임라인 마커·챕터 모듈 1개, 로그 `EXIT:0`, 24/24 통과
  - `monta-clip-reverse-playback-ui-prep/` (17:13) — 클립 역재생 토글 모듈 1개, 로그 `EXIT:0`, 14/14 통과
  - `monta-review-batch-bm/` (16:41) — BM 독립 검수 보고서만 존재(모듈 아님)
  - `monta-integrate-batch-bn/` (17:13) — 본 배치 작업 저장소
- 16:37 이후 생성·갱신된 모듈 프롬프트는 위 5개뿐이며 모두 완료 증거가 있다. 미완료 모듈 없음.
- **BN 신규 통합: 5개**, 미완료 제외 0개.

### 1-2. 완료 증거·원본 테스트

| 원본/통합 단위 | 로그 | 로그 EXIT | 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-clip-reverse-playback-ui-prep` (`clip-reverse-playback`) | `~/cb-work/logs/monta-clip-reverse-playback-ui-prep.log` | 0 | `tests/clip-reverse-playback.test.mjs` 14 | `clipReversePlayback` |
| `monta-timeline-marker-chapter-ui-prep` (`timeline-marker-chapter`) | `~/cb-work/logs/monta-timeline-marker-chapter-ui-prep.log` | 0 | `tests/timeline-marker-chapter.test.mjs` 24 | `timelineMarkerChapter` |
| `monta-clip-freeze-frame-hold-ui-prep` (`clip-freeze-frame-hold`) | `~/cb-work/logs/monta-clip-freeze-frame-hold-ui-prep.log` | 0 | `tests/clip-freeze-frame-hold.test.mjs` 26 | `clipFreezeFrameHold` |
| `monta-clip-poster-frame-pick-ui-prep` (`clip-poster-frame-pick`) | `~/cb-work/logs/monta-clip-poster-frame-pick-ui-prep.log` | 0 | `tests/clip-poster-frame-pick.test.mjs` 16 | `clipPosterFramePick` |
| `monta-clip-audio-detach-relink-ui-prep` (`clip-audio-detach-relink`) | `~/cb-work/logs/monta-clip-audio-detach-relink-ui-prep.log` | 0 | `tests/clip-audio-detach-relink.test.mjs` 23 | `clipAudioDetachRelink` |

- 5개 원본 단위 모두 `node --test` 전원 통과·`EXIT:0` 로그 확인.
- 모듈 소스·문서는 원본과 `cmp` 바이트 동일하게 보존했다. 테스트는 통합 위치(`tests/`)에서 `../src/modules/...`를 가리키도록 import 경로만 조정했고(각 1~2줄), 테스트 내용·개수는 원본과 동일하다(diff 확인).
- BM까지 통합된 237개 모듈은 BM 기준선(`eba266d`)에 그대로 포함되어 있으며 소스·테스트·문서 변경 없음.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bn-test.log`)

```
ℹ tests 6126
ℹ suites 0
ℹ pass 6126
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bn-index.log`)
- 신규 5개 집중 재실행 → **103/103 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bn-new.log`)
- 수치 정합: BM 6023 + 14 + 24 + 26 + 16 + 23 = **6126**.
- 구조 검증: `src/modules/` 242개, `tests/` 243개 엔트리, `docs/modules/` 242개, `src/index.mjs` export 242개, 런타임 키 242개 고유(중복 0), export 대상 파일 누락 0.
- export 이름 충돌: 신규 네임스페이스 5개(`clipReversePlayback`, `timelineMarkerChapter`, `clipFreezeFrameHold`, `clipPosterFramePick`, `clipAudioDetachRelink`) 모두 기존 `src/index.mjs`·`tests/index.test.mjs` 목록에 없었고, 모듈 파일 경로 5개도 기존 `src/modules/`·`tests/`·`docs/modules/`와 겹침 0건. 모듈 내부 export 식별자는 네임스페이스로 격리되며, `timeline-marker-chapter`의 일부 식별자(`MARKER_COLORS` 등 5개)는 기존 `marker-chapter-ui`와 이름이 같지만 서로 다른 네임스페이스(`timelineMarkerChapter`/`markerChapter`)로 충돌하지 않는다.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `clipReversePlayback` | `src/modules/clip-reverse-playback.mjs` | `tests/clip-reverse-playback.test.mjs` (14개) | `docs/modules/clip-reverse-playback.md` |
| `timelineMarkerChapter` | `src/modules/timeline-marker-chapter.mjs` | `tests/timeline-marker-chapter.test.mjs` (24개) | `docs/modules/timeline-marker-chapter.md` |
| `clipFreezeFrameHold` | `src/modules/clip-freeze-frame-hold.mjs` | `tests/clip-freeze-frame-hold.test.mjs` (26개) | `docs/modules/clip-freeze-frame-hold.md` |
| `clipPosterFramePick` | `src/modules/clip-poster-frame-pick.mjs` | `tests/clip-poster-frame-pick.test.mjs` (16개) | `docs/modules/clip-poster-frame-pick.md` |
| `clipAudioDetachRelink` | `src/modules/clip-audio-detach-relink.mjs` | `tests/clip-audio-detach-relink.test.mjs` (23개) | `docs/modules/clip-audio-detach-relink.md` |

### 클립 역재생 토글 (`clipReversePlayback`)

- **진입 지점**: `toggleReversePlayback(clipSettings)`로 역재생을 토글하고 두 번 토글하면 원래 구간·설정이 복원된다. `buildReverseClipPlan`으로 출력 프레임 수·길이를, `mapReverseTimelineToSource(plan, timelineMs)`로 원본 `sourceFrame`·`sourceTimeMs`·`direction`을 얻는다.
- **아이콘 UI**: `plan.indicator`가 있으면 작은 역재생 아이콘(`icon: 'reverse'`)만 표시한다.
- **오디오·정렬**: `plan.audio`와 `excludeFromSoundAlignment`로 역재생 오디오 처리·사운드 정렬 제외를 판정한다.
- **AI/API·저장**: `evaluateReversePlayback`, `serializeReversePlaybackState`/`deserializeReversePlaybackState` 제공.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음.

### 타임라인 마커·챕터 (`timelineMarkerChapter`)

- **진입 지점**: `addMarker`(근접 병합 기본 0.35초), `removeMarker`, `renameMarker`, `setMarkerColor`, `findPreviousMarker`/`findNextMarker`, `getActiveMarker`, `buildChapters`, `buildTimelineMarkerState`로 마커 아이콘·목록·챕터를 판정한다.
- **아이콘 UI**: 타임라인 위 작은 마커 아이콘과 활성 마커 강조, 목록 패널은 순서 그대로 렌더링한다. 이전/다음 마커가 없으면 `null`로 버튼을 비활성화한다.
- **저장·AI/API**: `serializeMarkerState`/`deserializeMarkerState`(version 1), `applyMarkerRecipe` 제공.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 단축키/경로 차이는 호스트 UI 경계에 둔다.

### 클립 정지 화면 구간 삽입 (`clipFreezeFrameHold`)

- **진입 지점**: `executeFreezeHoldCommand(state, { type: 'insertHold' | 'setHoldDuration' | 'releaseHold' | 'setMode' | 'toggleMode', ... })`로 삽입·길이 변경·해제·모드 전환을 수행하고 `result.ok`/`blocked.code`/`state`/`change`를 사용한다.
- **분할·렌더러**: `result.change.segments`(`source`/`hold`, 절대 타임라인 좌표·`sourceFrame`)를 미리보기·렌더러에 전달한다. 정지 구간은 `sourceFrame` 고정이다.
- **아이콘 배지**: `getFreezeHoldBadge(clip)`의 `visible`/`count`/`holdFrames`/`icon: 'freeze-hold'`만 클립 위 아이콘 배지로 표시한다.
- **리플·간격 유지·복원**: `mode: 'ripple' | 'keep-gap'`, `pushed`/`skipped`/`restored.fullyRestored`로 후속 클립 이동·스킵·원본 복원을 반영한다.
- **저장·AI/API**: `serializeFreezeHoldState`/`deserializeFreezeHoldState`, `runFreezeHoldRecipe` 제공. 모든 전이는 입력 불변 순수 함수다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 좌표는 정수 프레임, `fps`는 상태 메타데이터다.

### 클립 대표 썸네일 프레임 지정 (`clipPosterFramePick`)

- **진입 지점**: `pickPosterFrame(clip, frame)`, `resetPosterPick(clip)`, `applyPosterPickForTrim(currentPick, updatedClip, { onOutOfRange })`로 지정·초기화·트림 보정을 판정한다.
- **아이콘 배지**: `summarizePosterPick`의 `badge.visible`/`badge.icon`만 썸네일 위에 표시하고 기본값(`kind: 'default'`)과 명시 지정(`kind: 'picked'`)을 구분한다.
- **표지 공통 소스**: 미디어 풀·타임라인·내보내기 표지가 `resolvePosterFrame`/`resolvePosterFrameForSurface(s)`를 공유한다.
- **저장·AI/API**: `serializePosterPick`/`deserializePosterPick`, `applyPosterPickRecipe` 제공. 오류는 `PosterFramePickError.code`로 분기한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음.

### 클립 오디오 분리·재연결 (`clipAudioDetachRelink`)

- **진입 지점**: `canDetachAudio`로 분리 버튼을 활성화하고 `planDetachAudio`로 `audioClip`·`originalPatch`·트랙 선택(`preferred-track` → `empty-track` → `free-track` → `new-track`)을 계산한다.
- **아이콘 배지**: `computeClipBadges`의 아이콘 전용 키(`detach`/`detach-warning`/`unlink`)만 클립 배지로 표시한다.
- **재연결**: `evaluateRelink`의 `status`/`realign`/`orphanKind`로 정렬·어긋남·고아 상태를 표시하고 `planRelink` → `applyRelinkPlan`으로 새 프로젝트를 반영한다.
- **AI/API**: `runDetachRelinkRecipe`의 7개 action으로 UI와 같은 판정을 실행한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 허용 오차 기본값 0.05초.

### BM에서 승계된 모듈 (중복 통합 없음)

- BM 누적 237개 모듈 전체를 기준선 `eba266d`에서 그대로 승계했다. BM 신규 2개(`clipAttributeResetBatch`, `timelineScrubAudioPreview`)와 BL·BK·BJ 등 이전 배치 모듈도 변경 없이 포함되어 있다.
- 본체 연결 지점은 `INTEGRATION.md`의 배치 BM·BL·BK·BJ 절과 `docs/modules/<문서>`에 보존되어 있다.

## 3. 제외 사유 기록

| 대상 | 처리 | 사유 |
|---|---|---|
| BM 통합 모듈 237개 | 중복 통합 안 함(기준선 승계) | 이미 `cb/integrate-20261219-bm` `eba266d`에 통합됨 |
| BM 검수 지적 수정 커밋 | 없음 | BM 독립 검수 보고서 판정 "통과", 수정 필요 항목 0, `monta-fix-batch-bm-review` 없음 |
| 미완료 신규 모듈 | 없음 | 16:37 이후 모듈 산출물은 완료된 5개뿐이며 모두 원본 로그 `EXIT:0`·테스트 전원 통과 |

- 신규 모듈 파일·네임스페이스 겹침 0건. 공유 파일(`src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`, `package.json`, `INTEGRATION-REPORT.md`)만 수정했다.

## 4. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| `src/modules/clip-reverse-playback.mjs` | 신규 모듈(원본과 바이트 동일) |
| `src/modules/timeline-marker-chapter.mjs` | 신규 모듈(원본과 바이트 동일) |
| `src/modules/clip-freeze-frame-hold.mjs` | 신규 모듈(원본과 바이트 동일) |
| `src/modules/clip-poster-frame-pick.mjs` | 신규 모듈(원본과 바이트 동일) |
| `src/modules/clip-audio-detach-relink.mjs` | 신규 모듈(원본과 바이트 동일) |
| `tests/clip-reverse-playback.test.mjs` | 모듈 테스트 14개(import 경로만 통합 위치로 조정) |
| `tests/timeline-marker-chapter.test.mjs` | 모듈 테스트 24개(import 경로만 통합 위치로 조정) |
| `tests/clip-freeze-frame-hold.test.mjs` | 모듈 테스트 26개(import 경로만 통합 위치로 조정) |
| `tests/clip-poster-frame-pick.test.mjs` | 모듈 테스트 16개(import 경로만 통합 위치로 조정) |
| `tests/clip-audio-detach-relink.test.mjs` | 모듈 테스트 23개(import 경로만 통합 위치로 조정) |
| `docs/modules/clip-reverse-playback.md` | 보존 문서(원본 INTEGRATION.md와 바이트 동일) |
| `docs/modules/timeline-marker-chapter.md` | 보존 문서(원본 INTEGRATION.md와 바이트 동일) |
| `docs/modules/clip-freeze-frame-hold.md` | 보존 문서(원본 INTEGRATION.md와 바이트 동일) |
| `docs/modules/clip-poster-frame-pick.md` | 보존 문서(원본 INTEGRATION.md와 바이트 동일) |
| `docs/modules/clip-audio-detach-relink.md` | 보존 문서(원본 INTEGRATION.md와 바이트 동일) |
| `src/index.mjs` | 5개 네임스페이스 export 추가(배치 BN 절) |
| `tests/index.test.mjs` | 네임스페이스 목록에 5개 추가 |
| `INTEGRATION.md` | 최상단 배치 BN 절 추가(누적 242개·5개 모듈 연결 지점·플랫폼 경계) |
| `package.json` | 배치명 `monta-integrate-batch-bn` |
| `INTEGRATION-REPORT.md` | 본 보고서 |

## 5. 플랫폼 원칙·디자인 원칙·비밀·개인정보

- 5개 신규 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며 `node:`/`process`/`require` 의존이 없다.
- 맥 기준 개발 원칙에 따라 Windows/Linux 빌드·테스트는 수행하지 않았다. 5개 모듈 모두 OS·경로·인코더·단축키 분기가 없고 맥 전용 부분은 없다.
- 디자인 원칙(아이콘 중심 심플 UI)에 맞춰 각 모듈이 텍스트 없는 아이콘 배지·키 계약(`indicator.icon`, 마커 아이콘, `freeze-hold` 배지, `badge.icon`, `detach`/`detach-warning`/`unlink` 배지)을 제공한다.
- 신규 모듈·테스트·문서와 `INTEGRATION.md`에 `/Users/`, `/home/`, `/Volumes/`, `C:\` 개인 절대 경로 0건.
- 비밀·인증·결제·개인정보 입력 없음.

## 6. GLM BC 사후 검수 지적 확인

`INTEGRATION.md`에서 grep 재확인:

- `grep -c '모든 모듈은' INTEGRATION.md` → `0`
- `grep -c 'DOM·프레임워크·Node I/O 의존 없는' INTEGRATION.md` → `0`
- 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다` → `16`건(BM까지 15건 + BN 절 1)
- 과잉 주장 잔존 없음.

## 7. GLM 사후 검수 대상

- 검수 대상: 본 BN 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bn`
  - 통합 커밋: `75c2de2f11be416d1ef1e4929aa204d43377cd2d`
  - 기준선: `cb/integrate-20261219-bm` `eba266d` (기반 `cb/integrate-20261219-bl` `1b1dbf9`)
- 검수 경로: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 main 병합·push 금지.
- 확인 포인트: 신규 모듈 5개(`clipReversePlayback`, `timelineMarkerChapter`, `clipFreezeFrameHold`, `clipPosterFramePick`, `clipAudioDetachRelink`) 계약·연결 지점, BM 237개 모듈 중복 없음, 전체 6126/6126, index 233/233, 신규 103/103, export/네임스페이스 242개 중복 0·대상 파일 누락 0, 과잉 주장 잔존 0, 개인 절대 경로 0, 본체 main 미변경.
