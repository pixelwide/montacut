# 몬타컷 W71 Neon 최종 판정 차단 6건 GPT 독립 검수 브리프

- 검수 모델: GPT `gpt-6-luna`(실앱·회귀), `gpt-6-sol`(출력·인수). GLM·Z.AI 미사용, read-only.
- 대상 커밋: `4990440d25b3de9454564910254feac00ca1a28c` (`fix(wedding): keep VBR 2-pass 18M target and show subtitle preview`) + `ae8ed27`·`2c59fd4`, 선행 `e2e0586`·`3b45631`.
- 번들: `~/montacut-publish/dist/mac/Montacut.app`, binary SHA-256 `9fb0e9d43d698c3b314b61e71146e51d8a8c60cf72d95729a0389c4685443a05`, dist index SHA-256 `43908831940f67d424ceb5b6ef8408b9d183d920ba9615e913f9847392a6236c`.
- 작성자: pixelwide, 합성 샘플만(고객 자료 0건), 민감정보 0건.

## 검수 대상
- `evidence/wedding-w71/REPORT.md`, `run-1/verify.json` (47/47 PASS), `run-1/*.png` (수정 후 실앱 캡처), `run-1/output/subtitle-frames/*.png` (최종 MP4 자막 프레임 10개)
- `evidence/wedding-w71/gate/run-1.log`, `gate/desktop-tests.log` (156 passed/0 failed), `gate/node-tests.log` (7002/7002), `gate/vitest.log` (178/178)
- `evidence/wedding-w71/sensitive-scan.txt`, `neon-judgment.json`, `build-manifest.json`
- 수정 전 캡처: `evidence/wedding-w69/run-1/*.png`, `evidence/wedding-w69/run-1/output/subtitle-frames/sub-01-f240.png`
- 코드: `git show 3b45631`, `git show e2e0586`, `git show 2c59fd4`, `git show ae8ed27`, `git show 4990440`; 자막 세리프 래스터 증거 `evidence/neon-fix-a/**`
- 기존 W69 재사용: `evidence/wedding-w69/REPORT.md` (W69 34/34·저장/재개·링크 기준선), 변경 경로는 W71에서 재검증.

## 차단 6건과 해소 증거
1. 최종 MP4 검정 자막바+산세리프 → `desktop/src/server.rs` 타임라인 자막 스타일을 Noto Serif KR·background_alpha 0으로 고정, 공유 래스터라이저가 no-box/85% 하단/소프트섀도 처리. 최종 MP4 자막 10/10, crop 내 near-black 픽셀 0, bbox y 835~883(≤918), 세리프 폰트 ID Noto Serif KR.
2. 검수대기 컷 프리뷰 부재 → `WorkflowBoard.svelte` 컷 카드·슬롯 도크 16:9 프리뷰 및 확대 비교. C02/C02b 캡처 + DOM 체크.
3. 미통과 컷 타임라인 선배치 → `TimelineDom.svelte` 미통과 슬롯 클립을 해치+상태 배지로만 표시(필름스트립/웨이브폼 숨김). C03b 캡처 + DOM 체크(S03/S05 hatch, S02/S04 실클립).
4. `웨딩 M1` 오버레이 차폐·하단 공백·리본/게이트 불일치 → 보드 인플로우 배치(overlapPx 0, 타임라인 visible), 부트 시 wedding state 로드, 헤더 게이트 BLOCKED/READY와 출력 버튼 disabled 일치. N04/C05/C10 캡처.
5. 자막 미리보기 겹침·세이프존 이탈 → 미리보기 단일 자막(선택 우선), bottom 15%(safeBottomRatio 0.85), 투명 배경, 실제 번인과 동일 규칙. C08 캡처 + DOM/프레임 실측.
6. 그레이딩 오디오 타깃팅·출력 프리셋 불일치 → 오디오 선택 시 최근접 비디오 컷(clp_S01) 안내·적용, 모달 잠금 프리셋 18Mbps/320kbps/-14 LUFS 표시, 실제 W4 run_output 인코딩·리포트·라우드니스 표기 일치. C08/C10 캡처 + report/ffprobe 대조.

## 검수 질문
1. 차단 6건이 각각 실앱 캡처·최종 MP4 프레임·코드로 타당하게 해소됐는가?
2. W71 실앱 완주 47/47(가져오기→재생→편집→사운드 정렬→MP4 출력→저장/재개), 자막 10/10·싱크 0ms·재출력 SHA 동일·desktop 156/156이 충분한가?
3. 미해결 중요/치명 0건이며 push 가능 판정을 내려도 되는가?
4. 실 Neon 최종·사장님 직접/시각 확인 PENDING 분리를 유지했는가? (PASS/조건부/보완 필요, 지적, 미해결 중요 건수, push 가능 여부를 한국어로 간결히)
