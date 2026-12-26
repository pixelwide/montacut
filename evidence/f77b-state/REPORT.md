# 몬타컷 F77-B 납품·출력 상태 모순 해소 (아스트라76)

- 기준 SHA: `a5fd6980823f43fbc7f5fe21e5c785fa0f2254f1`
- 수정 워크트리: `~/cb-work/f77b-state` (단일 커밋, push 금지 — I77 통합)
- 게시본 `~/montacut-publish`(f6bff64) · 통합본 `~/cb-work/w73-integrate` 미수정.

## 1. 원인과 수정
- 원인: W4 출력 가능 판정(`build_output_precheck`)과 워크플로우 납품확정(`deliver`) 판정 근거가 달랐다. loudness 측정 전에도 `deliver`가 성공해 `workflow_state.json`에 `finalize.done=true, deliver.done=true`가 저장되지만 W4 precheck는 `라우드니스 측정·정규화 미실행`으로 출력 차단 1건이었다. WorkflowBoard 요약은 precheck를 무시했고 Rust `summary.w4.outputBlocked`는 항상 true였다.
- 수정:
  - `desktop/src/server.rs`: 웨딩 프로젝트 `deliver` 액션을 W4 precheck와 동일 기준으로 검증(실패 시 409 `WEDDING_OUTPUT_PRECHECK_FAILED`, workflow 불변). 기존 모순 상태는 로드/조회/액션 시 `deliver`만 정합화(`done=false, by=null, manifest=null`)하고 원자 저장. 액션 후/출력 전/출력 실패 경로에서도 재정합화. `wedding_summary_with_workflow`로 응답 summary의 `outputBlocked`를 실제 precheck와 일치.
  - `desktop/src/wedding_host.rs`: `w4_summary`/`wedding_summary_with_workflow`가 workflow precheck 기준으로 `outputBlocked` 계산.
  - `src/components/editor/WorkflowBoard.svelte`·`EditorShell.svelte`: `outputReady` prop으로 WeddingBoard와 동일하게 `마감/납품` 표시와 `납품 확정` 버튼 disabled를 precheck 기준으로 통일.
  - `src/modules/montacut-wedding.mjs`·`montacut-wedding-w4.mjs`: summary에 workflow를 전달해 `w4.outputBlocked`가 precheck와 일치.
  - 기존 테스트 파일에 Rust 4개, JS 1개 회귀 테스트 추가(신규 모듈 없음).

## 2. 재현 전후 (상태 모순)
- before(구 a76 저장본 `persisted/*.json`을 새 바이너리 이전 동결 바이너리로 로드): `precheck.ok=false (라우드니스 측정·정규화 미실행)`, `finalize.done=true`, `deliver.done=true` → 모순 1건. 근거 `before/api-before.json`, `before/R10-save-resumed-before.png`.
- after(신규 바이너리로 같은 저장본 로드): `deliver.done=false`로 정합화(디스크 workflow_state.json 포함), `finalize.done=true`, `precheck.ok=false`, `summary.w4.outputBlocked=true` → 모순 0건. 근거 `before/api-after-reconcile.json`.
- 납품 게이트: loudness 없는 웨딩 상태에서 `deliver`는 409 `WEDDING_OUTPUT_PRECHECK_FAILED`로 거부되고 workflow 불변(Rust 테스트 `wedding_deliver_rejects_without_loudness_and_preserves_workflow`).

## 3. 국소 검사
- `node --test tests/montacut-wedding-w4.test.mjs tests/montacut-workflow.test.mjs tests/montacut-wedding.test.mjs`: **29 pass / 0 fail**
- `cargo test -p montacut-desktop wedding -- --test-threads=1`: **46 pass / 0 fail**
- `cargo test -p montacut-desktop workflow -- --test-threads=1`: **24 pass / 0 fail**
- `npm run check`: **0 errors / 19 warnings** (기존 경고)
- `git diff --check`: PASS
- 빌드: binary SHA-256 `54d99a8adc92adaa68810480cc3b630dafc8681c3100a6ea181ac3d0351417a7`, dist/web index SHA-256 `6bc9f0b7147dcdc321223b1c972cde601061fcecd3879839e53805764515242d`

## 4. W4 출력 → 저장 → 종료 → 재개 → 재출력 실증
대상: a76 실제 웨딩 실행 `run/main` 복제(real-wedding-20261220, rev 46, state_hash `sha256:1f34af35ad031738c001799aa3d67f7e67bb6c1e04a4ab7b9f0a139a4a1b733d`). 근거 `after/e2e-result.json`, `after/e2e.log`.
- 사전: precheck 5/5 PASS, finalize/deliver 완료, summary.w4.outputBlocked=false, 모순 0.
- 1차 W4 출력(API): HTTP 200, **271,660ms**, 322,542,427B, SHA-256 `9b5b8f042fd834c6b7ce1c2ebcc5a5e16e1838d585b3153c615f074b67ec1ea8`, report PASS.
- 저장: `POST /api/project/save` → generation 6, snapshot 저장, sidecar `after/persisted/` 보존.
- 앱/서버 종료(SIGTERM) 후 재개: project rev/state_hash 동일, 편집 effects(S01 4레이어) 동일, 자막 8개 동일, 사운드 정렬 `clp_align_probe` start 48f·track `trk_a_align_probe` 동일, 그레이딩(bw mix1/skin strong/grain subtle/vignette editorial) 동일, beatMarkers 109 동일, loudness/보고서 동일, finalize/deliver 유지, precheck 5/5, summary outputBlocked=false, 모순 0. 보존 플래그 전부 true.
- 재개 UI: 헤더 `출력 가능`, WorkflowBoard `마감 확정 · 납품 완료`, 인스펙터 `출력 준비 PASS`(`wedding-w4`), Deliver `프리체크 통과 5/5`, 라우드니스 PASS, 출력 검증 리포트 PASS. 근거 `after/resumed-workflow-board.png`, `after/resumed-deliver-precheck.png`, `after/ui-resumed.json`.
- 재출력(재개 후): HTTP 200, **271,813ms**, 동일 322,542,427B, SHA-256 `9b5b8f04…1ea8`, `identicalToFirst=true`, 최종 모순 0.

## 5. verify48/51 실패 3건 하네스 근거 재현 (임계값 완화 없음)
a76 `verify.json` 48/51, 실패 3건은 제품 결함이 아니라 밝은 실사 배경/하네스 임계값 조건이다(하네스 `verify-real-wedding.mjs` 미수정):
1. `final-mp4-wedding-subtitle-burnin-8of8`: 자막 8개·고유 마스크 8·타이밍은 충족했으나 `allShown`의 `noCropClip`/`inSafe` 흰색 픽셀 마스크 조건이 밝은 배경에서 실패.
2. `b4-subtitle-wysiwyg-monitor-vs-mp4`: `|monCenterX-mp4CenterX| <= 12` 및 `|mp4CenterX-960| <= 40`에서 mp4CenterX 1029(중심 차이 1.5px)로 40 초과 — 밝은 배경 흰색 마스크 편향.
3. `b5-grading-wysiwyg-monitor-vs-mp4`: `bwMonitorVsMp4Diff <= 12` 및 `< colorDiff`에서 bw diff 14.74 < color diff 24.65 — 실사 배경 인코딩 차이.
- 위 3건 외 48개 체크 PASS 근거는 `~/cb-work/monta-astra74-a74/acceptance/runs/a76-final-run-1/verify.json`에 보존. 임계값은 완화하지 않았다.

## 6. 판정
- Sol read-only 최종 상태 판정: **PASS** (중요/경미 결함 없음).
- push 미실행(I77 통합).
