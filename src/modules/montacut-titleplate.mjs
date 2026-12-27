// @ts-nocheck
// PT01 데이터 기반 웨딩 타이틀 레이어 — UI/AI 레시피용 순수 ES 모듈.
// 화면 계산의 단일 진실원은 Rust(`montacut-media::title_plate`)이며, 이 모듈은
// 스키마 조회·입력 정규화·검증 미리보기·레시피 조립을 담당한다.

export const TITLE_PLATE_SCHEMA = 'montacut-titleplate/0.1.0';
export const TITLE_PLATE_TEMPLATE_ID = 'wedding.title.classic.v1';
export const TITLE_PLATE_FONT_FAMILY = 'Noto Serif KR';
export const SUPPORTED_LANGUAGES = ['ko', 'en', 'ja'];

export const LANGUAGE_PACKS = {
  ko: {
    language: 'ko',
    label: '한국어',
    separator: ' · ',
    safeZonePercent: 15,
    minFontPxLandscape: 24,
    minFontPxPortrait: 36,
    minDateFontPxPortrait: 28,
    minContrastRatio: 4.5,
    lineBreakRule: 'eojeol_keep_particle',
    fontFamily: TITLE_PLATE_FONT_FAMILY,
    writingModes: ['horizontal'],
    leadingForbidden: ['·', ',', '.', '!', '?', ':', ';', ')', ']', '}', '、', '。', '・', '）', '」', '』'],
    trailingForbidden: ['(', '[', '{', '「', '『', '（'],
    labels: { groom: '신랑', bride: '신부', date: '날짜', templateName: '웨딩 타이틀 · 클래식' },
  },
  en: {
    language: 'en',
    label: 'English',
    separator: ' & ',
    safeZonePercent: 10,
    minFontPxLandscape: 20,
    minFontPxPortrait: 30,
    minDateFontPxPortrait: 22,
    minContrastRatio: 4.5,
    lineBreakRule: 'word',
    fontFamily: TITLE_PLATE_FONT_FAMILY,
    writingModes: ['horizontal'],
    leadingForbidden: [',', '.', '!', '?', ':', ';', ')', ']', '}'],
    trailingForbidden: ['(', '[', '{'],
    labels: { groom: 'Groom', bride: 'Bride', date: 'Date', templateName: 'Wedding Title · Classic' },
  },
  ja: {
    language: 'ja',
    label: '日本語',
    separator: ' · ',
    safeZonePercent: 12,
    minFontPxLandscape: 22,
    minFontPxPortrait: 34,
    minDateFontPxPortrait: 24,
    minContrastRatio: 4.5,
    lineBreakRule: 'kinsoku',
    fontFamily: TITLE_PLATE_FONT_FAMILY,
    writingModes: ['horizontal', 'vertical'],
    leadingForbidden: ['、', '。', '，', '．', '・', '：', '；', '？', '！', '）', '」', '』', '】', 'ー', 'ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ', 'っ', 'ゃ', 'ゅ', 'ょ', 'ん'],
    trailingForbidden: ['（', '「', '『', '【'],
    labels: { groom: '新郎', bride: '新婦', date: '日付', templateName: 'ウェディングタイトル · クラシック' },
  },
};

export const DEFAULT_PLATE = Object.freeze({
  id: '',
  templateId: TITLE_PLATE_TEMPLATE_ID,
  name: '웨딩 타이틀',
  enabled: true,
  language: 'ko',
  fields: { groomName: '', brideName: '', date: '' },
  style: {
    fontSizePx: 72,
    color: '#ffffff',
    contrastBackgroundHex: '#000000',
    position: { x: 0.5, y: 0.66 },
    lineSpacingRatio: 0.22,
    shadowAlpha: 115,
    shadowBlurPx: 8,
    shadowOffsetYPx: 2,
    outlineWidthPx: 0.8,
    outlineAlpha: 56,
    outlineColor: '#000000',
    backdropScrimAlpha: 160,
    backdropScrimPaddingPx: 18,
    backdropScrimRadiusPx: 16,
  },
  animation: {
    startFrame: 0,
    durationFrames: 150,
    fadeInFrames: 15,
    fadeOutFrames: 15,
    moveFromYPx: 24,
    moveOutYPx: 0,
    easing: 'ease_out_quad',
  },
  hooks: {
    copyReview: { enabled: true, checker: 'montacut.ko.copy_review.v1', status: 'not_run', notes: '' },
    sync: {
      beat: { enabled: false, bpm: null, offsetFrames: 0, markers: [] },
      lyrics: { enabled: false, language: 'ko', highlight: 'syllable', syllables: [] },
    },
    production: { cutState: null, approval: null, subtitleCopy: null, projectId: null },
  },
  revision: 0,
  source: '',
});

export function createTitlePlateState() {
  return {
    version: 1,
    kind: 'montacut.titleplate',
    schema: 'montacut-titleplate-sidecar/0.1.0',
    activeId: null,
    plates: [],
  };
}

export function normalizeTitlePlate(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const style = { ...DEFAULT_PLATE.style, ...(src.style ?? {}) };
  style.position = { ...DEFAULT_PLATE.style.position, ...(src.style?.position ?? {}) };
  const animation = { ...DEFAULT_PLATE.animation, ...(src.animation ?? {}) };
  const hooksSrc = src.hooks ?? {};
  const copySrc = { ...DEFAULT_PLATE.hooks.copyReview, ...(hooksSrc.copyReview ?? {}) };
  const syncSrc = hooksSrc.sync ?? {};
  const sync = {
    beat: { ...DEFAULT_PLATE.hooks.sync.beat, ...(syncSrc.beat ?? {}) },
    lyrics: { ...DEFAULT_PLATE.hooks.sync.lyrics, ...(syncSrc.lyrics ?? {}) },
  };
  sync.beat.markers = Array.isArray(sync.beat.markers) ? [...sync.beat.markers] : [];
  sync.lyrics.syllables = Array.isArray(sync.lyrics.syllables) ? [...sync.lyrics.syllables] : [];
  const production = { ...DEFAULT_PLATE.hooks.production, ...(hooksSrc.production ?? {}) };
  return {
    ...DEFAULT_PLATE,
    ...src,
    templateId: String(src.templateId ?? src.template_id ?? DEFAULT_PLATE.templateId).trim() || TITLE_PLATE_TEMPLATE_ID,
    name: String(src.name ?? DEFAULT_PLATE.name).trim() || DEFAULT_PLATE.name,
    enabled: src.enabled !== false,
    language: String(src.language ?? DEFAULT_PLATE.language).trim() || 'ko',
    fields: { ...DEFAULT_PLATE.fields, ...(src.fields ?? {}) },
    style,
    animation,
    hooks: { copyReview: copySrc, sync, production },
    revision: Number.isFinite(Number(src.revision)) ? Number(src.revision) : 0,
    source: String(src.source ?? ''),
  };
}

export function normalizeTitlePlateState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const state = createTitlePlateState();
  const plates = Array.isArray(src.plates) ? src.plates.map((p) => normalizeTitlePlate(p)) : [];
  const activeId = typeof src.activeId === 'string' && plates.some((p) => p.id === src.activeId)
    ? src.activeId
    : null;
  return { ...state, activeId, plates };
}

export function parseHexColor(raw) {
  const s = String(raw ?? '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(s)) return null;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

function channelLum(c) {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function contrastRatio(a, b) {
  const la = 0.2126 * channelLum(a[0]) + 0.7152 * channelLum(a[1]) + 0.0722 * channelLum(a[2]);
  const lb = 0.2126 * channelLum(b[0]) + 0.7152 * channelLum(b[1]) + 0.0722 * channelLum(b[2]);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export function koCopyLint(text) {
  const aiPhrases = [
    '특별한 순간', '소중한 기억', '잊지 못할', '완벽한 하루', '함께하는 순간',
    '어우러진', '빛나는 순간', '행복한 시작', '평생을 함께', '가장 아름다운',
    '우리의 이야기', '새로운 시작', '영원히 기억', '함께 만들어',
  ];
  const issues = [];
  for (const p of aiPhrases) if (String(text).includes(p)) issues.push(`AI 말투 후보: '${p}'`);
  if (String(text).includes('되어지') || String(text).includes('에 의해')) issues.push('번역투 후보: 피동 표현');
  return issues;
}

/** 어절 단위 + 조사·어미 보존 + 한/일 금칙 줄바꿈 (UI 미리보기/검증용). */
const KO_SUFFIXES = ['에게서', '으로부터', '에서는', '에서도', '에게', '에서', '으로', '까지', '부터', '보다', '처럼', '같이', '이다', '입니다', '하며', '하고', '해서', '지만', '는데', '니까', '면서', '으니', '어서', '아서', '이', '가', '은', '는', '을', '를', '에', '로', '와', '과', '의', '도', '만', '게', '지', '며', '고', '서', '면', '다', '요', '죠', '네', '야', '아'];
function isKoSuffix(rest) {
  return Boolean(rest) && [...rest].length <= 4 && KO_SUFFIXES.includes(rest);
}

export function wrapTitleText(text, maxWidth, measure, language = 'ko') {
  const rules = LANGUAGE_PACKS[language] ?? LANGUAGE_PACKS.ko;
  return wrapTitleTextInner(text, maxWidth, measure, rules, true);
}

function wrapTitleTextInner(text, maxWidth, measure, rules, allowCoupleSplit) {
  const language = rules.language;
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (allowCoupleSplit && !normalized.includes('\n') && normalized.trim()) {
    const sepRaw = rules.separator;
    const sepIndex = normalized.indexOf(sepRaw);
    if (sepIndex >= 0) {
      const groom = normalized.slice(0, sepIndex).trim();
      const bride = normalized.slice(sepIndex + sepRaw.length).trim();
      if (groom && bride && measure(normalized.trim()) > maxWidth) {
        // 신랑/신부가 서로 다른 행으로 나뉠 때는 구분자를 행 끝에 남기지 않는다.
        const lines = wrapTitleTextInner(groom, maxWidth, measure, rules, false);
        lines.push(...wrapTitleTextInner(bride, maxWidth, measure, rules, false));
        return lines;
      }
      if (!groom && bride) return wrapTitleTextInner(bride, maxWidth, measure, rules, false);
      if (groom && !bride) return wrapTitleTextInner(groom, maxWidth, measure, rules, false);
    }
  }
  const lines = [];
  for (const para of normalized.split('\n')) {
    if (!para.trim()) continue;
    let tokens = para.trim().split(/\s+/).filter(Boolean);
    const merged = [];
    for (const token of tokens) {
      const last = merged[merged.length - 1];
      const startsForbidden = rules.leadingForbidden.some((f) => token.startsWith(f));
      const endsForbidden = last && rules.trailingForbidden.some((f) => last.endsWith(f));
      if (last && (startsForbidden || endsForbidden)) merged[merged.length - 1] = `${last} ${token}`;
      else merged.push(token);
    }
    let current = '';
    for (const token of merged) {
      const candidate = current ? `${current} ${token}` : token;
      if (measure(candidate) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current.trimEnd());
        if (measure(token) <= maxWidth) {
          current = token;
        } else {
          current = '';
          const isLeadingForbidden = (ch) => rules.leadingForbidden.some((f) => f.startsWith(ch));
          const isTrailingForbidden = (ch) => rules.trailingForbidden.some((f) => f.endsWith(ch));
          const chars = [...token];
          for (let ci = 0; ci < chars.length; ci += 1) {
            const ch = chars[ci];
            const cand = `${current}${ch}`;
            if (!current || measure(cand) <= maxWidth) {
              current = cand;
              continue;
            }
            if (isLeadingForbidden(ch)) {
              const curChars = [...current];
              if (curChars.length > 1) {
                const lastCh = curChars.pop();
                current = curChars.join('');
                lines.push(current.trimEnd());
                current = `${lastCh}${ch}`;
              } else {
                current += ch;
              }
              continue;
            }
            if (language === 'ko') {
              const rest = chars.slice(ci).join('');
              if (isKoSuffix(rest)) {
                const curChars = [...current];
                if (curChars.length > 1 && measure(`${current}${rest}`) > maxWidth) {
                  const lastCh = curChars.pop();
                  current = curChars.join('');
                  lines.push(current.trimEnd());
                  current = `${lastCh}${rest}`;
                } else {
                  current += rest;
                }
                break;
              }
            }
            if ([...current].length && isTrailingForbidden([...current].slice(-1)[0])) {
              const curChars = [...current];
              const lastCh = curChars.pop();
              const head = curChars.join('');
              if (head.trim()) lines.push(head.trimEnd());
              current = `${lastCh}${ch}`;
            } else {
              lines.push(current.trimEnd());
              current = ch;
            }
          }
        }
      }
    }
    if (current.trim()) lines.push(current.trimEnd());
  }
  const sep = rules.separator.trim();
  if (!sep) return lines;
  return lines
    .map((line) => {
      let l = line.trim();
      while (l.endsWith(sep)) l = l.slice(0, -sep.length).trimEnd();
      while (l.startsWith(sep)) l = l.slice(sep.length).trimStart();
      return l;
    })
    .filter(Boolean);
}

export function titleTextFor(plate) {
  const rules = LANGUAGE_PACKS[plate.language] ?? LANGUAGE_PACKS.ko;
  return `${String(plate.fields?.groomName ?? '').trim()}${rules.separator}${String(plate.fields?.brideName ?? '').trim()}`;
}

/** Deterministic frame alpha/offset contract (mirrors Rust Frame Evaluator). */
export function evaluateTitlePlateTiming(animation, frame) {
  const dur = Number(animation.durationFrames) || 0;
  const start = Number(animation.startFrame) || 0;
  if (dur <= 0 || frame < start || frame >= start + dur) return { active: false, alpha: 0, offsetYPx: 0 };
  const local = frame - start;
  const fadeIn = Math.max(0, Number(animation.fadeInFrames) || 0);
  const fadeOut = Math.max(0, Number(animation.fadeOutFrames) || 0);
  let alpha = 255;
  if (fadeIn > 0 && local < fadeIn) alpha = Math.floor((local * 255) / fadeIn);
  if (fadeOut > 0 && local >= dur - fadeOut) {
    const remaining = dur - local;
    alpha = Math.min(alpha, Math.floor((Math.max(0, remaining - 1) * 255) / fadeOut));
  }
  let offsetYPx = 0;
  if (fadeIn > 0 && local < fadeIn) {
    const p = Math.floor((local * 1000000) / fadeIn);
    const eased = animation.easing === 'linear' ? p : 1000000 - Math.floor(((1000000 - p) * (1000000 - p)) / 1000000);
    offsetYPx = (Number(animation.moveFromYPx) * 1000000 * (1000000 - eased)) / 1000000 / 1000000;
  } else if (fadeOut > 0 && local >= dur - fadeOut) {
    const step = local - (dur - fadeOut) + 1;
    const p = Math.min(1000000, Math.floor((step * 1000000) / fadeOut));
    offsetYPx = (Number(animation.moveOutYPx) * p) / 1000000;
  }
  return { active: true, alpha: Math.max(0, Math.min(255, alpha)), offsetYPx };
}

export function describeTitlePlate(templateId = TITLE_PLATE_TEMPLATE_ID) {
  if (String(templateId).trim() !== TITLE_PLATE_TEMPLATE_ID) return null;
  return {
    id: TITLE_PLATE_TEMPLATE_ID,
    name: '웨딩 타이틀 · 클래식',
    nameEn: 'Wedding Title · Classic',
    nameJa: 'ウェディングタイトル · クラシック',
    family: 'wedding.title',
    version: 1,
    schema: TITLE_PLATE_SCHEMA,
    renderer: {
      evaluator: 'montacut.frame_evaluator.v1',
      pipeline: ['FrameEvaluator', 'DrawList', 'Rasterizer', 'RGBA'],
      previewOutputParity: 'shared-rgba-overlay',
      timeModel: 'frame-index, rational fps, half-open [startFrame, startFrame+durationFrames)',
      fontBinding: { family: TITLE_PLATE_FONT_FAMILY, mode: 'absolute-bundled-file', fallback: 'error' },
    },
    fields: [
      { name: 'groomName', required: true, labels: { ko: '신랑 이름', en: 'Groom name', ja: '新郎の名前' } },
      { name: 'brideName', required: true, labels: { ko: '신부 이름', en: 'Bride name', ja: '新婦の名前' } },
      { name: 'date', required: true, labels: { ko: '날짜', en: 'Date', ja: '日付' } },
    ],
    languagePacks: Object.values(LANGUAGE_PACKS),
    syncSlots: DEFAULT_PLATE.hooks.sync,
    hooks: {
      copyReview: DEFAULT_PLATE.hooks.copyReview,
      productionBinding: { cutState: 'workflow.cut.state', approval: 'workflow.deliver.done', subtitleCopy: 'wedding.subtitle.text' },
    },
    defaults: { ...DEFAULT_PLATE, fields: { groomName: '민준', brideName: '서연', date: '2027-05-22' } },
    commands: {
      api: { state: 'GET /api/titleplate/state', action: 'POST /api/titleplate/action', recipe: 'POST /api/titleplate/recipe' },
      mcpTool: 'montacut.titleplate',
      actions: ['list', 'describe', 'validate', 'create', 'update', 'remove', 'activate', 'preview', 'hashes', 'render', 'save', 'reopen'],
    },
  };
}

export function validateTitlePlate(rawPlate, opts = {}) {
  const plate = normalizeTitlePlate(rawPlate);
  const width = Number(opts.width) || 1920;
  const height = Number(opts.height) || 1080;
  const orientation = height > width ? 'portrait' : 'landscape';
  const rules = LANGUAGE_PACKS[plate.language];
  const errors = [];
  const warnings = [];
  const pushErr = (code, message, path) => errors.push({ severity: 'error', code, message, path });
  const pushWarn = (code, message, path) => warnings.push({ severity: 'warning', code, message, path });

  if (plate.templateId !== TITLE_PLATE_TEMPLATE_ID) {
    pushErr('TITLEPLATE_TEMPLATE_UNSUPPORTED', `unsupported template id '${plate.templateId}'`, '$.templateId');
  }
  if (!rules) pushErr('TITLEPLATE_LANGUAGE_UNSUPPORTED', `unsupported language '${plate.language}'`, '$.language');
  const activeRules = rules ?? LANGUAGE_PACKS.ko;
  for (const [key, path] of [['groomName', '$.fields.groomName'], ['brideName', '$.fields.brideName'], ['date', '$.fields.date']]) {
    const value = String(plate.fields[key] ?? '').trim();
    if (!value) pushErr('TITLEPLATE_FIELD_REQUIRED', `field '${key}' is required`, path);
    else if ([...value].length > 80) pushErr('TITLEPLATE_FIELD_TOO_LONG', `field '${key}' must be <= 80 characters`, path);
    else if (/[\u0000-\u001f\u007f]/.test(value)) pushErr('TITLEPLATE_FIELD_CONTROL_CHAR', `field '${key}' contains control characters`, path);
  }
  const fontSize = Number(plate.style.fontSizePx);
  if (!Number.isFinite(fontSize) || fontSize < 8 || fontSize > 240) {
    pushErr('TITLEPLATE_FONT_SIZE_RANGE', `fontSizePx must be 8..=240, got ${fontSize}`, '$.style.fontSizePx');
  }
  const color = parseHexColor(plate.style.color);
  if (!color) pushErr('TITLEPLATE_COLOR_INVALID', `invalid color '${plate.style.color}'`, '$.style.color');
  const { x, y } = plate.style.position;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
    pushErr('TITLEPLATE_POSITION_RANGE', 'position x/y must be 0..=1', '$.style.position');
  }
  const anim = plate.animation;
  for (const [key, path] of [['startFrame', '$.animation.startFrame'], ['durationFrames', '$.animation.durationFrames'], ['fadeInFrames', '$.animation.fadeInFrames'], ['fadeOutFrames', '$.animation.fadeOutFrames']]) {
    if (!Number.isInteger(anim[key])) pushErr('TITLEPLATE_FRAME_INTEGER', `${key} must be an integer`, path);
  }
  if (anim.startFrame < 0) pushErr('TITLEPLATE_START_FRAME_INVALID', 'startFrame must be >= 0', '$.animation.startFrame');
  if (anim.startFrame > 1000000000) pushErr('TITLEPLATE_START_FRAME_RANGE', 'startFrame must be <= 1000000000', '$.animation.startFrame');
  if (anim.durationFrames <= 0) pushErr('TITLEPLATE_DURATION_INVALID', 'durationFrames must be > 0', '$.animation.durationFrames');
  if (anim.durationFrames > 1024) pushErr('TITLEPLATE_DURATION_RANGE', 'durationFrames must be <= 1024', '$.animation.durationFrames');
  if (anim.fadeInFrames < 0 || anim.fadeOutFrames < 0) pushErr('TITLEPLATE_FADE_INVALID', 'fade frames must be >= 0', '$.animation');
  if (anim.fadeInFrames + anim.fadeOutFrames > anim.durationFrames) {
    pushErr('TITLEPLATE_FADE_EXCEEDS_DURATION', 'fadeInFrames + fadeOutFrames must be <= durationFrames', '$.animation');
  }
  if (Number.isInteger(anim.startFrame) && Number.isInteger(anim.durationFrames) && anim.durationFrames > 0 && anim.durationFrames <= 1024) {
    let hasVisible = false;
    for (let f = anim.startFrame; f < anim.startFrame + anim.durationFrames; f += 1) {
      if (evaluateTitlePlateTiming(anim, f).alpha > 0) { hasVisible = true; break; }
    }
    if (!hasVisible) pushErr('TITLEPLATE_NO_VISIBLE_FRAME', 'animation has no frame with alpha > 0 (fade frames cover the whole duration)', '$.animation');
  }
  if (!['linear', 'ease_out_quad'].includes(anim.easing)) {
    pushErr('TITLEPLATE_EASING_UNSUPPORTED', `unsupported easing '${anim.easing}'`, '$.animation.easing');
  }

  const safePct = activeRules.safeZonePercent;
  const safeX = Math.floor((width * safePct) / 100);
  const safeY = Math.floor((height * safePct) / 100);
  const safeW = Math.max(0, width - safeX * 2);
  const safeH = Math.max(0, height - safeY * 2);
  const glyphMargin = Math.ceil(Math.max(0, Number(plate.style.outlineWidthPx) || 0) + Math.max(0, Number(plate.style.shadowBlurPx) || 0) + Math.abs(Number(plate.style.shadowOffsetYPx) || 0));
  const maxTextWidth = Math.max(16, safeW);
  const estimateWidth = (text, size) => [...String(text)].reduce((sum, ch) => {
    if (ch === ' ') return sum + size * 0.30;
    if (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/.test(ch)) return sum + size * 1.0;
    return sum + size * 0.55;
  }, 0);
  const measure = (s) => estimateWidth(s, fontSize);
  const measureDate = (s) => estimateWidth(s, fontSize * 0.52);
  const lines = wrapTitleText(titleTextFor(plate), maxTextWidth, measure, plate.language);
  const dateLines = wrapTitleText(String(plate.fields.date ?? '').trim(), maxTextWidth, measureDate, plate.language);
  const allLines = [...lines, ...dateLines];
  const maxW = Math.max(0, ...lines.map(measure), ...dateLines.map(measureDate));
  const blockH = allLines.length * fontSize * 1.02 + (dateLines.length ? fontSize * 0.35 : 0);
  const boxX = Math.round(x * width - maxW / 2);
  const boxY = Math.round(y * height - blockH / 2);
  const startOffset = Number(anim.moveFromYPx) || 0;
  const endOffset = Number(anim.fadeOutFrames) > 0 ? Number(anim.moveOutYPx) || 0 : 0;
  const candidateYs = [boxY + startOffset, boxY + endOffset, boxY];
  const insideSafe = maxW === 0 || candidateYs.every((by) => boxX - glyphMargin >= safeX - 1 && by - glyphMargin >= safeY - 1 && boxX + maxW + glyphMargin <= safeX + safeW + 1 && by + blockH + glyphMargin <= safeY + safeH + 1);
  if (!insideSafe) pushErr('TITLEPLATE_SAFE_ZONE', `title box (${boxX},${boxY},${Math.round(maxW)},${Math.round(blockH)}) across animation is outside ${safePct}% safe zone`, '$.style.position');
  const minFont = orientation === 'portrait' ? activeRules.minFontPxPortrait : activeRules.minFontPxLandscape;
  if (fontSize < minFont) pushErr('TITLEPLATE_MIN_FONT_SIZE', `fontSizePx ${fontSize} is below ${orientation} minimum ${minFont}`, '$.style.fontSizePx');
  const dateFont = Math.round(fontSize * 0.52);
  if (orientation === 'portrait' && dateFont < activeRules.minDateFontPxPortrait) {
    pushErr('TITLEPLATE_DATE_FONT_SMALL', `date font ${dateFont}px is below portrait minimum ${activeRules.minDateFontPxPortrait}px`, '$.style.fontSizePx');
  }
  const bgHex = opts.backgroundHex ?? plate.style.contrastBackgroundHex ?? '#000000';
  const bgParsed = parseHexColor(bgHex);
  if (!bgParsed) pushErr('TITLEPLATE_BACKGROUND_INVALID', `invalid contrast background '${bgHex}' (expected #rrggbb)`, '$.style.contrastBackgroundHex');
  const bg = bgParsed ?? [0, 0, 0];
  const ratio = color ? contrastRatio(color, bg) : 1;
  if (color && ratio + 1e-9 < activeRules.minContrastRatio) {
    pushErr('TITLEPLATE_CONTRAST_LOW', `contrast ratio ${ratio.toFixed(2)} is below ${activeRules.minContrastRatio}`, '$.style.color');
  }
  const scrimAlpha = Math.max(0, Math.min(255, Number(plate.style.backdropScrimAlpha) || 0));
  if (!opts.backgroundHex && String(bgHex).toLowerCase() === '#000000' && scrimAlpha < 64) {
    pushWarn('TITLEPLATE_CONTRAST_BACKGROUND_ASSUMED', 'contrast was checked against assumed #000000; pass backgroundHex with the actual frame background for a strict check', '$.style.color');
  }
  const copyText = `${plate.fields.groomName} ${plate.fields.brideName} ${plate.fields.date}`;
  const copyIssues = plate.language === 'ko' && plate.hooks.copyReview.enabled ? koCopyLint(copyText) : [];
  if (copyIssues.length && !['approved', 'not_required'].includes(plate.hooks.copyReview.status)) {
    pushWarn('TITLEPLATE_KO_COPY_REVIEW', `한국어 문안 검수 후보: ${copyIssues.join('; ')}`, '$.hooks.copyReview');
  }
  return {
    valid: errors.length === 0,
    templateId: plate.templateId,
    language: plate.language,
    canvas: [width, height],
    orientation,
    lines: allLines,
    box: { x: boxX, y: boxY, w: Math.round(maxW), h: Math.round(blockH) },
    safeZone: { x: safeX, y: safeY, w: safeW, h: safeH },
    safeZonePercent: safePct,
    contrastRatio: ratio,
    scrimAlpha,
    minFontPx: minFont,
    fontFamily: activeRules.fontFamily,
    fontBinding: 'absolute-bundled-file',
    errors,
    warnings,
    copyReview: { enabled: plate.hooks.copyReview.enabled, checker: plate.hooks.copyReview.checker, status: plate.hooks.copyReview.status, issues: copyIssues },
    syncContract: { ...plate.hooks.sync, drivingEnabled: false },
  };
}

function fnv1aHex(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function plateKey(plate) {
  const copy = { ...plate, id: '' };
  return fnv1aHex(JSON.stringify(copy));
}

/** Pure state recipe runner (UI/AI authoring + tests; Rust is authoritative). */
export function runTitlePlateRecipe(rawState, recipe) {
  const state = normalizeTitlePlateState(rawState);
  const steps = Array.isArray(recipe?.steps) ? recipe.steps : [];
  if (!steps.length) return { ok: false, code: 'TITLEPLATE_RECIPE_INVALID', message: 'recipe requires steps array', steps: [] };
  const results = [];
  for (let i = 0; i < steps.length; i += 1) {
    if (results.length && results[results.length - 1].ok === false) break;
    const step = steps[i] ?? {};
    const op = String(step.op ?? step.action ?? 'list');
    if (op === 'list' || op === 'state') {
      results.push({ step: i, op, ok: true, result: { ok: true, state, activeId: state.activeId } });
    } else if (op === 'describe' || op === 'schema') {
      const template = describeTitlePlate(step.templateId ?? TITLE_PLATE_TEMPLATE_ID);
      results.push({ step: i, op, ok: Boolean(template), result: template ? { ok: true, templateId: template.id, template } : { ok: false, code: 'TITLEPLATE_TEMPLATE_UNSUPPORTED' } });
    } else if (op === 'validate' || op === 'check') {
      const plate = step.plate ? normalizeTitlePlate(step.plate) : state.plates.find((p) => p.id === step.id) ?? normalizeTitlePlate({});
      const validation = validateTitlePlate(plate, { width: step.canvas?.width, height: step.canvas?.height, backgroundHex: step.backgroundHex });
      results.push({ step: i, op, ok: validation.valid, result: { ok: true, valid: validation.valid, validation } });
    } else if (op === 'create' || op === 'add') {
      const plate = normalizeTitlePlate(step.plate ?? step);
      if (!plate.id) plate.id = `tp_${plateKey(plate)}`;
      if (state.plates.some((p) => p.id === plate.id)) {
        results.push({ step: i, op, ok: false, result: { ok: false, code: 'TITLEPLATE_DUPLICATE_ID', message: `title plate '${plate.id}' already exists` } });
        continue;
      }
      if (step.backgroundHex) plate.style.contrastBackgroundHex = String(step.backgroundHex);
      plate.revision = 1;
      plate.source = plate.source || 'recipe';
      const validation = validateTitlePlate(plate, { width: step.canvas?.width, height: step.canvas?.height, backgroundHex: step.backgroundHex });
      if (!validation.valid) {
        results.push({ step: i, op, ok: false, result: { ok: false, code: 'TITLEPLATE_INVALID', validation } });
        continue;
      }
      state.plates.push(plate);
      state.activeId = plate.id;
      results.push({ step: i, op, ok: true, result: { ok: true, plate, validation } });
    } else if (op === 'update' || op === 'revise') {
      const id = step.id ?? step.plate?.id;
      const idx = state.plates.findIndex((p) => p.id === id);
      if (idx < 0) {
        results.push({ step: i, op, ok: false, result: { ok: false, code: 'TITLEPLATE_NOT_FOUND', message: `title plate '${id}' not found` } });
        continue;
      }
      const prev = state.plates[idx];
      const patch = step.plate ?? {};
      if (step.backgroundHex) patch.style = { ...(patch.style ?? {}), contrastBackgroundHex: String(step.backgroundHex) };
      const merged = normalizeTitlePlate({
        ...prev,
        ...patch,
        fields: { ...prev.fields, ...(patch.fields ?? {}) },
        style: {
          ...prev.style,
          ...(patch.style ?? {}),
          position: { ...prev.style.position, ...(patch.style?.position ?? {}) },
        },
        animation: { ...prev.animation, ...(patch.animation ?? {}) },
        hooks: {
          ...prev.hooks,
          ...(patch.hooks ?? {}),
          copyReview: { ...prev.hooks.copyReview, ...(patch.hooks?.copyReview ?? {}) },
          sync: { ...prev.hooks.sync, ...(patch.hooks?.sync ?? {}) },
          production: { ...prev.hooks.production, ...(patch.hooks?.production ?? {}) },
        },
        id,
        revision: (prev.revision || 1) + 1,
      });
      const validation = validateTitlePlate(merged, { width: step.canvas?.width, height: step.canvas?.height, backgroundHex: step.backgroundHex });
      if (!validation.valid) {
        results.push({ step: i, op, ok: false, result: { ok: false, code: 'TITLEPLATE_INVALID', validation } });
        continue;
      }
      state.plates[idx] = merged;
      results.push({ step: i, op, ok: true, result: { ok: true, plate: merged, validation } });
    } else if (op === 'remove' || op === 'delete') {
      const idx = state.plates.findIndex((p) => p.id === step.id);
      if (idx < 0) {
        results.push({ step: i, op, ok: false, result: { ok: false, code: 'TITLEPLATE_NOT_FOUND' } });
        continue;
      }
      state.plates.splice(idx, 1);
      if (state.activeId === step.id) state.activeId = state.plates.find((p) => p.enabled)?.id ?? null;
      results.push({ step: i, op, ok: true, result: { ok: true, removedId: step.id } });
    } else if (op === 'save' || op === 'reopen' || op === 'reload') {
      results.push({ step: i, op, ok: true, result: { ok: true, state, activeId: state.activeId, delegatedToRust: true } });
    } else if (op === 'render' || op === 'export') {
      const active = state.plates.find((p) => p.id === state.activeId && p.enabled);
      results.push({ step: i, op, ok: Boolean(active), result: { ok: Boolean(active), delegatedToRust: true, note: 'POST /api/titleplate/action render' } });
    } else if (op === 'preview' || op === 'hashes') {
      const plate = step.plate ? normalizeTitlePlate(step.plate) : state.plates.find((p) => p.id === step.id) ?? normalizeTitlePlate({});
      const validation = validateTitlePlate(plate, { width: step.canvas?.width, height: step.canvas?.height, backgroundHex: step.backgroundHex });
      const frames = op === 'preview' ? [Number(step.frame ?? 0)] : (Array.isArray(step.frames) ? step.frames.map(Number) : []);
      const timings = frames.map((f) => ({ frame: f, ...evaluateTitlePlateTiming(plate.animation, f) }));
      results.push({ step: i, op, ok: validation.valid, result: { ok: true, valid: validation.valid, validation, timings, delegatedToRust: true, note: 'RGBA/pixel hashes are produced by POST /api/titleplate/action' } });
    } else if (op === 'activate' || op === 'set_active') {
      if (step.enabled === false || step.id == null) state.activeId = null;
      else {
        const plate = state.plates.find((p) => p.id === step.id);
        if (!plate) {
          results.push({ step: i, op, ok: false, result: { ok: false, code: 'TITLEPLATE_NOT_FOUND' } });
          continue;
        }
        const validation = validateTitlePlate(plate, { width: step.canvas?.width, height: step.canvas?.height, backgroundHex: step.backgroundHex });
        if (!validation.valid) {
          results.push({ step: i, op, ok: false, result: { ok: false, code: 'TITLEPLATE_INVALID', validation } });
          continue;
        }
        state.activeId = step.id;
      }
      results.push({ step: i, op, ok: true, result: { ok: true, activeId: state.activeId } });
    } else {
      results.push({ step: i, op, ok: false, result: { ok: false, code: 'TITLEPLATE_ACTION_UNSUPPORTED', message: `unsupported title plate action '${op}'` } });
    }
  }
  const ok = results.every((r) => r.ok);
  return { ok, recipeId: recipe?.recipeId ?? null, steps: results, state, activeId: state.activeId };
}
