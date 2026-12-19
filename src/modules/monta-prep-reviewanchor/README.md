# 몬타컷 리뷰 코멘트 구간 앵커 정합 검사기 (통합 준비본)

클립 편집(트리밍·이동·속도 변경·삭제) 후 타임라인 리뷰 코멘트 앵커가 올바른 구간을 가리키는지 검증하는 순수 모듈입니다. 기존 몬타컷 코드나 실제 프로젝트 파일에 의존하지 않으며, 의존성 없는 Node.js(ESM)로 동작합니다.

## 구성

- `scripts/review/anchor.mjs` — 앵커 모델, 검증, 편집 연산별 재계산, 체크리스트 정렬·포맷
- `scripts/review/cli.mjs` — 합성 픽스처에 편집 연산을 적용해 체크리스트 출력
- `scripts/review/index.mjs` — 공개 API 재수출
- `fixtures/synthetic.json` — 합성 클립 3개·코멘트 5개·편집 연산 4개(가상 표시명만 사용)
- `test/anchor.test.mjs` — `node:test` 기반 테스트
- `INTEGRATION.md` — 파일 목록, 복사 위치, u10Review 연계점, 원본과 달라진 점

## 실행

```bash
npm test          # 전체 테스트 (node --test)
npm run demo      # 합성 픽스처 시나리오 체크리스트 출력
node scripts/review/cli.mjs fixtures/synthetic.json
```

## 모델 요약

- 단위: 밀리초(ms), `speed` 1 = 원속도, 2 = 2배속(타임라인 길이 절반).
- 클립: `id`, `sourceLengthMs`, `sourceInMs`, `sourceOutMs`, `speed`, `timelineStartMs`
- 앵커: `commentId`, `clipId`, `sourceInMs`, `sourceOutMs`, `timelineInMs`, `timelineOutMs`, `author`(표시명), `resolved`
- 타임라인 좌표는 `timelineStartMs + (sourceMs - sourceInMs) / speed`로 파생하며, 저장된 앵커의 타임라인 값은 편집 시 항상 이 식으로 재계산됩니다.
- 상태: `ok` / `partial_loss`(트리밍으로 일부 소실) / `orphan`(클립 삭제 `clip_deleted` 또는 트리밍으로 전체 소실 `trimmed_out`)

## 거부 규칙

`AnchorError.code`로 구분합니다: `INVERTED_RANGE`(소스/타임라인 구간 역전), `OUT_OF_SOURCE_BOUNDS`(음수 또는 소스 길이 초과), `OUT_OF_CLIP_RANGE`(현재 클립 소스 범위와 겹치지 않음), `DUPLICATE_COMMENT_ID`, `DUPLICATE_CLIP_ID`, `UNKNOWN_CLIP`, `UNKNOWN_COMMENT`, `UNKNOWN_OP`, `INVALID_ANCHOR`, `INVALID_CLIP`.

이 모듈의 결과는 제안이며 실제 적용 전 검토가 필요합니다.
