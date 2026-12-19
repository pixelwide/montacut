# 몬타컷 완료 모듈 브랜치 통합 배치 BM 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bm` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BL 통합 (`cb/integrate-20261219-bl`, HEAD `1b1dbf9`, BL 독립 검수 통과·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-bm`
- 통합 커밋: `9f983d36130fadc16bc5bc77a131cc99b6a5aea4` (`feat: integrate batch BM completed modules (clip attribute reset batch, timeline scrub audio preview)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BL `1b1dbf9` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BL(검수 통과, 수정 커밋 없음) 이후 완료된 신규 모듈 2개를 중복 없이 BM에 통합했다.**

- BM 신규 통합 모듈: **2개**
  - `clipAttributeResetBatch` — 선택 클립 속성 일괄 초기화 (`src/modules/clip-attribute-reset-batch.mjs`)
  - `timelineScrubAudioPreview` — 타임라인 스크럽 오디오 미리듣기 (`src/modules/timeline-scrub-audio-preview.mjs`)
- BL까지 통합된 235개 모듈은 기준선에 그대로 승계했으며 중복 통합하지 않았다.
- 누적 구조(BL 이후 합산): `src/modules/` **237**개 엔트리, `src/index.mjs` **237**개 네임스페이스 export(중복 0·런타임 키 237개 중복 0·export 대상 파일 누락 0), `tests/` **238**개 엔트리, `docs/modules/` **237**개 문서.
- 전체 테스트: `node --test` **6023/6023 통과, 실패 0, EXIT:0** (BL 5942 + `tests/clip-attribute-reset-batch.test.mjs` 27 + `tests/timeline-scrub-audio-preview.test.mjs` 54).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (237개 네임스페이스 목록과 런타임 export 키 완전 일치 확인).
- 신규 모듈 2개 집중 재실행: **81/81 통과, 실패 0, EXIT:0**.
- 미완료로 제외한 신규 모듈: 없음.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 단위: 없음(두 단위 모두 로그 `EXIT:0`).
- `INTEGRATION.md` 최상단에 배치 BM 절을 추가해 두 모듈의 본체 연결 지점과 누적 237개 구조를 명시했다.
- GLM BC 사후 검수 지적(과잉 주장 "모든 모듈은 … Node I/O 의존 없는") 잔존 0건을 grep으로 재확인했다(아래 6절).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BL 보고서 커밋 `1b1dbf9` 2026-12-19 16:15, BL 독립 검수 보고서 2026-12-19 16:18(판정: 통과, 차단 사유 없음, BL 검수 지적 수정 커밋 없음, `monta-fix-batch-bl-review` 없음).
- 탐색 대상: `~/cb-work/` 전체 `monta-*` 디렉토리, `logs/`, `prompts/`.
- BL(16:15) 이후 갱신된 모듈·통합 산출물:
  - `monta-clip-attribute-reset-batch-ui-prep/` (16:18~16:23) — 선택 클립 속성 일괄 초기화 모듈 1개, 로그 `EXIT:0`, 27/27 통과
  - `monta-timeline-scrub-audio-preview-ui-prep/` (16:23~16:35) — 타임라인 스크럽 오디오 미리듣기 모듈 1개, 로그 `EXIT:0`, `node-test.log` 54/54 통과
  - `monta-review-batch-bl/` (16:18) — BL 독립 검수 보고서만 존재(모듈 아님)
  - `monta-integrate-batch-bm/` (16:35) — 본 배치 작업 저장소
- 16:15 이후 생성·갱신된 모듈 프롬프트는 위 2개뿐이며 둘 다 완료 증거가 있다. 미완료 모듈 없음.
- **BM 신규 통합: 2개** (`clipAttributeResetBatch`, `timelineScrubAudioPreview`), 미완료 제외 0개.

### 1-2. 완료 증거·원본 테스트

| 원본/통합 단위 | 로그 | 로그 EXIT | 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-clip-attribute-reset-batch-ui-prep` (`clip-attribute-reset-batch`) | `~/cb-work/logs/monta-clip-attribute-reset-batch-ui-prep.log` | 0 | `tests/clip-attribute-reset-batch.test.mjs` 27 | `clipAttributeResetBatch` |
| `monta-timeline-scrub-audio-preview-ui-prep` (`timeline-scrub-audio-preview`) | `~/cb-work/logs/monta-timeline-scrub-audio-preview-ui-prep.log` | 0 | `tests/timeline-scrub-audio-preview.test.mjs` 54 | `timelineScrubAudioPreview` |

- 두 원본 저장소 모두 `node --test` 전원 통과·`EXIT:0` 로그 확인(`timeline-scrub-audio-preview-ui-prep/node-test.log` 54/54 포함).
- 모듈 소스·문서는 원본과 `cmp` 바이트 동일하게 보존했다. 테스트는 통합 위치(`tests/`)에서 `../src/modules/...`를 가리키도록 import 경로 1줄씩만 조정했고 테스트 내용·개수는 원본과 동일하다(각 27개·54개, diff 확인).
- BL까지 통합된 235개 모듈은 BL 기준선(`1b1dbf9`)에 그대로 포함되어 있으며 소스·테스트·문서 변경 없음.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bm-test.log`)

```
ℹ tests 6023
ℹ suites 0
ℹ pass 6023
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bm-index.log`)
- `node --test tests/clip-attribute-reset-batch.test.mjs tests/timeline-scrub-audio-preview.test.mjs` → **81/81 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bm-new.log`)
- 수치 정합: BL 5942 + 선택 클립 속성 일괄 초기화 테스트 27 + 타임라인 스크럽 오디오 미리듣기 테스트 54 = 6023.
- 구조 검증: `src/modules/` 237개, `tests/` 238개 엔트리, `docs/modules/` 237개, `src/index.mjs` export 237개, 런타임 키 237개 중복 0, export 대상 파일 누락 0.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `clipAttributeResetBatch` | `src/modules/clip-attribute-reset-batch.mjs` | `tests/clip-attribute-reset-batch.test.mjs` (27개) | `docs/modules/clip-attribute-reset-batch.md` |
| `timelineScrubAudioPreview` | `src/modules/timeline-scrub-audio-preview.mjs` | `tests/timeline-scrub-audio-preview.test.mjs` (54개) | `docs/modules/timeline-scrub-audio-preview.md` |

### 선택 클립 속성 일괄 초기화 (`clipAttributeResetBatch`)

- **진입 지점**: `planClipAttributeReset(input)`이 미리보기(바뀌는 클립·항목·요약, 이미 기본값인 항목 제외)를 계산하고, `executeClipAttributeReset(input)`이 같은 내부 계산으로 실행 결과·`snapshot`·`changes`를 반환한다.
- **속성·아이콘 메타**: 위치·크기·회전·불투명도·속도·볼륨 6종 기본값(`RESET_ATTRIBUTE_DEFAULTS`)과 아이콘 키(`RESET_ATTRIBUTE_META`/`RESET_ATTRIBUTE_ICONS`)를 제공한다. `preview.attributes[].changedClipCount`로 항목별 변경 예정 표시를 렌더한다.
- **건너뛰기·차단**: 잠긴 트랙(`LOCKED_TRACK`)·잠긴 클립(`LOCKED_CLIP`)·비활성(`INACTIVE_CLIP`)·없는 클립(`CLIP_NOT_FOUND`) 사유를 우선순위대로 구분하고, 중복 선택·중복 속성은 1회 처리(`duplicates`)한다. 잘못된 입력·값은 `blocked.code`로 반환한다.
- **되돌리기·AI/API**: `undoClipAttributeReset(clips, snapshot)`(JSON 왕복 지원), `runClipAttributeResetRecipe(clips, steps, options?)`(`reset`/`undo`) 제공.
- **플랫폼 경계**: 경로·인코더·단축키·OS 분기 없음. 맥 전용 부분 없음. 아이콘 렌더링·툴팁·단축키·저장 경로는 호스트 어댑터에 둔다.

### 타임라인 스크럽 오디오 미리듣기 (`timelineScrubAudioPreview`)

- **진입 지점**: `createScrubSession → beginScrub → moveScrub → endScrub | cancelScrub` 상태 전이로 스크럽 중 재생 상태 꼬임을 막고, 종료·취소 시 원래 재생/정지 상태와 위치를 복원한다.
- **미리듣기 구간**: `moveScrub`/`computeScrubAudioPreview`가 이동 방향·속도에 따라 앞뒤 비대칭 구간을 계산하고 `minDuration 0.08 ~ maxDuration 0.4` 제한·타임라인 경계 시프트·짧은 타임라인(`shortened`/`belowMin`)을 처리한다.
- **트랙·클립 제외**: 잠긴 트랙 → 음소거 트랙 → 비오디오 트랙 순으로 `skippedTracks`에, 잠긴/음소거 클립은 `skippedClips`에 기록한다.
- **빠른 연속 이동**: `token`/`supersedesToken`으로 직전 재생을 대체하고 동일 위치·동일 가청 트랙 반복은 `duplicate:true`·`shouldPlay:false`로 중복 재생을 막는다. `overlapsPrevious`/`overlap` 제공.
- **아이콘 UI·AI/API**: `preview.visual`은 텍스트 없이 `mode:'icon'`, `showText:false`, `playhead`·`waveform` 하이라이트 힌트만 제공한다. `executeScrubAudioCommand`(6개 op, 짧은 이름 허용)·`runScrubAudioRecipe` 제공.
- **플랫폼 경계**: 코어에 OS 분기·경로·인코더·단축키 의존 없음. `SCRUB_AUDIO_PLATFORM`에 맥 기준(`target:'darwin'`, `macOnly:[]`, `dependencies:[]`)을 명시했으며 맥 전용 부분은 없다. 포인터 좌표→시간 변환·오디오 재생/정지·`now` 주입은 호스트 어댑터에 둔다.

### BL에서 승계된 모듈 (중복 통합 없음)

- BL 누적 235개 모듈 전체를 기준선 `1b1dbf9`에서 그대로 승계했다. BL 신규 2개(`mediaPoolUnusedIndicator`, `timelineDropInsertIndicator`)와 BK 신규 `clipBookmark`, BJ 신규 5개도 변경 없이 포함되어 있다.
- 본체 연결 지점은 `INTEGRATION.md`의 배치 BL·BK·BJ 절과 `docs/modules/<문서>`에 보존되어 있다.

## 3. 제외 사유 기록

| 대상 | 처리 | 사유 |
|---|---|---|
| BL 통합 모듈 235개 | 중복 통합 안 함(기준선 승계) | 이미 `cb/integrate-20261219-bl` `1b1dbf9`에 통합됨 |
| BL 검수 지적 수정 커밋 | 없음 | BL 독립 검수 보고서 판정 "통과", 수정 필요 항목 0, `monta-fix-batch-bl-review` 없음 |
| 미완료 신규 모듈 | 없음 | 16:15 이후 모듈 프롬프트·산출물은 완료된 2개뿐이며 둘 다 로그 `EXIT:0`·테스트 전원 통과 |

- 신규 모듈 파일·네임스페이스 겹침 0건. 공유 파일(`src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`, `package.json`)만 수정했다.

## 4. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| `src/modules/clip-attribute-reset-batch.mjs` | 신규 모듈(원본과 바이트 동일) |
| `src/modules/timeline-scrub-audio-preview.mjs` | 신규 모듈(원본과 바이트 동일) |
| `tests/clip-attribute-reset-batch.test.mjs` | 모듈 테스트 27개(import 경로만 통합 위치로 조정) |
| `tests/timeline-scrub-audio-preview.test.mjs` | 모듈 테스트 54개(import 경로만 통합 위치로 조정) |
| `docs/modules/clip-attribute-reset-batch.md` | 보존 문서(원본 INTEGRATION.md와 바이트 동일) |
| `docs/modules/timeline-scrub-audio-preview.md` | 보존 문서(원본 INTEGRATION.md와 바이트 동일) |
| `src/index.mjs` | `clipAttributeResetBatch`·`timelineScrubAudioPreview` export 추가(배치 BM 절) |
| `tests/index.test.mjs` | 네임스페이스 목록에 2개 추가 |
| `INTEGRATION.md` | 최상단 배치 BM 절 추가(누적 237개·두 모듈 연결 지점·플랫폼 경계) |
| `package.json` | 배치명 `monta-integrate-batch-bm` |
| `INTEGRATION-REPORT.md` | 본 보고서 |

## 5. 플랫폼 원칙·비밀·개인정보

- 두 신규 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며 `node:`/`process`/`require` 의존이 없다.
- 맥 기준 개발 원칙에 따라 Windows/Linux 빌드·테스트는 수행하지 않았다. 두 모듈 모두 맥 전용 부분은 없고 `SCRUB_AUDIO_PLATFORM`에 맥 기준만 명시했다.
- 신규 모듈·테스트·문서와 `INTEGRATION.md`에 `/Users/`, `/home/`, `/Volumes/` 개인 절대 경로 0건.
- 비밀·인증·결제·개인정보 입력 없음.

## 6. GLM BC 사후 검수 지적 확인

`INTEGRATION.md`에서 grep 재확인:

- `grep -c '모든 모듈은' INTEGRATION.md` → `0`
- `grep -c 'DOM·프레임워크·Node I/O 의존 없는' INTEGRATION.md` → `0`
- 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다` → `15`건(BL까지 14건 + BM 절 1)
- 과잉 주장 잔존 없음.

## 7. GLM 사후 검수 대상

- 검수 대상: 본 BM 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bm`
  - 통합 커밋: `9f983d36130fadc16bc5bc77a131cc99b6a5aea4`
  - 기준선: `cb/integrate-20261219-bl` `1b1dbf9` (기반 `cb/integrate-20261219-bk` `5c6cdda`)
- 검수 경로: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 main 병합·push 금지.
- 확인 포인트: 신규 모듈 2개(`clipAttributeResetBatch`, `timelineScrubAudioPreview`) 계약·연결 지점, BL 235개 모듈 중복 없음, 전체 6023/6023, index 233/233, 신규 81/81, export/네임스페이스 237개 중복 0·대상 파일 누락 0, 과잉 주장 잔존 0, 개인 절대 경로 0, 본체 main 미변경.
