# 몬타컷 렌더 출력 파일명 검사 결과

## 요약

- 전체 작업: 11건
- 통과: 2건
- 경고: 1건
- 오류: 8건
- 사유 수: 오류 9건, 경고 5건

## 작업별 제안 경로

| 작업 ID | 상태 | 요청 경로 | 제안 경로 | 사유 코드 |
|---|---|---|---|---|
| job-normal | 통과 | `renders/project-a/intro.mp4` | `renders/project-a/intro.mp4` | - |
| job-dup-a | 통과 | `renders/project-a/outro.mp4` | `renders/project-a/outro.mp4` | - |
| job-dup-b | 오류 | `renders/project-a/outro.mp4` | `renders/project-a/outro-2.mp4` | DUPLICATE_OUTPUT_PATH, SUFFIX_APPLIED |
| job-existing | 오류 | `renders/project-b/already.mp4` | `renders/project-b/already-2.mp4` | EXISTING_FILE_OVERWRITE, SUFFIX_APPLIED |
| job-case | 오류 | `renders/project-c/promo.mp4` | `renders/project-c/promo-2.mp4` | CASE_INSENSITIVE_COLLISION, SUFFIX_APPLIED |
| job-unicode | 오류 | `renders/project-d/café.mp4` | `renders/project-d/café-2.mp4` | UNICODE_NORMALIZATION_COLLISION, SUFFIX_APPLIED |
| job-forbidden | 오류 | `renders/project-e/final:cut?.mp4` | `renders/project-e/final-cut-.mp4` | FORBIDDEN_CHARACTER |
| job-long | 오류 | `renders/project-f/long-segment-name-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.mp4` | `renders/project-f/long-segment-name-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.mp4` | FILENAME_TOO_LONG, PATH_TOO_LONG |
| job-ext | 경고 | `renders/project-g/teaser.mov` | `renders/project-g/teaser.mov` | EXTENSION_PRESET_MISMATCH |
| job-reserved | 오류 | `renders/project-h/CON.mp4` | `renders/project-h/_CON.mp4` | RESERVED_NAME |
| job-longpath | 오류 | `renders/project-i/very/deep/folder/structure/for/testing/path/limit/path-length-check-yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy.mp4` | `renders/project-i/very/deep/folder/structure/for/testing/path/limit/path-length-check-yyyyyyyyyyyyyyyyyyyyyyyyyyyyyy.mp4` | PATH_TOO_LONG |

## 작업별 상세 사유

### job-normal — 통과

- 요청 경로: `renders/project-a/intro.mp4`
- 제안 경로: `renders/project-a/intro.mp4`
- 사유: 없음 (통과)

### job-dup-a — 통과

- 요청 경로: `renders/project-a/outro.mp4`
- 제안 경로: `renders/project-a/outro.mp4`
- 사유: 없음 (통과)

### job-dup-b — 오류

- 요청 경로: `renders/project-a/outro.mp4`
- 제안 경로: `renders/project-a/outro-2.mp4`
- [오류] 중복 출력 경로 (`DUPLICATE_OUTPUT_PATH`): 작업 job-dup-a의 제안 경로(renders/project-a/outro.mp4)와 같은 경로입니다. (관련 작업: job-dup-a)
- [경고] 접미사 적용 (`SUFFIX_APPLIED`): 충돌을 피하기 위해 접미사 "-2"를 적용해 "outro-2.mp4"(으)로 제안합니다.

### job-existing — 오류

- 요청 경로: `renders/project-b/already.mp4`
- 제안 경로: `renders/project-b/already-2.mp4`
- [오류] 기존 파일 덮어쓰기 (`EXISTING_FILE_OVERWRITE`): 기존 파일(renders/project-b/already.mp4)을 덮어씁니다. (관련 경로: `renders/project-b/already.mp4`)
- [경고] 접미사 적용 (`SUFFIX_APPLIED`): 충돌을 피하기 위해 접미사 "-2"를 적용해 "already-2.mp4"(으)로 제안합니다.

### job-case — 오류

- 요청 경로: `renders/project-c/promo.mp4`
- 제안 경로: `renders/project-c/promo-2.mp4`
- [오류] 대소문자 충돌 (`CASE_INSENSITIVE_COLLISION`): 기존 파일(renders/project-c/Promo.mp4)과 대소문자만 다릅니다(macOS/Windows). (관련 경로: `renders/project-c/Promo.mp4`)
- [경고] 접미사 적용 (`SUFFIX_APPLIED`): 충돌을 피하기 위해 접미사 "-2"를 적용해 "promo-2.mp4"(으)로 제안합니다.

### job-unicode — 오류

- 요청 경로: `renders/project-d/café.mp4`
- 제안 경로: `renders/project-d/café-2.mp4`
- [오류] 유니코드 정규화 충돌 (`UNICODE_NORMALIZATION_COLLISION`): 기존 파일(renders/project-d/café.mp4)과 유니코드 정규화(NFC/NFD) 결과가 같습니다. (관련 경로: `renders/project-d/café.mp4`)
- [경고] 접미사 적용 (`SUFFIX_APPLIED`): 충돌을 피하기 위해 접미사 "-2"를 적용해 "café-2.mp4"(으)로 제안합니다.

### job-forbidden — 오류

- 요청 경로: `renders/project-e/final:cut?.mp4`
- 제안 경로: `renders/project-e/final-cut-.mp4`
- [오류] 금지 문자 (`FORBIDDEN_CHARACTER`): 금지 문자(":", "?")를 "-"(으)로 대체했습니다.

### job-long — 오류

- 요청 경로: `renders/project-f/long-segment-name-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.mp4`
- 제안 경로: `renders/project-f/long-segment-name-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.mp4`
- [오류] 파일명 길이 초과 (`FILENAME_TOO_LONG`): 파일명 길이(112자)가 최대 80자를 초과해 확장자를 보존하며 줄였습니다.
- [오류] 경로 길이 초과 (`PATH_TOO_LONG`): 전체 경로 길이(130자)가 최대 120자를 초과해 파일명을 줄였습니다.

### job-ext — 경고

- 요청 경로: `renders/project-g/teaser.mov`
- 제안 경로: `renders/project-g/teaser.mov`
- [경고] 확장자-프리셋 불일치 (`EXTENSION_PRESET_MISMATCH`): 프리셋 "youtube-1080p"의 예상 확장자는 ".mp4"이지만 요청 확장자는 ".mov"입니다.

### job-reserved — 오류

- 요청 경로: `renders/project-h/CON.mp4`
- 제안 경로: `renders/project-h/_CON.mp4`
- [오류] 예약어 (`RESERVED_NAME`): Windows 예약어 파일명("CON.mp4") 앞에 "_"를 붙여 "_CON.mp4"(으)로 제안합니다.

### job-longpath — 오류

- 요청 경로: `renders/project-i/very/deep/folder/structure/for/testing/path/limit/path-length-check-yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy.mp4`
- 제안 경로: `renders/project-i/very/deep/folder/structure/for/testing/path/limit/path-length-check-yyyyyyyyyyyyyyyyyyyyyyyyyyyyyy.mp4`
- [오류] 경로 길이 초과 (`PATH_TOO_LONG`): 전체 경로 길이(130자)가 최대 120자를 초과해 파일명을 줄였습니다.
