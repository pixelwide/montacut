# MV01 비트 펀치 실앱 인수 증거

- 생성 스크립트: `acceptance/verify-mv01.mjs`
- 결과: `report.json` **32/32 PASS**, `verify.log`
- 소재: `media/scene01.mp4`, `media/scene02.mp4`, `media/master.wav` (`~/cb-work/mv-real-walkthrough-20261226/media` 원본 읽기 전용 복사본, SHA-256 원본=복사본)
- 비교 영상 4종: `mv01-original.mp4`, `mv01-weak.mp4`, `mv01-strong.mp4`, `mv01-adaptive.mp4` (1280×720·30fps·378f·12.6s, H.264/AAC 48k stereo, 오디오 WAV SHA-256 4종 동일)
- 실앱 캡처: `01-initial.png`, `02-applied-effects.png`, `03-resumed-effects.png`, `04-variant-{weak,strong,adaptive}.png`
- 프레임 증거: `frames/` (baseline/applied/disabled/undone/redone/resumed, preview-vs-output-beat.png, compare-4up-beat.png, mp4-*-beat-5.png 등)
- 전수 테스트 로그: `npm-check.log`, `npm-test.log`, `npm-test-scripts.log`, `cargo-test-engine.log`, `cargo-test-desktop.log`, `build-web.log`, `sensitive-scan.json`

상세 요약은 저장소 루트 `REPORT.md`의 `MV01 비트 펀치 실앱 인수` 섹션과 `MV01-REPORT.md`를 참조한다.
