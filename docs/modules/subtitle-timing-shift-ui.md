# 자막 타이밍 이동·배율 모듈 통합 메모

## 연결 지점
- 순수 모듈: `subtitle-timing-shift-ui.mjs` (DOM·Node I/O·전역 상태 없음). UI 패널, 편집 스토어, AI API/레시피 핸들러 어디서든 import 가능.
- 자막 데이터는 `{ id?, start, end, text?, ... }` 배열(밀리초, `end >= start`). 입력 배열/객체는 변형하지 않고 새 배열을 반환.
- 자막 편집·스타일 프리셋·화자 색상과는 무관하게 `start`/`end`만 변환.

## API 요약
- `normalizeTimingOptions(input)` → `{ ok, options }` 또는 `{ ok:false, code:'INVALID_OPTIONS', errors }`
- `planTimingShift(subtitles, options)` → 변환 계획/결과
  - options: `shiftMs`(기본 0), `scale`(>0, 기본 1), `anchor`(`'zero'|'first'|'playhead'`), `playheadMs`, `minDurationMs`, `overlapPolicy`(`'push'|'reject'`), `clampToZero`(기본 true)
  - 성공: `{ ok:true, version, options, anchorMs, subtitles, changes, conflicts, adjustments, inverse, stats }`
  - 겹침 거부: `{ ok:false, code:'OVERLAP', conflicts, subtitles, ... }` (UI에서 확인 다이얼로그/재시도에 사용)
  - 변환식: `t' = anchor + (t - anchor) * scale + shiftMs`, 반올림 후 0초 클램프, 최소 표시 시간 보장, 겹침 밀어내기 순으로 적용.
- `serializeTimingPlan(plan)` / `deserializeTimingPlan(json)` → 저장·레시피 전달용 봉투(`version:1`) 왕복. 실패 시 `{ ok:false, code }`.
- `buildInverseOptions(plan.inverse)` → 되돌리기용 옵션(재생헤드 기준 절대 앵커). `inverse.lossy`가 true(클램프·최소길이·밀어내기·반올림 발생)면 역연산은 근사치.

## 통합 시 주의점
- `changes`는 실제 변경된 자막만 포함(`index`, `id`, `before/after`, `delta`). 실행 취소 스택에는 `changes` 또는 원본+`inverse`를 함께 저장.
- `first` 앵커는 빈 배열이면 0으로 해석. `playhead` 앵커는 `playheadMs` 유효 숫자 필수.
- `scale <= 0`, 비유한 값, `minDurationMs < 0`, 잘못된 자막은 변환 없이 `ok:false` 반환. 호출부에서 `code` 분기.
- `reject` 정책은 겹침/순서 역전 시 `subtitles`를 제안값으로 담아 반환하므로, 실제 반영 전에 `ok` 확인 필요.
- 음수 시각을 허용해야 하면 `clampToZero:false` 명시. 기본값은 0초 클램프.
- 테스트: `node --test subtitle-timing-shift-ui.test.mjs` (외부 의존성 없음).
