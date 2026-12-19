/**
 * 몬타컷 렌더 출력 파일명 충돌·덮어쓰기 방지 검사기 핵심 로직.
 * 입력을 변경하지 않으며, 같은 입력에는 항상 같은 결과를 반환한다.
 */

import {
  SEVERITY_LABEL,
  STATUS_LABEL,
  createIssue,
} from "./constants.mjs";
import {
  buildForbiddenRegex,
  classifyCollision,
  codePointLength,
  filenameLimitForDir,
  fitFilename,
  isReservedName,
  joinPath,
  normalizeKey,
  normalizePathString,
  resolvePolicy,
  splitExtension,
} from "./filename.mjs";

function addOccupied(map, rawPath, policy, entry) {
  const key = normalizeKey(rawPath, policy);
  const list = map.get(key);
  const item = { ...entry, rawPath, key };
  if (list) {
    list.push(item);
  } else {
    map.set(key, [item]);
  }
}

const MATCH_RANK = { exact: 3, unicode: 2, case: 1 };

function findMatch(occupied, rawPath, policy) {
  const key = normalizeKey(rawPath, policy);
  const entries = occupied.get(key);
  if (!entries || entries.length === 0) return null;

  let best = null;
  for (const entry of entries) {
    const type = classifyCollision(rawPath, entry.rawPath, policy.caseInsensitive);
    if (!type) continue;
    const rank = MATCH_RANK[type];
    if (!best || rank > best.rank) {
      best = { type, rank, entry };
    }
  }
  return best;
}

function sanitizeToken(value) {
  const token = String(value)
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return token || "render";
}

function formatCharList(chars) {
  return chars.map((char) => JSON.stringify(char)).join(", ");
}

function describeMatchMessage(match, code, context) {
  const { type, entry } = match;
  if (context === "existing") {
    if (type === "exact") {
      return code === "EXISTING_FILE_OVERWRITE_ALLOWED"
        ? `기존 파일(${entry.rawPath}) 덮어쓰기가 정책상 허용됩니다.`
        : `기존 파일(${entry.rawPath})을 덮어씁니다.`;
    }
    if (type === "unicode") {
      return `기존 파일(${entry.rawPath})과 유니코드 정규화(NFC/NFD) 결과가 같습니다.`;
    }
    return `기존 파일(${entry.rawPath})과 대소문자만 다릅니다(macOS/Windows).`;
  }
  if (type === "exact") {
    return `작업 ${entry.jobId}의 제안 경로(${entry.rawPath})와 같은 경로입니다.`;
  }
  if (type === "unicode") {
    return `작업 ${entry.jobId}의 제안 경로(${entry.rawPath})와 유니코드 정규화(NFC/NFD) 결과가 같습니다.`;
  }
  return `작업 ${entry.jobId}의 제안 경로(${entry.rawPath})와 대소문자만 다릅니다(macOS/Windows).`;
}

function makeMatchExtra(match, context) {
  const extra = { collisionType: match.type };
  if (context === "existing") {
    extra.relatedPath = match.entry.rawPath;
  } else {
    extra.relatedJobId = match.entry.jobId;
    extra.relatedPath = match.entry.rawPath;
  }
  return extra;
}

function expectedExtensionForPreset(preset, policy) {
  if (preset === undefined || preset === null) return null;
  const key = String(preset);
  if (!Object.prototype.hasOwnProperty.call(policy.presetExtensions, key)) {
    return null;
  }
  const ext = policy.presetExtensions[key];
  if (typeof ext !== "string" || ext.length === 0) return null;
  return ext.startsWith(".") ? ext : `.${ext}`;
}

/**
 * 렌더 작업 목록을 검사한다.
 *
 * @param {Array<object>} jobs 합성 렌더 작업 목록
 * @param {Array<object|string>} existingFiles 기존 파일 목록 ({ path, size, modifiedAt })
 * @param {object} policyInput 정책(부분 지정 시 기본값과 병합)
 * @returns {{summary: object, issueCounts: object, jobs: Array<object>}}
 */
export function analyze(jobs, existingFiles = [], policyInput = {}) {
  if (!Array.isArray(jobs)) {
    throw new TypeError("jobs는 배열이어야 합니다.");
  }
  if (!Array.isArray(existingFiles)) {
    throw new TypeError("existingFiles는 배열이어야 합니다.");
  }

  const policy = resolvePolicy(policyInput);

  const existingOccupied = new Map();
  existingFiles.forEach((file, index) => {
    const rawPath = normalizePathString(
      typeof file === "string" ? file : (file?.path ?? ""),
    );
    if (!rawPath) return;
    addOccupied(existingOccupied, rawPath, policy, {
      kind: "existing",
      index,
      size: typeof file === "object" && file !== null ? file.size : undefined,
      modifiedAt:
        typeof file === "object" && file !== null
          ? (file.modifiedAt ?? file.mtime)
          : undefined,
    });
  });

  const priorOccupied = new Map();
  const results = [];

  Array.from(jobs).forEach((job, index) => {
    const sourceJob = job && typeof job === "object" ? job : {};
    const jobId =
      sourceJob.id !== undefined && sourceJob.id !== null && String(sourceJob.id) !== ""
        ? String(sourceJob.id)
        : `job-${index + 1}`;
    const outputDir =
      typeof sourceJob.outputDir === "string" ? sourceJob.outputDir : "";
    const rawRequested =
      typeof sourceJob.requestedFilename === "string"
        ? sourceJob.requestedFilename
        : "";
    const preset =
      sourceJob.preset !== undefined && sourceJob.preset !== null
        ? String(sourceJob.preset)
        : "";

    const issues = [];
    const addIssue = (code, message, extra = {}) => {
      issues.push(createIssue(code, { ...(message ? { message } : {}), ...extra }));
    };

    const requestedPath = joinPath(outputDir, rawRequested);

    const expectedExt = expectedExtensionForPreset(preset, policy);
    if (expectedExt === null) {
      addIssue(
        "UNKNOWN_PRESET",
        preset
          ? `프리셋 "${preset}"이(가) 정책의 프리셋 확장자 목록에 없어 확장자 검사를 건너뜁니다.`
          : "프리셋이 지정되지 않아 확장자 검사를 건너뜁니다.",
      );
    }

    // 1) 빈 파일명 처리
    let work = rawRequested;
    if (work.trim() === "") {
      work = `${sanitizeToken(jobId)}${expectedExt ?? ""}`;
      addIssue(
        "EMPTY_FILENAME",
        `파일명이 비어 있어 작업 ID 기반 대체 이름("${work}")을 사용했습니다.`,
      );
    }

    // 2) 금지 문자 치환 (제어 문자 포함)
    const singleForbidden = buildForbiddenRegex(policy.forbiddenChars, false);
    const forbiddenFound = [];
    let found;
    while ((found = singleForbidden.exec(work)) !== null) {
      if (!forbiddenFound.includes(found[0])) {
        forbiddenFound.push(found[0]);
      }
    }
    if (forbiddenFound.length > 0) {
      const before = work;
      const collapseRegex = buildForbiddenRegex(
        policy.forbiddenChars,
        policy.collapseReplacementRuns,
      );
      work = work.replace(
        collapseRegex,
        () => policy.forbiddenCharReplacement,
      );
      addIssue(
        "FORBIDDEN_CHARACTER",
        `금지 문자(${formatCharList(forbiddenFound)})를 "${policy.forbiddenCharReplacement}"(으)로 대체했습니다.`,
        { detail: { before, after: work, characters: forbiddenFound } },
      );
    }

    // 3) 끝 점/공백 제거 (Windows에서 조용히 사라지는 문제 예방)
    if (policy.trimTrailingDotsAndSpaces) {
      const trimmed = work.replace(/[. ]+$/u, "");
      if (trimmed !== work) {
        const before = work;
        work = trimmed;
        addIssue(
          "TRAILING_DOT_OR_SPACE",
          `파일명 끝의 점 또는 공백을 제거했습니다: "${before}" → "${work}"`,
        );
      }
    }

    if (work === "" || work === "." || work === "..") {
      work = `${sanitizeToken(jobId)}${expectedExt ?? ""}`;
      addIssue(
        "EMPTY_FILENAME",
        `파일명이 비어 있어 작업 ID 기반 대체 이름("${work}")을 사용했습니다.`,
      );
    }

    // 4) Windows 예약어 처리
    if (isReservedName(work)) {
      const before = work;
      work = `_${work}`;
      addIssue(
        "RESERVED_NAME",
        `Windows 예약어 파일명("${before}") 앞에 "_"를 붙여 "${work}"(으)로 제안합니다.`,
      );
    }

    // 5) 확장자-프리셋 일치 검사
    const { stem, extension } = splitExtension(work);
    if (expectedExt !== null && extension.toLowerCase() !== expectedExt.toLowerCase()) {
      addIssue(
        "EXTENSION_PRESET_MISMATCH",
        `프리셋 "${preset}"의 예상 확장자는 "${expectedExt}"이지만 요청 확장자는 "${extension || "(없음)"}"입니다.`,
        { expectedExtension: expectedExt, actualExtension: extension },
      );
    }

    // 6) 길이 검사 (자르기 전 원본 기준으로 오류 기록)
    const filenameLength = codePointLength(work);
    if (filenameLength > policy.maxFilenameLength) {
      addIssue(
        "FILENAME_TOO_LONG",
        `파일명 길이(${filenameLength}자)가 최대 ${policy.maxFilenameLength}자를 초과해 확장자를 보존하며 줄였습니다.`,
        {
          actualLength: filenameLength,
          maxLength: policy.maxFilenameLength,
        },
      );
    }
    const pathBeforeFit = joinPath(outputDir, work);
    const pathLength = codePointLength(pathBeforeFit);
    if (pathLength > policy.maxPathLength) {
      addIssue(
        "PATH_TOO_LONG",
        `전체 경로 길이(${pathLength}자)가 최대 ${policy.maxPathLength}자를 초과해 파일명을 줄였습니다.`,
        {
          actualLength: pathLength,
          maxLength: policy.maxPathLength,
          maxFilenameLength: filenameLimitForDir(outputDir, policy),
        },
      );
    }

    // 7) 길이 제한에 맞춘 초기 후보
    const initialFit = fitFilename({
      stem,
      extension,
      suffix: "",
      outputDir,
      policy,
    });
    let chosenFilename = initialFit.filename;
    let chosenPathRaw = joinPath(outputDir, chosenFilename);

    // 8) 기존 파일과의 충돌 검사
    let needsSuffix = false;
    const existingMatch = findMatch(existingOccupied, chosenPathRaw, policy);
    if (existingMatch) {
      if (existingMatch.type === "exact") {
        if (policy.allowOverwrite) {
          addIssue(
            "EXISTING_FILE_OVERWRITE_ALLOWED",
            describeMatchMessage(
              existingMatch,
              "EXISTING_FILE_OVERWRITE_ALLOWED",
              "existing",
            ),
            makeMatchExtra(existingMatch, "existing"),
          );
        } else {
          addIssue(
            "EXISTING_FILE_OVERWRITE",
            describeMatchMessage(
              existingMatch,
              "EXISTING_FILE_OVERWRITE",
              "existing",
            ),
            makeMatchExtra(existingMatch, "existing"),
          );
          needsSuffix = true;
        }
      } else if (existingMatch.type === "unicode") {
        addIssue(
          "UNICODE_NORMALIZATION_COLLISION",
          describeMatchMessage(
            existingMatch,
            "UNICODE_NORMALIZATION_COLLISION",
            "existing",
          ),
          makeMatchExtra(existingMatch, "existing"),
        );
        needsSuffix = true;
      } else {
        addIssue(
          "CASE_INSENSITIVE_COLLISION",
          describeMatchMessage(
            existingMatch,
            "CASE_INSENSITIVE_COLLISION",
            "existing",
          ),
          makeMatchExtra(existingMatch, "existing"),
        );
        needsSuffix = true;
      }
    }

    // 9) 같은 배치의 이전 작업 제안 경로와 충돌 검사
    const priorMatch = findMatch(priorOccupied, chosenPathRaw, policy);
    if (priorMatch) {
      const code =
        priorMatch.type === "exact"
          ? "DUPLICATE_OUTPUT_PATH"
          : priorMatch.type === "unicode"
            ? "UNICODE_NORMALIZATION_COLLISION"
            : "CASE_INSENSITIVE_COLLISION";
      addIssue(
        code,
        describeMatchMessage(priorMatch, code, "job"),
        makeMatchExtra(priorMatch, "job"),
      );
      needsSuffix = true;
    }

    // 10) 결정적 접미사로 안전한 대체 파일명 탐색
    if (needsSuffix) {
      let resolved = false;
      const separator = policy.suffix.separator;
      const maxAttempts = policy.suffix.maxAttempts;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const number = policy.suffix.start + attempt;
        const suffixText = `${separator}${number}`;
        const fit = fitFilename({
          stem,
          extension,
          suffix: suffixText,
          outputDir,
          policy,
        });
        const candidateFilename = fit.filename;
        const candidatePathRaw = joinPath(outputDir, candidateFilename);
        const collidesExisting = findMatch(
          existingOccupied,
          candidatePathRaw,
          policy,
        );
        const collidesPrior = findMatch(priorOccupied, candidatePathRaw, policy);
        if (!collidesExisting && !collidesPrior) {
          chosenFilename = candidateFilename;
          chosenPathRaw = candidatePathRaw;
          resolved = true;
          addIssue(
            "SUFFIX_APPLIED",
            `충돌을 피하기 위해 접미사 "${suffixText}"를 적용해 "${candidateFilename}"(으)로 제안합니다.`,
            { suffix: suffixText },
          );
          break;
        }
      }
      if (!resolved) {
        addIssue(
          "COLLISION_UNRESOLVED",
          `최대 ${maxAttempts}회 시도 후에도 고유한 파일명을 찾지 못해 "${chosenFilename}"(을) 그대로 제안합니다.`,
          { attempts: maxAttempts },
        );
      }
    }

    // 11) 최종 제안 경로는 정책 정규화 형식(NFC 기본)으로 출력
    const finalFilename = chosenFilename.normalize(policy.unicodeNormalization);
    const proposedPath = joinPath(outputDir, finalFilename);

    // 이후 작업은 정규화 전 비교용 원문과 동일한 키로 점유 처리
    addOccupied(priorOccupied, chosenPathRaw, policy, {
      kind: "job",
      jobId,
      index,
    });

    const status = issues.some((issue) => issue.severity === "error")
      ? "error"
      : issues.some((issue) => issue.severity === "warning")
        ? "warning"
        : "pass";
    const resolved = !issues.some(
      (issue) => issue.code === "COLLISION_UNRESOLVED",
    );

    results.push({
      jobId,
      projectName: sourceJob.projectName ?? "",
      segmentName: sourceJob.segmentName ?? "",
      preset,
      outputDir,
      requestedFilename: rawRequested,
      proposedFilename: finalFilename,
      requestedPath,
      proposedPath,
      status,
      statusLabel: STATUS_LABEL[status],
      resolved,
      issues,
    });
  });

  const summary = {
    total: results.length,
    pass: results.filter((job) => job.status === "pass").length,
    warning: results.filter((job) => job.status === "warning").length,
    error: results.filter((job) => job.status === "error").length,
  };
  const issueCounts = {
    error: results.reduce(
      (count, job) =>
        count + job.issues.filter((issue) => issue.severity === "error").length,
      0,
    ),
    warning: results.reduce(
      (count, job) =>
        count +
        job.issues.filter((issue) => issue.severity === "warning").length,
      0,
    ),
  };

  return { summary, issueCounts, jobs: results };
}

function mdCell(value) {
  return String(value)
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function mdCode(value) {
  const text = String(value).replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
  if (!text.includes("`")) return `\`${text}\``;
  return `\`\` ${text} \`\``;
}

/**
 * 검사 결과를 한국어 마크다운 요약으로 변환한다.
 */
export function formatMarkdown(result) {
  const { summary, issueCounts, jobs } = result;
  const lines = [];
  lines.push("# 몬타컷 렌더 출력 파일명 검사 결과", "");
  lines.push("## 요약", "");
  lines.push(`- 전체 작업: ${summary.total}건`);
  lines.push(`- 통과: ${summary.pass}건`);
  lines.push(`- 경고: ${summary.warning}건`);
  lines.push(`- 오류: ${summary.error}건`);
  lines.push(
    `- 사유 수: 오류 ${issueCounts.error}건, 경고 ${issueCounts.warning}건`,
  );
  lines.push("");
  lines.push("## 작업별 제안 경로", "");
  lines.push("| 작업 ID | 상태 | 요청 경로 | 제안 경로 | 사유 코드 |");
  lines.push("|---|---|---|---|---|");
  for (const job of jobs) {
    const codes =
      job.issues.length > 0
        ? [...new Set(job.issues.map((issue) => issue.code))].join(", ")
        : "-";
    lines.push(
      `| ${mdCell(job.jobId)} | ${STATUS_LABEL[job.status]} | ${mdCode(job.requestedPath)} | ${mdCode(job.proposedPath)} | ${mdCell(codes)} |`,
    );
  }
  lines.push("");
  lines.push("## 작업별 상세 사유", "");
  for (const job of jobs) {
    lines.push(`### ${job.jobId} — ${STATUS_LABEL[job.status]}`, "");
    lines.push(`- 요청 경로: ${mdCode(job.requestedPath)}`);
    lines.push(`- 제안 경로: ${mdCode(job.proposedPath)}`);
    if (job.issues.length === 0) {
      lines.push("- 사유: 없음 (통과)");
    } else {
      for (const issue of job.issues) {
        const related = issue.relatedJobId
          ? ` (관련 작업: ${mdCell(issue.relatedJobId)})`
          : issue.relatedPath
            ? ` (관련 경로: ${mdCode(issue.relatedPath)})`
            : "";
        lines.push(
          `- [${SEVERITY_LABEL[issue.severity]}] ${issue.label} (\`${issue.code}\`): ${mdCell(issue.message)}${related}`,
        );
      }
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}

/**
 * 검사 결과를 안정적인 JSON 문자열로 변환한다.
 */
export function formatJson(result) {
  return JSON.stringify(result, null, 2);
}
