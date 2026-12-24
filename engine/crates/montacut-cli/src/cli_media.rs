//! CLI subcommands for real local media: `ingest`, `relink`, `render`, `verify-render`.

use montacut_core::relink::RelinkError;
use montacut_core::store::ProjectStore;
use montacut_ir::model::{
    AssetRole, BeatGridStatus, CumulativeProtectedSet, LockEntry, Markers, MediaKind, Project,
    RenderRecipe, SCHEMA_VERSION, TimelineState, Track, TrackKind,
};
use montacut_media::MediaError;
use montacut_media::probe::{IngestManifest, ingest_manifest};
use montacut_media::proxy::{generate_proxy, generate_waveform};
use montacut_media::recipe::CompareMode;
use montacut_media::relink_fs::probe_relink_candidate;
use montacut_media::render::{
    EncodePreset, RenderOptions, render_project_local, replay_recipe_local,
};
use montacut_media::verify::{VerifyRenderConfig, verify_render_pair};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};

fn print_json(v: &Value, pretty: bool) {
    let text = if pretty {
        serde_json::to_string_pretty(v).expect("serialize JSON")
    } else {
        serde_json::to_string(v).expect("serialize JSON")
    };
    println!("{text}");
}

fn media_err_exit_code(e: &MediaError) -> i32 {
    match e {
        MediaError::PreRenderBlocked(_)
        | MediaError::Relink(RelinkError::Rejected(_))
        | MediaError::PathEscape(_)
        | MediaError::RecipeMismatch(_)
        | MediaError::VerifyMismatch(_)
        | MediaError::PtsInvalid(_)
        | MediaError::EmptyFile(_)
        | MediaError::SourceChanged(_) => 2,
        _ => 1,
    }
}

fn media_err_json(e: &MediaError) -> Value {
    match e {
        MediaError::PreRenderBlocked(diags) => json!({
            "ok": false,
            "blocked": true,
            "error": e.to_string(),
            "diagnostics": diags,
        }),
        MediaError::Relink(RelinkError::Rejected(reason)) => json!({
            "ok": false,
            "rejected": reason,
            "error": e.to_string(),
        }),
        other => json!({
            "ok": false,
            "error": other.to_string(),
        }),
    }
}

fn atomic_write_json<T: serde::Serialize>(
    path: &Path,
    val: &T,
    pretty: bool,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("create_dir_all {}: {e}", parent.display()))?;
    }
    let bytes = if pretty {
        serde_json::to_vec_pretty(val)
    } else {
        serde_json::to_vec(val)
    }
    .map_err(|e| format!("serialize JSON: {e}"))?;
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| format!("invalid path filename: {}", path.display()))?;
    let tmp = path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(format!(".{name}.tmp.{}", std::process::id()));
    fs::write(&tmp, &bytes).map_err(|e| format!("write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("rename {}: {e}", path.display()))?;
    Ok(())
}

pub fn run_ingest(args: &[String]) -> Result<i32, String> {
    let mut media_root: Option<PathBuf> = None;
    let mut manifest_p: Option<PathBuf> = None;
    let mut out_project: Option<PathBuf> = None;
    let mut cache_dir: Option<PathBuf> = None;
    let mut proxies = false;
    let mut waveforms = true;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--media-root" => {
                i += 1;
                media_root = Some(PathBuf::from(args.get(i).ok_or("--media-root needs path")?));
            }
            "--manifest" => {
                i += 1;
                manifest_p = Some(PathBuf::from(args.get(i).ok_or("--manifest needs path")?));
            }
            "--out-project" => {
                i += 1;
                out_project = Some(PathBuf::from(
                    args.get(i).ok_or("--out-project needs path")?,
                ));
            }
            "--cache-dir" => {
                i += 1;
                cache_dir = Some(PathBuf::from(args.get(i).ok_or("--cache-dir needs path")?));
            }
            "--proxies" => proxies = true,
            "--waveforms" => waveforms = true,
            "--no-waveforms" => waveforms = false,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for ingest: {other}")),
        }
        i += 1;
    }

    let media_root = media_root.ok_or("ingest requires --media-root")?;
    let manifest_p = manifest_p.ok_or("ingest requires --manifest")?;
    let out_project = out_project.ok_or("ingest requires --out-project")?;

    let raw = fs::read(&manifest_p)
        .map_err(|e| format!("read manifest {}: {e}", manifest_p.display()))?;
    let mut manifest: IngestManifest = serde_json::from_slice(&raw)
        .map_err(|e| format!("parse manifest {}: {e}", manifest_p.display()))?;
    manifest.media_root = media_root.clone();

    let mut report = match ingest_manifest(&manifest) {
        Ok(r) => r,
        Err(e) => {
            print_json(&media_err_json(&e), pretty);
            return Ok(media_err_exit_code(&e));
        }
    };

    let resolved_cache = cache_dir.unwrap_or_else(|| {
        std::env::var("MONTACUT_U05_CACHE")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                out_project
                    .parent()
                    .unwrap_or_else(|| Path::new("."))
                    .join("cache")
            })
    });

    let mut proxies_generated = 0usize;
    let mut waveforms_generated = 0usize;

    if proxies || waveforms {
        for asset in &mut report.assets {
            let abs = media_root.join(&asset.rel_path);
            if proxies && asset.media_kind == MediaKind::Video {
                match generate_proxy(&abs, asset, manifest.sequence.fps, &resolved_cache) {
                    Ok((_, sidecar)) => {
                        asset.proxy_map_ref = Some(sidecar.proxy_rel_path);
                        proxies_generated += 1;
                    }
                    Err(e) => {
                        print_json(&media_err_json(&e), pretty);
                        return Ok(media_err_exit_code(&e));
                    }
                }
            }
            if waveforms && (asset.media_kind == MediaKind::Audio || asset.embedded_audio_present) {
                if let Err(e) = generate_waveform(&abs, asset, &resolved_cache) {
                    print_json(&media_err_json(&e), pretty);
                    return Ok(media_err_exit_code(&e));
                }
                waveforms_generated += 1;
            }
        }
    }

    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: manifest.project_id.clone(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets: report.assets.clone(),
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence: manifest.sequence,
            tracks: vec![
                Track {
                    track_id: "trk_v1".into(),
                    kind: TrackKind::VideoPrimary,
                    order: 0,
                    magnetic_mode: true,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
                Track {
                    track_id: "trk_a_master".into(),
                    kind: TrackKind::AudioMaster,
                    order: 1,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
            ],
            clips: Vec::new(),
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::Missing,
                beats: Vec::new(),
                song_sections: Vec::new(),
                vocal_sync_anchors: Vec::new(),
                dialogue_segments: Vec::new(),
                dialogue_pauses: Vec::new(),
                reversal_points: Vec::new(),
            },
        },
        lock_table: Vec::<LockEntry>::new(),
        cumulative_protected_set: CumulativeProtectedSet {
            as_of_rev: 0,
            protected_lock_id_set: Vec::new(),
            entries: Vec::new(),
        },
        marker_layer: Default::default(),
    };

    atomic_write_json(&out_project, &project, pretty)?;
    print_json(
        &json!({
            "ok": true,
            "project_id": project.project_id,
            "assets_count": project.assets.len(),
            "proxies_generated": proxies_generated,
            "waveforms_generated": waveforms_generated,
            "out_project": out_project,
            "assets": project.assets,
        }),
        pretty,
    );
    Ok(0)
}

pub fn run_relink(args: &[String]) -> Result<i32, String> {
    let mut store_dir: Option<PathBuf> = None;
    let mut media_root: Option<PathBuf> = None;
    let mut asset_id: Option<String> = None;
    let mut candidate_rel: Option<String> = None;
    let mut no_snapshot = false;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--store" => {
                i += 1;
                store_dir = Some(PathBuf::from(args.get(i).ok_or("--store needs path")?));
            }
            "--media-root" => {
                i += 1;
                media_root = Some(PathBuf::from(args.get(i).ok_or("--media-root needs path")?));
            }
            "--asset-id" => {
                i += 1;
                asset_id = Some(args.get(i).ok_or("--asset-id needs value")?.clone());
            }
            "--file" => {
                i += 1;
                candidate_rel = Some(args.get(i).ok_or("--file needs relative path")?.clone());
            }
            "--no-snapshot" => no_snapshot = true,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for relink: {other}")),
        }
        i += 1;
    }

    let store_dir = store_dir.ok_or("relink requires --store")?;
    let media_root = media_root.ok_or("relink requires --media-root")?;
    let asset_id = asset_id.ok_or("relink requires --asset-id")?;
    let candidate_rel = candidate_rel.ok_or("relink requires --file")?;

    let candidate = match probe_relink_candidate(&media_root, &candidate_rel) {
        Ok(c) => c,
        Err(e) => {
            print_json(&media_err_json(&e), pretty);
            return Ok(media_err_exit_code(&e));
        }
    };

    let (mut store, mut session, _open_rep) = ProjectStore::open_store(&store_dir)
        .map_err(|e| format!("open store {}: {e}", store_dir.display()))?;

    match store.commit_relink_asset(&mut session, &asset_id, &candidate, !no_snapshot) {
        Ok(report) => {
            print_json(
                &json!({
                    "ok": true,
                    "report": report,
                    "audit_seq": session.project().audit_seq,
                }),
                pretty,
            );
            Ok(0)
        }
        Err(e) => {
            let m_err = MediaError::Store(e);
            if let MediaError::Store(montacut_core::StoreError::Relink(re)) = m_err {
                let wrap = MediaError::Relink(re);
                print_json(&media_err_json(&wrap), pretty);
                return Ok(media_err_exit_code(&wrap));
            }
            print_json(&media_err_json(&m_err), pretty);
            Ok(media_err_exit_code(&m_err))
        }
    }
}

pub fn run_render(args: &[String]) -> Result<i32, String> {
    let mut project_p: Option<PathBuf> = None;
    let mut store_dir: Option<PathBuf> = None;
    let mut media_root: Option<PathBuf> = None;
    let mut out_mp4: Option<PathBuf> = None;
    let mut out_wav: Option<PathBuf> = None;
    let mut out_recipe: Option<PathBuf> = None;
    let mut replay_recipe_p: Option<PathBuf> = None;
    let mut mode = CompareMode::SwBitExact;
    let mut preset = EncodePreset::Medium;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--project" => {
                i += 1;
                project_p = Some(PathBuf::from(args.get(i).ok_or("--project needs path")?));
            }
            "--store" => {
                i += 1;
                store_dir = Some(PathBuf::from(args.get(i).ok_or("--store needs path")?));
            }
            "--media-root" => {
                i += 1;
                media_root = Some(PathBuf::from(args.get(i).ok_or("--media-root needs path")?));
            }
            "--out-mp4" => {
                i += 1;
                out_mp4 = Some(PathBuf::from(args.get(i).ok_or("--out-mp4 needs path")?));
            }
            "--out-wav" => {
                i += 1;
                out_wav = Some(PathBuf::from(args.get(i).ok_or("--out-wav needs path")?));
            }
            "--out-recipe" => {
                i += 1;
                out_recipe = Some(PathBuf::from(args.get(i).ok_or("--out-recipe needs path")?));
            }
            "--replay-recipe" => {
                i += 1;
                replay_recipe_p = Some(PathBuf::from(
                    args.get(i).ok_or("--replay-recipe needs path")?,
                ));
            }
            "--mode" => {
                i += 1;
                let s = args.get(i).ok_or("--mode needs value")?;
                mode = CompareMode::parse(s).map_err(|e| e.to_string())?;
            }
            "--preset" => {
                i += 1;
                let s = args.get(i).ok_or("--preset needs value")?;
                preset = EncodePreset::parse(s).map_err(|e| e.to_string())?;
            }
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for render: {other}")),
        }
        i += 1;
    }

    let media_root = media_root.ok_or("render requires --media-root")?;
    let out_mp4 = out_mp4.ok_or("render requires --out-mp4")?;
    let out_wav = out_wav.ok_or("render requires --out-wav")?;

    let project: Project = match (project_p, store_dir) {
        (Some(p), None) => {
            serde_json::from_slice(&fs::read(&p).map_err(|e| format!("read {}: {e}", p.display()))?)
                .map_err(|e| format!("parse {}: {e}", p.display()))?
        }
        (None, Some(s)) => {
            let (_, sess, _) = ProjectStore::open_store(&s)
                .map_err(|e| format!("open store {}: {e}", s.display()))?;
            sess.project().clone()
        }
        _ => return Err("render requires exactly one of --project or --store".into()),
    };

    let opts = RenderOptions {
        compare_mode: mode,
        preset,
    };

    let result = if let Some(rp) = replay_recipe_p {
        let recipe: RenderRecipe = serde_json::from_slice(
            &fs::read(&rp).map_err(|e| format!("read {}: {e}", rp.display()))?,
        )
        .map_err(|e| format!("parse {}: {e}", rp.display()))?;
        replay_recipe_local(&project, &recipe, &media_root, &out_mp4, &out_wav, opts)
    } else {
        render_project_local(
            &project,
            &media_root,
            &out_mp4,
            &out_wav,
            out_recipe.as_deref(),
            opts,
        )
    };

    match result {
        Ok(artifact) => {
            print_json(
                &json!({
                    "ok": true,
                    "artifact": artifact,
                }),
                pretty,
            );
            Ok(0)
        }
        Err(e) => {
            print_json(&media_err_json(&e), pretty);
            Ok(media_err_exit_code(&e))
        }
    }
}

pub fn run_verify_render(args: &[String]) -> Result<i32, String> {
    let mut run_a_mp4: Option<PathBuf> = None;
    let mut run_a_wav: Option<PathBuf> = None;
    let mut run_b_mp4: Option<PathBuf> = None;
    let mut run_b_wav: Option<PathBuf> = None;
    let mut project_p: Option<PathBuf> = None;
    let mut recipe_p: Option<PathBuf> = None;
    let mut media_root: Option<PathBuf> = None;
    let mut mode: Option<CompareMode> = None;
    let mut master_wav: Option<PathBuf> = None;
    let mut forbidden_tones: Vec<f64> = Vec::new();
    let mut check_synthetic_cuts = false;
    let mut out_p: Option<PathBuf> = None;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--run-a-mp4" => {
                i += 1;
                run_a_mp4 = Some(PathBuf::from(args.get(i).ok_or("--run-a-mp4 needs path")?));
            }
            "--run-a-wav" => {
                i += 1;
                run_a_wav = Some(PathBuf::from(args.get(i).ok_or("--run-a-wav needs path")?));
            }
            "--run-b-mp4" => {
                i += 1;
                run_b_mp4 = Some(PathBuf::from(args.get(i).ok_or("--run-b-mp4 needs path")?));
            }
            "--run-b-wav" => {
                i += 1;
                run_b_wav = Some(PathBuf::from(args.get(i).ok_or("--run-b-wav needs path")?));
            }
            "--project" => {
                i += 1;
                project_p = Some(PathBuf::from(args.get(i).ok_or("--project needs path")?));
            }
            "--recipe" => {
                i += 1;
                recipe_p = Some(PathBuf::from(args.get(i).ok_or("--recipe needs path")?));
            }
            "--media-root" => {
                i += 1;
                media_root = Some(PathBuf::from(args.get(i).ok_or("--media-root needs path")?));
            }
            "--mode" => {
                i += 1;
                let s = args.get(i).ok_or("--mode needs value")?;
                mode = Some(CompareMode::parse(s).map_err(|e| e.to_string())?);
            }
            "--master-wav" => {
                i += 1;
                master_wav = Some(PathBuf::from(args.get(i).ok_or("--master-wav needs path")?));
            }
            "--forbidden-tone" => {
                i += 1;
                let hz: f64 = args
                    .get(i)
                    .ok_or("--forbidden-tone needs Hz value")?
                    .parse()
                    .map_err(|e| format!("invalid --forbidden-tone: {e}"))?;
                forbidden_tones.push(hz);
            }
            "--check-synthetic-cuts" => check_synthetic_cuts = true,
            "--out" => {
                i += 1;
                out_p = Some(PathBuf::from(args.get(i).ok_or("--out needs path")?));
            }
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for verify-render: {other}")),
        }
        i += 1;
    }

    let run_a_mp4 = run_a_mp4.ok_or("verify-render requires --run-a-mp4")?;
    let run_a_wav = run_a_wav.ok_or("verify-render requires --run-a-wav")?;
    let run_b_mp4 = run_b_mp4.ok_or("verify-render requires --run-b-mp4")?;
    let run_b_wav = run_b_wav.ok_or("verify-render requires --run-b-wav")?;
    let project_p = project_p.ok_or("verify-render requires --project")?;
    let recipe_p = recipe_p.ok_or("verify-render requires --recipe")?;
    let media_root = media_root.ok_or("verify-render requires --media-root")?;

    let project: Project = serde_json::from_slice(
        &fs::read(&project_p).map_err(|e| format!("read {}: {e}", project_p.display()))?,
    )
    .map_err(|e| format!("parse {}: {e}", project_p.display()))?;
    let recipe: RenderRecipe = serde_json::from_slice(
        &fs::read(&recipe_p).map_err(|e| format!("read {}: {e}", recipe_p.display()))?,
    )
    .map_err(|e| format!("parse {}: {e}", recipe_p.display()))?;

    // Check unused import guard: keep AssetRole referenced only if needed (none here).
    let _ = AssetRole::MasterAudio;

    let report = match verify_render_pair(
        &run_a_mp4,
        &run_a_wav,
        &run_b_mp4,
        &run_b_wav,
        &project,
        &recipe,
        &media_root,
        &VerifyRenderConfig {
            mode,
            master_wav,
            forbidden_tones_hz: forbidden_tones,
            check_synthetic_cuts,
        },
    ) {
        Ok(r) => r,
        Err(e) => {
            print_json(&media_err_json(&e), pretty);
            return Ok(media_err_exit_code(&e));
        }
    };

    if let Some(out) = &out_p {
        atomic_write_json(out, &report, pretty)?;
    }
    let val = serde_json::to_value(&report).map_err(|e| e.to_string())?;
    print_json(&val, pretty);
    Ok(if report.passed { 0 } else { 2 })
}
