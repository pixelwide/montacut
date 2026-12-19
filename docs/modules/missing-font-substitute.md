# missing-font-substitute 통합 메모

`src/modules/missing-font-substitute.mjs`는 DOM·fs·path·Electron에 의존하지 않는 순수 ESM 모듈이다.
모든 공개 함수는 입력을 변경하지 않고 JSON 직렬화 가능한 동결 객체를 반환한다.

## 본체 연결 지점

| 영역 | API | 용도 |
| --- | --- | --- |
| 프로젝트 열기 | `detectMissingFonts({ projectFonts, installedFonts, clips? })` | 미설치 글꼴·사용 클립 수(`clipIds`, `clipCount`)·`ui` 아이콘/톤 산출 |
| 대체 후보 목록 | `suggestFontSubstitutes({ projectFonts, installedFonts, clips?, limit? })` | 누락 글꼴별 `suggestions[]`와 `recommended` 계산 |
| 대체 계획 | `buildSubstitutionPlan({ projectFonts, installedFonts, clips?, choices?, limit? })` | 전체/클립별 대체 적용 계획, 원래 글꼴 정보 보존, `status`/`unresolved`/`ui` 산출 |
| 타임라인 적용 | `applyFontSubstitution(clips, plan)` | 클립의 글꼴 필드를 대체 글꼴로 교체하고 `originalFont`·`fontSubstitution` 메타데이터 보존 |
| 글꼴 설치 후 복원 | `restoreOriginalFonts(clips, installedFonts)` | `originalFont`가 다시 설치되면 원래 글꼴로 복원, 아니면 `pending`에 유지 |
| 설치 매칭 단건 | `matchInstalledFont(font, installedFonts)`, `isFontAvailable(font, installedFonts)` | 대소문자·공백·굵기/스타일 변형 매칭 확인 |
| AI/API 레시피 | `FONT_SUBSTITUTE_OPERATION`, `runFontSubstituteRecipe({ op, ... })` | `detect`/`suggest`/`plan`/`apply`/`restore`/`match`를 같은 순수 함수로 호출 |

## 입력 형태

- `projectFonts`: 글꼴 이름 문자열 또는 `{ name|fontFamily|family, weight?|fontWeight?, style?|fontStyle?, clipIds? }` 배열.
  `clips`가 있으면 클립의 글꼴도 사용 목록에 합쳐지고 `clipIds`로 사용 클립이 집계된다.
- `installedFonts`: 설치 글꼴 이름 문자열 또는 `{ name|family, weight?, style? }` 배열.
  family만 있는 항목은 같은 family의 굵기/스타일 변형을 설치된 것으로 간주한다.
- `clips`: `{ clipId?, id?, font|fontFamily|fontName, fontWeight?, fontStyle? }` 배열.
- `choices`: 아래 둘 중 하나.
  - 배열: `{ font|fontKey|key, substitute, scope?: 'all'|'clips', clipIds?: string[] }`
  - 객체 맵: `{ [fontNameOrKey]: substituteName | { substitute, scope?, clipIds? } }`
  - `choices`를 생략하면 `recommended`를 전체에 자동 적용한다.

## UI 흐름 메모 (아이콘 중심 심플 UI)

- 프로젝트 열기 직후 `detectMissingFonts`/`buildSubstitutionPlan` 결과의 `ui.icon`(`warning`/`swap`/`check`), `ui.tone`, `ui.label`, `ui.hint`를 경고 배지·목록 헤더에 그대로 매핑한다.
- `missing[]`에는 `name`, `clipCount`, `suggestions[]`가 있으므로 "경고 아이콘 + 누락 글꼴 목록 + 추천 1개" 흐름으로 렌더링한다.
- 클립별 조정은 `assignments[].overrides`와 `clipAssignments[]`로 표시하고, 적용 시 `applyFontSubstitution` 결과를 타임라인 상태로 교체한다.
- 저장/재개 후 원래 글꼴이 설치되어 있으면 `restoreOriginalFonts`로 일괄 복원한다.

## 주의점

- 플랫폼 의존 부분은 설치 글꼴 목록 수집(예: macOS 시스템 폰트 스캔)뿐이며 호스트/어댑터가 문자열 배열로 넘긴다. 이 모듈 자체는 맥·윈도우·리눅스 공통 순수 계산만 담당한다.
- 잘못된 입력(비배열·널 항목·중복 글꼴·빈 이름)은 `warnings[]`에 기록하거나 `err.code === 'E_FONT_SUBSTITUTE_INPUT'`으로 거부한다.
- `applyFontSubstitution`은 클립에 `font`, `fontFamily`, `fontWeight`, `fontStyle`, `originalFont`, `fontSubstitution`을 기록한다. 프로젝트 저장 시 클립의 `originalFont`를 함께 보존해야 나중에 복원할 수 있다.
- export 이름은 `FONT_SUBSTITUTE_*`/`*FontSubstitute*` 계열로 구분해 기존 `src/modules` 모듈(`createState`, `buildPlan`, `normalizeFontName` 등)과 충돌하지 않는다.
