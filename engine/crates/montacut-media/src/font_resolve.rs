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

pub const ENV_SUBTITLE_FONT_PATH: &str = "MONTACUT_SUBTITLE_FONT_PATH";
pub const ENV_FONT_DIR: &str = "MONTACUT_FONT_DIR";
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
    if is_wedding_serif(family) {
        return wedding_font_candidates(family)
            .into_iter()
            .find_map(|path| {
                path.is_file()
                    .then(|| font_from_file(path.to_string_lossy().as_ref(), target_os))
                    .flatten()
                    .map(|mut f| {
                        f.font_id = canonical_wedding_family(family).to_string();
                        f
                    })
            });
    }
    let (_, path) = FONT_FAMILY_FILES.iter().find(|(name, _)| *name == family)?;
    if !Path::new(path).is_file() {
        return None;
    }
    let mut font = font_from_file(path, target_os)?;
    font.font_id = family.to_string();
    Some(font)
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

fn family_patterns(family: &str) -> &'static [&'static str] {
    if family.trim().eq_ignore_ascii_case("noto serif kr") {
        &["notoserifkr", "noto serif kr"]
    } else {
        &["cormorantgaramond", "cormorant garamond", "cormorant"]
    }
}

fn wedding_font_candidates(family: &str) -> Vec<PathBuf> {
    wedding_font_candidates_in_dirs(family, &wedding_font_search_roots())
}

fn wedding_font_search_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(dir) = std::env::var_os(ENV_FONT_DIR) {
        roots.push(PathBuf::from(dir));
    }
    if let Ok(exe) = std::env::current_exe() {
        roots.extend(exe.ancestors().map(|p| p.join("assets/fonts")));
    }
    if let Ok(cwd) = std::env::current_dir() {
        roots.extend(cwd.ancestors().map(|p| p.join("assets/fonts")));
    }
    if let Some(home) = std::env::var_os("HOME") {
        roots.push(PathBuf::from(home).join("Library/Fonts"));
    }
    roots.extend([
        PathBuf::from("/Library/Fonts"),
        PathBuf::from("/System/Library/Fonts/Supplemental"),
    ]);
    roots
}

fn wedding_font_candidates_in_dirs(family: &str, roots: &[PathBuf]) -> Vec<PathBuf> {
    let patterns = family_patterns(family);
    let mut found = Vec::new();
    for root in roots {
        if !root.is_dir() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if path.is_file()
                && [".ttf", ".otf", ".ttc"]
                    .iter()
                    .any(|ext| name.ends_with(ext))
                && patterns.iter().any(|p| name.contains(p))
            {
                found.push(path);
            }
        }
    }
    found
}

pub fn resolve_wedding_font_family(family: &str, target_os: &str) -> Result<ResolvedFont, String> {
    if !is_wedding_serif(family) {
        return resolve_font_family(family, target_os)
            .ok_or_else(|| format!("subtitle font not found: {family}"));
    }
    let roots = wedding_font_search_roots();
    let candidates = wedding_font_candidates_in_dirs(family, &roots);
    resolve_wedding_font_from_dirs(family, target_os, &candidates, &roots)
}

fn resolve_wedding_font_from_dirs(
    family: &str,
    target_os: &str,
    candidates: &[PathBuf],
    search_roots: &[PathBuf],
) -> Result<ResolvedFont, String> {
    candidates.iter().find_map(|path| {
        path.is_file().then(|| font_from_file(path.to_string_lossy().as_ref(), target_os)).flatten().map(|mut f| {
            f.font_id = canonical_wedding_family(family).to_string();
            f
        })
    }).ok_or_else(|| {
        let searched = search_roots.iter().map(|path| path.display().to_string()).collect::<Vec<_>>().join(", ");
        format!("required wedding serif font '{family}' was not found; searched: {searched}. Install the OFL font files NotoSerifKR-Medium.ttf or CormorantGaramond-Medium.ttf, or set MONTACUT_FONT_DIR.")
    })
}

#[cfg(test)]
mod wedding_font_tests {
    use super::*;

    #[test]
    fn missing_wedding_font_reports_family_and_install_locations() {
        let family = "Cormorant Garamond";
        let temp = std::env::temp_dir().join(format!("montacut-no-font-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp);
        std::fs::create_dir_all(&temp).unwrap();
        let candidates = wedding_font_candidates_in_dirs(family, std::slice::from_ref(&temp));
        let message = resolve_wedding_font_from_dirs(
            family,
            "macos",
            &candidates,
            std::slice::from_ref(&temp),
        )
        .unwrap_err();
        assert!(message.contains(family));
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
