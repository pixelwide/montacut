// subsafe.mjs — 자막 안전영역·CPS·대비 검사기 (순수 함수, 의존성 없음)

const DEFAULT_CANVAS = { width: 1920, height: 1080 };

const DEFAULTS = {
  profile: {
    canvas: DEFAULT_CANVAS,
    margin: { top: 0, bottom: 0, left: 0, right: 0 },
    uiRects: [],
    minFontScale: 0.5,
  },
  policy: {
    maxLines: 2,
    maxCharsPerLine: 20,
    maxCps: 17,
    minDuration: 1,
    minContrast: 4.5,
  },
};

export function hexToRgb(color) {
  if (Array.isArray(color) && color.length === 3) return color.map(Number);
  if (typeof color !== "string") throw new TypeError("color must be hex string or [r,g,b]");
  let h = color.trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new TypeError(`invalid color: ${color}`);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

export function relativeLuminance(color) {
  const [r, g, b] = hexToRgb(color).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(color, bgLuminance) {
  const l1 = relativeLuminance(color);
  const l2 = Number(bgLuminance) || 0;
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

// 한국어 어절(공백) 단위 줄바꿈 제안. maxChars 초과 어절은 강제 분할.
export function wrapKorean(text, maxChars) {
  if (!Number.isFinite(maxChars) || maxChars < 1) throw new RangeError("maxChars must be >= 1");
  const lines = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const words = raw.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) { lines.push(""); continue; }
    let cur = "";
    for (const w of words) {
      if (w.length > maxChars) {
        if (cur) { lines.push(cur); cur = ""; }
        for (let i = 0; i < w.length; i += maxChars) lines.push(w.slice(i, i + maxChars));
        continue;
      }
      if (!cur) cur = w;
      else if (cur.length + 1 + w.length <= maxChars) cur += " " + w;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

export function queueBox(item) {
  const lines = String(item.text ?? "").split("\n");
  const chars = lines.join("").length;
  const fontScale = Number(item.fontScale ?? 1);
  return {
    x: Number(item.x ?? 0),
    y: Number(item.y ?? 0),
    w: chars * fontScale * 0.6,
    h: lines.length * fontScale * 1.2,
    lineCount: lines.length,
    maxLineChars: Math.max(...lines.map((l) => l.length)),
    chars,
  };
}

export function rectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function mergeProfile(profile = {}) {
  return {
    canvas: { ...DEFAULT_CANVAS, ...(profile.canvas ?? {}) },
    margin: { ...DEFAULTS.profile.margin, ...(profile.margin ?? {}) },
    uiRects: profile.uiRects ?? [],
    minFontScale: profile.minFontScale ?? DEFAULTS.profile.minFontScale,
  };
}

function mergePolicy(policy = {}) {
  return { ...DEFAULTS.policy, ...policy };
}

function checkOne(item, prof, pol, box) {
  const errors = [];
  const warnings = [];
  const suggestions = [];
  const id = item.id;

  const start = Number(item.start);
  const end = Number(item.end);
  const duration = end - start;

  // 안전영역
  const { width, height } = prof.canvas;
  const m = prof.margin;
  const safe = {
    left: m.left, top: m.top,
    right: width - m.right, bottom: height - m.bottom,
  };
  if (box.x < safe.left || box.y < safe.top ||
      box.x + box.w > safe.right || box.y + box.h > safe.bottom) {
    errors.push({ code: "SAFE_AREA", message: `안전영역 이탈: box=(${box.x.toFixed(1)},${box.y.toFixed(1)},${box.w.toFixed(1)}x${box.h.toFixed(1)})` });
  }

  // UI 사각형 겹침
  for (const r of prof.uiRects) {
    if (rectsOverlap(box, r)) {
      errors.push({ code: "UI_OVERLAP", message: `UI 겹침: ${r.label ?? "uiRect"}` });
    }
  }

  // 줄 수 / 줄 길이
  if (box.lineCount > pol.maxLines) {
    errors.push({ code: "TOO_MANY_LINES", message: `줄 수 초과: ${box.lineCount} > ${pol.maxLines}` });
  }
  if (box.maxLineChars > pol.maxCharsPerLine) {
    errors.push({ code: "LINE_TOO_LONG", message: `줄 길이 초과: ${box.maxLineChars} > ${pol.maxCharsPerLine}` });
  }
  if (box.lineCount > pol.maxLines || box.maxLineChars > pol.maxCharsPerLine) {
    const wrapped = wrapKorean(item.text ?? "", pol.maxCharsPerLine);
    if (wrapped.length !== box.lineCount || wrapped.some((l, i) => l !== String(item.text ?? "").split("\n")[i])) {
      suggestions.push({ code: "WRAP_SUGGESTION", lines: wrapped, message: `줄바꿈 제안: ${wrapped.join(" / ")}` });
    }
  }

  // CPS
  if (!(duration > 0)) {
    errors.push({ code: "INVALID_DURATION", message: `표시시간 없음/음수: ${duration}` });
  } else {
    const cps = box.chars / duration;
    if (cps > pol.maxCps) {
      errors.push({ code: "CPS", message: `CPS 초과: ${cps.toFixed(1)} > ${pol.maxCps}` });
    }
  }

  // 최소 표시시간
  if (duration < pol.minDuration) {
    errors.push({ code: "MIN_DURATION", message: `최소 표시시간 미달: ${duration.toFixed(2)}s < ${pol.minDuration}s` });
  }

  // 글자 크기 하한
  const fontScale = Number(item.fontScale ?? 1);
  if (fontScale < prof.minFontScale) {
    errors.push({ code: "FONT_SCALE", message: `글자 크기 하한 미달: ${fontScale} < ${prof.minFontScale}` });
  }

  // 대비
  let contrast = null;
  if (item.color !== undefined) {
    contrast = contrastRatio(item.color, item.bgLuminance ?? 0);
    const hasMitigation = Boolean(item.outline) || Boolean(item.bgBox);
    if (contrast < pol.minContrast) {
      if (hasMitigation) {
        warnings.push({ code: "CONTRAST", message: `대비 부족(보완 있음): ${contrast.toFixed(2)} < ${pol.minContrast}` });
      } else {
        errors.push({ code: "CONTRAST", message: `대비 부족: ${contrast.toFixed(2)} < ${pol.minContrast}` });
      }
    }
  }

  return { id, errors, warnings, suggestions, meta: { start, end, duration, contrast, box } };
}

export function checkQueue(queue, profile = {}, policy = {}) {
  const prof = mergeProfile(profile);
  const pol = mergePolicy(policy);
  const results = queue.map((item) => checkOne(item, prof, pol, queueBox(item)));

  // 큐 겹침 (시간 구간 교차)
  for (let i = 0; i < results.length; i++) {
    for (let j = i + 1; j < results.length; j++) {
      const a = results[i], b = results[j];
      if (a.meta.start < b.meta.end && b.meta.start < a.meta.end) {
        a.errors.push({ code: "QUEUE_OVERLAP", message: `큐 겹침: ${b.id}`, with: b.id });
        b.errors.push({ code: "QUEUE_OVERLAP", message: `큐 겹침: ${a.id}`, with: a.id });
      }
    }
  }

  const summary = {
    total: results.length,
    ok: results.filter((r) => r.errors.length === 0).length,
    withErrors: results.filter((r) => r.errors.length > 0).length,
    withWarnings: results.filter((r) => r.warnings.length > 0).length,
    errorCount: results.reduce((n, r) => n + r.errors.length, 0),
    warningCount: results.reduce((n, r) => n + r.warnings.length, 0),
    byType: {},
  };
  for (const r of results) {
    for (const e of r.errors) summary.byType[e.code] = (summary.byType[e.code] ?? 0) + 1;
  }

  const queues = results.map(({ id, errors, warnings, suggestions }) => ({ id, errors, warnings, suggestions }));
  return { queues, summary };
}

export default { checkQueue, queueBox, rectsOverlap, wrapKorean, relativeLuminance, contrastRatio, hexToRgb };
