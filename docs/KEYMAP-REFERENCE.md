# Montacut 키맵 프리셋 대조표

> **기준 파일:** `scripts/keymap/presets/fcp.json`, `premiere.json`, `resolve.json`, `capcut.json` (스키마 `montacut.keymap.preset.v1`)
> **검증 명령:** `node scripts/keymap/validate_keymap_presets.mjs --text`
> **작성 시점 검증 결과:** 4개 프리셋 모두 유효, 각 38개 명령(핵심 31 + 보조 4 + 고정 A/B 3), 오류 0.

## 구현 상태

| 항목 | 상태 |
| --- | --- |
| 4개 프리셋 JSON(38개 동작)과 스키마·중복·예약 키 검증기 | **구현됨** |
| 앱 내 프리셋 선택·커스텀 캡처·충돌 차단·`montacut.keymap.v1` 저장 | **구현됨** |
| 실제 조작감(`H-04`), 한글 IME(`H-01`, `M-03`), Windows/Linux 실기 IME·예약 키 | **사람 확인 대기** |
| Resolve `ACT-16` JSON과 앱 런타임(`F11`) 표기 정합 | **구현됨(정합 완료)** |

## 표기 규칙

- 조합은 프리셋 JSON의 문자열을 그대로 적는다.
- `Cmd`는 macOS Command(주 모디파이어)다. Windows/Linux 앱 런타임에서는 주 모디파이어 `Ctrl`로 매핑된다.
- `Ctrl`은 물리 Control 키다. 고정 A/B `Ctrl+1/2/3`은 Windows/Linux에서 주 모디파이어 `Ctrl+1/2/3`로 해석되고, 보조로 `Alt+1/2/3`도 매칭된다.
- `[` `]` `,` `.` `=` `-`는 해당 문자 키, `Arrow*`는 방향키, `Space`/`Escape`/`Backspace`는 이름 키다.
- 앱은 레이아웃/IME `event.key`가 아니라 물리 `KeyboardEvent.code`로 매칭한다.

## 전체 38개 동작 대조표 (JSON 기준)

| ID | 분류 | 동작 | Final Cut Pro (`fcp`) | Premiere Pro (`premiere`) | DaVinci Resolve (`resolve`) | CapCut (`capcut`) |
| --- | --- | --- | --- | --- | --- | --- |
| `ACT-01` | playback | 재생 / 일시정지 | `Space` | `Space` | `Space` | `Space` |
| `ACT-02` | playback | 역방향 재생 | `J` | `J` | `J` | `J` |
| `ACT-03` | playback | 정지 | `K` | `K` | `K` | `K` |
| `ACT-04` | playback | 정방향 재생 | `L` | `L` | `L` | `L` |
| `ACT-05` | playback | 이전 1프레임 | `ArrowLeft` | `ArrowLeft` | `ArrowLeft` | `ArrowLeft` |
| `ACT-06` | playback | 다음 1프레임 | `ArrowRight` | `ArrowRight` | `ArrowRight` | `ArrowRight` |
| `ACT-07` | playback | 이전 편집점 점프 | `ArrowUp` | `ArrowUp` | `ArrowUp` | `ArrowUp` |
| `ACT-08` | playback | 다음 편집점 점프 | `ArrowDown` | `ArrowDown` | `ArrowDown` | `ArrowDown` |
| `ACT-09` | playback | 시작점(In) 지정 | `I` | `I` | `I` | `I` |
| `ACT-10` | playback | 끝점(Out) 지정 | `O` | `O` | `O` | `O` |
| `ACT-11` | edit | 플레이헤드 분할 | `Cmd+B` | `Cmd+K` | `Cmd+B` | `Cmd+B` |
| `ACT-12` | tool | 선택 도구 | `A` | `A` | `A` | `A` |
| `ACT-13` | tool | 면도날 도구 | `B` | `C` | `B` | `B` |
| `ACT-14` | edit | 삽입 편집 (Insert) | `W` | `,` | `F9` | `W` |
| `ACT-15` | edit | 덮어쓰기 편집 (Overwrite) | `D` | `.` | `F10` | `D` |
| `ACT-16` | edit | 동일길이 교체 (Replace) | `Shift+R` | `Shift+R` | `F11` | `Shift+R` |
| `ACT-17` | edit | 삭제 (비리플·갭 유지) | `Backspace` | `Backspace` | `Backspace` | `Backspace` |
| `ACT-18` | edit | 리플 삭제 (명시 선택) | `Shift+Backspace` / `Delete` | `Shift+Backspace` / `Delete` | `Shift+Backspace` / `Delete` | `Shift+Backspace` / `Delete` |
| `ACT-19` | edit | 에지 -1f 트림 | `[` | `[` | `[` | `[` |
| `ACT-20` | edit | 에지 +1f 트림 | `]` | `]` | `]` | `]` |
| `ACT-21` | edit | 인접 경계 롤 -1f | `Shift+[` | `Shift+[` | `Shift+[` | `Shift+[` |
| `ACT-22` | edit | 인접 경계 롤 +1f | `Shift+]` | `Shift+]` | `Shift+]` | `Shift+]` |
| `ACT-23` | edit | 스냅 토글 | `N` | `S` | `N` | `N` |
| `ACT-24` | view | 타임라인 줌 인 | `Cmd+=` | `Cmd+=` | `Cmd+=` | `Cmd+=` |
| `ACT-25` | view | 타임라인 줌 아웃 | `Cmd+-` | `Cmd+-` | `Cmd+-` | `Cmd+-` |
| `ACT-26` | edit | 실행 취소 (Undo) | `Cmd+Z` | `Cmd+Z` | `Cmd+Z` | `Cmd+Z` |
| `ACT-27` | edit | 다시 실행 (Redo) | `Cmd+Shift+Z` | `Cmd+Shift+Z` | `Cmd+Shift+Z` | `Cmd+Shift+Z` |
| `ACT-28` | project | 프로젝트 저장 | `Cmd+S` | `Cmd+S` | `Cmd+S` | `Cmd+S` |
| `ACT-29` | project | 선택 클립 HARD_LOCK 잠금/해제 | `Cmd+L` | `Cmd+L` | `Cmd+L` | `Cmd+L` |
| `ACT-30` | marker | 다음 마커 이동 | `M` | `M` | `M` | `M` |
| `ACT-31` | edit | 선택 클립 비활성화/활성화 | `V` | `V` | `V` | `V` |
| `AUX-ESC` | auxiliary | 드래그 취소 / 모달 닫기 | `Escape` | `Escape` | `Escape` | `Escape` |
| `AUX-STEP5L` | auxiliary | 이전 5프레임 | `Shift+ArrowLeft` | `Shift+ArrowLeft` | `Shift+ArrowLeft` | `Shift+ArrowLeft` |
| `AUX-STEP5R` | auxiliary | 다음 5프레임 | `Shift+ArrowRight` | `Shift+ArrowRight` | `Shift+ArrowRight` | `Shift+ArrowRight` |
| `AUX-PREVMARKER` | auxiliary | 이전 마커 이동 | `Shift+M` | `Shift+M` | `Shift+M` | `Shift+M` |
| `REV-ORIG` | review | 고정 A/B: 원안 (읽기 전용) | `Ctrl+1` | `Ctrl+1` | `Ctrl+1` | `Ctrl+1` |
| `REV-A` | review | 고정 A/B: 후보 A (읽기 전용) | `Ctrl+2` | `Ctrl+2` | `Ctrl+2` | `Ctrl+2` |
| `REV-B` | review | 고정 A/B: 후보 B (읽기 전용) | `Ctrl+3` | `Ctrl+3` | `Ctrl+3` | `Ctrl+3` |

## 프리셋별 차이 요약 (JSON 기준)

| 프리셋 | `fcp.json`과 다른 바인딩 |
| --- | --- |
| `premiere` | `ACT-11` `Cmd+B`→`Cmd+K`, `ACT-13` `B`→`C`, `ACT-14` `W`→`,`, `ACT-15` `D`→`.`, `ACT-23` `N`→`S` |
| `resolve` | `ACT-14` `W`→`F9`, `ACT-15` `D`→`F10`, `ACT-16` `Shift+R`→`F11` |
| `capcut` | 없음 (`fcp.json`과 38개 바인딩 동일) |

## 정합 완료

- `scripts/keymap/presets/resolve.json`의 `ACT-16`을 정본인 `F11`로 맞췄다. 앱 내장 런타임 `src/lib/editor/keymapPresets.ts`와 `docs/KEYMAP-UX-SPEC.md` 표도 `F11`이다.
- 4개 프리셋 JSON 전 액션과 런타임 프리셋의 일치 여부는 `src/lib/editor/keymap.test.ts`가 검증한다.

## 충돌·예약 키 규칙

- 프리셋 검증기(`scripts/keymap/validate_keymap_presets.mjs`)가 검사하는 OS 예약 조합: `Cmd+H`, `Cmd+Q`, `Cmd+W`, `Cmd+M`, `Cmd+Space`, `Ctrl+Space`.
- 앱 런타임은 호스트 OS별 예약 조합 집합을 별도로 검사한다(macOS: 위 조합, Windows: `Alt+F4`, `Alt+Tab`, `Ctrl+W`, `Ctrl+Q`, `Ctrl+Alt+Delete`, Linux: `Alt+F4`, `Alt+Tab`, `Shift+Space`, `Ctrl+Q`, `Ctrl+W`).
- 같은 키 조합을 두 동작에 중복 배정하면 저장이 차단된다.
- 커스텀 키맵은 `montacut.keymap.v1` 형식이며, `overrides`에서 동작을 `null`로 두면 명시적 미할당이 된다.

```json
{
  "schema": "montacut.keymap.v1",
  "base_preset": "fcp",
  "overrides": {
    "ACT-11": { "code": "KeyC", "mod": false, "shift": false, "alt": false, "ctrl": false },
    "ACT-16": null
  }
}
```

저장 위치는 `--keymap-file`로 지정한 파일, 또는 저장소 디렉터리의 `keymap.user.json`, 둘 다 없으면 캐시 디렉터리의 `keymap.user.json`이다.

## 동작 불변 규칙

- `ACT-17`(`Backspace`)은 항상 비리플 삭제(갭 유지)다. 리플 삭제는 `ACT-18`(`Shift+Backspace` 또는 전용 `Delete` 키 ⌦)로 명시해야 한다.
- 프리셋 전환은 바인딩만 바꾸며 `magnetic_mode`(기본 OFF)와 위 비리플 기본 삭제를 바꾸지 않는다.
- `REV-ORIG`/`REV-A`/`REV-B`는 읽기 전용 미리보기 전환이며 개정·선택·플레이헤드를 바꾸지 않는다. `SingleSolution`에서는 후보 B 슬롯이 비활성이다.
