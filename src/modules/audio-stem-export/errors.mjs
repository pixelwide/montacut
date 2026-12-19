// Pure error boundary for the stem export module.

export class StemExportError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "StemExportError";
    this.code = code;
    this.details = details;
  }
}

export function isStemExportError(value) {
  return value instanceof StemExportError || (
    value !== null &&
    typeof value === "object" &&
    value.name === "StemExportError" &&
    typeof value.code === "string"
  );
}

export function failStemExport(code, message, details = {}) {
  throw new StemExportError(code, message, details);
}
