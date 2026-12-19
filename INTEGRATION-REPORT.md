# 몬타컷 완료 모듈 브랜치 통합 배치 AY 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ay` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: AX 통합 (`cb/integrate-20261219-ax`, HEAD `0c63465`, 누적 178모듈·3448/3448)
- 통합 브랜치: `cb/integrate-20261219-ay`
- 통합 커밋(모듈·테스트·인덱스·문서·`INTEGRATION.md`·`package.json`): `c78227e72b7d84ae3153842f1198c85bcac750d8`
- 본체 main 수정·병합·push 없음 (AX 로컬 저장소 클론 기반 독립 작업, push 없음)
- 신규 모듈 원본 소스·보존 문서는 원본과 바이트 동일하다. 테스트는 통합 저장소 배치에 맞춰 상대 import/경로만 조정했다.
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 1. 통합 모듈 목록 (신규 39개, 전원 GLM 사후 검수 대상)

### 1-1. 단일 파일 UI 모듈 14개

| 원본 디렉토리 (`~/cb-work/`) | 기능·본체 연결 지점 요약 | 통합 위치 (`src/modules/`) | 네임스페이스 | 개별 테스트 | 완료 증거 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| `monta-audio-ducking-ui-prep` | 덕킹 설정 검증·구간 병합·감쇠 리전·엔벨로프·레시피·직렬화 | `monta-audio-ducking-ui-prep.mjs` | `audioDucking` | 14/14 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-audio-fade-curve-handle-ui-prep` | 클립 페이드 핸들 드래그·스냅·길이 적용·곡선 게인·undo inverse | `audio-fade-curve-handle-ui.mjs` | `audioFadeCurveHandle` | 13/13 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-audio-meter-ui-prep` | 프리뷰/믹서 채널별 dBFS 미터·피크 홀드·클리핑 래치·표시 전용 상태 | `audio-meter-ui.mjs` | `audioMeter` | 35/35 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-audio-reverb-mix-ui-prep` | 리버브 프리셋·파라미터 정규화·엔진 계수 계산·직렬화 | `audio-reverb-mix-ui.mjs` | `audioReverbMix` | 16/16 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-export-range-ui-prep` | 내보내기 구간 선택(전체/선택/사용자·인아웃·마커·구간 목록 병합) | `export-range-ui.mjs` | `exportRange` | 15/15 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-history-panel-ui-prep` | 실행 취소 이력 스택·포인터·그룹 정리·계획 적용·직렬화 | `history-panel.mjs` | `historyPanel` | 86/86 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-marker-chapter-ui-prep` | 마커/챕터 모델·정렬·병합·챕터 플랜·유튜브 챕터 텍스트 | `marker-chapter-ui.mjs` | `markerChapter` | 41/41 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-sharpen-detail-ui-prep` | 샤픈·디테일 강도 정규화·프리셋·클립 적용/되돌리기·레시피 | `sharpen-detail-ui.mjs` | `sharpenDetail` | 19/19 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` (배치 X에서 실패 표시됐으나 완료 취급 규칙 적용) | 대상 |
| `monta-subtitle-bgbox-padding-ui-prep` | 자막 배경 박스 색·불투명도·라운드·패딩 비율·박스 추정·오버플로 | `subtitle-bgbox-padding-ui.mjs` | `subtitleBgboxPadding` | 17/17 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-subtitle-karaoke-highlight-ui-prep` | 단어별 노래방 하이라이트 상태·채움 비율·문장 진행률·프리셋 | `subtitle-karaoke-highlight-ui.mjs` | `subtitleKaraokeHighlight` | 10/10 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-text-bg-rounded-padding-ui-prep` | 텍스트 배경 박스 패딩·라운드·안전영역 맞춤·직렬화 | `text-bg-rounded-padding-ui.mjs` | `textBgRoundedPadding` | 18/18 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-timeline-find-clip-ui-prep` | 타임라인 클립 찾기 필터·다음/이전 순환 이동·뷰포트·삭제 보정 | `timeline-find-clip-ui.mjs` | `timelineFindClip` | 10/10 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-timeline-gap-close-ui-prep` | 타임라인 갭 탐지·선택·닫기 계획·충돌 거부·되돌리기·레시피 | `timeline-gap-close-ui.mjs` | `timelineGapClose` | 11/11 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-track-height-collapse-ui-prep` | 트랙 높이 단계·접기/펼치기·핀·드래그 높이·세로 레이아웃 계산 | `track-height-collapse-ui.mjs` | `trackHeightCollapse` | 14/14 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |

### 1-2. `monta-prep-*` 준비 모듈 25개

| 원본 디렉토리 (`~/cb-work/`) | 기능·본체 연결 지점 요약 | 통합 위치 (`src/modules/`) | 네임스페이스 | 개별 테스트 | 완료 증거 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| `monta-prep-archive` | 프로젝트 아카이브 매니페스트 검증·검사·마크다운/JSON 리포트 | `monta-prep-archive/scripts/archive/index.mjs` | `prepArchive` | 83/83 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-audiomix` | 오디오 믹스·라우드니스 정규화 검사·리포트·CLI | `monta-prep-audiomix/scripts/audio/mix-plan.mjs` | `prepAudioMix` | 105/105 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-autosave` | 자동저장 스냅샷 무결성·보관 정책·복구 계획·마크다운·CLI | `monta-prep-autosave/scripts/autosave/index.mjs` | `prepAutosave` | 122/122 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-batchexport` | 배치 내보내기 작업 그래프 검사·실행 계획·동시성 검증 | `monta-prep-batchexport/scripts/export/graph-validator-index.mjs` | `prepBatchExport` | 30/30 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-colorlut` | LUT 적용 단계·규칙 검사·마크다운 렌더 | `monta-prep-colorlut/scripts/color/lut-index.mjs` | `prepColorLut` | 64/64 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-colorspace` | 색공간·감마·톤매핑·디더링 정합 검사·변환 계획·리포트·CLI | `monta-prep-colorspace/scripts/color/index.mjs` | `prepColorSpace` | 81/81 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-crossfade` | 오디오 크로스페이드 곡선·등파워·구간·게인 범위 검사 | `monta-prep-crossfade/scripts/audio/crossfade-check.mjs` | `prepCrossfade` | 47/47 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-ducking` | 덕킹·사이드체인 게인 자동화 계획 검사·리포트·CLI | `monta-prep-ducking/scripts/audio/ducking-plan.mjs` | `prepDucking` | 85/85 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-exportpreset` | 내보내기 프리셋 호환 매트릭스·용량/시간 추정·검사·리포트·CLI | `monta-prep-exportpreset/scripts/export/preset-index.mjs` | `prepExportPreset` | 105/105 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-exportrecovery` | 내보내기 실패 구간 재사용·재렌더 복구 규칙·백오프·리포트·CLI | `monta-prep-exportrecovery/scripts/export/recovery-index.mjs` | `prepExportRecovery` | 77/77 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-fontglyph` | 자막 폰트 폴백·글리프 누락·스크립트 전환 검사 | `monta-prep-fontglyph/scripts/subtitle/glyphcheck.mjs` | `prepFontGlyph` | 31/31 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-framerate` | 프레임레이트 변환·풀다운 패턴·케이던스/저더/중복·누락 검사 | `monta-prep-framerate/scripts/framerate/index.mjs` | `prepFrameRate` | 43/43 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-framerate2` | 프레임레이트 변환·풀다운 패턴 검사 원본 이식본(별도 API) | `monta-prep-framerate2/scripts/framerate/framerate-check.mjs` | `prepFrameRate2` | 27/27 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-legalrange` | 색상 범위·legal range 검사와 JSON CLI | `monta-prep-legalrange/scripts/color/legal-range.mjs` | `prepLegalRange` | 37/37 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-outname` | 출력 파일명 충돌·정규화·예약어·길이·확장자 검사·제안·CLI | `monta-prep-outname/scripts/export/index.mjs` | `prepOutName` | 85/85 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-pitchpreserve` | 피치 보존 속도 변환 계획 검사·정책·샘플·CLI | `monta-prep-pitchpreserve/scripts/audio/index.mjs` | `prepPitchPreserve` | 48/48 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-proxysync` | 프록시 오디오 채널·싱크·타임코드·패딩 정합 검사·CLI | `monta-prep-proxysync/scripts/proxy-sync/index.mjs` | `prepProxySync` | 96/96 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-rank` | 후보 랭킹 점수·비교·잠금 충돌·시나리오·리포트·CLI | `monta-prep-rank/scripts/rank/index.mjs` | `prepRank` | 110/110 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-reviewanchor` | 리뷰 코멘트 구간 앵커 모델·편집 재계산·체크리스트·CLI | `monta-prep-reviewanchor/scripts/review/index.mjs` | `prepReviewAnchor` | 34/34 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-speaker` | 화자 구간 스키마·겹침/동시발화/컷경계/저신뢰 검사·리포트·CLI | `monta-prep-speaker/scripts/speaker/index.mjs` | `prepSpeaker` | 91/91 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-speed` | 속도 램프·타임리맵·편집 길이 적분·프레임 정렬 오차 검사·CLI | `monta-prep-speed/scripts/speed/index.mjs` | `prepSpeed` | 73/73 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-storyboard` | 스토리보드 썸네일 그리드·페이지 계획·검증·이슈 집계 | `monta-prep-storyboard/scripts/storyboard/index.mjs` | `prepStoryboard` | 35/35 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-subtrans` | 자막 번역 확장률·표시 시간·줄바꿈·엔티티·타임라인 검사·CLI | `monta-prep-subtrans/scripts/subtitle/index.mjs` | `prepSubTrans` | 78/78 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-textoverlay` | 텍스트 오버레이 애니메이션 정확 유리수 시간·프레임 정렬·겹침 검사 | `monta-prep-textoverlay/scripts/text-overlay/index.mjs` | `prepTextOverlay` | 34/34 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |
| `monta-prep-timecode` | 드롭프레임 타임코드·fps·소스→타임라인 매핑·EDL 호환·리포트·CLI | `monta-prep-timecode/scripts/edl/timecode-index.mjs` | `prepTimecode` | 95/95 | 원본 로그 `EXIT:0`, 맥2 재실행 `EXIT:0` | 대상 |

- 원본 `INTEGRATION.md` 39개를 `docs/modules/`에 바이트 동일하게 보존했다(각 문서에 본체 연결 지점 포함).
- 루트 `INTEGRATION.md`에 배치 AY 39개 모듈의 본체 연결 지점을 요약했다.
- `monta-prep-*` 25개는 `scripts/`·`samples/`·`helpers/`·`fixtures/`·`examples/`·`package.json` 자산을 모듈 디렉토리 안에 원본 구조 그대로 보존해 테스트·CLI 상대 경로를 유지했다.
- 테스트 파일은 `tests/` 아래로 옮기며 import/자산 상대 경로만 조정했다(단일 파일 14개는 import 1행, `monta-prep-*`는 이동 깊이에 맞춘 경로 조정).

## 2. 지시서 명시 대상 및 신규 모듈 탐색 처리

- 지시서 명시 참고 대상: 픽돌이 클립 이름 일괄 변경(`monta-integrate-pikdori-rename/scripts/clip-rename`)은 배치 AW에 이미 통합됐고(`src/modules/clip-rename.mjs`, `clipRename`), AX에도 포함돼 있으므로 **중복 통합하지 않았다**.
- 실행 시점(2026-12-19 10:39 KST)까지 AX(10:29) 이후 새로 완료된 모듈 디렉토리는 없었다(이후 생성물은 `monta-review-batch-ax`, `monta-integrate-batch-ay`, 로그·프롬프트뿐).
- 대신 `~/cb-work/`에서 **A~AX 어느 배치 보고서·통합 저장소에도 통합되지 않은 완료 모듈**을 전수 탐색해 39개를 통합했다:
  - 14개: 이전 배치에서 "대상 아님/별도 모듈/초안 제외/대체됨"으로만 언급되고 실제 통합되지 않았던 완료 모듈
  - 25개: `monta-prep-*` 준비 모듈(테스트·`INTEGRATION.md`·원본 로그 `EXIT:0` 존재, A~AX 보고서 미언급)
- 선정 기준: `monta-*` 디렉토리이며 테스트 가능한 모듈 소스(`*.mjs`/`*.js`)와 테스트, `INTEGRATION.md`가 있고, 원본 완료 로그가 `EXIT:0`이며, A~AX 통합 저장소/보고서에 통합 흔적이 없음.
- 39개 전부 원본 디렉토리에서 `node --test`를 재실행해 실패 0을 확인한 뒤 복사했다.

## 3. 통합 구조

- `src/modules/` — 기존 AX 178개 + AY 신규 39개(단일 `.mjs` 14개 + `monta-prep-*` 디렉토리 25개) = 217개 엔트리
- `src/index.mjs` — 기존 178개 + AY 신규 39개 네임스페이스 export = 217개(중복 0, export 대상 파일 누락 0)
- `tests/` — 기존 179파일 + AY 신규 14개 파일 + 25개 `monta-prep-*` 테스트 디렉토리 = 218파일(`index.test.mjs` 포함)
- `tests/index.test.mjs` — 네임스페이스 목록 217개로 갱신 + AY 신규 39개 네임스페이스 스모크 테스트 추가(총 218 tests)
- `docs/modules/` — 기존 178개 + AY 신규 39개 = 217개
- 루트 `INTEGRATION.md` — 기존 AX 연결 지점 유지 + AY 39개 모듈 연결 지점 표 추가
- `package.json` — `name: monta-integrate-batch-ay`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 테스트 조정

- 파일명: 신규 39개 모듈·테스트·문서 파일명 모두 기존 AX 178개 및 상호 충돌 없음.
- export 이름 충돌: 신규 39개는 모듈별 네임스페이스로 분리해 기존 178개 및 상호 top-level 충돌 0(네임스페이스 217개 중복 0).
- 내부 공개 export 이름은 다수 겹치지만 네임스페이스 격리로 안전하다.
- 테스트 조정:
  - 단일 파일 14개: `./<원본 모듈>.mjs` → `../src/modules/<통합 모듈>.mjs` import 1행만 조정.
  - `monta-prep-*` 25개: `tests/<모듈명>/`로 이동하며 `../scripts/`·`../samples/`·`../helpers/`·`../fixtures/`·`../examples/`·`../package.json` 및 `import.meta.url` 기준 root 경로를 `../../src/modules/<모듈명>/...`로 조정. 그 외 테스트 로직·기대값 변경 없음.
- 기존 AX 178개 모듈·테스트·문서는 변경하지 않았다(수정 파일은 `package.json`, `src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`뿐).

## 5. 전수 테스트 결과

실행: `node --test` (작업 위치 루트, Node v26.8.1), 개별 모듈 재실행 후 전체 실행

- 총 테스트: 5522
- 통과: 5522
- 실패: 0
- cancelled/skipped/todo: 0
- exit code: 0
- 전체 로그: `/tmp/batch-ay-test.log`
- 내역: AX 누적 3448 + AY 신규 모듈 테스트 2035 + index 스모크 신규 39 = 5522
- `tests/index.test.mjs`: 218 tests / 218 pass / 0 fail, EXIT:0 (`/tmp/batch-ay-index-test.log`)
- 신규 모듈 39개 개별 재실행 합계: 2035 tests / 2035 pass / 0 fail
  - 단일 파일 14개 합계 319 tests
  - `monta-prep-*` 25개 합계 1716 tests
- 참고: 원본 `node --test` 로그 수치와 통합 재실행 수치가 1건씩 다른 일부 `monta-prep-*`(archive·audiomix·autosave·colorspace·proxysync·rank·speaker)는 원본 `test/` 디렉토리에 있던 헬퍼 `.mjs`가 테스트 러너에 파일 단위로 집계됐기 때문이며, 실제 테스트 케이스는 전원 통과한다.

## 6. 제외 사유

- **A~AX 기통합분 중복 제외**: AX 저장소의 178개와, A~AM 개별 배치에서 이미 통합된 모듈(예: 배치 C `monta-clip-flip-rotate-ui-prep`, 배치 AI `monta-clip-replace-keep-trim-ui-prep`, 배치 AM `monta-silence-cut-suggest-ui-prep`, 배치 AT/AX `monta-design-icon-toolbar-ui-prep`·`monta-design-panel-density-ui-prep` 등)은 재통합하지 않았다.
- **기통합·대체·초안으로 제외된 디렉토리**: 이전 배치에서 재시도본/대체 모듈로 채택돼 중복 제외된 원본(`monta-audio-pan-balance-ui-prep` 초안 파일, `monta-vignette-grain-ui-prep` 구버전 초안 등)은 별도 모듈로 세지 않았다. `monta-audio-ducking-ui-prep` 내 구버전 `audio-ducking-ui.mjs`(+테스트 38건)는 최종 `monta-audio-ducking-ui-prep.mjs`(14건, `INTEGRATION.md` 지정)의 초안이므로 통합 대상에서 제외했다.
- **보고서 전용 디렉토리 제외**: `monta-prep-readiness`는 `READINESS.md`만 있고 소스·테스트·`INTEGRATION.md`가 없어 모듈에서 제외했다.
- **모듈이 아닌 디렉토리 제외**: `monta-*-workflow`, `monta-*-edit`, `monta-*-catalog`, `monta-*-templates`, `monta-*-cheatsheet`, `monta-*-notes`, `monta-*-support`, `monta-*-kit`, `monta-*-qc`, `monta-*-guide` 등 소스·테스트가 없는 가이드/워크플로 문서 디렉토리, `monta-integrate-batch-*`·`monta-review-batch-*`·`monta-fix-*`·`logs`·`prompts` 등 작업/검수/통합 저장소는 제외했다.
- **미완료 제외**: 없음. `monta-sharpen-detail-ui-prep`는 배치 X에서 실패 표시됐으나 원본 로그 `EXIT:0`·맥2 재실행 19/19 통과 증거로 완료 취급해 포함했다. `monta-timeline-find-clip-ui-prep`·`monta-timeline-gap-close-ui-prep`는 이전 배치에서 대체/범위 밖으로 통합되지 않았을 뿐 완료 모듈이므로 별도 API로 포함했다.

## 7. 플랫폼 원칙(맥 기준) 확인

- 단일 파일 14개와 `monta-prep-*` 구현 소스 전체에서 `process.platform`·`darwin`·`win32`·`linux` 분기 코드 0건(플랫폼 의존 없음).
- `monta-prep-*` 중 16개는 `node:fs`·`node:path` 기반 CLI/검사기 진입점을 포함하나 경로 구분자는 `node:path` 경계 안에서만 사용하고, 경로·인코더·단축키 차이는 각 모듈 `INTEGRATION.md`의 호스트 어댑터 경계에 위임한다.
- 맥 전용 코드·경로·단축키 분기 없음(플랫폼 의존 없음). Windows·Linux 빌드·테스트는 수행하지 않았다(원칙 준수).

## 8. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**:
  - AY 신규 39개 모듈 전체 — `src/modules/` 신규 14파일 + `monta-prep-*` 25디렉토리, `tests/` 신규 14파일 + 25디렉토리, `docs/modules/` 신규 39파일
  - `src/index.mjs` AY 39개 네임스페이스 export(누적 217개)
  - `tests/index.test.mjs` 네임스페이스 목록 217개·AY 스모크 39건
  - 루트 `INTEGRATION.md` AY 39개 본체 연결 지점 표
  - `INTEGRATION-REPORT.md` 수치·제외 사유·플랫폼 주장
- AX 기통합 178개 모듈은 AX 검수(`~/cb-work/monta-review-batch-ax/REVIEW-REPORT.md`) 대상이며 이번 AY 변경분은 없다.
