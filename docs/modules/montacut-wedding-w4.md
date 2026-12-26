# Montacut W4 — 예식장 상영 출력 프리셋 · 라우드니스 · 프리체크

W2 M1 레시피·W3 무드 LUT 위에 예식장 상영용 출력 규격을 잠그고, 라우드니스 측정·정규화,
출력 프리체크 패널, API/MCP/레시피 출력 실행·검증 리포트 조회를 연결한다.

## 1. 출력 프리셋 잠금

- 컨테이너: MP4 (`faststart`, `moov < mdat`)
- 비디오: H.264 **High@L4.2** (`profile=High`, `level=42`), **1920×1080**, **24fps**, yuv420p, bt709
- 레이트 컨트롤: **VBR 2-pass 18Mbps** (`-b:v 18M -maxrate 27M -bufsize 36M`, pass 1/2)
- 오디오: **AAC 48kHz stereo 320kbps** (macOS는 `aac_at` 사용, 그 외 `aac`)
- 블랙리더: 앞 3초(72f) + 뒤 3초(72f), 총 141초(3384f)
- 라우드니스: Integrated **-14 LUFS ±1.0**, True Peak **≤ -1.0 dBTP**, **ebur128** 측정·검증
- 프리셋은 `W4_OUTPUT_PRESET`으로 잠그며 `lock_output_preset`/`set_output_preset`은 항상 잠금 규격으로 복원한다.

### 사장님 시각 승인 대기 항목 분리

블랙리더·라우드니스·세이프존은 확정이 아닌 설정값으로 분리한다:
`pendingApproval: true`, `source: "PENDING_OWNER_VISUAL_APPROVAL"`.
UI `wedding-w4-pending`과 상태 `w4.pendingApproval`에 그대로 노출한다.

## 2. 라우드니스 측정·정규화·ebur128 리포트

- 순수 상태: `src/modules/montacut-wedding-w4.mjs` (`normalizeLoudnessReport`, `applyW4Action`)
- 호스트/실행: `desktop/src/wedding_output.rs` (`measure_and_normalize_loudness`, `run_w4_output`)
- 절차:
  1. 마스터 오디오를 `ffmpeg ebur128=peak=true`로 측정한다.
  2. `loudnorm` 2-pass(linear)로 -14 LUFS / TP -1.5dBTP(마진) 정규화 후 48kHz stereo PCM WAV로 저장한다.
  3. 정규화 WAV를 다시 `ebur128`로 검증해 `w4.loudness`에 저장한다(`pass`, `integratedLufs`, `truePeakDbtp`, `ebur128Report`).
  4. 출력 MP4 생성 후 최종 MP4를 다시 `ebur128`로 검증해 `w4.report.ebur128`에 저장한다.

## 3. 출력 프리체크 패널 (하나라도 실패하면 출력 차단)

`buildOutputPrecheck(state, workflow)`가 5개 체크를 계산하고, 실패 사유를 `reasons`로 표시한다.

1. `cuts` — 미통과 컷 0건 (워크플로우 26컷 전부 `approved`/`fallback`)
2. `blackLeader` — 블랙리더 앞뒤 각 3초(72f+72f), 141s/3384f
3. `safeZone` — 자막 세이프존 15%(1344×756) 설정
4. `subtitleCounter` — 자막 카운터 경고(10회 이상 앰버) 아님
5. `loudness` — ebur128 정규화/검증 리포트가 -14 LUFS ±1.0 · TP ≤ -1.0 dBTP 통과

- UI: `src/components/editor/WeddingBoard.svelte`의 `wedding-w4` 패널 — 프리셋 배지, 5개 체크리스트,
  실패 사유(`wedding-precheck-reasons`), 라우드니스 측정 버튼, 출력 실행 버튼(프리체크 실패 시 disabled),
  ffprobe+ebur128 검증 리포트 표시.
- 타임라인: `wedding-w4-timeline` 스트립에 출력 게이트/블랙리더/18Mbps/AAC 320k/라우드니스/출력 검증 상태를 연결한다.
- 저장: `wedding_state.json` 사이드카에 `w4` 프리셋·라우드니스·출력 리포트를 원자적으로 저장하고 재시작 후 복원한다.

## 4. API · MCP · 레시피

| transport | 호출 |
|---|---|
| API | `GET /api/wedding/output/precheck`, `POST /api/wedding/output/loudness`, `POST /api/wedding/output`, `GET /api/wedding/output/report` |
| API action | `POST /api/wedding/action` `{ "action": "measure_loudness" \| "run_output" \| "get_output_report" }` |
| MCP | `POST /api/mcp/tools/call` `{ "name": "montacut.wedding", "arguments": { "action": "run_output" } }` |
| 레시피 | `buildWeddingCall('recipe', action)` / `runWeddingRecipe(action, adapter)` / `applyWeddingRecipe(state, action)` |

- `run_output`은 서버에서 프리체크를 다시 검증하고 실패 시 HTTP 409 `WEDDING_OUTPUT_PRECHECK_FAILED`와 사유를 반환한다.
- 순수 액션: `lock_output_preset`, `set_loudness_report`, `clear_loudness_report`, `clear_output_report`. 출력 보고서는 서버가 게시 성공 후에만 저장하며 외부 액션으로 설정할 수 없다.
- 리포트 조회는 `GET /api/wedding/output/report`, `action: get_output_report`, MCP `montacut.wedding` 모두 동일한 `w4.report`를 반환한다.

## 5. 검증

- JS 단위 테스트: `tests/montacut-wedding-w4.test.mjs`
- Rust 단위 테스트: `desktop/src/wedding_host.rs` (`w4_output_preset_precheck_and_persistence`), `desktop/src/wedding_output.rs` (`parses_ebur128_summary`)
- 실앱 증거: `evidence/wedding-w4/verify.mjs`, `verify.json` — 12/12 PASS
  - `C09-precheck-panel.png` (1920×1080 프리체크 패널)
  - `C10-output-still-1.png` ~ `C10-output-still-3.png` (실제 출력 MP4 5s/70s/136s 스틸)
  - `C11-resumed-output-report.png` (재시작 후 W4 상태/리포트 유지)
  - `output/wedding_w4_output_report.json`, `output/wedding_w4_ebur128.txt`
  - 실제 141s MP4(약 308MB)는 `output/wedding_w4_final.mp4`에 보존(저장소 100MB 제한으로 gitignore)
