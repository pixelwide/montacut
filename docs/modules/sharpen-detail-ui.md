# 샤픈·디테일 강도 UI 모듈 통합 메모

대상: `sharpen-detail-ui.mjs` (순수 ESM, DOM/Node 전용 API 없음 → 브라우저 번들·Worker·Node 모두에서 그대로 import).
검증: `node --test` (19개 테스트 통과).

## 본체 연결 지점

1. **UI 패널 (강도/반경/임계값 슬라이더)**
   - 슬라이더 범위·스텝은 `SHARPEN_LIMITS`에서 읽어 하드코딩을 피한다.
   - 입력 이벤트마다 `validateSettings(draft)` 호출 → `errors`는 안내 문구, `clamped`는 "범위 보정됨" 표시, `value`를 상태에 반영.
   - 프리셋 버튼(약/표준/강)은 `applyPreset('weak'|'standard'|'strong')` 또는 한글 라벨 그대로 전달. 이름이 잘못되면 `RangeError`이므로 버튼 id는 `SHARPEN_PRESETS` 키에서 생성한다.
2. **미리보기/렌더 파이프라인**
   - 캔버스 픽셀을 채널 배열로 읽어 `sharpenChannel(values, settings)` (1D 근사) 또는 외부 블러 결과가 있으면 `sharpenPixels(originals, blurred, settings)` 사용.
   - 반환값은 0~255 정수 배열이므로 그대로 `ImageData`에 기록 가능.
   - 반경은 `boxBlur1d` 커널 반폭(`Math.round(radius)`)으로만 쓰인다. 2D 가우시안이 필요하면 본체에서 행/열 2패스로 `boxBlur1d`를 호출하고 `sharpenPixels`로 마무리.
3. **저장/복원 및 AI 레시피**
   - 프로젝트 저장: `serializeSettings(settings)` → JSON 문자열, 복원은 `deserializeSettings(json)`.
   - AI/API 지시: `resolveSettings({ preset, intensity, radius, threshold })` 하나로 프리셋+개별 덮어쓰기를 처리. `preset`이 없으면 나머지 필드만 정규화한다.
   - 레시피 JSON에 `version: 1`을 유지. 버전이 다르면 `deserializeSettings`가 `RangeError`를 던지므로 마이그레이션 지점으로 사용.

## API 요약

| 함수 | 용도 |
| --- | --- |
| `normalizeSettings(input)` | 범위 클램프·스텝 반올림·기본값 채움 (항상 성공) |
| `validateSettings(input)` | `{ ok, errors, clamped, value }` 반환 |
| `findPreset(name)` / `applyPreset(name, overrides)` | 프리셋 조회(없으면 `null`) / 적용(없으면 `RangeError`) |
| `resolveSettings(input)` | `{ preset, ... }` 레시피 해석 |
| `sharpenPixel(o, b, settings)` | 단일 픽셀 언샤프 마스크 근사 |
| `boxBlur1d(values, radius)` | 경계 복제 1D 박스 블러 |
| `sharpenPixels(originals, blurred, settings)` | 배열 길이 검증 후 픽셀별 적용 |
| `sharpenChannel(values, settings)` | 블러→샤픈 일괄 근사 |
| `serializeSettings` / `deserializeSettings` | 버전 포함 JSON 왕복 |

## 통합 시 주의점

- **단위**: 강도는 퍼센트(100 = 원본 차이 1배), 반경은 픽셀, 임계값은 0~255 픽셀 값 차이 기준이다. 8비트가 아닌 채널(예: 0~1 실수)을 넣으면 클램프가 0/1로 잘리므로 0~255로 스케일해서 넘긴다.
- **임계값 경계**: `|original - blurred| < threshold`만 무시하고, 같으면 샤픈을 적용한다.
- **잘못된 입력**: `applyPreset`/`resolveSettings`는 알 수 없는 프리셋에 `RangeError`, `deserializeSettings`는 깨진 JSON에 `SyntaxError`, 버전 불일에 `RangeError`, 배열/`null`에 `TypeError`를 던진다. UI에서는 try/catch로 잡아 토스트 처리.
- **성능**: `sharpenPixel`은 호출마다 설정을 정규화하므로 픽셀 루프에서는 `sharpenPixels`/`sharpenChannel`을 쓴다.
- **근사 한계**: `sharpenChannel`은 1D 박스 블러 근사라 2D 이미지에서는 세로 방향 블러가 없다. 최종 화질용이 아니라 UI 미리보기·파라미터 감각 확인용이며, 본체 렌더러의 실제 가우시안 블러 결과를 `sharpenPixels`에 넘기는 경로를 권장한다.
- **상태 동결**: `SHARPEN_LIMITS`, `SHARPEN_PRESETS`, `DEFAULT_SHARPEN`은 `Object.freeze`되어 있어 직접 수정이 조용히 무시된다(엄격 모드에서는 예외). 복사해서 쓴다.
