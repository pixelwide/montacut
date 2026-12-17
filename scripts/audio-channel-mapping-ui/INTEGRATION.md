# 통합 가이드 (audio-channel-mapping-ui)

DOM/프레임워크 의존 없는 순수 상태·연산 모듈. Node ESM, 의존성 0.

## 본체 연결 지점

- **클립/시퀀스 모델**: 클립(또는 시퀀스) 오디오 메타에 `mapping` 필드로 직렬화 상태 저장.
  `serialize(state)` 문자열을 그대로 저장하고 로드 시 `deserialize(text)` 사용.
- **UI(믹서/클립 인스펙터)**: 버튼 클릭 → `applyPreset(state, name)`, 채널 편집 → `setOutputTerms`/`addTerm`/`removeTerm`/`setTermGain`/`clearOutput`.
  반환값은 새 상태(불변)이므로 그대로 스토어에 커밋.
- **플레이백/익스포트 오디오 그래프**: `state.outputs`의 각 항목 `{ channel, terms:[{source,gain}] }`을 출력 채널별 GainNode 합산(term = source→gain)으로 그대로 매핑. `channel`/`source` 이름은 `LAYOUTS` 순서와 일치.
- **검증/경고 UI**: `validateMapping(state)`의 `errors`/`warnings`(무음 출력 `SILENT_OUTPUT`)를 배지·토스트에 사용.
- **잠금**: 잠긴 클립은 `lock(state)`로 표시. 모든 변경 함수가 `code==='LOCKED'` 예외를 던지므로 UI에서 비활성화 + 방어 가능.
- **되돌리기**: 변경 전 `snapshot(state)`를 히스토리에 push, undo 시 `restore(snap)`. 초기화는 `reset(state)`(레이아웃 동일 시 identity, 불일치 시 빈 custom).
- **AI/레시피 지시**: `createMapping({sourceLayout, outputLayout, preset})` + `applyPreset`/`setOutputTerms` 데이터만으로 조작 가능. DOM 불필요.

## API 요약

- 상수: `LAYOUTS`(`mono`/`stereo`/`5.1` 채널 이름·순서), `GAIN_MIN=0`, `GAIN_MAX=4`, `PRESETS`
- 프리셋: `identity`, `swap`(stereo/5.1), `left-only`, `right-only`(stereo), `mono-mix`(stereo→mono, 0.5/0.5), `mono-to-stereo`, `downmix-5.1-to-stereo`(FL/FR=1, FC/SL/SR=0.707)
- 생성/변경: `createMapping`, `applyPreset`, `setOutputTerms`, `setTermGain`, `addTerm`, `removeTerm`, `clearOutput`, `lock`, `unlock`, `reset`
- 검증/직렬화: `validateMapping`, `serialize`, `deserialize`, `snapshot`, `restore`

## 주의점

- 프리셋 적용 후 수동 조정 시 `preset`은 자동으로 `'custom'`이 된다.
- 계수는 선형 게인이며 변경 함수에서 `[0, 4]`로 클램프된다. `deserialize`는 범위 밖/미존재 채널을 오류로 거부(`code==='INVALID_STATE'`).
- `left-only`/`right-only`는 반대쪽 출력이 빈 배열(무음)이므로 `validateMapping`에서 `SILENT_OUTPUT` 경고가 난다(의도된 동작).
- 모든 변경 함수는 불변(새 객체 반환). 원본 상태를 직접 수정하지 말 것.
- 테스트: `node --test audio-channel-mapping-ui.test.mjs` (13개).
