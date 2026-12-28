# 효과 프리셋 팩 구조 (무료 기본 / 유료 팩)

## 원칙

- 프리셋은 선언형 JSON 효과 정의다. 새 픽셀 연산을 만들지 않고 기존 레지스트리
  연산(`color`, `grain`, `style`, `vignette`, `blur`, `sharpen`,
  `liftGammaGain`, `curves`, `halation`, `glow`)의 조합만 쓴다.
- 모든 프리셋은 `intensity`(강도 0..1) 파라미터 하나로 조절한다. 강도 0은
  원본과 같은 중립 상태이고, 각 연산 파라미터가 강도에 선형으로 바인딩된다.
- 적용·강도 조절·개별 해제는 레지스트리 명령
  (`effects.apply` / `effects.update` / `effects.remove`) 한 경로를 쓴다.
  UI(EffectsPanel)와 API 헬퍼(`applyEffectPreset`)가 이 명령으로 컴파일한
  레이어를 `SetClipEffects`로 저장하고, MCP 레시피와 저장 파일은 같은
  컴파일된 레이어 형식(`__fx01` 메타데이터에 프리셋 정체성 보존)을 공유한다.

## 무료 기본 프리셋 (공개 저장소)

`src/effects/presets/*.effect.json`에 두고 앱에 내장한다. 범용 기본 룩으로
사용자층을 넓히는 것이 목적이다.

| 프리셋 | 구성 연산 |
|---|---|
| 자연스러운 필름 | color, halation, grain, vignette |
| 웨딩 소프트 | liftGammaGain, color, blur, glow, vignette |
| 흑백 클래식 | style(흑백), color, grain, vignette |
| 쇼츠 팝 | color, sharpen, glow |
| 다큐멘터리 | color, sharpen, grain, vignette |
| 시네마틱 티얼 오렌지 | liftGammaGain, color, halation, grain, vignette |
| 빈티지 8mm | style(빈티지), color, blur, halation, grain, vignette |
| 오래된 TV | style(텔레비전), color, blur, glow, grain, vignette |
| 네온 글로우 | style(네온), color, glow, halation, vignette |
| 뮤직비디오 펀치 | liftGammaGain, color, sharpen, glow, grain, vignette |

첫 공식 컬렉션 10종은 전부 무료다. 편집 능력(코어·연산·레지스트리·AI/API/MCP/레시피)은
무료로 공개하고, 판매 대상은 전문 제작 결과 콘텐츠(전문 컬렉션·디자인 템플릿·자체 LUT·
연출 스킬 팩)와 제작 서비스다. AI 자율 편집은 유료로 잠그지 않는다.

## 유료 팩 (구조만 공개, 내용은 비공개)

- 유료 프리셋 정의는 공개 저장소에 넣지 않는다. 로컬 설치 폴더 형태만 정한다.

```text
<pack-folder>/
  pack.json                  # 매니페스트: packId, version, tier, name(ko/en/ja), effects[]
  presets/*.effect.json      # tier: "paid" 인 효과 정의들
```

- `src/modules/effect-pack.mjs`가 매니페스트 검증과 라이선스 확인 자리를 제공한다.
  라이선스 검증기는 레지스트리를 소유한 앱이 생성 시점에 한 번 설정하고,
  유료 정의는 그 검증기가 팩 맥락에서 승인할 때만 등록된다. 검증기가 없으면
  기본 거부(`LICENSE_REQUIRED`)이며, 호출자가 등록 시점에 스스로 승인할 수 없다.
- 결제·스토어·라이선스 발급은 이 문서의 범위가 아니며 별도 승인 후 구현한다.
- 판매 후보 콘텐츠는 공개 저장소에 넣지 않고 로컬/비공개에만 둔다.

## 새 프리셋 추가 절차

1. 기존 연산 조합으로 JSON 정의를 작성한다(`name`/`description` ko·en·ja 필수).
2. `validateEffectDefinition` 통과와 강도 0 중립, 기본 강도에서 필터 생성 확인.
3. 같은 프레임 전후 비교 캡처와 미리보기↔MP4 일치 확인 후 병합한다.

## 공개 분류 게이트 (커밋·push 전 필수)

기존 병합 게이트(전수테스트·분리검수·민감정보 0건)에 다음을 추가한다.

1. 신규 콘텐츠 파일을 `공개 / 판매 후보 / 내부 / 권리 미확인`으로 분류한다.
2. 공개로 분류된 파일만 공개 Git 작업 트리에 둔다. 미분류 파일은 커밋·push 차단.
3. 공개 전 재배포 권리와 자산 출처를 확인한다(폰트·외부 자산·고객 자료 포함).
4. 검수 자료·테스트 fixture·프로젝트 저장본·빌드 산출물까지 검사하고,
   push에 포함되는 모든 중간 커밋을 검사한다.
5. 판매 예정 프리셋 완성 JSON·전문 LUT 원본/재생성 수치·전문 디자인 원본·
   장르별 연출 판단표/상품용 AI 레시피는 공개 금지다.
6. 공개 본체는 유료 팩 없이도 전체 편집과 출력이 가능해야 한다.
