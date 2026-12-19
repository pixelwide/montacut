/**
 * 검사 결과 리포트 (Finding / Report).
 * 원본 subtitle_checker.py 의 dataclass Finding, Report 를 옮긴 것.
 */

export class Finding {
  /**
   * @param {object} init
   * @param {string} init.code
   * @param {"error"|"warning"} init.severity
   * @param {string|null} [init.cue_id]
   * @param {string} init.message
   * @param {Record<string, unknown>} [init.details]
   */
  constructor({ code, severity, cue_id = null, message, details = {} }) {
    this.code = code;
    this.severity = severity;
    this.cue_id = cue_id;
    this.message = message;
    this.details = details;
  }

  /** 원본 dataclasses.asdict(finding) 대응. */
  to_dict() {
    return {
      code: this.code,
      severity: this.severity,
      cue_id: this.cue_id,
      message: this.message,
      details: { ...this.details },
    };
  }
}

export class Report {
  /** @param {Finding[]} [findings] */
  constructor(findings = []) {
    this.findings = [...findings];
  }

  get errors() {
    return this.findings.filter((f) => f.severity === "error");
  }

  get warnings() {
    return this.findings.filter((f) => f.severity === "warning");
  }

  /** error 가 없으면 통과(warning 은 허용). */
  get ok() {
    return this.errors.length === 0;
  }

  /** 원본 Report.to_dict() 와 같은 JSON 직렬화 구조. */
  to_dict() {
    const errors = this.errors;
    const warnings = this.warnings;
    return {
      ok: errors.length === 0,
      error_count: errors.length,
      warning_count: warnings.length,
      findings: this.findings.map((f) => f.to_dict()),
    };
  }
}
