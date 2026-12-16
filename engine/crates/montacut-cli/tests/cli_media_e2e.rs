use montacut_core::store::ProjectStore;
use montacut_ir::model::{Project, RenderRecipe};
use montacut_ir::synthetic::SpecimenSpec;
use montacut_media::synthetic::{build_real_mv_v2_project, generate_mv_fixtures};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn cli_bin() -> &'static str {
    env!("CARGO_BIN_EXE_montacut-cli")
}

fn u05_cache_root() -> PathBuf {
    let p = std::env::var_os("MONTACUT_U05_CACHE")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("MONTACUT_RUNTIME_CACHE")
                .filter(|v| !v.is_empty())
                .map(|v| PathBuf::from(v).join("u05"))
        })
        .unwrap_or_else(|| std::env::temp_dir().join("montacut-runtime-cache/u05"));
    fs::create_dir_all(&p).unwrap();
    p
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .unwrap()
}

fn copy_dir_recursive(src: &Path, dst: &Path) {
    fs::create_dir_all(dst).unwrap();
    for entry in fs::read_dir(src).unwrap() {
        let entry = entry.unwrap();
        let ty = entry.file_type().unwrap();
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &target);
        } else if ty.is_file() {
            fs::copy(entry.path(), &target).unwrap();
        }
    }
}

#[test]
fn cli_media_ingest_relink_render_verify_replay_e2e() {
    // Verify backward-compatible no-arg banner.
    let banner = Command::new(cli_bin()).output().unwrap();
    assert!(banner.status.success());
    assert_eq!(
        String::from_utf8_lossy(&banner.stdout).trim(),
        "montacut-cli 0.1.0 (ir 0.1.0)"
    );

    let cache = u05_cache_root();
    let e2e_root = cache.join("sandbox-relink/cli_e2e");
    if e2e_root.exists() {
        fs::remove_dir_all(&e2e_root).unwrap();
    }
    fs::create_dir_all(&e2e_root).unwrap();

    let base_mv = cache.join("synthetic-media/mv");
    let spec_text =
        fs::read_to_string(repo_root().join("fixtures/synthetic/spec/mv.spec.json")).unwrap();
    let spec = SpecimenSpec::parse(&spec_text).unwrap();
    let (manifest, ingest) = generate_mv_fixtures(&base_mv, &spec, true).unwrap();

    let media_root = e2e_root.join("media");
    copy_dir_recursive(&base_mv, &media_root);
    fs::create_dir_all(media_root.join("quarantine")).unwrap();

    let manifest_p = e2e_root.join("manifest.json");
    fs::write(&manifest_p, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();

    // 1. CLI `ingest --proxies --waveforms` -> exit 0
    let ingested_proj_p = e2e_root.join("ingested_project.json");
    let out_ingest = Command::new(cli_bin())
        .args([
            "ingest",
            "--media-root",
            media_root.to_str().unwrap(),
            "--manifest",
            manifest_p.to_str().unwrap(),
            "--out-project",
            ingested_proj_p.to_str().unwrap(),
            "--cache-dir",
            e2e_root.join("cache").to_str().unwrap(),
            "--proxies",
            "--waveforms",
            "--pretty",
        ])
        .output()
        .unwrap();
    assert_eq!(
        out_ingest.status.code(),
        Some(0),
        "ingest stderr: {}",
        String::from_utf8_lossy(&out_ingest.stderr)
    );
    let ing_json: Value = serde_json::from_slice(&out_ingest.stdout).unwrap();
    assert_eq!(ing_json["ok"], true);
    assert_eq!(ing_json["proxies_generated"], 13);
    assert_eq!(ing_json["waveforms_generated"], 16);
    assert!(ingested_proj_p.exists());

    // Prepare full MV V2 project store for relink & render tests.
    let v2_proj = build_real_mv_v2_project(&spec, &ingest);
    let v2_proj_p = e2e_root.join("mv_v2_project.json");
    fs::write(&v2_proj_p, serde_json::to_vec_pretty(&v2_proj).unwrap()).unwrap();
    let store_dir = e2e_root.join("store");
    ProjectStore::init_from_project_file(&store_dir, &v2_proj_p).unwrap();

    // Move ast_end_L.mp4 -> CLI render must fail exit 2 with 0 output files.
    fs::rename(
        media_root.join("src/ast_end_L.mp4"),
        media_root.join("quarantine/moved_L.mp4"),
    )
    .unwrap();
    let blk_mp4 = e2e_root.join("blk.mp4");
    let blk_wav = e2e_root.join("blk.wav");
    let out_blk = Command::new(cli_bin())
        .args([
            "render",
            "--store",
            store_dir.to_str().unwrap(),
            "--media-root",
            media_root.to_str().unwrap(),
            "--out-mp4",
            blk_mp4.to_str().unwrap(),
            "--out-wav",
            blk_wav.to_str().unwrap(),
            "--preset",
            "veryfast",
        ])
        .output()
        .unwrap();
    assert_eq!(out_blk.status.code(), Some(2));
    assert!(!blk_mp4.exists() && !blk_wav.exists());

    // 2. CLI `relink` wrong file -> exit 2 (HashMismatch)
    let out_bad_rel = Command::new(cli_bin())
        .args([
            "relink",
            "--store",
            store_dir.to_str().unwrap(),
            "--media-root",
            media_root.to_str().unwrap(),
            "--asset-id",
            "ast_end_L",
            "--file",
            "src/ast_intro_I.mp4",
        ])
        .output()
        .unwrap();
    assert_eq!(out_bad_rel.status.code(), Some(2));

    // CLI `relink` valid file -> exit 0
    let out_ok_rel = Command::new(cli_bin())
        .args([
            "relink",
            "--store",
            store_dir.to_str().unwrap(),
            "--media-root",
            media_root.to_str().unwrap(),
            "--asset-id",
            "ast_end_L",
            "--file",
            "quarantine/moved_L.mp4",
        ])
        .output()
        .unwrap();
    assert_eq!(out_ok_rel.status.code(), Some(0));

    // 3. CLI `render` Run A (saving recipe) & Run B -> exit 0
    let recipe_p = e2e_root.join("mv_v2.recipe.json");
    let run_a_mp4 = e2e_root.join("run_a.mp4");
    let run_a_wav = e2e_root.join("run_a.wav");
    let run_b_mp4 = e2e_root.join("run_b.mp4");
    let run_b_wav = e2e_root.join("run_b.wav");

    let r_a = Command::new(cli_bin())
        .args([
            "render",
            "--store",
            store_dir.to_str().unwrap(),
            "--media-root",
            media_root.to_str().unwrap(),
            "--out-mp4",
            run_a_mp4.to_str().unwrap(),
            "--out-wav",
            run_a_wav.to_str().unwrap(),
            "--out-recipe",
            recipe_p.to_str().unwrap(),
            "--mode",
            "sw-bitexact",
            "--preset",
            "veryfast",
        ])
        .output()
        .unwrap();
    assert_eq!(
        r_a.status.code(),
        Some(0),
        "render A failed: {}",
        String::from_utf8_lossy(&r_a.stdout)
    );

    let r_b = Command::new(cli_bin())
        .args([
            "render",
            "--store",
            store_dir.to_str().unwrap(),
            "--media-root",
            media_root.to_str().unwrap(),
            "--out-mp4",
            run_b_mp4.to_str().unwrap(),
            "--out-wav",
            run_b_wav.to_str().unwrap(),
            "--mode",
            "sw-bitexact",
            "--preset",
            "veryfast",
        ])
        .output()
        .unwrap();
    assert_eq!(r_b.status.code(), Some(0));

    // Re-export project JSON after relink so project JSON has updated rel_path for verify-render.
    let (_, post_sess, _) = ProjectStore::open_store(&store_dir).unwrap();
    let post_proj: Project = post_sess.project().clone();
    let post_proj_p = e2e_root.join("post_relink_project.json");
    fs::write(&post_proj_p, serde_json::to_vec_pretty(&post_proj).unwrap()).unwrap();

    // 4. CLI `render --replay-recipe` offline -> identical bytes & tampered recipe rejected (exit 2).
    let rep_mp4 = e2e_root.join("replay.mp4");
    let rep_wav = e2e_root.join("replay.wav");
    let r_rep = Command::new(cli_bin())
        .args([
            "render",
            "--project",
            post_proj_p.to_str().unwrap(),
            "--media-root",
            media_root.to_str().unwrap(),
            "--replay-recipe",
            recipe_p.to_str().unwrap(),
            "--out-mp4",
            rep_mp4.to_str().unwrap(),
            "--out-wav",
            rep_wav.to_str().unwrap(),
            "--mode",
            "sw-bitexact",
            "--preset",
            "veryfast",
        ])
        .output()
        .unwrap();
    assert_eq!(r_rep.status.code(), Some(0));

    let mut bad_rec: RenderRecipe = serde_json::from_slice(&fs::read(&recipe_p).unwrap()).unwrap();
    let flip = if bad_rec.recipe_hash.ends_with('a') {
        'b'
    } else {
        'a'
    };
    bad_rec.recipe_hash.pop();
    bad_rec.recipe_hash.push(flip);
    let bad_rec_p = e2e_root.join("tampered.recipe.json");
    fs::write(&bad_rec_p, serde_json::to_vec_pretty(&bad_rec).unwrap()).unwrap();
    let bad_rep_mp4 = e2e_root.join("bad_replay.mp4");
    let bad_rep_wav = e2e_root.join("bad_replay.wav");
    let r_bad_rep = Command::new(cli_bin())
        .args([
            "render",
            "--project",
            post_proj_p.to_str().unwrap(),
            "--media-root",
            media_root.to_str().unwrap(),
            "--replay-recipe",
            bad_rec_p.to_str().unwrap(),
            "--out-mp4",
            bad_rep_mp4.to_str().unwrap(),
            "--out-wav",
            bad_rep_wav.to_str().unwrap(),
            "--preset",
            "veryfast",
        ])
        .output()
        .unwrap();
    assert_eq!(r_bad_rep.status.code(), Some(2));
    assert!(!bad_rep_mp4.exists() && !bad_rep_wav.exists());

    // 5. CLI `verify-render` -> exit 0 + report JSON written.
    let rep_json_p = e2e_root.join("verify_report.json");
    let v_out = Command::new(cli_bin())
        .args([
            "verify-render",
            "--run-a-mp4",
            run_a_mp4.to_str().unwrap(),
            "--run-a-wav",
            run_a_wav.to_str().unwrap(),
            "--run-b-mp4",
            run_b_mp4.to_str().unwrap(),
            "--run-b-wav",
            run_b_wav.to_str().unwrap(),
            "--project",
            post_proj_p.to_str().unwrap(),
            "--recipe",
            recipe_p.to_str().unwrap(),
            "--media-root",
            media_root.to_str().unwrap(),
            "--mode",
            "sw-bitexact",
            "--master-wav",
            media_root
                .join("src/ast_master_audio.wav")
                .to_str()
                .unwrap(),
            "--forbidden-tone",
            "1760",
            "--forbidden-tone",
            "880",
            "--forbidden-tone",
            "440",
            "--check-synthetic-cuts",
            "--out",
            rep_json_p.to_str().unwrap(),
            "--pretty",
        ])
        .output()
        .unwrap();
    assert_eq!(
        v_out.status.code(),
        Some(0),
        "verify-render failed: {}",
        String::from_utf8_lossy(&v_out.stdout)
    );
    let rep_val: Value = serde_json::from_slice(&fs::read(&rep_json_p).unwrap()).unwrap();
    assert_eq!(rep_val["passed"], true);
    assert_eq!(rep_val["mp4_bytes_equal"], true);
    assert_eq!(rep_val["wav_bytes_equal"], true);
    assert_eq!(rep_val["master_pcm_max_abs_diff"], 0);
    assert_eq!(rep_val["cut_boundary_max_frame_diff"], 0);
}
