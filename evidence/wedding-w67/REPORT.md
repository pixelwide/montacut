# 몬타컷 P1 웨딩 반복 검증 축소판 (아스트라67차)

- 작업 위치: `~/montacut-publish` / 증거 `evidence/wedding-w67/**`
- 기준 사례: W66 웨딩 1건(합성 웨딩 샘플, W66 커밋 `91de0cb`, 141초/26슬롯/24미디어+2카드)
- 작성자: `pixelwide` / 제품 코드 변경 0건, 신규 독립 모듈·검사기 프로토타입 0건(W66 `verify.mjs` 하네스를 이 범위로 확장)
- 번들: `~/montacut-publish/dist/mac/Montacut.app`, binary SHA-256 `d039f3511cc80bdd722f0c37164c4690bcb8984bc573e80851d32aec5005208e`, dist index SHA-256 `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37`
- 고객 자료 0건(합성 샘플만 사용), 민감정보 패턴 스캔 0건(제한 패턴, `sensitive-scan.txt`)

## 0. 재실행 명령

```bash
cd ~/montacut-publish
W67_RUN_ID=run-1 W67_REPRO_SUBTITLE=1 W67_SUBTITLE_TIMEOUT_MS=300000 node evidence/wedding-w67/verify.mjs
W67_RUN_ID=run-2 node evidence/wedding-w67/verify.mjs
node evidence/wedding-w67/compare.mjs
```

- 각 `verify.mjs` 실행은 동일 합성 입력을 새로 생성해 실앱 전체 흐름(가져오기→재생→수집→생성 인계→검수·수정→타임라인 인계→사운드 정렬→그레이딩·타이포→마감·납품→저장·재개→141초 MP4 출력→디코딩·외부 재생·싱크)을 수행하고, 같은 실행 안에서 최소 M2 코퍼스 2회를 추가 수행한다.
- `run-1`에는 W66 실패 재현(웨딩 자막 10개를 타임라인 자막으로 투영 후 재출력)이 포함된다.
- `compare.mjs`는 `run-1`/`run-2`의 `comparison-snapshot.json`과 출력 MP4 바이트를 비교해 `compare-result.json`을 생성한다.
- 실행 산출 `run-*/run/**`(미디어·크롬 프로파일·중간 렌더)는 재현 시 재생성되므로 커밋 증거에서는 제거했다.

## 1. 입력 식별값 (run-1 = run-2 동일)

| 항목 | 값 |
|---|---|
| project.json SHA-256 | `56234d6316783f80b9db0b4d075a2728bf3b12f863170eb2645d04c75e114411` |
| manifest canonical SHA-256 | `a6372cbc8d2e92aebb8f3a95306a8da1494ed34250552c99766bf7665dbea512` |
| media corpus SHA-256 (28파일, 30,644,419B) | `2eefa9726455a28c33e1f704e0b5db6355b4c0684027f4606050054ecc3581ad` |
| master audio SHA-256 | `8b913caf449019d4d29efe7a155ae700a205c5a6d13690db9db1d2b590e436bb` |
| 하네스 SHA-256 | `3030ad8416ca3f9eec38271dbea35176a93b547b86dabb4ec3aea57d46f248c7` |
| 번들 binary / index SHA-256 | `d039f351…05208e` / `fc1c529b…0ceb37` |
| 입력 동일 여부 | **동일 (`inputIdentical=true`)** |

## 2. W66 실패 재현 (run-1, 먼저 수행)

- W66의 미해결 중요 1건(최종 MP4 웨딩 자막 번인 없음)을 그대로 재현했다.
  - `wedding_state.typography.subtitles = 10`인데 `project.timeline.subtitles = 0` → 141초 최종 MP4는 자막 세그먼트 없이 출력됨.
  - 최종 MP4 SHA-256은 W66 기록과 동일한 `6c7c9b3b952536f926a08d398a53bf2c9159dffc34c548f246775243bc75471c`(6,201,965B).
- 자막 재출력 실패도 재현했다.
  - 기존 `/api/text-clips/recipe`로 웨딩 자막 10개를 타임라인에 투영: HTTP 200, `timeline.subtitles=10`.
  - 같은 UI 출력 경로로 재출력: **HTTP 409 Pre-Render Gate 차단**, 224ms 만에 실패. 사유는 10개 자막 전부 한글 글리프 누락(`CONFLICT_GAP_OR_DURATION`, 예: `sub_txt_api_1` 7개 누락 `['우','리','결','혼','합','니','다']`).
  - W66에 기록된 900초 타임아웃 자체는 이번 재시도에서 재현되지 않고, 현재 main은 게이트에서 빠르게 차단했다(실패 원인은 동일하게 자막 포함 MP4 미생성). 타임아웃과 게이트 차단의 차이는 분리 기록한다.
- 검증 체크 목록에 `w66-failure-reproduced-subtitle-burnin-and-reexport`를 포함해 재현 실패 시 게이트가 실패하도록 강제했다.
- 증거: `run-1/verify.json`의 `failureReproduction`, `run-1/output/wedding_w5_final.mp4`.

## 3. 동일 입력 반복 비교 (run-1 vs run-2)

| 항목 | run-1 | run-2 | 일치 |
|---|---|---|---|
| 실앱 체크 | 25/25 PASS, pageErrors 0 (기본 23 + W66 실패 재현 + M2) | 24/24 PASS, pageErrors 0 (기본 23 + M2) | 기본 23/23 동일 |
| 최종 MP4 SHA-256 | `6c7c9b3b…bc75471c` | `6c7c9b3b…bc75471c` | **바이트 동일** |
| 최종 MP4 크기 | 6,201,965B | 6,201,965B | 동일 |
| MP4 스펙 | 1920×1080, 24/1fps, 3384f, 141.000s, H.264/AAC 48k stereo | 동일 | 동일 |
| 사운드 정렬 오차 | 0f | 0f | 동일 |
| 출력 싱크 최대오차 | 0.0ms (lagFrames 0, 5창) | 0.0ms (lagFrames 0, 5창) | 동일 |
| 편집 결정·저장 상태·해시 | `comparison-snapshot.json` 전체 | 전체 | **불일치 0건** |

- 비교 범위: 수집(26슬롯/24미디어/2카드/폴백6, 3색 마커), 생성 인계(25 review_pending+1 generating), 검수·수정(S03 v2·S04 fallback), 타임라인 인계 26/26, W3 그레이딩/타이포 상태, 사운드 정렬(probe 60→48f), 마감·납품, 저장 원자성·재개, persisted `wedding_state.json`/`workflow_state.json`/project snapshot(clips·assets·tracks·subtitles·markers·sequence·4종 해시), 출력 요약·프레임 통계·싱크.
- 정규화: 실행별 경로 메타데이터 2건(`inputIdentity.runId`, `decisions.collection.manifest` 경로)만 제거. 원본 차이는 `compare-result.json.comparison.rawPathMetadataDifferences`에 보존.
- **최초 불일치 구간: 없음** (`differenceCount=0`, `firstDivergence=null`, MP4 `firstByteDiff=null`).

## 4. 벤치 실측 기준선 (동일 번들·동일 입력)

| 구간 | run-1 | run-2 |
|---|---:|---:|
| 합성 샘플 생성 | 4,190ms | 4,293ms |
| 서버+브라우저 준비 | 6,132ms | 6,219ms |
| 가져오기 | 3,468ms | 3,628ms |
| 수집·스켈레톤·비트 | 3,693ms | 3,697ms |
| 생성 인계·검수·수정·인계 | 9,412ms | 9,488ms |
| 사운드 정렬·편집·그레이딩 | 13,532ms | 13,419ms |
| 마감·납품·저장·재개 | 14,058ms | 13,339ms |
| **UI 출력(141초 MP4)** | **112,382ms** | **115,638ms** |
| 출력 후 디코딩·외부 재생·싱크·복사 | 6,388ms | 6,485ms |
| 기준선 총계(출력 후까지) | 174,888ms | 177,830ms |
| 전체(실패 재현·M2 포함) | 179,965ms | 180,653ms |
| 서버 RSS 피크 | 1,486.0MB | 1,420.6MB |
| 서버 프로세스 트리 RSS 피크(ffmpeg 포함) | 2,581.0MB | 2,578.2MB |
| 하네스 Node RSS 피크 | 217.4MB | 217.6MB |
| 렌더 elapsed_ms | 112,236ms | 115,462ms |
| 인코딩 처리량 | 30.11fps | 29.26fps |

- 메모리 피크는 250ms 간격 `ps` 샘플링 기준(서버 트리 = 서버+자식 ffmpeg 등). run1 673샘플, run2 675샘플.
- 출력 시간은 UI 렌더 클릭~결과 카드까지 벽시계이며, 서버 `elapsed_ms`와 146~176ms 차이로 일치한다.

## 5. 최소 M2 코퍼스 (필름 시네마틱, 스펙 전용 무드)

- 구성: 합성 스틸 1장(320×180 jpg) + 합성 오디오 톤 1개(3초 wav), 72프레임 프로젝트. manifest는 S02 1개 미디어, 예비 폴백 5개(동일 스틸 참조), 카드 2개. 141초 출력 렌더는 하지 않는다(무드 M2는 규격 데이터+카드 단계).
- 입력 식별값(runA=runB, run-1=run-2 동일):
  - project `300400741ed6c25bfab26967246a3561f2f2fe6eb908c8d550eeaf31eed3599c`
  - still `82f52533b93bef1647bb602f4d5a133e1e92769d942684e08c3449d2ee133a14`
  - wav `0829e8486d33569bfca7e5c9b781ffe2e2e13aafb1f5b7723dc230e61d93cf6d`
  - manifest `2940804091b3087862e352ae188e5dc486ed5101fb9a311445b87067de5481fe`
- 검증(2회 반복 모두 PASS): M2 무드·`implemented=false`·80% 규격 잠금 배지, 추천 폰트 페어 `Noto Serif KR|Cormorant`, 26슬롯, S02 1개 배치, 폴백 5, 카드 2, 잠긴 규격 필드(`avgCutSeconds`) 수정 시 `WEDDING_SPEC_LOCKED`, 허용 미세조정(`warmth=0.2`) 성공, 다운비트+구조전환 5 마커, 저장·서버 재시작 재개 상태 동일.
- M2 반복 비교: `identicalInput=true`, `identicalDecisionState=true`, 재개 전후 상태 동일. 실행당 약 1.3초.
- 검증 체크 목록에 `m2-minimal-corpus-spec-and-repeat`를 포함해 M2 실패 시 실행 게이트가 실패하도록 강제했다(run-1 25/25, run-2 24/24).

## 6. 범위·금지 준수

- 신규 제품 모듈 0, 신규 검사기 프로토타입 0: W66 `evidence/wedding-w66/verify.mjs`를 `evidence/wedding-w67/verify.mjs`로 확장하고 비교 스크립트 `compare.mjs`만 추가.
- 고객 자료·실제 웨딩 파일 0건(합성 샘플), MV 제작 파일 수정 0건, 제품 소스 수정 0건.
- 대형 코퍼스·병렬 다중 출력 없음(단일 실행 순차 2회).
- 민감정보 패턴 스캔: `sensitive-scan.txt` 0건(토큰·이메일·하이픈 주민번호·하이픈 전화번호 제한 패턴).

## 7. GPT 본검수

- Luna `gpt-6-luna` 최종: **PASS(5번 조건부 — 제한 패턴 스캔 범위 한정)**, 미해결 중요 **0건**, P1 게이트 통과 가능. (`gpt-review/luna-review.log`)
- Sol `gpt-6-sol` 최종: **PASS(5번 조건부 — 제한 패턴 스캔 범위 한정)**, 미해결 중요 **0건**, P1 게이트 통과 가능. (`gpt-review/sol-review.log`)
- 두 검수 모두 1~4·6번 PASS, 하네스 해시 일치·M2 체크 게이트 포함·224ms 수치 일치 확인. W66 자막 결함은 이번 P1의 **재현 대상 기준 사례**이며 수정 범위가 아니므로 P1 미해결 중요 지적으로 계산하지 않는다.
- GLM/Z.AI 본검수 미사용, read-only 검수.
- Neon 판정: 이번 단위는 화면/웨딩 완성도 변경이 없는 과정개선 반복 검증이므로 신규 네온 판정 대상 아님(W66 대리 판정·PENDING 유지).
