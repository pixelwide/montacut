# 몬타컷 아스트라55 화면비율 실앱 연결·p65 계약 검수 브리프

- 검수 모델: GPT (`gpt-6-luna`, `gpt-6-sol`). GLM 미사용. 디자인 주도=Neon.
- 기준 main / 검사 SHA: `9b7eb7f0f594db034a1eae978e4f3b101c24d95d` (원격 pixelwide/montacut main 최신, 7d2f77d 이후 전진)
- 작업 위치: `~/cb-work/monta-astra55-aspect-p65/repo` (브랜치 `feat/monta-astra55-aspect-p65`)
- 실행 빌드: `~/cb-work/monta-astra55-aspect-p65/desktop-target/debug/montacut_desktop`; 웹 빌드 `dist/web/index.html`
- 전제 확인: Santa 통합 기록 파일(`~/workspace/goals/montacut-ai/hidden_files/santa-integration-20261224.md`)과 고아 `aspect_host.rs`는 맥2에 부재하여 git 이력(`2c93081`, `a7d5c71`)으로 재확인. 실행 중/대기 단위(a8746648/d0d3509a/22b0708d)는 로컬 git 객체에 없음. FFT 분석 엔진은 재사용(변경 0).
- 구현 요약:
  1. 화면비율 팝업(`monta-aspect-ratio-icon-popup-ui-prep.mjs`)을 실제 편집 화면 ViewerPanel 트리거+팝업으로 연결. 항목 선택 시 `ManualCommand::SetSequenceFormat { width, height, aspect_ratio }`로 프로젝트 시퀀스 캔버스를 원자 커밋(undo/redo·저장·재개·state_hash 포함).
  2. 미리보기는 프로젝트 시퀀스 해상도로 렌더되고, ExportModal은 프로젝트 비율·해상도를 기본값으로 6개 프리셋(16:9/9:16/1:1/4:5/21:9/2.39:1)을 제공하며 MP4 export_settings에 반영.
  3. p65 공통 배치 명령 최소 계약(`p65-batch-command-contract.mjs`): 배치 영역·소스·시간구간·크롭·레이어 순서·저장/복원·API/MCP 호출 봉투·transport/payload 오류 분리 + 호출 테스트.
- 실앱 증거: `evidence/aspect-p65/verify.json` 10/10 PASS, 스크린샷 `before-01-editor.png`, `before-02-aspect-popup.png`, `after-01-editor-9-16.png`, `after-02-export-modal-9-16.png`, `after-03-export-result.png`
  - 16:9 640×360 → 팝업 9:16 선택 → 프로젝트 360×640/9:16, 미리보기 PNG 360×640 및 UI active img ratio 360/640, 21:9 미리보기 640×274 일치.
  - 저장→재개 후 360×640/9:16 유지, state_hash 동일.
  - UI ExportModal 요약 `MP4 · 360×640`·aspect=9:16, 실제 출력 MP4 ffprobe 360×640.
- 테스트: `npm run check` 0 errors, vitest 26 files/169 passed, node tests 6,793 passed, 신규 테스트 5건 + 경계 16384·임의/홀수 프로젝트 해상도 보존·output-format 상한 통일, Rust `sequence_format` 4 passed, desktop 관련 59+1 passed(protected hash 포함), engine core/관련 다수 통과(장시간 property/htp 제외).
- 홀수 프로젝트 해상도는 로드 시 `Session::normalize_sequence_canvas_even`으로 짝수 캔버스(1001×563→1002×564)로 정규화되어 프로젝트·미리보기·팝업·출력이 일치한다. p65는 계약 검증까지 완료, 서버/MCP 실행 어댑터 연결은 후속. 화면 분할은 백로그만(P1 p65 선행, 2분할 0ce52480 P2최상위 hold·첫 인수검사 124초, PIP P2, 3분할 P3, 부분산출물 병합 금지).

## 검수 질문

1. 화면비율 팝업이 실제 편집 화면에 연결되어 선택 비율이 프로젝트·미리보기·저장/재개·MP4 출력 해상도에 일관되게 반영되는가?
2. 미리보기/저장·재개/MP4 실앱 증거와 테스트가 타당하며 신규 회귀가 0건인가?
3. p65 배치 명령 스키마·호출 테스트가 최소 계약(영역·소스·시간구간·크롭·레이어 순서·저장/복원·실패 원인 분리)을 충족하는가?
4. 미해결 중요/치명 지적이 0건인가? 게이트 통과 가능한가?
5. 화면 분할 백로그·hold 유지·민감정보 0건·작성자 pixelwide 조건이 정확한가?
