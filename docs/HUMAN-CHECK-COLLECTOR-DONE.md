# HUMAN-CHECK-COLLECTOR-DONE

작성일: 2026-12-16 KST
브랜치: `par/cb-humancollect`
작업 범위: 신규 파일 3개만 추가 (기존 파일 수정 0건)

## 산출물

- `scripts/human-check/collect_evidence.mjs` — 사람 확인 23건 증거 수집기
  - 입력 결과 JSON 파일 경로 또는 입력 없음(빈 템플릿 생성 모드)
  - 23건 정규 ID(`H-01`~`H-04`, `M-01`~`M-05`, `C-01`~`C-02`, `R-01`~`R-03`, `S-01`~`S-05`, `L2-01`~`L2-04`) 검증
  - 누락·미확인·증거미비·불합격 항목 목록 및 묶음별 진행률 산출
  - 입력에 없는 항목은 자동 PASS 없이 `PENDING` 유지
  - 최종 서명 가능 여부(`signable`) 판정: 23건 전부 `PASS` + 메모 + 타임스탬프 + 검증 오류 0
  - 출력: JSON 리포트 + 사람이 읽는 요약 텍스트 (`--out-dir` 파일 저장 또는 stdout)
  - 미완료/오류 시 종료코드 1, 서명 가능 시 0
- `scripts/human-check/collect_evidence.test.mjs` — `node --test` 자체 테스트
- `scripts/human-check/README.md` — 사용법·입력 형식·판정 규칙

## 검증

```bash
node --test scripts/human-check/collect_evidence.test.mjs
```

테스트 결과: 15/15 PASS (템플릿 모드 PENDING 고정, 전체 PASS 서명 가능,
누락 PENDING 유지, FAIL 차단, 증거미비 차단, 다양한 입력 형식, ID/중복/상태
검증, CLI 종료코드 및 JSON/텍스트 출력 파일 확인).

## 비고

- 자동 PASS 선언 없음: 입력에 없는 항목은 `PENDING`으로만 표시.
- 기존 파일 수정 0건, 원격 push 없음, 로컬 커밋만 수행.
