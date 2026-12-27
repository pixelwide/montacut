//! Standard Adobe `.cube` LUT parsing, project asset-hash locking, preview
//! pixel application, and deterministic FFmpeg filter materialization.
//!
//! The Node module `src/modules/lut-cube.mjs` implements the same grammar and
//! interpolation so UI/API/MCP/recipe callers and the Rust preview/render path
//! agree on dimensions, domain, strength, and pixel output.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

pub const LUT_EMPTY_FILE: &str = "LUT_EMPTY_FILE";
pub const LUT_INVALID_ENCODING: &str = "LUT_INVALID_ENCODING";
pub const LUT_MISSING_SIZE: &str = "LUT_MISSING_SIZE";
pub const LUT_AMBIGUOUS_DIMENSION: &str = "LUT_AMBIGUOUS_DIMENSION";
pub const LUT_INVALID_SIZE: &str = "LUT_INVALID_SIZE";
pub const LUT_INVALID_DOMAIN: &str = "LUT_INVALID_DOMAIN";
pub const LUT_INVALID_HEADER: &str = "LUT_INVALID_HEADER";
pub const LUT_INVALID_DATA: &str = "LUT_INVALID_DATA";
pub const LUT_ENTRY_COUNT_MISMATCH: &str = "LUT_ENTRY_COUNT_MISMATCH";
pub const LUT_LOCK_HASH_MISMATCH: &str = "LUT_LOCK_HASH_MISMATCH";
pub const LUT_INVALID_STRENGTH: &str = "LUT_INVALID_STRENGTH";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LutCubeError {
    pub code: String,
    pub message: String,
    #[serde(default)]
    pub details: Value,
}

impl LutCubeError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
            details: Value::Null,
        }
    }

    pub fn with_details(code: &str, message: impl Into<String>, details: Value) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
            details,
        }
    }
}

impl fmt::Display for LutCubeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for LutCubeError {}

#[derive(Debug, Clone, PartialEq)]
pub struct LutCube {
    pub dimension: u8, // 1 or 3
    pub size: usize,
    pub title: String,
    pub domain_min: [f64; 3],
    pub domain_max: [f64; 3],
    pub data: Vec<[f64; 3]>,
}

fn parse_number(token: &str, line_no: usize, field: &str) -> Result<f64, LutCubeError> {
    if token.is_empty() {
        return Err(LutCubeError::with_details(
            LUT_INVALID_DATA,
            format!("Empty number on line {line_no}"),
            serde_json::json!({"line": line_no, "field": field}),
        ));
    }
    let value = token.parse::<f64>().map_err(|_| {
        LutCubeError::with_details(
            LUT_INVALID_DATA,
            format!("Invalid number \"{token}\" on line {line_no}"),
            serde_json::json!({"line": line_no, "field": field, "token": token}),
        )
    })?;
    if !value.is_finite() {
        return Err(LutCubeError::with_details(
            LUT_INVALID_DATA,
            format!("Non-finite number \"{token}\" on line {line_no}"),
            serde_json::json!({"line": line_no, "field": field, "token": token}),
        ));
    }
    Ok(value)
}

fn split_keyword<'a>(line: &'a str, keyword: &str) -> Option<&'a str> {
    if line.len() < keyword.len() {
        return None;
    }
    let head = &line[..keyword.len()];
    if !head.eq_ignore_ascii_case(keyword) {
        return None;
    }
    let rest = &line[keyword.len()..];
    if rest.is_empty() {
        return Some(rest);
    }
    let first = rest.chars().next()?;
    if first.is_whitespace() {
        Some(rest.trim_start())
    } else {
        None
    }
}

pub fn parse_cube(text: &str) -> Result<LutCube, LutCubeError> {
    if text.trim().is_empty() {
        return Err(LutCubeError::new(LUT_EMPTY_FILE, "LUT file is empty"));
    }
    let body = text.strip_prefix('\u{feff}').unwrap_or(text);
    let normalized = body.replace("\r\n", "\n").replace('\r', "\n");
    let mut dimension: u8 = 0;
    let mut size: usize = 0;
    let mut title = String::new();
    let mut domain_min = [0.0_f64; 3];
    let mut domain_max = [1.0_f64; 3];
    let mut saw_data = false;
    let mut data: Vec<[f64; 3]> = Vec::new();

    for (idx, raw_line) in normalized.split('\n').enumerate() {
        let line_no = idx + 1;
        let mut line = raw_line.trim_end_matches('\r').trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(hash_at) = line.find('#') {
            line = line[..hash_at].trim();
            if line.is_empty() {
                continue;
            }
        }
        if let Some(rest) = split_keyword(line, "TITLE") {
            if saw_data {
                return Err(LutCubeError::with_details(
                    LUT_INVALID_HEADER,
                    format!("TITLE after LUT data on line {line_no}"),
                    serde_json::json!({"line": line_no}),
                ));
            }
            let raw = rest.trim();
            title = if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
                raw[1..raw.len() - 1].to_string()
            } else {
                raw.to_string()
            };
            continue;
        }
        if let Some(rest) = split_keyword(line, "LUT_1D_SIZE") {
            if saw_data {
                return Err(LutCubeError::with_details(
                    LUT_INVALID_HEADER,
                    format!("LUT size header after data on line {line_no}"),
                    serde_json::json!({"line": line_no}),
                ));
            }
            if dimension != 0 && dimension != 1 {
                return Err(LutCubeError::with_details(
                    LUT_AMBIGUOUS_DIMENSION,
                    "LUT declares both 1D and 3D sizes",
                    serde_json::json!({"line": line_no}),
                ));
            }
            let raw_size = rest.trim();
            if raw_size.is_empty() || !raw_size.bytes().all(|b| b.is_ascii_digit()) {
                return Err(LutCubeError::with_details(
                    LUT_INVALID_SIZE,
                    format!("Invalid LUT size \"{raw_size}\" on line {line_no}"),
                    serde_json::json!({"line": line_no}),
                ));
            }
            let parsed = raw_size.parse::<usize>().map_err(|_| {
                LutCubeError::with_details(
                    LUT_INVALID_SIZE,
                    format!("Invalid LUT size \"{raw_size}\" on line {line_no}"),
                    serde_json::json!({"line": line_no}),
                )
            })?;
            if dimension == 1 && size != 0 && size != parsed {
                return Err(LutCubeError::with_details(
                    LUT_INVALID_SIZE,
                    "Conflicting duplicate LUT size headers",
                    serde_json::json!({"line": line_no}),
                ));
            }
            dimension = 1;
            size = parsed;
            continue;
        }
        if let Some(rest) = split_keyword(line, "LUT_3D_SIZE") {
            if saw_data {
                return Err(LutCubeError::with_details(
                    LUT_INVALID_HEADER,
                    format!("LUT size header after data on line {line_no}"),
                    serde_json::json!({"line": line_no}),
                ));
            }
            if dimension != 0 && dimension != 3 {
                return Err(LutCubeError::with_details(
                    LUT_AMBIGUOUS_DIMENSION,
                    "LUT declares both 1D and 3D sizes",
                    serde_json::json!({"line": line_no}),
                ));
            }
            let raw_size = rest.trim();
            if raw_size.is_empty() || !raw_size.bytes().all(|b| b.is_ascii_digit()) {
                return Err(LutCubeError::with_details(
                    LUT_INVALID_SIZE,
                    format!("Invalid LUT size \"{raw_size}\" on line {line_no}"),
                    serde_json::json!({"line": line_no}),
                ));
            }
            let parsed = raw_size.parse::<usize>().map_err(|_| {
                LutCubeError::with_details(
                    LUT_INVALID_SIZE,
                    format!("Invalid LUT size \"{raw_size}\" on line {line_no}"),
                    serde_json::json!({"line": line_no}),
                )
            })?;
            if dimension == 3 && size != 0 && size != parsed {
                return Err(LutCubeError::with_details(
                    LUT_INVALID_SIZE,
                    "Conflicting duplicate LUT size headers",
                    serde_json::json!({"line": line_no}),
                ));
            }
            dimension = 3;
            size = parsed;
            continue;
        }
        if let Some(rest) = split_keyword(line, "DOMAIN_MIN").or_else(|| split_keyword(line, "DOMAIN_MAX")) {
            let is_min = split_keyword(line, "DOMAIN_MIN").is_some();
            if saw_data {
                return Err(LutCubeError::with_details(
                    LUT_INVALID_HEADER,
                    format!("Domain header after data on line {line_no}"),
                    serde_json::json!({"line": line_no}),
                ));
            }
            let tokens: Vec<&str> = rest.split_whitespace().collect();
            if tokens.len() != 3 {
                return Err(LutCubeError::with_details(
                    LUT_INVALID_DOMAIN,
                    format!("Domain needs 3 values on line {line_no}"),
                    serde_json::json!({"line": line_no}),
                ));
            }
            let vals = [
                parse_number(tokens[0], line_no, "DOMAIN")?,
                parse_number(tokens[1], line_no, "DOMAIN")?,
                parse_number(tokens[2], line_no, "DOMAIN")?,
            ];
            if is_min {
                domain_min = vals;
            } else {
                domain_max = vals;
            }
            continue;
        }
        let first = line.chars().next().unwrap_or(' ');
        if first.is_ascii_alphabetic() || first == '_' {
            return Err(LutCubeError::with_details(
                LUT_INVALID_HEADER,
                format!("Unknown LUT header \"{line}\" on line {line_no}"),
                serde_json::json!({"line": line_no}),
            ));
        }
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() != 3 {
            return Err(LutCubeError::with_details(
                LUT_INVALID_DATA,
                format!("LUT data row must contain 3 values on line {line_no}"),
                serde_json::json!({"line": line_no, "tokens": tokens.len()}),
            ));
        }
        data.push([
            parse_number(tokens[0], line_no, "DATA")?,
            parse_number(tokens[1], line_no, "DATA")?,
            parse_number(tokens[2], line_no, "DATA")?,
        ]);
        saw_data = true;
    }

    if dimension == 0 || size == 0 {
        return Err(LutCubeError::new(
            LUT_MISSING_SIZE,
            "LUT size header (LUT_1D_SIZE or LUT_3D_SIZE) is required",
        ));
    }
    if dimension == 3 && !(2..=256).contains(&size) {
        return Err(LutCubeError::with_details(
            LUT_INVALID_SIZE,
            format!("3D LUT size must be between 2 and 256 (got {size})"),
            serde_json::json!({"size": size}),
        ));
    }
    if dimension == 1 && !(2..=65536).contains(&size) {
        return Err(LutCubeError::with_details(
            LUT_INVALID_SIZE,
            format!("1D LUT size must be between 2 and 65536 (got {size})"),
            serde_json::json!({"size": size}),
        ));
    }
    for c in 0..3 {
        if !(domain_max[c] > domain_min[c]) {
            return Err(LutCubeError::with_details(
                LUT_INVALID_DOMAIN,
                format!("DOMAIN_MAX must be greater than DOMAIN_MIN for channel {c}"),
                serde_json::json!({"channel": c, "domainMin": domain_min, "domainMax": domain_max}),
            ));
        }
    }
    let expected = if dimension == 3 {
        size.saturating_mul(size).saturating_mul(size)
    } else {
        size
    };
    if data.len() != expected {
        return Err(LutCubeError::with_details(
            LUT_ENTRY_COUNT_MISMATCH,
            format!("LUT expected {expected} entries but found {}", data.len()),
            serde_json::json!({"dimension": dimension, "size": size, "expectedEntries": expected, "actualEntries": data.len()}),
        ));
    }
    Ok(LutCube {
        dimension,
        size,
        title,
        domain_min,
        domain_max,
        data,
    })
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn param_string(params: &BTreeMap<String, Value>, keys: &[&str]) -> Option<String> {
    for key in keys {
        if let Some(Value::String(s)) = params.get(*key) {
            return Some(s.clone());
        }
    }
    None
}

fn param_f64_any(params: &BTreeMap<String, Value>, keys: &[&str]) -> Option<f64> {
    for key in keys {
        if let Some(value) = params.get(*key) {
            if let Some(n) = value.as_f64() {
                return Some(n);
            }
            if let Some(s) = value.as_str() {
                if let Ok(n) = s.trim().parse::<f64>() {
                    return Some(n);
                }
            }
        }
    }
    None
}

pub fn lut_strength_from_params(params: &BTreeMap<String, Value>) -> f64 {
    param_f64_any(params, &["strength", "mix"])
        .filter(|v| v.is_finite())
        .unwrap_or(1.0)
        .clamp(0.0, 1.0)
}

pub fn lut_hash_from_params(params: &BTreeMap<String, Value>) -> String {
    param_string(params, &["hash", "lutHash", "sha256"])
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase()
}

pub fn lut_cube_text_from_params(params: &BTreeMap<String, Value>) -> Option<String> {
    param_string(params, &["cube", "lutCube", "data"])
}

pub fn lut_file_from_params(params: &BTreeMap<String, Value>) -> String {
    param_string(params, &["file", "lut", "path"])
        .unwrap_or_default()
        .trim()
        .to_string()
}

#[derive(Debug, Clone)]
pub struct LockedLut {
    pub hash: String,
    pub cube: Arc<LutCube>,
}

fn cube_cache() -> &'static Mutex<HashMap<String, Arc<LutCube>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Arc<LutCube>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn parse_cube_cached(hash: &str, text: &str) -> Result<Arc<LutCube>, LutCubeError> {
    if let Ok(cache) = cube_cache().lock() {
        if let Some(found) = cache.get(hash) {
            return Ok(Arc::clone(found));
        }
    }
    let parsed = Arc::new(parse_cube(text)?);
    if let Ok(mut cache) = cube_cache().lock() {
        if cache.len() > 64 {
            cache.clear();
        }
        cache.insert(hash.to_string(), Arc::clone(&parsed));
    }
    Ok(parsed)
}

/// Returns locked cube from `params.cube` + `params.hash` and verifies the
/// SHA-256 asset hash. `Ok(None)` means this is a legacy unlocked file layer.
pub fn locked_lut_from_params(
    params: &BTreeMap<String, Value>,
) -> Result<Option<LockedLut>, LutCubeError> {
    let cube_text = lut_cube_text_from_params(params);
    let hash = lut_hash_from_params(params);
    match (cube_text, hash.is_empty()) {
        (None, true) => Ok(None),
        (None, false) => Err(LutCubeError::new(
            LUT_LOCK_HASH_MISMATCH,
            "Locked LUT params are missing cube data",
        )),
        (Some(_text), true) => Err(LutCubeError::new(
            LUT_LOCK_HASH_MISMATCH,
            "Locked LUT params are missing asset hash",
        )),
        (Some(text), false) => {
            let actual = sha256_hex(text.as_bytes());
            if actual != hash {
                return Err(LutCubeError::with_details(
                    LUT_LOCK_HASH_MISMATCH,
                    format!("Locked LUT hash mismatch (expected {hash}, got {actual})"),
                    serde_json::json!({"expected": hash, "actual": actual}),
                ));
            }
            let cube = parse_cube_cached(&hash, &text)?;
            Ok(Some(LockedLut { hash, cube }))
        }
    }
}

fn clamp01(v: f64) -> f64 {
    if v < 0.0 {
        0.0
    } else if v > 1.0 {
        1.0
    } else {
        v
    }
}

fn sample_1d(cube: &LutCube, t: f64, channel: usize) -> f64 {
    let pos = t * (cube.size - 1) as f64;
    let i0 = pos.floor() as usize;
    let i1 = (i0 + 1).min(cube.size - 1);
    let f = pos - i0 as f64;
    let v0 = cube.data[i0][channel];
    let v1 = cube.data[i1][channel];
    v0 + (v1 - v0) * f
}

fn sample_lut(cube: &LutCube, r: f64, g: f64, b: f64) -> [f64; 3] {
    let tr = clamp01((r - cube.domain_min[0]) / (cube.domain_max[0] - cube.domain_min[0]));
    let tg = clamp01((g - cube.domain_min[1]) / (cube.domain_max[1] - cube.domain_min[1]));
    let tb = clamp01((b - cube.domain_min[2]) / (cube.domain_max[2] - cube.domain_min[2]));
    if cube.dimension == 1 {
        return [
            sample_1d(cube, tr, 0),
            sample_1d(cube, tg, 1),
            sample_1d(cube, tb, 2),
        ];
    }
    let n = cube.size;
    let pr = tr * (n - 1) as f64;
    let pg = tg * (n - 1) as f64;
    let pb = tb * (n - 1) as f64;
    let r0 = (pr.floor() as usize).min(n - 1);
    let g0 = (pg.floor() as usize).min(n - 1);
    let b0 = (pb.floor() as usize).min(n - 1);
    let r1 = (r0 + 1).min(n - 1);
    let g1 = (g0 + 1).min(n - 1);
    let b1 = (b0 + 1).min(n - 1);
    let fr = pr - r0 as f64;
    let fg = pg - g0 as f64;
    let fb = pb - b0 as f64;
    let idx = |ri: usize, gi: usize, bi: usize| ri + gi * n + bi * n * n;
    let mut out = [0.0_f64; 3];
    for c in 0..3 {
        let c000 = cube.data[idx(r0, g0, b0)][c];
        let c100 = cube.data[idx(r1, g0, b0)][c];
        let c010 = cube.data[idx(r0, g1, b0)][c];
        let c110 = cube.data[idx(r1, g1, b0)][c];
        let c001 = cube.data[idx(r0, g0, b1)][c];
        let c101 = cube.data[idx(r1, g0, b1)][c];
        let c011 = cube.data[idx(r0, g1, b1)][c];
        let c111 = cube.data[idx(r1, g1, b1)][c];
        let c00 = c000 + (c100 - c000) * fr;
        let c10 = c010 + (c110 - c010) * fr;
        let c01 = c001 + (c101 - c001) * fr;
        let c11 = c011 + (c111 - c011) * fr;
        let c0 = c00 + (c10 - c00) * fg;
        let c1 = c01 + (c11 - c01) * fg;
        out[c] = c0 + (c1 - c0) * fb;
    }
    out
}

/// Apply a parsed LUT to RGB24 bytes with strength mixing in-place.
pub fn apply_lut_rgb(rgb: &mut [u8], cube: &LutCube, strength: f64) {
    let s = clamp01(strength);
    if s <= 0.0 {
        return;
    }
    for px in rgb.chunks_exact_mut(3) {
        let r = px[0] as f64 / 255.0;
        let g = px[1] as f64 / 255.0;
        let b = px[2] as f64 / 255.0;
        let mapped = sample_lut(cube, r, g, b);
        let nr = clamp01(r + (mapped[0] - r) * s);
        let ng = clamp01(g + (mapped[1] - g) * s);
        let nb = clamp01(b + (mapped[2] - b) * s);
        px[0] = (nr * 255.0).round().clamp(0.0, 255.0) as u8;
        px[1] = (ng * 255.0).round().clamp(0.0, 255.0) as u8;
        px[2] = (nb * 255.0).round().clamp(0.0, 255.0) as u8;
    }
}

fn apply_grayscale(rgb: &mut [u8]) {
    for px in rgb.chunks_exact_mut(3) {
        let l = (0.299 * px[0] as f64 + 0.587 * px[1] as f64 + 0.114 * px[2] as f64).round();
        let l = l.clamp(0.0, 255.0) as u8;
        px[0] = l;
        px[1] = l;
        px[2] = l;
    }
}

fn resolve_lut_file(file: &str, root: Option<&Path>) -> Option<PathBuf> {
    let direct = PathBuf::from(file);
    if direct.is_absolute() && direct.is_file() {
        return Some(direct);
    }
    if let Some(root) = root {
        let candidate = root.join(file);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if direct.is_file() {
        Some(direct)
    } else {
        None
    }
}

fn load_legacy_lut(
    file: &str,
    root: Option<&Path>,
) -> Result<Option<(String, LutCube)>, LutCubeError> {
    if file.is_empty() {
        return Ok(None);
    }
    let path = resolve_lut_file(file, root).ok_or_else(|| {
        LutCubeError::new(LUT_INVALID_ENCODING, format!("Cannot resolve LUT file {file}"))
    })?;
    let bytes = fs::read(&path).map_err(|e| {
        LutCubeError::new(LUT_INVALID_ENCODING, format!("Cannot read LUT file {}: {e}", path.display()))
    })?;
    let text = String::from_utf8(bytes).map_err(|_| {
        LutCubeError::new(LUT_INVALID_ENCODING, format!("LUT file {} is not valid UTF-8", path.display()))
    })?;
    let cube = parse_cube(&text)?;
    Ok(Some((text, cube)))
}

/// Apply LUT params (locked cube+hash, or legacy file path) to preview RGB.
pub fn apply_lut_params_to_rgb(
    rgb: &mut [u8],
    params: &BTreeMap<String, Value>,
    media_root: Option<&Path>,
) -> Result<(), LutCubeError> {
    let strength = lut_strength_from_params(params);
    if strength <= 0.0 {
        return Ok(());
    }
    let mode = param_string(params, &["mode"]).unwrap_or_else(|| "color".to_string());
    if mode.eq_ignore_ascii_case("bw") {
        apply_grayscale(rgb);
    }
    if let Some(locked) = locked_lut_from_params(params)? {
        apply_lut_rgb(rgb, &locked.cube, strength);
        return Ok(());
    }
    let file = lut_file_from_params(params);
    if file.is_empty() {
        return Ok(());
    }
    let Some((_text, cube)) = load_legacy_lut(&file, media_root)? else {
        return Ok(());
    };
    apply_lut_rgb(rgb, &cube, strength);
    Ok(())
}

/// Canonical cube text with strength mixing baked into table entries so
/// FFmpeg's trilinear/linear interpolation matches preview pixel math.
pub fn bake_cube_text(cube: &LutCube, strength: f64) -> String {
    let s = clamp01(strength);
    let mut out = String::new();
    out.push_str("TITLE \"Montacut locked LUT\"\n");
    if cube.dimension == 1 {
        out.push_str(&format!("LUT_1D_SIZE {}\n", cube.size));
    } else {
        out.push_str(&format!("LUT_3D_SIZE {}\n", cube.size));
    }
    out.push_str(&format!(
        "DOMAIN_MIN {:.8} {:.8} {:.8}\n",
        cube.domain_min[0], cube.domain_min[1], cube.domain_min[2]
    ));
    out.push_str(&format!(
        "DOMAIN_MAX {:.8} {:.8} {:.8}\n",
        cube.domain_max[0], cube.domain_max[1], cube.domain_max[2]
    ));
    let n = cube.size;
    for (i, entry) in cube.data.iter().enumerate() {
        let original = if cube.dimension == 3 {
            let r = i % n;
            let g = (i / n) % n;
            let b = i / (n * n);
            let t = |idx: usize| idx as f64 / (n - 1) as f64;
            [
                cube.domain_min[0] + t(r) * (cube.domain_max[0] - cube.domain_min[0]),
                cube.domain_min[1] + t(g) * (cube.domain_max[1] - cube.domain_min[1]),
                cube.domain_min[2] + t(b) * (cube.domain_max[2] - cube.domain_min[2]),
            ]
        } else {
            let t = i as f64 / (n - 1) as f64;
            [
                cube.domain_min[0] + t * (cube.domain_max[0] - cube.domain_min[0]),
                cube.domain_min[1] + t * (cube.domain_max[1] - cube.domain_min[1]),
                cube.domain_min[2] + t * (cube.domain_max[2] - cube.domain_min[2]),
            ]
        };
        let r = clamp01(original[0] + (entry[0] - original[0]) * s);
        let g = clamp01(original[1] + (entry[1] - original[1]) * s);
        let b = clamp01(original[2] + (entry[2] - original[2]) * s);
        out.push_str(&format!("{r:.8} {g:.8} {b:.8}\n"));
    }
    out
}

/// Deterministic content-addressed cache file for FFmpeg lut3d/lut1d.
pub fn materialize_cube(hash: &str, cube: &LutCube, strength: f64) -> Result<PathBuf, LutCubeError> {
    let s = clamp01(strength);
    let dir = std::env::temp_dir().join("montacut-lut");
    fs::create_dir_all(&dir).map_err(|e| {
        LutCubeError::new(LUT_INVALID_ENCODING, format!("Cannot create LUT cache dir {}: {e}", dir.display()))
    })?;
    let strength_key = format!("{:016x}", s.to_bits());
    let path = dir.join(format!("{hash}-s{strength_key}.cube"));
    if !path.is_file() {
        let body = bake_cube_text(cube, s);
        let tmp = dir.join(format!(
            ".{hash}-s{strength_key}.{}.tmp",
            std::process::id()
        ));
        fs::write(&tmp, body.as_bytes()).map_err(|e| {
            LutCubeError::new(LUT_INVALID_ENCODING, format!("Cannot write LUT cache {}: {e}", tmp.display()))
        })?;
        match fs::rename(&tmp, &path) {
            Ok(()) => {}
            Err(_) if path.is_file() => {
                let _ = fs::remove_file(&tmp);
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                return Err(LutCubeError::new(
                    LUT_INVALID_ENCODING,
                    format!("Cannot materialize LUT cache {}: {e}", path.display()),
                ));
            }
        }
    }
    Ok(path)
}

fn escape_filter_value(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' | '\'' | ':' | ',' | ';' | '[' | ']' | '=' | '%' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

/// Build FFmpeg filter fragment(s) for a LUT effect layer. Locked LUTs are
/// materialized from locked content (original file changes cannot affect output).
pub fn lut_filters_for_params(
    params: &BTreeMap<String, Value>,
    media_root: Option<&Path>,
) -> Result<Vec<String>, LutCubeError> {
    let strength = lut_strength_from_params(params);
    if strength <= 0.0 {
        return Ok(Vec::new());
    }
    let mode = param_string(params, &["mode"]).unwrap_or_else(|| "color".to_string());
    let mut out = Vec::new();
    if mode.eq_ignore_ascii_case("bw") {
        out.push("hue=s=0".to_string());
    }
    if let Some(locked) = locked_lut_from_params(params)? {
        let path = materialize_cube(&locked.hash, &locked.cube, strength)?;
        let escaped = escape_filter_value(&path.to_string_lossy());
        if locked.cube.dimension == 1 {
            out.push(format!("lut1d=file={escaped}:interp=linear"));
        } else {
            out.push(format!("lut3d=file={escaped}:interp=trilinear"));
        }
        return Ok(out);
    }
    let file = lut_file_from_params(params);
    if file.is_empty() {
        return Ok(out);
    }
    let Some((text, cube)) = load_legacy_lut(&file, media_root)? else {
        return Ok(out);
    };
    let filter_file = if strength < 0.999_999 {
        let hash = sha256_hex(text.as_bytes());
        materialize_cube(&hash, &cube, strength)?.to_string_lossy().into_owned()
    } else {
        file
    };
    let escaped = escape_filter_value(&filter_file);
    if cube.dimension == 1 {
        out.push(format!("lut1d=file={escaped}:interp=linear"));
    } else {
        out.push(format!("lut3d=file={escaped}:interp=trilinear"));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn identity_cube(size: usize) -> String {
        let mut s = format!("TITLE \"id\"\nLUT_3D_SIZE {size}\n");
        for b in 0..size {
            for g in 0..size {
                for r in 0..size {
                    let f = |v: usize| v as f64 / (size - 1) as f64;
                    s.push_str(&format!("{:.6} {:.6} {:.6}\n", f(r), f(g), f(b)));
                }
            }
        }
        s
    }

    #[test]
    fn parses_3d_and_1d_and_domain_and_rejects_bad_files() {
        let cube = parse_cube(&identity_cube(17)).unwrap();
        assert_eq!((cube.dimension, cube.size, cube.data.len()), (3, 17, 17 * 17 * 17));
        let one_d = "LUT_1D_SIZE 3\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n0 0 0\n0.5 0.25 0.75\n1 1 1\n";
        let c1 = parse_cube(one_d).unwrap();
        assert_eq!((c1.dimension, c1.size), (1, 3));
        let err = parse_cube("LUT_3D_SIZE 2\n0 0 0\n").unwrap_err();
        assert_eq!(err.code, LUT_ENTRY_COUNT_MISMATCH);
        let err = parse_cube("LUT_1D_SIZE 2\nLUT_3D_SIZE 2\n").unwrap_err();
        assert_eq!(err.code, LUT_AMBIGUOUS_DIMENSION);
        let err = parse_cube("LUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 0 1\n").unwrap_err();
        assert_eq!(err.code, LUT_INVALID_DOMAIN);
    }

    #[test]
    fn locked_hash_verify_and_preview_matches_baked_cube() {
        let text = "TITLE \"swap\"\nLUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1\n";
        let hash = sha256_hex(text.as_bytes());
        let params = BTreeMap::from([
            ("hash".to_string(), Value::String(hash.clone())),
            ("cube".to_string(), Value::String(text.to_string())),
            ("strength".to_string(), Value::String("0.5".to_string())),
        ]);
        let locked = locked_lut_from_params(&params).unwrap().unwrap();
        let mut rgb = vec![255, 128, 0];
        apply_lut_params_to_rgb(&mut rgb, &params, None).unwrap();
        // 0.5 mix of (1, 0.502, 0) with swapped LUT (0, 0.502, 1)
        assert_eq!(rgb, vec![128, 128, 128]);

        let baked = bake_cube_text(&locked.cube, 0.5);
        let baked_cube = parse_cube(&baked).unwrap();
        let mut from_baked = vec![255, 128, 0];
        apply_lut_rgb(&mut from_baked, &baked_cube, 1.0);
        assert_eq!(from_baked, rgb);

        let mut bad = params.clone();
        bad.insert("hash".into(), Value::String("0".repeat(64)));
        assert_eq!(locked_lut_from_params(&bad).unwrap_err().code, LUT_LOCK_HASH_MISMATCH);
    }

    #[test]
    fn materialized_cube_keeps_distinct_strengths_and_outputs() {
        let source = "LUT_1D_SIZE 2\n1 1 1\n0 0 0\n";
        let cube = parse_cube(source).unwrap();
        let hash = sha256_hex(source.as_bytes());

        let first = materialize_cube(&hash, &cube, 0.5).unwrap();
        let second = materialize_cube(&hash, &cube, 0.5004).unwrap();

        assert_ne!(first, second);
        assert!(
            fs::read_to_string(&first)
                .unwrap()
                .contains("0.50000000 0.50000000 0.50000000")
        );
        assert!(
            fs::read_to_string(&second)
                .unwrap()
                .contains("0.49960000 0.49960000 0.49960000")
        );
    }

    #[test]
    fn legacy_1d_lut_at_full_strength_uses_lut1d_filter() {
        let dir = std::env::temp_dir().join(format!("montacut-lut-1d-full-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("legacy.cube"), "LUT_1D_SIZE 2\n0 0 0\n1 1 1\n").unwrap();
        let params = BTreeMap::from([("file".into(), Value::String("legacy.cube".into()))]);
        let filters = lut_filters_for_params(&params, Some(&dir)).unwrap();
        assert_eq!(filters.len(), 1);
        assert!(filters[0].starts_with("lut1d=file=legacy.cube:"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn legacy_missing_and_corrupt_files_match_preview_and_output_errors() {
        let dir = std::env::temp_dir().join(format!("montacut-lut-errors-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("broken.cube"), "LUT_1D_SIZE 2\nnot a table\n").unwrap();
        for file in ["missing.cube", "broken.cube"] {
            let params = BTreeMap::from([("file".into(), Value::String(file.into()))]);
            let mut rgb = vec![16, 32, 64];
            let preview_error = apply_lut_params_to_rgb(&mut rgb, &params, Some(&dir)).unwrap_err();
            let output_error = lut_filters_for_params(&params, Some(&dir)).unwrap_err();
            assert_eq!(preview_error, output_error, "{file}");
        }
        let _ = fs::remove_dir_all(dir);
    }
}
