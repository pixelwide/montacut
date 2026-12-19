# 오디오 채널 스왑·모노 다운믹스 UI 준비 모듈

대상: `monta-audio-channel-swap-mono-ui-prep.mjs` (순수 함수, DOM/타이머 의존 없음, 플랫폼 의존 코드 없음)

## 본체 연결 지점
- 클립별 오디오 채널 설정을 `{ swap, mono, only }`로 보관하고, UI 변경 시 `normalizeSettings` → `buildChannelMatrix(clip.sourceChannels, settings)` 순으로 호출.
- 반환된 `{ sourceChannels, outputChannels, matrix }`를 렌더/믹싱 단계에 넘겨 채널 매핑 적용. `outputChannels`가 1이면 모노(다운믹스/단독), 소스와 같으면 스왑/원본 유지.
- 미리듣기·테스트에는 `applyMatrix(inputChannels, built)`를 그대로 사용(입력 채널별 샘플 배열).
- 설정 영속화는 `serialize`/`deserialize`, AI API·레시피 지시는 `resolveRecipe`/`toRecipe`로 같은 설정 모델에 수렴.
- UI 표시(비활성/충돌 안내)는 `sourceChannels`와 설정으로 판단: 1채널 소스는 `swap`/`only` 불가, `mono`는 가능.

## 공개 API
| 구분 | 함수 |
|---|---|
| 설정 | `normalizeSettings({ swap, mono, only })` → 새 정규화 객체 |
| 레시피/AI | `resolveRecipe(['swap', { op: 'left' }])`, `toRecipe(settings)` |
| 매핑 | `buildChannelMatrix(sourceChannels, settings)` → `{ sourceChannels, outputChannels, settings, matrix }` |
| 적용 | `applyMatrix(inputChannels, built)` → 출력 채널 배열 |
| 직렬화 | `serialize(settings)`, `deserialize(text)` |
| 상수 | `VERSION`, `OPS` |

## 동작 규칙
- 매트릭스는 출력 행 우선(`matrix[out][in]`), `out[j] = Σ matrix[j][i] * in[i]`.
- 연산 순서: `swap` 먼저, 그다음 `only` 선택 또는 `mono` 다운믹스.
  - `swap`: 0/1번 채널 교환, 2채널 이상만 허용(3채널 이상은 나머지 유지, 출력 채널 수 동일).
  - `mono`: 전체 소스 채널 균등 평균(가중치 `1/N`), 출력 1채널(1채널 소스는 항등).
  - `only: 'left'|'right'`: 지정 채널만 1.0으로 출력 1채널, 2채널 이상만 허용.
- 조합: `swap + only` 허용(스왑 후 선택), `mono + only` 충돌(`RangeError`), `swap + mono` 충돌(`RangeError`), `only`에 `left`/`right` 외 값 거부.
- 검증: `sourceChannels`는 양의 정수, 잘못된 타입은 `TypeError`, 범위/충돌/알 수 없는 키·op는 `RangeError`.
- `deserialize`는 `version === 1`, 알 수 없는 필드, 설정 유효성(충돌 포함)을 검증하고 실패 시 예외.

## 통합 시 주의
- 입력 설정/채널 배열은 변경하지 않으며 항상 새 객체를 반환.
- `matrix` 가중치는 호출자 쪽에서 클램프/리미트하지 않으므로, 모노 다운믹스 레벨 보정이 필요하면 `mono` 가중치를 렌더 단계에서 스케일할 것.
- 플랫폼 원칙(맥 기준): 이 모듈은 순수 JS라 맥/Windows/Linux 차이가 없음. 경로·인코더·단축키 차이는 본체의 교체 가능한 경계 뒤에 둔다.
