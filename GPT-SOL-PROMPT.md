너는 몬타컷 D84 실 Neon 반려 중요 4건 수정(N85)의 최종 확정자 Sol(gpt-6.2-sol)이다. GLM/Z.AI를 사용하지 말고 read-only로만 검수·확정하라. 코드 변경·커밋·push·재빌드 금지. 최종 판정 첫 줄에 PASS 또는 CHANGES_NEEDED를 명확히 쓰고 미해결 치명/중요/경미 건수와 push/후속 적격 여부를 명시하라.

대상:
- 브랜치 `fix/monta-neon-n85-d84-ui`, 커밋 `cf045430fcd9fd3ee021203660adf48d965b32b7` (base main `7f045f71fd4f2fbd46925fa221ca9ce1fc4b8feb`), 작성자 pixelwide.
- 작업트리: `$HOME/cb-work/monta-neon-n85-d84-ui` (단일 커밋, main 병합 없음).
- 증거: `evidence/d84-ui-fixes/` (report.json, 01~03b 캡처, preview/mp4 frame 024, preview overlay 960x540/1920x1080), `acceptance/verify-d84-ui-fixes.mjs`, 테스트 로그 `npm-test.log`, `npm-test-scripts.log`, `npm-check.log`, `cargo-test-media.log`, `cargo-test-desktop.log`, `/tmp/verify-d84-fixes.log`.
- 선행 Luna 검수 원문: `gpt-luna-last.txt` (있으면 직접 읽어라).

직전 Sol 지적(대비 표시가 실제 합성 배경 미측정) 반영: 기본 스크림 알파 160, UI가 미리보기 프레임 실제 픽셀에 스크림을 합성한 최악 대비를 측정해 `배경 대비 6.4:1 통과`로 표시하고 report.json에 실측값(worst/average/samples/DOM ratio)을 기록했다. 재검증하라.

최종 확정 항목:
1. 차단 4건(프리뷰=MP4 Noto Serif KR 동일 렌더 경로, 가이드/비주얼라이저 16:9 경계 클리핑+프리뷰 전용/출력 포함 표시, 기본 하단 위치+대비 스크림+구분자 고아 제거, 타임라인 타이틀 트랙+저장·재개 복원)이 코드·캡처·증거에 반영됐는지 직접 확인.
2. 미리보기↔MP4 타이틀 RGBA/DrawList 해시 정확 일치, 서체 절대 바인딩, 16:9 경계, 얼굴 비차폐/대비, 재개 복원, 전수 테스트, 민감정보 0건, 단일 커밋·작성자·범위 확인.
3. 실제 결함/증거 불일치가 있으면 치명/중요/경미로 구분하고 파일:라인/경로 제시. 최종 인수 4/15는 맥1 실 Neon 재판정 PASS 후 별도 확정이며 Sol proxy를 실 Neon PASS로 세지 않는다.
