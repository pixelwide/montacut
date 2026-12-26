//! 3-OS Korean subtitle font resolution and bitmap-fallback failure accounting (U13-P2).
//!
//! Resolution order:
//! 1. `MONTACUT_SUBTITLE_FONT_PATH` when the path exists as a file.
//! 2. OS default Korean font candidate list.
//! 3. Built-in `montacut_fallback_5x7` bitmap font.
//!
//! On Windows/Linux, actual TTF pixel rasterization is intentionally left
//! `WIN_LINUX_SUBTITLE_RASTER_UNVERIFIED` until U13-H1 / ADR selection.

use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

pub const ENV_SUBTITLE_FONT_PATH: &str = "MONTACUT_SUBTITLE_FONT_PATH";
pub const ENV_FONT_DIR: &str = "MONTACUT_FONT_DIR";
pub const ENV_WEDDING_FONT_DIR: &str = "MONTACUT_WEDDING_FONT_DIR";
pub const BUNDLED_NOTO_SERIF_KR_FILE: &str = "NotoSerifKR-Medium.ttf";
pub const BUNDLED_CORMORANT_GARAMOND_FILE: &str = "CormorantGaramond-Medium.ttf";
pub const DEFAULT_MACOS_SUBTITLE_FONT_PATH: &str = "/System/Library/Fonts/AppleSDGothicNeo.ttc";
pub const DEFAULT_MACOS_SUBTITLE_FONT_ID: &str = "AppleSDGothicNeo";
pub const FALLBACK_BITMAP_FONT_ID: &str = "montacut_fallback_5x7";
pub const FALLBACK_BITMAP_FONT_SHA_SEED: &[u8] = b"montacut-fallback-bitmap-font-v1";
/// Windows/Linux TTF pixel rasterization is not yet implemented; status is explicit.
pub const WIN_LINUX_SUBTITLE_RASTER_UNVERIFIED: bool = true;

pub const MACOS_FONT_CANDIDATES: &[&str] = &[DEFAULT_MACOS_SUBTITLE_FONT_PATH];

/// Selectable text-clip font families (macOS system fonts with Korean coverage).
pub const FONT_FAMILY_FILES: &[(&str, &str)] = &[
    ("AppleSDGothicNeo", DEFAULT_MACOS_SUBTITLE_FONT_PATH),
    (
        "AppleMyungjo",
        "/System/Library/Fonts/Supplemental/AppleMyungjo.ttf",
    ),
    (
        "AppleGothic",
        "/System/Library/Fonts/Supplemental/AppleGothic.ttf",
    ),
    ("HelveticaNeue", "/System/Library/Fonts/HelveticaNeue.ttc"),
    (
        "ArialUnicodeMS",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    ),
];

/// Resolves a selectable font family to a concrete font file and hash.
pub fn resolve_font_family(family: &str, target_os: &str) -> Option<ResolvedFont> {
    let family = family.trim();
    if is_wedding_serif(family) {
        return resolve_wedding_font_family(family, target_os).ok();
    }
    let (_, path) = FONT_FAMILY_FILES.iter().find(|(name, _)| *name == family)?;
    if !Path::new(path).is_file() {
        return None;
    }
    let mut font = font_from_file(path, target_os)?;
    font.font_id = family.to_string();
    Some(font)
}

/// Resolves an explicitly requested font family without silently substituting
/// a different family. The legacy default family keeps its U13 bitmap
/// fallback contract; every other missing family fails with the family name
/// and searched locations.
pub fn resolve_font_family_required(
    family: &str,
    target_os: &str,
) -> Result<ResolvedFont, String> {
    let family = family.trim();
    if family.is_empty() {
        return Err("required subtitle font family is empty".into());
    }
    if is_wedding_serif(family) {
        return resolve_wedding_font_family(family, target_os);
    }
    if let Some(font) = resolve_font_family(family, target_os) {
        return Ok(font);
    }
    if family == DEFAULT_MACOS_SUBTITLE_FONT_ID {
        return Ok(resolve_subtitle_font());
    }
    let searched = FONT_FAMILY_FILES
        .iter()
        .filter(|(name, _)| *name == family)
        .map(|(_, path)| (*path).to_string())
        .collect::<Vec<_>>();
    if searched.is_empty() {
        let known = FONT_FAMILY_FILES
            .iter()
            .map(|(name, _)| *name)
            .collect::<Vec<_>>()
            .join(", ");
        Err(format!(
            "required subtitle font '{family}' is not available; known families: {known}"
        ))
    } else {
        Err(format!(
            "required subtitle font '{family}' was not found; searched: {}. Install the font or set MONTACUT_FONT_DIR.",
            searched.join(", ")
        ))
    }
}

pub fn is_wedding_serif(family: &str) -> bool {
    matches!(
        family.trim().to_ascii_lowercase().as_str(),
        "noto serif kr" | "cormorant garamond" | "cormorant"
    )
}

fn canonical_wedding_family(family: &str) -> &'static str {
    if family.trim().eq_ignore_ascii_case("noto serif kr") {
        "Noto Serif KR"
    } else {
        "Cormorant Garamond"
    }
}

fn wedding_font_file_name(family: &str) -> Option<&'static str> {
    let normalized = family.trim().to_ascii_lowercase();
    if normalized == "noto serif kr" {
        Some(BUNDLED_NOTO_SERIF_KR_FILE)
    } else if matches!(normalized.as_str(), "cormorant garamond" | "cormorant") {
        Some(BUNDLED_CORMORANT_GARAMOND_FILE)
    } else {
        None
    }
}

fn push_unique_root(roots: &mut Vec<PathBuf>, root: PathBuf) {
    if !roots.iter().any(|existing| existing == &root) {
        roots.push(root);
    }
}

fn push_app_font_roots(base: &Path, roots: &mut Vec<PathBuf>) {
    push_unique_root(roots, base.join("assets/fonts"));
    push_unique_root(roots, base.join("Resources/assets/fonts"));
}

fn bundled_wedding_font_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    // Prefer the bundled application roots so an external env override cannot
    // silently replace the bundled Noto Serif KR / Cormorant Garamond files.
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors().skip(1) {
            push_app_font_roots(ancestor, &mut roots);
        }
    }
    for env_name in [ENV_WEDDING_FONT_DIR, ENV_FONT_DIR] {
        if let Some(dir) = std::env::var_os(env_name) {
            let path = PathBuf::from(dir);
            let abs = path.canonicalize().unwrap_or(path);
            push_unique_root(&mut roots, abs);
        }
    }
    roots
}

fn wedding_font_candidates_in_dirs(family: &str, roots: &[PathBuf]) -> Vec<PathBuf> {
    let Some(file_name) = wedding_font_file_name(family) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for root in roots {
        let candidate = root.join(file_name);
        if candidate.is_file() {
            found.push(candidate);
        }
    }
    found
}

fn log_bound_font(font: &ResolvedFont) {
    static LOGGED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    let key = format!("{}|{}", font.font_id, font.font_path);
    if let Ok(mut logged) = LOGGED.get_or_init(|| Mutex::new(HashSet::new())).lock()
        && logged.insert(key)
    {
        eprintln!(
            "[montacut-font] bound font_id={} path={} sha256={} absolute={}",
            font.font_id,
            font.font_path,
            font.font_sha256,
            Path::new(&font.font_path).is_absolute()
        );
    }
}

pub fn resolve_wedding_font_family(family: &str, target_os: &str) -> Result<ResolvedFont, String> {
    if !is_wedding_serif(family) {
        return resolve_font_family_required(family, target_os);
    }
    let roots = bundled_wedding_font_roots();
    let candidates = wedding_font_candidates_in_dirs(family, &roots);
    resolve_wedding_font_from_dirs(family, target_os, &candidates, &roots)
}

/// Resolves both bundled wedding serif files by exact filename to absolute paths.
/// Any missing bundle file is a hard error (never a system sans fallback).
pub fn resolve_bundled_wedding_fonts() -> Result<Vec<ResolvedFont>, String> {
    let target_os = std::env::consts::OS;
    let mut fonts = Vec::with_capacity(2);
    for family in ["Noto Serif KR", "Cormorant Garamond"] {
        let font = resolve_wedding_font_family(family, target_os)?;
        if !Path::new(&font.font_path).is_absolute() {
            return Err(format!(
                "bundled wedding font '{family}' did not resolve to an absolute path: {}",
                font.font_path
            ));
        }
        log_bound_font(&font);
        fonts.push(font);
    }
    Ok(fonts)
}

fn resolve_wedding_font_from_dirs(
    family: &str,
    target_os: &str,
    candidates: &[PathBuf],
    search_roots: &[PathBuf],
) -> Result<ResolvedFont, String> {
    let file_name = wedding_font_file_name(family).unwrap_or("unknown");
    for path in candidates {
        if !path.is_file() {
            continue;
        }
        let absolute = path.canonicalize().map_err(|e| {
            format!(
                "failed to canonicalize bundled wedding font '{family}' at {}: {e}",
                path.display()
            )
        })?;
        if !absolute.is_absolute() {
            return Err(format!(
                "bundled wedding font '{family}' path is not absolute: {}",
                absolute.display()
            ));
        }
        if let Some(mut font) = font_from_file(absolute.to_string_lossy().as_ref(), target_os) {
            font.font_id = canonical_wedding_family(family).to_string();
            log_bound_font(&font);
            return Ok(font);
        }
    }
    let searched = search_roots
        .iter()
        .map(|path| path.join(file_name).display().to_string())
        .collect::<Vec<_>>()
        .join(", ");
    Err(format!(
        "required bundled wedding serif font '{family}' file '{file_name}' was not found in absolute bundle paths: {searched}. Bundle assets/fonts/{BUNDLED_NOTO_SERIF_KR_FILE} and assets/fonts/{BUNDLED_CORMORANT_GARAMOND_FILE} (OFL-1.1) or set MONTACUT_WEDDING_FONT_DIR to their absolute directory."
    ))
}

#[cfg(test)]
mod wedding_font_tests {
    use super::*;

    #[test]
    fn bundled_exact_serif_filenames_resolve_to_absolute_paths() {
        let noto = resolve_wedding_font_family("Noto Serif KR", "macos").unwrap();
        let cormorant = resolve_wedding_font_family("Cormorant Garamond", "macos").unwrap();
        assert_eq!(noto.font_id, "Noto Serif KR");
        assert_eq!(cormorant.font_id, "Cormorant Garamond");
        assert!(Path::new(&noto.font_path).is_absolute(), "{}", noto.font_path);
        assert!(Path::new(&cormorant.font_path).is_absolute(), "{}", cormorant.font_path);
        assert!(noto.font_path.ends_with(BUNDLED_NOTO_SERIF_KR_FILE), "{}", noto.font_path);
        assert!(cormorant.font_path.ends_with(BUNDLED_CORMORANT_GARAMOND_FILE), "{}", cormorant.font_path);
        let both = resolve_bundled_wedding_fonts().unwrap();
        assert_eq!(both.len(), 2);
        assert!(both.iter().all(|f| Path::new(&f.font_path).is_absolute()));
    }

    #[test]
    fn explicit_missing_family_is_error_not_silent_sans_fallback() {
        let err = resolve_font_family_required("Definitely Missing Font", "macos").unwrap_err();
        assert!(err.contains("Definitely Missing Font"));
        assert!(err.contains("known families"));
    }

    #[test]
    fn missing_wedding_font_reports_family_and_install_locations() {
        let family = "Cormorant Garamond";
        let temp = std::env::temp_dir().join(format!("montacut-no-font-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp);
        std::fs::create_dir_all(&temp).unwrap();
        let candidates = wedding_font_candidates_in_dirs(family, std::slice::from_ref(&temp));
        assert!(candidates.is_empty());
        let message = resolve_wedding_font_from_dirs(
            family,
            "macos",
            &candidates,
            std::slice::from_ref(&temp),
        )
        .unwrap_err();
        assert!(message.contains(family));
        assert!(message.contains(BUNDLED_CORMORANT_GARAMOND_FILE));
        assert!(message.contains(temp.to_str().unwrap()));
        let _ = std::fs::remove_dir_all(temp);
    }
}
pub const WINDOWS_FONT_CANDIDATES: &[&str] = &[
    r"C:\Windows\Fonts\malgun.ttf",
    r"C:\Windows\Fonts\malgunbd.ttf",
];
pub const LINUX_FONT_CANDIDATES: &[&str] = &[
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
];

/// OS default Korean font candidate paths in search priority order.
pub fn os_font_candidates(target_os: &str) -> &'static [&'static str] {
    match target_os {
        "macos" => MACOS_FONT_CANDIDATES,
        "windows" => WINDOWS_FONT_CANDIDATES,
        "linux" => LINUX_FONT_CANDIDATES,
        _ => &[],
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedFont {
    pub font_id: String,
    pub font_path: String,
    pub font_sha256: String,
    pub is_fallback_bitmap: bool,
    pub font_fallback_unverified: bool,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    let digest = h.finalize();
    let mut s = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut s, "{b:02x}");
    }
    s
}

fn file_stem_any(path: &str) -> &str {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    let stem = name.rsplit_once('.').map(|(s, _)| s).unwrap_or(name);
    if stem.is_empty() { path } else { stem }
}

fn font_id_for_path(path: &str, target_os: &str) -> String {
    if target_os == "macos" && path == DEFAULT_MACOS_SUBTITLE_FONT_PATH {
        return DEFAULT_MACOS_SUBTITLE_FONT_ID.to_string();
    }
    file_stem_any(path).to_string()
}

fn font_from_file(path: &str, target_os: &str) -> Option<ResolvedFont> {
    let bytes = std::fs::read(path).ok()?;
    Some(ResolvedFont {
        font_id: font_id_for_path(path, target_os),
        font_path: path.to_string(),
        font_sha256: sha256_hex(&bytes),
        is_fallback_bitmap: false,
        font_fallback_unverified: false,
    })
}

fn fallback_font(target_os: &str) -> ResolvedFont {
    ResolvedFont {
        font_id: FALLBACK_BITMAP_FONT_ID.to_string(),
        font_path: "builtin:fallback_5x7".to_string(),
        font_sha256: sha256_hex(FALLBACK_BITMAP_FONT_SHA_SEED),
        is_fallback_bitmap: true,
        font_fallback_unverified: target_os != "macos",
    }
}

/// Resolves a subtitle font using an explicit env override and candidate list.
pub fn resolve_font_with(
    env_override: Option<&str>,
    candidates: &[&str],
    target_os: &str,
) -> ResolvedFont {
    if let Some(raw) = env_override {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && Path::new(trimmed).is_file() {
            if let Some(font) = font_from_file(trimmed, target_os) {
                return font;
            }
        }
    }
    for candidate in candidates {
        if Path::new(candidate).is_file() {
            if let Some(font) = font_from_file(candidate, target_os) {
                return font;
            }
        }
    }
    fallback_font(target_os)
}

/// Resolves the current host's subtitle font with the frozen 3-OS search order.
pub fn resolve_subtitle_font() -> ResolvedFont {
    let env_override = std::env::var(ENV_SUBTITLE_FONT_PATH).ok();
    let target_os = std::env::consts::OS;
    resolve_font_with(
        env_override.as_deref(),
        os_font_candidates(target_os),
        target_os,
    )
}

/// Korean Hangul syllable range (AC00..D7A3).
pub fn is_hangul_syllable(ch: char) -> bool {
    ('\u{AC00}'..='\u{D7A3}').contains(&ch)
}

/// Characters that the built-in 5x7 ASCII bitmap fallback cannot represent.
///
/// Unique, non-whitespace, non-control non-ASCII characters are returned in
/// first-seen order, so Korean subtitle text fails closed with a non-zero
/// `missing_glyph_count` when only the bitmap fallback is available.
pub fn missing_glyphs_for_bitmap_fallback(text: &str) -> Vec<char> {
    let mut seen = HashSet::new();
    let mut missing = Vec::new();
    for ch in text.chars() {
        if ch.is_whitespace() || ch.is_control() || ch.is_ascii() {
            continue;
        }
        if seen.insert(ch) {
            missing.push(ch);
        }
    }
    missing
}
