//! OS-specific H.264 encoder profiles and FFmpeg capability probing (U13-P2).
//!
//! macOS keeps the existing `h264_videotoolbox` + `-allow_sw 0` behavior verbatim.
//! Windows/Linux select an explicitly available hardware encoder and fail closed with
//! [`MediaError::HwEncoderUnavailable`] instead of silently pretending to use hardware.

use crate::MediaError;
use serde::{Deserialize, Serialize};

/// H.264 encoder backend abstraction used by the deterministic render pipeline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CodecBackend {
    /// Software libx264 bit-exact path (current default SW fallback).
    SwLibx264BitExact,
    /// D10 alternative slot (LGPL-friendly OpenH264); inactive by default.
    SwOpenH264,
    /// macOS VideoToolbox hardware encoder (existing behavior).
    HwVideoToolbox,
    /// NVIDIA NVENC (`h264_nvenc`).
    HwNvenc,
    /// Intel Quick Sync (`h264_qsv`).
    HwQsv,
    /// AMD Advanced Media Framework (`h264_amf`).
    HwAmf,
    /// Linux VAAPI (`h264_vaapi`).
    HwVaapi,
    /// Windows Media Foundation (`h264_mf`).
    HwMediaFoundation,
}

impl CodecBackend {
    /// Every backend in stable display/scan order.
    pub const ALL: &'static [CodecBackend] = &[
        CodecBackend::SwLibx264BitExact,
        CodecBackend::SwOpenH264,
        CodecBackend::HwVideoToolbox,
        CodecBackend::HwNvenc,
        CodecBackend::HwQsv,
        CodecBackend::HwAmf,
        CodecBackend::HwVaapi,
        CodecBackend::HwMediaFoundation,
    ];

    /// FFmpeg encoder name for this backend.
    pub fn encoder_name(self) -> &'static str {
        match self {
            CodecBackend::SwLibx264BitExact => "libx264",
            CodecBackend::SwOpenH264 => "libopenh264",
            CodecBackend::HwVideoToolbox => "h264_videotoolbox",
            CodecBackend::HwNvenc => "h264_nvenc",
            CodecBackend::HwQsv => "h264_qsv",
            CodecBackend::HwAmf => "h264_amf",
            CodecBackend::HwVaapi => "h264_vaapi",
            CodecBackend::HwMediaFoundation => "h264_mf",
        }
    }

    /// Whether this backend uses a hardware encoder.
    pub fn is_hardware(self) -> bool {
        !matches!(
            self,
            CodecBackend::SwLibx264BitExact | CodecBackend::SwOpenH264
        )
    }

    /// FFmpeg codec selection arguments for this backend.
    ///
    /// For `HwVideoToolbox` this intentionally matches the legacy macOS args
    /// `["-c:v", "h264_videotoolbox", "-allow_sw", "0"]` byte-for-byte.
    pub fn ffmpeg_args(self) -> Vec<&'static str> {
        match self {
            CodecBackend::SwLibx264BitExact => vec!["-c:v", "libx264"],
            CodecBackend::SwOpenH264 => vec!["-c:v", "libopenh264"],
            CodecBackend::HwVideoToolbox => {
                vec!["-c:v", "h264_videotoolbox", "-allow_sw", "0"]
            }
            CodecBackend::HwNvenc => vec!["-c:v", "h264_nvenc"],
            CodecBackend::HwQsv => vec!["-c:v", "h264_qsv"],
            CodecBackend::HwAmf => vec!["-c:v", "h264_amf"],
            CodecBackend::HwVaapi => vec!["-c:v", "h264_vaapi"],
            CodecBackend::HwMediaFoundation => vec!["-c:v", "h264_mf"],
        }
    }

    /// Resolves a backend from an FFmpeg encoder name token.
    pub fn from_encoder_name(name: &str) -> Option<Self> {
        Self::ALL
            .iter()
            .copied()
            .find(|b| b.encoder_name() == name)
    }
}

/// OS-specific codec profile separating hardware candidates from the SW fallback.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CodecProfile {
    pub target_os: &'static str,
    pub hw_priority: &'static [CodecBackend],
    pub sw_fallback: CodecBackend,
    pub d10_alternative: Option<CodecBackend>,
}

const MACOS_HW_PRIORITY: &[CodecBackend] = &[CodecBackend::HwVideoToolbox];
const WINDOWS_HW_PRIORITY: &[CodecBackend] = &[
    CodecBackend::HwNvenc,
    CodecBackend::HwQsv,
    CodecBackend::HwAmf,
    CodecBackend::HwMediaFoundation,
];
const LINUX_HW_PRIORITY: &[CodecBackend] = &[
    CodecBackend::HwNvenc,
    CodecBackend::HwVaapi,
    CodecBackend::HwQsv,
];

/// Returns the codec profile for a target OS (`macos`, `windows`, `linux`).
pub fn codec_profile_for_os(target_os: &str) -> Option<CodecProfile> {
    match target_os {
        "macos" => Some(CodecProfile {
            target_os: "macos",
            hw_priority: MACOS_HW_PRIORITY,
            sw_fallback: CodecBackend::SwLibx264BitExact,
            d10_alternative: Some(CodecBackend::SwOpenH264),
        }),
        "windows" => Some(CodecProfile {
            target_os: "windows",
            hw_priority: WINDOWS_HW_PRIORITY,
            sw_fallback: CodecBackend::SwLibx264BitExact,
            d10_alternative: Some(CodecBackend::SwOpenH264),
        }),
        "linux" => Some(CodecProfile {
            target_os: "linux",
            hw_priority: LINUX_HW_PRIORITY,
            sw_fallback: CodecBackend::SwLibx264BitExact,
            d10_alternative: Some(CodecBackend::SwOpenH264),
        }),
        _ => None,
    }
}

/// Selects the first available hardware encoder according to the OS priority.
///
/// Fails with [`MediaError::HwEncoderUnavailable`] when no hardware candidate is
/// available; never silently falls back to a software encoder.
pub fn select_hw_encoder(
    target_os: &str,
    available: &[CodecBackend],
) -> Result<CodecBackend, MediaError> {
    let profile = codec_profile_for_os(target_os).ok_or_else(|| {
        MediaError::HwEncoderUnavailable(format!("unsupported target OS '{target_os}'"))
    })?;
    for candidate in profile.hw_priority {
        if available.contains(candidate) {
            return Ok(*candidate);
        }
    }
    let tried = profile
        .hw_priority
        .iter()
        .map(|b| b.encoder_name())
        .collect::<Vec<_>>()
        .join(", ");
    Err(MediaError::HwEncoderUnavailable(format!(
        "no hardware H.264 encoder available on {target_os} (tried: {tried})"
    )))
}

/// Software fallback backend for the OS profile.
///
/// `SwOpenH264` stays an explicitly selectable D10 alternative and is never
/// auto-selected by default, preserving macOS `libx264` bit-exact behavior.
pub fn sw_fallback_backend(target_os: &str) -> Result<CodecBackend, MediaError> {
    let profile = codec_profile_for_os(target_os).ok_or_else(|| {
        MediaError::HwEncoderUnavailable(format!("unsupported target OS '{target_os}'"))
    })?;
    Ok(profile.sw_fallback)
}

/// Parses `ffmpeg -hide_banner -encoders` and `ffmpeg -hide_banner -hwaccels`
/// output into the list of actually available backends.
///
/// A hardware backend must be listed in `-encoders` and, when the hwaccels
/// output lists known acceleration methods, must have a compatible hwaccel entry.
pub fn parse_available_encoders(encoders_out: &str, hwaccels_out: &str) -> Vec<CodecBackend> {
    let encoder_tokens: std::collections::HashSet<&str> =
        encoders_out.split_whitespace().collect();
    let hw_tokens: Vec<String> = hwaccels_out
        .split_whitespace()
        .map(|t| t.trim().to_ascii_lowercase())
        .collect();
    let hwaccels_known = hw_tokens.iter().any(|t| {
        matches!(
            t.as_str(),
            "videotoolbox"
                | "cuda"
                | "nvenc"
                | "qsv"
                | "vaapi"
                | "amf"
                | "d3d11va"
                | "dxva2"
                | "d3d12va"
                | "mf"
        )
    });

    CodecBackend::ALL
        .iter()
        .copied()
        .filter(|backend| {
            if !encoder_tokens.contains(backend.encoder_name()) {
                return false;
            }
            if !backend.is_hardware() || !hwaccels_known {
                return true;
            }
            match backend {
                CodecBackend::HwVideoToolbox => {
                    hw_tokens.iter().any(|t| t == "videotoolbox")
                }
                CodecBackend::HwNvenc => {
                    hw_tokens.iter().any(|t| t == "cuda" || t == "nvenc")
                }
                CodecBackend::HwQsv => hw_tokens.iter().any(|t| t == "qsv"),
                CodecBackend::HwVaapi => hw_tokens.iter().any(|t| t == "vaapi"),
                CodecBackend::HwAmf => hw_tokens
                    .iter()
                    .any(|t| matches!(t.as_str(), "amf" | "d3d11va" | "dxva2" | "d3d12va")),
                CodecBackend::HwMediaFoundation => hw_tokens
                    .iter()
                    .any(|t| matches!(t.as_str(), "mf" | "d3d11va" | "dxva2" | "d3d12va")),
                _ => true,
            }
        })
        .collect()
}

/// Probes the current machine's FFmpeg encoders/hwaccels and returns the
/// actually available backend list.
pub fn probe_available_encoders() -> Result<Vec<CodecBackend>, MediaError> {
    let encoders_out = crate::run_tool("ffmpeg", &["-hide_banner", "-encoders"])?;
    let hwaccels_out = crate::run_tool("ffmpeg", &["-hide_banner", "-hwaccels"])?;
    Ok(parse_available_encoders(
        &String::from_utf8_lossy(&encoders_out.stdout),
        &String::from_utf8_lossy(&hwaccels_out.stdout),
    ))
}
