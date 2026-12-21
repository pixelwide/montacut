# 몬타컷 GUI 손동작 차단 수정 보고서 (기준 main `25dbb8c`)

작성: pixelwide / 맥2 / 작업 브랜치 `fix/monta-gui-hand-25dbb8c` (main 직접 수정·push 없음)

## 1. 분할 (Cmd+B / 면도날 도구 클릭)

- **원인**
  1. `ACT-11`(Cmd+B)이 `selected_clip_ids[0]`만 사용하고 없으면 현재 `selected_track_id`만 탐색했다. 드롭 배치 직후처럼 선택 클립이 없고 선택 트랙이 기본 트랙(오디오)으로 남아 있으면 플레이헤드 아래 비디오 클립을 찾지 못해 `NO_CLIP_AT_PLAYHEAD`로 거부됐다.
  2. 면도날 클릭의 `RazorClick`이 클립 자신의 `start/end`를 포함한 `snap_targets`를 그대로 보내고, 서버 `normalize_pointer`도 스냅 결과가 클립 경계면 그대로 사용했다. 클립 가장자리 근처 클릭은 경계(0/끝)로 스냅되어 `SplitClip`이 `GAP_OR_DURATION`으로 거부됐다.
  3. 잠금(`preserve_clip_id`) 클립을 수동 분할하면 `LockEngine`이 스코프 클립 변경을 항상 위반으로 처리해 분할이 거부됐고, UI는 왼쪽 조각에 원래 클립 ID를 유지하지 않았다.
- **수정**
  - `src/lib/editor/timelineMath.ts`: `resolveSplitClipIdAtPlayhead`, `resolveRazorSplitFrame`, `filterRazorSnapTargets` 추가.
  - `src/components/editor/EditorShell.svelte`: Cmd+B가 선택 클립 → 선택 트랙 → 플레이헤드 포함 클립 순으로 대상을 찾고 왼쪽 조각은 원래 클립 ID를 유지.
  - `src/components/editor/TimelineDom.svelte`: 면도날 클릭이 자신의 경계 스냅을 제외하고 클릭 프레임을 클립 내부로 고정하며 원래 클립 ID를 왼쪽 조각에 사용.
  - `engine/crates/montacut-core/src/command.rs`: `RazorClick` 정규화 후에도 분할 프레임을 클립 내부로 클램프.
  - `engine/crates/montacut-core/src/lock.rs`: 원래 클립 ID를 보존하는 수동 분할은 잠금 위반으로 보지 않고 잠금 스코프/핑거프린트를 갱신.
- **테스트**
  - `src/lib/editor/timelineMath.test.ts`: 선택/트랙 stale 시 클립 해석, 경계 스냅 방지, own boundary 필터 테스트 추가.
  - `engine/crates/montacut-core/tests/gap_sparse_timeline_edit.rs`: 잠금 클립 수동 분할 커밋 테스트 추가.
  - 헤드리스 서버 + Chromium 실기: mv-test-media 클립 복사본으로 드롭 직후 Cmd+B 분할(클립 3→4), 클립 좌측 3px 면도날 클릭 분할(4→5) 확인.

## 2. 사운드 위치 정렬 우클릭 메뉴 미발견

- **원인**: 타임라인 클립과 미디어 풀 카드의 `oncontextmenu`가 메뉴 없이 곧바로 `onSoundAlign`을 호출해 우클릭 메뉴 자체가 없었다.
- **수정**: `TimelineDom.svelte`와 `MediaBin.svelte`에 우클릭 컨텍스트 메뉴(`사운드 위치 정렬` 항목)를 추가하고, 항목 클릭 시 기존 `onSoundAlign`을 호출하도록 연결. 바깥 클릭/Escape로 닫힘.
- **테스트**: `tests/gui-hand-fix.test.mjs` 마크업/핸들러 회귀 테스트 추가. 헤드리스 서버 + Chromium에서 타임라인·미디어 풀 우클릭 메뉴 표시 및 타임라인 항목 클릭 시 정렬 모달 진입 확인.

## 3. Cmd+Q로 앱 종료 안 됨

- **원인**: `Cmd+Q`는 키맵의 OS 예약 조합(`M:KeyQ`)이라 편집 단축키 매칭에서 제외되고, 별도 종료 핸들러/엔드포인트가 없었다.
- **수정**
  - `src/lib/editor/hostPlatform.ts`: `isQuitShortcut` 추가.
  - `src/components/editor/EditorShell.svelte`: 모달/입력 가드보다 먼저 `Cmd+Q`를 처리해 `quitApplication()` 호출. 분리 창 키 이벤트(`dispatchActionByKeyEvent`)도 동일 처리.
  - `src/lib/editor/api.ts`, `desktop/src/server.rs`: `/api/quit` 엔드포인트 추가(재생/오디오 정지 후 `HostEvent::Shutdown`).
  - `desktop/src/bin/montacut_desktop.rs`: 메인/분리 창의 tao 키보드 `Cmd+Q`도 종료 이벤트로 처리.
- **테스트**: `src/lib/editor/hostPlatform.test.ts` 및 `tests/gui-hand-fix.test.mjs` 추가. 헤드리스 서버 `/api/quit` 200 `{ok:true}`, Chromium에서 Cmd+Q 시 `/api/quit` 호출 확인.

## 4. GUI MP4 출력 경로 `out/renders/out/renders/` 중첩

- **원인**: `--out-dir out` 같은 상대 경로에서 `/api/bootstrap`의 `out_dir`가 상대 문자열 `out`으로 내려갔고, ExportModal이 `out/renders`를 만들었다. 서버 `resolve_safe_out_dir`는 상대 요청을 이미 `renders`가 붙은 `default_out_dir`(`out/renders`) 기준으로 다시 조인해 `out/renders/out/renders`가 됐다.
- **수정**: `desktop/src/server.rs`의 `resolve_server_out_dir`로 서버 출력 루트를 절대 경로로 정규화하고 bootstrap `out_dir`도 이를 사용. ExportModal의 기존 `.../renders` 기본값이 절대 경로 기준으로 안전하게 해석된다.
- **테스트**: `desktop/src/server.rs` 단위 테스트 추가. 헤드리스 서버를 `--out-dir out`(상대)으로 실행해 bootstrap `out_dir`가 절대 경로이고 `/api/render/local`의 `out_dir`가 `.../out/renders`이며 중첩되지 않음을 확인.

## 5. 전체 테스트·검증 결과

- `npm run check`: **0 errors** (기존 스타일 경고 8).
- `npx vitest run src`: **134 passed / 0 failed**.
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13394 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **49 passed / 0 failed** (lib 35 + platform_seam 7 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 테스트 통과. (초기 실행에서 외부 캐시 볼륨 여유 부족/`ffmpeg` PATH 환경 문제로 2건이 실패해 캐시를 여유 볼륨으로 지정하고 `PATH=/opt/homebrew/bin:$PATH`로 재실행해 `htp_46cuts_readonly` 1/1, `synthetic_ingest_proxy_waveform` 2/2 및 core/ir/media/cli/solver/bench 전체 통과 확인.)
- GUI 손동작 재현 검증: mv-test-media 클립 복사본만 사용, 헤드리스 서버 + Chromium에서 분할/우클릭 메뉴/Cmd+Q/출력 경로 확인.
- 민감정보 검사: 추가/변경 라인에서 이메일·토큰/비밀번호·IP·전화/주민번호·사용자 홈 경로 **0건**.
- 디스크 게이트: 종료 시 `/` 여유 **7.1Gi** (≥6Gi).
