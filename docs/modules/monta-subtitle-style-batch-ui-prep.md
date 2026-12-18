# monta-subtitle-style-batch-ui-prep 통합 메모

DOM/런타임 의존 없는 순수 ESM 모듈. 렌더러 UI, IPC 핸들러, AI API 도구, 레시피 실행기 어디서든 그대로 import 가능.

- `monta-subtitle-style-batch-ui-prep.mjs` — 검증·명령 생성·일괄 적용·차이 목록·직렬화 (147줄)
- `monta-subtitle-style-batch-ui-prep.test.mjs` — `node --test monta-subtitle-style-batch-ui-prep.test.mjs` (11개 전원 통과, 139줄)

## 데이터 모델

```js
style = { fontSize, textColor, backgroundColor, position }
cue   = { id, style, overrides? }          // effective = { ...style, ...overrides }
command = {
  type: 'subtitle.style.batch',
  version: 1,
  scope: { type: 'all' } | { type: 'selected', cueIds: string[] },
  style: { ...일부 필드만 허용 },
  preserveOverrides: boolean,              // 기본 true
}
```

- `fontSize`: 8~200 유한 숫자 (문자열·NaN·범위 밖 거부)
- `textColor` / `backgroundColor`: `#RRGGBB` 또는 `#RRGGBBAA`만 허용, 소문자로 정규화 (`red`, `#fff` 등 거부)
- `position`: 9종(`top-left` … `bottom-right`)만 허용
- 알 수 없는 스타일 필드, 빈 패치, 중복/빈 `cueIds`, 잘못된 `version`/`type` 거부

## API

- `validateStyle(style, { partial? })` → 정규화된 스타일 복사본. 잘못된 값이면 `TypeError`/`RangeError`.
- `buildBatchCommand({ scope, style, preserveOverrides = true })` → 검증된 `command`.
- `applyBatchStyle(cues, command)` → `{ command, cues, changes, summary }` (원본 불변, 새 배열 반환)
  - `cues[]`: 갱신된 큐 목록 (`style`은 패치 반영, `overrides`는 보존 또는 초기화)
  - `changes[]`: 실제 변화가 있는 큐만 `{ cueId, before, after, changedFields, maskedFields, overridesCleared }`
    - `before`/`after`는 개별 덮어쓰기를 합친 실효 스타일
    - `changedFields`: 실효 스타일 기준으로 달라진 필드
    - `maskedFields`: 패치했지만 개별 `overrides`가 가려서 실효값이 유지된 필드 (`preserveOverrides:true`일 때)
    - `overridesCleared`: `preserveOverrides:false`로 개별 덮어쓰기가 초기화됐는지
  - `summary`: `{ targeted, matched, changed, unchanged, missingIds }`
- `serializeCommand(command)` / `deserializeCommand(raw)` → JSON 문자열 왕복. 잘못된 JSON은 `SyntaxError`, 잘못된 필드는 `TypeError`/`RangeError`.

## 적용 규칙

1. `scope.type === 'all'`: 모든 큐 대상.
2. `scope.type === 'selected'`: `cueIds`에 있는 큐만 대상. 없는 id는 `summary.missingIds`로 보고(오류 아님). 빈 선택은 `matched:0`, `changes:[]`.
3. `preserveOverrides: true`(기본): 각 큐의 기본 `style`에 패치를 합치고 `overrides`는 그대로 유지. 개별 덮어쓴 필드는 실효 스타일에서 계속 우선하며 `maskedFields`에 표시.
4. `preserveOverrides: false`: 대상 큐의 `overrides`를 `{}`로 초기화한 뒤 패치가 실효 스타일 전체에 반영됨.
5. 패치에 없는 필드는 건드리지 않음. 변화가 없는 큐는 `changes`에서 제외되고 `summary.unchanged`에 집계.

## 본체 연결 지점

1. **일괄 스타일 패널/툴바**: 현재 선택 큐 id로 `scope:{type:'selected', cueIds}`, "전체 적용"은 `{type:'all'}`. 폼 값으로 `buildBatchCommand` 호출, 실패 시 예외 메시지를 필드 오류로 표시.
2. **개별 덮어쓰기 유지/초기화 토글**: "개별 스타일 유지" 체크 → `preserveOverrides:true`(기본), "덮어쓰기 초기화 후 일괄 적용" → `false`.
3. **적용 전 미리보기/확인 다이얼로그**: `applyBatchStyle` 결과의 `changes[]`(`before`/`after`/`changedFields`/`maskedFields`)만 표시하고, 확정 시 반환된 `cues`로 상태 교체. 되돌리기는 이전 `cues` 스냅샷 보관으로 처리.
4. **AI API / 레시피**: UI와 동일한 `command` JSON을 그대로 저장·전달. 실행기는 `deserializeCommand` → `applyBatchStyle`만 호출하면 UI와 같은 결과·차이 목록을 얻음. 레시피 예시: `{"type":"subtitle.style.batch","version":1,"scope":{"type":"selected","cueIds":["c1"]},"style":{"fontSize":40,"textColor":"#ffe14d"},"preserveOverrides":true}`.
5. **영속화/매크로 재생**: `serializeCommand` 문자열을 저장하고 재생 시 `deserializeCommand`로 복원. 버전 불일치는 거부되므로 필요 시 호출부에서 마이그레이션.

## 플랫폼 원칙 메모 (2026-12-18 확정)

- 개발 기준은 macOS. 이 모듈은 **플랫폼 의존 코드가 전혀 없음**(경로·인코더·단축키·파일 I/O 없음)이라 macOS/Windows/Linux에서 동일 동작.
- UI 통합 시 플랫폼 의존 부분은 한곳에 모아 분리하고, 맥 전용은 목록화:
  - 단축키 표기/매핑(⌘ vs Ctrl)은 UI 단축키 어댑터 경계 뒤에 둘 것.
  - 파일 경로·인코더가 필요한 저장/내보내기 연결은 별도 어댑터로 분리할 것.
- Windows/Linux 빌드·테스트는 이번 범위에서 수행하지 않음.

## 주의점

- 모든 함수는 입력을 변경하지 않음. 반환된 `cues`로 교체할 것.
- 큐 `style`은 4개 필드를 모두 갖춘 완전한 객체여야 하고, `overrides`는 부분 객체(빈 객체 허용).
- 색상은 저장 시 소문자로 정규화되므로 비교 시 정규화된 값 사용.
- `applyBatchStyle`는 큐 id 중복을 거부하며, 대상이 아닌 큐도 검증·정규화된 형태로 반환됨.
