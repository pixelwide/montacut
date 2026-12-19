# clip-rename — 타임라인 클립 이름 일괄 변경

독립 모듈. 기존 파일을 수정하지 않으며, 병합 시 이 폴더만 추가하면 된다.
순수 함수만 제공하므로 파일시스템·네트워크·전역 상태에 접근하지 않는다.

## 파일

- `clip-rename.mjs` — 모듈 본체
- `clip-rename.test.mjs` — `node --test` 테스트
- `INTEGRATION.md` — 이 문서

## API

```js
import {
  planClipRenames,
  applyClipRenames,
  summarizePlan,
  sanitizeClipName,
} from "./clip-rename.mjs";

const clips = [
  { id: "a", name: "인트로", track: "V1", start: 0 },
  { id: "b", name: "댄스", track: "V1", start: 10 },
];

// 1) 미리보기 계획 (입력 순서대로 { id, from, to, changed }[])
const plan = planClipRenames(clips, { pattern: "Scene {index:03} - {name}" });

// 2) 확인 후 적용 — 새 배열을 반환하고 입력 클립은 바꾸지 않는다
const renamed = applyClipRenames(clips, plan);

summarizePlan(plan); // { total: 2, changed: 2, unchanged: 0 }
```

## 옵션 (`planClipRenames(clips, options)`)

| 옵션 | 기본값 | 설명 |
| --- | --- | --- |
| `pattern` | `null` | 토큰 템플릿. `{name}`/`{original}`, `{index}`, `{index:N}`(N=1–6 자리 0 채움), `{track}` |
| `prefix` / `suffix` | `""` | `pattern`이 없을 때 이름 앞뒤에 붙인다 |
| `find` / `replace` | `null` / `""` | 문자열 전체 치환. `pattern` 적용보다 먼저 수행 |
| `startIndex` / `step` | `1` / `1` | `{index}` 시작값과 증가폭 |
| `orderBy` | `"input"` | `"start"`면 `clip.start` 오름차순으로 번호를 부여(반환은 입력 순서 유지) |
| `selectedIds` | `null` | 지정하면 해당 클립만 변경. 미선택 클립 이름은 중복 방지용으로 예약 |
| `dedupe` | `true` | 대소문자 무시 중복 이름에 ` (2)`, ` (3)` 접미사 |

- 결과 이름은 항상 정리된다: 금지 문자(`/ \ : * ? " < > |`와 제어 문자)는 `_`,
  연속 공백은 한 칸, 앞뒤 공백·점 제거, 비면 `untitled`. 한글은 그대로 유지.
- 클립 `id`는 문자열 또는 숫자, 중복 불가. 잘못된 입력·알 수 없는 토큰·
  모르는 `selectedIds`는 `TypeError`를 던진다.
- `applyClipRenames`는 계획 길이나 `id`가 클립과 어긋나면 `TypeError`를 던지므로,
  미리보기 이후 타임라인이 바뀌었으면 계획을 다시 만들어야 한다.

## 통합 지점 제안

- 타임라인에서 클립을 선택한 뒤 일괄 변경 대화상자에서 `planClipRenames`로
  미리보기를 보여주고, 확정 시 `applyClipRenames` 결과를 한 번의 편집 연산으로
  반영하면 실행취소 단위가 하나로 유지된다.
- `orderBy: "start"`와 `selectedIds`를 함께 쓰면 선택 구간만 시간순으로
  다시 번호를 매길 수 있다.

## 테스트

```sh
node --test scripts/clip-rename/clip-rename.test.mjs
```
