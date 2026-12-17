import {
  COLORSPACE_ALIASES,
  KNOWN_COLORSPACES,
  KNOWN_RANGES,
  KNOWN_TRANSFERS,
  TRANSFER_ALIASES,
} from './constants.mjs';

export function normalizeToken(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function normalizeColorspace(value) {
  const token = normalizeToken(value);
  return Object.hasOwn(COLORSPACE_ALIASES, token) ? COLORSPACE_ALIASES[token] : token;
}

export function normalizeTransfer(value) {
  const token = normalizeToken(value);
  return Object.hasOwn(TRANSFER_ALIASES, token) ? TRANSFER_ALIASES[token] : token;
}

export function normalizeRange(value) {
  return normalizeToken(value);
}

export function normalizePolicy(value) {
  if (value == null) return 'none';
  if (typeof value === 'string') {
    const token = value.trim().toLowerCase();
    return token === '' ? 'none' : token;
  }
  return value;
}

export function inferExportTransfer(colorspace) {
  if (colorspace === 'bt709') return 'gamma';
  if (colorspace === 'srgb') return 'srgb';
  if (colorspace === 'bt2020') return 'pq';
  if (colorspace === 'log') return 'log';
  return 'gamma';
}

export function normalizeProject(project) {
  const source =
    project != null && typeof project === 'object' && !Array.isArray(project) ? project : {};
  const exp =
    source.export != null &&
    typeof source.export === 'object' &&
    !Array.isArray(source.export)
      ? source.export
      : {};
  const workingColorspace = normalizeColorspace(source.workingColorspace ?? 'bt709');
  const exportColorspace = normalizeColorspace(
    exp.colorspace ?? source.exportColorspace ?? 'bt709',
  );
  const exportTransferRaw = exp.transfer ?? source.exportTransfer;
  const exportTransfer =
    exportTransferRaw == null
      ? inferExportTransfer(exportColorspace)
      : normalizeTransfer(exportTransferRaw);

  return {
    name: typeof source.name === 'string' ? source.name : '',
    workingColorspace,
    export: {
      colorspace: exportColorspace,
      transfer: exportTransfer,
      range: normalizeRange(exp.range ?? source.exportRange ?? 'limited'),
      bitDepth: exp.bitDepth ?? source.exportBitDepth ?? 8,
      dithering: normalizePolicy(exp.dithering ?? source.dithering ?? 'none'),
    },
    tonemapping: normalizePolicy(source.tonemapping ?? source.tonemap ?? 'none'),
    logConversion: normalizePolicy(source.logConversion ?? 'none'),
  };
}

export function isHdrMetadataPresent(value) {
  if (value === true) return true;
  if (value === false || value == null) return false;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  if (typeof value === 'string') return value.trim() !== '';
  return Boolean(value);
}

export function normalizeClip(clip, index = 0) {
  const raw = clip && typeof clip === 'object' && !Array.isArray(clip) ? clip : {};
  const idText = typeof raw.id === 'string' ? raw.id.trim() : '';
  const id = idText === '' ? `clip-${index + 1}` : idText;

  return {
    id,
    hasValidId: idText !== '',
    isObject: clip != null && typeof clip === 'object' && !Array.isArray(clip),
    colorspaceRaw: raw.colorspace,
    colorspace: normalizeColorspace(raw.colorspace),
    transferRaw: raw.transfer,
    transfer: normalizeTransfer(raw.transfer),
    rangeRaw: raw.range,
    range: normalizeRange(raw.range),
    bitDepth: raw.bitDepth,
    hdrMetadata: isHdrMetadataPresent(raw.hdrMetadata),
    logConversion: raw.logConversion,
  };
}

export function isKnownColorspace(value) {
  return KNOWN_COLORSPACES.includes(value);
}

export function isKnownTransfer(value) {
  return KNOWN_TRANSFERS.includes(value);
}

export function isKnownRange(value) {
  return KNOWN_RANGES.includes(value);
}

export function isLogClip(clip) {
  return clip.colorspace === 'log' || clip.transfer === 'log';
}

export function resolveLogConversion(clip, project) {
  const value = clip.logConversion ?? project.logConversion;
  return normalizePolicy(value);
}

export function hasLogConversion(clip, project) {
  const policy = resolveLogConversion(clip, project);
  return policy !== 'none' && policy !== false && policy !== 'off';
}

export function hasTonemapping(project) {
  const policy = normalizePolicy(project.tonemapping);
  return policy !== 'none' && policy !== false && policy !== 'off';
}

export function hasDithering(project) {
  const policy = normalizePolicy(project.export.dithering);
  return policy !== 'none' && policy !== false && policy !== 'off';
}

export function isSdrExport(project) {
  return project.export.transfer === 'gamma' || project.export.transfer === 'srgb';
}
