use montacut_desktop_lib::beat_host::{
    BeatAnalysisOptions, BeatPlanOptions, analyze_audio_file, plan_energy_cuts,
};
use montacut_ir::time::Fps;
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
