# W73 D1~D4 기능 인수 증거 (초안) — 최종 인수 아님

- 상태: 자체 PASS 선언 금지. 네온 재판정 대기.
- 라벨: 이 캡처는 D1~D4 기능 인수 증거다(보드 잘림/겹침, 승인 후 필름스트립, 도크·카드 실썸네일, 저장·재개 후 상태 일치, 재출력 SHA 동일). 최종 R01~R10 인수가 아니다.
- 한계: MV 클립 복사본을 대체 소스로 썼고 오디오·자막 등은 합성 픽스처다. 실제 웨딩 소스 R01~R10은 A74 준비 후 동일 후보 버전으로 재캡처가 필요하다. MV 대체 캡처로 최종 인수/PASS를 선언하지 않는다.
- 후보: w73-integrate HEAD 197340526d33a383163c7b148c469d202efbd638 (기준 f6bff64, 3레인 cherry-pick). 게시본 ~/montacut-publish 미접촉, 격리 워크트리 ~/cb-work/w73-integrate에서만 실행.
- 실행 바이너리: desktop/target/release/montacut_desktop (SHA256 a0b311a1db9cbacdb40726334cefccd907be6b2f7ea9a83707154d3df5c2f381), dist/web index SHA256 dd1e37526d5becedfb54ee1040e283af9333fa055f2a13f7cb66ffb228915762.

## 통합 게이트 (merge-gate.sh, 79초, 로그 gate.log)

- 결과: GATE FAIL (exit 1). 첫/유일 실패 지점: npm test의 pretest gate:selfcheck — "merge batch exceeds 1 commit(s) (got 3)" (batchCommitLimit 1, 통합 커밋 3개). 이 실패로 vitest/node 본 테스트는 실행되지 않았다(수집 수만 확인: vitest 180, node 7005). 임의 수정·스쿼시·우회하지 않았다. 부모 판단 필요: 3레인 통합을 1커밋으로 스쿼시할지, 배치 한도를 조정할지.
- PASS: svelte-check 0, build:web, desktop release build, test:scripts 6795 pass / 0 fail (20.26초), 민감 파일명 0, 작성자 pixelwide.
- 맥2 시작 시 load 2.60/3.48/3.60, 디스크 여유 17Gi. 게이트 중 병렬 작업으로 load가 일시 상승했다.

## D1~D4 기능 캡처 (verify.mjs run-1, MV 대체)

- 스크립트 체크 51/51 (기능 체크 수치일 뿐 최종 인수 PASS 아님), 실패 체크 0. 전체 소요 667초(11분 7초), 25분 상한 이내.
- 보드/타임라인 겹침: overlapPx 0, lastRowOverStatusPx 0 (b3-statusbar-no-track-overlap).
- 승인·재생성 후 필름스트립: S03 실프레임 11개 중 11개 로드 (b2-regenerated-cut-filmstrip-real-frames).
- 도크·카드 실썸네일: 스틸 카드 VIDEO 썸네일 표시, 폴백 IMG 썸네일 로드 (b1-still/fallback-thumbnail-shown).
- 저장·재개: 프로젝트 편집 상태 해시 재개 전후 동일 (sha256:1f34af35...), 자막 8개 유지, 승인 자산 26/26 일치. 게이트 단일 진실: 헤더 "출력 가능" = 인스펙터 PASS (wedding-w4).
- 자막 번인 8/8, 싱크 최대 오차 0ms (lag 0프레임), 정렬 오차 0프레임.
- 출력: 1920x1080 24fps 141.014초 H.264/AAC, 322,519,906바이트, SHA256 de347304b8033bfdab5d67914def12e28338386d9f9e0f0b66a28ce7295f9b53.
- 출력 시간: 1차 exportWallMs 244,604 (약 4분 5초, encode 13.83fps — x264 threads=1 영향 포함), 재출력 242,970ms, 재출력 SHA 1차와 동일 (identicalToFirst true).
- 캡처: run-1/R01~R10 및 C02b/C05/C05b/C05c/C09 PNG, run-1/verify.json 보존. 대용량 run 산출물(렌더 MP4·Chrome 프로필·미디어 캐시)은 정리했다.

## 남은 것

1. 게이트 배치 커밋 한도(3 > 1) 처리 결정 후 전수 npm test 재실행.
2. A74 실제 웨딩 소스 준비 후 동일 후보 버전으로 최종 R01~R10 재캡처.
3. 네온 재판정. 그 전까지 최종 인수/PASS 선언 금지.
