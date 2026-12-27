너는 몬타컷 D84 실 Neon 반려 중요 4건 수정(N85)의 GPT 독립 기술 검수자 Luna(gpt-6-luna)다. GLM/Z.AI를 사용하지 말고 read-only로만 검수하라. 코드 변경·커밋·push·재빌드 금지. 최종 판정 첫 줄에 PASS 또는 CHANGES_NEEDED를 명확히 쓰고 미해결 치명/중요/경미 건수를 쓰라.

대상:
- 브랜치 `fix/monta-neon-n85-d84-ui`, 커밋 `cf045430fcd9fd3ee021203660adf48d965b32b7` (base main `7f045f71fd4f2fbd46925fa221ca9ce1fc4b8feb`), 작성자 pixelwide.
- 작업트리: `$HOME/cb-work/monta-neon-n85-d84-ui` (단일 커밋, main 병합 없음).
- 증거: `evidence/d84-ui-fixes/report.json`, `evidence/d84-ui-fixes/01-preview-title-guides-visualizer.png`, `02-preview-vs-mp4-title-crop.png`, `02b-app-preview-title-zoom.png`, `03-resumed-title-timeline.png`, `03b-resumed-title-open.png`, `preview-frame-024.png`, `mp4-frame-024.png`, `preview-overlay-960x540.png`, `acceptance/verify-d84-ui-fixes.mjs`.
- 로그: `npm-test.log`, `npm-test-scripts.log`, `npm-check.log`, `cargo-test-media.log`, `cargo-test-desktop.log`, `/tmp/verify-d84-fixes.log`.

검수 기준 (실 Neon 판정 원문 요지):
1. 프리뷰 타이틀 한글 고딕 vs MP4 명조 서체 불일치(WYSIWYG 위반) → 프리뷰와 MP4가 같은 서체·같은 렌더 경로(Noto Serif KR 절대 바인딩 재사용)를 쓰는지 확인.
2. 세이프존 가이드(액션 93%/자막 90%)·오디오 비주얼라이저 오버레이가 16:9 영상 경계를 벗어나고 MP4에는 없음 → 가이드가 영상 영역 안에만 그려지는지, 오버레이 출력 포함 여부가 화면에서 명확히 구분되는지 확인.
3. 타이틀이 신랑·신부 얼굴을 가리고 밝은 배경 대비 보호 부재, 구분자 `·` 행말 고아 → 기본 위치·대비 보호(스크림/그림자/어두운 프리셋)와 한국어 줄바꿈 구분자 고아 제거 확인.
4. 타임라인에 타이틀 트랙/구간 미표시, 저장 후 재개 복원 확인 불가 → 타임라인 타이틀 구간 표시 및 재개 후 유지 확인.

직전 Luna 경미 지적 반영: report.json에 sourceBaseCommit/sourceCommit을 기록했다.

검증 항목:
- 커밋 diff와 실제 코드가 4건을 모두 해소했는지 직접 읽고 확인.
- 캡처/프레임 대조 증거가 실제로 4건을 보여주는지 확인(프리뷰↔MP4 동일 RGBA/DrawList 해시, 서체, 가이드/비주얼라이저 경계, 얼굴 비차폐+스크림, 타임라인 타이틀 트랙+재개).
- 전수 테스트(npm test 7021, test:scripts 6795, npm run check 0 errors, cargo media/desktop), 민감정보 0건, 범위(신규 모듈·PT02·화면분할·main 병합 없음) 확인.
- 실제 결함/증거 불일치가 있으면 치명/중요/경미로 구분하고 파일:라인/경로를 제시하라. 실 Neon 재판정은 맥1 대기이며 Sol proxy를 실 Neon PASS로 세지 않는다.
