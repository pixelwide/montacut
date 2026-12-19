# text-edit-session 통합 가이드

DOM/프레임워크 의존이 없는 순수 ESM 모듈. UI 인라인 편집기와 AI 명령 실행기가
같은 세션 객체의 메서드(`execute`)를 공유한다.

## 파일

- `text-edit-session.mjs` — 세션 팩토리 `createTextEditSession(options)` (default export 동일)
- `text-edit-session.test.mjs` — `node --test text-edit-session.test.mjs`

## 생성 옵션

```js
const session = createTextEditSession({
  text: clip.text,       // 초기 텍스트(원본). CRLF/CR 은 LF 로 정규화됨
  maxLength: 500,        // 기본 Infinity. UTF-16 단위, 서로게이트 쌍은 깨지지 않음
  allowEmpty: false,     // 기본 true. false 면 빈 텍스트 commit 거부
  historyLimit: 50,      // 기본 50. undo 스택 상한(0이면 undo 비활성)
});
```

## 본체 연결 지점

1. **편집 시작** — 클립 더블클릭/편집 버튼에서 `createTextEditSession({ text })`
   (또는 재사용 시 `session.start({ text })`). 초기 캐럿은 텍스트 끝.
2. **프리뷰 오버레이 입력** — `<textarea>`/`contenteditable` 대신 상태를 단일 진실원으로 두고:
   - `beforeinput`/`input` → `insertText`, `deleteBackward`, `deleteForward`, `insertNewline`
   - `compositionstart` → `compositionStart()`
   - `compositionupdate` → `compositionUpdate(event.data)`
   - `compositionend` → `compositionEnd(event.data)`
   - `keydown` → `handleKey(event)`; `handled === true` 일 때만 `preventDefault()`
   - `keyup`/`mousedown`/`select` → `setSelection(start, end)` 또는 `move(...)`
3. **렌더링** — `subscribe(snapshot => render(snapshot))`로 text/selection/composing/dirty 반영.
   반환된 해지 함수를 언마운트 시 호출.
4. **확정/취소 버튼** — `commit()` / `cancel()`. `ok:false`면 `reason` 처리:
   - `composing`: IME 조합 중(버튼 클릭 시 조합 확정 후 재시도 또는 `{ force:true }`)
   - `empty`: `allowEmpty:false` 정책 위반
   - `inactive`: 이미 종료된 세션
5. **본체 클립 반영** — `commit()` 성공 시 `result.changed`가 true일 때만 클립 text 갱신.
   `cancel()`은 원본을 복원하고 세션을 종료하므로 본체 데이터는 건드리지 않는다.
6. **AI/명령 API** — `session.execute({ type, ... })`로 동일 명령 실행.
   타입: `start`, `commit`, `cancel`, `restoreOriginal`, `insert`, `replaceSelection`,
   `newline`, `deleteSelection`, `deleteBackward`, `deleteForward`, `setText`,
   `select`, `setCaret`, `selectAll`, `move`, `undo`, `redo`,
   `compositionStart`, `compositionUpdate`, `compositionEnd`, `compositionCancel`,
   `key`, `getState`.

## 주요 반환값

- 모든 편집 명령: `{ ok, ... }`, 실패 시 `{ ok:false, reason }`
- `getState()` / 구독 스냅샷:
  `{ active, text, originalText, dirty, selectionStart, selectionEnd, anchor, focus,
     composing, canUndo, canRedo, undoDepth, redoDepth, maxLength, allowEmpty, historyLimit }`
- `handleKey`: `{ handled, action?, guarded?, reason?, result? }`

## 통합 시 주의점

- **IME 가드**: 조합 중에는 `commit`/`cancel`/편집/undo가 `reason:'composing'`으로 거부된다.
  `handleKey`는 `session.composing`, `event.isComposing`, `event.keyCode === 229` 중 하나라도
  참이면 `{ handled:false, guarded:true, reason:'composing' }`를 반환하므로 Enter/Escape가
  편집 종료로 새지 않는다. `preventDefault`는 `handled`일 때만 호출할 것.
- **조합 히스토리**: `compositionStart`~`compositionEnd` 전체가 undo 1단계로 합쳐진다.
  `compositionCancel`은 히스토리를 남기지 않고 조합 전 상태로 되돌린다.
- **줄바꿈**: 내부는 항상 LF. 저장/클립 반영 시 `toText(session.text, '\r\n')`로 변환.
- **선택 모델**: `anchor`(고정점)와 `focus`(캐럿). `selectionStart/End`는 정렬된 값.
  `move(..., { extend:true })`만 `anchor`를 유지한다. 선택 이동은 undo 스택에 쌓이지 않는다.
- **정책 실패는 상태를 바꾸지 않는다**: 빈 텍스트 `commit` 거부 시 세션이 활성 상태로 남는다.
- **외부 텍스트 주입 금지**: DOM 입력값을 직접 `session.text`에 쓰지 말고 `insertText`/`setText`/
  `compositionUpdate`를 통해 정규화·길이 제한·히스토리를 거칠 것.
- **비동기/에러**: `subscribe` 콜백 예외는 모듈이 격리하지만, 콜백 안에서 세션을 재진입 변경하지 말 것.
- **금지/제약**: 이 모듈은 비밀·인증·결제·개인정보를 다루지 않으며 네트워크/DOM 접근이 없다.
