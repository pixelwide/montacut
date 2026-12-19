// Stem filename rule + collision resolution.
// Semantics align with the existing export filename collision module:
// macOS default is case-insensitive + NFC, policies are suffix / overwrite / cancel,
// and suffix renumbering starts from suffixStart with reason EXISTS | BATCH_DUPLICATE | SUFFIX_LIMIT.

import {
  STEM_EXPORT_COLLISION_POLICIES,
  STEM_EXPORT_COLLISION_REASONS,
  STEM_EXPORT_COLLISION_STATUSES,
  STEM_EXPORT_DEFAULT_FILENAME_RULE,
  STEM_EXPORT_ERROR_CODES,
  STEM_EXPORT_FILENAME_TOKENS,
  STEM_EXPORT_FORMAT_EXTENSIONS,
  STEM_EXPORT_FORMATS,
  STEM_EXPORT_LIMITS,
  STEM_EXPORT_UNICODE_FORMS,
} from "./constants.mjs";
import { failStemExport } from "./errors.mjs";

const RESERVED_NAME_PATTERN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const FORBIDDEN_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;
const TEMPLATE_TOKEN_PATTERN = /\{([a-zA-Z0-9_]+)\}/g;

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function codePointLength(value) {
  return Array.from(value).length;
}

function truncateCodePoints(value, maxLength) {
  const chars = Array.from(value);
  if (chars.length <= maxLength) return chars.join("");
  return chars.slice(0, Math.max(0, maxLength)).join("");
}

function requirePositiveInteger(value, label, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (!Number.isInteger(value)) {
    throw new TypeError(`${label} must be an integer`);
  }
  if (value < min || value > max) {
    throw new RangeError(`${label} must be within [${min}, ${max}]`);
  }
  return value;
}

export function sanitizeStemExportSegment(value, options = {}) {
  const fallback = options.fallback ?? "stem";
  const maxLength = options.maxLength ?? STEM_EXPORT_DEFAULT_FILENAME_RULE.maxFilenameLength;
  const form = options.unicodeForm ?? "NFC";
  let text = String(value ?? "").normalize(form);
  text = text.replace(FORBIDDEN_FILENAME_CHARS, "-");
  text = text.replace(/\s+/g, "-");
  text = text.replace(/-+/g, "-");
  text = text.replace(/^[-.]+|[-.]+$/g, "");
  if (text === "") text = fallback;
  if (RESERVED_NAME_PATTERN.test(text)) text = `${text}_`;
  return truncateCodePoints(text, Math.max(1, maxLength));
}

export function validateStemExportFilenameTemplate(template) {
  if (typeof template !== "string" || template.trim() === "") {
    throw new TypeError("filenameRule.template must be a non-empty string");
  }
  const normalized = template.trim();
  const allowed = new Set(STEM_EXPORT_FILENAME_TOKENS);
  TEMPLATE_TOKEN_PATTERN.lastIndex = 0;
  let match;
  while ((match = TEMPLATE_TOKEN_PATTERN.exec(normalized)) !== null) {
    if (!allowed.has(match[1])) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.INVALID_FILENAME_RULE,
        `unknown filename template token: {${match[1]}}`,
        { token: match[1], allowed: [...allowed] },
      );
    }
  }
  return normalized;
}

export function normalizeStemExportFilenameRule(input = {}, base = STEM_EXPORT_DEFAULT_FILENAME_RULE) {
  if (!isPlainObject(input)) throw new TypeError("filenameRule must be an object");
  if (!isPlainObject(base)) throw new TypeError("base filenameRule must be an object");
  const merged = { ...base, ...input };

  const template = validateStemExportFilenameTemplate(merged.template);
  if (!STEM_EXPORT_COLLISION_POLICIES.includes(merged.collisionPolicy)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_FILENAME_RULE,
      `filenameRule.collisionPolicy must be one of ${STEM_EXPORT_COLLISION_POLICIES.join(", ")}`,
      { collisionPolicy: merged.collisionPolicy },
    );
  }
  if (typeof merged.suffixSeparator !== "string" || merged.suffixSeparator.length === 0) {
    throw new TypeError("filenameRule.suffixSeparator must be a non-empty string");
  }
  if (/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(merged.suffixSeparator)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_FILENAME_RULE,
      "filenameRule.suffixSeparator contains forbidden filename characters",
      { suffixSeparator: merged.suffixSeparator },
    );
  }
  const suffixStart = requirePositiveInteger(merged.suffixStart, "filenameRule.suffixStart", { min: 1 });
  const maxSuffix = requirePositiveInteger(merged.maxSuffix, "filenameRule.maxSuffix", {
    min: suffixStart,
    max: STEM_EXPORT_LIMITS.maxSuffix.max,
  });
  if (typeof merged.caseSensitive !== "boolean") {
    throw new TypeError("filenameRule.caseSensitive must be a boolean");
  }
  if (!STEM_EXPORT_UNICODE_FORMS.includes(merged.unicodeForm)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_FILENAME_RULE,
      `filenameRule.unicodeForm must be one of ${STEM_EXPORT_UNICODE_FORMS.join(", ")}`,
      { unicodeForm: merged.unicodeForm },
    );
  }
  const maxFilenameLength = requirePositiveInteger(
    merged.maxFilenameLength,
    "filenameRule.maxFilenameLength",
    {
      min: STEM_EXPORT_LIMITS.maxFilenameLength.min,
      max: STEM_EXPORT_LIMITS.maxFilenameLength.max,
    },
  );

  return Object.freeze({
    template,
    collisionPolicy: merged.collisionPolicy,
    suffixSeparator: merged.suffixSeparator,
    suffixStart,
    maxSuffix,
    caseSensitive: merged.caseSensitive,
    unicodeForm: merged.unicodeForm,
    maxFilenameLength,
  });
}

export function validateStemExportFilenameRule(input = {}) {
  return normalizeStemExportFilenameRule(input);
}

function resolveFormatExtension(state) {
  const format = state?.format ?? "wav";
  if (!STEM_EXPORT_FORMATS.includes(format)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_FORMAT,
      `format must be one of ${STEM_EXPORT_FORMATS.join(", ")}`,
      { format },
    );
  }
  return STEM_EXPORT_FORMAT_EXTENSIONS[format];
}

export function renderStemExportBaseFilename(state, group, groupIndex) {
  if (!isPlainObject(state)) throw new TypeError("state must be an object");
  if (!isPlainObject(group)) throw new TypeError("group must be an object");
  const rule = normalizeStemExportFilenameRule(state.filenameRule ?? {});
  const index = Number.isInteger(groupIndex) && groupIndex > 0 ? groupIndex : 1;
  const projectSegment = sanitizeStemExportSegment(state.projectName ?? "project", {
    fallback: "project",
    unicodeForm: rule.unicodeForm,
    maxLength: rule.maxFilenameLength,
  });
  const tokens = Object.freeze({
    project: projectSegment,
    role: sanitizeStemExportSegment(group.role ?? "stem", {
      fallback: "stem",
      unicodeForm: rule.unicodeForm,
      maxLength: rule.maxFilenameLength,
    }),
    group: sanitizeStemExportSegment(group.id ?? "group", {
      fallback: "group",
      unicodeForm: rule.unicodeForm,
      maxLength: rule.maxFilenameLength,
    }),
    name: sanitizeStemExportSegment(group.name ?? group.id ?? "group", {
      fallback: "group",
      unicodeForm: rule.unicodeForm,
      maxLength: rule.maxFilenameLength,
    }),
    index: String(index),
  });

  const rendered = rule.template.replace(TEMPLATE_TOKEN_PATTERN, (_, token) => tokens[token]);
  return sanitizeStemExportSegment(rendered, {
    fallback: "stem",
    unicodeForm: rule.unicodeForm,
    maxLength: rule.maxFilenameLength,
  });
}

export function renderStemExportFilename(state, group, groupIndex) {
  const base = renderStemExportBaseFilename(state, group, groupIndex);
  const extension = resolveFormatExtension(state);
  const rule = normalizeStemExportFilenameRule(state.filenameRule ?? {});
  const budget = Math.max(1, rule.maxFilenameLength - codePointLength(extension));
  return `${truncateCodePoints(base, budget)}${extension}`;
}

export function stemExportFilenameKey(filename, rule = STEM_EXPORT_DEFAULT_FILENAME_RULE) {
  const form = rule.unicodeForm ?? "NFC";
  let key = String(filename).normalize(form);
  if (!rule.caseSensitive) key = key.toLowerCase();
  return key;
}

function splitExtension(filename) {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return { stem: filename, ext: "" };
  return { stem: filename.slice(0, dot), ext: filename.slice(dot) };
}

function parseStem(stem, separator) {
  const index = stem.lastIndexOf(separator);
  if (index <= 0) return { base: stem, num: null };
  const tail = stem.slice(index + separator.length);
  if (!/^\d+$/.test(tail)) return { base: stem, num: null };
  const num = Number(tail);
  return num >= 1 ? { base: stem.slice(0, index), num } : { base: stem, num: null };
}

function basenameOf(value) {
  const text = String(value).replace(/\\/g, "/");
  const index = text.lastIndexOf("/");
  return index === -1 ? text : text.slice(index + 1);
}

function makeSuffixCandidate(baseFilename, suffix, rule) {
  const { stem, ext } = splitExtension(baseFilename);
  const suffixLength = codePointLength(suffix);
  const extLength = codePointLength(ext);
  const budget = Math.max(1, rule.maxFilenameLength - suffixLength - extLength);
  return `${truncateCodePoints(stem, budget)}${suffix}${ext}`;
}

export function resolveStemExportFilenames(state, options = {}) {
  if (!isPlainObject(state)) throw new TypeError("state must be an object");
  if (!isPlainObject(options)) throw new TypeError("options must be an object");
  const rule = normalizeStemExportFilenameRule(state.filenameRule ?? {});
  const groups = Array.isArray(state.groups) ? state.groups : [];
  const groupIndexById = new Map(groups.map((group, index) => [group.id, index + 1]));

  let selectedGroups;
  if (options.groupIds !== undefined) {
    if (!Array.isArray(options.groupIds)) throw new TypeError("options.groupIds must be an array");
    const seen = new Set();
    selectedGroups = [];
    for (const groupId of options.groupIds) {
      if (typeof groupId !== "string") throw new TypeError("options.groupIds must contain strings");
      if (seen.has(groupId)) continue;
      seen.add(groupId);
      const group = groups.find((candidate) => candidate.id === groupId);
      if (!group) {
        failStemExport(
          STEM_EXPORT_ERROR_CODES.GROUP_NOT_FOUND,
          `그룹을 찾을 수 없습니다: ${groupId}`,
          { groupId },
        );
      }
      selectedGroups.push(group);
    }
  } else {
    selectedGroups = [...groups];
  }

  const existingFiles = [
    ...(Array.isArray(state.existingFiles) ? state.existingFiles : []),
    ...(Array.isArray(options.existingFiles) ? options.existingFiles : []),
  ];
  const existingKeys = new Set(
    existingFiles
      .filter((name) => typeof name === "string")
      .map((name) => stemExportFilenameKey(basenameOf(name), rule)),
  );
  const taken = new Set(existingKeys);
  const items = [];

  for (const group of selectedGroups) {
    const groupIndex = groupIndexById.get(group.id) ?? 1;
    const baseFilename = renderStemExportFilename(state, group, groupIndex);
    const key = stemExportFilenameKey(baseFilename, rule);
    const collides = taken.has(key);
    const reason = existingKeys.has(key)
      ? STEM_EXPORT_COLLISION_REASONS.EXISTS
      : collides
        ? STEM_EXPORT_COLLISION_REASONS.BATCH_DUPLICATE
        : null;

    const item = {
      groupId: group.id,
      role: group.role,
      filename: baseFilename,
      resolved: baseFilename,
      status: STEM_EXPORT_COLLISION_STATUSES.OK,
      reason: null,
    };

    if (!collides) {
      taken.add(key);
      items.push(Object.freeze(item));
      continue;
    }

    item.reason = reason;
    if (rule.collisionPolicy === "overwrite") {
      item.status = STEM_EXPORT_COLLISION_STATUSES.OVERWRITE;
      taken.add(key);
      items.push(Object.freeze(item));
      continue;
    }
    if (rule.collisionPolicy === "cancel") {
      item.status = STEM_EXPORT_COLLISION_STATUSES.CANCELLED;
      item.resolved = null;
      items.push(Object.freeze(item));
      continue;
    }

    const { stem, ext } = splitExtension(baseFilename);
    const parsed = parseStem(stem, rule.suffixSeparator);
    const baseKey = stemExportFilenameKey(parsed.base, rule);
    const extKey = stemExportFilenameKey(ext, rule);
    let maxExisting = parsed.num ?? 0;
    for (const takenKey of taken) {
      const split = splitExtension(takenKey);
      if (stemExportFilenameKey(split.ext, rule) !== extKey) continue;
      const candidate = parseStem(split.stem, rule.suffixSeparator);
      if (
        candidate.num !== null &&
        stemExportFilenameKey(candidate.base, rule) === baseKey &&
        candidate.num > maxExisting
      ) {
        maxExisting = candidate.num;
      }
    }

    let found = null;
    for (let n = Math.max(rule.suffixStart, maxExisting + 1); n <= rule.maxSuffix; n += 1) {
      const suffix = `${rule.suffixSeparator}${n}`;
      const candidate = makeSuffixCandidate(baseFilename, suffix, rule);
      const candidateKey = stemExportFilenameKey(candidate, rule);
      if (!taken.has(candidateKey)) {
        found = { candidate, candidateKey };
        break;
      }
    }

    if (!found) {
      item.status = STEM_EXPORT_COLLISION_STATUSES.ERROR;
      item.resolved = null;
      item.reason = STEM_EXPORT_COLLISION_REASONS.SUFFIX_LIMIT;
    } else {
      item.status = STEM_EXPORT_COLLISION_STATUSES.RENUMBERED;
      item.resolved = found.candidate;
      taken.add(found.candidateKey);
    }
    items.push(Object.freeze(item));
  }

  const collisionCount = items.filter((item) => item.reason !== null).length;
  return Object.freeze({
    policy: rule.collisionPolicy,
    caseSensitive: rule.caseSensitive,
    unicodeForm: rule.unicodeForm,
    items: Object.freeze(items),
    collisionCount,
  });
}
