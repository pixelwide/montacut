# 몬타컷 게이트 최종 통합·게시 GPT 독립 재검수 브리프 (아스트라65차 ①)

- 검수 모델: GPT `gpt-6-luna`, `gpt-6-sol` (GLM 신규 인계 금지, Z.AI 경로 미사용). 코드 수정 금지(read-only 검수).
- 기준 원격 main: `39014db01b0a95943d6bc441d8b1bf79deed8ae0` (W4 `4e0bfc6` 및 프록시 아이콘 `96facef` 포함)
- 통합 브랜치/커밋: `cb/integrate-20261225-gate-final` 단일 커밋 (main 기준 `commits=1/1`, 작성자 `pixelwide`)
- 적용 원본: `3916b2aff58853a7b9ae8dabdc6386ca059776b2` (기존 게이트 통합본)
- 작업 위치: `~/cb-work/monta-astra65-gate-final/repo`

## 통합 요약

1. `3916b2a`를 최신 원격 main `39014db` 위에 cherry-pick. 충돌은 `REPORT.md` 1개(W4·프록시 보고 섹션과 게이트 통합 섹션 병존)뿐이며 두 섹션 모두 보존했다. 코드·테스트 자동 병합.
2. 기존 evidence 로그 홈경로 지적(통합 evidence `npm-test.log`·`scripts-test.log`, 원본 `evidence/gate-selfcheck/` 동일)을 최종본에서 `~`로 정규화해 원시 홈경로 0건으로 해소.
3. 게이트 차단 5건(Node 실제 수집 수, 전체 기준 참조명, rev-list 빈 출력 차단, placeholder `-z` 경로·읽기 실패 차단, batch-overflow JSON 실제값)의 fail-closed 구현은 `3916b2a`와 동일하게 유지.
4. 최종 상태 재검증:
   - `npm run gate:selfcheck`: PASS, vitest 176, node 6992, commits 1/1 (`evidence/gate-selfcheck-integration/pass.json`)
   - `node --test scripts/gate-selfcheck.test.mjs`: 9/9 PASS (`evidence/gate-selfcheck-integration/gate-unit-test.log`)
   - `npm test`: Vitest 27 files/176 passed, Node 6992 passed/0 failed (`evidence/gate-selfcheck-integration/npm-test.log`)
   - `npm run test:scripts`: 6792 tests, 6791 passed, 1 skipped, 0 failed (`evidence/gate-selfcheck-integration/scripts-test.log`)
   - 결함주입 8/8 GATE FAIL exit 1 (`evidence/gate-selfcheck-integration/injections.tsv`, `fail-*.log`)
   - 민감정보 신규 변경분 0건·홈경로 0건 (`evidence/gate-selfcheck-integration/sensitive-scan.txt`)
   - 디스크 여유 13Gi(≥6Gi), `package-lock.json`·MV 제작 파일 보존, 신규 기능 0건.

## 검수 질문

1. 최신 main `39014db` 위 단일 커밋 통합에서 충돌 해소가 타당하고 W4·프록시 변경을 훼손하지 않았는가?
2. 기존 evidence 로그 홈경로 지적이 최종본에서 실제로 해소됐는가(원시 홈경로 0건)?
3. 게이트 차단 5건 fail-closed 구현과 재현 증거(9/9, 8/8, 전수 테스트 수치)가 일치하는가?
4. 신규 기능 0건·게이트 통합 범위 한정, `package-lock.json`/MV 파일 보존, 민감정보 0건, 작성자 pixelwide가 확인되는가?
5. 미해결 중요/치명 지적이 0건이며 push 게이트 통과 가능한가? (Sol 미실행은 승인으로 간주하지 않음)
