# 몬타컷 맥2 GUI 재검증 차단 수정 보고서 (기준 main `384e9b2`)

작성: pixelwide / 맥2 / 작업 브랜치 `fix/monta-mac2-gui-fix-384e9b2` (main 직접 수정·push 없음)

## 1. 삽입 버튼 `CONFLICT_SOURCE_SHORTAGE`

- **원인**: 프로젝트는 30fps인데 테스트 영상 자산은 24fps(159f, 6.625초)다. `MediaBin`과 `sourceEditIntents`가 자산 길이를 30fps로 반올림해 199f로 계산했다. 199f@30 = 6.633초로 자산 길이를 넘어 엔진이 `CONFLICT_SOURCE_SHORTAGE`로 거부했다. 또한 24fps 자산의 `src_range`를 30fps 격자 임의 프레임으로 보내면 IR `validate_project`의 `OFF_GRID`에 걸려 스냅샷·재개가 깨졌다.
- **수정**
  - `src/lib/editor/sourceEditIntents.ts`: `assetSourceFrameStep`(두 프레임률의 공통 격자, 24/30이면 5프레임), `assetDurationFrames`(내림 + 공통 격자 스냅, 159f@24 → 195f@30), `normalizeSourceRangeToAssetGrid` 추가.
  - `src/components/editor/MediaBin.svelte`: 기본 소스 범위/삽입·덮어쓰기·드래그 범위를 위 공통 격자로 계산·정규화.
- **테스트**: `sourceEditIntents.test.ts`에 24fps/30fps 159f→195f 및 명시 범위 스냅 회귀 테스트 추가. Chrome 실기: 삽입 후 `rev=3`, 클립 195f 생성, 게이트 PASS 확인.

## 2. 재생 버튼·Space `running=false`, 플레이헤드 불변

- **원인**: 재생 엔진/API 스레드 자체 결함은 아니었다. 삽입 거부로 `ConflictModal`이 열린 상태에서는 모달 가드가 Space를 막고 backdrop이 재생 버튼 클릭을 가로채 요청이 서버에 도달하지 않아 `running=false`, 플레이헤드 불변이었다. 클린 store의 Chrome(헤드리스 서버) 표면에서는 재생 스레드가 정상 동작했다. 네이티브 분리 Metal 표면은 별도 경로이며 이번 차단은 Chrome 표면의 UI 입력 차단에서 재현됐다.
- **수정**: 1번 삽입 성공으로 거부 모달이 열리지 않게 했고, 아래 3번의 모달/툴바 겹침 처리로 차단 상태에서도 transport·출력 버튼이 동작하도록 정리.
- **테스트**: Chrome 실기에서 재생 버튼 클릭 후 `running=true`, 플레이헤드 13→148f 전진, Space 토글 후 `running=true` 및 플레이헤드 전진, 정지 후 `running=false` 확인.

## 3. 로컬 출력 차단 상태 모달 미진입

- **원인**: 1번의 `OFF_GRID`로 Pre-Render Gate가 차단되고, 다른 z60 모달(사운드 정렬/충돌) backdrop이 상단 툴바를 덮어 `로컬 출력` 클릭이 전달되지 않았다. ExportModal 자체는 `preRenderGate.ok=false`여도 렌더링하도록 되어 있었다.
- **수정**: `src/components/editor/EditorShell.svelte`에 `openExportModal()`을 두어 파일 메뉴/사운드 정렬 모달을 닫고 출력 모달을 열며, 상단 툴바 z-index를 z60 backdrop 위(66)·ExportModal(70) 아래로 올렸다. 차단 필·툴바 버튼·Inspector 열기 경로 모두 이 헬퍼 사용.
- **테스트**: `tests/gui-hand-fix.test.mjs`에 차단 상태 모달 진입 회귀 테스트 추가. Chrome 실기에서 PASS 상태 모달 진입 및 `run-local-render-btn` 활성, 차단 상태(`BLOCKED`)에서도 차단 필·툴바 양쪽 모달 진입 확인.

## 4. 재개 시 store `op_log` session_hash mismatch

- **원인(제품 결함 2건, 셋업 아님)**
  1. `ProjectHost`는 gen-1 스냅샷 생성 후 읽기 전용 A/B 기본 브랜치 2개를 메모리에 등록하지만, 이 브랜치는 op_log에 기록되지 않는다. 그런데 `oplog_session_summary_hash`는 `branch_count`를 포함한다. GUI 편집은 `save_snapshot=false`라 op_log 꼬리 재생이 필요한데, 재개 시 기본 브랜치를 복원하기 전에 재생해 `branch_count 0 ≠ 2`로 `post-replay session_hash mismatch at log_seq 1`이 발생했다.
  2. 앞선 1번의 소스 범위 격자 문제로 스냅샷/재생 프로젝트에 `OFF_GRID`가 생겨 스냅샷이 격리되고 op_log 재생까지 실패했다.
- **수정**: `engine/crates/montacut-core/src/store.rs`에 `open_store_with_session_init` 추가(스냅샷 로드 후 op_log 꼬리 재생 전에 세션 초기화 콜백 실행). `desktop/src/project_host.rs`의 초기 열기·폴백·저장소 재개 경로에서 `register_default_readonly_ab`를 콜백으로 전달. 1번 수정으로 새 편집의 `src_range`가 격자에 맞는다.
- **테스트**: `store_persistence_and_migration.rs`에 비로그 기본 브랜치가 있는 꼬리 재생 회귀 테스트 추가(콜백 없으면 `CorruptLog`, 있으면 재생 성공·해시 일치). Chrome 실기에서 삽입 후 재개 성공, 서버 프로세스 재시작 후 동일 store 재개 성공(rev=3, 클립 1, 게이트 PASS). 수정 전 바이너리로 같은 store를 열면 `post-replay session_hash mismatch at log_seq 1` 재현 확인.

## 5. 전체 테스트·검증 결과

- `npm run check`: **0 errors** (기존 경고 8).
- `npx vitest run src`: **136 passed / 0 failed** (`CARGO_TARGET_DIR` 로컬, `MONTACUT_RUNTIME_CACHE` 여유 볼륨 지정).
- `node --test "tests/**/*.test.mjs" "scripts/**/*.test.mjs"`: **13395 passed / 0 failed**.
- `cargo test --manifest-path desktop/Cargo.toml --locked --offline`: **49 passed / 0 failed** (lib 35 + platform_seam 7 + u12_integration 7).
- `cargo test --manifest-path engine/Cargo.toml --workspace --locked --offline`: 전 패키지 통과. 기본 외부 캐시 볼륨이 가득 차 `htp_46cuts_readonly`만 실패해 `MONTACUT_RUNTIME_CACHE`/`MONTACUT_U05_CACHE`를 여유 볼륨으로 지정해 재실행, 해당 테스트 1/1 및 전체 크레이트 테스트 통과 확인.
- GUI 검증: `~/cb-work/mv-test-media/` 소재만 사용, 헤드리스 서버 + Chrome에서 삽입/재생(버튼·Space)/로컬 출력 모달(차단 포함)/저장소 재개·프로세스 재시작 재개 확인.
- 민감정보 검사: 추가/변경 라인에서 이메일·토큰/비밀번호·IP·전화/주민번호·사용자 홈 경로 **0건**.
- 디스크 게이트: 종료 시 `/` 여유 **7.9Gi** (≥6Gi).
