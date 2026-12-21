# Montacut 사용자 가이드 (초안)

> 기준: 이 워크트리(`par/cb-userguide`)의 소스·문서·키맵 프리셋. 실제 기기/실작품/배포 인수는 별도 증거로 판정하며, 이 문서는 하지 않은 검증을 통과로 쓰지 않는다.
> 작성 시점의 사람 확인 23건(`H-01`~`H-04`, `M-01`~`M-05`, `C-01`~`C-02`, `R-01`~`R-03`, `S-01`~`S-05`, `L2-01`~`L2-04`)은 모두 `PENDING_HUMAN_CHECK`다.

## 상태 표기

| 표기 | 뜻 |
| --- | --- |
| **구현됨** | 소스와 자동/합성 검증 경로가 있다. 사람 확인이나 실기기 검증을 뜻하지는 않는다. |
| **사람 확인 대기** | 기능은 있으나 `PENDING_HUMAN_CHECK`, `PENDING_MAC2_REVERIFY`, `NOT_RUN` 등 실창·실작품·실기기 확인이 남아 있다. |
| **예정** | 아직 구현되지 않았거나 계획 단계다. |

---

## 1. 시작하기

**구현 상태: 구현됨(소스·빌드·macOS 실창 경로) / 사람 확인 대기(실사용 조작감, Windows·Linux 실기)**

### 준비물
- Node.js·npm, Rust 툴체인(데스크톱 호스트 빌드용)
- `ffmpeg`·`ffprobe` (미디어 프로브·프리뷰·로컬 렌더용). PATH에 없으면 `MONTACUT_FFMPEG_BIN`·`MONTACUT_FFPROBE_BIN`으로 경로를 지정한다.
- 기본 검증 환경은 macOS Apple Silicon이다. Windows/Linux 경로·IME·코덱·자막 래스터는 코드가 있으나 실기 미검증이다.

### 빌드와 실행
```sh
npm ci
npm run check
npm test
npm run build:web
cargo build --manifest-path desktop/Cargo.toml --release --bin montacut_desktop
```
리포지토리 루트에서 실행한다(시편 상대 경로 때문).
```sh
./desktop/target/release/montacut_desktop \
  --project fixtures/synthetic/exchange/mv_v0.project.json \
  --media-root <미디어_루트>
```
`CARGO_TARGET_DIR`를 설정했다면 그 아래 `release/montacut_desktop`을 실행한다. 주요 실행 옵션:
- `--project <json>`: 열 프로젝트 JSON
- `--store-dir <dir>`: 저장소(세대 스냅샷) 디렉터리. 기존 `CURRENT`/`generations`가 있으면 복구 경로로 연다.
- `--media-root <dir>`: 원본 미디어 기준 루트
- `--out-dir <dir>`: 로컬 출력 기본 디렉터리
- `--keymap-file <json>`: 사용자 키맵 파일 경로
- `--manifest-dir <dir>`: `playback_manifest.json`(TL400/TL500 시편·매니페스트) 경로
- `--surface embedded|detached`: 미리보기 표면 모드(기본 `embedded` 앱 일체형, `detached`는 분리 Metal 창). `--surface`를 생략하면 뷰어 토글로 저장한 선택(`preview_prefs.json`)을 복원한다.
- `--no-scrub-cache`: 스크럽 LRU 캐시 비활성화

### 화면 구성
상단 툴바(rev/감사 순번, 저장 상태, Pre-Render Gate, Undo/Redo/저장/로컬 출력/키맵/후보 검토/H-01~04 대기·시편), 소스함(Media Bin), 뷰어, 인스펙터, 후보 검토 패널, 타임라인으로 구성된다.

웹만 실행하면 `/reference`(U01 로컬 저장 참고 화면)는 동작하지만, 편집기(`/`)는 Rust `montacut_desktop` 호스트의 `/api/bootstrap`에 연결되어야 한다. 호스트가 없으면 "Montacut 수동 편집기 호스트 대기 중" 카드가 보인다.

**사람 확인 대기:** `H-01`(리타임·립싱크·한글 IME), `H-02`(다해상도 가독성·90% Safe Area), `H-03`(실제 조작감·60초 A/V), `H-04`(MV/Shorts 종횡비). Windows/Linux 실기 GUI·IME는 미검증.

---

## 2. 프로젝트 열기

**구현 상태: 구현됨(CLI 열기·저장소 복구·시편 전환·저장) / 사람 확인 대기(실작품 재개) / 예정(UI 파일 선택기)**

### 새 프로젝트 열기
1. 프로젝트 JSON과 미디어 루트를 준비한다.
2. `montacut_desktop --project <project.json> --media-root <dir> --store-dir <store_dir>`로 실행한다.
   - `--store-dir`에 기존 저장소(`CURRENT` 또는 `generations`)가 있으면 저장소 복구가 우선한다.
   - `--store-dir`를 지정하지 않고 `--project`만 주면 캐시 아래 `stores/active`에 관리 저장소를 만든다.
3. 인자 없이 실행하면 현재 작업 디렉터리의 `fixtures/synthetic/exchange/mv_v0.project.json`을 폴백으로 연다. 다른 디렉터리에서 실행하면 폴백을 찾지 못해 실패할 수 있다.

### 저장·복구
- 툴바 **저장** 또는 `Cmd+S`(Windows/Linux `Ctrl+S`)로 세대 스냅샷을 저장한다. 툴바에 `미저장 변경 있음`/`저장 동기화됨`과 `rev`, `audit`가 표시된다.
- 프로젝트 저장소는 적용 직전 확정 포인터 캡처, op_log 추가·fsync, 임시 스냅샷 기록·fsync, 원자 교체 순서를 사용한다. 손상본은 보존한다.
- 저장소 재열기 API(`/api/project/reopen_store`)와 재열기 후 Undo/Redo 검증 하네스는 구현됨이다. **화면의 재열기 버튼은 아직 없다(예정).**
- `/reference`의 로컬 저장 예제는 손상 스냅샷을 보존하며, 원본 내려받기 또는 사용자가 확인한 뒤 지우기만 제공한다.

### 시편 불러오기
상단 **H-01~04 대기 · 시편** 버튼을 열면 H-04 카드에서 다음 시편을 불러올 수 있다.
- `MV 900f (1344×768)` → `mv_v0.project.json`
- `Shorts 450f (1080×1920)` → `shorts.project.json`
- `TL400`·`TL500` → `--manifest-dir`의 `playback_manifest.json`이 있어야 한다. 없으면 오류가 난다.
- 시편을 불러오면 현재 세션이 새 프로젝트로 교체되고 캐시 아래 `stores/<project_id>`가 다시 만들어질 수 있으므로, 필요한 변경은 먼저 저장한다.

### API 열기(UI 미연결)
`POST /api/project/open`(`{"path": "..."}`)과 클라이언트 함수 `openProjectPath`가 있으나 화면 버튼은 없다. 파일 선택 대화상자로 프로젝트를 여는 UI는 **예정**이다.

**사람 확인 대기:** 실제 곡·승인 사본으로 저장→종료→재개→출력 완주(`U12b`/`U12c`, `M-01`~`M-05`, `L2-01`~`L2-04`).

---

## 3. 클립 가져오기

**구현 상태: 구현됨(자산 인제스트 CLI, Media Bin 삽입·덮어쓰기·동일길이 교체·드래그 배치, 재연결, ACT-14/15/16 단축키 삽입·덮어쓰기·동일길이 교체) / 사람 확인 대기(실사용감) / 예정(앱 내 파일 선택 가져오기 대화상자)**

### 새 미디어를 프로젝트 자산 풀에 넣기
앱 안의 "파일 열기" 대화상자는 아직 없다(**예정**). 현재는 `montacut-cli ingest`로 매니페스트를 프로젝트로 인제스트한 뒤 그 프로젝트 JSON을 연다.
```sh
montacut-cli ingest \
  --media-root <미디어_루트> \
  --manifest <ingest_manifest.json> \
  --out-project <project.json> \
  [--cache-dir <캐시>] [--proxies] [--waveforms]
```
인제스트는 `ffprobe` 기반 프로브, 원본 해시·길이·타임베이스 확인, 프록시·파형 생성(옵션)을 수행한다. 자산 풀 상태는 `active_valid`, `reserve_unselected`, `unusable_quarantined`, `reference_isolated`로 구분되며, 불량·격리 자산은 목록에 보존되지만 명시 승격 전에는 편집·후보·출력 참조가 거부된다.

### 타임라인에 배치하기
소스함(Media Bin)에서 자산을 검색·역할/풀 필터로 찾고 선택한다.
1. **In(f)/Out(f)**로 사용할 소스 구간을 정한다.
2. 대상 트랙을 선택하지 않으면 미디어 종류에 맞는 기본 트랙(비가이드 오디오 우선, 없으면 오디오/비디오 트랙)이 쓰인다.
3. **삽입**은 플레이헤드에 삽입, **덮어쓰기**는 플레이헤드부터 같은 길이 구간을 덮어쓴다. **동일길이 교체**는 선택 클립 길이에 맞춰 새 자산 구간으로 교체한다.
4. 상단 툴바의 **소스** 선택에서 자산을 고른 뒤 키맵 단축키로도 실행할 수 있다(ACT-14 삽입, ACT-15 덮어쓰기, ACT-16 동일길이 교체 · **구현 완료, 사람 확인 대기: 실사용감**). 소스 구간은 In/Out(ACT-09/10)이 둘 다 있고 유효하면 그 구간, 아니면 에셋 전체를 사용한다. 소스 에셋을 선택하지 않았거나 대상 클립이 없으면 상태 배너로 안내한다.
5. 자산 카드를 타임라인 트랙으로 드래그해 배치할 수도 있다.

격리·예비 자산 카드에는 **active_valid 명시 승격** 버튼이 표시된다. `offline`/해시 불일치 등 상태 경고가 있는 자산은 재연결 상자를 연다.

### 원본 재연결
1. `media_root` 기준 상대 경로를 입력한다.
2. **Dry-Run 검사**로 결과를 먼저 확인한다.
3. **원본 재연결**로 커밋한다. 해시 불일치, 미디어 종류 불일치, 타임베이스 불일치, 길이 부족은 실패-닫힘으로 거부되고 프로젝트 상태·해시는 변하지 않는다.
4. 오디오 파형은 가시 구간·줌 LOD(256/1024/4096)에 따라 지연 로드된다.

**사람 확인 대기:** 실제 승인 사본 46컷/전곡/쇼츠 인제스트와 재연결 실사용(`M-01`~`M-05`, `U12-R01`~`R02`는 `NOT_RUN`).

---

## 4. 후보 생성·비교·채택

**구현 상태: 구현됨(로컬 3단 솔버, 읽기 전용 A/B 비교, 부분 채택·거절·재비교, 충돌 모달) / 사람 확인 대기(실곡 2차 수정·체감 품질)**

### 후보 생성
상단 **후보 검토 (U10)**을 열고 **후보 생성 (Solve)**을 누른다.
- 솔버는 로컬·오프라인·결정적이다(네트워크/AI 모델 호출 없음).
  1. Stage 1: 비트·오프셋·태그·보컬 앵커 정리, 격리/오프라인/비선택 자산 제외
  2. Stage 2: 규칙셋 검증과 오프라인 A/B 규칙 플래너(플러그인 실패 시 폴백)
  3. Stage 3: 결정적 제약 탐색(예산 100,000 노드), 후보별 적용·15불변식·프레임 맵 해시 검증
- 결과: A/B 후보, `SingleSolution`(대체 B 비활성), `NoSolution`(사유·제외 소스·완화 제안·수동 대안 표시), `RulesetLintFailed`.
- **MV-R1 팩 로드**는 검토 팩을 읽어오며 개정(`rev`)은 바꾸지 않는다.

### 비교
- 뷰어 A/B 바 또는 `Ctrl+1/2/3`(원안/A/B, Windows·Linux는 `Alt+1/2/3` 보조)으로 같은 헤드의 원안·후보를 읽기 전용 전환한다. 전환만으로 개정·선택·플레이헤드가 바뀌지 않는다.
- 후보 검토 패널의 브런치 탭에서 `Orig (Base)`와 후보를 오간다. 타임라인에는 허용 범위, 번들 범위, diff/컷 경계, `HARD_LOCK`/`AI_GUARD` 및 예측 잠금, `<=3f` 플래시 조각, 교차 경계 종속 마커가 읽기 전용 오버레이로 표시된다.
- 번들 카드에서 체크박스로 부분 선택하고 `Accept`/`Reject`/`Undecided`를 정한다. 의존 번들이 빠지면 **함께 선택** 버튼이 뜬다. `<=3f` 짧은 조각은 체크박스로 허용 확인을 해야 한다.
- **Diff 시뮬레이션**은 선택 번들만 적용했을 때의 허용 범위 외 프레임 diff, 금지 레일 누출, 진단을 보여준다.

### 채택·거절·재비교
- **선택 번들 적용 (Apply · N)**은 선택한 번들만 적용하고 나머지는 거절로 표시한다. 성공하면 새 개정과 함께 `AI_GUARD` 자동 잠금이 등록되고 단일 Undo 이력이 남는다.
- 적용 중 `ReviewPending`/`Rejected`가 나오면 충돌 모달이 뜬다. `<=3f 플래시 허용 후 적용` 또는 **현재 개정 기준 재비교**를 선택할 수 있다. 모달을 닫으면(`Esc` 포함) 선택·플레이헤드·타임라인 포커스가 복원되고, 거부 시 6종 상태(개정·해시·이력 등)는 변하지 않는다.
- 브런치가 오래된 개정(`STALE`)이면 적용 버튼이 비활성화되고 재비교 후 다시 선택한다.
- **후보 전체 거부**는 거절 기록만 남기며 `state_hash`는 변하지 않는다.
- `NoSolution`/`SingleSolution`/`BaselineComparison`(기준안 대비 비교표)도 패널에 표시된다.

**사람 확인 대기:** `C-01`~`C-02`, `R-01`~`R-03`, 실제 HTP 후렴 2차 수정(`U10-A08`, 승인 사본 미제공으로 `NOT_RUN`).

---

## 5. 잠금

**구현 상태: 구현됨(수동 HARD_LOCK/AI_GUARD, 자동 잠금, 충돌 진단·복원) / 사람 확인 대기(체감 보호·경고 이해도)**

### 수동 잠금
- 타임라인에서 클립을 선택하고 인스펙터의 **HARD_LOCK 설정** 또는 **AI_GUARD 설정**을 누른다. 인스펙터에는 선택 클립에 걸린 잠금 목록이 표시되고 `HARD_LOCK`은 **해제** 버튼으로 푼다.
- 단축키 `Cmd+L`(Windows/Linux `Ctrl+L`)은 선택(없으면 플레이헤드/선택 트랙의 첫) 클립의 `HARD_LOCK`을 토글한다.
- `HARD_LOCK`은 명시 해제 전까지 편집을 차단한다. `AI_GUARD`는 직접 수동 재편집 시 해당 지문만 갱신하고 간접 침범은 막는다. 잠금은 트랙·클립·시간 범위·에지와 동기 정책·허용 오차·속도/리플 허용 여부 등 제약을 가진다.

### 충돌과 검토 대기
- 잠금 침범·동기 드리프트·소스 부족·미승인 배속·부족분 채우기 등은 `Rejected`로 거부되고 편집 전 상태가 유지된다. `<=3f` 잔여 조각 등은 `ReviewPending`으로 확인을 요청할 수 있다.
- 충돌 모달은 `primary_code`, `secondary_codes`, `signed_drift_frames`, 위반 잠금 ID, 제안 해결책을 보여준다. 닫으면 선택·플레이헤드·포커스가 복원된다.
- 분할 시 잠금 보존, 누적 보호, 후보 적용 시 `AI_GUARD` 자동 등록이 엔진에서 처리된다.
- 쇼츠에는 화자·대사 끝·쉼·반전 보호(`LOCK-05`)가 있으며, 반전점을 미는 리플 등은 거부된다.

**사람 확인 대기:** `R-02`(자동 잠금·경고·충돌 모달 이해도), `S-05`(쇼츠 LOCK-05 체감·Undo/Redo), `H-01`~`H-04`.

---

## 6. 키맵 프리셋 (FCP / Premiere / Resolve / CapCut)

**구현 상태: 구현됨(4개 프리셋·커스텀 키맵·충돌 검증·macOS 한글 IME 가드) / 사람 확인 대기(실사용감, Windows·Linux IME)**

- 상단 **키맵: <프리셋명>**을 열고 `Final Cut Pro`·`Premiere Pro`·`DaVinci Resolve`·`CapCut` 중에서 고른다. 30개 핵심 동작 + 4개 보조 + 3개 고정 A/B 읽기 전용 = 37개 동작을 표시한다.
- **변경**을 누르고 새 키를 누르면 물리 키 코드(`KeyboardEvent.code`)로 캡처된다. `Esc`로 취소, **기본복원**으로 해당 동작의 프리셋 기본값 복원, **모든 커스텀 초기화**로 전체 초기화. 중복 바인딩이나 OS 예약 조합은 저장 전에 차단된다.
- 저장 형식은 `montacut.keymap.v1` JSON이며 `keymap.user.json`으로 저장된다(`--keymap-file` 또는 저장소/캐시 디렉터리). 동작을 `null`로 두면 명시적 미할당이 된다.
- 기본 삭제(`ACT-17`, `Backspace`)는 항상 비리플(갭 유지)이고, 리플 삭제는 `Shift+Backspace`(`ACT-18`)로 명시할 때만 일어난다. 프리셋을 바꿔도 이 규칙과 `magnetic_mode` OFF는 변하지 않는다.
- 한글 IME 3중 가드: 조합 중에는 IME에 위임, 텍스트 입력 포커스에서는 `Esc`가 입력 블러/`Cmd+Enter`가 확정, 조합 종료 직후 30ms 고스트 키를 차단한다. macOS WKWebView 기준이며 Windows WebView2/Linux WebKitGTK 프로파일은 실기 미검증이다.
- Windows/Linux에서는 `Cmd`가 `Ctrl`(주 모디파이어)로 매핑되고, 고정 A/B는 `Ctrl+1/2/3`(또는 보조 `Alt+1/2/3`)로 동작한다.
- Resolve `ACT-16`은 프리셋 JSON·앱 런타임(`src/lib/editor/keymapPresets.ts`)·`docs/KEYMAP-UX-SPEC.md` 모두 `F11`로 정합 완료되었다.
- `ACT-14/15/16`(삽입·덮어쓰기·동일길이 교체)은 상단 툴바 **소스** 선택과 함께 동작한다(**구현 완료 · 사람 확인 대기: 실사용감**).
- 전체 대조표는 [KEYMAP-REFERENCE.md](KEYMAP-REFERENCE.md)를 본다. 프리셋 검증기:
```sh
node scripts/keymap/validate_keymap_presets.mjs --text
```
작성 시점 실행 결과 4개 프리셋 모두 유효(각 37개 명령, 오류 0).

**사람 확인 대기:** `H-04`(프리셋 조작감), `H-01`·`M-03`(한글 IME), Windows/Linux 실기 IME·예약 키.

---

## 7. 쇼츠 세로 편집

**구현 상태: 구현됨(9:16 리프레임, 한글 자막, 대화/SFX/BGM 믹스, LOCK-05, 쇼츠 출력 프리셋) / 사람 확인 대기(실제 쇼츠 원본·시각/청취 품질)**

### 시편 열기
`H-01~04 대기 · 시편`에서 `Shorts 450f (1080×1920)`을 고르거나 `shorts.project.json`을 `--project`로 연다. 뷰어에 `1080×1920 (9:16)`·`9:16 세로 쇼츠` 배지가 표시된다.

### 9:16 리프레임
인스펙터의 **9:16 리프레임 (SetClipTransform)** 카드에서 선택(또는 첫) 비디오 클립에 적용한다.
- **Fit (1.0x 레터박스)**: 원본 비율 유지, 위아래 레터박스
- **Fill 9:16 (~3.16x)**: 화면을 채우도록 확대·크롭
- 수동: Scale(micro), Opacity(0..1M), Pan X/Y(micro), Crop Left/Right/Top/Bottom(micro) → **Transform 적용**
- 값 검증: `scale > 0`, `0 <= opacity <= 1,000,000`, 크롭 합이 1,000,000 미만 등. 프리뷰와 렌더가 같은 레이아웃 계산을 공유한다.

### 한글 자막
인스펙터 **한글 자막 인라인 편집 (IME 3중 보호)**:
- **+ 새 자막**은 플레이헤드에 45프레임 자막을 추가한다(프로젝트에 자막 트랙이 있어야 함).
- 시작/끝 프레임, 텍스트를 편집하고 **자막 적용 (UpdateSubtitle)**, **삭제 (DeleteSubtitle)**.
- **줄수/Safe Area 검사**로 줄 수(최대 3줄), Safe Area(좌우 6%/94%, 상하 12%/82%), 잘림, 누락 글리프를 검사한다. 4줄 이상·Safe Area 이탈·누락 글리프는 사전 렌더 게이트에서 차단된다.
- 렌더 시 자막은 PNG로 래스터되어 영상에 번인된다. 뷰어의 `자막` 체크박스로 표시를 끄고 켤 수 있다. macOS는 CoreText+시스템 폰트, Windows/Linux는 폰트 탐색·비트맵 폴백 경로가 있으나 실픽셀 래스터는 미검증이다.

### 오디오 믹스
인스펙터의 **쇼츠 오디오 믹스 (Dialogue · SFX · BGM)** 카드에서 편집 가능한 오디오 클립별로 Gain(milli-dB, -60000..24000), FadeIn/FadeOut(프레임), 음소거를 설정하고 **믹스 적용**을 누른다. 가이드 트랙(`VocalGuide`/`MrGuide`)과 원본 비디오 임베드 오디오는 믹스·렌더 출력에서 항상 차단된다.

### 마커·보컬 앵커
인스펙터 **마커 · 보컬 앵커**에서 플레이헤드에 비트/안무 큐/파트 경계 마커를 추가·이동·삭제하고, 검증되지 않은 보컬 앵커를 **사람 검증**할 수 있다. 타임라인에 비트·보컬 앵커·반전점·쉼 구간이 표시된다.

### 쇼츠 후보·출력
쇼츠에서도 U10 후보 검토·부분 채택과 `LOCK-05` 보호가 동작하며, 로컬 출력 프리셋 `shorts_1080x1920`(1080×1920, 30fps)을 제공한다.

**사람 확인 대기:** `S-01`~`S-05`, 실제 낙원당구장 쇼츠 원본 완주(`U12-R02`, 승인 사본 미제공으로 `NOT_RUN`), `L2-02`.

---

## 8. 렌더·내보내기

**구현 상태: 구현됨(로컬 MP4+WAV 렌더, Pre-Render Gate, 이중 검증, 레시피 재실행, CLI 렌더) / 사람 확인 대기(실작품·HW 실기) / 예정(설치 패키지·서명·배포)**

### 화면에서 로컬 출력
상단 **로컬 출력**을 열면 모달이 뜬다.
1. **Pre-Render Gate**가 `PASS`여야 **출력 실행**이 활성화된다. `BLOCKED`이면 진단 코드(누락/오프라인 자산, 해시 불일치, 격리 자산 참조, 가이드 오디오 누출, 자막 줄 수/Safe Area/글리프, 소스 부족 등)가 표시되고 출력 파일은 만들어지지 않는다.
2. 비교 모드:
   - `SwBitExact`: 소프트웨어 고정 스레드 인코딩으로 Run A/B MP4/WAV 비트 동일성과 디코드 결과를 검증
   - `HwDecodeExact`: 하드웨어 인코딩 후 디코드 프레임 `framemd5`/PCM 일치를 검증(MP4 바이트는 다를 수 있음)
3. 인코드 프리셋: `medium`, `veryfast`, `shorts_1080x1920`(9:16 1080×1920·30fps)
4. 출력 경로: 허용된 캐시/작업 루트 하위만 허용된다(`..` 탈출·미디어 루트 내부 거부). 비우면 기본 `renders` 디렉터리를 쓴다.
5. 옵션: **Run A/B 이중 검증**, **프리뷰↔출력 0f 컷 경계 대조**, **레시피 재실행 해시 검증**
6. 결과 카드에서 `nb_frames`, `wav_sample_count`, `master_pcm_max_abs_diff`, MP4/WAV 바이트 동일 여부, 디코드 영상/오디오 일치, 재실행 일치, 프리뷰-출력 0f 대조, `recipe_hash`, MP4/WAV SHA-256, 산출 경로를 확인한다.

출력물은 **MP4와 별도 WAV**이며, 렌더는 로컬 `ffmpeg`/`ffprobe`를 호출한다. 오프라인·결정적 레시피로 같은 입력·도구 버전에서 재출력할 수 있다.

### CLI 렌더
```sh
montacut-cli render \
  --project <project.json> --media-root <dir> \
  --out-mp4 <out.mp4> --out-wav <out.wav> \
  --out-recipe <recipe.json> \
  --mode sw-bitexact --preset medium
```
`--mode hw-decode-exact`, `--replay-recipe <recipe.json>`, `verify-render`로 두 출력을 대조할 수 있다.

**사람 확인 대기:** 실제 HTP 후렴 30초 자동/사람 확인(`M-01`~`M-05`), 전곡·실제 쇼츠 실사용 렌더(`U12-R01`~`R02` `NOT_RUN`), Windows/Linux 하드웨어 인코더·자막 래스터 실기.
**예정:** `.dmg`/`.msi`/`.AppImage` 패키징, 코드 서명·공증, 배포 파이프라인은 아직 없다(현재 로컬 Git·로컬 실행 전용, D10 결정 대기).

---

## 9. 문제 해결

**구현 상태: 구현됨(진단·복구 경로) / 사람 확인 대기(실기기·실작품 재현)**

| 증상 | 확인할 것 | 상태 |
| --- | --- | --- |
| 편집기에 "호스트 대기 중"만 보임 | `montacut_desktop`을 실행했는지, `npm run build:web`로 `dist/web`가 있는지, 리포지토리 루트에서 실행했는지 확인. 웹만으로는 편집 불가 | 구현됨 |
| `ffmpeg`/`ffprobe` 오류·프리뷰 없음 | PATH에 도구가 있는지 확인하거나 `MONTACUT_FFMPEG_BIN`·`MONTACUT_FFPROBE_BIN` 지정. 미디어 루트 경로 확인 | 구현됨 |
| 시편 로드 실패 | `TL400`/`TL500`은 `--manifest-dir`의 `playback_manifest.json` 필요. `shorts`/`mv_v0` 파일 존재 확인. 불러오기 전 저장 | 구현됨 |
| 자산이 `offline`/`HashMismatch` | Media Bin에서 자산 선택 → 상대 경로 입력 → **Dry-Run 검사** → **원본 재연결**. 해시·종류·타임베이스·길이 불일치는 거부됨 | 구현됨 |
| `Pre-Render BLOCKED` | 인스펙터/출력 모달의 진단 코드 확인: 격리 자산은 **active_valid 명시 승격**, 가이드 오디오 누출·자막 4줄 이상/Safe Area 이탈/글리프 누락·소스 부족 수정, 오프라인 자산 재연결 | 구현됨 |
| 편집이 거부되거나 검토 대기 | 잠금 침범·동기 드리프트·미승인 배속 등일 수 있음. 충돌 모달의 코드·위반 잠금 확인 후 `Esc`로 닫아 선택/헤드 복원, 필요하면 잠금 해제나 재비교 | 구현됨 |
| 후보 적용 버튼이 비활성 | `STALE` 브런치면 **현재 개정 기준 재비교** 후 다시 선택. `<=3f` 플래시는 허용 체크 필요. `SingleSolution`은 B 비활성 | 구현됨 |
| 한글 입력 중 단축키 오동작 | 텍스트 입력 중에는 `Esc`(블러)/`Cmd+Enter`(확정) 외 단축키가 무시되고 조합 중에는 IME에 위임된다. 문제가 재현되면 H-01 IME 확인 상자에서 누수 횟수를 기록 | 구현됨 / Windows·Linux 사람 확인 대기 |
| 키맵이 저장되지 않음 | 중복 바인딩 또는 OS 예약 조합(`Cmd+H/Q/W/M/Space`, `Ctrl+Space` 등) 충돌 확인. **기본복원** 또는 **모든 커스텀 초기화** 후 저장 | 구현됨 |
| Resolve `ACT-16`이 기대와 다름 | 프리셋 JSON·앱 런타임 모두 `F11`로 정합 완료. 다른 키를 쓰려면 커스텀 키맵으로 명시 지정 | 구현됨(정합 완료) |
| 저장 후 이어서 작업 | 툴바 저장은 세대 스냅샷을 만든다. 재실행 시 `--store-dir`로 기존 저장소를 연다. 화면 재열기 버튼은 아직 없어 API/재실행 경로를 쓴다 | 구현됨 / UI 버튼 예정 |
| 손상된 저장본 | 손상본은 보존된다. `/reference`에서는 원본을 내려받거나 확인 후 직접 지울 수 있다. 프로젝트 저장소는 마지막 정상 세대 복구 경로를 사용한다 | 구현됨 |
| 자막 검사 실패 | 3줄 이하로 줄바꿈, Safe Area 안으로 배치, 글리프 누락 확인. Windows/Linux 폰트 래스터는 미검증 | 구현됨 / Windows·Linux 사람 확인 대기 |
| 로컬 렌더 실패 | `Pre-Render PASS` 확인, 출력 경로가 허용 루트 하위인지 확인, HW 인코더 미지원 시 `SwBitExact`로 재시도, FFmpeg 버전·경로 확인 | 구현됨 |
| 사람 확인을 자동 PASS로 처리하고 싶지 않음 | H-01~04 대기·시편 드로어에서 탭별 패키지 내보내기(`PENDING_HUMAN_CHECK` 고정), `node scripts/human-check/collect_evidence.mjs`로 23건 증거 검증 | 구현됨 |

### 관련 문서
- 키맵 대조표: [KEYMAP-REFERENCE.md](KEYMAP-REFERENCE.md)
- 아키텍처: [architecture.md](architecture.md)
- 키맵 UX 명세: [KEYMAP-UX-SPEC.md](KEYMAP-UX-SPEC.md)
- AI 솔버 파이프라인: [AI-SOLVER-PIPELINE.md](AI-SOLVER-PIPELINE.md)
- U12 실사용 일지/결함 재시험 양식: [U12-WORKLOG-TEMPLATE.md](U12-WORKLOG-TEMPLATE.md), [U12-DEFECT-RETEST-TEMPLATE.md](U12-DEFECT-RETEST-TEMPLATE.md)
