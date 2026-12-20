//! U13-P4 platform seam tests.
//!
//! These tests verify only what can be checked without physical Windows/Linux
//! devices: trait contracts, fallback frame-buffer behavior, backend labels and
//! compile-time cfg separation. Real Windows/Linux GUI surfaces and audio
//! output remain UNVERIFIED until U13-H1 physical-device verification.

use montacut_desktop_lib::audio_out::{
    AudioPlayer, CoreAudioPlayer, MONOTONIC_FALLBACK_BACKEND,
};
use montacut_desktop_lib::overlay::RgbaImage;
use montacut_desktop_lib::platform_window;
use montacut_desktop_lib::preview_surface::{
    MACOS_METAL_BACKEND_KIND, PreviewSurface, SOFTWARE_FALLBACK_BACKEND_KIND,
    SoftwareFallbackSurface, create_headless_preview_surface, last_rgba_source_label,
};
use montacut_desktop_lib::CanvasSpec;

fn assert_preview_surface_impl<T: PreviewSurface>() {}

#[test]
fn preview_surface_trait_is_implemented_by_both_backends() {
    assert_preview_surface_impl::<SoftwareFallbackSurface>();
    #[cfg(target_os = "macos")]
    assert_preview_surface_impl::<montacut_desktop_lib::metal_preview::DetachedMetalSurface>();
}

#[test]
fn software_fallback_surface_keeps_last_rgba_frame() {
    let mut surface = SoftwareFallbackSurface::new(CanvasSpec {
        width: 640,
        height: 360,
    });
    assert_eq!(surface.backend_kind(), SOFTWARE_FALLBACK_BACKEND_KIND);
    assert_eq!(surface.backend_kind(), "unverified_software_fallback");
    assert_eq!(surface.device_name(), "software_fallback_rgba_buffer");
    assert_eq!(surface.canvas(), CanvasSpec { width: 640, height: 360 });

    let handle = surface.last_rgba_handle();
    assert!(handle.lock().expect("handle lock").is_none());

    let first = RgbaImage::new(2, 2, [10, 20, 30, 255]);
    let present_ms = surface.present_rgba(&first).expect("present first");
    assert!(present_ms >= 0.0);
    {
        let guard = handle.lock().expect("handle lock");
        let stored = guard.as_ref().expect("stored first frame");
        assert_eq!(stored.width, 2);
        assert_eq!(stored.height, 2);
        assert_eq!(stored.data, first.data);
    }

    let mut second = RgbaImage::new(3, 1, [0, 0, 0, 0]);
    second.data = vec![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    surface.present_rgba(&second).expect("present second");
    let guard = surface.last_rgba_handle();
    let stored = guard.lock().expect("handle lock");
    let stored = stored.as_ref().expect("stored second frame");
    assert_eq!(stored.width, 3);
    assert_eq!(stored.height, 1);
    assert_eq!(stored.data, second.data);
}

#[test]
fn headless_surface_selection_reports_fallback_contract() {
    let surface = create_headless_preview_surface(CanvasSpec {
        width: 128,
        height: 72,
    });
    assert_eq!(surface.backend_kind(), SOFTWARE_FALLBACK_BACKEND_KIND);
    assert!(!surface.device_name().is_empty());
    assert!(surface.last_rgba_handle().lock().expect("lock").is_none());
}

#[test]
fn platform_backend_labels_match_expected_seam_names() {
    assert_eq!(
        SOFTWARE_FALLBACK_BACKEND_KIND,
        "unverified_software_fallback"
    );
    assert_eq!(MACOS_METAL_BACKEND_KIND, "detached_metal_cametal_layer");

    #[cfg(target_os = "macos")]
    assert_eq!(last_rgba_source_label(), "detached_metal_last_rgba");
    #[cfg(not(target_os = "macos"))]
    assert_eq!(last_rgba_source_label(), "software_fallback_last_rgba");
}

#[test]
fn audio_player_facade_keeps_alias_and_reports_backend() {
    assert_eq!(
        MONOTONIC_FALLBACK_BACKEND,
        "monotonic_fallback_unverified"
    );

    let player = AudioPlayer::silent_default();
    // Backwards-compatible alias still names the same type.
    let aliased: &CoreAudioPlayer = &player;
    assert_eq!(aliased.pcm_frame_count(), 48_000);

    #[cfg(target_os = "macos")]
    {
        let kind = player.backend_kind();
        assert!(
            kind == "coreaudio_hardware" || kind == MONOTONIC_FALLBACK_BACKEND,
            "unexpected macOS audio backend kind: {kind}"
        );
        if player.using_hardware() {
            assert_eq!(kind, "coreaudio_hardware");
        } else {
            assert_eq!(kind, MONOTONIC_FALLBACK_BACKEND);
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        // Non-macOS is a monotonic clock fallback only; real WASAPI/PipeWire
        // output is UNVERIFIED until U13-H1 physical-device verification.
        assert!(!player.using_hardware());
        assert_eq!(player.backend_kind(), MONOTONIC_FALLBACK_BACKEND);
    }
}

#[test]
fn detached_preview_placement_avoids_covering_main_window() {
    // Main window on the left, room on the right of a 2560x1440 monitor.
    let pos = platform_window::compute_detached_position(
        (40, 48, 1480, 920),
        (640, 392),
        (0, 0, 2560, 1440),
        16,
    );
    assert_eq!(pos, (1536, 48));
    assert!(pos.0 >= 40 + 1480 + 16);

    // No room on the right: place on the left side.
    let left = platform_window::compute_detached_position(
        (1200, 48, 1200, 800),
        (640, 392),
        (0, 0, 2560, 1440),
        16,
    );
    assert_eq!(left, (1200 - 640 - 16, 48));

    // No horizontal room: place below the main window.
    let below = platform_window::compute_detached_position(
        (40, 48, 1900, 700),
        (640, 392),
        (0, 0, 2000, 1200),
        16,
    );
    assert_eq!(below, (40, 48 + 700 + 16));

    // Nothing fits cleanly: clamp inside the monitor bounds.
    let clamped = platform_window::compute_detached_position(
        (100, 100, 1800, 1200),
        (640, 392),
        (0, 0, 1920, 1080),
        16,
    );
    assert!(clamped.0 >= 0 && clamped.0 + 640 <= 1920);
    assert!(clamped.1 >= 0 && clamped.1 + 392 <= 1080);
}

#[test]
fn platform_window_helpers_are_callable_without_macos_crates_at_call_site() {
    let _disable: fn() = platform_window::disable_app_nap;
    #[cfg(target_os = "macos")]
    {
        assert_eq!(platform_window::native_window_backend(), "macos_app_kit");
    }
    #[cfg(not(target_os = "macos"))]
    {
        assert_eq!(
            platform_window::native_window_backend(),
            "portable_tao_fallback_unverified"
        );
    }
}
