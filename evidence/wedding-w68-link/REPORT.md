# 몬타컷 W68 웨딩 생성→납품 연결 검증 (아스트라68 p91 보충)

- 작업 위치: `~/montacut-publish` / 증거 `evidence/wedding-w68-link/**`
- 기준 main: `17a2e43` + 이번 최소 수정 `f16abaf` (`fix(wedding): apply approved cut files to edit project timeline`)
- 작성자: `pixelwide` / 고객 자료 0건(합성 샘플만), 신규 독립 모듈·검사기 프로토타입 0건(기존 W68 `verify.mjs` 하네스 확장)
- 번들: `~/montacut-publish/dist/mac/Montacut.app`
  - binary SHA-256 `3ecaa179f3924dc1618ce4f24291fc4e810992b17a1af0ddc491ecfe2bf34bb7` (`f16abaf`에서 release 재빌드·재패키징)
  - dist index SHA-256 `fc1c529b1ab07b4395acf4d8a517baaf54e39cad67f0a789a9f0c3e18f0ceb37` (웹 런타임 변경 0건)
- 증거 재사용: W67 P1 반복 벤치(`evidence/wedding-w67/run-1/verify.json`, run-2)와 D67 배포본 인수(`evidence/delivery-d67/**`)는 재실행하지 않고 기준선으로만 인용했다.
  - W67 `verify.json`의 내부 `unit` 라벨은 하네스를 W66에서 승계한 `wedding-w66`으로 남아 있고 검사 수는 25/25다(W67 REPORT 기준 25/25, run-2 24/24). W67 기준선 귀속은 파일 경로와 W67 REPORT로 판단한다.

## 1. 연결 단계별 PASS/FAIL

| # | 연결 단계 | 판정 | 실측·증거 |
|---:|---|---|---|
| 1 | 생성물 → 검수 선택 | **PASS** | 26컷 `complete_generation` 파일 기록: 25컷 `generated/<slot>_v1.mp4`, S03 수정 v2 `generated/S03_v2.mp4`, S04 폴백 `stills/fallback_04.jpg` (`link-generation-to-review-selection`, `steps.linkage`) |
| 2 | 검수 선택 → 편집 프로젝트 | **PASS** | 승인/폴백 26/26의 워크플로우 `cut.file`과 프로젝트 타임라인 `clp_Sxx` 자산 `rel_path` 26/26 일치, 불일치 0 (`link-review-selection-to-edit-project-timeline`) |
| 3 | 편집 프로젝트 → 최종 MP4 | **PASS** | 최종 MP4 디코딩 프레임이 선택 파일과 일치: S02(선택 `generated/S02_v1.mp4` 거리 9.22 vs 원본 90.43), S03(선택 `generated/S03_v2.mp4` 8.06 vs 원본 98.49), S04(선택 `stills/fallback_04.jpg` 15.59 vs 원본 108.27) (`link-edit-project-to-final-mp4-selection`) |
| 4 | 자막 포함 출력 | **PASS** | 자막 10/10 번인 실측(시작·중간·끝-1 흰색 픽셀, 세이프존, 10개 고유 마스크 해시, 전후 경계 0) (`final-mp4-wedding-subtitle-burnin-10of10`) |
| 5 | 사운드 정렬 | **PASS** | probe 60→48f, `alignErrorFrames=0`, unplaced 0 (`sound-align-within-one-frame`) |
| 6 | 최종 MP4 재생·규격 | **PASS** | 1920×1080 · 24/1fps · 3384f · 141.000s · H.264/AAC 48k stereo · 11,640,294B · SHA-256 `dc1bd1cf00f3f10c420bb7fc94b4cdfd5c613b9b8722550e34dd3b8546c65fe9`; `ffmpeg -f null` 디코딩 PASS, `afplay` PASS, `ffplay` audio/video PASS (`final-mp4-export-external-playback`) |
| 7 | 출력 싱크 | **PASS** | 8kHz PCM 5창(2/5/8/70/130s): lagSamples 전부 0, **최대오차 0.0ms**, lagFrames 0, corr 0.99971~0.99997 (`final-mp4-output-sync`) |
| 8 | 저장·재개 | **PASS** | 저장 `.tmp` 0·store JSON 전건 파싱, 서버 재시작 후 project `state_hash`/rev/clips/assets 동일, 승인 자산 링크 26/26 유지, 자막 10·S03 v2·S04 fallback·마감/납품 유지 (`link-save-resume-preserves-approved-assets`, `restart-resume-*`) |
| 9 | 연속 재출력 | **PASS** | 동일 프로젝트 UI 2차 재출력 성공·타임아웃 0·1차와 바이트 동일(SHA 동일, 149,435ms) (`final-mp4-reexport-consecutive-success`) |
| 10 | 중단 복구(reconcile) | **PASS** | 워크플로우 새 상태 + 프로젝트 이전 상태(원본 미디어)를 만든 재시작에서 `GET /api/bootstrap`만으로 26/26 선택 파일 링크 복구 (`link-crash-window-restart-reconcile`) |
| 11 | 일반 프로젝트 비오인 | **PASS** | `clp_S01` 1개만 있는 일반 프로젝트 + 웨딩 워크플로우 26컷에서 동기화를 건너뛰고 bootstrap 성공 (`link-non-wedding-project-not-misclassified`) |
| 12 | 실앱 전체 | **PASS** | 34/34 PASS, pageErrors 0, W68 기본 23/23 + 링크 6 + M2 1 유지 |

## 2. 최초 결함·최소 수정

- **결함(최초 차단 단계: 검수 선택 → 편집 프로젝트)**: 워크플로우 승인/폴백은 `workflow_state.json`의 `cut.file`만 갱신하고 프로젝트 타임라인 `clp_<slotId>` 자산을 바꾸지 않았다. 기존 W68 run-1 저장 스냅샷에서 S04는 워크플로우 `file=stills/fallback_04.jpg`인데 프로젝트 타임라인은 `media/wedding_photo_03.jpg`를 가리켜, 검수 선택이 편집 프로젝트·최종본으로 자동 연결되지 않았다(수동 재입력 1건 필요).
- **최소 수정(6파일)**: `desktop/src/server.rs`에 `sync_workflow_cuts_to_timeline` 추가 + `engine/crates/montacut-core/src/{command,impact,manual}.rs`에 `ReplaceClipAsset` 커맨드 추가 + `store.rs`의 `commit_manual_batch` 저장 실패 시 세션·op_log 꼬리·store 커서 롤백(truncate/sync 오류도 에러 메시지에 반영) + `tests/manual_batch.rs`에 `StopAfterOpLogSyncBeforeSnapshot`/`TruncateOpLogMidLine` 실패 주입 롤백 테스트 추가.
  - 워크플로우 action 후 `approved`/`fallback` 컷의 `file`을 `clp_<slotId>` 클립에 자동 반영한다. 필요한 생성물 파일은 기존 `probe_media_file`/`probe_to_media_asset`로 자산을 만들고(경로가 프로젝트 루트여도 `rel_path=cut.file` 유지), `ReplaceClipAsset`은 클립 id·타임라인 구간·transform·전환·오디오 링크/게인·speed·sync parent·효과 스택을 그대로 보존한 채 `asset_id`/`src_range`/`role_hint`만 교체한다. 새 `src_range` 길이는 타임라인 길이에 클립 speed를 곱해 계산하므로 비1배속 클립의 원본 재생 구간도 보존한다.
  - 자산 등록(`AddAssets`)과 클립 교체(`ReplaceClipAsset`)는 **하나의 `commit_manual_batch`로 원자 커밋**하므로 실패 시 부분 커밋이 없다.
  - 웨딩 편집 타임라인 판별은 `clp_S*` 클립 수 ≥ 전체 컷 수 또는 (웨딩 사이드카 `projectId` 존재 && 목표 프레임 ≥ 컷 합 && 프로젝트 클립 수 ≥ 컷 수)로 한정해 장시간·단발 `clp_S` 일반 프로젝트 오인을 피한다(부정 사례 실측 `link-non-wedding-project-not-misclassified`). 승인/폴백 컷의 대응 클립·파일 존재를 매번 확인해 `file` 빈값·클립 누락·파일 누락·프로브 실패·구간 계산 실패·교체 거부를 조용히 넘기지 않고 실패 처리한다.
  - 워크플로우 상태는 타임라인 동기화 전에 원자 저장하고(저장 실패 시 프로젝트 무변경), 동기화 실패 시 이전 워크플로우 상태로 메모리·디스크를 복구한다. 두 저장 사이 중단으로 워크플로우가 새 상태·프로젝트가 이전 상태로 남은 경우를 위해 `/api/bootstrap`, `GET /api/workflow/state`, `GET /api/workflow/handoff`, `/api/wedding/action`, 웨딩 출력 프리체크·라우드니스·출력·리포트 경로에서 동일 동기화를 재적용(reconcile)한다.
  - `/api/wedding/action`은 워크플로우 저장 → 웨딩 저장 순서로 기록하고 웨딩 저장 실패 시 워크플로우를 되돌린다. 동기화 실패 시 session·wedding/workflow 상태를 이전 값으로 메모리·디스크 복구하며 롤백 저장 오류도 메시지에 포함한다. 워크플로우 action 동기화 실패 시에도 session을 이전 값으로 복원한다. `store.rs` `commit_manual_batch`는 op_log append/동기화 실패 시 세션·`last_log_seq`/`last_entry_sha256`/`last_log_end_bytes`를 되돌리고 op_log 파일을 이전 길이로 truncate+sync해 디스크 로그와 세션을 함께 복구한다.
- **수정 전 재현**: `evidence/wedding-w68/run-1/persisted/workflow_state.json`의 S04 `file=stills/fallback_04.jpg` vs `project_snapshot.json`의 `clp_S04` 자산 `media/wedding_photo_03.jpg`. 수정 후 하네스 `link-review-selection-to-edit-project-timeline`에서 26/26 일치 확인.

## 3. 수동 개입·누락 목록

| 구분 | 수정 전 | 수정 후 |
|---|---:|---:|
| 생성물 → 검수 선택 누락 | 0 | 0 |
| 검수 선택 → 편집 프로젝트 누락 | 1 (S04 폴백 미반영, 전 26컷 자동 반영 없음) | **0** (26/26 자동) |
| 편집 프로젝트 → 최종본 누락 | 1 (원본 미디어로 출력) | **0** (선택 파일 디코딩 실측 일치) |
| 수동 재입력 횟수 | 1건 이상 | **0건** (`steps.linkage.manualInterventionCount=0`) |

- 범위 메모: 생성 단계는 기존 앱 계약인 합성/모의 생성 인계(`complete_generation`에 생성 파일 경로 전달)를 사용했다. 실제 외부 생성 모델 호출은 W66~W68과 동일하게 이번 범위 밖이다.

## 4. 검사

| 검사 | 결과 | 로그 |
|---|---|---|
| 실앱 링크 검증 `W68LINK_RUN_ID=run-1 node evidence/wedding-w68-link/verify.mjs` | **34/34 PASS**, pageErrors 0 | `gate/run-1.log`, `run-1/verify.json` |
| desktop `cargo test --locked --offline` | **144 passed / 0 failed** | `gate/desktop-tests.log` |
| engine `cargo test --workspace --locked --offline` | **236 passed / 0 failed** (신규 `manual_batch_rolls_back_session_and_op_log_on_persist_failure` PASS) | `gate/engine-tests.log` |
| 민감정보 제한 패턴 스캔(token/email/rrn/phone) | 0건 | `sensitive-scan.txt` |
| 디스크 게이트 | 작업 볼륨 25Gi 여유(≥6Gi), 빌드 산출은 로컬 `desktop/target` 사용 | - |

## 5. 재실행 명령

```bash
cd ~/montacut-publish
W68LINK_RUN_ID=run-1 node evidence/wedding-w68-link/verify.mjs
```

- 실행 산출 `run-1/run/**`(미디어·크롬 프로파일·중간 렌더)는 재현 시 재생성되므로 커밋 증거에서 제외했다.

## 6. 검수·디자인

- GPT 본검수 Luna(`gpt-6-luna`)·Sol(`gpt-6-sol`) read-only, GLM/Z.AI 미사용, 최종 코드 `f16abaf` 기준: `gpt-review/luna-review.log`, `gpt-review/sol-review.log`.
  - Luna `gpt-6-luna`: **조건부 PASS, 미해결 중요 0건** — 실앱 34/34·링크 26/26·중단 복구 26/26·실패 주입 엔진 테스트 PASS. 남은 것은 사이드카 저장 실패 직접 주입·비오인 사례 범위(단발 `clp_S01`)·Neon/시각 PENDING이며 push 가능 판정.
  - Sol `gpt-6-sol`: **조건부 PASS, 미해결 중요 0건** — 정상 경로 연결·출력·재개 PASS, op_log 실패 주입 테스트 PASS, **GPT 검수 게이트 통과 및 push 가능** 판정. Neon 최종·사장님 직접/시각 확인은 별도 PENDING.
- Neon: CLI 부재로 디자인 대리 판정(`neon-judgment.json`, proxy PASS), 실 Neon 최종·사장님 시각/직접 확인은 PENDING 분리.
- dirty 귀속 분리: 기존 미추적 `evidence/wedding-w5/run/`, `evidence/wedding-w66/run/`, `scripts/fix-waveform-import/waveform-evidence.json`은 이전 차수 산출로 보고 이번 커밋에서 제외.
