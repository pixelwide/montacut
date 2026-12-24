# 몬타컷 아스트라56 최신 main 실앱 완주·정렬·JSON 회귀 검수 브리프

- 검수 모델: GPT (`gpt-6-luna`, `gpt-6-sol`). GLM 미사용. 디자인 주도=Neon.
- 기준 main / 검사 SHA: `6955acbcda55197da8a382c0c1623e0fc821fc9a` (원격 pixelwide/montacut main 최신, 9b7eb7f 이후 a5c808e8 계열 화면비율·p65 반영분 36ad06b 포함)
- 제품 수정: `desktop/src/render_host.rs` 1파일. `export_audio_is_master_only` 추가로, 마스터 외 다른 클립(분리 오디오·임베디드 영상 오디오)이 출력 오디오에 섞일 때 `verify_render_pair`의 `master_pcm_max_abs_diff == 0` 오탐 실패를 방지. 마스터 단독 출력일 때는 기존 검사를 그대로 유지.
- 실앱 증거: `evidence/astra56-main-regression/verification.json` **18/18 PASS** (완주 핵심 17 + JSON 파일 열기 1), `verify.log`, 스크린샷 01~26, 최종 MP4 `astra56_final.mp4` (180×320, H.264/AAC, 24fps, 180f, 7.5s).
- 핵심 실측: 가져오기 자산 7→8·rev +1, 재생 PCM RMS>0, 30f 분할, 오디오 분리 중복 0, 사운드 정렬 오차 0f·출력 lag 0f, 비트 120 BPM·마커 16개(강박/약박)·마커 편집 수동 저장, 에너지 강도 0% vs 100% 컷 변화, 다중마우스 오버레이 4커서·효과 편집 반영, 화면비율 9:16 180×320 미리보기/출력, JSON 저장/재개 2회 모두 stateHash·rev·트랙·클립·마커·해상도·프리뷰 RGB·재렌더 SHA 일치, JSON 프로젝트 파일 열기 복원.
- 테스트: npm run check 0 errors, vitest 26 files/169 passed, node tests 6,793 passed, script tests 6,765 passed, desktop cargo 60 passed(--locked, protected hash 포함), engine workspace 다수 통과(장시간 htp_46cuts_readonly 제외; 실패 0).
- 민감정보 0건, 작성자 pixelwide, 게시본 dirty 2건 보존, 신규 기능 0건.

## 검수 질문
1. 최신 main 기준 실앱 완주 15/15와 JSON 2/2 복원, 기능 회귀(비트·마커·에너지·다중마우스·화면비율) 증거가 타당한가?
2. render_host.rs 최소 수정이 마스터 단독 검사를 유지하며 다중 오디오 출력의 오탐 실패만 제거하는가? 신규 회귀는 0건인가?
3. 미해결 중요/치명 지적이 0건이고 push 게이트를 통과할 수 있는가?
