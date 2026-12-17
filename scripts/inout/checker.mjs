import { CODES, SEVERITY, createIssue } from './codes.mjs';
import {
  expandRange,
  intersectRanges,
  isValidFrame,
  rangeLength,
  subtractRanges,
} from './frames.mjs';

const MODES = new Set(['full', 'inout', 'selection']);
const TRACK_TYPES = new Set(['video', 'audio', 'subtitle']);

function framesToSeconds(frames, fps) {
  if (!Number.isFinite(fps) || fps <= 0) return null;
  return Math.round((frames / fps) * 1000) / 1000;
}

function normalizeTracks(input, totalFrames, totalValid, issues) {
  const tracks = Array.isArray(input.tracks) ? input.tracks : [];
  const result = { video: [], audio: [], subtitle: [] };

  for (const track of tracks) {
    if (!track || typeof track !== 'object') continue;
    if (!TRACK_TYPES.has(track.type)) continue;
    const clips = Array.isArray(track.clips) ? track.clips : [];

    for (const clip of clips) {
      if (!clip || typeof clip !== 'object') continue;

      const validStart = isValidFrame(clip.start);
      const validEnd = isValidFrame(clip.end);
      if (!validStart || !validEnd || clip.end <= clip.start) {
        issues.push(
          createIssue(CODES.INVALID_CLIP, SEVERITY.ERROR, `클립 "${clip.id ?? '?'}" 구간이 유효하지 않습니다.`, {
            clipId: clip.id ?? null,
            trackId: track.id ?? null,
            start: clip.start,
            end: clip.end,
          }),
        );
        continue;
      }

      if (totalValid && clip.end > totalFrames) {
        issues.push(
          createIssue(CODES.INVALID_CLIP, SEVERITY.ERROR, `클립 "${clip.id ?? '?'}" 끝 프레임이 타임라인 길이를 초과합니다.`, {
            clipId: clip.id ?? null,
            trackId: track.id ?? null,
            start: clip.start,
            end: clip.end,
            totalFrames,
          }),
        );
        continue;
      }

      result[track.type].push({
        ...clip,
        trackId: track.id ?? null,
        type: track.type,
      });
    }
  }

  return result;
}

function clipListToRange(clips, range) {
  if (!range) return [];
  const out = [];
  for (const clip of clips) {
    const inter = intersectRanges({ start: clip.start, end: clip.end }, range);
    if (inter) {
      out.push({
        ...clip,
        start: inter.start,
        end: inter.end,
        originalStart: clip.start,
        originalEnd: clip.end,
      });
    }
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end || String(a.id).localeCompare(String(b.id)));
  return out;
}

export function checkExport(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('입력은 타임라인 객체여야 합니다.');
  }

  const issues = [];

  // 1) 타임라인 길이
  const rawTotal = input.totalFrames;
  const totalValid = Number.isInteger(rawTotal) && rawTotal > 0;
  const totalFrames = totalValid ? rawTotal : 0;
  if (!totalValid) {
    issues.push(
      createIssue(CODES.INVALID_TIMELINE, SEVERITY.ERROR, '타임라인 총 길이는 1 이상의 정수 프레임이어야 합니다.', {
        totalFrames: rawTotal,
      }),
    );
  }

  // 2) 모드
  const rawMode = input.mode;
  const modeValid = MODES.has(rawMode);
  const mode = modeValid ? rawMode : null;
  if (!modeValid) {
    issues.push(
      createIssue(CODES.UNKNOWN_MODE, SEVERITY.ERROR, '내보내기 모드는 full, inout, selection 중 하나여야 합니다.', {
        mode: rawMode ?? null,
      }),
    );
  }

  // 3) 핸들 여유 프레임
  const rawHandle = input.handleFrames ?? 0;
  let handleFrames = 0;
  if (!Number.isInteger(rawHandle) || rawHandle < 0) {
    issues.push(
      createIssue(CODES.INVALID_FRAME, SEVERITY.ERROR, '핸들 여유 프레임은 0 이상의 정수여야 합니다.', {
        handleFrames: rawHandle,
      }),
    );
  } else {
    handleFrames = rawHandle;
  }

  // 4) 트랙/클립 정규화 및 검증
  const tracks = normalizeTracks(input, totalFrames, totalValid, issues);

  // 5) 포함 옵션
  const includeAudio = input.includeAudio !== false;
  const includeSubtitles = input.includeSubtitles !== false;

  // 6) 요청 인/아웃 구간 검증
  const inRaw = input.inFrame;
  const outRaw = input.outFrame;
  let baseRange = null;

  if (mode === 'full') {
    baseRange = totalValid ? { start: 0, end: totalFrames } : null;
  } else if (mode === 'inout' || mode === 'selection') {
    const inValid = isValidFrame(inRaw);
    const outValid = isValidFrame(outRaw);

    if (!inValid || !outValid) {
      issues.push(
        createIssue(CODES.INVALID_FRAME, SEVERITY.ERROR, '인/아웃 지점은 0 이상의 정수 프레임이어야 합니다.', {
          inFrame: inRaw ?? null,
          outFrame: outRaw ?? null,
        }),
      );
    } else {
      if (inRaw >= outRaw) {
        issues.push(
          createIssue(CODES.IN_OUT_INVERTED, SEVERITY.ERROR, '인 프레임은 아웃 프레임보다 작아야 합니다.', {
            inFrame: inRaw,
            outFrame: outRaw,
          }),
        );
      }
      if (totalValid && (inRaw > totalFrames || outRaw > totalFrames)) {
        issues.push(
          createIssue(CODES.FRAME_OUT_OF_RANGE, SEVERITY.ERROR, '인/아웃 지점이 타임라인 범위를 벗어났습니다.', {
            inFrame: inRaw,
            outFrame: outRaw,
            totalFrames,
          }),
        );
      }
      if (inRaw < outRaw && (!totalValid || outRaw <= totalFrames)) {
        baseRange = { start: inRaw, end: outRaw };
      }
    }
  }

  // 7) 선택 모드 처리
  let selectionInfo = null;
  let selectionSpan = null;
  let selectedClips = [];

  if (mode === 'selection') {
    const rawIds = Array.isArray(input.selectedClipIds) ? input.selectedClipIds : [];
    const requestedIds = [...new Set(rawIds)];
    const videoById = new Map();
    for (const clip of tracks.video) {
      if (clip.id != null && !videoById.has(clip.id)) videoById.set(clip.id, clip);
    }

    if (requestedIds.length === 0) {
      issues.push(
        createIssue(CODES.NO_SELECTED_CLIPS, SEVERITY.ERROR, '선택 모드에서는 최소 1개의 클립을 선택해야 합니다.', {
          selectedClipIds: rawIds,
        }),
      );
    }

    const found = [];
    for (const id of requestedIds) {
      const clip = videoById.get(id);
      if (!clip) {
        issues.push(
          createIssue(CODES.SELECTED_CLIP_NOT_FOUND, SEVERITY.ERROR, `선택한 클립 "${id}"을(를) 영상 트랙에서 찾을 수 없습니다.`, {
            clipId: id,
          }),
        );
      } else {
        found.push(clip);
      }
    }

    const included = [];
    if (baseRange) {
      for (const clip of found) {
        const clipRange = { start: clip.start, end: clip.end };
        const inter = intersectRanges(clipRange, baseRange);
        if (!inter) {
          issues.push(
            createIssue(CODES.SELECTION_CLIP_OUTSIDE, SEVERITY.WARNING, `선택한 클립 "${clip.id}"이(가) 인/아웃 구간과 겹치지 않아 제외되었습니다.`, {
              clipId: clip.id,
              clipRange,
              baseRange,
            }),
          );
        } else {
          if (clip.start < baseRange.start || clip.end > baseRange.end) {
            issues.push(
              createIssue(CODES.SELECTION_PARTIAL_OVERLAP, SEVERITY.WARNING, `선택한 클립 "${clip.id}"이(가) 인/아웃 구간에 부분 포함되어 잘렸습니다.`, {
                clipId: clip.id,
                clipRange,
                baseRange,
                includedRange: inter,
              }),
            );
          }
          included.push({ clip, range: inter });
        }
      }

      if (found.length > 0 && included.length === 0) {
        issues.push(
          createIssue(CODES.SELECTION_NO_OVERLAP, SEVERITY.ERROR, '선택한 클립 중 인/아웃 구간과 겹치는 클립이 없습니다.', {
            baseRange,
            selectedClipIds: requestedIds,
          }),
        );
      }

      if (included.length > 0) {
        const start = Math.min(...included.map((x) => x.range.start));
        const end = Math.max(...included.map((x) => x.range.end));
        selectionSpan = { start, end };
        selectedClips = included.map((x) => x.clip);
      }
    }

    selectionInfo = {
      requestedIds,
      matchedIds: found.map((c) => c.id),
      included: included.map((x) => ({
        id: x.clip.id,
        requestedStart: x.clip.start,
        requestedEnd: x.clip.end,
        includedStart: x.range.start,
        includedEnd: x.range.end,
      })),
      span: selectionSpan,
    };
  }

  // 8) 핸들 확장 및 최종 구간 확정
  const preHandleRange = mode === 'selection' ? selectionSpan : baseRange;
  let finalRange = null;
  const handleInfo = {
    requested: handleFrames,
    appliedStart: 0,
    appliedEnd: 0,
    clampedStart: false,
    clampedEnd: false,
  };

  if (preHandleRange) {
    if (mode === 'full' || handleFrames === 0 || !totalValid) {
      finalRange = { ...preHandleRange };
    } else {
      const expanded = expandRange(preHandleRange, handleFrames, 0, totalFrames);
      finalRange = expanded.range;
      handleInfo.appliedStart = preHandleRange.start - expanded.range.start;
      handleInfo.appliedEnd = expanded.range.end - preHandleRange.end;
      handleInfo.clampedStart = expanded.clampedStart;
      handleInfo.clampedEnd = expanded.clampedEnd;

      if (expanded.clampedStart || expanded.clampedEnd) {
        issues.push(
          createIssue(CODES.HANDLE_OUT_OF_BOUNDS, SEVERITY.WARNING, '핸들 확장 구간이 타임라인 경계를 초과하여 타임라인 안으로 잘렸습니다.', {
            requested: handleFrames,
            rawStart: expanded.rawRange.start,
            rawEnd: expanded.rawRange.end,
            finalStart: expanded.range.start,
            finalEnd: expanded.range.end,
            clampedStart: expanded.clampedStart,
            clampedEnd: expanded.clampedEnd,
            totalFrames,
          }),
        );
      }
    }
  }

  if (finalRange && rangeLength(finalRange) <= 0) {
    issues.push(
      createIssue(CODES.EMPTY_OUTPUT, SEVERITY.ERROR, '최종 내보내기 구간의 길이가 0입니다.', {
        finalRange,
      }),
    );
  }

  // 9) 출력 클립 산출 (반개구간 [start, end) 기준)
  let videoSourceClips;
  if (mode === 'selection') {
    videoSourceClips = selectedClips;
  } else {
    videoSourceClips = tracks.video;
  }

  const videoClips = clipListToRange(videoSourceClips, finalRange);
  const audioClips = includeAudio ? clipListToRange(tracks.audio, finalRange) : [];
  const subtitleClips = includeSubtitles ? clipListToRange(tracks.subtitle, finalRange) : [];

  // 10) 커버리지/정합 검사
  if (finalRange && rangeLength(finalRange) > 0) {
    // 영상 빈 구간
    const videoGaps = subtractRanges(
      finalRange,
      videoClips.map((c) => ({ start: c.start, end: c.end })),
    );
    if (videoGaps.length > 0) {
      issues.push(
        createIssue(
          CODES.EMPTY_SEGMENT,
          SEVERITY.WARNING,
          videoClips.length === 0 ? '내보내기 구간에 영상 클립이 없습니다.' : '내보내기 구간에 영상이 비어 있는 구간이 있습니다.',
          { range: finalRange, gaps: videoGaps },
        ),
      );
    }

    // 오디오 정합/무음
    if (includeAudio) {
      if (audioClips.length === 0) {
        issues.push(
          createIssue(CODES.AUDIO_MISSING, SEVERITY.WARNING, '내보내기 구간에 오디오 클립이 없습니다.', {
            range: finalRange,
          }),
        );
      } else {
        const audioGaps = subtractRanges(
          finalRange,
          audioClips.map((c) => ({ start: c.start, end: c.end })),
        );
        if (audioGaps.length > 0) {
          issues.push(
            createIssue(CODES.AUDIO_MISMATCH, SEVERITY.WARNING, '오디오 구간이 내보내기 구간과 어긋나 비어 있는 구간이 있습니다.', {
              range: finalRange,
              gaps: audioGaps,
            }),
          );
        }
        if (!audioClips.some((c) => !c.silent)) {
          issues.push(
            createIssue(CODES.SILENCE_ONLY, SEVERITY.WARNING, '내보내기 구간에 무음만 남아 있습니다.', {
              range: finalRange,
              silentClipIds: audioClips.map((c) => c.id ?? null),
            }),
          );
        }
      }
    }

    // 자막 정합
    if (includeSubtitles) {
      if (subtitleClips.length === 0) {
        issues.push(
          createIssue(CODES.SUBTITLE_MISSING, SEVERITY.WARNING, '내보내기 구간에 자막 클립이 없습니다.', {
            range: finalRange,
          }),
        );
      } else {
        const subtitleGaps = subtractRanges(
          finalRange,
          subtitleClips.map((c) => ({ start: c.start, end: c.end })),
        );
        if (subtitleGaps.length > 0) {
          issues.push(
            createIssue(CODES.SUBTITLE_MISMATCH, SEVERITY.WARNING, '자막 구간이 내보내기 구간과 어긋나 비어 있는 구간이 있습니다.', {
              range: finalRange,
              gaps: subtitleGaps,
            }),
          );
        }
      }
    }
  }

  // 11) 분류 및 계획 조립
  const errors = issues.filter((i) => i.severity === SEVERITY.ERROR).length;
  const warnings = issues.filter((i) => i.severity === SEVERITY.WARNING).length;
  const status = errors > 0 ? SEVERITY.ERROR : warnings > 0 ? SEVERITY.WARNING : SEVERITY.PASS;

  const outputFrames = finalRange ? rangeLength(finalRange) : 0;
  const fps = Number.isFinite(input.fps) && input.fps > 0 ? input.fps : null;

  return {
    id: input.id ?? null,
    mode,
    status,
    fps,
    timeline: {
      totalFrames: totalValid ? totalFrames : null,
    },
    requested: {
      inFrame: inRaw ?? null,
      outFrame: outRaw ?? null,
      handleFrames: Number.isInteger(rawHandle) && rawHandle >= 0 ? rawHandle : null,
      includeAudio,
      includeSubtitles,
    },
    range: {
      requested: baseRange,
      selection: selectionSpan,
      final: finalRange,
      outputFrames,
      outputSeconds: framesToSeconds(outputFrames, fps),
      handle: handleInfo,
    },
    selection: selectionInfo,
    output: {
      start: finalRange ? finalRange.start : null,
      end: finalRange ? finalRange.end : null,
      frames: outputFrames,
      seconds: framesToSeconds(outputFrames, fps),
      clips: {
        video: videoClips,
        audio: audioClips,
        subtitle: subtitleClips,
      },
    },
    issues,
    summary: {
      errors,
      warnings,
      status,
    },
  };
}
