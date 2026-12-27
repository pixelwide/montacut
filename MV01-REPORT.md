# MV01 비트 펀치 검증 보고

## 상태와 검증 범위

**MV01 인수 하네스 32/32 PASS.** `evidence/mv01/report.json`의 `summary`는 32 통과·0 실패이며 `verify.log`에는 각 PASS가 기록되어 있다. 이 결과는 headless 앱 서버와 Chrome UI 자동 조작, 프레임 비교, 앱 렌더 출력을 사용한 **하네스 자체 결과**다. 별도 수동 시각 승인이나 배포 채널의 기기·스토어 인수를 뜻하지 않는다.

초기 보고서에 적힌 소재 부재·앱 실행 불가·비교 영상 부재·커밋 불가 설명은 후속 하네스 실행 및 증거 커밋 이전 상태였다. 현재 증거와 맞지 않아 이 보고에서 교체한다.

## 구현과 증거

- `src/modules/mv-beat-punch.mjs`와 `src/components/editor/InspectorPanel.svelte`: 클립 선택 범위, 강도·빈도·에너지 적응, 보호 구간을 반영한 계획 및 UI 적용.
- `src/modules/effect-stack.mjs`, `engine/crates/montacut-media/src/effect_render.rs`, `desktop/src/decoder.rs`: 비파괴 효과 레이어, 출력 렌더, 프리뷰의 비트 펀치 처리.
- `acceptance/verify-mv01.mjs`: MV 소재의 복사본을 사용한 하네스. `report.json`에는 원본 클립·오디오 불변, 부분 적용, 해제·되돌리기, 저장·재실행, 동일 입력 3회 재현, 프리뷰·출력 프레임 비교가 기록되어 있다.
- 비교 출력 `evidence/mv01/mv01-{original,weak,strong,adaptive}.mp4` 4종이 있으며, 파일별 크기·축약 SHA-256은 `REPORT.md` 말미 MV01 섹션에 기록되어 있다. `report.json`의 `steps.variants`에도 비교 MP4 4종의 `file`·`bytes`·`sha256`·미디어 정보가 기록되어 있고, 실제 파일의 크기·전체 SHA-256과 4종 모두 일치한다. 이 영상들은 하네스의 앱 렌더 결과다.

## 기존 검증 로그

`evidence/mv01/`의 로그에 통합 후보(현재 main `a888690` + MV01 변경) 기준으로 재실행한 `npm run check`, `npm test`, `npm run test:scripts`, engine·desktop Rust 테스트, `npm run build:web` 결과가 보존되어 있다. 모두 통과했고 `npm test` 사전 gate:selfcheck도 `commits=1/1`로 PASS다.

## 민감정보·Git

변경·반영 대상 71개(기존 추적 변경 69개 + 미추적 2개 `PROMPT-mv01.md`·`astra-mv-skillpack-20261227.md`) 전체를 검사했고 민감정보 패턴 검출은 **0건**이다. 검사 대상과 커밋 반영 대상은 동일한 71개로 차이 0건이며, 두 미추적 파일도 커밋에 포함한다. 대상·방법·범주별 결과는 `evidence/mv01/sensitive-scan.json`에 기록했다. `PROMPT-mv01.md`의 공개 GitHub noreply 작성자 이메일은 커밋 전 마스킹했고 값은 기록하지 않았다. 브랜치는 `feat/monta-mv01-beat-punch`이며 main 병합·push는 검수·게이트 후 수행한다.

전화번호·주민번호 형식으로 오검출된 일부 16진수 해시와 과거 보고의 커밋 식별자는 일관된 마스킹 표기로 치환했다. `report.json`의 동일성 관계와 32/32 판정, 비교 영상 4종의 수치·개수는 유지되지만, 마스킹된 해시의 원문은 보고서에서 직접 대조할 수 없다.

선행 문서·증거 수정과 미추적 2파일 포함 보정은 main 기준 단일 통합 후보 커밋으로 정리했다(이전 로컬 이력 `47b6942` 등은 통합). 당시의 `index.lock` 실패와 미커밋 설명은 현재 상태가 아니므로 폐기한다. 자기 커밋 해시는 보고서 안에 적을 수 없으므로 git log의 HEAD가 정본이다. 보고서에 적힌 마지막 해시가 HEAD보다 앞선 것은 미커밋을 뜻하지 않는다.
