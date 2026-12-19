// export-snapshot-edit-lock/errors.mjs
import { EXPORT_SNAPSHOT_ERROR_CODES } from './constants.mjs';

export class ExportSnapshotError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ExportSnapshotError';
    this.code = code;
  }
}

export function isExportSnapshotError(err) {
  return err instanceof ExportSnapshotError;
}

export function failExportSnapshot(code, message) {
  if (!EXPORT_SNAPSHOT_ERROR_CODES[code]) {
    // 알 수 없는 코드도 방어적으로 허용하되 이름은 유지한다.
    throw new ExportSnapshotError(code, message);
  }
  throw new ExportSnapshotError(code, message);
}
