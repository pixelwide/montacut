export class ImportCtaError extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'ImportCtaError';
    this.code = code;
    Object.assign(this, detail);
  }
}
