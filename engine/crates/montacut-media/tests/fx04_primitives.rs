use montacut_media::effect_render::{build_effect_render_plan, EffectRecipeInput, ExportSettingsInput};
use montacut_media::fx04;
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

fn ffmpeg_apply_frames(filters: &[String], frames: &[Vec<u8>], width: usize, height: usize) -> Vec<Vec<u8>> {
    let seq = TEST_SEQ.fetch_add(1, Ordering::SeqCst);
    let root = std::env::temp_dir().join(format!("fx04-parity-{}-{}", std::process::id(), seq));
    let _ = fs::create_dir_all(&root);
    let in_path = root.join(format!("in-{}.rgb", height));
    let out_path = root.join(format!("out-{}.rgb", height));
    let mut input = Vec::new();
    for frame in frames { input.extend_from_slice(frame); }
    fs::write(&in_path, &input).unwrap();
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
        .args(["-filter_complex", &filter_expr, "-map", "[out]", "-frames:v"])
        .arg(frames.len().to_string())
        .args(["-f", "rawvideo", "-pix_fmt", "rgb24"])
        .arg(&out_path)
        .output()
        .expect("spawn ffmpeg");
    assert!(output.status.success(), "ffmpeg failed: {}", String::from_utf8_lossy(&output.stderr));
    let out = fs::read(&out_path).unwrap();
    let _ = fs::remove_dir_all(&root);
    let frame_len = width * height * 3;
    assert_eq!(out.len(), frame_len * frames.len(), "ffmpeg frame count");
    out.chunks_exact(frame_len).map(|c| c.to_vec()).collect()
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
fn fx04_scanlines_preview_matches_ffmpeg() {
    let src = fixture_rgb(W, H);
    let filters = plan_filters(serde_json::json!({
        "id": "fx-scan", "kind": "video", "type": "scanlines", "enabled": true,
        "params": { "spacing": 4, "darkness": 0.35, "softness": 0.25 }
    }));
    assert!(filters.iter().any(|f| f.starts_with("geq=r=") && f.contains("mod(Y,4)")), "{:?}", filters);
    let ff = ffmpeg_apply_frames(&filters, &[src.clone()], W, H).remove(0);
    let mut preview = src.clone();
    fx04::apply_scanlines_rgb(&mut preview, W, H, 4.0, 0.35, 0.25);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 2 && mean <= 0.8, "scanlines parity max={max} mean={mean:.3}");
    assert_ne!(preview, src, "scanlines must change pixels");
}

#[test]
fn fx04_rgb_shift_preview_matches_ffmpeg() {
    let src = fixture_rgb(W, H);
    let filters = plan_filters(serde_json::json!({
        "id": "fx-shift", "kind": "video", "type": "rgbShift", "enabled": true,
        "params": { "redX": 3, "redY": 1, "greenX": 0, "greenY": 0, "blueX": -3, "blueY": -1 }
    }));
    assert!(filters.iter().any(|f| f == "rgbashift=rh=3:rv=1:gh=0:gv=0:bh=-3:bv=-1:edge=smear"), "{:?}", filters);
    let ff = ffmpeg_apply_frames(&filters, &[src.clone()], W, H).remove(0);
    let mut preview = src.clone();
    fx04::apply_rgb_shift_rgb(&mut preview, W, H, [3.0, 1.0, 0.0, 0.0, -3.0, -1.0]);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 2 && mean <= 0.8, "rgbShift parity max={max} mean={mean:.3}");
    assert_ne!(preview, src, "rgbShift must change pixels");
}

#[test]
fn fx04_color_bleed_preview_matches_ffmpeg() {
    let src = fixture_rgb(W, H);
    let filters = plan_filters(serde_json::json!({
        "id": "fx-bleed", "kind": "video", "type": "colorBleed", "enabled": true,
        "params": { "blur": 4, "delay": 2 }
    }));
    assert!(filters.iter().any(|f| f.starts_with("geq=r=") && f.contains("0.2126*r(X,Y)")), "{:?}", filters);
    let ff = ffmpeg_apply_frames(&filters, &[src.clone()], W, H).remove(0);
    let mut preview = src.clone();
    fx04::apply_color_bleed_rgb(&mut preview, W, H, 4.0, 2.0);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 2 && mean <= 0.8, "colorBleed parity max={max} mean={mean:.3}");
    assert_ne!(preview, src, "colorBleed must change pixels");

    // Maximum blur radius must still parse and stay in parity.
    let max_filters = plan_filters(serde_json::json!({
        "id": "fx-bleed-max", "kind": "video", "type": "colorBleed", "enabled": true,
        "params": { "blur": 12, "delay": -24 }
    }));
    let ff_max = ffmpeg_apply_frames(&max_filters, &[src.clone()], W, H).remove(0);
    let mut preview_max = src.clone();
    fx04::apply_color_bleed_rgb(&mut preview_max, W, H, 12.0, -24.0);
    let (max, mean) = diff_stats(&ff_max, &preview_max);
    assert!(max <= 2 && mean <= 0.8, "colorBleed max parity max={max} mean={mean:.3}");
}

#[test]
fn fx04_brightness_flicker_preview_matches_ffmpeg_and_is_seeded() {
    let src = fixture_rgb(W, H);
    let frames = vec![src.clone(); 4];
    for (waveform, frequency, seed) in [("sine", 6.0, 7u32), ("square", 6.0, 8), ("random", 30.0, 9)] {
        let filters = plan_filters(serde_json::json!({
            "id": "fx-flicker", "kind": "video", "type": "brightnessFlicker", "enabled": true,
            "params": { "amount": 0.35, "frequency": frequency, "waveform": waveform, "seed": seed }
        }));
        assert!(filters.iter().any(|f| f.starts_with("geq=r=") && f.contains('N')), "{:?}", filters);
        let ff = ffmpeg_apply_frames(&filters, &frames, W, H);
        for (i, expected) in ff.iter().enumerate() {
            let mut preview = src.clone();
            fx04::apply_brightness_flicker_rgb(&mut preview, W, H, 0.35, frequency, waveform, seed, i as i64, 30.0);
            let (max, mean) = diff_stats(expected, &preview);
            assert!(max <= 2 && mean <= 0.8, "flicker {waveform} frame {i} parity max={max} mean={mean:.3}");
        }
    }

    let mut a = src.clone();
    fx04::apply_brightness_flicker_rgb(&mut a, W, H, 0.35, 6.0, "sine", 7, 2, 30.0);
    let mut again = src.clone();
    fx04::apply_brightness_flicker_rgb(&mut again, W, H, 0.35, 6.0, "sine", 7, 2, 30.0);
    assert_eq!(a, again, "same seed+frame reproduces flicker");
    let mut other_seed = src.clone();
    fx04::apply_brightness_flicker_rgb(&mut other_seed, W, H, 0.35, 6.0, "sine", 8, 2, 30.0);
    assert_ne!(a, other_seed, "seed changes flicker");
    let mut other_frame = src.clone();
    fx04::apply_brightness_flicker_rgb(&mut other_frame, W, H, 0.35, 6.0, "sine", 7, 3, 30.0);
    assert_ne!(a, other_frame, "frame changes flicker");
}

#[test]
fn fx04_jitter_preview_matches_ffmpeg_and_is_seeded() {
    let src = fixture_rgb(W, H);
    let frames = vec![src.clone(); 6];
    let filters = plan_filters(serde_json::json!({
        "id": "fx-jitter", "kind": "video", "type": "jitter", "enabled": true,
        "params": { "amplitudeX": 6, "amplitudeY": 4, "frequency": 8, "seed": 11 }
    }));
    assert!(filters.iter().any(|f| f.starts_with("geq=r=") && f.contains("clip(X-(") && f.contains("clip(Y-(")), "{:?}", filters);
    let ff = ffmpeg_apply_frames(&filters, &frames, W, H);
    for (i, expected) in ff.iter().enumerate() {
        let mut preview = src.clone();
        fx04::apply_jitter_rgb(&mut preview, W, H, 6.0, 4.0, 8.0, 11, i as i64, 30.0);
        let (max, mean) = diff_stats(expected, &preview);
        assert!(max <= 2 && mean <= 0.8, "jitter frame {i} parity max={max} mean={mean:.3}");
    }

    let render = |seed: u32, frame: i64| -> Vec<u8> {
        let mut out = src.clone();
        fx04::apply_jitter_rgb(&mut out, W, H, 6.0, 4.0, 8.0, seed, frame, 30.0);
        out
    };
    assert_eq!(render(11, 2), render(11, 2), "same seed+frame reproduces jitter");
    assert_ne!(render(11, 2), render(12, 2), "seed changes jitter");
    assert_ne!(render(11, 0), render(11, 3), "frame changes jitter");
    assert!(ff.iter().any(|frame| *frame != src), "jitter must change pixels over frames");
}

#[test]
fn fx04_pixelate_preview_matches_ffmpeg() {
    let src = fixture_rgb(W, H);
    let filters = plan_filters(serde_json::json!({
        "id": "fx-pixelate", "kind": "video", "type": "pixelate", "enabled": true,
        "params": { "blockSize": 8 }
    }));
    assert!(filters.iter().any(|f| f == "pixelize=w=8:h=8:mode=avg"), "{:?}", filters);
    let ff = ffmpeg_apply_frames(&filters, &[src.clone()], W, H).remove(0);
    let mut preview = src.clone();
    fx04::apply_pixelate_rgb(&mut preview, W, H, 8.0);
    let (max, mean) = diff_stats(&ff, &preview);
    assert!(max <= 1 && mean <= 0.5, "pixelate parity max={max} mean={mean:.3}");
    assert_ne!(preview, src, "pixelate must change pixels");
}

#[test]
fn fx04_complex_layers_render_through_render_plan_to_mp4() {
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

    let root = std::env::temp_dir().join(format!("fx04-render-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();
    generate_solid_testsrc_mp4(
        &media_root.join("src/gray.mp4"), 64, 48, 30, 15, 15360, [200, 200, 200], Some(440), true,
    )
    .expect("fixture");
    let frames30 = |a: i64, b: i64| TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap();
    let sequence = Sequence {
        sequence_id: "seq_fx04".into(), name: "fx04 render".into(), kind: SequenceKind::Mv,
        width: 64, height: 48, aspect_ratio: "16:9".into(), fps: Fps { num: 30, den: 1 },
        audio_sample_rate: 48_000, color_space: "bt709".into(),
        target_duration: RationalTime::new(15, 30, 1), origin_binding: None, template_version: None,
        output_policy: OutputPolicy { allowed_audio_roles: vec![AssetRole::Drama], embedded_audio_allowed: true },
    };
    let manifest = IngestManifest {
        project_id: "proj_fx04".into(), media_root: media_root.clone(), sequence: sequence.clone(),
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
        schema_version: SCHEMA_VERSION.into(), project_id: "proj_fx04".into(), current_rev: 0, audit_seq: 0,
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
        "fpsNum": 30,
        "fpsDen": 1,
        "effectStack": [
            { "id": "fx-scan", "kind": "video", "type": "scanlines", "enabled": true, "params": { "spacing": 4, "darkness": 0.35, "softness": 0.25 } },
            { "id": "fx-shift", "kind": "video", "type": "rgbShift", "enabled": true, "params": { "redX": 3, "redY": 0, "greenX": 0, "greenY": 0, "blueX": -3, "blueY": 0 } },
            { "id": "fx-bleed", "kind": "video", "type": "colorBleed", "enabled": true, "params": { "blur": 4, "delay": 2 } },
            { "id": "fx-flicker", "kind": "video", "type": "brightnessFlicker", "enabled": true, "params": { "amount": 0.25, "frequency": 5, "waveform": "sine", "seed": 7 } },
            { "id": "fx-jitter", "kind": "video", "type": "jitter", "enabled": true, "params": { "amplitudeX": 4, "amplitudeY": 3, "frequency": 4, "seed": 9 } },
            { "id": "fx-pixel", "kind": "video", "type": "pixelate", "enabled": true, "params": { "blockSize": 8 } }
        ]
    })).unwrap();
    let rendered = root.join("fx04.mp4");
    let settings = ExportSettingsInput {
        format: "mp4".into(), aspect: None, width: 64, height: 48, fps: 30,
        fps_num: Some(30), fps_den: Some(1), bitrate_mbps: 8.0,
    };
    let plan = build_effect_render_plan(48_000, &settings, &[recipe]).expect("fx04 plan");
    render_project_local_with_effects(
        &project, &media_root, &rendered, &root.join("fx04.wav"), None,
        RenderOptions { compare_mode: CompareMode::SwBitExact, preset: EncodePreset::Veryfast },
        Some(&plan),
    )
    .expect("render fx04 complex layers");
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
    assert!(mean > 1.0 && max > 8, "rendered fx04 stack must change frame: max={max} mean={mean:.3}");
    let _ = fs::remove_dir_all(&root);
}
