import { assertPositiveNumber } from './preset-util.mjs';

/** 짝수 내림 정렬. 최소 2. */
export function alignEvenDown(value) {
  if (!Number.isFinite(value) || value < 2) return 2;
  return Math.max(2, Math.floor(value / 2) * 2);
}

/** 짝수 최근접 정렬. 최소 2. */
export function alignEvenNearest(value) {
  if (!Number.isFinite(value) || value < 2) return 2;
  return Math.max(2, Math.round(value / 2) * 2);
}

/**
 * 해상도 상한 안에 들어가도록 비율을 유지하며 짝수로 내림 정렬한 치수를 제안한다.
 * 상한이 null이면 해당 축은 제한하지 않는다.
 */
export function fitWithinCaps(width, height, maxWidth, maxHeight) {
  assertPositiveNumber(width, 'width');
  assertPositiveNumber(height, 'height');
  const capW = maxWidth == null ? width : maxWidth;
  const capH = maxHeight == null ? height : maxHeight;
  if (capW <= 0 || capH <= 0) {
    throw new TypeError('maxWidth/maxHeight는 null 또는 0보다 큰 숫자여야 합니다.');
  }
  const scale = Math.min(1, capW / width, capH / height);
  const evenCapW = alignEvenDown(capW);
  const evenCapH = alignEvenDown(capH);
  const fitW = Math.min(alignEvenDown(width * scale), evenCapW);
  const fitH = Math.min(alignEvenDown(height * scale), evenCapH);
  return {
    width: Math.max(2, fitW),
    height: Math.max(2, fitH),
    scale,
    evenAligned: true,
  };
}

/**
 * 타임라인·프리셋·정책을 바탕으로 출력 기하(해상도/fps)와 관련 플래그를 계산한다.
 * 판정 문구(issue) 생성은 inspect.js에서 담당한다.
 */
export function resolveGeometry({ timeline, preset, policy }) {
  const sourceWidth = timeline.width;
  const sourceHeight = timeline.height;
  const sourceFps = timeline.fps;

  const maxWidth = preset.maxWidth ?? null;
  const maxHeight = preset.maxHeight ?? null;
  const maxFps = preset.maxFps ?? null;

  const alignedSourceWidth = alignEvenDown(sourceWidth);
  const alignedSourceHeight = alignEvenDown(sourceHeight);
  const oddSourceAdjusted =
    alignedSourceWidth !== sourceWidth || alignedSourceHeight !== sourceHeight;

  // 1) 상한 초과 여부와 다운스케일 제안 치수
  const capExceeded =
    (maxWidth != null && sourceWidth > maxWidth) ||
    (maxHeight != null && sourceHeight > maxHeight);

  let suggestedWidth = null;
  let suggestedHeight = null;
  if (capExceeded) {
    const fit = fitWithinCaps(sourceWidth, sourceHeight, maxWidth, maxHeight);
    suggestedWidth = fit.width;
    suggestedHeight = fit.height;
  }

  // 2) 프리셋이 목표(또는 최소) 치수를 지정한 경우 업스케일/다운스케일 판단
  const targetWidthRaw = preset.targetWidth ?? preset.minWidth ?? null;
  const targetHeightRaw = preset.targetHeight ?? preset.minHeight ?? null;
  const targetSpecified = targetWidthRaw != null || targetHeightRaw != null;

  let targetWidth = null;
  let targetHeight = null;
  if (targetSpecified) {
    if (targetWidthRaw != null && targetHeightRaw != null) {
      targetWidth = alignEvenNearest(targetWidthRaw);
      targetHeight = alignEvenNearest(targetHeightRaw);
    } else if (targetWidthRaw != null) {
      targetWidth = alignEvenNearest(targetWidthRaw);
      targetHeight = alignEvenNearest((sourceHeight * targetWidth) / sourceWidth);
    } else {
      targetHeight = alignEvenNearest(targetHeightRaw);
      targetWidth = alignEvenNearest((sourceWidth * targetHeight) / sourceHeight);
    }
  }

  const targetExceedsCap =
    targetSpecified &&
    ((maxWidth != null && targetWidth > maxWidth) ||
      (maxHeight != null && targetHeight > maxHeight));

  const upscaleRequired =
    targetSpecified &&
    (targetWidth > alignedSourceWidth || targetHeight > alignedSourceHeight);
  const targetSmaller =
    targetSpecified &&
    (targetWidth < alignedSourceWidth || targetHeight < alignedSourceHeight);

  // 3) 최종 출력 치수 결정
  let width;
  let height;
  if (targetSpecified) {
    width = targetWidth;
    height = targetHeight;
  } else if (capExceeded) {
    width = suggestedWidth;
    height = suggestedHeight;
  } else {
    width = alignedSourceWidth;
    height = alignedSourceHeight;
  }

  const downscaled = capExceeded || targetSmaller;
  const upscaled = upscaleRequired;

  // 4) fps 상한
  const fpsCapExceeded = maxFps != null && sourceFps > maxFps;
  const fps = fpsCapExceeded ? maxFps : sourceFps;

  return {
    sourceWidth,
    sourceHeight,
    sourceFps,
    width,
    height,
    fps,
    evenAligned: width % 2 === 0 && height % 2 === 0,
    oddSourceAdjusted,
    alignedSourceWidth,
    alignedSourceHeight,
    capExceeded,
    maxWidth,
    maxHeight,
    suggestedWidth,
    suggestedHeight,
    targetSpecified,
    targetWidth,
    targetHeight,
    targetExceedsCap,
    targetSmaller,
    downscaled,
    upscaleRequired,
    upscaled,
    fpsCapExceeded,
    maxFps,
    suggestedFps: fps,
  };
}
