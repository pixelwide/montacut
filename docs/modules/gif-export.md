# MontaCut GIF 내보내기 연결 지점

이 폴더는 본체 main을 건드리지 않고 GIF 내보내기 계획 모듈만 독립 구현한 준비 단위다.
의존성 없음(`gif-export.mjs`는 순수 함수만 export).

## 모듈 API

| export | 용도 |
| --- | --- |
| `DEFAULT_LIMITS` | 기본 상한(30초, 600프레임, 960×960, 1–50fps, 25MB) |
| `validateGifExportInput(input, limits?)` | 구간/해상도/fps 검증, 정규화된 frozen 객체 반환 |
| `estimateFrameCount(duration, fps)` | 예상 프레임 수 |
| `estimateGifSize({width,height,fps,duration,frames?}, options?)` | 예상 용량(휴리스틱) |
| `planPaletteFilters(input, options?)` | 2패스 `palettegen` → `paletteuse` ffmpeg 필터/argv 계획 |
| `suggestShrink(estimate, limits?)` | 상한 초과 시 축소 제안 (`proposal`은 그대로 재입력 가능) |
| `createGifExportPlan(input, {limits?, ffmpeg?})` | 위 기능을 묶은 통합 진입점 |
| `GifExportError` | `code`/`details`를 가진 검증 오류 |

오류 코드 예: `SEGMENT_REVERSED`, `SEGMENT_EMPTY`, `RESOLUTION_TOO_LARGE`,
`FPS_TOO_HIGH`, `DITHER_INVALID` 등. UI에서 코드별 메시지 매핑에 사용.

## 연결 지점 1 — 내보내기 프리셋

내보내기 프리셋(GIF 항목)에서 다음 순서로 호출한다.

1. 타임라인 선택 구간과 프리셋 값을 모아 입력 구성:
   ```js
   const input = {
     start: selection.startSec,
     end: selection.endSec,
     width: preset.gif.width,
     height: preset.gif.height,
     fps: preset.gif.fps,
   };
   ```
2. `createGifExportPlan(input, { limits: preset.gif.limits, ffmpeg: { inputPath, palettePath, outputPath } })`
   호출.
3. `plan.withinLimits === false`이면 `plan.shrink.proposal`을 사용자에게 제시
   (축소된 해상도/fps/구간, `plan.shrink.changes`, 예상 용량 `proposal.estimatedMB`).
   사용자가 수락하면 `proposal`의 `start/end/width/height/fps`로 다시
   `createGifExportPlan`을 호출해 최종 계획을 만든다.
4. 프리셋 기본값은 `DEFAULT_LIMITS`를 덮어쓰지 말고 `limits`로만 주입한다.

## 연결 지점 2 — render_host

`plan.palette`가 ffmpeg 실행 계획을 그대로 제공한다.

- `pass1.args` → 팔레트 PNG 생성 (`palette.png`)
- `pass2.args` → GIF 출력 (`output.gif`, `-loop` 포함, `-an`)
- 셸 문자열 조합 대신 `spawn('ffmpeg', args, { shell: false })`로 argv를 그대로 전달.
- 팔레트 파일은 작업별 임시 경로(`palettePath`)를 사용하고 작업 종료 후 정리.
- 진행률은 `plan.frames`(또는 `plan.shrink.proposal.frames`) 기준으로 pass1/pass2
  단계를 나눠 보고. pass1 완료 후 pass2 시작.
- ffmpeg stderr 종료 코드 실패 시 `GifExportError`가 아닌 렌더 오류로 래핑하고,
  입력 검증 실패는 렌더 시작 전에 `GifExportError.code`로 처리.
- `plan.palette`의 `fps`/`scale` 필터는 입력 파일의 실제 프레임레이트와 무관하게
  선택 구간을 `-ss`/`-t`로 자른 뒤 적용되므로 render_host는 별도 trim 필터를
  추가하지 않는다.

### ffmpeg 요구 사항

`palettegen`, `paletteuse` 필터가 포함된 ffmpeg 빌드가 필요하다(일반 배포판 기본 포함).
dither 기본값은 `sierra2_4a`, 팔레트 통계 모드는 `diff`.

## 검증

```sh
node --test gif-export.test.mjs
```

결과는 `TEST-LOG.md` 참고.
