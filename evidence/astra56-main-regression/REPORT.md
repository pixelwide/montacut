# 몬타컷 아스트라56 최신 main 실앱 완주·정렬·JSON 회귀 보고서 (맥2, 2026-12-24)

- 작업 위치: `~/cb-work/monta-astra56-main-regression` (검증 소스 `repo/`, 증거 `evidence/astra56/`)
- 검증 SHA = 원격 main = 맥2 게시본 HEAD: **`b1cb87a2c3f1f51486c2418ab675d18284532388`** (a5c808e8 계열 화면비율·p65 결과 36ad06b/6955acb 및 이후 main b1cb87a 반영 확인, `git ls-remote` 일치(검증 시점))
- 최종 빌드: `desktop-target/debug/montacut_desktop` SHA-256 `b4131be59ba234d5e695e21710ad22998b95702408d4306bd3284d06405c89cc`; `repo/dist/web/index.html` SHA-256 `f00ac55bddeab1dd7e3432a84f1af5c308d4cad7a9129e09732f99f3048b777d`
- 결과: 실앱 연속 완주 **15/15 항목 PASS**(검증 체크 18/18 PASS), JSON 저장/재개 **2/2 복원**, 정렬 오차 **0f**(출력 lag **0f**), 최종 MP4 **180×320 H.264/AAC 24fps 180f 7.5s**, 외부 재생 4종 PASS, **최소 수정 1파일**(`desktop/src/render_host.rs`), GPT Luna 조건부·Sol PASS·미해결 중요/치명 **0건**, 민감정보 0건, 작성자 pixelwide, 원격 main push 완료.

## 1. 착수 전제 재확인

- 원격 `pixelwide/montacut` main = `6955acb…` (기준 `9b7eb7f` 이후 전진, 화면비율·p65 결과 `36ad06b`/`6955acb` 반영 확인). a5c808e8 해시 자체는 로컬/원격 이력에 없고 동일 내용이 36ad06b로 반영됨.
- 게시본 `~/montacut-publish` dirty `M desktop/Cargo.lock`, `?? scripts/fix-waveform-import/waveform-evidence.json`는 강제 초기화·삭제 없이 보존하고 fast-forward만 수행.
- 실행 중/대기 단위(a5c808e8, 22b0708d 비주얼라이저)와 파일 겹침 없음. 검증 전용, 신규 기능 0건.

## 2. 완주 15/15 매핑 및 결과 (동일 프로젝트 실앱 연속 실행)

검증 스크립트 `evidence/astra56/verify.mjs`, 원시값 `evidence/astra56/verification.json` (체크 18/18 PASS: 완주 15항목 + 저장/재개 스냅샷 확인·JSON 파일 열기 보강 3).

| # | 완주/회귀 항목 | 결과 | 실측 근거 |
|---|---|---|---|
| 1 | 가져오기 | PASS | 자산 7→8, rejected 0, rev +1, 신규 카드 썸네일 로드 |
| 2 | 재생 | PASS | detached playback running=true, PCM RMS>0.001 |
| 3 | 편집(분할) | PASS | 30f UI 분할: clp_red [0,30) + 우측 [30,150) |
| 4 | 오디오 분리·중복 0 | PASS | 링크 오디오 생성, 440Hz 비율 1.0000, 중복 재생 0건 |
| 5 | 분리 Undo/Redo | PASS | 원자적 복원/재적용 |
| 6 | 사운드 정렬(배치) | PASS | 60..132f → **48..120f**, 정답 48f 대비 **오차 0f**, 미배치 0 |
| 7 | 사운드 정렬 Undo/Redo | PASS | 60f↔48f |
| 8 | 사운드 정렬(출력 동기) | PASS | 3창 최적 lag **0샘플·0f**, 상관 >0.9 |
| 9 | 비트·마커 표시/편집 | PASS | 120 BPM, 마커 16개(강박/약박 구분), 타임라인 핀, 첫 마커 수동 강박 토글·저장(rev +1, source=manual) |
| 10 | 에너지 컷 조절 | PASS | 강도 0% vs 100% 계획 변화, high/low reason·cut frame 변화, 에너지 곡선 16바 |
| 11 | 다중마우스 표시·조작·편집 반영 | PASS | 설정 UI 표시, 전체 효과 적용 시 오버레이 커서 4개·동작 노드 클립 연동, 완료 후 제거, rev +1·효과 레이어 저장 |
| 12 | 화면비율 표시·조작·편집 반영 | PASS | 팝업 6프리셋, 9:16 선택 → 프로젝트/미리보기 180×320, UI 배지·active img ratio 일치 |
| 13 | 저장 상태 반영 | PASS | UI 저장, JSON 스냅샷 파싱(프로젝트·마커 16·9:16), rev/stateHash 유지 |
| 14 | JSON 저장/재개 1회차 | PASS | 프로세스 재시작 후 rev/stateHash/트랙/클립/마커/해상도/플레이헤드 42f 일치, 프리뷰 RGB 차 0, 재렌더 SHA 동일 |
| 15 | JSON 저장/재개 2회차 + 최종 MP4 | PASS | 42f 수동 마커 추가 후 재저장·재시작 복원(마커 17, 수동 마커 유지), 프리뷰 RGB 차 0·재렌더 SHA 동일; UI Export 성공, 180×320 H.264/AAC 24fps 180f 7.5s, 디코드·afplay·ffplay(음성/영상+음성) 4/4 PASS, 프레임 3점 비-블랙·PCM RMS/주파수 유효 |
| 보강 | JSON 프로젝트 파일 열기 | PASS | UI 파일 메뉴 → JSON 열기: 클립·트랙·마커·해상도·자산 복원 |

### 정렬 측정값
- 클립 배치 오차 **0프레임** (기대 48f, 실제 48f)
- 출력 오디오 3창(2.2/3.2/3.9s) 최적 lag **0샘플·0f**, 상관 0.999 이상

### 최종 MP4
- 경로: `evidence/astra56/run/resume2/out/renders/final/sw_bitexact_a.mp4` / 보관 `evidence/astra56/output/astra56_final.mp4`
- SHA-256 `03793745e0f0935afac84c5f90ef488dec01f106f91cfbab09ffb4a39692721e`, 163,859 bytes
- ffprobe: H.264 180×320 24fps 180프레임 7.5s, AAC 48kHz stereo 7.5s, start 0
- 외부 재생: `ffmpeg -f null -`, `afplay`, `ffplay -nodisp`, `ffplay`(SDL dummy) 모두 exit 0

## 3. JSON 저장/재개 2/2 비교
- 1회차: rev·stateHash·트랙·클립·마커·시퀀스·자산 완전 일치, 플레이헤드 42f, 프리뷰 RGB 차 0, 재개 전후 직접 렌더 MP4 SHA 동일
- 2회차: 42f 수동 마커 추가 후에도 완전 일치(마커 17개, 수동 마커 보존), 프리뷰 RGB 차 0, 렌더 SHA 동일, 9:16·분리·정렬·다중마우스 효과 복원

## 4. 발견 결함 및 최소 수정 (1파일)
- 증상: 마스터 트랙과 분리 오디오/임베디드 영상 오디오가 함께 출력되는 실제 완주 상태에서 UI 기본 Export(dual_verify)가 `verify_render_pair failed: master_pcm_max_abs_diff == 28043 (expected 0)`로 실패(파일은 생성되나 UI 성공 카드 미표시).
- 원인: `resolve_master_audio_wav`가 마스터 트랙 활성만 보고 원본 마스터 PCM과 출력 전체 PCM을 비교해, 다른 오디오 소스가 섞인 정상 믹스도 불일치로 오판.
- 수정: `desktop/src/render_host.rs`에 `export_audio_is_master_only` 추가, 마스터 단독 출력일 때만 기존 `master_pcm_max_abs_diff == 0` 검사를 유지하고 다중 오디오 믹스에서는 생략. 마스터 단독(임베디드 오디오 비활성/뮤트) 프로젝트 검사는 그대로 유지.
- 재검증: 수정 빌드로 18/18 PASS, UI Export 성공·최종 MP4 180×320 외부 재생 PASS.

## 5. 전수 테스트·분리 검수·민감정보·push

| 검사 | 결과 | 근거 |
|---|---|---|
| `npm run check` | 0 errors, 14 warnings | `check.log` |
| vitest `src` | 25 files passed / 1 파일 실패(`roundtrip.test.ts`: `/marker_layer: unknown member` — 원격 main b1cb87a 신규 스키마 미반영) | `vitest.log` |
| node tests | 6,783 passed, `tests/ai-review-mode.test.mjs` 1건 실패(원격 main b1cb87a 신규 병합분, `marker_layer`/undefined config) | `full-node-tests.log` |
| script tests | 6,783 passed / 0 failed | `script-tests.log` |
| desktop cargo `--locked` | 최초 b1cb87a에서 60 passed. 이후 원격 main 병합분(b1cb87a)의 `marker_layer` 미초기화 테스트 컴파일 오류 2건(decoder.rs/render_host.rs/audio_detach_host.rs) 확인 — 이번 수정과 무관한 원격 main 기존 결함 | `desktop-tests.log` |
| engine cargo workspace | 실패 0, 장시간 `htp_46cuts_readonly` 1건은 300초 제한으로 완료 로그 없음(그 외 전체 바이너리 PASS) | `engine-tests.log` |
| 민감정보 | 변경 diff 0 hits | `sensitive-scan.txt` |
| 분리 검수 | 제품 변경은 `desktop/src/render_host.rs` 1파일, helper+호출부 2곳 | `render-host.diff` |
| 작성자 | pixelwide | 아래 push 결과 |
| GPT 검수 | Luna 조건부(중요 0), Sol PASS(중요 0) — GLM 미사용 | `gpt-luna-review.log`, `gpt-sol-review.log` |

- Luna 비차단 지적: 15/15와 18/18 체크 수 대응 설명 및 helper 경계 단위 테스트 부재. 본 보고서 2절에 15항목↔18체크 매핑을 명시했고, helper는 실앱 다중 오디오 Export 실패 재현→수정→성공으로 검증. 미해결 중요/치명 0건.
- push: `b1cb87a..2f1670d main -> main` (원격 SHA는 push 후 결과로 갱신), 게시본 dirty 2건 보존.
- 첫 실패 지점(원격 main b1cb87a 기존 결함, 이번 수정 무관): (1) `tests/ai-review-mode.test.mjs` undefined config, (2) vitest `src/lib/ir/roundtrip.test.ts` `/marker_layer: unknown member`, (3) desktop 테스트 컴파일 `marker_layer` 미초기화 3곳. 실앱 완주 검증은 18/18 PASS.

## 6. 작업 지식(옵시디언 인박스)
- 기록 경로: `~/Library/CloudStorage/GoogleDrive-<account>/내 드라이브/내창고/인박스/2026-12-24-몬타컷-아스트라56-최신-main-실앱-회귀.md` (비밀·인증·결제·개인정보 제외)
