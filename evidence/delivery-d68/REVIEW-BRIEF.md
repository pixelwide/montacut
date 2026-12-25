# 몬타컷 D68 게시본 실앱 완주 GPT 독립 검수 브리프

- 검수 모델: GPT `gpt-6-luna`(실앱·회귀), `gpt-6-sol`(출력·인수). GLM 본검수·Z.AI 미사용, read-only.
- 대상: `~/montacut-publish` HEAD `1893877a2103953781d556cfbbc0e2dbaa422846` = `origin/main` (최신 원격 안정본). W71 코드 커밋 `4990440d25b3de9454564910254feac00ca1a28c` 이후 `3d308e0`·`1893877`은 문서·증거만 변경.
- D68 빌드: `npm run build:web` → `cargo build --release --locked --offline --manifest-path desktop/Cargo.toml` → `node scripts/package-mac-bundle.mjs`.
  - 번들 binary SHA-256 `9fb0e9d43d698c3b314b61e71146e51d8a8c60cf72d95729a0389c4685443a05` (W71 번들과 동일, 최신 HEAD에서 재빌드)
  - 번들 dist index SHA-256 `43908831940f67d424ceb5b6ef8408b9d183d920ba9615e913f9847392a6236c`
- 작성자: pixelwide / 합성 샘플만(고객 자료 0건) / 민감정보 0건.
- 구분: D68은 최신 원격 main SHA 배포본의 **가져오기→재생→편집→사운드 정렬→MP4 출력→저장/종료/재실행 복원** 단계별 실앱 완주 증거다. W71 검증(47/47·자막 10/10 등)과 W68(28/28·기본 23/23)은 기존 증거로 재사용하고 재실행하지 않았다.

## 검수 대상 산출물
- `evidence/delivery-d68/REPORT.md`, `summary.json`, `build-manifest.json`, `sensitive-scan.txt`
- `evidence/delivery-d68/bundle-run/verification.json` (**18/18 PASS**, `bundleOnly=true`, 최신 main SHA 빌드 번들 단독 실행)
- `evidence/delivery-d68/bundle-run/*.png` (실앱 단계 캡처), `bundle-walkthrough.log`, `bundle-walkthrough.exit`
- `evidence/delivery-d68/finder-drop.json`, `finder-drop.png` (패키지 번들 런타임 Finder 드롭 이벤트 경로)
- `evidence/delivery-d68/finder-open.txt` (Finder 무인자 열기·bootstrap HTTP 200·종료)
- `evidence/delivery-d68/build/*` (web 빌드·release 빌드·패키징 로그/exit 0)
- 재사용 기준선: `evidence/wedding-w71/REPORT.md`·`run-1/verify.json`·`run-1/output/wedding_w4_output_report.json`·`run-1/output/subtitle-frames/*.png` (47/47, 자막 10/10, 재출력 2회, 싱크 0ms), `evidence/wedding-w68/REPORT.md`·`run-1/verify.json` (28/28, 기본 23/23), `evidence/delivery-d67/REPORT.md` (141s MP4 외부 재생).

## 단계별 요지
1. 빌드-원격 SHA 일치: HEAD=origin/main=`1893877a…`, 빌드/패키징 exit 0, manifest binary/index SHA가 실측·W71과 일치.
2. Finder 드롭 가져오기: 번들 런타임 external-drop 이벤트로 자산 5→6, rev 0→1, 신규 `ast_drop_d68-drop-sample`, 배너 "외부 파일 1개를 미디어 풀에 등록" PASS.
3. 재생: `running=true`, `coreaudio_hardware`, `pcm_rms=0.160517`, `pcm_peak=0.99`, `output_rms=0.142123` PASS.
4. 편집: 30f 분할, detach/undo/redo(중복 재생 0), 비트 마커 16개(강박 4/약박 12) 편집, 멀티마우스 4커서·효과 적용, 9:16(180×320) 전환 PASS.
5. 사운드 정렬: 60→48f, `alignErrorFrames=0`, unplaced 0, 출력 동기 3창 모두 lag 0ms/lagFrames 0/corr 1 PASS.
6. MP4 출력·외부 재생: 번들 단독 실앱 출력 180×320·24fps·180f·7.5s H.264/AAC 48k stereo, 163,859B, SHA `03793745…`, ffmpeg decode·afplay·ffplay audio/video 모두 PASS.
7. 저장/종료/재실행 복원: 저장 2회(gen 3/5, `.tmp` 없음·JSON 파싱), 프로세스 종료 후 신규 프로세스 재개 2회 — rev/stateHash/playhead/tracks/clips/markers/sequence/assets 동일, 프리뷰 RGB diff 0, 렌더 SHA 동일, 9:16·정렬 48f·detach·수동 마커 복원 PASS. JSON 프로젝트 파일 열기 복원 PASS.
8. 최신 수치(재사용): W71 47/47, 자막 10/10·가독성(near-black 0px·bbox y 835~883·Noto Serif KR), 재출력 2회 58,255/52,887ms SHA 동일, 싱크 0ms(5창), W68 28/28·기본 23/23.
9. 사장님 직접 완주는 별도 PENDING 유지(자동화로 대체하지 않음).

## 검수 질문
1. 최신 원격 main SHA 빌드와 번들/바이너리/인덱스 SHA 일치 및 단독 실행 18/18이 D68 게시본 실행 판정으로 타당한가?
2. Finder 드롭 가져오기·재생·편집·사운드 정렬·MP4 외부 재생·저장/종료/재실행 복원 단계별 증거가 충분한가?
3. 자막 10/10·가독성·반복 출력 2회·싱크 ms·23/23·28/28 최신 수치 기록이 기존 W71/W68 증거 재사용으로 타당하며, W71 검증과 D68을 구분했는가?
4. 미해결 중요/치명 0건·미게시 0건으로 push 가능 판정을 내려도 되며, 사장님 직접 완주 PENDING을 유지했는가? (PASS/조건부/보완 필요, 지적, 미해결 중요 건수, push 가능 여부를 한국어로 간결히)
