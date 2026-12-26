# 몬타컷 W72 Neon 재판정 반려 B1~B5 수정 GPT 독립 검수 브리프

- 검수 모델: GPT `gpt-6-luna`(실앱·회귀), `gpt-6-sol`(출력·인수). GLM·Z.AI 미사용, read-only.
- 작업 위치: `~/montacut-publish` / 증거 `evidence/wedding-w72/**`
- 기준: 최신 게시본 `c59bf62`(L67 통합) 위 W72 수정. 작성자 pixelwide.
- 번들: `dist/mac/Montacut.app`, binary SHA-256 `0e8e284d4d6d532f3e5aa0420b13de8a1b42a5b6ce8957e75027d25759bd6f8a`, dist index SHA-256 `2e5718b92881ce7e8b4b0c3c241e5c06fc60791265fe245bb3f415fa023779b3`.
- 미디어: 실사 MV 클립 복사본(`~/cb-work/mv-real-walkthrough-20261226/media/scene01.mp4`, `scene02.mp4`) 2종을 26슬롯에 분할 사용. 실제 커플/고객 자료 0건. 합성 오디오/정렬 fixture 사용.
- 민감정보: 고객 개인정보 0건, `sensitive-scan.txt` hits=0.

## 검수 대상
- `evidence/wedding-w72/REPORT.md`, `run-1/verify.json` (51/51 PASS), `before/verify.json` (수정 전 실앱 캡처)
- `run-1/R01..R10*.png`, `C02b`, `C05*`, `R07b` (실사 MV 클립 실앱 캡처 1920×1080)
- `before/C02b`, `before/C05`, `before/R05..R07b` (동일 하네스·동일 프로젝트·동일 화면 크기 수정 전 캡처)
- `run-1/output/subtitle-frames/*.png` (최종 MP4 자막 8/8), `run-1/output/monitor-frames/*.png` (동일 타임코드 모니터 vs MP4)
- `run-1/frames/monitor-color-mix70.png`, `monitor-bw-mix100.png`, `output/wedding_w4_output_report.json`
- `gate/check.log`, `gate/vitest.log` (180/180), `gate/node-tests.log` (7002/7002), `gate/desktop-tests.log` (156/156), `gate/run-1.log`, `gate/before-capture.log`
- 코드 diff: `git diff c59bf62 -- src desktop engine` (B1 WorkflowBoard, B2/B3 TimelineDom, B3/B4/B5 EditorShell/InspectorPanel/WeddingBoard, B4/W4 modules, Rust subtitle count/precheck, grain seed).

## B1~B5 해소 요약
- B1: 확대 프리뷰를 카드 내 중복 삽입 대신 720×444 고정 라이트박스로 분리, 실제 컷 `/media/generated/S02_v1.mp4` 재생, 카드 통과/수정 버튼 rect 온전. 스틸 카드 S01(video thumb)·폴백 S04(`/media/stills/fallback_04.jpg` img) 카드/도크 썸네일 표시.
- B2: 필름스트립 thumb URL에 project revision 포함 + 오류 1회 재시도. clp_S03 v2 11/11 이미지 로드(naturalWidth>0), 0/11 broken → 11/11.
- B3: 타임라인 viewport overflow/보드 높이 조정으로 상태바-배경음 트랙 겹침 41px→0px. 헤더 게이트와 인스펙터 게이트를 wedding W4 precheck 단일 진실로 통일(BLOCKED→PASS 일치). Brief=룩북, Slate=컷 보드, Edit=W3+스켈레톤, Deliver=W4+스켈레톤만 표시.
- B4: WeddingBoard 자막 미리보기 중앙 정렬·Noto Serif KR 웹폰트 번들·15% 세이프존(85% bottom) 적용. 모니터 15% 가이드 titleSafe 0.70 연동(불필요 93/90% 레이어 제거). 자막 카운터를 실제 타임라인 번인 개수 기준으로 변경(10개=10회 앰버/게이트 차단, 8개=8회 PASS). 동일 타임코드 모니터 vs MP4 자막 bbox center 959/959 일치.
- B5: 그레이딩 변경 시 이미 적용된 클립에 자동 재적용(모니터 반영), 미적용 시 `출력 반영 대기` 표시. 흑백 Mix100 모니터 diff(color 대비) 10.96, 모니터 vs MP4 diff 8.09 < color vs MP4 16.19. 그레이딩/노이즈 필터 seed 고정.

## 검수 질문
1. B1~B5가 각각 동일 프로젝트·동일 시점 수정 전/후 실앱 캡처와 코드로 타당하게 해소됐는가?
2. 실앱 완주 51/51(가져오기→재생→편집→사운드 정렬→MP4 출력→저장/재개), 자막 8/8·싱크 0ms·desktop 156·node 7002·vitest 180이 충분한가?
3. 미해결 중요/치명 0건이며 push 가능 판정을 내려도 되는가?
4. 실 Neon 최종·사장님 직접/시각 승인·웨딩 최종 인수 0/15·상용 보류 PENDING 분리를 유지했는가? (PASS/조건부/보완 필요, 지적, 미해결 중요 건수, push 가능 여부를 한국어로 간결히)
