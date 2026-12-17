# 프록시 미디어 UI 모듈 통합 노트

대상 파일: `proxy-media-ui.mjs` (DOM 의존 없는 순수 ESM), `proxy-media-ui.test.mjs`
검증: `node --test` (41개 전원 통과)

## 본체 연결 지점

| 본체 영역 | 연결할 API | 설명 |
|---|---|---|
| 프록시 상태 저장소 | `createProxyState`, `transitionProxy`, `setProxyProgress` | 상태 전이는 허용 테이블(`TRANSITIONS`)만 통과, 실패 시 `{ok:false, reason, message}` 반환. 진행률은 0~1 + 단조 증가 강제 |
| 생성 큐/워커 | `createQueue`, `registerClips`, `setPriority`, `cancelQueueItem`, `retryFailed`, `setQueueItemState`, `setQueueItemProgress`, `selectNext`, `startNext`, `computeOverallProgress` | 큐는 불변 갱신(새 queue 반환). 워커는 `startNext` → 진행률 갱신 → `setQueueItemState(..., 'done'/'failed')` 순으로 호출 |
| 플레이어 소스 전환 | `togglePlaybackSource(playback, proxy)` | `original ↔ proxy` 토글. `positionSec`, `inSec`, `outSec` 그대로 보존. `original → proxy`는 `state === 'done'`일 때만 허용(`PROXY_NOT_READY`) |
| 파일 재연결 스캔 | `findReconnectCandidates(target, candidates, opts)` | 파일명 0.5 / 길이 0.3 / 해상도 비율 0.2 가중 점수. 기본 임계값 `0.75`, 미달 후보는 `rejected`에 `BELOW_THRESHOLD`로 분리. 결과의 `best`로 연결 후 `transitionProxy(proxy, 'done')` |
| UI 배지/선택/용량 | `getProxyBadge`, `deriveBulkActions`, `deriveStorageSummary`, `deriveScreenState`, `formatBytes` | 화면 렌더 직전에 한 번 호출해 뷰 모델 산출. DOM/프레임워크에 무관하게 그대로 바인딩 가능 |

## API 호출 예시 (AI 레시피/자동화)

```js
// 1) 일괄 등록 (프리셋 검증 + 중복 제거)
let r = registerClips(queue, clips, { preset: '1/4' });
if (!r.ok) throw new Error(r.message);
queue = r.queue;

// 2) 우선순위/처리
queue = setPriority(queue, clipId, 10).queue;
const started = startNext(queue); // 최우선 pending -> generating
queue = setQueueItemProgress(started.queue, started.item.clipId, 0.5).queue;
queue = setQueueItemState(queue, started.item.clipId, 'done').queue;

// 3) 전체 진행률
const { progress, progressPercent } = computeOverallProgress(queue);

// 4) 재연결
const match = findReconnectCandidates(target, diskCandidates);
if (match.ok) {
  const next = transitionProxy(proxy, 'done'); // match.best.candidate 로 경로 갱신
}

// 5) 화면 상태
const screen = deriveScreenState({ clips, proxies, selectedIds, preset: '1/4', playback });
```

## 통합 시 주의점

- **반환 형태**: 모든 연산은 `{ ok, ... }` 형태이며 실패 시 `reason` 코드와 `message`를 함께 반환한다. 예외는 `createProxyState`의 잘못된 초기 상태뿐이므로 UI에서는 `ok` 분기로 처리한다.
- **불변 갱신**: 큐/프록시 함수는 입력을 변형하지 않고 새 객체를 반환한다. 반환된 `queue`/`proxy`를 반드시 다시 저장해야 한다.
- **우선순위 규칙**: 숫자가 클수록 먼저 처리, 동률은 등록 순서(`order`). 우선순위 변경은 `pending` 항목만 가능(`NOT_PENDING`).
- **취소/재시도**: `cancelQueueItem`은 `pending`/`generating` 항목을 큐에서 제거한다. `retryFailed`는 `failed → pending`으로 진행률 0, `attempts` 증가.
- **재연결 점수**: 해상도 비율은 종횡비(aspect ratio) 유사도 기준이라 1/2·1/4 프록시와 원본이 같은 비율이면 만점이다. 다른 기준이 필요하면 `options.weights`/`options.threshold`로 조정한다.
- **용량 추정**: 예상 프록시 용량은 `원본 용량 × scale²`(면적 비율) 근사치다. 실제 완료 프록시에 `proxy.sizeBytes`가 있으면 `deriveStorageSummary`가 실측값을 사용한다.
- **일괄 토글 조건**: `canToggleProxy`는 선택한 모든 클립이 `done`일 때만 true. 생성/취소/재시도/재연결은 해당 상태가 하나라도 있으면 true.
- **프리셋**: 문자열 `'1/2' | '1/4' | '1/8'`만 허용. 등록 시 잘못된 프리셋이면 배치 전체가 거부된다.
