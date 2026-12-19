// Platform boundary (2026-12-18 principle): development baseline is macOS (darwin).
// All platform-dependent path/key behavior lives in this single file.
// Windows/Linux builds and tests are intentionally out of scope.

export const STEM_EXPORT_PLATFORM = Object.freeze({
  target: "darwin",
  pathStyle: "posix",
  pathSeparator: "/",
  buildTargets: Object.freeze(["darwin"]),
  windowsLinuxBuildTest: false,
  caseInsensitiveDefault: true,
  unicodeForm: "NFC",
});

export const STEM_EXPORT_PATH_STYLES = Object.freeze({
  POSIX: "posix",
  WIN32: "win32",
});

// macOS-only parts are listed here so the UI/info panel can display them verbatim.
export const STEM_EXPORT_MAC_ONLY = Object.freeze([
  "파일명 충돌 비교: macOS APFS/HFS+ 기본 대소문자 비구분 + NFC 정규화 (caseSensitive 옵션으로 해제 가능)",
  "기본 출력 경로: ~/Movies/MontaCut/Stems (macOS 홈 기준, 문서에서는 ~ 표기)",
  "경로 구분자: POSIX \"/\" (외부 볼륨은 /Volumes/<name> 표기)",
  "빌드·테스트 대상: darwin 단일 (Windows/Linux 빌드·테스트는 범위 밖)",
]);

function normalizePosix(input) {
  const source = String(input).trim().replace(/\\/g, "/");
  if (source === "") return "";
  const isAbsolute = source.startsWith("/");
  const parts = source.split("/");
  const out = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") {
        out.pop();
      } else if (!isAbsolute) {
        out.push("..");
      }
    } else {
      out.push(part);
    }
  }
  const joined = out.join("/");
  if (isAbsolute) return `/${joined}`;
  return joined === "" ? "." : joined;
}

function normalizeWin32(input) {
  let source = String(input).trim().replace(/\\/g, "/");
  if (source === "") return "";
  let drive = "";
  const match = /^([A-Za-z]:)(?:\/|$)/.exec(source);
  if (match) {
    drive = match[1].toUpperCase();
    source = source.slice(match[1].length);
    if (!source.startsWith("/")) source = `/${source}`;
  }
  const isAbsolute = source.startsWith("/");
  const parts = source.split("/");
  const out = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else if (!isAbsolute) out.push("..");
    } else {
      out.push(part);
    }
  }
  const joined = out.join("/");
  if (drive) return joined === "" ? `${drive}/` : `${drive}/${joined}`;
  if (isAbsolute) return `/${joined}`;
  return joined === "" ? "." : joined;
}

export function createStemExportPathAdapter(pathStyle = STEM_EXPORT_PATH_STYLES.POSIX) {
  if (pathStyle !== STEM_EXPORT_PATH_STYLES.POSIX && pathStyle !== STEM_EXPORT_PATH_STYLES.WIN32) {
    throw new RangeError(`unsupported pathStyle: ${String(pathStyle)}`);
  }
  const separator = "/";
  const normalize = pathStyle === STEM_EXPORT_PATH_STYLES.WIN32 ? normalizeWin32 : normalizePosix;
  return Object.freeze({
    style: pathStyle,
    separator,
    normalize,
    join(dir, filename) {
      const normalizedDir = normalize(dir);
      const normalizedName = String(filename).replace(/\\/g, "/").replace(/^\/+/, "");
      if (normalizedDir === "" || normalizedDir === ".") return normalizedName;
      if (normalizedDir === "/") return `/${normalizedName}`;
      return `${normalizedDir}/${normalizedName}`;
    },
    basename(path) {
      const normalized = normalize(path);
      const index = normalized.lastIndexOf("/");
      return index === -1 ? normalized : normalized.slice(index + 1);
    },
  });
}

export function normalizeStemExportPath(path, options = {}) {
  if (typeof path !== "string") {
    throw new TypeError("path must be a string");
  }
  const style = options.pathStyle ?? STEM_EXPORT_PLATFORM.pathStyle;
  return createStemExportPathAdapter(style).normalize(path);
}

export function getStemExportPlatformInfo() {
  return Object.freeze({
    ...STEM_EXPORT_PLATFORM,
    macOnly: STEM_EXPORT_MAC_ONLY,
  });
}
