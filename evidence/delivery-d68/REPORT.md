# 몬타컷 D68 게시본 실앱 완주·배포본 증거 보완 (아스트라72)

- 작업 위치: `~/montacut-publish` / 증거 `evidence/delivery-d68/**`
- 기준 SHA: `1893877a2103953781d556cfbbc0e2dbaa422846` = `origin/main` 최신 원격 안정본 (`docs(wedding): record final W71 GPT Luna/Sol review`)
  - W71 코드 커밋 `4990440d25b3de9454564910254feac00ca1a28c` 이후 `3d308e0`·`1893877`은 문서·증거만 변경. W71 검증과 D68 검증은 구분한다.
- 작성자: `pixelwide` / 합성 샘플만(고객 자료 0건) / 민감정보 0건
- 최신 빌드: HEAD `1893877a…`에서 `npm run build:web` → `cargo build --release --locked --offline --manifest-path desktop/Cargo.toml` → `node scripts/package-mac-bundle.mjs` (모두 exit 0)
  - 번들 `dist/mac/Montacut.app` binary SHA-256 `9fb0e9d43d698c3b314b61e71146e51d8a8c60cf72d95729a0389c4685443a05`
  - dist index SHA-256 `43908831940f67d424ceb5b6ef8408b9d183d920ba9615e913f9847392a6236c`
  - W71 번들과 동일 SHA(최신 HEAD에서 재빌드, 코드 트리 동일·문서만 추가) — `build-manifest.json`, `build/*.log`, `build/*.exit`
- 신규 실행: 최신 SHA 번들 단독 실앱 18/18 PASS(`bundle-run/verification.json`, 44,640ms), Finder 드롭 이벤트 경로 PASS(`finder-drop.json`), Finder 무인자 열기·bootstrap 200·종료 PASS(`finder-open.txt`)
- 재사용(재실행 없음): W71 47/47·자막 10/10·가독성·재출력 2회·싱크 0ms, W68 28/28·기본 23/23, D67 141s MP4 외부 재생

## 1. 빌드와 원격 SHA 일치

| 항목 | 값 | 확인 |
|---|---|---|
| HEAD / origin/main | `1893877a2103953781d556cfbbc0e2dbaa422846` / 동일 | `git ls-remote origin refs/heads/main` 대조 |
| W71 코드 커밋 | `4990440d25b3de9454564910254feac00ca1a28c` | `4990440..HEAD` 변경은 `.gitignore`·W71 문서/증거만 |
| web 빌드 | exit 0, dist index SHA `43908831…6236c` | `build/build-web.log`, `build-web.exit` |
| release 빌드 | exit 0, binary SHA `9fb0e9d4…43a05` | `build/cargo-release.log`, `cargo-release.exit` |
| 번들 패키징 | exit 0, manifest binary/index 실측 일치 | `build/package-manifest.log`, `build-manifest.json` |

## 2. 단계별 실앱 완주 (최신 원격 main SHA 번들 단독)

`MONTACUT_SOAK_BUNDLE_ONLY=1` + 저장소 밖 cwd + `--dist-dir` 미사용. 결과 **18/18 PASS**, `pageErrors=[]`, 44,640ms (`bundle-walkthrough.log`, `bundle-run/verification.json`).

| 단계 | 실측 결과 | 증거 |
|---|---|---|
| Finder 드롭 가져오기 | 번들 런타임 external-drop 이벤트: 자산 카드 5→6, bootstrap 자산 5→6, rev 0→1, 신규 `ast_drop_d68-drop-sample`, 배너 "외부 파일 1개를 미디어 풀에 등록" **PASS** | `finder-drop.json`, `finder-drop.png` |
| UI 파일 가져오기(보조) | 자산 6→7, rev 0→1, 카드 썸네일 320px 로드 **PASS** | `bundle-run/verification.json` `steps.import` |
| 재생 | `running=true`, backend `coreaudio_hardware`, `pcm_rms=0.160517`, `pcm_peak=0.99`, `output_rms=0.142123` **PASS** | `steps.playback` |
| 편집(분할) | 30f에서 `clp_red` 0–30 + 우측 30–150 분할 **PASS** | `steps.cut` |
| 편집(detach/undo/redo) | 링크 오디오 생성·중복 재생 0(`ratio440=1`, `ratioRms=1`)·undo/redo 원자성 **PASS** | `steps.detach`, `steps.undoDetach`, `steps.redoDetach` |
| 편집(비트/에너지) | 비트 마커 16개(강박 4/약박 12) 자동 배치·첫 마커 수동 편집, 에너지 0%→100% 컷 2→3개 **PASS** | `steps.beatMarkers`, `steps.beatEnergy` |
| 편집(멀티마우스) | 설정·오버레이 4커서/4액션, 7클립 효과 적용, rev +1 **PASS** | `steps.multiMouse` |
| 편집(비율) | 9:16 선택 → 시퀀스/프리뷰 180×320, 배지 `180×320 (9:16)` **PASS** | `steps.aspect` |
| 사운드 정렬 | 60→48f, `alignErrorFrames=0`, unplaced 0, 출력 동기 3창 `lagMs=0`/`lagFrames=0`/`corr=1` **PASS** | `steps.soundAlign` |
| MP4 출력 | 실앱 모달 출력: 180×320·24fps·180f·7.5s·H.264/AAC 48k stereo·163,859B·SHA `03793745e0f0935afac84c5f90ef488dec01f106f91cfbab09ffb4a39692721e`, 1,831ms **PASS** | `steps.finalExport`, `bundle-run/25-export-result.png` |
| MP4 외부 재생 | ffmpeg decode·afplay·ffplay audio·ffplay video+audio 모두 PASS, 프레임 3점 평균 RGB 비흑색, PCM rms 0.175142 **PASS** | `steps.finalExport` |
| 저장/종료/재실행 복원 1 | 저장 gen3(rev 13, stateHash `f3b21c8d…`, playhead 42, 9:16, 마커 16) → 프로세스 종료·신규 재개: rev/stateHash/playhead/tracks/clips/markers/sequence/assets 동일, 프리뷰 RGB diff 0, 렌더 SHA 동일, 정렬 48f·detach·9:16 복원 **PASS** | `steps.save1`, `steps.resume1Compare` |
| 저장/종료/재실행 복원 2 | 수동 마커 42f 추가·저장 gen5(마커 17) → 프로세스 종료·신규 재개: 전 필드 동일, 프리뷰 RGB diff 0, 렌더 SHA 동일, 수동 마커·정렬·detach·9:16 복원 **PASS** | `steps.save2`, `steps.resume2Compare` |
| JSON 프로젝트 열기 | 실앱 파일 열기 후 clips/tracks/markers/sequence/assets 동일, 결과 문구 확인 **PASS** | `steps.jsonProjectOpen` |
| Finder 열기 | `osascript Finder open` 무인자: pid 생성, `127.0.0.1:60030`, `/api/bootstrap` HTTP 200, 기본 fixture(clips 10/assets 16), 종료 후 프로세스 0 **PASS** | `finder-open.txt` |

- 실앱 캡처: `bundle-run/01-initial.png` ~ `26-json-open-result.png`, `final-frame-*.png` (27장 + 최종 MP4 증거 사본 `bundle-run/output/astra56_final.mp4`, SHA 동일).

## 3. 최신 수치 기록 (기존 증거 재사용, 재실행 없음)

| 항목 | 최신 수치 | 출처(재사용) |
|---|---|---|
| 실앱 완주 | **W71 47/47 PASS** (최신 코드 `4990440`, `1893877`과 코드 트리 동일) / **W68 28/28 PASS**, **기본 23/23 유지** | `evidence/wedding-w71/run-1/verify.json`, `evidence/wedding-w68/run-1/verify.json` |
| 자막 10/10 | **10/10 번인 PASS**, 고유 흰색 마스크 해시 10, 시작/종료 경계 흰색 0, 세이프존 x 288–1632·y 162–918 내 | W71 `steps.subtitleBurnin`, `subtitle-frames/sub-01..10` |
| 자막 가독성 | **Noto Serif KR**(세리프), 검정 자막바 near-black **0px**(최대 0), bbox x 693–1225 / y 835–883, 미리보기 단일·투명 배경·하단 여백 비율 0.161(≥0.15) | W71 `blocker1`, `blocker5`, `steps.subtitleBurnin` |
| 반복 출력 2회 | W71 1차 **58,255ms**·2차 **52,887ms**, 타임아웃 0, **SHA 동일**(`e2af391c…1e949b`); W68 1차 116,253ms·2차 116,301ms·SHA 동일(`85409e05…781bc0`) | W71/W68 `summary`, `steps.reexport2` |
| 싱크 ms | 출력 싱크 **최대 0ms**(8kHz PCM 5창 모두 lag 0, lagFrames 0, corr 0.99862~0.99999), 정렬 오차 0f | W71 `steps.finalExport.outputSync`, W68 `summary` |
| 최신 141s MP4 | 1920×1080·24fps·3384f·141.014s·H.264 High@4.2·AAC 48k stereo 320k·**17.97Mbps**·322,546,511B·SHA `e2af391c8714b1f3c61e586404868aea6d3a71ef8b4bf65e78118ad45e1e949b`, W4 8/8 PASS, `I -14.0 LUFS · TP -1.3 dBTP` | W71 `run-1/output/wedding_w4_output_report.json` |
| 최신 저장/재개(웨딩) | `.tmp` 0·JSON 전건 파싱, 재개 후 자막 10·승인 26·마감/납품·S03 v2·S04 fallback 유지 | W71 `save-atomic`, `restart-resume-*` |
| D68 번들 단독 완주 | **18/18 PASS**, 44,640ms, MP4 SHA `03793745…92721e`, 저장/재개 2회 복원 PASS | `bundle-run/verification.json` |
| 테스트 기준선 | desktop 156/156, node 7002/7002, vitest 178/178 (W71, 코드 동일) | `evidence/wedding-w71/gate/*` |

## 4. 기존 증거 재사용·구분

- W71 검증(47/47·차단 6건·자막 10/10·재출력 2회·싱크 0ms)은 코드 커밋 `4990440` 기준이며, D68은 최신 원격 main `1893877`에서 재빌드한 동일 SHA 번들로 배포본 단독 18/18·Finder 드롭·저장/종료/재실행 복원을 새로 확인했다.
- W68 28/28·기본 23/23은 W71 47/47에 28개 체크 ID가 모두 포함되어 최신 코드에서도 PASS임을 확인했고, 원 수치는 W68 증거를 그대로 인용했다.
- D67의 141s MP4 외부 재생(decode/afplay/ffplay)과 Finder 열기·드롭 방법론은 기존 증거를 재사용했고, D68 번들에서 Finder 드롭 이벤트·Finder 열기를 다시 확인했다.
- 기능 확장·제품 코드 수정 0건(문서·증거만 추가).

## 5. 검수

- GPT `gpt-6-luna`(실앱·회귀), `gpt-6-sol`(출력·인수) read-only 본검수. GLM·Z.AI 미사용.
- **Luna: 조건부 PASS, 미해결 중요/치명 0건** — 커밋 `30a5b3ce…` 추적·빌드 SHA 일치·단독 18/18·단계별 완주·W71/W68 재사용 구분 확인, 증거 커밋 push 가능. 사장님 직접 완주 PENDING 유지.
- **Sol: 조건부 PASS(기술 검증), 미해결 중요/치명 0건** — 빌드/패키징 exit 0·SHA 일치·18/18·외부 재생·재실행 복원 2회·W71 47/47·자막 10/10·near-black 0px·재출력 SHA 동일·싱크 0ms·17.97Mbps·-14.0 LUFS·W68 28/28·23/23 확인, push 가능. 지적: D68 MP4는 7.5초 진단 출력이며 141s 최신 출력은 W71 증거 재사용, Finder 실제 마우스 드래그는 이벤트 경로 검증과 구분해 PENDING 유지.
- 원문: `gpt-review/luna-last.txt`, `gpt-review/sol-last.txt`, `gpt-review/*-review.log`.
- 사장님 직접 완주·시각 확인(및 실제 Finder 마우스 드래그)은 **별도 PENDING** 유지(자동화로 대체하지 않음).

## 6. 재현 명령

```bash
cd ~/montacut-publish
npm run build:web
CARGO_TARGET_DIR=$PWD/desktop/target cargo build --release --locked --offline --manifest-path desktop/Cargo.toml
node scripts/package-mac-bundle.mjs
MONTACUT_SOAK_BUNDLE_ONLY=1 MONTACUT_WALKTHROUGH_OUT=$PWD/evidence/delivery-d68/bundle-run \
  node scripts/bundle-e2e-walkthrough.mjs
```
