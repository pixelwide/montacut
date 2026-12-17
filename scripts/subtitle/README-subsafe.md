# subsafe — 자막 안전영역·CPS·대비 검사기

의존성 없는 Node ESM. `subsafe.mjs`의 순수 함수로 자막 큐를 검사한다.

## 사용법

```js
import { checkQueue } from "./subsafe.mjs";

const profile = {
  canvas: { width: 1920, height: 1080 }, // 생략 시 기본값
  margin: { top: 80, bottom: 120, left: 96, right: 96 },
  uiRects: [{ x: 0, y: 960, w: 400, h: 120, label: "로고" }],
  minFontScale: 0.5,
};
const policy = {
  maxLines: 2, maxCharsPerLine: 12, maxCps: 15,
  minDuration: 1, minContrast: 4.5,
};

const report = checkQueue(queues, profile, policy);
// report.queues: [{ id, errors: [], warnings: [], suggestions: [] }]
// report.summary: { total, ok, withErrors, withWarnings, errorCount, warningCount, byType }
```

- 좌표계: `x,y`는 자막 박스 좌상단(px). 박스 크기 = 너비 `글자수*fontScale*0.6`, 높이 `줄수*fontScale*1.2`.
- `color`: `#rrggbb`/`#rgb`/`[r,g,b]`, `bgLuminance`: 0~1 상대 휘도.
- 대비 부족 시 `outline` 또는 `bgBox`가 있으면 error 대신 warning으로 완화.
- 검사 코드: `SAFE_AREA`, `UI_OVERLAP`, `TOO_MANY_LINES`, `LINE_TOO_LONG`, `CPS`, `MIN_DURATION`, `INVALID_DURATION`, `QUEUE_OVERLAP`, `FONT_SCALE`, `CONTRAST`.
- `wrapKorean(text, maxChars)`로 한국어 어절 단위 줄바꿈 제안을 생성한다.

## 샘플 1 — 정상

```js
checkQueue([{
  id: "ok", start: 0, end: 3, text: "안녕하세요",
  x: 500, y: 900, fontScale: 1, color: "#ffffff",
  bgLuminance: 0.05, outline: true, bgBox: false,
}], profile, policy);
// queues[0].errors = []  → summary.ok = 1
```

## 샘플 2 — 위반

```js
checkQueue([{
  id: "bad", start: 0, end: 0.5, text: "가나다 라마바 사아자 차카타",
  x: 10, y: 970, fontScale: 0.3, color: "#222222",
  bgLuminance: 0.02, outline: false, bgBox: false,
}], profile, policy);
// SAFE_AREA, UI_OVERLAP, LINE_TOO_LONG, CPS, MIN_DURATION, FONT_SCALE, CONTRAST
// suggestions에 WRAP_SUGGESTION 포함
```

## 테스트

```sh
node --test
```
