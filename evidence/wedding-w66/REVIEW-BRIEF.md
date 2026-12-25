# 몬타컷 웨딩 실앱 완주 W66 GPT 독립 검수 브리프

- 검수 모델: GPT `gpt-6-luna` 실행 검증, `gpt-6-sol` 독립 판정. GLM 본검수 금지(Z.AI 미사용), read-only 검수.
- 검사 대상: 원격 main `3531765a4bc21969ed46c67ffe6551cd4ffbbb72` + 이번 단위 코드 수정 1건(`desktop/src/bin/montacut_desktop.rs`)과 증거 `evidence/wedding-w66/**`.
- 작성자: pixelwide. 고객 개인정보·실제 웨딩 자료 0건(합성 샘플만 사용).
- 번들: `~/montacut-publish/dist/mac/Montacut.app`, binary SHA-256 `d039f3511cc80bdd722f0c37164c4690bcb8984bc573e80851d32aec5005208e`, dist index SHA-256 `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37`.
- 런타임 소스 바인딩: dist/web는 `14631a0` 런타임과 동일, `14631a0..3531765`는 gate 스크립트 2파일만 변경. 이번 단위에서 Finder 무인자 실행 결함 1건을 최소 수정하고 release 번들을 재패키징했다.

## 1. 이번 단위 결과 요약

- 실앱 완주 `evidence/wedding-w66/verify.json`: **23/23 PASS**, `pageErrors=0`, 캡처 C01~C10 1920x1080.
- 단계: UI 파일 가져오기(자산 +1, rev 0→1) → 재생(detached playback running, pcm_rms 0.0422) → 웨딩 수집(26슬롯/24미디어/2카드/폴백6) → 생성 모의 인계(25 review_pending+1 generating) → 검수/선별(approved/regenerating/fallback 공존, S03 수정 v2) → 타임라인 인계 26/26 → 그레이딩/타이포(C06~C08) → 사운드 정렬(probe 60→48f, alignErrorFrames=0) → 사람 마감/납품 → 저장/재개 → 141s MP4 출력 → ffmpeg decode/afplay/ffplay 외부 재생.
- 저장 원자성: store에 `.tmp` 잔여 0, snapshot/sidecar JSON 전건 파싱 성공, snapshotClips 28. `save_atomic` 구현은 tmp write + sync_all + rename.
- 재개: 서버 재시작 후 project `state_hash`/rev/clips/assets/효과/정렬 상태 동일, wedding 26슬롯·자막 10·마감/납품·S03 v2·S04 fallback 유지.
- 출력 MP4: 1920x1080, 24/1 fps, 3384f, 141.000s, H.264 High/AAC 48k stereo, 6,201,965 bytes, SHA-256 `6c7c9b3b952536f926a08d398a53bf2c9159dffc34c548f246775243bc75471c`, ffmpeg decode/afplay/ffplay PASS.
- 싱크 실측: 출력 MP4 vs 141s 마스터 WAV, 8kHz PCM 5창(2/5/8s ±50ms 탐색, 70/130s ±2.25ms 비모호 창) 모두 lagSamples 0, **최대오차 0.0ms**, lagFrames 0, corr 0.99971~0.99997. 사운드 정렬 오차 0프레임.
- Finder 실행: `evidence/wedding-w66/finder-launch.txt` — 수정 후 `osascript Finder open`(무인자, LaunchServices cwd `/`)로 pid 생성·Foreground 실행 확인. 수정 전에는 상대 경로 fallback fixture 부재로 panic하던 결함을 재현했다.
- A1(Aspect Profile) 분리: A1a(화면비 팝업 16:9/9:16/1:1/4:5, 저장/재개/출력 반영)는 main 연결·기존 동일 번들 18/18 증거 존재. A1b(`monta-project-canvas-resize-reframe-ui-prep.mjs` 순수 모듈)는 본체 UI/저장/출력 미연결. 이번 웨딩 완주는 16:9 1920x1080 고정으로 수행했고 화면비 변경은 적용하지 않았다. A2~A4 구현 0건.
- Neon: CLI 부재로 `evidence/wedding-w66/neon-judgment.json` 대리 판정(4개 차원 PASS, proxy), 실 Neon 최종은 PENDING 분리.
- 사장님 직접완주·시각 승인: PENDING 분리.
- 수직완료 1/15: 기존 W5 1건에 더해 이번 W66이 **현재 main + W4 반영 + Finder/저장원자성/재개/사운드정렬/싱크 실측**을 충족한 동일 계열 웨딩 완주 1건으로 인정 가능(조건부). 다만 실 Neon 최종·사장님 직접완주/시각은 PENDING이므로 최종 인수 15건 완료로 승격하지 않는다.

## 2. 코드 변경 (최소 1파일)

`desktop/src/bin/montacut_desktop.rs`: `--project`/`--store-dir` 없이 GUI를 실행할 때 현재 cwd에 `fixtures/synthetic/exchange/mv_v0.project.json`이 없으면 실행 파일 조상 디렉터리에서 해당 fixture를 찾아 cwd를 저장소 루트로 이동. Finder/LaunchServices가 cwd `/`로 앱을 띄워 상대 경로 fixture/dist/cache 기본값이 실패하던 문제를 해결. 기존 명시 인자 실행 경로는 변경하지 않음.

## 3. 검수 질문

1. `verify.json` 23/23 PASS와 C01~C10 캡처가 웨딩 전체 흐름(가져오기→재생→생성 인계→검수/선별→편집→사운드 정렬→마감/납품→저장/재개→MP4 출력→외부 재생)을 실제로 입증하는가?
2. 저장 원자성(`.tmp` 0, JSON 파싱, snapshot/sidecar)과 재개 상태 비교(state_hash/rev/clips/효과/정렬, wedding/workflow 유지)가 충분한가?
3. 사운드 정렬 0f 및 출력 싱크 최대 0.0ms(5창, ±50ms/±2.25ms) 측정이 타당한가?
4. Finder 무인자 실행 수정(`current_exe` 조상에서 fixture 탐색 후 `set_current_dir`)이 타당하고 회귀 위험이 낮은가?
5. A1 적용 범위/실제 결과 분리와 A2~A4 미구현, Neon 대리 판정·사장님 PENDING 분리가 과장 없이 정확한가?
6. 미해결 중요/치명 지적이 0건이며 게이트 통과 가능한가? (PASS/조건부/보완 필요, 지적, 미해결 중요 건수, 통과 가능 여부를 한국어로 간결히)
