# 몬타컷 A167 A1 Aspect Profile 귀속·A2 해제 판정 GPT 독립 검수 브리프

- 검수 모델: GPT `gpt-6-luna`(실앱·회귀), `gpt-6-sol`(귀속·판정·출력). GLM 본검수 금지(Z.AI 미사용), read-only.
- 대상: HEAD `7aeff81f6d5ca5b7cbb23ab89b451e98a9e13b27` = origin/main, 제품 소스 변경 0(증거·문서만 추가 예정).
- 번들: `~/montacut-publish/dist/mac/Montacut.app`, binary SHA-256 `d53a6a93cdc04a49b7b4d92e9b20f4512361a3e5520c31a4e771374f83263b8f`, dist index `2d0127cd5e6254f864fa464e48f9e2a6f45e9c7483fb91c638d13e8e5fc1c559`.
- 작성자: pixelwide, 합성 fixture만 사용, 비밀·개인정보 0.
- 검수 대상: `~/cb-work/monta-astra67-a1-attribution/REPORT.md`, `evidence/attribution.json`, `evidence/ratio-realapp/verification.json`, `evidence/baseline-walkthrough/verification.json`, `evidence/regression/regression-summary.json`(+logs), `evidence/i18n-status/i18n-status.json`, `evidence/a2-release-decision.json`, `evidence/sensitive-scan.txt`, 그리고 저장소 소스·git 이력.

## 요약
- A1a(화면비 팝업→시퀀스 저장·미리보기·출력)는 `2c93081`/`a7d5c71`/`36ad06b`/`146dcc2`로 main 연결, 실앱 6비율(16:9/9:16/1:1/4:5/21:9/2.39:1) PASS, 1:1·4:5 실제 MP4 출력 PASS, 4:5 저장·재시작 재개 PASS.
- A1b(`monta-project-canvas-resize-reframe-ui-prep.mjs`, `3941047`)는 순수 모듈·테스트·문서만 있고 컴포넌트 import 0건(UI/저장/출력 미연결). A1a 모듈의 fit/fill/clipSelections/runAspectRecipe도 UI 미연결.
- 기존 편집 회귀: 번들 단독 실앱 18/18 PASS(45,482ms), `npm test` Vitest 178/178 + Node 6,999/6,999, `npm run check` 오류 0, A1 관련 단위 31/31.
- A2(`0d3a8e79`) 판정: **해제 불가(hold 유지)** — A1b 미연결 + `0d3a8e79`가 로컬·원격 git 객체 아님(`git cat-file -t` 실패, `ls-remote` 3개 브랜치, `fsck` 없음).
- 다국어: 앱 내부 언어는 ko/en 부분 구현(첫 실행 선택·토글·저장·English 출력 모달 PASS, 화면비 팝업은 English에서도 한국어 고정), 스토어 리스팅은 미준비(`release.yaml` 없음, 리스팅 산출물 없음).

## 검수 질문
1. A1a/A1b 귀속(커밋·파일·적용 범위)이 git 이력·소스와 일치하는가? A1b 미연결 판단이 타당한가?
2. 비율별 실앱 증거(6비율, 1:1·4:5 실제 출력, 4:5 저장/재개)가 주장과 일치하며 A1a 실앱 근거로 충분한가?
3. 기존 편집 회귀(18/18, 178/178, 6,999/6,999, check 0, 31/31)가 타당한가?
4. A2 해제 불가(hold) 판정과 미충족 조건이 근거에 맞는가? `0d3a8e79` 부재 확인이 맞는가?
5. 앱 내부 언어와 스토어 리스팅 상태 분리 기록이 사실과 맞는가?
6. 미해결 중요/치명 결함이 0건이며 커밋·push 가능한가? (판정, 지적, 미해결 중요 건수, 통과 가능 여부를 한국어로 간결히)
