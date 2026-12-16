# U13-P2 완료 보고 — 코덱 프로파일 · 3-OS 자막 폰트 탐색 · FFmpeg 경로/이스케이프 추상화

1. **기준선 / 워커 / 기계**
   - 기준 커밋(`before`): `18395cd` (`par/cb-u13p2`)
   - 완료 커밋(`after`): 이 문서를 포함한 `feat(par-cb): u13-p2 codec profile, font resolve, path escape` 커밋 (정확한 해시는 `design-collab/CB-U13P2-DONE.md`에 기록)
   - 워커 라인: `DeepSeek-B` (CoralBricks DeepSeek)
   - 작업 기계: `mac1-worker` / 검증 기계: 로컬 `cargo test -p montacut-media` 단위·통합 테스트 실행 (맥 2호기 Muse 고속 검수는 동일 명령으로 재확인 대기)

2. **변경 파일 목록 (§2.2 배타 소유권 위반 0건)**
   - 신규: `engine/crates/montacut-media/src/codec_profile.rs`
   - 신규: `engine/crates/montacut-media/src/font_resolve.rs`
   - 신규: `engine/crates/montacut-media/src/path_escape.rs`
   - 신규: `engine/crates/montacut-media/tests/codec_and_font_profile.rs`
   - 신규: `engine/crates/montacut-media/tests/path_portability.rs`
   - 신규: `docs/U13-P2-DONE.md`
   - 수정 허용 범위 최소 연결: `engine/crates/montacut-media/src/{lib,render,subtitle_png}.rs`
   - `engine/crates/montacut-{ir,core,cli,bench,solver}/**`, `src/**`, `desktop/**`, 보호 파일 9종 무수정
   - `node scripts/u13/verify_protected_hashes.mjs` → `PROTECTED_HASHES_OK checked=9 matched=9`, 종료코드 `0`

3. **구현 요약**
   - **`codec_profile.rs`**: `CodecBackend` 8종(`SwLibx264BitExact`, `SwOpenH264` D10 대안 기본 비활성, `HwVideoToolbox`, `HwNvenc`, `HwQsv`, `HwAmf`, `HwVaapi`, `HwMediaFoundation`), OS별 `CodecProfile`(HW 우선순위 + SW 폴백 분리), `ffmpeg -hide_banner -encoders`/`-hwaccels` 파서·프로브, `select_hw_encoder()`(macOS `HwVideoToolbox` 기존 동작, Windows NVENC→QSV→AMF→MediaFoundation, Linux NVENC→VAAPI→QSV, 부재 시 `MediaError::HwEncoderUnavailable` 실패-닫힘). `render.rs`의 직접 `"h264_videotoolbox"`/`"libx264"` 문자열을 `CodecBackend::ffmpeg_args()`로 치환(인자 순서·값 100% 동일).
   - **`font_resolve.rs` + `subtitle_png.rs`**: `MONTACUT_SUBTITLE_FONT_PATH`(파일 실존 시) → OS 기본 후보(macOS `AppleSDGothicNeo.ttc`, Windows `malgun.ttf`/`malgunbd.ttf`, Linux Noto CJK/NanumGothic 3경로) → `montacut_fallback_5x7`. 비-macOS 비트맵 폴백에서 한글(AC00..D7A3) 등 비-ASCII 글리프를 `missing_glyph_count`/`missing_glyphs`로 정확히 계수하고 `SubtitleCheckMetrics.font_fallback_unverified = true` 반환. macOS 폰트 식별자·해시·경로 및 CoreText 래스터 경로 무변경. Windows/Linux 실제 TTF 픽셀 래스터는 `WIN_LINUX_SUBTITLE_RASTER_UNVERIFIED` 상수로 명시.
   - **`path_escape.rs` + `lib.rs`**: `resolve_tool_bin()`이 `MONTACUT_FFMPEG_BIN`/`MONTACUT_FFPROBE_BIN` 우선 → PATH 이름(`ffmpeg`/`ffprobe`, Windows `.exe`) 폴백. `run_tool()`이 이를 사용. `escape_ffmpeg_filter_path()`가 Windows `\`→`/` 및 드라이브 콜론 `C:/...`→`C\:/...` 순수 변환.

4. **검증 결과**
   - 맥 1호기 정적 점검: `git diff --check` 통과, 금지 경로 `git diff --name-only` 0건, `verify_protected_hashes.mjs` 9/9 일치.
   - 로컬 크레이트 테스트(오프라인·잠금, 공유 타겟 재사용):
     - `cargo test -p montacut-media --test codec_and_font_profile --test path_portability --locked --offline` → 종료코드 `0` (9 + 3 = 12 passed)
     - `cargo test -p montacut-media --lib --locked --offline` → 종료코드 `0` (8 passed)
     - `cargo test -p montacut-media --test render_and_verify_dual --test shorts_916_render_and_mix --locked --offline` → 종료코드 `0` (2 + 1 = 3 passed; macOS SW/HW VideoToolbox 듀얼 렌더·한글 자막·9:16 믹스 회귀 통과)
   - 맥 2호기 고속 검수 명령(§3.2, Muse 재확인용):
     ```bash
     set -euo pipefail
     export CARGO_NET_OFFLINE=true CARGO_TARGET_DIR=/Volumes/montacut-vol/cache/montacut-cargo-target
     (cd engine && cargo test -p montacut-media --test codec_and_font_profile --test path_portability --locked --offline)
     (cd engine && cargo test -p montacut-media --test render_and_verify_dual --test shorts_916_render_and_mix --locked --offline)
     ```
   - `montacut-vol` 잔여 용량: 본 머신에 `/Volumes/montacut-vol` 미마운트로 Muse 실행 시 `df -k /Volumes/montacut-vol >= 6 GiB` 확인 필요.

5. **실기 미검증 항목 (`UNVERIFIED` — 추정 PASS 0건)**

   | 항목 | 상태 | 근거 |
   |---|---|---|
   | Windows NVENC/QSV/AMF/MediaFoundation 실인코드 `HwDecodeExact` | `UNVERIFIED` | 파서·우선순위·실패-닫힘 계약만 단위 테스트, Windows 실기 없음 |
   | Linux NVENC/VAAPI/QSV 실인코드 `HwDecodeExact` | `UNVERIFIED` | 파서·우선순위·실패-닫힘 계약만 단위 테스트, Linux 실기 없음 |
   | Windows `malgun.ttf` / Linux Noto CJK·NanumGothic 실픽셀 자막 래스터 | `WIN_LINUX_SUBTITLE_RASTER_UNVERIFIED` | 경로 탐색·글리프 누락 계수·폴백 플래그만 검증, TTF 래스터 엔진은 U13-H1/ADR 대기 |
   | Windows `.exe` 도구 탐색 및 필터그래프 이스케이프 실동작 | `UNVERIFIED` | 순수 함수·macOS 경로 문자열 입력으로 로직 검증 |
   | Windows/Linux 실기 GUI·IME·코덱·자막 통합 | `UNVERIFIED` | U13-H1 실기 전까지 고정 |

6. **D10 비결정 준수 확인**
   - 이름·공개·라이선스·비용·배포 결정 0건 (`SwOpenH264`는 D10 대안 슬롯으로만 정의, 기본 비활성).
   - 삭제·배포·유료·외부 발송·공개·Hide·비밀/개인정보 입력 0건. 네트워크 호출 0건.
