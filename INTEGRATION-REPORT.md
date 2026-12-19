# 몬타컷 완료 모듈 브랜치 통합 배치 BS 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bs` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BR 통합 (`cb/integrate-20261219-br`, HEAD `ae27c34548db21b483c9666c52d9b3d57403a147`, BR 독립 검수 통과·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-bs`
- 통합 커밋: `207af3982b69647fdf45db0cc9562582cb1b59a6` (`feat: integrate batch BS preview frame capture save and audio meter peak clip modules`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BR `ae27c34` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BR(검수 통과, 수정 커밋 없음) 이후 완료된 신규 모듈 2개를 중복 없이 BS에 통합했다.**

- BS 신규 통합 모듈: **2개**
  - `previewFrameCaptureSave` — 미리보기 프레임 캡처 저장 (`src/modules/preview-frame-capture-save.mjs`)
  - `audioMeterPeakClip` — 오디오 미터 피크·클리핑 (`src/modules/audio-meter-peak-clip.mjs`)
- BR까지 통합된 249개 모듈은 기준선에 그대로 승계했으며 중복 통합하지 않았다.
- 누적 구조(BS): `src/modules/` **251**개 엔트리, `src/index.mjs` **251**개 네임스페이스 export(중복 0·런타임 키 251개 고유·export 대상 파일 누락 0), `tests/` **252**개 엔트리, `docs/modules/` **251**개 문서.
- 전체 테스트: `node --test` **6335/6335 통과, 실패 0, EXIT:0** (BR 6285 + 신규 2개 테스트 50).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (251개 네임스페이스 목록과 런타임 export 키 완전 일치 확인).
- 신규 모듈 집중 재실행: **50/50 통과, 실패 0, EXIT:0** (프레임 캡처 저장 32 + 오디오 미터 피크·클리핑 18).
- 미완료로 제외한 신규 모듈: 없음.
- 중복이라 제외한 완료 단위: 없음.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 단위: 없음(통합 2개 단위 원본 로그 모두 `EXIT:0`, 원본 테스트 재실행도 통과).
- `INTEGRATION.md` 최상단에 배치 BS 절을 추가해 신규 2개 모듈의 본체 연결 지점과 누적 251개 구조를 명시했다.
- BR 독립 검수(`monta-review-batch-br`) 판정: 통과, 수정 필요 0, BR 검수 지적 수정 커밋 없음(`monta-fix-batch-br-review` 없음).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BR 보고서 커밋 `ae27c34` 2026-12-19 18:14, BR 독립 검수 보고서 18:26(판정: 통과, 수정 필요 항목 없음, BR 검수 지적 수정 커밋 없음).
- 탐색 대상: `~/cb-work/` 전체에서 BR 통합 커밋(18:13:49)·보고서 커밋(18:14:15) 이후 생성·갱신된 `monta-*` 디렉토리와 `logs/`, `prompts/` (logs/prompts 제외).
- BR 이후 갱신된 모듈·통합·검수 산출물:
  - `monta-preview-frame-capture-save-ui-prep/` (프롬프트 18:14, 모듈·테스트 18:22~18:23, 로그 18:23) — 미리보기 프레임 캡처 저장 모듈 1개, 로그 `EXIT:0`, 32/32 통과
  - `monta-audio-meter-peak-clip-ui-prep/` (프롬프트 18:26, 모듈·테스트·문서 18:33, 로그 18:34) — 오디오 미터 피크·클리핑 모듈 1개, 로그 `EXIT:0`, 18/18 통과
  - `monta-review-batch-br/` (18:26) — BR 독립 검수 보고서만 존재(모듈 아님, 지적 수정 커밋 없음)
  - `monta-integrate-batch-bs/` (18:34) — 본 배치 작업 저장소
- BR 이후 완료 모듈은 위 2개 단위뿐이며 완료 증거가 있다. 미완료 모듈 없음, 중복 단위 없음.
- **BS 신규 통합: 2개**, 미완료 제외 0개, 중복 제외 0개.

### 1-2. 완료 증거·원본 테스트

| 원본/통합 단위 | 로그 | 로그 EXIT | 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-preview-frame-capture-save-ui-prep` (`preview-frame-capture-save`) | `~/cb-work/logs/monta-preview-frame-capture-save-ui-prep.log` | 0 | `tests/preview-frame-capture-save.test.mjs` 32 | `previewFrameCaptureSave` |
| `monta-audio-meter-peak-clip-ui-prep` (`audio-meter-peak-clip`) | `~/cb-work/logs/monta-audio-meter-peak-clip-ui-prep.log` | 0 | `tests/audio-meter-peak-clip.test.mjs` 18 | `audioMeterPeakClip` |

- 원본 `node --test` 재실행에서도 각각 32/32·18/18 통과·`EXIT:0` 확인(원본 로그의 `32 tests / 32 pass / 0 fail / EXIT:0`, `tests 18 / pass 18 / fail 0 / EXIT:0`과 일치).
- 신규 모듈 소스·문서는 원본과 `cmp` 바이트 동일하게 보존했다. 테스트는 통합 위치(`tests/`)에서 `../src/modules/...`를 가리키도록 import 경로만 조정했고(각 1줄), 테스트 내용·개수는 원본과 동일하다.
- BR까지 통합된 249개 모듈은 BR 기준선(`ae27c34`)에 그대로 포함되어 있으며 소스·테스트·문서 변경 없음.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bs-test.log`)

```
ℹ tests 6335
ℹ suites 0
ℹ pass 6335
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bs-index.log`)
- 신규 2개 집중 재실행 → **50/50 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bs-new.log`)
- 수치 정합: BR 6285 + 32 + 18 = **6335**.
- 구조 검증: `src/modules/` 251개, `tests/` 252개 엔트리, `docs/modules/` 251개, `src/index.mjs` export 251개, 런타임 키 251개 고유(중복 0), export 대상 파일 누락 0, `tests/index.test.mjs` 목록 251개와 런타임 키 완전 일치(목록 누락 0·초과 0).
- export 이름 충돌: 신규 네임스페이스 `previewFrameCaptureSave`·`audioMeterPeakClip`은 기존 `src/index.mjs`·`tests/index.test.mjs` 목록에 없었고, 모듈 파일 경로 `preview-frame-capture-save`·`audio-meter-peak-clip`도 기존 `src/modules/`·`tests/`·`docs/modules/`와 겹침 0건(기존 `audio-meter-ui`와는 별개 파일). 모듈 내부 export 식별자(47개·21개)는 네임스페이스로 격리된다.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `previewFrameCaptureSave` | `src/modules/preview-frame-capture-save.mjs` | `tests/preview-frame-capture-save.test.mjs` (32개) | `docs/modules/preview-frame-capture-save.md` |
| `audioMeterPeakClip` | `src/modules/audio-meter-peak-clip.mjs` | `tests/audio-meter-peak-clip.test.mjs` (18개) | `docs/modules/audio-meter-peak-clip.md` |

### 미리보기 프레임 캡처 저장 (`previewFrameCaptureSave`)

- **데이터 계약**: 상태는 프로젝트명·fps·프레임/타임코드·형식(`png`/`jpg`)·품질(JPG 1..100, 기본 90)·캔버스·스케일·`maxEdge`·가이드/안전영역 토글·출력 폴더·기존 파일명·충돌 정책을 정규화한 동결 객체. 계획은 파일명·출력 경로·형식/품질·위치·크기·오버레이·덮어쓰기 확인·인코더·플랫폼을 담아 동결 반환한다. 입력 불변.
- **파일명·충돌**: `프로젝트명_타임코드.ext`, 대소문자 무시·NFC·basename 충돌 시 `_2`/`_3` 순번, `overwrite` 정책 시 덮어쓰기 확인 판정.
- **형식·크기·오버레이**: `normalizeCaptureFormat`·`validateCaptureQuality`·`resolveCaptureFormatOptions`, `resolveOutputSize`(캔버스 해상도·종횡비·스케일·`maxEdge` 비율 유지), `resolveOverlayDecision`(`clean-frame`/`composited-with-overlay`).
- **AI/API·저장/복원**: `executeCaptureSaveCommand`(14종 명령), `runCaptureSaveRecipe`(객체/JSON 문자열), `serializeCaptureSaveState`/`deserializeCaptureSaveState` 라운드트립, `TypeError`/`RangeError` 오류 계약.
- **본체 연결**: 미리보기 패널의 카메라 아이콘 버튼·가이드/안전영역 토글 아이콘·저장 버튼에 `getCaptureSaveView`/`createCaptureSavePlan`을 연결하고 호스트가 실제 캔버스 캡처·합성·파일 쓰기를 수행한다. 상세는 `INTEGRATION.md` 배치 BS 절과 `docs/modules/preview-frame-capture-save.md`.
- **플랫폼 경계**: 맥 전용 기본 저장 폴더(`~/Movies/MontaCut/Captures`)·단축키(`Cmd+Shift+C`)·인코더 id(`imageio-png`/`imageio-jpeg`)·경로 구분자(`/`)를 파일 하단 PLATFORM ADAPTER 구역(`getCapturePlatformAdapter`·`listMacOnlyCaptureFeatures`·`joinCapturePath`)에 분리·목록화했다. 현재 지원 플랫폼은 `mac`이며 Windows/Linux는 어댑터 추가로 교체한다.

### 오디오 미터 피크·클리핑 (`audioMeterPeakClip`)

- **데이터 계약**: 상태는 `{ version, kind, displayOnly: true, undoable: false, config, updatedAtMs, tracks, master }`로 트랙별·마스터별 레벨·피크 홀드·클리핑을 완전 분리한다. 입력 불변, 표시 전용(문서 히스토리/Undo 제외).
- **피크 홀드·클리핑 경고**: `sanitizePeakDb`/`dbToMeterPosition`, 절대 시각 앵커 기반 `stepPeakHold`/`readPeakHold`(홀드 만료 후 선형 감쇠, 현재 레벨 아래로 내려가지 않음), `stepClipWarning`/`readClipWarning`(기본 임계 `-0.1 dBFS`, `clipHoldMs` 후 자동 해제, `clearClipWarning` 수동 해제).
- **AI/API·저장/복원**: `processPeakClipFrame`/`updatePeakClipState`/`getPeakClipView`, `applyPeakClipRecipe`(`update`/`clearClip`/`ensureTrack`/`reset`), `serializePeakClipState`/`deserializePeakClipState`(버전·범위·중복 트랙·래치 일관성 검증).
- **본체 연결**: 프리뷰·믹서의 `AnalyserNode` 샘플 피크를 주입해 좁은 세로 바 높이(`levelPosition`), 피크 홀드 마커(`peakHoldPosition`), 클리핑 경고 아이콘·배지(`clipping`/`clippingTrackIds`/`masterClipping`/`anyClipping`)로 표시한다. 상세는 `INTEGRATION.md` 배치 BS 절과 `docs/modules/audio-meter-peak-clip.md`.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 시간 주입(`performance.now()` 등)과 오디오 샘플 읽기는 호스트 어댑터 계층에 둔다.

## 3. 확인 근거

### 3-1. 원본 대비 바이트 동일성·중복 여부

- `~/cb-work/monta-preview-frame-capture-save-ui-prep/src/modules/preview-frame-capture-save.mjs` ↔ `src/modules/preview-frame-capture-save.mjs`: **바이트 동일**(`cmp` exit 0), 문서 `INTEGRATION.md` ↔ `docs/modules/preview-frame-capture-save.md` **바이트 동일**.
- `~/cb-work/monta-audio-meter-peak-clip-ui-prep/audio-meter-peak-clip.mjs` ↔ `src/modules/audio-meter-peak-clip.mjs`: **바이트 동일**, 문서 **바이트 동일**.
- 원본 테스트 ↔ 통합 테스트: 각각 import 경로 1줄(`"./preview-frame-capture-save.mjs"` → `"../src/modules/preview-frame-capture-save.mjs"`, `'./audio-meter-peak-clip.mjs'` → `'../src/modules/audio-meter-peak-clip.mjs'`) 외 diff 0, `test(` 블록 32·18개 동일.
- 원본 로그 `~/cb-work/logs/monta-preview-frame-capture-save-ui-prep.log`(32/32, `EXIT:0`), `monta-audio-meter-peak-clip-ui-prep.log`(18/18, `EXIT:0`) 확인.
- BR 보고서 커밋(18:14:15) 이후 BS 작업 시작 전 완료된 `monta-*` 디렉토리 전수 확인: 완료 모듈 단위는 위 2개뿐(나머지는 BR 검수·BS 통합 산출물, 비모듈 `luna-*`). BS가 누락한 완료 모듈 없음, 중복 통합 없음.

### 3-2. export·중복·겹침

- `src/index.mjs` `export * as` 251개, 런타임 import 키 251개/고유 251개(중복 0), 신규 2개 네임스페이스 정상 노출.
- `tests/index.test.mjs` 네임스페이스 목록 251개(고유 251) ↔ 런타임 키 251개 완전 일치(목록 누락 0, 초과 0). 신규 2개는 알파벳 순 위치(21행 `audioMeterPeakClip`, 155행 `previewFrameCaptureSave`)에 반영, `src/index.mjs` 290~291행에 export.
- `src/index.mjs` export 대상 파일 누락 0건.
- 신규 2개 모듈 내부에 `node:`/`require`/`process`/`window`/`document`/`navigator`/`localStorage`/OS·경로 의존 0건. `preview-frame-capture-save`의 맥 전용 값은 PLATFORM ADAPTER 구역에 분리·목록화되어 있다.

### 3-3. 개인 절대 경로·비밀·개인정보

- 신규 파일 6개 및 `INTEGRATION.md`·`INTEGRATION-REPORT.md`, 전체 diff 추가행에서 사용자 홈·볼륨 절대 경로 패턴 0건. 테스트의 `C:\Captures`는 Windows 경로 구분자 계약 검증용 고정 문자열이다.
- 신규 파일에 API 키·토큰·비밀번호·이메일·전화번호 등 비밀·인증·결제·개인정보 0건.
- 검수·통합 중 비밀·인증·결제·개인정보 입력 없음.

### 3-4. INTEGRATION.md·문서

- `INTEGRATION.md` 최상단에 "몬타컷 통합 배치 BS — 본체 연결 지점" 절이 있고, 신규 2개 모듈의 진입 지점·데이터 계약·아이콘 중심 UI·저장/복원·AI/API 레시피·플랫폼 경계가 명시되어 있다.
- 누적 구조 251/251/252/251이 최상단에 기재되어 실제 수치와 일치.
- 보존 문서 `docs/modules/*.md`는 원본 `INTEGRATION.md`를 바이트 동일하게 옮긴 것이며, 통합 테스트는 `tests/`에 있다.

## 4. 통합 모듈 목록 (BS 신규 2개)

| 네임스페이스 | 모듈 파일 | 테스트 | 문서 |
| --- | --- | --- | --- |
| `previewFrameCaptureSave` | `src/modules/preview-frame-capture-save.mjs` | `tests/preview-frame-capture-save.test.mjs` (32) | `docs/modules/preview-frame-capture-save.md` |
| `audioMeterPeakClip` | `src/modules/audio-meter-peak-clip.mjs` | `tests/audio-meter-peak-clip.test.mjs` (18) | `docs/modules/audio-meter-peak-clip.md` |

- BR 승계 모듈 249개는 변경 없이 포함(중복 통합 0).

## 5. 제외 사유

- 미완료 제외: 없음.
- 중복 제외: 없음.
- `failed` 표시 후 완료 증거로 편입: 없음.

## 6. GLM 사후 검수 인계 정보

- GLM 사후 검수 대상: 이 BS 통합 결과 전체 (`~/cb-work/monta-integrate-batch-bs`).
  - 브랜치: `cb/integrate-20261219-bs`
  - 통합 커밋: `207af3982b69647fdf45db0cc9562582cb1b59a6`
  - 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
  - 기준선: `cb/integrate-20261219-br` `ae27c34548db21b483c9666c52d9b3d57403a147`
- 검수 경로: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 main 병합·push 금지.
- 재현 명령: 대상 저장소 루트에서 `node --test` (6335/6335, EXIT:0), `node --test tests/index.test.mjs` (233/233, EXIT:0), `node --test tests/preview-frame-capture-save.test.mjs tests/audio-meter-peak-clip.test.mjs` (50/50, EXIT:0).
