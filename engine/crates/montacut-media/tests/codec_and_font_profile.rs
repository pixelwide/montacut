//! U13-P2: codec profile selection/probing and 3-OS subtitle font resolution contracts.

use montacut_media::MediaError;
use montacut_media::codec_profile::{
    CodecBackend, codec_profile_for_os, parse_available_encoders, probe_available_encoders,
    select_hw_encoder, sw_fallback_backend,
};
use montacut_media::font_resolve::{
    DEFAULT_MACOS_SUBTITLE_FONT_ID, DEFAULT_MACOS_SUBTITLE_FONT_PATH, FALLBACK_BITMAP_FONT_ID,
    is_hangul_syllable, missing_glyphs_for_bitmap_fallback, os_font_candidates, resolve_font_with,
};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn temp_font_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "montacut_u13p2_font_{}_{}",
        std::process::id(),
        tag
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create temp font dir");
    dir
}

#[test]
fn codec_backend_ffmpeg_args_preserve_macos_videotoolbox_exactly() {
    assert_eq!(
        CodecBackend::HwVideoToolbox.ffmpeg_args(),
        vec!["-c:v", "h264_videotoolbox", "-allow_sw", "0"]
    );
    assert_eq!(
        CodecBackend::SwLibx264BitExact.ffmpeg_args(),
        vec!["-c:v", "libx264"]
    );
    assert_eq!(
        CodecBackend::SwOpenH264.ffmpeg_args(),
        vec!["-c:v", "libopenh264"]
    );
    assert_eq!(
        CodecBackend::HwNvenc.ffmpeg_args(),
        vec!["-c:v", "h264_nvenc"]
    );
    assert_eq!(
        CodecBackend::HwQsv.ffmpeg_args(),
        vec!["-c:v", "h264_qsv"]
    );
    assert_eq!(
        CodecBackend::HwAmf.ffmpeg_args(),
        vec!["-c:v", "h264_amf"]
    );
    assert_eq!(
        CodecBackend::HwVaapi.ffmpeg_args(),
        vec!["-c:v", "h264_vaapi"]
    );
    assert_eq!(
        CodecBackend::HwMediaFoundation.ffmpeg_args(),
        vec!["-c:v", "h264_mf"]
    );
}

#[test]
fn codec_profile_separates_os_priority_and_sw_fallback() {
    let mac = codec_profile_for_os("macos").unwrap();
    assert_eq!(mac.hw_priority, &[CodecBackend::HwVideoToolbox]);
    assert_eq!(mac.sw_fallback, CodecBackend::SwLibx264BitExact);
    assert_eq!(mac.d10_alternative, Some(CodecBackend::SwOpenH264));

    let win = codec_profile_for_os("windows").unwrap();
    assert_eq!(
        win.hw_priority,
        &[
            CodecBackend::HwNvenc,
            CodecBackend::HwQsv,
            CodecBackend::HwAmf,
            CodecBackend::HwMediaFoundation
        ]
    );
    assert_eq!(win.sw_fallback, CodecBackend::SwLibx264BitExact);

    let linux = codec_profile_for_os("linux").unwrap();
    assert_eq!(
        linux.hw_priority,
        &[
            CodecBackend::HwNvenc,
            CodecBackend::HwVaapi,
            CodecBackend::HwQsv
        ]
    );
    assert_eq!(linux.sw_fallback, CodecBackend::SwLibx264BitExact);

    for os in ["macos", "windows", "linux"] {
        assert_eq!(
            sw_fallback_backend(os).unwrap(),
            CodecBackend::SwLibx264BitExact,
            "default SW fallback must remain libx264 on {os}"
        );
    }
}

#[test]
fn select_hw_encoder_follows_os_priority_and_fails_closed() {
    assert_eq!(
        select_hw_encoder("macos", &[CodecBackend::HwVideoToolbox]).unwrap(),
        CodecBackend::HwVideoToolbox
    );
    assert_eq!(
        select_hw_encoder(
            "windows",
            &[
                CodecBackend::HwMediaFoundation,
                CodecBackend::HwAmf,
                CodecBackend::HwQsv,
                CodecBackend::HwNvenc
            ]
        )
        .unwrap(),
        CodecBackend::HwNvenc
    );
    assert_eq!(
        select_hw_encoder(
            "windows",
            &[CodecBackend::HwMediaFoundation, CodecBackend::HwAmf]
        )
        .unwrap(),
        CodecBackend::HwAmf
    );
    assert_eq!(
        select_hw_encoder("windows", &[CodecBackend::HwMediaFoundation]).unwrap(),
        CodecBackend::HwMediaFoundation
    );
    assert_eq!(
        select_hw_encoder(
            "linux",
            &[
                CodecBackend::HwQsv,
                CodecBackend::HwVaapi,
                CodecBackend::HwNvenc
            ]
        )
        .unwrap(),
        CodecBackend::HwNvenc
    );
    assert_eq!(
        select_hw_encoder("linux", &[CodecBackend::HwQsv, CodecBackend::HwVaapi]).unwrap(),
        CodecBackend::HwVaapi
    );
    assert_eq!(
        select_hw_encoder("linux", &[CodecBackend::HwQsv]).unwrap(),
        CodecBackend::HwQsv
    );

    for os in ["macos", "windows", "linux"] {
        let err = select_hw_encoder(
            os,
            &[CodecBackend::SwLibx264BitExact, CodecBackend::SwOpenH264],
        )
        .unwrap_err();
        assert!(
            matches!(err, MediaError::HwEncoderUnavailable(_)),
            "{os}: expected HwEncoderUnavailable, got {err:?}"
        );
    }
}

#[test]
fn ffmpeg_encoder_and_hwaccel_output_parsing() {
    let encoders = r#"
Encoders:
 V..... = Video
 ------
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D libx264rgb           libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 RGB
 V....D h264_videotoolbox    VideoToolbox H.264 Encoder
 V....D h264_nvenc           NVIDIA NVENC H.264 encoder
 V....D h264_qsv             Intel QSV H.264 encoder
 V....D h264_vaapi           VAAPI H.264 encoder
 V....D h264_amf             AMD AMF H.264 Encoder
 V....D h264_mf              MediaFoundation H.264 Encoder
"#;
    let hwaccels = "Hardware acceleration methods:\nvideotoolbox\n";
    let mac = parse_available_encoders(encoders, hwaccels);
    assert!(mac.contains(&CodecBackend::HwVideoToolbox));
    assert!(mac.contains(&CodecBackend::SwLibx264BitExact));
    assert!(!mac.contains(&CodecBackend::SwOpenH264));

    let windows = parse_available_encoders(
        encoders,
        "Hardware acceleration methods:\ncuda\nqsv\nd3d11va\ndxva2\n",
    );
    assert!(windows.contains(&CodecBackend::HwNvenc));
    assert!(windows.contains(&CodecBackend::HwQsv));
    assert!(windows.contains(&CodecBackend::HwAmf));
    assert!(windows.contains(&CodecBackend::HwMediaFoundation));
    assert!(!windows.contains(&CodecBackend::HwVaapi));

    let linux = parse_available_encoders(encoders, "Hardware acceleration methods:\ncuda\nvaapi\n");
    assert!(linux.contains(&CodecBackend::HwNvenc));
    assert!(linux.contains(&CodecBackend::HwVaapi));
    assert!(!linux.contains(&CodecBackend::HwQsv));
}

#[cfg(target_os = "macos")]
#[test]
fn probe_available_encoders_detects_videotoolbox_on_macos() {
    let available = probe_available_encoders().expect("probe local ffmpeg");
    assert!(
        available.contains(&CodecBackend::HwVideoToolbox),
        "expected h264_videotoolbox in {available:?}"
    );
    assert_eq!(
        select_hw_encoder("macos", &available).unwrap(),
        CodecBackend::HwVideoToolbox
    );
}

#[test]
fn font_candidates_match_3_os_contract() {
    assert_eq!(
        os_font_candidates("macos"),
        &["/System/Library/Fonts/AppleSDGothicNeo.ttc"]
    );
    assert_eq!(
        os_font_candidates("windows"),
        &[
            r"C:\Windows\Fonts\malgun.ttf",
            r"C:\Windows\Fonts\malgunbd.ttf"
        ]
    );
    assert_eq!(
        os_font_candidates("linux"),
        &[
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
            "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
            "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc"
        ]
    );
}

#[test]
fn font_resolution_priority_env_then_candidates_then_fallback() {
    let dir = temp_font_dir("priority");
    let env_font = dir.join("env_font.ttf");
    let cand_font = dir.join("candidate_font.ttf");
    fs::write(&env_font, b"env-font-bytes").unwrap();
    fs::write(&cand_font, b"candidate-font-bytes").unwrap();
    let env_s = env_font.to_str().unwrap();
    let cand_s = cand_font.to_str().unwrap();

    let from_env = resolve_font_with(Some(env_s), &[cand_s], "linux");
    assert_eq!(from_env.font_path, env_s);
    assert_eq!(from_env.font_id, "env_font");
    assert_eq!(from_env.font_sha256, sha256_hex(b"env-font-bytes"));
    assert!(!from_env.is_fallback_bitmap);
    assert!(!from_env.font_fallback_unverified);

    let missing_env = dir.join("missing_env.ttf");
    let from_candidate = resolve_font_with(
        Some(missing_env.to_str().unwrap()),
        &["/definitely/missing/first.ttf", cand_s],
        "linux",
    );
    assert_eq!(from_candidate.font_path, cand_s);
    assert_eq!(from_candidate.font_id, "candidate_font");
    assert_eq!(from_candidate.font_sha256, sha256_hex(b"candidate-font-bytes"));
    assert!(!from_candidate.is_fallback_bitmap);

    let fallback = resolve_font_with(None, &["/definitely/missing/font.ttf"], "linux");
    assert!(fallback.is_fallback_bitmap);
    assert!(fallback.font_fallback_unverified);
    assert_eq!(fallback.font_id, FALLBACK_BITMAP_FONT_ID);
    assert_eq!(fallback.font_path, "builtin:fallback_5x7");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn bitmap_fallback_counts_korean_missing_glyphs_fail_closed() {
    let missing = missing_glyphs_for_bitmap_fallback("안녕하세요\nABC 123");
    assert_eq!(missing.len(), 5);
    assert!(missing.iter().all(|&ch| is_hangul_syllable(ch)));
    assert!(missing_glyphs_for_bitmap_fallback("Hello 5x7!").is_empty());

    let linux_fallback = resolve_font_with(None, &["/definitely/missing/malgun.ttf"], "linux");
    assert!(linux_fallback.is_fallback_bitmap);
    assert!(linux_fallback.font_fallback_unverified);

    let mac_fallback =
        resolve_font_with(None, &["/definitely/missing/AppleSDGothicNeo.ttc"], "macos");
    assert!(mac_fallback.is_fallback_bitmap);
    assert!(!mac_fallback.font_fallback_unverified);
}

#[test]
fn macos_default_font_identity_is_preserved_when_present() {
    if Path::new(DEFAULT_MACOS_SUBTITLE_FONT_PATH).is_file() {
        let resolved = resolve_font_with(None, os_font_candidates("macos"), "macos");
        assert_eq!(resolved.font_id, DEFAULT_MACOS_SUBTITLE_FONT_ID);
        assert_eq!(resolved.font_path, DEFAULT_MACOS_SUBTITLE_FONT_PATH);
        assert!(!resolved.is_fallback_bitmap);
        assert_eq!(resolved.font_sha256.len(), 64);
    }
}
