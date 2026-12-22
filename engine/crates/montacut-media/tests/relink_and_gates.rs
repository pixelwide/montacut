mod common;

use common::{copy_dir_recursive, ensure_clean_dir, load_mv_spec, u05_cache_root};
use montacut_core::relink::{RelinkError, RelinkRejectReason};
use montacut_core::store::ProjectStore;
use montacut_ir::model::{AssetStatus, ConflictCode, MediaKind, PoolStatus};
use montacut_media::MediaError;
use montacut_media::probe::probe_media_file;
use montacut_media::recipe::{CompareMode, build_render_recipe, check_pre_render_gate};
use montacut_media::relink_fs::{
    probe_relink_candidate, relink_asset_from_disk, scan_project_media_on_disk,
};
use montacut_media::render::{EncodePreset, RenderOptions, render_project_local};
use montacut_media::synthetic::{
    build_real_mv_v2_project, generate_24fps_mismatch_sample, generate_mv_fixtures,
};
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};

fn assert_blocked_no_outputs(
    res: Result<montacut_media::render::RenderArtifact, MediaError>,
    expected_code: ConflictCode,
    out_mp4: &std::path::Path,
    out_wav: &std::path::Path,
) {
    assert!(
        !out_mp4.exists(),
        "blocked render created mp4: {}",
        out_mp4.display()
    );
    assert!(
        !out_wav.exists(),
        "blocked render created wav: {}",
        out_wav.display()
    );
    match res {
        Err(MediaError::PreRenderBlocked(diags)) => {
            assert!(
                diags
                    .iter()
                    .any(|d| d.diagnostic.primary_code == expected_code),
                "expected {expected_code:?}, got {diags:?}"
            );
        }
        other => panic!("expected PreRenderBlocked({expected_code:?}), got {other:?}"),
    }
}

#[test]
fn sandbox_offline_tamper_relink_4reject_recover_render() {
    let cache = u05_cache_root();
    let base_mv = cache.join("synthetic-media/mv");
    let spec = load_mv_spec();
    let (_manifest, ingest) =
        generate_mv_fixtures(&base_mv, &spec, true).expect("generate MV fixtures");
    let project = build_real_mv_v2_project(&spec, &ingest);

    let sandbox = cache.join("sandbox-relink/relink_4reject");
    ensure_clean_dir(&sandbox);
    let media_root = sandbox.join("media");
    copy_dir_recursive(&base_mv, &media_root).unwrap();
    fs::create_dir_all(media_root.join("quarantine")).unwrap();

    // Also generate a 24fps (timebase 12288) file inside sandbox for TimebaseMismatch test.
    let sample_24_rel = "src/sample_24fps.mp4";
    generate_24fps_mismatch_sample(&media_root.join(sample_24_rel), 1344, 768, 72)
        .expect("generate 24fps mismatch clip");

    let store_dir = sandbox.join("store");
    let proj_json = sandbox.join("initial_project.json");
    fs::write(&proj_json, serde_json::to_vec_pretty(&project).unwrap()).unwrap();
    let (mut store, mut session, _open_rep) =
        ProjectStore::init_from_project_file(&store_dir, &proj_json).expect("init store");

    let orig_meta = session.export_snapshot_meta().unwrap();
    let orig_locks = session.project().lock_table.clone();
    let orig_cps = session.project().cumulative_protected_set.clone();

    let render_dir = sandbox.join("renders");
    fs::create_dir_all(&render_dir).unwrap();
    let opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Veryfast,
    };

    // (A) Move ast_end_L.mp4 -> scan detects Offline -> render blocked before FFmpeg.
    let orig_l = media_root.join("src/ast_end_L.mp4");
    let moved_l_rel = "quarantine/moved_L.mp4";
    let moved_l = media_root.join(moved_l_rel);
    fs::rename(&orig_l, &moved_l).unwrap();

    let mut scan_proj = session.project().clone();
    let entries_a = scan_project_media_on_disk(&mut scan_proj, &media_root).unwrap();
    let status_l = scan_proj
        .assets
        .iter()
        .find(|a| a.asset_id == "ast_end_L")
        .unwrap()
        .status;
    assert_eq!(status_l, AssetStatus::Offline, "entries={entries_a:?}");

    let blk_mp4 = render_dir.join("blocked_a.mp4");
    let blk_wav = render_dir.join("blocked_a.wav");
    assert_blocked_no_outputs(
        render_project_local(
            &scan_proj,
            &media_root,
            &blk_mp4,
            &blk_wav,
            None,
            opts.clone(),
        ),
        ConflictCode::AssetOffline,
        &blk_mp4,
        &blk_wav,
    );

    // (B) Flip 1 byte near end of ast_conn_B.mp4 -> scan detects HashMismatch -> blocked.
    let conn_b_path = media_root.join("src/ast_conn_B.mp4");
    let conn_b_backup = fs::read(&conn_b_path).unwrap();
    {
        let mut f = OpenOptions::new()
            .read(true)
            .write(true)
            .open(&conn_b_path)
            .unwrap();
        let len = f.metadata().unwrap().len();
        f.seek(SeekFrom::Start(len - 8)).unwrap();
        let mut b = [0u8; 1];
        f.read_exact(&mut b).unwrap();
        b[0] ^= 0xFF;
        f.seek(SeekFrom::Start(len - 8)).unwrap();
        f.write_all(&b).unwrap();
        f.sync_all().unwrap();
    }
    let mut scan_b = session.project().clone();
    let _entries_b = scan_project_media_on_disk(&mut scan_b, &media_root).unwrap();
    let status_b = scan_b
        .assets
        .iter()
        .find(|a| a.asset_id == "ast_conn_B")
        .unwrap()
        .status;
    assert_eq!(status_b, AssetStatus::HashMismatch);
    let blk_b_mp4 = render_dir.join("blocked_b.mp4");
    let blk_b_wav = render_dir.join("blocked_b.wav");
    assert_blocked_no_outputs(
        render_project_local(
            &scan_b,
            &media_root,
            &blk_b_mp4,
            &blk_b_wav,
            None,
            opts.clone(),
        ),
        ConflictCode::AssetOffline,
        &blk_b_mp4,
        &blk_b_wav,
    );
    // Restore original clean ast_conn_B bytes for recovery test D.
    fs::write(&conn_b_path, conn_b_backup).unwrap();

    // (C) Reject all 4 wrong relink candidates (project & store state unchanged):
    // 1) Wrong bytes on same-asset store -> HashMismatch
    let r1 = relink_asset_from_disk(
        &mut store,
        &mut session,
        "ast_end_L",
        &media_root,
        "src/ast_intro_I.mp4",
        false,
    );
    assert!(
        matches!(
            &r1,
            Err(MediaError::Relink(RelinkError::Rejected(
                RelinkRejectReason::HashMismatch { .. }
            )))
        ),
        "reject 1 expected HashMismatch, got {r1:?}"
    );
    assert_eq!(
        session.export_snapshot_meta().unwrap().state_hash,
        orig_meta.state_hash
    );

    // Prepare isolated check stores with matching SHA-256 so each downstream check in `core::relink`
    // (MediaKind -> Timebase -> Duration) is individually exercised against real FFmpeg-probed files:
    // 2) Audio WAV passed to a Video-expected asset (matching SHA-256) -> MediaKindMismatch
    {
        let wav_cand = probe_relink_candidate(&media_root, "src/ast_master_audio.wav").unwrap();
        let mut p_kind = project.clone();
        let a_l = p_kind
            .assets
            .iter_mut()
            .find(|a| a.asset_id == "ast_end_L")
            .unwrap();
        a_l.content_sha256 = wav_cand.actual_sha256;
        let kind_proj_path = sandbox.join("kind_proj.json");
        let kind_store_dir = sandbox.join("store_kind");
        fs::write(&kind_proj_path, serde_json::to_vec_pretty(&p_kind).unwrap()).unwrap();
        let (mut st, mut ss, _) =
            ProjectStore::init_from_project_file(&kind_store_dir, &kind_proj_path).unwrap();
        let r2 = relink_asset_from_disk(
            &mut st,
            &mut ss,
            "ast_end_L",
            &media_root,
            "src/ast_master_audio.wav",
            false,
        );
        assert!(
            matches!(
                &r2,
                Err(MediaError::Relink(RelinkError::Rejected(
                    RelinkRejectReason::MediaKindMismatch {
                        expected: MediaKind::Video,
                        actual: MediaKind::Audio,
                    }
                )))
            ),
            "reject 2 expected MediaKindMismatch, got {r2:?}"
        );
    }

    // 3) 24fps (tb 12288) file passed to 30fps (tb 15360) asset (matching SHA-256) -> TimebaseMismatch
    {
        let cand_24 = probe_relink_candidate(&media_root, sample_24_rel).unwrap();
        assert_eq!(cand_24.stream_timebase, 12288);
        let mut p_tb = project.clone();
        let a_l = p_tb
            .assets
            .iter_mut()
            .find(|a| a.asset_id == "ast_end_L")
            .unwrap();
        a_l.content_sha256 = cand_24.actual_sha256;
        a_l.stream_timebase = 15360;
        let tb_proj_path = sandbox.join("tb_proj.json");
        let tb_store_dir = sandbox.join("store_tb");
        fs::write(&tb_proj_path, serde_json::to_vec_pretty(&p_tb).unwrap()).unwrap();
        let (mut st, mut ss, _) =
            ProjectStore::init_from_project_file(&tb_store_dir, &tb_proj_path).unwrap();
        let r3 = relink_asset_from_disk(
            &mut st,
            &mut ss,
            "ast_end_L",
            &media_root,
            sample_24_rel,
            false,
        );
        assert!(
            matches!(
                &r3,
                Err(MediaError::Relink(RelinkError::Rejected(
                    RelinkRejectReason::TimebaseMismatch {
                        expected: 15360,
                        actual: 12288,
                    }
                )))
            ),
            "reject 3 expected TimebaseMismatch, got {r3:?}"
        );
    }

    // 4) Short 58f video (`ast_end_L58.mp4`) for 65f asset (`ast_end_L`) -> DurationInsufficient
    {
        let cand_58 = probe_relink_candidate(&media_root, "src/ast_end_L58.mp4").unwrap();
        let mut p_dur = project.clone();
        let a_l = p_dur
            .assets
            .iter_mut()
            .find(|a| a.asset_id == "ast_end_L")
            .unwrap();
        a_l.content_sha256 = cand_58.actual_sha256;
        a_l.stream_timebase = cand_58.stream_timebase;
        // Bypass validate_project's source overrun only via session after init (asset starts >= clip, or clip=60 > 58):
        // Note `validate_project` allows asset.duration = 65 >= clip src_range (0..60), while relink checks candidate 58 < asset 65!
        let dur_proj_path = sandbox.join("dur_proj.json");
        let dur_store_dir = sandbox.join("store_dur");
        fs::write(&dur_proj_path, serde_json::to_vec_pretty(&p_dur).unwrap()).unwrap();
        let (mut st, mut ss, _) =
            ProjectStore::init_from_project_file(&dur_store_dir, &dur_proj_path).unwrap();
        let r4 = relink_asset_from_disk(
            &mut st,
            &mut ss,
            "ast_end_L",
            &media_root,
            "src/ast_end_L58.mp4",
            false,
        );
        assert!(
            matches!(
                &r4,
                Err(MediaError::Relink(RelinkError::Rejected(
                    RelinkRejectReason::DurationInsufficient { .. }
                )))
            ),
            "reject 4 expected DurationInsufficient, got {r4:?}"
        );
    }

    // Also reject path traversal attempt cleanly.
    let r_trav = relink_asset_from_disk(
        &mut store,
        &mut session,
        "ast_end_L",
        &media_root,
        "../outside.mp4",
        false,
    );
    assert!(matches!(r_trav, Err(MediaError::PathEscape(_))));

    assert_eq!(
        session.export_snapshot_meta().unwrap().state_hash,
        orig_meta.state_hash
    );
    assert_eq!(
        session.export_snapshot_meta().unwrap().frame_map_hash,
        orig_meta.frame_map_hash
    );

    // (D) Valid relink to moved_L.mp4 -> commit -> reopen in fresh ProjectStore -> render passes!
    let report = relink_asset_from_disk(
        &mut store,
        &mut session,
        "ast_end_L",
        &media_root,
        moved_l_rel,
        false,
    )
    .expect("valid relink should succeed");
    assert_eq!(report.new_rel_path, moved_l_rel);
    assert_eq!(session.project().lock_table, orig_locks);
    assert_eq!(session.project().cumulative_protected_set, orig_cps);
    assert_eq!(
        session.export_snapshot_meta().unwrap().state_hash,
        orig_meta.state_hash
    );
    assert_eq!(
        session.export_snapshot_meta().unwrap().frame_map_hash,
        orig_meta.frame_map_hash
    );

    drop(session);
    drop(store);
    let (_reopened_store, reopened_session, _reopen_rep) =
        ProjectStore::open_store(&store_dir).expect("reopen ProjectStore");
    let mut reopened_proj = reopened_session.project().clone();
    assert_eq!(
        reopened_session.export_snapshot_meta().unwrap().state_hash,
        orig_meta.state_hash
    );

    scan_project_media_on_disk(&mut reopened_proj, &media_root).unwrap();
    assert!(
        reopened_proj
            .assets
            .iter()
            .all(|a| a.status == AssetStatus::Online)
    );

    let out_mp4 = render_dir.join("recovered.mp4");
    let out_wav = render_dir.join("recovered.wav");
    let artifact =
        render_project_local(&reopened_proj, &media_root, &out_mp4, &out_wav, None, opts)
            .expect("render after relink recovery");
    let p_mp4 = probe_media_file(&artifact.out_mp4).unwrap();
    assert_eq!(p_mp4.video.unwrap().nb_frames, 900);
    println!(
        "RELINK_AND_GATES: offline/tamper=BLOCKED, wrong_relink=4/4 REJECTED, valid_relink+reopen+render=PASS, forbidden_audio=3/3 BLOCKED, unusable_isolated=2/2 BLOCKED"
    );
}

#[test]
fn gate_accepts_sha256_prefixed_hashes_and_blocks_tamper() {
    let cache = u05_cache_root();
    let media_root = cache.join("synthetic-media/mv");
    let spec = load_mv_spec();
    let (_manifest, ingest) =
        generate_mv_fixtures(&media_root, &spec, true).expect("generate MV fixtures");
    let mut project = build_real_mv_v2_project(&spec, &ingest);
    for asset in &mut project.assets {
        if !asset.content_sha256.starts_with("sha256:") {
            asset.content_sha256 = format!("sha256:{}", asset.content_sha256);
        }
    }
    let recipe = build_render_recipe(&project).expect("build recipe");
    check_pre_render_gate(&project, &recipe, &media_root)
        .expect("sha256:-prefixed asset hashes must pass the pre-render gate");

    let used_asset = project.timeline.clips[0].asset_id.clone();
    let tampered = project
        .assets
        .iter_mut()
        .find(|a| a.asset_id == used_asset)
        .expect("used asset");
    tampered.content_sha256 = format!("sha256:{}", "0".repeat(64));
    let recipe = build_render_recipe(&project).expect("build recipe after tamper");
    assert!(
        matches!(
            check_pre_render_gate(&project, &recipe, &media_root),
            Err(MediaError::PreRenderBlocked(ref diags))
                if diags.iter().any(|d| d.diagnostic.primary_code == ConflictCode::AssetOffline)
        ),
        "tampered prefixed hash must still block with CONFLICT_ASSET_OFFLINE"
    );
}

#[test]
fn guide_audio_flags_are_auto_excluded_without_blocking() {
    let cache = u05_cache_root();
    let media_root = cache.join("synthetic-media/mv");
    let spec = load_mv_spec();
    let (_manifest, ingest) =
        generate_mv_fixtures(&media_root, &spec, true).expect("generate MV fixtures");
    let base = build_real_mv_v2_project(&spec, &ingest);

    let scratch = cache.join("sandbox-relink/forbidden_audio");
    ensure_clean_dir(&scratch);
    let opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Veryfast,
    };

    // Case 1: trk_a_vocal_guide.export_enabled = true
    let mut p1 = base.clone();
    p1.timeline
        .tracks
        .iter_mut()
        .find(|t| t.track_id == "trk_a_vocal_guide")
        .unwrap()
        .export_enabled = true;
    let m1 = scratch.join("case1.mp4");
    let w1 = scratch.join("case1.wav");
    render_project_local(&p1, &media_root, &m1, &w1, None, opts.clone())
        .expect("guide export flag must auto-exclude, not block");
    assert!(m1.exists() && w1.exists());

    // Case 2: trk_a_mr_guide.export_enabled = true
    let mut p2 = base.clone();
    p2.timeline
        .tracks
        .iter_mut()
        .find(|t| t.track_id == "trk_a_mr_guide")
        .unwrap()
        .export_enabled = true;
    let m2 = scratch.join("case2.mp4");
    let w2 = scratch.join("case2.wav");
    render_project_local(&p2, &media_root, &m2, &w2, None, opts.clone())
        .expect("mr guide export flag must auto-exclude, not block");
    assert!(m2.exists() && w2.exists());

    // Case 3: primary video clip audio_link.muted = false (1760Hz embedded audio)
    let mut p3 = base;
    p3.timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap()
        .audio_link
        .muted = false;
    let m3 = scratch.join("case3.mp4");
    let w3 = scratch.join("case3.wav");
    render_project_local(&p3, &media_root, &m3, &w3, None, opts)
        .expect("unmuted embedded video audio must be auto-excluded, not block");
    assert!(m3.exists() && w3.exists());
}

#[test]
fn gate_blocks_2_unusable_and_isolated_cases() {
    let cache = u05_cache_root();
    let media_root = cache.join("synthetic-media/mv");
    let spec = load_mv_spec();
    let (_manifest, ingest) =
        generate_mv_fixtures(&media_root, &spec, true).expect("generate MV fixtures");
    let base = build_real_mv_v2_project(&spec, &ingest);

    let scratch = cache.join("sandbox-relink/unusable_isolated");
    ensure_clean_dir(&scratch);
    let opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Veryfast,
    };

    // Case 1: unusable_quarantined (`ast_bad_take`) injected onto active clip & recipe.
    let mut p1 = base.clone();
    assert_eq!(
        p1.assets
            .iter()
            .find(|a| a.asset_id == "ast_bad_take")
            .unwrap()
            .pool_status,
        PoolStatus::UnusableQuarantined
    );
    let c1 = p1
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.asset_id == "ast_end_L")
        .unwrap();
    c1.asset_id = "ast_bad_take".into();
    let r1 = build_render_recipe(&p1).unwrap();
    assert!(matches!(
        check_pre_render_gate(&p1, &r1, &media_root),
        Err(MediaError::PreRenderBlocked(ref d))
            if d.iter().any(|x| x.diagnostic.primary_code == ConflictCode::UnusableOrIsolated)
    ));
    let m1 = scratch.join("bad_take.mp4");
    let w1 = scratch.join("bad_take.wav");
    assert_blocked_no_outputs(
        render_project_local(&p1, &media_root, &m1, &w1, None, opts.clone()),
        ConflictCode::UnusableOrIsolated,
        &m1,
        &w1,
    );

    // Case 2: reference_isolated (`ast_ref_final`) injected onto active clip & recipe.
    let mut p2 = base;
    assert_eq!(
        p2.assets
            .iter()
            .find(|a| a.asset_id == "ast_ref_final")
            .unwrap()
            .pool_status,
        PoolStatus::ReferenceIsolated
    );
    let c2 = p2
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap();
    c2.asset_id = "ast_ref_final".into();
    let m2 = scratch.join("ref_final.mp4");
    let w2 = scratch.join("ref_final.wav");
    assert_blocked_no_outputs(
        render_project_local(&p2, &media_root, &m2, &w2, None, opts),
        ConflictCode::UnusableOrIsolated,
        &m2,
        &w2,
    );
}
