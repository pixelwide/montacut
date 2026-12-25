# 몬타컷 W68 웨딩 자막 번인 수정 GPT 독립 검수 브리프

- 검수 모델: GPT `gpt-6-luna` 실행 검증, `gpt-6-sol` 독립 판정. GLM 본검수 금지(Z.AI 미사용), read-only 검수.
- 검사 대상: `~/montacut-publish` 기준 main `a61b582` + 커밋 `f8fe07a`, `79f9b6f`, `eb17ddc`, `2086db4` (`desktop/src/server.rs`, `engine/crates/montacut-media/src/subtitle_png.rs`, `desktop/src/u12_harness.rs`, `docs/modules/montacut-wedding-w3.md`) + 증거 `evidence/wedding-w68/**`.
- 작성자: pixelwide. 고객 개인정보·실제 웨딩 자료 0건(합성 샘플만 사용). 민감정보 제한 패턴 스캔 0건(`sensitive-scan.txt`).
- 번들: `~/montacut-publish/dist/mac/Montacut.app`, binary SHA-256 `69c9f79c7012ee53347ace2997e9597b1ef6f246a431671946cc44aae739ce5f`, dist index SHA-256 `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37`. run-1/run-2 모두 `build.gitCommit=eb17ddcf307a676a6b5eb10e67ba43c8bcceecc2`(런타임 커밋 f8fe07a+79f9b6f+eb17ddc, 이후 2086db4는 문서), `build.sourceBinding`은 해당 런타임 커밋에서 바이너리 재빌드·재패키징(웹 런타임은 14631a0 그대로)으로 기록됨.

## 검수 대상 산출물

- `evidence/wedding-w68/REPORT.md`
- `evidence/wedding-w68/verify.mjs`, `compare.mjs`
- `evidence/wedding-w68/run-1/verify.json`, `run-1/comparison-snapshot.json`, `run-1/output/wedding_w68_final.mp4`, `run-1/output/wedding_w68_reexport2.mp4`, `run-1/output/subtitle-frames/sub-*.png`
- `evidence/wedding-w68/run-2/verify.json`, `run-2/comparison-snapshot.json`, `run-2/output/wedding_w68_final.mp4`, `run-2/output/wedding_w68_reexport2.mp4`, `run-2/output/subtitle-frames/sub-*.png`
- `evidence/wedding-w68/compare-result.json`
- `evidence/wedding-w68/gate/*.log`, `sensitive-scan.txt`, `neon-judgment.json`

## 요약

- 원인: 웨딩 자막 10개가 `wedding_state`에만 저장되고 `project.timeline.subtitles`로 투영되지 않아 렌더 필터 체인에 자막이 0개였다. 재출력 900s 타임아웃은 렌더 속도가 아니라 기본 폰트 `AppleSDGothicNeo`를 CoreText 이름 조회 시 Helvetica로 잘못 해석해 한글 글리프 누락 → Pre-Render Gate HTTP 409(224ms) 차단 후 완료를 기다린 진행 정체였다(W67 `run-1/verify.json` 원로그).
- 수정: 웨딩 자막 action 및 `/api/wedding/state` 로드 시 타임라인 자막 트랙으로 동기화(단일 자막은 슬롯 구간, 같은 슬롯 다중 자막은 슬롯 시작 앵커+4초 표시+0.5초 간격으로 후속 구간 순차 배치 — 문서에 정책 명시), CoreText는 해석된 폰트 파일을 직접 로드. u12 보호 파일 기준선의 stale package.json 해시 갱신.
- 실앱 2회 반복: run-1/run-2 각 **28/28 PASS**, pageErrors 0, 입력 동일, 편집 결정·저장 상태·해시 불일치 0건, 최종 MP4 바이트 동일 SHA-256 `85409e05397c4b47a0fd2364ad0deeb2386a75da848d1d7e838b6a5b84781bc0` (6,323,562B).
- 자막 번인: 실제 웨딩 문안 10개, 출력 MP4 디코딩 프레임에서 10/10 구간(각 4.0초, 0.5초 간격)의 시작·중간·끝-1 흰색 텍스트 픽셀·세이프 영역·잘림 없음·10개 고유 마스크 해시 확인, 첫 자막 직전/마지막 이후 픽셀 0. 프레임 PNG 10장 보존.
- 재출력: 1차 116,253ms/116,492ms, 연속 2차 116,301ms/116,790ms, 타임아웃 0. 싱크 최대오차 0.0ms·lagFrames 0, 사운드 정렬 0f, 저장 원자성·재개 유지.
- 테스트: npm check 0 err, npm test 178/6,997 pass, engine workspace 전체 PASS, desktop **109 pass/0 fail**.

## 검수 질문

1. 자막 10개 누락 원인(웨딩 상태→타임라인 미투영)과 900s 타임아웃 원인(폰트 이름 조회로 한글 글리프 누락→Pre-Render Gate 409 정체) 확정이 W67/W68 원로그로 타당한가?
2. `desktop/src/server.rs`의 타임라인 투영(단일 슬롯 구간·다중 자막 4초+0.5초 가독 배치·action/state 로드 동기화)과 `subtitle_png.rs`의 폰트 파일 직접 로드 수정이 최소 수정이며 문서·동작이 일치하는가?
3. 출력 MP4 디코딩 프레임 10/10 실측(실제 웨딩 문안, 각 4.0초 구간의 시작/중간/끝-1, 흰색 픽셀, 세이프 영역, 고유 마스크 해시, 전후 경계 0)이 자막 번인 표시·타이밍·잘림·스타일·가독성을 입증하는가?
4. 연속 2회 재출력 성공·타임아웃 0·소요시간과 run-1/run-2 동일 입력 비교(차이 0건, MP4 바이트 동일)가 재현성과 타임아웃 해소를 입증하는가?
5. 싱크 0.0ms·정렬 0f·저장 원자성·재개·실앱 23/23 유지·pageErrors 0·desktop 109/109 통과가 회귀 없이 확인됐는가?
6. 미해결 중요/치명 지적이 0건이며 상용 인수 게이트 통과 가능한가? (PASS/조건부/보완 필요, 지적, 미해결 중요 건수, 통과 가능 여부를 한국어로 간결히)
