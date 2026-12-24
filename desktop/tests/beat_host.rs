use montacut_desktop_lib::beat_host::{
    BeatAnalysisOptions, BeatEditRequest, BeatPlanOptions, analyze_audio_file,
    analyze_request_for_project, inject_analysis_into_overrides, plan_energy_cuts,
    validate_master_wav_path,
};
use montacut_ir::model::{Beat, BeatKind, MarkerSource, Project};
use montacut_ir::time::{Fps, RationalTime};
use std::fs;
use std::io::Write;

fn write_click_track_wav(path: &std::path::Path, seconds: f64, bpm: f64) {
    let sr = 44_100u32;
    let total = (seconds * sr as f64) as usize;
    let mut samples = vec![0.0f32; total];
    let period = 60.0 / bpm;
    let mut k = 0usize;
    while (k as f64) * period < seconds {
        let t0 = k as f64 * period;
        let downbeat = k % 4 == 0;
        let amp = if downbeat { 0.85 } else { 0.35 };
        let start = (t0 * sr as f64) as usize;
        let click_len = (0.04 * sr as f64) as usize;
        for i in 0..click_len {
            if start + i >= total {
                break;
            }
            let t = i as f32 / sr as f32;
            let env = (-t * 55.0).exp();
            let wave = (2.0 * std::f32::consts::PI * 1100.0 * t).sin();
            samples[start + i] += amp * env * wave;
        }
        k += 1;
    }
    // Low energy first half, high energy second half (pad tone).
    for (i, s) in samples.iter_mut().enumerate() {
        let t = i as f32 / sr as f32;
        let amp = if (t as f64) < seconds * 0.5 { 0.04f32 } else { 0.22f32 };
        *s += amp * (2.0 * std::f32::consts::PI * 220.0 * t).sin();
        *s = s.clamp(-1.0, 1.0);
    }
    let data_len = total * 2;
    let mut f = fs::File::create(path).unwrap();
    f.write_all(b"RIFF").unwrap();
    f.write_all(&((36 + data_len) as u32).to_le_bytes()).unwrap();
    f.write_all(b"WAVEfmt ").unwrap();
    f.write_all(&16u32.to_le_bytes()).unwrap();
    f.write_all(&1u16.to_le_bytes()).unwrap();
    f.write_all(&1u16.to_le_bytes()).unwrap();
    f.write_all(&sr.to_le_bytes()).unwrap();
    f.write_all(&(sr * 2).to_le_bytes()).unwrap();
    f.write_all(&2u16.to_le_bytes()).unwrap();
    f.write_all(&16u16.to_le_bytes()).unwrap();
    f.write_all(b"data").unwrap();
    f.write_all(&(data_len as u32).to_le_bytes()).unwrap();
    for s in &samples {
        let v = (s * 32767.0).round() as i16;
        f.write_all(&v.to_le_bytes()).unwrap();
    }
}

#[test]
fn beat_analysis_detects_tempo_downbeats_and_energy_curve() {
    let dir = std::env::temp_dir().join(format!("montacut-beat-host-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let wav = dir.join("click120.wav");
    write_click_track_wav(&wav, 20.0, 120.0);
    let fps = Fps { num: 30, den: 1 };
    let analysis = analyze_audio_file(&wav, "ast_test", fps, 600, &BeatAnalysisOptions::default())
        .expect("analysis succeeds");
    let _ = fs::remove_file(&wav);

    assert!((analysis.bpm - 120.0).abs() <= 1.0, "bpm={}", analysis.bpm);
    assert!(analysis.beat_count >= 38, "beats={}", analysis.beat_count);
    assert!(analysis.downbeat_count >= 8, "downbeats={}", analysis.downbeat_count);
    assert_eq!(analysis.weak_count, analysis.beat_count - analysis.downbeat_count);
    assert!(analysis.bpm_confidence > 0.2, "confidence={}", analysis.bpm_confidence);
    assert!(analysis.total_ms > 0.0);

    // Beat timing accuracy against the synthetic 120 BPM grid (0, 0.5, 1.0, ...).
    let mut errors_ms: Vec<f64> = analysis
        .beats
        .iter()
        .map(|b| {
            let expected = (b.time_sec / 0.5).round() * 0.5;
            (b.time_sec - expected).abs() * 1000.0
        })
        .collect();
    errors_ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let median = errors_ms[errors_ms.len() / 2];
    assert!(median <= 25.0, "median error ms={median}");

    // Downbeat accents land on every 4th beat.
    let downbeat_mods: Vec<usize> = analysis
        .beats
        .iter()
        .enumerate()
        .filter(|(_, b)| b.is_downbeat)
        .map(|(i, _)| i % 4)
        .collect();
    assert!(downbeat_mods.iter().all(|m| *m == downbeat_mods[0]));

    let first_half: f64 = analysis
        .energy_curve
        .iter()
        .filter(|p| p.time_sec < 10.0)
        .map(|p| p.energy)
        .sum::<f64>()
        / 20.0;
    let second_half: f64 = analysis
        .energy_curve
        .iter()
        .filter(|p| p.time_sec >= 10.0)
        .map(|p| p.energy)
        .sum::<f64>()
        / 20.0;
    assert!(second_half > first_half, "energy first={first_half} second={second_half}");
}

#[test]
fn energy_plan_makes_high_energy_section_cut_shorter() {
    let dir = std::env::temp_dir().join(format!("montacut-beat-plan-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let wav = dir.join("click120b.wav");
    write_click_track_wav(&wav, 12.0, 120.0);
    let fps = Fps { num: 30, den: 1 };
    let analysis = analyze_audio_file(&wav, "ast_test", fps, 360, &BeatAnalysisOptions::default())
        .expect("analysis succeeds");
    let _ = fs::remove_file(&wav);

    let strong = plan_energy_cuts(
        &analysis,
        360,
        fps,
        &BeatPlanOptions {
            beat_sync: Some(true),
            energy_strength: Some(1.0),
            min_clip_sec: Some(0.5),
            max_clip_sec: Some(6.0),
            base_clip_sec: Some(2.0),
            max_cuts: None,
        },
    );
    let off = plan_energy_cuts(
        &analysis,
        360,
        fps,
        &BeatPlanOptions {
            beat_sync: Some(true),
            energy_strength: Some(0.0),
            min_clip_sec: Some(0.5),
            max_clip_sec: Some(6.0),
            base_clip_sec: Some(2.0),
            max_cuts: None,
        },
    );
    assert!(strong.total_cuts > 0);
    assert!(off.total_cuts > 0);
    assert!(strong.cuts.iter().all(|c| c.frame > 0 && c.frame < 360));
    // High-energy second half should have more cuts than the low-energy first half.
    let first_cuts = strong.cuts.iter().filter(|c| c.frame < 180).count();
    let second_cuts = strong.cuts.iter().filter(|c| c.frame >= 180).count();
    assert!(
        second_cuts > first_cuts,
        "first={first_cuts} second={second_cuts}"
    );
    assert!(strong.avg_cut_sec <= off.avg_cut_sec + 0.5);
}


fn load_fixture_project() -> Project {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/synthetic/exchange/mv_v0.project.json");
    serde_json::from_slice(&fs::read(path).expect("fixture readable")).expect("fixture parses")
}

#[test]
fn beat_analysis_maps_clip_trim_offset_to_timeline() {
    let dir = std::env::temp_dir().join(format!("montacut-beat-map-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let wav = dir.join("click120.wav");
    write_click_track_wav(&wav, 12.0, 120.0);

    let mut project = load_fixture_project();
    for asset in &mut project.assets {
        if asset.asset_id == "ast_master_audio" {
            asset.rel_path = "click120.wav".into();
        }
    }
    for clip in &mut project.timeline.clips {
        if clip.clip_id == "clp_master_audio" {
            // Timeline [300,450) = 10s..15s, source starts at 5s (120 BPM beat).
            clip.tl_range.start = RationalTime::new(300, 30, 1);
            clip.tl_range.end = RationalTime::new(450, 30, 1);
            clip.src_range.start = RationalTime::new(240_000, 48_000, 1);
            clip.src_range.end = RationalTime::new(480_000, 48_000, 1);
        }
    }
    let req = BeatEditRequest {
        asset_id: None,
        clip_id: Some("clp_master_audio".into()),
        options: BeatAnalysisOptions::default(),
        plan_options: BeatPlanOptions::default(),
        operations: vec![],
    };
    let analysis = analyze_request_for_project(
        &project,
        Some(&dir),
        Some(&dir),
        &req,
    )
    .expect("analysis succeeds");
    assert!(!analysis.beats.is_empty());
    assert!(
        analysis
            .beats
            .iter()
            .all(|b| b.frame >= 300 && b.frame <= 450),
        "beats must map inside clip timeline range"
    );
    let first_frame = analysis.beats[0].frame;
    assert!(
        (300..=318).contains(&first_frame),
        "source clip beats should map from timeline 300f, got {first_frame}; frames={:?}",
        analysis.beats.iter().map(|b| b.frame).collect::<Vec<_>>()
    );
    assert!(
        analysis.energy_curve.iter().any(|p| p.frame >= 300),
        "energy curve must be in timeline coordinates"
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn beat_analysis_does_not_truncate_long_song_to_target_duration() {
    let dir = std::env::temp_dir().join(format!("montacut-beat-long-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let wav = dir.join("click120.wav");
    write_click_track_wav(&wav, 12.0, 120.0);
    let fps = Fps { num: 30, den: 1 };
    let analysis = analyze_audio_file(
        &wav,
        "ast_test",
        fps,
        90,
        &BeatAnalysisOptions::default(),
    )
    .expect("analysis succeeds");
    assert!(
        analysis.duration_sec > 11.5,
        "full song should be decoded, got {}",
        analysis.duration_sec
    );
    assert!(analysis.bpm > 118.0 && analysis.bpm < 122.0);
    let _ = fs::remove_file(&wav);
}

#[test]
fn validate_master_wav_path_rejects_unsafe_or_missing_paths() {
    assert!(validate_master_wav_path("").is_err());
    assert!(validate_master_wav_path("-i").is_err());
    assert!(validate_master_wav_path("concat:a.wav|b.wav").is_err());
    assert!(validate_master_wav_path("file:///tmp/a.wav").is_err());
    assert!(validate_master_wav_path("/definitely/missing.wav").is_err());

    let dir = std::env::temp_dir().join(format!("montacut-beat-path-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let wav = dir.join("ok.wav");
    write_click_track_wav(&wav, 1.0, 120.0);
    let canonical = validate_master_wav_path(&wav.to_string_lossy()).expect("valid path");
    assert!(canonical.is_absolute());
    assert_eq!(canonical, fs::canonicalize(&wav).unwrap());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn inject_analysis_respects_include_beats_and_existing_override_ids() {
    let dir = std::env::temp_dir().join(format!("montacut-beat-inject-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let wav = dir.join("click120.wav");
    write_click_track_wav(&wav, 8.0, 120.0);
    let fps = Fps { num: 30, den: 1 };
    let analysis = analyze_audio_file(&wav, "ast_test", fps, 240, &BeatAnalysisOptions::default())
        .expect("analysis succeeds");
    let _ = fs::remove_file(&wav);

    let mut energy_only = montacut_solver::Stage1Overrides::default();
    inject_analysis_into_overrides(&analysis, fps, &mut energy_only, Some(0.5), false);
    assert!(energy_only.manual_beats.is_empty());
    assert!(!energy_only.energy_curve.is_empty());
    assert_eq!(energy_only.energy_strength_milli, 500);

    let first_beat_id = analysis.beats[0].beat_id.clone();
    let existing = Beat {
        beat_id: first_beat_id.clone(),
        kind: BeatKind::ChoreoCue,
        time: RationalTime::new(7, 30, 1),
        bar_index: None,
        beat_in_bar: None,
        is_downbeat: None,
        cut_intent: true,
        source: MarkerSource::Manual,
        human_verified: true,
    };
    let mut with_beats = montacut_solver::Stage1Overrides::default();
    with_beats.manual_beats.push(existing.clone());
    inject_analysis_into_overrides(&analysis, fps, &mut with_beats, Some(0.6), true);
    let kept: Vec<&Beat> = with_beats
        .manual_beats
        .iter()
        .filter(|b| b.beat_id == first_beat_id)
        .collect();
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].source, MarkerSource::Manual);
    assert_eq!(kept[0].time.num, 7);
    assert!(with_beats
        .manual_beats
        .iter()
        .any(|b| b.source == MarkerSource::Auto && !b.human_verified));
}
