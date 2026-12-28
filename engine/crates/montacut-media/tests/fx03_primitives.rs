use montacut_media::effect_render::{build_effect_render_plan, EffectRecipeInput, ExportSettingsInput};
use montacut_media::fx03;
use montacut_media::path_escape::resolve_tool_bin;
use std::fs;
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};

static TEST_SEQ: AtomicUsize = AtomicUsize::new(0);

fn fixture_rgb(width: usize, height: usize) -> Vec<u8> {
    let mut rgb = vec![0u8; width * height * 3];
    for y in 0..height {
        for x in 0..width {
            let o = (y * width + x) * 3;
            let fx = x as f64 / (width - 1).max(1) as f64;
            let fy = y as f64 / (height - 1).max(1) as f64;
            let mut r = (20.0 + fx * 210.0).round();
            let mut g = (30.0 + fy * 180.0).round();
            let mut b = (40.0 + (1.0 - fx) * 170.0).round();
            // Bright patch for halation/glow bright-pass.
            if x >= width / 2 - 4 && x <= width / 2 + 4 && y >= height / 2 - 4 && y <= height / 2 + 4 {
                r = 250.0; g = 244.0; b = 232.0;
            }
            rgb[o] = r.clamp(0.0, 255.0) as u8;
            rgb[o + 1] = g.clamp(0.0, 255.0) as u8;
            rgb[o + 2] = b.clamp(0.0, 255.0) as u8;
        }
    }
    rgb
}

fn plan_filters(layer_json: serde_json::Value) -> Vec<String> {
    let recipe: EffectRecipeInput = serde_json::from_value(serde_json::json!({
        "clipId": "c1",
        "effectStack": [layer_json]
    }))
    .expect("recipe json");
    let settings = ExportSettingsInput {
        format: "mp4".into(),
        aspect: None,
        width: 64,
        height: 48,
        fps: 30,
        fps_num: Some(30),
        fps_den: Some(1),
        bitrate_mbps: 8.0,
    };
    let plan = build_effect_render_plan(48_000, &settings, &[recipe]).expect("plan");
    plan.clip_filters[0]
        .filters
        .iter()
        .filter(|f| f.as_str() != "eq=brightness=0.000:contrast=1.000:saturation=1.000")
        .cloned()
        .collect()
}

fn ffmpeg_apply(filters: &[String], input: &[u8], width: usize, height: usize) -> Vec<u8> {
    let seq = TEST_SEQ.fetch_add(1, Ordering::SeqCst);
    let root = std::env::temp_dir().join(format!("fx03-parity-{}-{}", std::process::id(), seq));
    let _ = fs::create_dir_all(&root);
    let in_path = root.join(format!("in-{}.rgb", height));
    let out_path = root.join(format!("out-{}.rgb", height));
    fs::write(&in_path, input).unwrap();
    let filter_expr = if filters.iter().any(|f| f.contains(';')) {
        let mut lines = Vec::new();
        let mut cur = String::from("[0:v]format=gbrp");
        let mut label_only = false;
        let mut idx = 0usize;
        for filter in filters {
            if filter.contains(';') {
                let frag = filter.replace("fx3_", &format!("fx3_t{idx}_"));
                if label_only {
                    cur = format!("{cur}{frag}");
                    label_only = false;
                } else {
                    cur.push(',');
                    cur.push_str(&frag);
                }
                lines.push(cur);
                cur = format!("[fx3_t{idx}_out]");
                label_only = true;
                idx += 1;
            } else if label_only {
                cur.push_str(filter);
                label_only = false;
            } else {
                cur.push(',');
                cur.push_str(filter);
            }
        }
        if label_only {
            lines.push(format!("{cur}format=rgb24[out]"));
        } else {
            lines.push(format!("{cur},format=rgb24[out]"));
        }
        lines.join(";")
    } else {
        format!("[0:v]format=gbrp,{},format=rgb24[out]", filters.join(","))
    };
    let ffmpeg = resolve_tool_bin("ffmpeg");
    let output = Command::new(ffmpeg)
        .args(["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s"])
        .arg(format!("{width}x{height}"))
        .arg("-i")
        .arg(&in_path)
        .args(["-filter_complex", &filter_expr, "-map", "[out]", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24"])
        .arg(&out_path)
        .output()
        .expect("spawn ffmpeg");
    assert!(output.status.success(), "ffmpeg failed: {}", String::from_utf8_lossy(&output.stderr));
    let out = fs::read(&out_path).unwrap();
    let _ = fs::remove_dir_all(&root);
    out
}

fn diff_stats(a: &[u8], b: &[u8]) -> (i32, f64) {
    assert_eq!(a.len(), b.len());
    let mut max = 0i32;
    let mut sum = 0f64;
    for (x, y) in a.iter().zip(b.iter()) {
        let d = (*x as i32 - *y as i32).abs();
        max = max.max(d);
        sum += d as f64;
    }
    (max, sum / a.len() as f64)
}

const W: usize = 64;
const H: usize = 48;

#[test]
fn fx03_lift_gamma_gain_preview_matches_ffmpeg() {
    let src = fixture_rgb(W, H);
    let filters = plan_filters(serde_json::json!({
        "id": "fx-lgg", "kind": "video", "type": "liftGammaGain", "enabled": true,
        "params": { "liftR": 0.12, "liftG": 0.03, "liftB": -0.05, "gammaR": 1.2, "gammaG": 1.0, "gammaB": 0.9, "gainR": 1.1, "gainG": 1.0, "gainB": 0.95 }
    }));
    assert!(filters.iter().any(|f| f.starts_with("colorbalance=")), "{:?}", filters);
    let ff = ffmpeg_apply(&filters, &src, W, H);
    let mut preview = src.clone();
    fx03::apply_lift_gamma_gain_rgb(&mut preview, [0.12, 0.03, -0.05], [1.2, 1.0, 0.9], [1.1, 1.0, 0.95]);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 3 && mean <= 1.0, "lgg parity max={max} mean={mean:.3}");
}

#[test]
fn fx03_curves_preview_matches_ffmpeg() {
    let src = fixture_rgb(W, H);
    let master = vec![(0.0, 0.0), (0.25, 0.18), (0.75, 0.82), (1.0, 1.0)];
    let red = vec![(0.0, 0.0), (0.5, 0.55), (1.0, 1.0)];
    let green = vec![(0.0, 0.0), (1.0, 1.0)];
    let blue = vec![(0.0, 0.0), (0.5, 0.45), (1.0, 1.0)];
    let filters = plan_filters(serde_json::json!({
        "id": "fx-curves", "kind": "video", "type": "curves", "enabled": true,
        "params": {
            "master": [[0,0],[0.25,0.18],[0.75,0.82],[1,1]],
            "red": [[0,0],[0.5,0.55],[1,1]],
            "green": [[0,0],[1,1]],
            "blue": [[0,0],[0.5,0.45],[1,1]]
        }
    }));
    assert!(filters.iter().any(|f| f.starts_with("curves=")), "{:?}", filters);
    let ff = ffmpeg_apply(&filters, &src, W, H);
    let mut preview = src.clone();
    fx03::apply_curves_rgb(&mut preview, &master, &red, &green, &blue);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 2 && mean <= 0.8, "curves parity max={max} mean={mean:.3}");
}

#[test]
fn fx03_curves_two_interior_points_match_ffmpeg_pchip() {
    let src = fixture_rgb(W, H);
    // Both control points are interior. The emitted filter uses
    // interp=pchip, and FFmpeg pchip extrapolates a two-point curve
    // beyond the segment (measured 0->0, 63->50, 192->204, 255->255 for
    // this curve); preview must extrapolate the same way, not clamp.
    let master = vec![(0.25, 0.2), (0.75, 0.8)];
    let identity = vec![(0.0, 0.0), (1.0, 1.0)];
    let lut = fx03::curve_lut(&master);
    assert_eq!(lut[0], 0);
    assert_eq!(lut[63], 50);
    assert_eq!(lut[192], 204);
    assert_eq!(lut[255], 255);
    let filters = plan_filters(serde_json::json!({
        "id": "fx-curves-two-point", "kind": "video", "type": "curves", "enabled": true,
        "params": {
            "master": [[0.25, 0.2], [0.75, 0.8]],
            "red": [[0, 0], [1, 1]],
            "green": [[0, 0], [1, 1]],
            "blue": [[0, 0], [1, 1]]
        }
    }));
    assert!(filters.iter().any(|f| f.starts_with("curves=")), "{:?}", filters);
    let ff = ffmpeg_apply(&filters, &src, W, H);
    let mut preview = src.clone();
    fx03::apply_curves_rgb(&mut preview, &master, &identity, &identity, &identity);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 2 && mean <= 0.8, "two-point curves parity max={max} mean={mean:.3}");
}

#[test]
fn fx03_curves_micro_points_preserve_precision_and_parity() {
    let src = fixture_rgb(W, H);
    let master = vec![(0.0, 0.0), (0.333333333333, 0.123456789012), (1.0, 1.0)];
    let identity = vec![(0.0, 0.0), (1.0, 1.0)];
    let filters = plan_filters(serde_json::json!({
        "id": "fx-curves-micro", "kind": "video", "type": "curves", "enabled": true,
        "params": {
            "master": [[0, 0], [0.333333333333, 0.123456789012], [1, 1]],
            "red": [[0, 0], [1, 1]],
            "green": [[0, 0], [1, 1]],
            "blue": [[0, 0], [1, 1]]
        }
    }));
    assert!(filters.iter().any(|f| f.contains("master='0/0 0.333333333333/0.123456789012 1/1'")), "{:?}", filters);
    assert!(filters.iter().all(|f| !f.contains("0.3333/0.1235")), "{:?}", filters);
    let ff = ffmpeg_apply(&filters, &src, W, H);
    let mut preview = src.clone();
    fx03::apply_curves_rgb(&mut preview, &master, &identity, &identity, &identity);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 2 && mean <= 0.8, "micro curves parity max={max} mean={mean:.3}");
}

#[test]
fn fx03_halation_and_glow_preview_match_ffmpeg() {
    let src = fixture_rgb(W, H);
    let filters = plan_filters(serde_json::json!({
        "id": "fx-hal", "kind": "video", "type": "halation", "enabled": true,
        "params": { "threshold": 0.6, "radius": 6.0, "strength": 0.5, "color": "#ff5a2e" }
    }));
    assert!(filters.iter().any(|f| f.contains("split=2[fx3_a]") && f.contains("blend=all_mode=screen")), "{:?}", filters);
    let ff = ffmpeg_apply(&filters, &src, W, H);
    let mut preview = src.clone();
    fx03::apply_halation_glow_rgb(&mut preview, W, H, 0.6, 6.0, 0.5, Some("#ff5a2e"));
    let (max, mean) = diff_stats(&ff, &preview);
    if max > 8 || mean > 1.5 {
        let mean_of = |v: &[u8]| v.iter().map(|x| *x as f64).sum::<f64>() / v.len() as f64;
        eprintln!("hal ff mean={:.2} preview mean={:.2} first ff={:?} preview={:?}", mean_of(&ff), mean_of(&preview), &ff[..12], &preview[..12]);
    }
    assert!(max <= 8 && mean <= 1.5, "halation parity max={max} mean={mean:.3}");

    let glow_filters = plan_filters(serde_json::json!({
        "id": "fx-glow", "kind": "video", "type": "glow", "enabled": true,
        "params": { "threshold": 0.5, "radius": 8.0, "strength": 0.4 }
    }));
    let ff_glow = ffmpeg_apply(&glow_filters, &src, W, H);
    let mut preview_glow = src.clone();
    fx03::apply_halation_glow_rgb(&mut preview_glow, W, H, 0.5, 8.0, 0.4, None);
    let (max, mean) = diff_stats(&ff_glow, &preview_glow);
    assert!(max <= 8 && mean <= 1.5, "glow parity max={max} mean={mean:.3}");
}

#[test]
fn fx03_vignette_extended_preview_matches_ffmpeg() {
    let src = fixture_rgb(W, H);
    let filters = plan_filters(serde_json::json!({
        "id": "fx-vig", "kind": "video", "type": "vignette", "enabled": true,
        "params": { "amount": 0.7, "midpoint": 0.4, "roundness": 0.3, "feather": 0.6 }
    }));
    assert!(filters.iter().any(|f| f.starts_with("geq=r=")), "{:?}", filters);
    let ff = ffmpeg_apply(&filters, &src, W, H);
    let mut preview = src.clone();
    fx03::apply_vignette_ext_rgb(&mut preview, W as u32, H as u32, 0.7, 0.4, 0.3, 0.6);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 2 && mean <= 0.8, "vignette parity max={max} mean={mean:.3}");
}

#[test]
fn fx03_grain_extended_preview_matches_ffmpeg_and_is_seeded() {
    let src = fixture_rgb(W, H);
    let filters = plan_filters(serde_json::json!({
        "id": "fx-grain", "kind": "video", "type": "grain", "enabled": true,
        "params": { "strength": 0.5, "size": 0.35, "roughness": 0.5, "luma": 1.0, "chroma": 0.3, "seed": 9 }
    }));
    assert!(filters.iter().any(|f| f.starts_with("geq=r=") && f.contains("+9*0.017")), "{:?}", filters);
    let ff = ffmpeg_apply(&filters, &src, W, H);
    let mut preview = src.clone();
    fx03::apply_grain_ext_rgb(&mut preview, W, H, 0.5, 0.35, 0.5, 1.0, 0.3, 9, 0);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 2 && mean <= 0.5, "grain parity max={max} mean={mean:.3}");

    // Same seed + frame reproduces exactly; a different seed changes pixels.
    let mut again = src.clone();
    fx03::apply_grain_ext_rgb(&mut again, W, H, 0.5, 0.35, 0.5, 1.0, 0.3, 9, 0);
    assert_eq!(preview, again);
    let mut other = src.clone();
    fx03::apply_grain_ext_rgb(&mut other, W, H, 0.5, 0.35, 0.5, 1.0, 0.3, 10, 0);
    assert_ne!(preview, other);
    let mut next_frame = src.clone();
    fx03::apply_grain_ext_rgb(&mut next_frame, W, H, 0.5, 0.35, 0.5, 1.0, 0.3, 9, 1);
    assert_ne!(preview, next_frame);
}

#[test]
fn fx03_complex_layers_render_through_render_plan_to_mp4() {
    use montacut_ir::model::{
        AssetRole, AudioLink, Clip, ClipOrigin, CreatedBy, Markers, OutputPolicy, Project,
        SCHEMA_VERSION, Sequence, SequenceKind, SyncParent, TimelineState, Track, TrackKind,
        Transform,
    };
    use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
    use montacut_media::probe::{IngestManifest, IngestManifestEntry, ingest_manifest};
    use montacut_media::recipe::CompareMode;
    use montacut_media::render::{
        EncodePreset, RenderOptions, render_project_local, render_project_local_with_effects,
    };
    use montacut_media::synthetic::generate_solid_testsrc_mp4;

    let root = std::env::temp_dir().join(format!("fx03-render-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();
    generate_solid_testsrc_mp4(
        &media_root.join("src/gray.mp4"), 64, 48, 30, 15, 15360, [200, 200, 200], Some(440), true,
    )
    .expect("fixture");
    let frames30 = |a: i64, b: i64| TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap();
    let sequence = Sequence {
        sequence_id: "seq_fx03".into(), name: "fx03 render".into(), kind: SequenceKind::Mv,
        width: 64, height: 48, aspect_ratio: "16:9".into(), fps: Fps { num: 30, den: 1 },
        audio_sample_rate: 48_000, color_space: "bt709".into(),
        target_duration: RationalTime::new(15, 30, 1), origin_binding: None, template_version: None,
        output_policy: OutputPolicy { allowed_audio_roles: vec![AssetRole::Drama], embedded_audio_allowed: true },
    };
    let manifest = IngestManifest {
        project_id: "proj_fx03".into(), media_root: media_root.clone(), sequence: sequence.clone(),
        entries: vec![IngestManifestEntry {
            asset_id: "ast_gray".into(), rel_path: "src/gray.mp4".into(), media_kind: montacut_ir::model::MediaKind::Video,
            role: AssetRole::Drama, sub_role: None, source_part_id: None, pool_status: montacut_ir::model::PoolStatus::ActiveValid,
            quarantine_reason: None, rights_note: "test".into(),
        }],
    };
    let ingest = ingest_manifest(&manifest).expect("ingest");
    let asset = ingest.assets[0].clone();
    let clip = Clip {
        clip_id: "clp_gray".into(), track_id: "trk_v1".into(), asset_id: asset.asset_id.clone(),
        role_hint: Some(asset.role), sub_role_hint: None, src_range: frames30(0, 15), tl_range: frames30(0, 15),
        speed: Speed::ONE, speed_approved: true, freeze_pad_frames: 0, freeze_pad_approved: false, enabled: true,
        transform: Transform::identity(),
        audio_link: AudioLink { linked_audio_clip_id: None, gain_milli_db: 0, muted: false, l_cut_offset: RationalTime::new(0, 30, 1), audio_tail_range: None },
        sync_parent: SyncParent { parent_clip_id: None, offset: RationalTime::new(0, 30, 1) },
        transition_in: None, transition_out: None, speed_ramp: None,
        origin: ClipOrigin { created_by: CreatedBy::Human, created_at_rev: 0, split_from_clip_id: None },
        effects: Vec::new(),
    };
    let project = Project {
        schema_version: SCHEMA_VERSION.into(), project_id: "proj_fx03".into(), current_rev: 0, audit_seq: 0,
        active_branch_id: None, assets: ingest.assets, segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false, sequence,
            tracks: vec![Track { track_id: "trk_v1".into(), kind: TrackKind::VideoPrimary, order: 0, magnetic_mode: false, muted: false, solo: false, export_enabled: true }],
            clips: vec![clip], subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: montacut_ir::model::BeatGridStatus::Missing, beats: Vec::new(),
                song_sections: Vec::new(), vocal_sync_anchors: Vec::new(), dialogue_segments: Vec::new(),
                dialogue_pauses: Vec::new(), reversal_points: Vec::new(),
            },
        },
        lock_table: Vec::new(),
        cumulative_protected_set: montacut_ir::model::CumulativeProtectedSet {
            as_of_rev: 0, protected_lock_id_set: Vec::new(), entries: Vec::new(),
        },
        marker_layer: Default::default(),
    };
    let baseline = root.join("baseline.mp4");
    render_project_local(&project, &media_root, &baseline, &root.join("baseline.wav"), None, RenderOptions { compare_mode: CompareMode::SwBitExact, preset: EncodePreset::Veryfast }).expect("baseline");
    let recipe: EffectRecipeInput = serde_json::from_value(serde_json::json!({
        "clipId": "clp_gray",
        "effectStack": [
            { "id": "fx-grain", "kind": "video", "type": "grain", "enabled": true, "params": { "strength": 0.4, "size": 0.3, "roughness": 0.5, "luma": 1, "chroma": 0.2, "seed": 5 } },
            { "id": "fx-lgg", "kind": "video", "type": "liftGammaGain", "enabled": true, "params": { "liftR": 0.05, "gammaG": 1.1, "gainB": 0.95 } },
            { "id": "fx-curves", "kind": "video", "type": "curves", "enabled": true, "params": { "master": [[0,0],[0.5,0.56],[1,1]], "red": [[0,0],[1,1]], "green": [[0,0],[1,1]], "blue": [[0,0],[1,1]] } },
            { "id": "fx-hal", "kind": "video", "type": "halation", "enabled": true, "params": { "threshold": 0.55, "radius": 6, "strength": 0.5, "color": "#ff5a2e" } },
            { "id": "fx-glow", "kind": "video", "type": "glow", "enabled": true, "params": { "threshold": 0.5, "radius": 6, "strength": 0.35 } },
            { "id": "fx-vig", "kind": "video", "type": "vignette", "enabled": true, "params": { "amount": 0.6, "midpoint": 0.45, "roundness": 0.2, "feather": 0.5 } }
        ]
    })).unwrap();
    let rendered = root.join("fx03.mp4");
    let settings = ExportSettingsInput {
        format: "mp4".into(), aspect: None, width: 64, height: 48, fps: 30,
        fps_num: Some(30), fps_den: Some(1), bitrate_mbps: 8.0,
    };
    let plan = build_effect_render_plan(48_000, &settings, &[recipe]).expect("fx03 plan");
    render_project_local_with_effects(
        &project, &media_root, &rendered, &root.join("fx03.wav"), None,
        RenderOptions { compare_mode: CompareMode::SwBitExact, preset: EncodePreset::Veryfast },
        Some(&plan),
    )
    .expect("render fx03 complex layers");
    let read_first = |path: &std::path::Path| -> Vec<u8> {
        let ffmpeg = resolve_tool_bin("ffmpeg");
        let out = Command::new(ffmpeg).args(["-v", "error", "-i"]).arg(path)
            .args(["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap();
        assert!(out.status.success());
        out.stdout
    };
    let base_rgb = read_first(&baseline);
    let fx_rgb = read_first(&rendered);
    assert_eq!(base_rgb.len(), fx_rgb.len());
    let (max, mean) = diff_stats(&base_rgb, &fx_rgb);
    assert!(mean > 2.0 && max > 8, "rendered fx03 stack must change frame: max={max} mean={mean:.3}");
    let _ = fs::remove_dir_all(&root);
}
