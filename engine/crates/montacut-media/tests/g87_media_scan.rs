use montacut_ir::model::{AssetStatus, PoolStatus, Project};
use montacut_media::probe::hash_file_streaming;
use montacut_media::relink_fs::scan_project_media_on_disk;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

fn temp_root(tag: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!(
        "montacut-g87-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(&root).unwrap();
    root
}

fn write_wav(path: &Path, freq: u32, ms: u32) {
    let sample_rate = 8000u32;
    let samples = sample_rate * ms / 1000;
    let mut data = Vec::with_capacity(samples as usize * 2);
    for i in 0..samples {
        let t = i as f32 / sample_rate as f32;
        let sample = ((t * freq as f32 * std::f32::consts::TAU).sin() * 12000.0) as i16;
        data.extend_from_slice(&sample.to_le_bytes());
    }
    let data_len = data.len() as u32;
    let mut bytes = Vec::new();
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&sample_rate.to_le_bytes());
    bytes.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    bytes.extend_from_slice(&2u16.to_le_bytes());
    bytes.extend_from_slice(&16u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_len.to_le_bytes());
    bytes.extend_from_slice(&data);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

fn fixture_project(entries: &[(&str, &str)]) -> Project {
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../fixtures/synthetic/exchange/mv_v0.project.json");
    let raw = fs::read(fixture).expect("fixture");
    let mut project: Project = serde_json::from_slice(&raw).expect("parse fixture");
    project.assets.truncate(entries.len());
    for (asset, (rel_path, sha)) in project.assets.iter_mut().zip(entries.iter()) {
        asset.rel_path = (*rel_path).to_string();
        asset.content_sha256 = (*sha).to_string();
        asset.pool_status = PoolStatus::ActiveValid;
        asset.status = AssetStatus::Online;
    }
    project
}

#[test]
fn missing_media_root_returns_offline_entries_with_root_warning() {
    let base = temp_root("root-missing");
    let root = base.join("detached-media"); // deliberately absent
    let project = fixture_project(&[("a.wav", "sha-a"), ("b.wav", "sha-b")]);
    let mut scanned = project.clone();
    let entries = scan_project_media_on_disk(&mut scanned, &root)
        .expect("missing root must still produce diagnostics instead of an error");
    assert_eq!(entries.len(), 2, "entries={entries:?}");
    assert!(entries
        .iter()
        .all(|e| e.new_status == AssetStatus::Offline));
    let json = serde_json::to_value(&entries).unwrap();
    assert!(
        json.as_array().unwrap().iter().all(|e| e
            .get("warning")
            .and_then(|w| w.as_str())
            .is_some_and(|w| w.contains("media_root"))),
        "root warning missing: {json}"
    );
    let _ = fs::remove_dir_all(&base);
}

#[test]
fn per_file_lookup_error_is_recorded_and_other_assets_still_scan() {
    let base = temp_root("file-error");
    let root = base.join("media");
    let good = root.join("good.wav");
    let bad = root.join("bad.wav");
    write_wav(&good, 440, 200);
    write_wav(&bad, 660, 200);
    let good_sha = hash_file_streaming(&good).unwrap();
    let bad_sha = hash_file_streaming(&bad).unwrap();
    fs::set_permissions(&bad, fs::Permissions::from_mode(0o000)).unwrap();
    let project = fixture_project(&[("good.wav", &good_sha), ("bad.wav", &bad_sha)]);
    let mut scanned = project;
    let entries = scan_project_media_on_disk(&mut scanned, &root)
        .expect("one unreadable file must not abort the whole scan");
    let _ = fs::set_permissions(&bad, fs::Permissions::from_mode(0o644));
    assert_eq!(entries.len(), 2, "entries={entries:?}");
    let good_entry = entries
        .iter()
        .find(|e| e.rel_path == "good.wav")
        .expect("good entry");
    let bad_entry = entries
        .iter()
        .find(|e| e.rel_path == "bad.wav")
        .expect("bad entry");
    assert_eq!(good_entry.new_status, AssetStatus::Online);
    assert_eq!(bad_entry.new_status, AssetStatus::Offline);
    let bad_json = serde_json::to_value(bad_entry).unwrap();
    assert!(
        bad_json
            .get("warning")
            .and_then(|w| w.as_str())
            .is_some_and(|w| !w.trim().is_empty()),
        "per-file warning missing: {bad_json}"
    );
    let _ = fs::remove_dir_all(&base);
}
