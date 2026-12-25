# 몬타컷 L67 다국어 출시 준비 GPT 독립 검수 브리프

- 검수: `gpt-6-luna`, `gpt-6-sol` (read-only, GLM/Z.AI 미사용)
- 대상: `~/montacut-publish` 변경분 + `evidence/astra72-l67/**`
- 증거: `REPORT.md`, `verification.json`, 스크린샷 23장, `test-results.log`, `docs/store-listing.json`, `src/lib/i18n.ts` 및 관련 컴포넌트
- 작성자: pixelwide / 고객 개인정보 0건(합성 fixture만)

## 검수 질문

1. 앱 내부: 첫 실행 언어 선택(ko/en/ja), 기기 언어 감지(ko/en/ja), 토글 3개 언어 전환, reload 유지가 증거(`verification.json`)로 타당한가?
2. 핵심 화면(시작 `/reference`, 편집 도구모음·리본·상태바, 출력, 설정 3종, 단축키 도움말)에서 en/ja 미번역 한글·깨진 문자열·잘림·오버플로가 없다는 판정이 증거(`summary.scopes`)와 일치하는가?
3. 남은 편집 보조 패널 미번역(MediaBin·Inspector·Timeline·Viewer·후보검토·사람확인·보드·열기 대화상자 등)을 출시 차단으로 분리한 것이 타당한가?
4. 스토어/배포 리스팅: `docs/store-listing.json`의 ko/en/ja 제목·짧은 설명·전체 설명·릴리스 노트가 실제 지원 범위와 일치하는가? `release.yaml`/콘솔 미연결 PENDING 분리가 타당한가?
5. 전수 테스트(vitest 180, node 7002, check 0 errors, build PASS)와 최소 수정 원칙(신규 모듈 없음)이 충족됐는가?
6. 미해결 중요/치명 건수와 인수 게이트 통과 가능 여부(PASS/조건부/보완 필요)를 한국어로 간결히.
