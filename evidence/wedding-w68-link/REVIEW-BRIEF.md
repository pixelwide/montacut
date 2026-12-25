# 몬타컷 W68 웨딩 연결 검증 GPT 독립 검수 브리프

- 검수 모델: GPT `gpt-6-luna`(실앱·회귀 검증), `gpt-6-sol`(출력 정합성·연결 인수). GLM 본검수 금지(Z.AI 미사용), read-only 검수.
- 작성자: pixelwide. 고객 개인정보·실제 웨딩 자료 0건(합성 샘플만), 민감정보 제한 패턴 스캔 0건(`sensitive-scan.txt`).
- 검수 대상 변경: `f16abaf fix(wedding): apply approved cut files to edit project timeline` (`desktop/src/server.rs` + `engine/crates/montacut-core/src/{command,impact,manual,store}.rs` + `tests/manual_batch.rs` 6파일, +472/-20).
- 번들: `~/montacut-publish/dist/mac/Montacut.app`, binary SHA-256 `3ecaa179f3924dc1618ce4f24291fc4e810992b17a1af0ddc491ecfe2bf34bb7`, dist index SHA-256 `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37` (`f16abaf`에서 재빌드·재패키징, 웹 런타임 변경 0).
- 증거 재사용: W67 P1 반복 벤치(`evidence/wedding-w67/**`)와 D67 배포본 검사(`evidence/delivery-d67/**`)는 재실행하지 않고 기준선으로 인용. W68 run-1 저장 스냅샷은 수정 전 결함 근거로 사용.

## 검수 대상 산출물

- `evidence/wedding-w68-link/REPORT.md`
- `evidence/wedding-w68-link/verify.mjs`, `run-1/verify.json`, `run-1/output/wedding_w68_link_final.mp4`, `run-1/output/subtitle-frames/sub-*.png`, `run-1/persisted/*`
- `evidence/wedding-w68-link/gate/run-1.log`, `gate/desktop-tests.log`, `sensitive-scan.txt`, `neon-judgment.json`
- `git show f16abaf`, `desktop/src/server.rs`의 `sync_workflow_cuts_to_timeline` / `apply_workflow_action_to_host` / `apply_wedding_action_to_host` / reconcile + `ReplaceClipAsset` 엔진 커맨드

## 요약

- 수정 전 결함(최초 차단 단계: 검수 선택 → 편집 프로젝트): 워크플로우 `approved`/`fallback`은 `workflow_state.json`의 `cut.file`만 바꾸고 편집 프로젝트 타임라인 `clp_<slotId>` 자산을 바꾸지 않았다. W68 run-1 저장 스냅샷에서 S04 워크플로우 `stills/fallback_04.jpg` vs 프로젝트 `media/wedding_photo_03.jpg`.
- 최소 수정: 워크플로우 action 후 통과/폴백 컷 `file`을 `clp_<slotId>`에 자동 반영. 누락 생성 파일은 기존 `probe_media_file`/`probe_to_media_asset`로 자산을 만들고(`rel_path=cut.file` 유지), 기존 클립은 신규 `ReplaceClipAsset`으로 클립 id·구간·transform·전환·오디오 링크/게인·speed·sync parent·효과 스택을 유지한 채 자산만 교체(새 src 길이 = 타임라인 길이 × speed). `store.rs` commit_manual_batch는 op_log 저장 실패 시 세션·op_log 꼬리·store 커서를 함께 롤백. `AddAssets`+`ReplaceSameLength`를 단일 `commit_manual_batch`로 원자 커밋(부분 커밋 없음). 웨딩 편집 타임라인(=`clp_S*` 클립 수 ≥ 컷 수 또는 웨딩 projectId+목표 프레임 ≥ 컷 합+클립 수 ≥ 컷 수)은 대응 클립·파일 존재를 매번 확인해 빈 file/클립 누락/파일 누락/프로브 실패/구간 계산 실패/교체 거부를 실패 처리. 워크플로우 원자 저장은 동기화 전에 수행(저장 실패 시 프로젝트 무변경), 동기화 실패 시 이전 워크플로우로 메모리·디스크 복구하고 session도 이전 값으로 복원. `/api/wedding/action` 동기화 실패 시 session·wedding/workflow 상태도 이전 값으로 복구. 두 저장 사이 중단은 `/api/bootstrap`·`GET /api/workflow/state`·출력/핸드오프 경로의 reconcile 동기화로 복구.
- 실앱 링크 검증 1회: **34/34 PASS**, pageErrors 0.
  - 생성물→검수 선택: 26컷 파일 기록(S03 v2 `generated/S03_v2.mp4`, S04 폴백 `stills/fallback_04.jpg`).
  - 검수 선택→편집 프로젝트: 26/26 일치, 불일치 0.
  - 편집 프로젝트→최종 MP4: S02/S03/S04 디코딩 프레임이 선택 파일과 일치(거리 9.22/8.06/15.59 vs 원본 90.43/98.49/108.27).
  - 최종 MP4: 1920×1080 24/1fps 3384f 141.000s H.264/AAC 48k stereo, 11,640,294B, SHA-256 `dc1bd1cf00f3f10c420bb7fc94b4cdfd5c613b9b8722550e34dd3b8546c65fe9`; ffmpeg decode/afplay/ffplay PASS; 자막 10/10 번인; 2차 재출력 바이트 동일·타임아웃 0.
  - 중단 복구: 워크플로우 새 상태 + 프로젝트 이전 상태(원본 미디어) 재시작에서 `GET /api/bootstrap`만으로 링크 26/26 복구(PASS, `link-crash-window-restart-reconcile`).
  - 부정 사례: `clp_S01` 1개만 있는 일반 프로젝트 + 웨딩 워크플로우 26컷에서 동기화 생략·bootstrap 성공(PASS, `link-non-wedding-project-not-misclassified`).
  - 싱크 최대오차 0.0ms(lagFrames 0), 사운드 정렬 0f, 저장 원자성 `.tmp` 0, 재시작 후 링크 26/26·자막 10·S03 v2·S04 fallback·마감/납품 유지.
  - desktop `cargo test` 144 passed / 0 failed, engine `cargo test --workspace` 236 passed / 0 failed(실패 주입 `manual_batch_rolls_back_session_and_op_log_on_persist_failure` PASS).
- 수동 개입: 수정 후 0건.

## 검수 질문

1. 수정 전 결함(검수 선택→편집 프로젝트 미반영)이 W68 저장 스냅샷과 `e867e40` 변경 전후 코드로 타당하게 입증되는가?
2. `sync_workflow_cuts_to_timeline` 최소 수정이 기존 클립 id·타임라인 구간·효과를 보존하고, 누락 파일만 기존 import 경로로 등록하며, 무관한 프로젝트를 깨지 않고, 파일 누락·등록/교체 실패·워크플로우 저장 순서에서 상태가 갈라지지 않는가?
3. 실앱 34/34 PASS와 26/26 링크 일치, 중단 복구 26/26 일치, 최종 MP4 S02/S03/S04 디코딩 프레임 실측이 생성물·검수 선택·편집 프로젝트·최종본의 수동 재입력 없는 연결을 입증하는가?
4. 최종 MP4(자막 10/10 포함) 규격·디코딩·외부 재생·2차 재출력 바이트 동일, 싱크 0.0ms·정렬 0f, 저장 원자성·재개(링크 26/26 포함)가 회귀 없이 확인됐는가?
5. 수동 개입 0건·누락 0건 기록과 W67/D67 증거 재사용이 타당하며, P1 반복 벤치·D67 배포본 검사를 불필요하게 재실행하지 않았는가?
6. 미해결 중요/치명 지적이 0건이며 GPT 승인 후 push 가능한가? (PASS/조건부/보완 필요, 지적, 미해결 중요 건수, 통과 가능 여부를 한국어로 간결히)
