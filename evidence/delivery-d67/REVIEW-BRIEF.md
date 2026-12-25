# 몬타컷 D67 배포본 인수 GPT 독립 검수 브리프

- 검수 모델: GPT `gpt-6-luna`(배포본 실행·재개 검증), `gpt-6-sol`(인수 정합성·상용 인수 판정). GLM 본검수 금지(Z.AI 미사용), read-only 검수.
- 검사 대상: `~/montacut-publish` HEAD `51e607a67d2de54548b5694ad965ff1c7034deca`(= origin/main), 번들 `dist/mac/Montacut.app`, 증거 `evidence/delivery-d67/**` 및 재사용한 `evidence/wedding-w68/run-1/**`.
- 작성자: pixelwide. 고객 개인정보·실제 웨딩 자료 0건(합성 샘플만). `Cargo.lock` clean, 미추적 이전 산출 3건은 커밋 제외.
- 번들 SHA: binary `69c9f79c7012ee53347ace2997e9597b1ef6f246a431671946cc44aae739ce5f`, dist index `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37` — `dist/mac/Montacut.app.manifest.json`과 일치, W68 run-1/run-2의 binary/index SHA와도 일치(런타임 커밋 f8fe07a+79f9b6f+eb17ddc, 이후 51e607a는 문서·증거만).

## 검수 대상 산출물

- `evidence/delivery-d67/REPORT.md`, `summary.json`
- `evidence/delivery-d67/bundle-run/verification.json`, `bundle-walkthrough.log`
- `evidence/delivery-d67/finder-open.txt`, `finder-drop-attempt.txt`, `drop-bridge.json`
- `evidence/delivery-d67/mp4-decode-playback.txt`
- `evidence/delivery-d67/atomicity-interrupt.json`
- `evidence/wedding-w68/run-1/output/wedding_w68_final.mp4` (SHA `85409e05…`, 6,323,562B), `evidence/wedding-w68/run-1/verify.json`

## 요약

- 패키징 배포본 단독 실행(`MONTACUT_SOAK_BUNDLE_ONLY=1`): 18/18 PASS, 44,010ms, cwd 저장소 밖, `--dist-dir` 미사용, `build.gitCommit=51e607a`.
- Finder 열기: `osascript Finder open` 무인자 실행 성공(pid, Foreground, bootstrap HTTP 200, 기본 fixture 로드). Finder 드롭 이벤트 경로는 번들 런타임에서 자산 +1·rev 0→1 PASS. 실제 마우스 드래그는 콘솔 잠금으로 PENDING.
- 출력 MP4: 1920×1080·24/1fps·3384f·141.000s·H.264/AAC 48k stereo·6,323,562B, ffmpeg decode/afplay/ffplay audio+video PASS, 싱크 최대오차 0.0ms·lagFrames 0.
- 저장 원자성: 번들 binary로 저장 중 SIGKILL 16회 — store JSON/op_log/snapshot 전건 유효, 재오픈 rev 4→19 단조 증가, 손상 0. 잔여는 tmp/orphan뿐.
- 저장 후 재실행·재개: 재시작 2회에서 rev/stateHash/playhead/tracks/clips/markers/sequence/assets 동일, 프리뷰 RGB diff 0, 렌더 MP4 SHA 동일. 웨딩 재개 상태(26슬롯·자막 10·마감/납품)도 동일.
- 사장님 직접완주·사장님/Finder 직접 확인은 PENDING 분리.

## 검수 질문

1. 번들/커밋 SHA 일치(manifest·W68·HEAD)와 배포본 단독 실행 18/18 PASS가 D67 배포본 실행 판정으로 타당한가?
2. Finder 열기 PASS, 드롭 이벤트 경로 PASS, 실제 마우스 드래그 PENDING(콘솔 잠금) 구분이 타당한가?
3. MP4 규격·디코딩·외부 재생(afplay/ffplay) PASS와 싱크 0.0ms가 출력 인수 판정으로 충분한가?
4. SIGKILL 16회 저장 원자성(JSON/op_log/snapshot 유효, 재오픈 rev 단조, 손상 0)이 중단 시 손상 없음 입증으로 타당한가? 잔여 tmp/orphan을 결함으로 봐야 하는가?
5. 재시작·재개 편집 상태 대조(2회, 전 필드 동일·프리뷰 RGB diff 0·렌더 SHA 동일)와 웨딩 재개 유지가 타당한가?
6. 미해결 중요/치명 지적 건수와 인수 게이트 통과 가능 여부(PASS/조건부/보완 필요)를 한국어로 간결히.
