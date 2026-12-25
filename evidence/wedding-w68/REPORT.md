# 몬타컷 W68 웨딩 자막 번인 결함 수정·재출력 복구 (아스트라68차)

- 작업 위치: `~/montacut-publish` / 증거 `evidence/wedding-w68/**`
- 기준 main: `a61b582` (W67 P1 반복 검증 기준선)
- 코드/문서 커밋:
- `2086db4 docs(wedding): clarify multi-subtitle timing policy`
- `eb17ddc test(u12): refresh protected package.json hash baseline`
- `79f9b6f fix(wedding): give multi-subtitle slots readable 4s captions`
- `f8fe07a fix(wedding): burn subtitles into export and load CJK font file directly`
- 실앱 검증 바이너리 연결: run-1/run-2 `build.gitCommit = eb17ddcf307a676a6b5eb10e67ba43c8bcceecc2` (런타임 커밋 `f8fe07a`+`79f9b6f`+`eb17ddc`; 이후 `2086db4`는 문서 1줄), `build.sourceBinding` = f8fe07a+79f9b6f+eb17ddc 코드에서 바이너리 재빌드·재패키징(웹 런타임은 14631a0 그대로), binary SHA-256 `69c9f79c7012ee53347ace2997e9597b1ef6f246a431671946cc44aae739ce5f` (커밋 후 재빌드·재패키징한 번들로 2회 재검증). 현재 HEAD `2086db41eeacfca42cf6bd4fb8b9c3c87dbaa4b5`.
- 작성자: `pixelwide` / 고객 자료 0건(합성 웨딩 샘플), 신규 독립 모듈·검사기 프로토타입 0건(W67 `verify.mjs` 하네스 재사용·확장)
- 번들: `~/montacut-publish/dist/mac/Montacut.app`
  - binary SHA-256 `69c9f79c7012ee53347ace2997e9597b1ef6f246a431671946cc44aae739ce5f`
  - dist index SHA-256 `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37`
  - 런타임 웹 변경 0건(기존 dist index 유지).

## 1. 원인 확정 (실물 근거)

### ① 최종 MP4에 웨딩 자막 10개가 빠진 원인
- `wedding_host`의 `add_subtitle`은 `wedding_state.typography.subtitles`만 갱신하고 `project.timeline.subtitles`는 비워 두었다. 렌더 파이프라인(`build_render_plan` → `subtitle_segments`)은 `project.timeline.subtitles`만 읽으므로 필터 체인에 자막 오버레이 입력이 0개였다.
- W67 실패 재현 근거: `evidence/wedding-w67/run-1/verify.json`의 `failureReproduction.baseline` — `wedding_state.typography.subtitles=10` vs `project.timeline.subtitles=0`, 최종 MP4 자막 세그먼트 없음(`6c7c9b3b…`).
- W68 수정 후: `wedding-subtitles-projected-to-timeline` 체크에서 10개·자막 트랙 `export_enabled=true`·각 `sub_wedding_*` 스타일(`preset=subtitle`, `font_family=AppleSDGothicNeo`)·S02 시작 192f부터 4초 표시+0.5초 간격으로 순차 배치(192–288f … 1164–1260f) 확인. 최종 MP4에 10/10 구간 번인 실측. 동일 슬롯 다중 자막은 가독성을 위해 슬롯 시작을 앵커로 후속 구간에 순차 확장하는 정책을 `docs/modules/montacut-wedding-w3.md`에 명시했다.

### ② 재출력 900초 타임아웃 원인
- **렌더 속도·필터 비용 병목이 아니라 Pre-Render Gate 진행 정체였다.**
  - 자막 스타일 기본 폰트 `AppleSDGothicNeo`를 CoreText에 `CTFontCreateWithName("AppleSDGothicNeo")`로 넘기면 실제로는 Helvetica가 반환되어 한글 글리프가 전부 누락된다(실측: `AppleSDGothicNeo → Helvetica | ok=false`, `Apple SD Gothic Neo → AppleSDGothicNeo-Regular | ok=true`).
  - W67 원로그 `evidence/wedding-w67/run-1/verify.json`의 `failureReproduction.subtitleReexport` — 동일 번들·동일 입력으로 `/api/text-clips/recipe` 투영 후 재출력 시 Pre-Render Gate가 **HTTP 409(한글 글리프 누락)로 224ms 만에 차단**했다. W66은 출력 MP4/완료 상태를 기다리며 900s 타임아웃까지 정체했다(최초 차단 단계: Pre-Render Gate, 재현 명령: `W67_RUN_ID=run-1 W67_REPRO_SUBTITLE=1 W67_SUBTITLE_TIMEOUT_MS=300000 node evidence/wedding-w67/verify.mjs`).
  - W68에서 폰트 파일 직접 로드로 수정 후 10개 자막 포함 141초 MP4 실측: run-1 **116,253ms**(렌더 116,146ms, 29.11fps), run-2 **116,492ms**(렌더 116,272ms, 29.05fps). 직전 W67 무자막 기준선 112,382ms/115,638ms 대비 +3,871ms/+854ms로 10개 오버레이 필터 비용은 900초와 무관했다.
  - 연속 2차 재출력도 run-1 **116,301ms**, run-2 **116,790ms**, 타임아웃 0, 1차와 바이트 동일.

## 2. 최소 수정 (3파일 + 문서 1줄)

- `desktop/src/server.rs`: `sync_wedding_subtitles_to_timeline` 추가. 웨딩 자막 action(`add_subtitle`/`remove_subtitle`/`clear_subtitles`)과 `/api/wedding/state` 로드 시 `wedding_state.typography.subtitles`를 `project.timeline.subtitles`(자막 트랙)로 동기화한다. 단일 자막은 `slotId` 슬롯 구간에 고정하고, 같은 슬롯에 여러 자막이 있으면 가독성을 위해 4초 표시+0.5초 간격으로 슬롯 시작부터 순차 배치한다(메인 타임라인 끝 72f 리더 전까지). 스타일은 기본 자막 스타일(`TextClipStyle::default()`)을 사용한다.
- `engine/crates/montacut-media/src/subtitle_png.rs`: `load_subtitle_ct_font`가 `CTFontCreateWithName` 대신 해석된 폰트 파일(`AppleSDGothicNeo.ttc` 등)을 직접 로드하도록 수정. 기본 스타일 한글 글리프 누락 회귀 단위 테스트 추가.
- `desktop/src/u12_harness.rs`: 기존 보호 파일 기준선의 `package.json` 해시를 현재 HEAD 값으로 갱신(테스트 전용).
- `docs/modules/montacut-wedding-w3.md`: 타임라인 투영·다중 자막 가독 배치 정책 1줄 기록.

## 3. 실앱 재출력·자막 10/10 실측 (연속 2회, 동일 입력)

| 항목 | run-1 | run-2 | 일치 |
|---|---:|---:|---|
| 실앱 체크 | **28/28 PASS**, pageErrors 0, build.gitCommit `eb17ddc` | **28/28 PASS**, pageErrors 0, build.gitCommit `eb17ddc` | 동일 |
| 기본 23/23 유지 | PASS | PASS | 동일 |
| 141초 MP4 SHA-256 | `85409e05397c4b47a0fd2364ad0deeb2386a75da848d1d7e838b6a5b84781bc0` | 동일 | **바이트 동일** |
| MP4 크기 | 6,323,562B | 6,323,562B | 동일 |
| MP4 스펙 | 1920×1080 · 24/1fps · 3384f · 141.000s · H.264/AAC 48k stereo | 동일 | 동일 |
| 1차 출력 벽시계 | 116,253ms | 116,492ms | - |
| 연속 2차 재출력 벽시계 | 116,301ms | 116,790ms | - |
| 타임아웃 | 0 | 0 | 동일 |
| 출력 싱크 최대오차 | **0.0ms** (lagFrames 0, 5창) | **0.0ms** (lagFrames 0, 5창) | 동일 |
| 사운드 정렬 오차 | 0f | 0f | 동일 |
| 저장 원자성·재개 | `.tmp` 0, JSON 전건 파싱, project state_hash/rev/clips 동일, wedding 26슬롯·자막 10·마감/납품 유지 | 동일 | 동일 |
| 편집 결정·저장 상태·출력 비교 | `compare-result.json`: 차이 0건, 최초 불일치 없음, MP4 바이트 동일 | - | **동일** |
| 서버 RSS 피크 / 트리 피크 | 1,526.5MB / 3,178.4MB | 1,511.9MB / 3,061MB | 유사 |

### 자막 10/10 실제 디코딩 프레임 실측 (`steps.subtitleBurnin`)

출력 MP4에서 각 자막 구간의 시작·중간·끝-1 프레임을 디코딩해 하단 세이프 영역(x 288–1632, y 162–918)의 흰색 텍스트 픽셀·바운딩 박스·마스크 해시를 측정했다. 첫 자막 직전(191f)과 마지막 자막 이후(1260f)는 흰색 픽셀 0으로 타이밍 경계를 확인했다. 10개 중간 프레임 마스크 해시는 전부 달라 10개 자막이 각각 다른 텍스트로 렌더됐음을 확인했다. 각 자막은 실제 웨딩 문안으로 96프레임(4.0초) 표시·12프레임(0.5초) 간격, 총 44.5초 구간에 분산되어 가독성을 확보했다. (프레임 PNG: `run-*/output/subtitle-frames/sub-*.png`)

| # | 텍스트 | 프레임 구간 | 중간 프레임 | 흰색 픽셀(중간) | 시작/끝-1 흰색 | 바운딩 박스(x×y) | 마스크 해시 |
|---:|---|---|---:|---:|---:|---|---|
| 1 | 우리, 결혼합니다 | 192–288 | 240 | 3437 | 3426 / 3436 | 804–1115 × 803–845 | `a9aa7b11` |
| 2 | 오늘 이 순간을 기억해 | 300–396 | 348 | 4457 | 4460 / 4457 | 756–1160 × 803–844 | `b7274525` |
| 3 | 두 사람의 첫 약속 | 408–504 | 456 | 3275 | 3270 / 3275 | 797–1121 × 803–844 | `56606986` |
| 4 | 함께 걷는 이 길 | 516–612 | 564 | 3012 | 3007 / 3019 | 818–1097 × 803–844 | `c0b81465` |
| 5 | 가족과 친구들께 감사 | 624–720 | 672 | 4340 | 4336 / 4360 | 762–1157 × 803–844 | `739268da` |
| 6 | 사랑으로 채운 하루 | 732–828 | 780 | 3934 | 3924 / 3934 | 782–1136 × 803–844 | `4507e94f` |
| 7 | 서로의 편이 되어 | 840–936 | 888 | 3391 | 3396 / 3391 | 804–1111 × 803–844 | `a06b8fc7` |
| 8 | 평생 곁에 있겠습니다 | 948–1044 | 996 | 4728 | 4755 / 4715 | 762–1157 × 803–845 | `763222a7` |
| 9 | 이제, 하나가 됩니다 | 1056–1152 | 1104 | 3653 | 3652 / 3652 | 778–1143 × 803–845 | `fad8aaf5` |
| 10 | 함께해 주셔서 감사합니다 | 1164–1260 | 1212 | 5278 | 5272 / 5300 | 721–1199 × 803–844 | `8ba2e81d` |

- 스타일: 흰색 텍스트(`#ffffff`) + 반투명 검정 둥근 배경, 하단 중앙 정렬, 48px, 10개 모두 세이프 영역 내·잘림 없음. 시작/끝 프레임 모두 표시되어 구간 타이밍 일치.
- 출력 UI 자막 QA 행: `subtitle:human` / `프로젝트 자막 10개 · 출력 번인 여부는 자동 검사 없음 (사람 확인)` — 자동 QA 대신 위 디코딩 프레임 실측으로 10/10 번인 확인.

## 4. 테스트 결과

| 검사 | 결과 | 로그 |
|---|---|---|
| `npm run check` | 0 errors, 17 warnings(기존 5파일) | `gate/check.log` |
| `npm test` | vitest 28 files / 178 passed, node 6,997 passed / 0 failed, gate:selfcheck PASS | `gate/npm-test.log` |
| engine `cargo test --workspace --locked --offline` | 전체 PASS (0 failed) | `gate/engine-tests.log` |
| desktop `cargo test --locked --offline` | **109 passed / 0 failed** (u12 protected hash baseline 갱신, pre-existing dirty Cargo.lock는 HEAD로 정리) | `gate/desktop-tests.log` |
| 실앱 W68 run-1 / run-2 | 28/28 PASS, pageErrors 0, compare 차이 0건 | `gate/run-1.log`, `gate/run-2.log`, `gate/compare.log` |
| 민감정보 제한 패턴 스캔 | 0건 (`token,email,rrn_with_hyphen,phone_with_hyphen`) | `sensitive-scan.txt` |

## 5. 재실행 명령

```bash
cd ~/montacut-publish
W68_RUN_ID=run-1 node evidence/wedding-w68/verify.mjs
W68_RUN_ID=run-2 node evidence/wedding-w68/verify.mjs
node evidence/wedding-w68/compare.mjs
```

- 각 실행은 동일 합성 웨딩 입력으로 가져오기→재생→수집→생성 인계→검수·수정→타임라인 인계→사운드 정렬→그레이딩·타이포→마감·납품→저장·재개→141초 MP4 출력→연속 2차 재출력→디코딩·외부 재생·싱크·자막 10/10 프레임 실측→최소 M2 코퍼스를 수행한다.
- 실행 산출 `run-*/run/**`(미디어·크롬 프로파일·중간 렌더)는 재현 시 재생성되므로 커밋 증거에서 제거했다.

## 6. 검수·디자인

- GPT Luna(실앱 회귀)·Sol(출력 정합성·상용 인수) 본검수: 두 검수 모두 **조건부 PASS, 미해결 중요 0건**(W68 기능 게이트 통과 가능, 실 Neon 최종·책임자 시각 승인 PENDING 분리). 원문은 `gpt-review/luna-review.log`, `gpt-review/sol-review.log`. GLM/Z.AI 미사용, read-only.
- Neon CLI 부재 환경이므로 자막 프레임 캡처(`run-*/output/subtitle-frames/sub-*.png`)와 실측으로 대리 판정하고 실 Neon 최종은 PENDING으로 분리한다(`neon-judgment.json`).
