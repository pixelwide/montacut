# 몬타컷 P1 웨딩 반복 검증 축소판 GPT 독립 검수 브리프

- 검수 모델: GPT `gpt-6-luna` 실행 검증, `gpt-6-sol` 독립 판정. GLM 본검수 금지(Z.AI 미사용), read-only 검수.
- 검사 대상: `~/montacut-publish` 커밋 `91de0cb`(원격 main) + 증거 `evidence/wedding-w67/**` (제품 코드 변경 0건).
- 작성자: pixelwide. 고객 개인정보·실제 웨딩 자료 0건(합성 샘플만 사용). 민감정보는 제한 패턴 텍스트 스캔 0건(`sensitive-scan.txt`)이며 모든 비밀 유형을 포괄하는 주장은 아니다.
- 번들: `~/montacut-publish/dist/mac/Montacut.app`, binary SHA-256 `d039f3511cc80bdd722f0c37164c4690bcb8984bc573e80851d32aec5005208e`, dist index SHA-256 `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37`.

## 검수 대상 산출물

- `evidence/wedding-w67/REPORT.md`
- `evidence/wedding-w67/verify.mjs`, `compare.mjs`
- `evidence/wedding-w67/run-1/verify.json`, `run-1/comparison-snapshot.json`, `run-1/output/wedding_w5_final.mp4`
- `evidence/wedding-w67/run-2/verify.json`, `run-2/comparison-snapshot.json`, `run-2/output/wedding_w5_final.mp4`
- `evidence/wedding-w67/compare-result.json`
- `evidence/wedding-w67/sensitive-scan.txt`

## 요약

- W66 기준 사례를 그대로 재실행해 W66 실패(최종 MP4 자막 번인 없음: wedding subtitles 10 vs timeline subtitles 0)를 먼저 재현했다. 자막 10개를 `/api/text-clips/recipe`로 투영한 재출력은 현재 main에서 Pre-Render Gate(한글 글리프 누락) HTTP 409로 224ms 만에 차단됐다(W66의 900s 타임아웃 자체는 재현되지 않음으로 분리 기록).
- 동일 입력 2회 반복(run-1, run-2): 기본 23/23 PASS + M2/실패재현 체크 포함 run-1 25/25·run-2 24/24 PASS, pageErrors 0, 입력 식별값 동일, 편집 결정·저장 상태·해시 불일치 0건, 최종 MP4 SHA-256 바이트 동일(`6c7c9b3b…bc75471c`). 최초 불일치 구간 없음.
- 최소 M2 코퍼스(합성 스틸 1 + 오디오 톤 1, 72f, 스펙 전용 M2): 2회 반복 모두 규격 잠금/폰트/26슬롯/배치1/폴백5/카드2/잠긴 필드 거부/미세조정/비트 마커/저장·재개 PASS, 결정 상태 동일. `m2-minimal-corpus-spec-and-repeat` 체크로 게이트에 포함.
- 벤치 기준선: 141초 MP4 UI 출력 112,382ms/115,638ms, 렌더 elapsed 112,236/115,462ms, 인코딩 30.11/29.26fps, 서버 RSS 피크 1,486.0/1,420.6MB, 서버 트리 피크 2,581.0/2,578.2MB, 하네스 RSS 피크 217.4/217.6MB. 하네스 SHA-256은 양 실행 모두 `3030ad8416ca3f9eec38271dbea35176a93b547b86dabb4ec3aea57d46f248c7`.

## 검수 질문

1. W66 기준 사례 고정·동일 입력 반복 비교가 요구 범위(편집 결정·결과 비교)를 충족하는가?
2. W66 실패 재현(자막 번인 없음 + 자막 재출력 실패)과 최초 불일치 구간 기록이 정확하고 과장이 없는가?
3. 최소 M2 코퍼스가 최소 범위(1스틸+1오디오, 스펙 전용 무드)로 타당하며 반복 결정성이 입증됐는가?
4. 처리시간·메모리·출력시간 기준선 실측값과 재실행 명령이 재현 가능하게 기록됐는가?
5. 신규 독립 모듈·검사기 프로토타입 금지, 비밀·개인정보 0건, 고객 자료 0건을 준수했는가?
6. 이번 P1 단위의 완료 조건(재실행 명령·입력 식별값·반복 비교 결과·벤치 실측값·최초 불일치 구간, 최소 M2 코퍼스)이 충족됐으며 P1 게이트 통과 가능한가? W66 자막 결함은 이번 단위에서 **재현 대상 기준 사례**이며 수정 범위가 아니므로, 재현 사실 자체는 P1 미해결 중요 지적으로 계산하지 말 것. (PASS/조건부/보완 필요, 지적, 미해결 중요 건수, 통과 가능 여부를 한국어로 간결히)
