# 몬타컷 D67 배포본·Finder·decoder·원자성 인수 (아스트라67차)

- 작업 위치: `~/montacut-publish` / 증거 `evidence/delivery-d67/**`
- 작성자: `pixelwide` / 고객 자료 0건(합성 샘플만), 신규 독립 모듈·검사기 프로토타입 0건(기존 `scripts/bundle-e2e-walkthrough.mjs`, W68 `verify.mjs`, W68 산출 MP4 재사용)
- 기준 HEAD `51e607a67d2de54548b5694ad965ff1c7034deca` = 원격 main 동일, `Cargo.lock` clean(`git diff HEAD -- '*Cargo.lock'` 0건)
- 미추적 파일 3건(`evidence/wedding-w5/run/`, `evidence/wedding-w66/run/`, `scripts/fix-waveform-import/waveform-evidence.json`)은 이전 차수 산출로 귀속 확인, 이번 커밋에서 제외(임의 커밋 안 함)

## 1. 번들/커밋 SHA 일치

| 항목 | 값 | 일치 |
|---|---|---|
| 번들 binary SHA-256 | `69c9f79c7012ee53347ace2997e9597b1ef6f246a431671946cc44aae739ce5f` | manifest.json과 동일 |
| dist index SHA-256 | `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37` | manifest.json과 동일 |
| 번들 런타임 커밋 | `f8fe07a` + `79f9b6f` + `eb17ddc` (server.rs 자막 투영, subtitle_png.rs 폰트 파일 로드, u12 기준선) | W68 run-1/run-2 `build.gitCommit=eb17ddc`, binary SHA 동일 |
| 현재 HEAD / origin/main | `51e607a67d2de54548b5694ad965ff1c7034deca` | 동일, `eb17ddc..51e607a`는 문서·증거만 변경 |
| W68 산출 MP4 SHA-256 | `85409e05397c4b47a0fd2364ad0deeb2386a75da848d1d7e838b6a5b84781bc0` (6,323,562B) | 동일 번들 binary로 생성 |

- 즉 이번 인수 번들은 W68이 검증한 바로 그 binary/index이며, 이후 커밋은 문서·증거뿐이다.

## 2. 항목별 판정 (개별 판정)

| # | 항목 | 판정 | 실측·증거 |
|---:|---|---|---|
| 1 | 패키징 배포본 실행 | **PASS** | `MONTACUT_SOAK_BUNDLE_ONLY=1`로 `dist/mac/Montacut.app`만 실행(서버 cwd 저장소 밖, `--dist-dir` 미사용). 실앱 18/18 PASS, 44,010ms, `build.bundleOnly=true`, `build.gitCommit=51e607a`, binary SHA `69c9f79c…` (`bundle-run/verification.json`, `bundle-walkthrough.log`) |
| 2 | Finder 열기 | **PASS** | `osascript Finder open` 무인자(LaunchServices cwd `/`): pid 87496 생성, `lsappinfo` Foreground, 서버 `127.0.0.1:53084`, `GET /api/bootstrap` HTTP 200, 기본 fixture 프로젝트 로드(rev0, clips 10, assets 16) (`finder-open.txt`) |
| 2b | Finder 드롭(이벤트 경로) | **PASS** | 패키지 번들 런타임(bundle binary + 번들 dist/web)에서 Finder 드롭 핸들러가 방출하는 동일 `montacut:external-drop` 이벤트: 자산 카드 5→6, bootstrap rev 0→1, 신규 `ast_drop_d67-drop-sample`, 상태 배너 "외부 파일 1개를 미디어 풀에 등록" (`drop-bridge.json`) |
| 2c | Finder 실제 마우스 드래그 | **PENDING** | 콘솔 잠금(`CGSSessionScreenIsLocked=Yes`), frontmost가 loginwindow/Chrome로 고정되어 CGEvent 클릭이 Finder에 전달되지 않음(선택 0건). Finder 창·대상 파일·Montacut 창은 존재 (`finder-drop-attempt.txt`) |
| 3 | 출력 MP4 디코딩·외부 재생 | **PASS** | 웨딩 141s MP4: 1920×1080 · 24/1fps · 3384f · 141.000s · H.264/AAC 48k stereo · 6,323,562B · SHA `85409e05…`; `ffmpeg -f null` 디코딩 PASS, `afplay` PASS, `ffplay` audio/video PASS (`mp4-decode-playback.txt`). 번들 단독 실행 산출 7.5s MP4도 동일 4종 PASS (`bundle-run/verification.json` finalMp4ExportAndExternalPlayer) |
| 4 | 저장 원자성(중단 시 손상 없음) | **PASS** | 번들 binary headless-server로 동일 store에 편집+`POST /api/project/save` 후 0~50ms 지연으로 **SIGKILL 16회**. 매 회 store JSON 전건 파싱, `op_log.jsonl` 전 라인 유효, CURRENT→snapshot 유효(clips 5), 재오픈 성공·rev 단조 증가(4→19, state_hash 유지). 잔여물은 `CURRENT.tmp`/격리 orphan/빈 gen 디렉터리뿐, 손상 0 (`atomicity-interrupt.json`). W68 저장 원자성도 `.tmp` 0·snapshot 28클립·전건 파싱 |
| 5 | 저장 후 재실행·재개 편집 상태 | **PASS** | 번들 단독 실행에서 JSON 저장→프로세스 재시작 2회: rev/stateHash/playhead/tracks/clips/markers/sequence/assets 전부 동일, 프리뷰 RGB diff 0, 렌더 MP4 SHA 동일(`03793745…`), 마커 16/17·9:16·정렬 48f·detach·multi-mouse 효과 복원 (`bundle-run/verification.json` resume1Compare/resume2Compare). 웨딩 재개(W68 동일 번들): 26슬롯·자막 10·마감/납품·S03 v2·S04 fallback 유지, state_hash/rev 동일 |
| 6 | 사장님 직접완주 | **PENDING** | 별도 상태(완료 처리 안 함) |
| 7 | 사장님/Finder 직접 확인 | **PENDING** | 별도 상태(완료 처리 안 함) |

## 3. 재현 명령

```bash
cd ~/montacut-publish
MONTACUT_SOAK_BUNDLE_ONLY=1 MONTACUT_WALKTHROUGH_OUT=$PWD/evidence/delivery-d67/bundle-run \
  node scripts/bundle-e2e-walkthrough.mjs
# Finder open
osascript -e 'tell application "Finder" to open POSIX file "'$PWD'/dist/mac/Montacut.app"'
# 웨딩 MP4 디코딩·외부 재생
ffmpeg -v error -i evidence/wedding-w68/run-1/output/wedding_w68_final.mp4 -f null -
afplay -t 1 evidence/wedding-w68/run-1/output/wedding_w68_final.mp4
```

## 4. 검수

- GPT 본검수(Luna·Sol, GLM/Z.AI 미사용, read-only): `gpt-review/luna-review.log`, `gpt-review/sol-review.log`, 브리프 `REVIEW-BRIEF.md`.
- 실 Neon 최종·사장님 시각/직접 확인은 PENDING 분리.

## 5. GPT 본검수 결과 (Luna·Sol, read-only, GLM/Z.AI 미사용)

| 검수자 | 판정 | 미해결 중요 | 요지 |
|---|---|---:|---|
| Luna `gpt-6-luna` | 조건부 PASS | 0건 | SHA 일치·번들 단독 18/18·MP4·SIGKILL 원자성·재개 모두 PASS. 실제 Finder 마우스 드래그·사장님 직접 확인 PENDING으로 전체 인수는 조건부 |
| Sol `gpt-6-sol` | 조건부 PASS | 0건 | 번들/HEAD/W68 SHA·MP4 규격·재생·싱크·원자성·재개 PASS. 남은 tmp/orphan은 격리·재오픈 성공으로 결함 아님. 사장님 직접완주·Finder 직접 확인·실제 마우스 드래그 3건 PENDING |

- 원문: `gpt-review/luna-review.log`, `gpt-review/sol-review.log` (`-last.txt` 최종 판정문).
- Sol 지적(증거 디렉터리 미추적)은 이 커밋으로 등록 완료.
