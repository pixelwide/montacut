use montacut_core::session::Session;
use montacut_core::store::ProjectStore;
use montacut_desktop_lib::review_host::ReviewSidecarFile;
use montacut_desktop_lib::u12_harness::{
    U12GateStatusEntry, U12RealGateStatusEntry, all_23_human_checks, build_level2_8row_matrix,
    build_long_timeline_20m_500cuts_project, build_u12_human_check_template,
    count_abs_path_leaks_in_json, resolve_repo_path, run_u12_a03_m5_recovery,
    run_u12_a05_ruleset_portability, run_u12_a06_edit_and_shorts_integration,
};
use montacut_desktop_lib::u12_real_harness::{
    ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS, run_u12_r01_htp_full_song, run_u12_r02_nakwon_shorts,
    run_u12_r03_cross_work_transfer, write_pcm16_wav,
};
use montacut_media::probe::hash_file_streaming;
use montacut_media::synthetic::generate_solid_testsrc_mp4;
use montacut_ir::model::{
    BranchStatus, CandidateBranch, Decision, EditIntent, RejectionEntry, ReviewBundle,
};
use montacut_ir::time::{RationalTime, TimeRange};
use montacut_ir::validate::validate_project;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static INTEG_CTR: AtomicU64 = AtomicU64::new(0);

fn integ_tmp_dir(tag: &str) -> PathBuf {
    let n = INTEG_CTR.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "montacut_u12_integ_{tag}_{}_{}",
        std::process::id(),
        n
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create integration temp dir");
    dir
}

fn copy_dir_recursive(src: &Path, dst: &Path) {
    fs::create_dir_all(dst).expect("mkdir dst");
    for entry in fs::read_dir(src).expect("readdir src") {
        let entry = entry.expect("entry");
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copy_dir_recursive(&from, &to);
        } else {
            fs::copy(&from, &to).expect("copy file");
        }
    }
}

#[test]
fn u12_ruleset_cross_work_transfer_and_needs_human_pick() {
    let entry = run_u12_a05_ruleset_portability().expect("run U12-A05");
    assert!(entry.ok, "U12-A05 failed: {entry:?}");
    assert_eq!(entry.status, "PASS");
    assert_eq!(entry.metrics["base_ruleset_abs_path_leaks"], 0);
    assert_eq!(entry.metrics["missing_role_status"], "NEEDS_HUMAN_PICK");
    assert_eq!(entry.metrics["range_expanded_without_consent"], false);
    assert_eq!(entry.metrics["forced_role_substitution_count"], 0);
}

#[test]
fn u12_shorts_u10_candidate_reaction_and_edit_completeness() {
    let dir = integ_tmp_dir("shorts_a06");
    let entry = run_u12_a06_edit_and_shorts_integration(&dir).expect("run U12-A06");
    assert!(entry.ok, "U12-A06 failed: {entry:?}");
    assert_eq!(entry.metrics["split_preserved_8_conditions"], true);
    assert_eq!(entry.metrics["transition_lcut_speedramp_ok"], true);
    assert_eq!(entry.metrics["shorts_u10_candidate_apply_ok"], true);
    assert_eq!(entry.metrics["lock05_negative_blocked"], true);
    assert_eq!(entry.metrics["korean_subtitle_ok"], true);
    assert_eq!(entry.metrics["shorts_reopen_hash_match"], true);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn u12_offline_store_and_recipe_relocation_portability() {
    let dir = integ_tmp_dir("relocation");
    let dir_a = dir.join("work_A");
    let dir_b = dir.join("work_B");

    let sh_path = resolve_repo_path("fixtures/synthetic/exchange/shorts.project.json");
    let proj_val: serde_json::Value =
        serde_json::from_slice(&fs::read(&sh_path).expect("read shorts fixture")).expect("json");
    assert_eq!(count_abs_path_leaks_in_json(&proj_val), 0);
    let proj: montacut_ir::model::Project =
        serde_json::from_value(proj_val).expect("deserialize project");
    assert!(validate_project(&proj).is_empty());

    let store_a = dir_a.join("store");
    let mut sess_a = Session::new(proj);
    let (mut sa, _) = ProjectStore::init_handle(&store_a, &sess_a).expect("init store A");

    let intent = EditIntent {
        intent_id: "int_reloc_test".into(),
        case_id: "U12-RELOC".into(),
        base_rev: 0,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![TimeRange {
            start: RationalTime::new(210, 30, 1),
            end: RationalTime::new(270, 30, 1),
        }],
        allowed_properties: vec!["asset_selection".into()],
        respected_locks: vec![],
        prompt_summary: "Relocation check".into(),
        ruleset_version: "shorts-rule/0.1".into(),
        requested_by: "human".into(),
    };
    let branch = CandidateBranch {
        branch_id: "br_reloc_01".into(),
        intent_id: intent.intent_id.clone(),
        parent_rev: 0,
        hypothesis_label: "Reloc candidate".into(),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: vec![ReviewBundle {
            bundle_id: "bnd_reloc_a".into(),
            tl_range: TimeRange {
                start: RationalTime::new(210, 30, 1),
                end: RationalTime::new(270, 30, 1),
            },
            requires_split_at: vec![],
            cross_boundary_dependencies: vec![],
            new_short_fragments_le_3f: vec![],
            ops: vec![],
            auto_locks_on_accept: vec![],
            dependencies: vec![],
            decision: Decision::Undecided,
        }],
        rejection_log: vec![RejectionEntry {
            bundle_id: "bnd_reloc_rej".into(),
            rejected_at_rev: 0,
            reason: "keep_for_portability".into(),
        }],
    };
    sa.commit_register_branch(&mut sess_a, branch, true)
        .expect("register branch");

    let mut sidecar = ReviewSidecarFile::default();
    sidecar.active_intent_id = Some(intent.intent_id.clone());
    sidecar.intents.insert(intent.intent_id.clone(), intent);
    sidecar.save_atomic(Some(&store_a)).expect("save sidecar A");
    let hashes_a = sess_a.four_state_hashes().expect("hashes A");
    drop(sa);

    // Move/copy directory offline to an unrelated path DIR_B and open
    copy_dir_recursive(&dir_a, &dir_b);
    let (_sb, sess_b, _) = ProjectStore::open_store(&dir_b.join("store")).expect("open store B");
    let hashes_b = sess_b.four_state_hashes().expect("hashes B");
    assert_eq!(hashes_a, hashes_b);
    let br_b = sess_b
        .candidate_store()
        .get("br_reloc_01")
        .expect("candidate branch survived relocation");
    assert_eq!(br_b.rejection_log.len(), 1);
    let sidecar_b = ReviewSidecarFile::load_from_store_dir(Some(&dir_b.join("store")));
    assert_eq!(sidecar_b.active_intent_id.as_deref(), Some("int_reloc_test"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn u12_m5_100x_crash_and_0_2_0_migration_smoke() {
    let dir = integ_tmp_dir("m5_smoke");
    let entry = run_u12_a03_m5_recovery(&dir).expect("run M5 recovery");
    assert!(entry.ok, "M5 recovery failed: {entry:?}");
    assert_eq!(entry.metrics["branch_store_recoveries"], 100);
    assert_eq!(entry.metrics["autolock_recoveries"], 100);
    assert_eq!(entry.metrics["sidecar_recoveries"], 100);
    assert_eq!(entry.metrics["unsupported_version_rejected_zero_bytes"], true);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn u12_long_20m_500cuts_and_level2_8row_honesty() {
    let proj = build_long_timeline_20m_500cuts_project(
        &[
            ("src/v0.mp4".into(), "1".repeat(64)),
            ("src/v1.mp4".into(), "2".repeat(64)),
        ],
        "src/master.wav",
        &"3".repeat(64),
    );
    assert!(validate_project(&proj).is_empty());
    assert_eq!(proj.timeline.clips.len(), 501);
    assert_eq!(proj.timeline.tracks.len(), 8);

    let mut auto_gates = BTreeMap::new();
    for i in 1..=8 {
        let id = format!("U12-A{i:02}");
        auto_gates.insert(
            id.clone(),
            U12GateStatusEntry {
                case_id: id,
                status: "PASS".into(),
                ok: true,
                reason: None,
                detail: "ok".into(),
                metrics: json!({}),
            },
        );
    }
    let mut real_gates = BTreeMap::new();
    for (id, kind) in [
        ("U10-A08_htp_chorus_2nd", "MV_CHORUS_2ND"),
        ("U12-R01_htp_full_song", "MV_FULL_SONG"),
        ("U12-R02_nakwon_shorts", "SHORTS_REAL"),
        ("U12-R03_cross_work_ruleset_transfer", "CROSS_WORK"),
    ] {
        real_gates.insert(
            id.into(),
            U12RealGateStatusEntry {
                case_id: id.into(),
                work_kind: kind.into(),
                status: "NOT_RUN".into(),
                ok: false,
                reason: Some("MISSING_APPROVED_COPY".into()),
                copy_path_provided: false,
                source_immutable_ok: None,
                detail: "not run".into(),
                metrics: json!({}),
            },
        );
    }

    let checks = all_23_human_checks();
    assert_eq!(checks.len(), 23);
    let ids: BTreeSet<&str> = checks.iter().map(|c| c.id.as_str()).collect();
    assert!(ids.contains("H-01") && ids.contains("M-05") && ids.contains("C-01"));
    assert!(ids.contains("R-03") && ids.contains("S-05") && ids.contains("L2-04"));

    let matrix = build_level2_8row_matrix(&auto_gates, &real_gates, &checks);
    assert_eq!(matrix.len(), 8);
    assert!(matrix
        .iter()
        .all(|r| r.overall == "PENDING_REAL_WORKS_AND_HUMAN_CHECK"));

    let pkg = build_u12_human_check_template("mac2-muse", &checks, None);
    assert_eq!(pkg["overall_status"], "PENDING_HUMAN_CHECK");
    assert_eq!(pkg["auto_pass_prohibited"], true);
}

fn synth_sine_pcm16(sample_rate: u32, channels: u16, frames: usize, hz: f64, amp: f64) -> Vec<u8> {
    let mut pcm = Vec::with_capacity(frames * (channels as usize) * 2);
    for i in 0..frames {
        let s = (2.0 * std::f64::consts::PI * hz * (i as f64) / (sample_rate as f64)).sin();
        let val = (s * amp * 32767.0).round().clamp(-32767.0, 32767.0) as i16;
        for _ in 0..channels {
            pcm.extend_from_slice(&val.to_le_bytes());
        }
    }
    pcm
}

#[test]
fn u12b_real_r03_honest_not_run_when_copies_absent() {
    let res = run_u12_r03_cross_work_transfer(None, None, false, false).expect("r03 absent");
    assert_eq!(res.status, "NOT_RUN");
    assert!(!res.ok);
    assert_eq!(res.reason.as_deref(), Some("MISSING_SECOND_APPROVED_WORK"));
    assert!(ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS);
}

#[test]
#[cfg(target_os = "macos")]
fn u12b_real_r01_r02_r03_mock_approved_copies_e2e() {
    let dir = integ_tmp_dir("u12b_real_copies");
    let mv_copy = dir.join("htp_full_copy");
    let sh_copy = dir.join("nakwon_shorts_copy");
    let cache = dir.join("cache");
    let out = dir.join("out");
    fs::create_dir_all(&mv_copy).unwrap();
    fs::create_dir_all(&sh_copy).unwrap();
    fs::create_dir_all(&cache).unwrap();
    fs::create_dir_all(&out).unwrap();

    // 1. Mock approved HTP full-song copy (3 cuts part 80 + 2 alt cuts part 82 + 3 WAVs + 1 blind ref)
    let mut mv_files = Vec::new();
    for (idx, (id, rel, role, pid, s, e, rgb)) in [
        ("htp_s1_c01", "videos/s1/c01.mp4", "singer1", 80, 0.0, 2.0, [20, 90, 200]),
        ("htp_s1_c02", "videos/s1/c02.mp4", "singer1", 80, 2.0, 4.0, [40, 140, 180]),
        ("htp_s1_c03", "videos/s1/c03.mp4", "singer1", 80, 4.0, 6.0, [60, 180, 140]),
        ("htp_d1_c02", "videos/d1/c02.mp4", "dance", 82, 2.0, 4.0, [200, 90, 40]),
        ("htp_d1_c03", "videos/d1/c03.mp4", "dance", 82, 4.0, 6.0, [210, 120, 60]),
    ]
    .into_iter()
    .enumerate()
    {
        let _ = idx;
        let abs = mv_copy.join(rel);
        generate_solid_testsrc_mp4(&abs, 640, 360, 24, 48, 12288, rgb, None, true).unwrap();
        let sha = hash_file_streaming(&abs).unwrap();
        mv_files.push(json!({
            "asset_id": id,
            "rel_path": rel,
            "role": role,
            "part_id": pid,
            "start_seconds": s,
            "end_seconds": e,
            "media_kind": "video",
            "pool_status": "active_valid",
            "approved": true,
            "copy_sha256": sha,
        }));
    }
    let iso_mv_abs = mv_copy.join("quarantine_ref/blind_full.mp4");
    generate_solid_testsrc_mp4(&iso_mv_abs, 640, 360, 24, 144, 12288, [120, 20, 20], None, true).unwrap();
    let iso_mv_sha = hash_file_streaming(&iso_mv_abs).unwrap();
    mv_files.push(json!({
        "asset_id": "htp_blind_ref_full",
        "rel_path": "quarantine_ref/blind_full.mp4",
        "role": "other",
        "media_kind": "video",
        "pool_status": "reference_isolated",
        "approved": false,
        "copy_sha256": iso_mv_sha,
    }));
    for (aid, rel, role, hz) in [
        ("htp_master_audio", "audio/master.wav", "master_audio", 440.0),
        ("htp_vocal_guide", "audio/vocal.wav", "vocal_guide", 1320.0),
        ("htp_mr_guide", "audio/mr.wav", "mr_guide", 1760.0),
    ] {
        let abs = mv_copy.join(rel);
        let pcm = synth_sine_pcm16(48_000, 2, 48_000 * 6, hz, 0.25);
        write_pcm16_wav(&abs, 48_000, 2, &pcm).unwrap();
        let sha = hash_file_streaming(&abs).unwrap();
        mv_files.push(json!({
            "asset_id": aid,
            "rel_path": rel,
            "role": role,
            "media_kind": "audio",
            "pool_status": "active_valid",
            "approved": true,
            "copy_sha256": sha,
        }));
    }
    fs::write(
        mv_copy.join("approved_copy_manifest.json"),
        serde_json::to_vec_pretty(&json!({
            "work_kind": "htp_full_song",
            "files": mv_files,
        }))
        .unwrap(),
    )
    .unwrap();

    // 2. Mock approved Nakwon Shorts copy (4-cut 540x960 25fps + 3 dlg WAV + 2 sfx WAV + 1 iso ref + blocked bgm)
    let raw_sh_abs = sh_copy.join("videos/raw_capture_540x960.mp4");
    generate_solid_testsrc_mp4(&raw_sh_abs, 540, 960, 25, 100, 12800, [30, 80, 180], None, true).unwrap();
    let raw_sh_sha = hash_file_streaming(&raw_sh_abs).unwrap();
    let iso_sh_abs = sh_copy.join("quarantine_ref/blind_sh.mp4");
    generate_solid_testsrc_mp4(&iso_sh_abs, 540, 960, 25, 100, 12800, [180, 40, 40], None, true).unwrap();
    let iso_sh_sha = hash_file_streaming(&iso_sh_abs).unwrap();

    let mut sh_files = vec![
        json!({
            "asset_id": "nakwon_ep1_raw_video",
            "rel_path": "videos/raw_capture_540x960.mp4",
            "role": "speaker",
            "media_kind": "video",
            "pool_status": "active_valid",
            "approved": true,
            "copy_sha256": raw_sh_sha,
        }),
        json!({
            "asset_id": "nakwon_ep1_blind_ref",
            "rel_path": "quarantine_ref/blind_sh.mp4",
            "role": "other",
            "media_kind": "video",
            "pool_status": "reference_isolated",
            "approved": false,
            "copy_sha256": iso_sh_sha,
        }),
    ];
    for (idx, rel) in [
        "audio/dialogue/dlg_01.wav",
        "audio/dialogue/dlg_02.wav",
        "audio/dialogue/dlg_03.wav",
    ]
    .into_iter()
    .enumerate()
    {
        let abs = sh_copy.join(rel);
        let pcm = synth_sine_pcm16(24_000, 1, 24_000, 330.0, 0.35);
        write_pcm16_wav(&abs, 24_000, 1, &pcm).unwrap();
        let sha = hash_file_streaming(&abs).unwrap();
        sh_files.push(json!({
            "asset_id": format!("nakwon_dlg_{idx}"),
            "rel_path": rel,
            "role": "dialogue",
            "media_kind": "audio",
            "pool_status": "active_valid",
            "approved": true,
            "copy_sha256": sha,
        }));
    }
    for (name, rel) in [("pop", "audio/sfx/pop.wav"), ("ding", "audio/sfx/ding.wav")] {
        let abs = sh_copy.join(rel);
        let pcm = synth_sine_pcm16(48_000, 2, 24_000, 1000.0, 0.3);
        write_pcm16_wav(&abs, 48_000, 2, &pcm).unwrap();
        let sha = hash_file_streaming(&abs).unwrap();
        sh_files.push(json!({
            "asset_id": format!("nakwon_sfx_{name}"),
            "rel_path": rel,
            "role": "sfx",
            "media_kind": "audio",
            "pool_status": "active_valid",
            "approved": true,
            "copy_sha256": sha,
        }));
    }
    fs::create_dir_all(sh_copy.join("meta")).unwrap();
    fs::write(
        sh_copy.join("meta/metadata.json"),
        serde_json::to_vec_pretty(&json!({
            "totalDuration": 4.0,
            "cuts": [
                { "id": "pov", "durationSec": 1.0 },
                { "id": "route", "durationSec": 1.0 },
                { "id": "track", "durationSec": 1.0 },
                { "id": "react", "durationSec": 1.0 }
            ],
            "sfx": [
                { "name": "pop", "startAt": 0.2, "gain": -3.0 },
                { "name": "ding", "startAt": 0.24, "gain": 0.0 }
            ],
            "subtitles": [
                { "text": "잠깐 바로 치면 안 돼?", "start": 0.2, "end": 1.0 },
                { "text": "쿠션 각도를 먼저 봅니다.", "start": 1.2, "end": 2.0 },
                { "text": "직접 플레이해 보세요!", "start": 2.4, "end": 3.6 }
            ]
        }))
        .unwrap(),
    )
    .unwrap();
    fs::write(
        sh_copy.join("approved_copy_manifest.json"),
        serde_json::to_vec_pretty(&json!({
            "work_kind": "nakwon_shorts",
            "blocked_stems": [
                { "stem_role": "bgm", "status": "BLOCKED", "reason": "no BGM in source" }
            ],
            "files": sh_files,
        }))
        .unwrap(),
    )
    .unwrap();

    let (r01, r01_proj) =
        run_u12_r01_htp_full_song(&mv_copy, &cache, &out, None).expect("run R01");
    assert!(r01.ok, "R01 failed: {r01:?}");
    assert_eq!(r01.metrics["copy_sha_diff_count"], 0);

    let (r02, r02_proj) =
        run_u12_r02_nakwon_shorts(&sh_copy, &cache, &out, None).expect("run R02");
    assert!(r02.ok, "R02 failed: {r02:?}");
    assert_eq!(r02.metrics["bgm_decision"], "ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS");
    assert_eq!(r02.metrics["copy_sha_diff_count"], 0);

    let r03 = run_u12_r03_cross_work_transfer(r01_proj.as_ref(), r02_proj.as_ref(), true, true)
        .expect("run R03");
    assert!(r03.ok, "R03 failed: {r03:?}");
    assert_eq!(r03.metrics["mv_onto_shorts_status"], "NEEDS_HUMAN_PICK");
    assert_eq!(r03.metrics["shorts_onto_htp_status"], "NEEDS_HUMAN_PICK");

    let _ = fs::remove_dir_all(&dir);
}
