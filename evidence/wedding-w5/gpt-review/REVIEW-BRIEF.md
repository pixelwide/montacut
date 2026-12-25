# 몬타컷 웨딩 W5 실앱 완주 검증·GPT 검수 브리프

- 검수 모델: GPT (`gpt-6-luna` 실행 검증, `gpt-6-sol` 독립 판정). GLM 인계 금지.
- 작업 위치: `~/montacut-publish` (main, HEAD `2d263c5a73caf49636a1a133bcac4b96da179ef1`; 검증 대상 코드 커밋 `534ef15343bf9d986d2c17bd5dd4445768bc5e29` + `48c7141b0a7a244d532cd158d7df40869e07135e`, 부모 main `44170c76ea3ded482bc95bb7dd0b9d968d4701e7`)
- 산출물:
  - 실앱 완주 하네스/증거: `evidence/wedding-w5/verify.mjs`, `verify.json` (**17/17 PASS**, `pageErrors=0`)
  - 캡처 C01~C10: `evidence/wedding-w5/C01-*.png` ~ `C10-*.png` (실앱 1920×1080, 더미 박스 금지)
  - 합성 웨딩 샘플 매니페스트: `evidence/wedding-w5/wedding-sample-manifest.json` (실제 고객 자료 0건, 부드러운 그라디언트 합성 미디어 24개+카드 2+오디오 1, drawbox 사각형 없음)
  - 출력 MP4: `evidence/wedding-w5/output/wedding_w5_final.mp4` (1920×1080, 24fps, 3384f, 141.000s, H.264/AAC, SHA `de107d33e4e33c1ac766c4c0f2e5d74dd447ba8f51a457bb8aa1734e39ce8019`, 6196022 bytes)
  - Neon 판정 목록/재판정 패키지: `evidence/wedding-w5/neon-judgment-list.json`, `evidence/wedding-w5/neon-rejudgment/{README.md,spec-comparison.json,captures/}`
  - 사전검증(동일 번들 3회): `evidence/wedding-w5/preverify.json`, `evidence/wedding-w5/prerun*/report.json`
- 선행 W5 범위:
  1. 합성 웨딩 샘플로 수집→생성 모의 인계→검수(통과/재생성/폴백 각 1건 이상)→타임라인 인계→수정 루프 1회→마감→출력→외부 재생.
  2. C01~C10 1920×1080 실앱 캡처, Neon 판정 목록·재판정 패키지.
  3. 실패·플레이키는 PASS로 기록하지 않음(초기 soak run-3 `redo align` timeout을 FLAKY로 기록, 현재 번들 3/3 PASS와 분리).
- 수정 요약(W5에서 발견한 실결함 2건):
  1. `desktop/src/decoder.rs` (커밋 `534ef15`): ffmpeg 8에서 `-ss 0.000000`을 `-i` 앞에 두면 정지 이미지(JPG) 디코드가 0바이트로 실패하여 `compare_preview_vs_output_cuts`가 HTTP 500을 내던 문제. `seek_sec > 0`일 때만 `-ss`를 붙이도록 수정. W5 합성 웨딩 샘플(사진 16장 포함) 출력 UI `success`, `cut_boundary:pass`로 검증.
  2. `src/components/editor/ViewerPanel.svelte` (커밋 `48c7141`): 캔버스 크기 동기화 `$effect`가 스스로 읽고 쓰는 `visCanvasTick`으로 무한 재실행(`effect_update_depth_exceeded` 1,757회)되던 문제. `untrack`으로 tick 갱신을 감싸 수정, W5 실앱 `pageErrors=0` 검증.
- 사전검증 실측(현재 번들 binary SHA `bf8edb98…`, dist index SHA `0a9acedf…`, 검증 대상 코드 커밋 `534ef15`+`48c7141`):
  - 18/18: 3/3 회 PASS (각 18/18, 44.2s/43.6s/43.8s)
  - 다중마우스: 3/3 회 PASS (cursors 4, actionNodes 7, cleared true, rev 10→11)
  - 패키징/저장재개: 3/3 회 PASS, JSON save/resume cycle 6/6, project JSON open PASS, bundle-only launch
  - MP4 실물: 3회 모두 SHA `03793745…`, 163,859 bytes, 180×320 24fps 180f 7.5s H.264/AAC, decode/afplay/ffplay PASS
  - 싱크 최대오차: 0.0 ms (8kHz PCM 3윈도우 lagSamples 0), align errorFrames 0
  - 초기 번들(`ada67cb…`) 첫 soak run-3은 FLAKY(redo align timeout)로 기록 보존, 동일 번들 재실행 3/3 PASS 및 최종 번들 3/3 PASS 분리.
- W3/W4 반영 후 변경 영향 재검증·최종 인수는 아직 남음(W4는 현재 main에 없음). Neon 최종판정·사장님 직접완주는 PENDING으로 분리, 대리 합격 금지.
- hidden files(`~/workspace/.../neon-verdict.txt`, `REQUIREMENTS.md`, `SPEC-mood-lut.md`)는 맥2에 부재하여 지시서 본문과 W2/W3 문서로 대조.

## 검수 질문
1. W5 실앱 완주 17/17 체크와 C01~C10 캡처가 지시서 요구(수집→생성 모의 인계→검수 통과/재생성/폴백→타임라인 인계→수정 루프→마감→출력→외부 재생)를 실제로 충족하는가?
2. 합성 웨딩 샘플이 실제 고객 자료·더미 박스 없이 1920×1080 실앱 화면과 1920×1080 141s MP4로 연결되었는가?
3. `desktop/src/decoder.rs` 이미지 frame-0 수정과 `ViewerPanel.svelte` effect self-loop 수정이 타당하며 회귀 위험이 낮은가?
4. 사전검증 3회·FLAKY 기록·PENDING 분리(Neon/사장님/W3·W4 후 재검증)가 과장 없이 정확한가?
5. 미해결 중요/치명 지적이 0건인가? 게이트 통과 가능한가?
