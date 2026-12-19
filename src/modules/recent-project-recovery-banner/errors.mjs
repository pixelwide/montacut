export class RecentRecoveryError extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'RecentRecoveryError';
    this.code = code;
    Object.assign(this, detail);
  }
}
