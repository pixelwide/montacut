# 몬타컷 미리보기 일체형 기본값 변경 보고서

- 작업: 맥2 / 브랜치 `fix/monta-preview-integrated` / 기준 main `6399d15` (main 직접 수정·push 없음)
- 지시: "왜 미리보기가 분리형으로 되어 있는가? 프리뷰 분리도 가능해야 하지만 기본은 앱 일체형이어야해"

## 1. 현재 구조와 분리형 기본이 된 경위

- U06 표면 선택 스파이크(`docs/ADR-05-SURFACE-SELECTION.md`)에서 `S4-DM`(분리 Metal 미리보기 창 + DOM 타임라인)이 프리뷰-출력 픽셀 일치·드롭/드리프트 지표 우위로 잠정 채택됐고, 이후 데스크톱 셸 기본값이 `--surface detached`로 고정됐다.
- 일체형 경로 자체는 이미 있었다. `surface_mode=embedded`이면 `ViewerPanel`이 앱 창 안 `.embedded-stage`의 `<img src="/api/preview/frame.png?...">`로 프레임을 표시하고, 서버가 해당 프레임을 렌더링·PNG 인코딩해 반환한다.
- 다만 기존 토글(`/api/detached/toggle`)은 이미 만들어진 분리 창의 표시/숨김만 바꿨고, 기본값이 분리형이라 일체형에서 분리형으로 전환하거나 선택을 저장하는 경로가 없었다.

## 2. 변경 내용

- **기본값 앱 일체형**: `desktop/src/bin/montacut_desktop.rs`의 기본 `surface_mode`를 `embedded`로 변경. `--surface embedded|detached`를 명시하면 해당 값이 우선한다.
- **선택 상태 저장/복원**: `cache_dir/preview_prefs.json`에 `surface_mode`를 원자적으로 저장(`server.rs`의 `load_saved_surface_mode`/`save_surface_mode`). `--surface` 미지정 시 저장값을 복원하고, 저장값이 없거나 손상되면 `embedded`로 폴백한다.
- **분리형 옵션 유지·즉시 토글**: 분리 Metal 창은 시작 시 생성하되 일체형에서는 숨김 상태로 두고, 뷰어 토글 시 표시/숨김과 모드를 함께 전환·저장한다. 새 엔드포인트 `/api/preview/surface`(`{mode}`)도 추가했고, 기존 `/api/detached/toggle`과 `/api/host_window` 응답에 `surface_mode`를 포함했다. 창 닫기(X)도 일체형으로 복귀하며 저장한다.
- **UI/WS 반영**: `ViewerPanel` 토글 버튼에 `data-testid="preview-surface-toggle"`, 스테이지에 `data-surface-mode`를 노출하고 라벨을 "앱 일체형 미리보기로 전환"/"분리 미리보기 창으로 보기"로 명확화. `EditorShell`은 토글·WS `detached_visibility` 이벤트에서 `surface_mode`를 갱신한다.
- **중복 렌더 방지**: 일체형에서는 `<img>` URL이 플레이헤드에 반응해 프레임을 요청하므로, `presentAt()`의 추가 `/api/detached/present_frame` 렌더를 생략했다. 서버도 일체형에서는 숨겨진 Metal 표면으로의 `present_rgba`를 수행하지 않는다.

## 3. 실제 클립 검증 및 성능 수치

테스트 소재는 `~/cb-work/mv-test-media/clips/part-167/`의 1920x1080·24fps·130f MP4 1개와 `master.wav`만 사용했다(프로젝트 30fps, 클립 150f 배치).

| 조건 | 프레임 표시/스크럽 | 재생(WS 틱 기준) | 비고 |
|---|---|---|---|
| 일체형 320x180 (헤드리스) | PNG 프레임 6개 모두 200·서로 다른 해시, 스크럽 30회 p95 **33.8ms** | 121f, 드롭 **0**, 워밍업 드롭 0, 최대 A/V 드리프트 **10.7ms** | PNG 약 0.11~0.12MB |
| 일체형 1280x720 (헤드리스) | PNG 프레임 6개 모두 200·서로 다른 해시, 스크럽 30회 p95 **41.7ms** | 121f, 드롭 **0**, 워밍업 드롭 0, 최대 A/V 드리프트 **8.2ms** | PNG 약 1.17~1.33MB |
| 일체형 320x180 (실제 GUI+브라우저) | `<img>` naturalWidth 320 확인, 플레이헤드 0→35→71f 전진, 2초 샘플 60개 서로 다른 `src`(30fps), ArrowRight 5회 스텝 0→5f | 150f, 드롭 **0**, 최대 A/V 드리프트 **8.8ms**, 오디오 언더런 0 | 기본 기동 시 `surface_mode=embedded`, `detached_visible=false` |
| 분리형 320x180 (동일 GUI, 비교) | Metal `present` p95 3.0ms | 150f, 드롭 **1**, 최대 A/V 드리프트 **25.8ms** | 토글 시 `surface_mode=detached`, `detached_visible=true` |

- **토글·저장 실기**: 기본 기동(embedded) → 분리형 전환(`detached`, present 200·9.0ms) → `preview_prefs.json=detached` 저장 → 재기동 시 분리형 복원 확인 → 일체형 복귀 저장 → 재기동 시 일체형 복원 확인.
- **성능 해석**: 일체형은 프레임마다 HTTP PNG 렌더·인코딩·전송 비용이 붙는다(720p 스크럽 p95 41.7ms, PNG 약 1.2MB/프레임). 반면 150f 실제 재생 비교에서는 일체형이 드롭 0·최대 드리프트 8.8ms로 분리형(드롭 1·25.8ms)보다 나빠지지 않았다. 큰 캔버스에서 스크럽 지연이 더 커질 수 있으므로, 필요 시 프레임 캐시/바이너리 전송 최적화 여지가 있다.

## 4. 테스트·게이트

- `npm run check`: **0 errors** (기존 경고 8).
- `npx vitest run src`: **137 passed / 0 failed** (21 files; `MONTACUT_RUNTIME_CACHE` 및 `CARGO_TARGET_DIR` 지정).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13,403 passed / 0 failed** (신규 `tests/preview-integrated-default.test.mjs` 2건 포함).
- `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **50 passed / 0 failed** (lib 36 + platform_seam 7 + u12_integration 7; 신규 preview_prefs 테스트 포함).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 로그상 전 패키지 테스트 그룹 36개 `ok`, `htp_46cuts_readonly`는 별도 실행 **1/1 passed** (전체 일괄 실행은 해당 장시간 테스트에서 360초 타임아웃 후 단독 재실행).
- 민감정보 검사: 변경/추가 라인에서 이메일·전화/주민번호·토큰/비밀번호·IP·사용자 홈 절대경로 **0건**.
- 디스크 게이트: 종료 시 `/System/Volumes/Data` 여유 **6.2Gi** (≥6Gi).
