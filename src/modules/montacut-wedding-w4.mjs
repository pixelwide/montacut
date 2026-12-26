// @ts-nocheck
// Montacut W4 — 예식장 상영 출력 프리셋 잠금 · 라우드니스(-14 LUFS ±1.0, TP <= -1.0 dBTP)
// · 출력 프리체크 체크리스트(미통과 컷 0건·블랙리더·세이프존·자막 카운터·라우드니스)
// · API/MCP/recipe 출력 실행·검증 리포트 조회 계약. Pure module: no DOM / I/O.

export const WEDDING_W4_VERSION = 1;
export const W4_PENDING_APPROVAL = 'PENDING_OWNER_VISUAL_APPROVAL';

export const W4_ERROR_CODES = Object.freeze({
  ACTION_INVALID: 'WEDDING_W4_ACTION_INVALID',
  LOUDNESS_REPORT_INVALID: 'WEDDING_LOUDNESS_REPORT_INVALID',
  OUTPUT_REPORT_INVALID: 'WEDDING_OUTPUT_REPORT_INVALID',
  PRECHECK_FAILED: 'WEDDING_OUTPUT_PRECHECK_FAILED',
  PRESET_LOCKED: 'WEDDING_OUTPUT_PRESET_LOCKED',
});

// 사장님 시각 승인 대기 항목은 확정으로 취급하지 않고 설정값/PENDING으로 분리한다.
export const W4_OUTPUT_PRESET = Object.freeze({
  id: 'montacut-wedding-m1-output',
  locked: true,
  container: 'mp4',
  video: Object.freeze({
    codec: 'h264',
    profile: 'High',
    level: '4.2',
    levelNumber: 42,
    width: 1920,
    height: 1080,
    fps: 24,
    rateControl: 'VBR',
    passes: 2,
    bitrateMbps: 18,
    pixFmt: 'yuv420p',
    colorSpace: 'bt709',
    colorPrimaries: 'bt709',
    colorTransfer: 'bt709',
  }),
  audio: Object.freeze({
    codec: 'aac',
    sampleRate: 48000,
    channels: 2,
    bitrateKbps: 320,
  }),
  faststart: true,
  blackLeader: Object.freeze({
    beforeSeconds: 3,
    afterSeconds: 3,
    beforeFrames: 72,
    afterFrames: 72,
    pendingApproval: true,
    source: W4_PENDING_APPROVAL,
  }),
  loudness: Object.freeze({
    targetLufs: -14,
    toleranceLufs: 1.0,
    truePeakMaxDbtp: -1.0,
    measure: 'ebur128',
    pendingApproval: true,
    source: W4_PENDING_APPROVAL,
  }),
  safeZone: Object.freeze({
    percent: 15,
    width: 1344,
    height: 756,
    pendingApproval: true,
    source: W4_PENDING_APPROVAL,
  }),
  subtitleCounter: Object.freeze({
    targetMin: 7,
    targetMax: 9,
    warnAt: 10,
  }),
});

function timelineStartFrame(clip) {
  const start = clip?.tl_range?.start ?? clip?.tl_range?.startFrame ?? clip?.startFrame ?? clip?.start;
  const direct = numOrNull(start?.frame ?? start);
  if (direct !== null) return direct;
  const num = numOrNull(start?.num);
  const timebase = numOrNull(start?.timebase);
  const rateDen = numOrNull(start?.rate_den) ?? 1;
  return num !== null && timebase ? (num / timebase) * rateDen : 0;
}

export function resolveWeddingGradeTarget(clips = [], tracks = [], selectedClipId = null) {
  const trackById = new Map((Array.isArray(tracks) ? tracks : []).map((track) => [track.track_id ?? track.id, track]));
  const rows = (Array.isArray(clips) ? clips : []).map((clip) => {
    const trackKind = String(trackById.get(clip.track_id)?.kind ?? clip.track_kind ?? '').toLowerCase();
    const clipKind = String(clip.kind ?? clip.media_kind ?? '').toLowerCase();
    return { clip, video: trackKind.startsWith('video') || ['video', 'image', 'still'].includes(clipKind), frame: timelineStartFrame(clip) };
  });
  const videos = rows.filter((row) => row.video);
  if (!videos.length) return { status: 'none', targetClipId: null, notice: '비디오 컷을 선택하세요' };
  const selected = rows.find(({ clip }) => clip.clip_id === selectedClipId);
  if (selected?.video) return { status: 'video', targetClipId: selected.clip.clip_id, notice: null };
  if (!selectedClipId) return { status: 'auto', targetClipId: videos[0].clip.clip_id, notice: null };
  if (selected) {
    const target = videos.reduce((best, row) => Math.abs(row.frame - selected.frame) < Math.abs(best.frame - selected.frame) ? row : best);
    return {
      status: 'audio-redirect', targetClipId: target.clip.clip_id, selectedClipId,
      notice: `오디오 클립에는 그레이딩을 적용할 수 없습니다. 비디오 컷을 선택하세요 — 가장 가까운 비디오 컷 ${target.clip.clip_id}를 대상으로 지정했습니다`,
    };
  }
  return { status: 'auto', targetClipId: videos[0].clip.clip_id, notice: null };
}

export function weddingGateState(precheck) {
  return precheck?.ok ? 'READY' : 'BLOCKED';
}

export function buildWeddingExportPlan(preset = W4_OUTPUT_PRESET) {
  const { video, audio, loudness } = preset;
  const summary = `${video.width}×${video.height} · ${video.fps}fps · ${video.rateControl} ${video.passes}-pass ${video.bitrateMbps}Mbps · AAC ${audio.sampleRate / 1000}kHz ${audio.bitrateKbps}kbps · ${preset.faststart ? 'faststart' : 'no faststart'} · ${loudness.targetLufs} LUFS ±${loudness.toleranceLufs.toFixed(1)} · TP ≤ ${loudness.truePeakMaxDbtp.toFixed(1)} dBTP`;
  const loudnorm = `loudnorm=I=${loudness.targetLufs}:TP=${loudness.truePeakMaxDbtp}:LRA=11`;
  return {
    summary, width: video.width, height: video.height, fps: video.fps,
    bitrateMbps: video.bitrateMbps, passes: video.passes,
    audioSampleRate: audio.sampleRate, audioBitrateKbps: audio.bitrateKbps,
    faststart: preset.faststart, targetLufs: loudness.targetLufs,
    toleranceLufs: loudness.toleranceLufs, truePeakMaxDbtp: loudness.truePeakMaxDbtp,
    encoderArgs: ['-b:v', `${video.bitrateMbps}M`, '-pass', String(video.passes), '-c:a', audio.codec, '-b:a', `${audio.bitrateKbps}k`, '-ar', String(audio.sampleRate), ...(preset.faststart ? ['-movflags', '+faststart'] : []), '-af', loudnorm],
  };
}

export function resolveWeddingStageForAction(actionName) {
  return ['set_look_lut', 'set_skin_guard', 'set_film_texture', 'add_subtitle', 'clear_subtitles', 'set_subtitle_editing', 'apply_grade'].includes(actionName) ? 'edit' : null;
}

export const W4_ACTIONS = Object.freeze([
  'lock_output_preset',
  'set_output_preset',
  'set_loudness_report',
  'clear_loudness_report',
  'clear_output_report',
]);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const round3 = (v) => Math.round(v * 1000) / 1000;
const numOrNull = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};
const fail = (code, message, path = '$') => {
  const e = RangeError(`${code}: ${message} (${path})`);
  e.code = code;
  e.path = path;
  return e;
};

export function createDefaultW4State() {
  return {
    version: WEDDING_W4_VERSION,
    presetLocked: true,
    outputPreset: clone(W4_OUTPUT_PRESET),
    reportGeneration: 0,
    loudness: null,
    report: null,
    w4Export: null,
  };
}

export function normalizeOutputPreset(_raw) {
  // 출력 프리셋은 잠금이다. 외부 패치가 와도 확정 규격으로 고정한다.
  return clone(W4_OUTPUT_PRESET);
}

export function normalizeLoudnessReport(raw) {
  if (!isObj(raw)) return null;
  const outObj = isObj(raw.output) ? raw.output : {};
  const inputObj = isObj(raw.input) ? raw.input : {};
  const verifyObj = isObj(raw.verification) ? raw.verification : {};
  const targetObj = isObj(raw.target) ? raw.target : {};
  const integrated = numOrNull(
    raw.integratedLufs ?? outObj.integratedLufs ?? verifyObj.integratedLufs ?? raw.measuredIntegratedLufs,
  );
  const truePeak = numOrNull(
    raw.truePeakDbtp ?? outObj.truePeakDbtp ?? verifyObj.truePeakDbtp ?? raw.measuredTruePeakDbtp,
  );
  const targetLufs = numOrNull(targetObj.integratedLufs ?? raw.targetLufs) ?? W4_OUTPUT_PRESET.loudness.targetLufs;
  const toleranceLufs =
    numOrNull(targetObj.toleranceLufs ?? raw.toleranceLufs) ?? W4_OUTPUT_PRESET.loudness.toleranceLufs;
  const truePeakMaxDbtp =
    numOrNull(targetObj.truePeakMaxDbtp ?? raw.truePeakMaxDbtp) ?? W4_OUTPUT_PRESET.loudness.truePeakMaxDbtp;
  const inputIntegrated = numOrNull(inputObj.integratedLufs ?? raw.inputIntegratedLufs);
  const inputTruePeak = numOrNull(inputObj.truePeakDbtp ?? raw.inputTruePeakDbtp);
  const lra = numOrNull(outObj.lra ?? raw.lra ?? verifyObj.lra);
  const computedPass =
    integrated !== null &&
    truePeak !== null &&
    Math.abs(integrated - targetLufs) <= toleranceLufs + 1e-9 &&
    truePeak <= truePeakMaxDbtp + 1e-9;
  const out = clone(raw);
  out.integratedLufs = integrated;
  out.truePeakDbtp = truePeak;
  out.input = {
    ...(isObj(raw.input) ? clone(raw.input) : {}),
    integratedLufs: inputIntegrated,
    truePeakDbtp: inputTruePeak,
  };
  out.output = {
    ...(isObj(raw.output) ? clone(raw.output) : {}),
    integratedLufs: integrated,
    truePeakDbtp: truePeak,
    lra,
  };
  out.target = {
    integratedLufs: targetLufs,
    toleranceLufs,
    truePeakMaxDbtp,
  };
  out.pass = raw.pass === undefined ? computedPass : raw.pass === true && computedPass;
  out.source = typeof raw.source === 'string' && raw.source ? raw.source : 'ebur128';
  return out;
}

export function normalizeW4State(raw) {
  const src = isObj(raw) ? raw : {};
  return {
    version: WEDDING_W4_VERSION,
    presetLocked: true,
    outputPreset: normalizeOutputPreset(src.outputPreset),
    reportGeneration: Number.isSafeInteger(src.reportGeneration) && src.reportGeneration >= 0 ? src.reportGeneration : 0,
    loudness: normalizeLoudnessReport(src.loudness),
    report: isObj(src.report) ? clone(src.report) : null,
    w4Export: isObj(src.w4Export) ? clone(src.w4Export) : null,
  };
}

function subtitleCountFromState(state) {
  const subs = state?.typography?.subtitles;
  return Array.isArray(subs) ? subs.length : 0;
}

export function buildOutputPrecheck(state, workflow, options = {}) {
  const w4 = normalizeW4State(state?.w4);
  const cuts = Array.isArray(workflow?.cuts) ? workflow.cuts : [];
  const passedCuts = cuts.filter((c) => c?.state === 'approved' || c?.state === 'fallback');
  const unpassed = Math.max(0, cuts.length - passedCuts.length);

  const output = state?.output ?? {};
  const slots = Array.isArray(state?.slots) ? state.slots : [];
  const skeletonSlots = Array.isArray(state?.skeleton?.slots) ? state.skeleton.slots : [];
  const firstSlot = slots[0] ?? skeletonSlots[0] ?? null;
  const lastSlot = slots[slots.length - 1] ?? skeletonSlots[skeletonSlots.length - 1] ?? null;
  const totalFrames = Number(output.totalFrames ?? 0);
  const blackLeaderPass =
    output.blackLeaderSecondsBefore === W4_OUTPUT_PRESET.blackLeader.beforeSeconds &&
    output.blackLeaderSecondsAfter === W4_OUTPUT_PRESET.blackLeader.afterSeconds &&
    output.leaderBeforeFrames === W4_OUTPUT_PRESET.blackLeader.beforeFrames &&
    output.leaderAfterFrames === W4_OUTPUT_PRESET.blackLeader.afterFrames &&
    totalFrames === 3384 &&
    firstSlot?.startFrame === W4_OUTPUT_PRESET.blackLeader.beforeFrames &&
    lastSlot?.endFrame === 3312 &&
    totalFrames - Number(lastSlot?.endFrame ?? 0) === W4_OUTPUT_PRESET.blackLeader.afterFrames;

  const safeZone = state?.typography?.safeZone ?? {};
  const safeZonePass =
    safeZone.percent === W4_OUTPUT_PRESET.safeZone.percent &&
    safeZone.width === W4_OUTPUT_PRESET.safeZone.width &&
    safeZone.height === W4_OUTPUT_PRESET.safeZone.height &&
    safeZone.autoOnSubtitleEdit === true;

  const subtitleCount =
    typeof options.subtitleCount === 'number' && Number.isFinite(options.subtitleCount)
      ? Math.max(0, Math.round(options.subtitleCount))
      : subtitleCountFromState(state);
  const subtitleWarn = subtitleCount >= W4_OUTPUT_PRESET.subtitleCounter.warnAt;
  const subtitlePass = !subtitleWarn;

  const loudness =
    options.loudness !== undefined ? normalizeLoudnessReport(options.loudness) : w4.loudness;
  const loudnessPass =
    Boolean(loudness) &&
    loudness.pass === true &&
    loudness.integratedLufs !== null &&
    loudness.truePeakDbtp !== null &&
    Math.abs(loudness.integratedLufs - W4_OUTPUT_PRESET.loudness.targetLufs) <=
      W4_OUTPUT_PRESET.loudness.toleranceLufs + 1e-9 &&
    loudness.truePeakDbtp <= W4_OUTPUT_PRESET.loudness.truePeakMaxDbtp + 1e-9;

  const checks = [
    {
      id: 'cuts',
      label: '미통과 컷 0건',
      pass: cuts.length > 0 && unpassed === 0,
      detail:
        cuts.length > 0
          ? `통과/폴백 ${passedCuts.length}/${cuts.length}`
          : '워크플로우 컷 없음',
      reason:
        cuts.length === 0
          ? '워크플로우 컷이 없습니다'
          : unpassed > 0
            ? `미통과 컷 ${unpassed}건 (통과/폴백 ${passedCuts.length}/${cuts.length})`
            : null,
    },
    {
      id: 'blackLeader',
      label: '블랙리더 앞뒤 각 3초',
      pass: blackLeaderPass,
      detail: `앞 ${W4_OUTPUT_PRESET.blackLeader.beforeSeconds}초(${W4_OUTPUT_PRESET.blackLeader.beforeFrames}f) · 뒤 ${W4_OUTPUT_PRESET.blackLeader.afterSeconds}초(${W4_OUTPUT_PRESET.blackLeader.afterFrames}f)`,
      reason: blackLeaderPass
        ? null
        : '블랙리더 3s×2(72f+72f) 또는 141s/3384f 규격이 아닙니다',
    },
    {
      id: 'safeZone',
      label: '세이프존 15% (1344×756)',
      pass: safeZonePass,
      detail: `${Number(safeZone.percent ?? 0)}% · ${Number(safeZone.width ?? 0)}×${Number(safeZone.height ?? 0)}`,
      reason: safeZonePass
        ? null
        : '자막 세이프존 15%(1344×756) 설정이 아닙니다',
    },
    {
      id: 'subtitleCounter',
      label: '자막 카운터',
      pass: subtitlePass,
      detail: `자막 ${subtitleCount}회 (권장 7~9)`,
      reason: subtitlePass
        ? null
        : `자막 ${subtitleCount}회 — ${W4_OUTPUT_PRESET.subtitleCounter.warnAt}회 이상 앰버 경고`,
    },
    {
      id: 'loudness',
      label: '라우드니스 -14 LUFS ±1.0 · TP ≤ -1.0 dBTP',
      pass: loudnessPass,
      detail:
        loudness && loudness.integratedLufs !== null && loudness.truePeakDbtp !== null
          ? `I ${loudness.integratedLufs.toFixed(1)} LUFS · TP ${loudness.truePeakDbtp.toFixed(1)} dBTP`
          : '측정 리포트 없음',
      reason: loudnessPass
        ? null
        : loudness
          ? `라우드니스 기준 미달 (I ${loudness.integratedLufs ?? '-'} LUFS / TP ${loudness.truePeakDbtp ?? '-'} dBTP)`
          : '라우드니스 측정·정규화 미실행',
    },
  ];

  const reasons = checks.filter((c) => !c.pass).map((c) => c.reason).filter(Boolean);
  return {
    ok: reasons.length === 0,
    passed: checks.filter((c) => c.pass).length,
    total: checks.length,
    checks,
    reasons,
    presetLocked: true,
    preset: clone(W4_OUTPUT_PRESET),
    checkedAt: options.checkedAt ?? null,
  };
}

export function verifyOutputReport(report, preset = W4_OUTPUT_PRESET) {
  if (!isObj(report)) {
    return { ok: false, passed: 0, total: 0, checks: [], reasons: ['출력 검증 리포트 없음'] };
  }
  const fp = isObj(report.ffprobe) ? report.ffprobe : {};
  const video = isObj(fp.video) ? fp.video : {};
  const audio = isObj(fp.audio) ? fp.audio : {};
  const format = isObj(fp.format) ? fp.format : {};
  const encode = isObj(report.encode) ? report.encode : {};
  const loud = normalizeLoudnessReport(report.ebur128 ?? report.loudness);
  const videoBitrateMbps = numOrNull(video.bitRate ?? report.videoBitRate) !== null
    ? numOrNull(video.bitRate ?? report.videoBitRate) / 1_000_000
    : null;
  const audioBitrateKbps = numOrNull(audio.bitRate ?? report.audioBitRate) !== null
    ? numOrNull(audio.bitRate ?? report.audioBitRate) / 1000
    : null;
  const duration = numOrNull(format.duration ?? fp.duration ?? report.duration);
  const checks = [
    {
      id: 'container',
      label: 'MP4 컨테이너',
      pass: String(format.formatName ?? format.name ?? report.container ?? '').toLowerCase().includes('mp4'),
      detail: String(format.formatName ?? format.name ?? report.container ?? '-'),
    },
    {
      id: 'videoCodec',
      label: 'H.264 High@L4.2',
      pass:
        String(video.codec ?? video.codecName ?? '').toLowerCase() === 'h264' &&
        String(video.profile ?? '') === 'High' &&
        Number(video.level ?? 0) === 42,
      detail: `${video.codec ?? video.codecName ?? '-'} ${video.profile ?? '-'}@L${Number(video.level ?? 0) / 10}`,
    },
    {
      id: 'geometry',
      label: '1920×1080 · 24fps · 3384f · 141s',
      pass:
        Number(video.width) === preset.video.width &&
        Number(video.height) === preset.video.height &&
        String(video.fps ?? video.rFrameRate ?? '') === '24/1' &&
        Number(video.nbFrames ?? video.nb_frames ?? 0) === 3384 &&
        duration !== null &&
        Math.abs(duration - 141) < 0.1,
      detail: `${video.width ?? '-'}×${video.height ?? '-'} · ${video.fps ?? video.rFrameRate ?? '-'} · ${video.nbFrames ?? '-'}f · ${duration ?? '-'}s`,
    },
    {
      id: 'vbr2pass',
      label: 'VBR 2-pass 18Mbps',
      pass:
        Number(encode.passes ?? 0) === 2 &&
        Number(encode.targetBitrateMbps ?? encode.bitrateMbps ?? 0) === 18 &&
        videoBitrateMbps !== null &&
        Math.abs(videoBitrateMbps - 18) <= 4,
      detail: `2-pass · target 18Mbps · actual ${videoBitrateMbps !== null ? videoBitrateMbps.toFixed(2) : '-'}Mbps`,
    },
    {
      id: 'audio',
      label: 'AAC 48kHz 320kbps',
      pass:
        String(audio.codec ?? audio.codecName ?? '').toLowerCase() === 'aac' &&
        Number(audio.sampleRate ?? audio.sample_rate ?? 0) === 48000 &&
        Number(audio.channels ?? 0) === 2 &&
        audioBitrateKbps !== null &&
        Math.abs(audioBitrateKbps - 320) <= 30,
      detail: `${audio.codec ?? audio.codecName ?? '-'} ${audio.sampleRate ?? '-'}Hz ${audio.channels ?? '-'}ch ${audioBitrateKbps !== null ? audioBitrateKbps.toFixed(0) : '-'}kbps`,
    },
    {
      id: 'faststart',
      label: 'faststart (moov < mdat)',
      pass: report.faststart === true,
      detail: report.faststart === true ? 'moov before mdat' : 'moov after mdat',
    },
    {
      id: 'blackLeader',
      label: '블랙리더 앞뒤 3초 실측',
      pass: report.blackLeader?.pass === true,
      detail: report.blackLeader
        ? `before max ${Number(report.blackLeader.beforeMaxLuma ?? 0).toFixed(1)} · after max ${Number(report.blackLeader.afterMaxLuma ?? 0).toFixed(1)}`
        : '-',
    },
    {
      id: 'ebur128',
      label: 'ebur128 -14 LUFS ±1.0 · TP ≤ -1.0 dBTP',
      pass:
        Boolean(loud) &&
        loud.pass === true &&
        loud.integratedLufs !== null &&
        loud.truePeakDbtp !== null &&
        Math.abs(loud.integratedLufs - preset.loudness.targetLufs) <= preset.loudness.toleranceLufs + 1e-9 &&
        loud.truePeakDbtp <= preset.loudness.truePeakMaxDbtp + 1e-9,
      detail: loud
        ? `I ${loud.integratedLufs.toFixed(1)} LUFS · TP ${loud.truePeakDbtp.toFixed(1)} dBTP`
        : '-',
    },
  ];
  const reasons = checks.filter((c) => !c.pass).map((c) => `${c.label}: ${c.detail}`);
  return {
    ok: checks.every((c) => c.pass) && report.pass !== false,
    passed: checks.filter((c) => c.pass).length,
    total: checks.length,
    checks,
    reasons,
  };
}

export function applyW4Action(state, rawAction) {
  const action = isObj(rawAction) ? rawAction : {};
  const name = typeof action.action === 'string' ? action.action.trim() : '';
  const out = clone(state);
  const w4 = normalizeW4State(out.w4);
  out.w4Version = WEDDING_W4_VERSION;
  if (['set_loudness_report', 'clear_loudness_report', 'clear_output_report'].includes(name)) {
    w4.reportGeneration = Math.min(Number.MAX_SAFE_INTEGER, w4.reportGeneration + 1);
  }
  switch (name) {
    case 'lock_output_preset':
    case 'set_output_preset':
      w4.presetLocked = true;
      w4.outputPreset = normalizeOutputPreset(action.preset ?? action.outputPreset);
      out.w4 = w4;
      return out;
    case 'set_loudness_report': {
      const report = normalizeLoudnessReport(action.report ?? action.loudness);
      if (!report) throw fail(W4_ERROR_CODES.LOUDNESS_REPORT_INVALID, 'loudness report object required', '$.report');
      w4.loudness = report;
      w4.report = null;
      w4.w4Export = null;
      out.w4 = w4;
      return out;
    }
    case 'clear_loudness_report':
      w4.loudness = null;
      w4.report = null;
      w4.w4Export = null;
      out.w4 = w4;
      return out;
    case 'clear_output_report':
      w4.report = null;
      w4.w4Export = null;
      out.w4 = w4;
      return out;
    default:
      throw fail(W4_ERROR_CODES.ACTION_INVALID, `unknown W4 action: ${name || '(empty)'}`, '$.action');
  }
}


export function verifiedW4ReportOk(report) {
  if (!isObj(report) || report.pass !== true) return false;
  if (Array.isArray(report.checks)) {
    if (report.checks.length === 0 || report.checks.some((c) => c?.pass !== true)) return false;
  }
  return verifyOutputReport(report).ok;
}

export function buildDeliverGate(state, workflow, currentProjectRevision) {
  const finalize = workflow?.finalize?.done === true && workflow?.finalize?.by === 'human';
  const w4 = normalizeW4State(state?.w4);
  const exp = isObj(w4.w4Export) ? w4.w4Export : null;
  const statusOk = exp?.status === 'passed';
  const reportOk = verifiedW4ReportOk(exp?.verifiedReport);
  const expRev = numOrNull(exp?.projectRevision);
  const curRev = numOrNull(currentProjectRevision);
  const revisionOk = expRev !== null && curRev !== null && expRev === curRev;
  const reasons = [];
  if (!finalize) reasons.push('마감 확정(사람) 필요');
  if (!statusOk) reasons.push("W4 출력 PASS(w4Export.status='passed') 필요");
  if (!reportOk) reasons.push('ffprobe+ebur128 검증 리포트 PASS 필요');
  if (!revisionOk) reasons.push(`w4Export.projectRevision(${expRev ?? '없음'}) != currentProjectRevision(${curRev ?? '없음'})`);
  return {
    ok: reasons.length === 0,
    finalizedByHuman: finalize,
    w4ExportStatus: exp?.status ?? null,
    w4ExportPassed: statusOk,
    verifiedReportPassed: reportOk,
    revisionMatch: revisionOk,
    w4ExportProjectRevision: expRev,
    currentProjectRevision: curRev,
    reasons,
    w4Export: exp ? clone(exp) : null,
  };
}

export function w4Summary(state, workflow = null) {
  const w4 = normalizeW4State(state?.w4);
  const precheck = workflow ? buildOutputPrecheck(state, workflow) : null;
  const reportCheck = w4.report ? verifyOutputReport(w4.report) : null;
  return {
    version: WEDDING_W4_VERSION,
    presetLocked: w4.presetLocked,
    preset: w4.outputPreset,
    pendingApproval: {
      blackLeader: true,
      loudness: true,
      safeZone: true,
      source: W4_PENDING_APPROVAL,
    },
    loudness: w4.loudness ? clone(w4.loudness) : null,
    report: w4.report ? clone(w4.report) : null,
    w4Export: w4.w4Export ? clone(w4.w4Export) : null,
    reportVerification: reportCheck,
    precheck,
    outputBlocked: precheck ? !precheck.ok : w4.loudness?.pass !== true,
    outputPassed: Boolean(w4.report?.pass === true && reportCheck?.ok),
    roundedLoudness: w4.loudness
      ? {
          integratedLufs: round3(w4.loudness.integratedLufs ?? 0),
          truePeakDbtp: round3(w4.loudness.truePeakDbtp ?? 0),
        }
      : null,
  };
}
