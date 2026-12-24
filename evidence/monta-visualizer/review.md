# 분리 검수 기록 — 사운드 비주얼라이저(p63)

- 검수 범위: `git diff` 전체(15개 수정 파일 + 5개 신규 파일 + evidence/docs), 실앱 캡처·출력물·테스트 로그
- 검수 방식: 구현자와 분리된 신규 패스로 diff를 처음부터 재독하고, `verify.mjs` 실앱 증거와 `verify.json` 수치를 대조했다. 별도 외부 리뷰어 세션은 이 환경에 없어 체크리스트 기반으로 기록한다.

## 발견·수정한 결함 (모두 재검증 완료)

1. **알파 WebM 프록시 손실**: 프록시 매니저가 비주얼라이저 WebM의 H.264 프록시를 만들어 프리뷰 알파가 사라지고 `libvpx-vp9` 디코드가 실패했다.
   - 수정: `.webm` 알파 자산은 프록시 조회·생성 대상에서 제외하고, `decode_rgba_scrub`는 `.webm`일 때만 `libvpx-vp9`를 명시한다.
   - 재검증: `verify.json.checks.previewCompositesClip`, `exportIncludesVisualizer`, `apiRecipeCreatesTransparentWebm` PASS.
2. **알파 합성 MP4 필터 그래프 `[vout]` 누락**: 오버레이만 있고 자막·효과 오버레이가 없을 때 최종 라벨이 `[vout]`으로 승격되지 않아 로컬 출력이 실패했다.
   - 수정: `render.rs`에서 오버레이 체인 최종 라벨을 조건부 `[vout]`으로 지정.
   - 재검증: `verify.json.checks.exportIncludesVisualizer` PASS, `run/out/sw_bitexact_a.mp4` 640×360 90f.
3. **래스터라이저 `clamp` 패닉**: 둥근 모서리 계산에서 `min > max` 부동소수 오차로 Rust 패닉(UI 클립 생성 500).
   - 수정: `xhi.max(xlo)`/`yhi.max(ylo)`로 경계 보정.
   - 재검증: UI 버튼 클립 생성 성공(`uiRenderCreatesClip`), Rust 단위 테스트 PASS.
4. **원형 스타일 와이드 rect 과소 표시**: 정규화 후 `min(w,h)` 반지름 때문에 72%×26% 밴드에서 원이 작았다.
   - 수정: 타원(ellipse) 반지름으로 확장(JS 캔버스/래스터·Rust 래스터 동일).
   - 재검증: `before-03-style-radial.png`, `styles-contact-sheet.png`.
5. **UI 디자인 결함**: 스타일 버튼 라벨 줄바꿈, 렌더 상태 문구 잘림 → 라벨 단축·줄바꿈 허용.
   - 재검증: `before-02-panel-controls.png`, `after-01-clip-on-timeline.png`.

## 회귀·안전성 점검

- p62 FFT 계약/기존 함수 시그니처 변경 없음(추가만 함). `tests/fft-analysis.test.mjs` 포함 전체 node 6,942건 통과.
- 기존 `video_overlay` PNG 오버레이 동작은 `.webm` 알파 자산에만 새 합성을 적용해 보존. desktop 88 lib + 31 integration 통과.
- `RenderPlan.overlay_segments`는 `#[serde(default, skip_serializing_if = "Vec::is_empty")]`로 기존 프로젝트 JSON/테스트와 호환. media export 4개 스위트 통과.
- `desktop/Cargo.lock` 원상 유지, protected baseline PASS.
- 비밀·인증정보 탐색 0건, MV 원본 무수정(합성 소재만 사용).

## 잔여 위험·후속

- 맥1 Python 원본 직접 대조 미완(저장소 미마운트).
- 네온 에이전트 직접 판정 미완(대리 체크리스트 7/7 PASS).
- 아주 긴 곡에서 브라우저 라이브 분석은 오디오 길이에 비례한다(현재 3초 소재 205ms). 필요 시 서버 분석 캐시 재사용으로 최적화 여지.

판정: **Blocker 0 · Major 0 · Minor 0 (수정 완료 기준)**
