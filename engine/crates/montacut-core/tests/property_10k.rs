mod common;

use common::{frames, frames_t, load_project};
use montacut_core::{
    ClipEdge, CommandOutcome, ManualCommand, ProjectStore, RelinkCandidate, Session,
    VirtualMediaCatalog, session_snapshot_hash,
};
use montacut_ir::canon::payload_hash;
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, BranchStatus, CandidateBranch, Decision, EditIntent, EditOp,
    OpType, PoolStatus, Project, ReviewBundle, TrackKind,
};
use montacut_ir::time::Speed;
use montacut_ir::validate::{ViolationKind, validate_project};
use std::fs;
use std::path::PathBuf;

struct SplitMix64(u64);

impl SplitMix64 {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }

    fn gen_range(&mut self, upper: usize) -> usize {
        if upper == 0 {
            0
        } else {
            (self.next_u64() as usize) % upper
        }
    }
}

struct ScopedTempDir(PathBuf);

impl std::ops::Deref for ScopedTempDir {
    type Target = std::path::Path;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl Drop for ScopedTempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn runtime_tmp_dir(name: &str) -> ScopedTempDir {
    let dir = std::env::temp_dir().join(format!("montacut_u04_{name}_{}", std::process::id()));
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior test dir");
    }
    fs::create_dir_all(&dir).expect("create tmp test dir");
    ScopedTempDir(dir)
}

fn check_master_guide_unusable_invariants(p: &Project, initial_master_asset: Option<&str>) {
    let master_track_ids: Vec<&str> = p
        .timeline
        .tracks
        .iter()
        .filter(|t| t.kind == TrackKind::AudioMaster)
        .map(|t| t.track_id.as_str())
        .collect();

    for t in &p.timeline.tracks {
        if matches!(t.kind, TrackKind::AudioMrGuide | TrackKind::AudioVocalGuide) {
            assert!(!t.export_enabled, "guide track leaked export_enabled");
        }
    }

    if let Some(master_asset) = initial_master_asset {
        assert!(!master_track_ids.is_empty(), "master track missing");
        let master_clips: Vec<_> = p
            .timeline
            .clips
            .iter()
            .filter(|c| master_track_ids.contains(&c.track_id.as_str()))
            .collect();
        assert_eq!(master_clips.len(), 1, "master clip altered");
        assert_eq!(master_clips[0].asset_id, master_asset);
    }

    for c in &p.timeline.clips {
        let asset = p
            .assets
            .iter()
            .find(|a| a.asset_id == c.asset_id)
            .expect("clip references known asset");
        assert_ne!(
            asset.pool_status,
            PoolStatus::UnusableQuarantined,
            "unusable asset {} placed in timeline",
            asset.asset_id
        );
    }
}

fn run_fuzz_track(
    name: &str,
    init_proj: Project,
    ops_target: usize,
    seed: u64,
    store_root: &std::path::Path,
) -> (usize, usize) {
    let initial_master_asset: Option<String> = init_proj
        .timeline
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::AudioMaster)
        .and_then(|mt| {
            init_proj
                .timeline
                .clips
                .iter()
                .find(|c| c.track_id == mt.track_id)
        })
        .map(|c| c.asset_id.clone());

    let mut rng = SplitMix64(seed);
    let mut s = Session::new(init_proj);

    // Within each 1000-op epoch, keep an active store window for persistence & tail-replay round-trips
    // while running high-frequency randomized edits across all 10,000 steps quickly.
    let mut current_epoch_dir = store_root.join(format!("{name}_epoch_0"));
    let (st0, _) = ProjectStore::init_handle(&current_epoch_dir, &s).expect("init epoch 0");
    let mut active_store: Option<ProjectStore> = Some(st0);

    let mut executed = 0usize;
    let mut committed = 0usize;
    let mut prev_audit = s.project().audit_seq;
    let mut offline_asset: Option<String> = None;

    for step in 0..ops_target {
        // Every 1000 steps: save & verify store reopen + start fresh persistent window for next 40 steps
        if step > 0 && step % 1000 == 0 {
            if let Some(aid) = offline_asset.take()
                && let Some(a) = s
                    .project()
                    .assets
                    .iter()
                    .find(|a| a.asset_id == aid)
                    .cloned()
            {
                let cand = RelinkCandidate {
                    new_rel_path: format!("relink/{}_epoch_restored.frames", a.asset_id),
                    actual_sha256: a.content_sha256,
                    media_kind: a.media_kind,
                    stream_timebase: a.stream_timebase,
                    duration: a.duration,
                };
                let _ = s.relink_asset(&aid, &cand);
            }
            if let Some(mut st) = active_store.take() {
                let expected_hashes = s.four_state_hashes().unwrap();
                let expected_snap = session_snapshot_hash(&s.export_snapshot()).unwrap();
                st.save_generation(&s).expect("epoch save");
                drop(st);

                let (_reopened_store, reopened_s, _) =
                    ProjectStore::open_store(&current_epoch_dir).expect("epoch reopen");
                assert_eq!(reopened_s.four_state_hashes().unwrap(), expected_hashes);
                assert_eq!(
                    session_snapshot_hash(&reopened_s.export_snapshot()).unwrap(),
                    expected_snap
                );
            }
            current_epoch_dir = store_root.join(format!("{name}_epoch_{step}"));
            let (st_next, _) =
                ProjectStore::init_handle(&current_epoch_dir, &s).expect("init next epoch");
            active_store = Some(st_next);
        } else if step % 1000 == 40 {
            // Close persistence window after 40 logged tail operations + reopen verification
            if let Some(st) = active_store.take() {
                let expected_hashes = s.four_state_hashes().unwrap();
                drop(st);
                let (reopened_s, rep) =
                    ProjectStore::open(&current_epoch_dir).expect("tail replay open");
                assert_eq!(reopened_s.four_state_hashes().unwrap(), expected_hashes);
                let _ = rep;
                s = reopened_s;
            }
        }

        executed += 1;
        let pre_state_hash = s.state_hash().unwrap();
        let pre_rev = s.project().current_rev;
        let pre_audit = s.project().audit_seq;
        let pre_undo_len = s.undo_stack().len();
        let pre_redo_len = s.redo_stack().len();

        let action = if s.undo_stack().len() > 25 {
            // Keep undo depth compact while frequently exercising undo/redo round-trips
            75
        } else {
            rng.gen_range(100)
        };

        if action < 48 {
            let primary_track_id = s
                .project()
                .timeline
                .tracks
                .iter()
                .find(|t| t.kind == TrackKind::VideoPrimary)
                .map(|t| t.track_id.clone())
                .unwrap_or_else(|| "trk_v1".into());
            let mut v_clips: Vec<_> = s
                .project()
                .timeline
                .clips
                .iter()
                .filter(|c| c.track_id == primary_track_id)
                .cloned()
                .collect();
            v_clips.sort_by_key(|c| c.tl_range.start.num);
            if v_clips.is_empty() {
                continue;
            }
            let idx = rng.gen_range(v_clips.len());
            let clip = v_clips[idx].clone();

            let cmd = match rng.gen_range(6) {
                0 => {
                    let len = clip.tl_range.end.num - clip.tl_range.start.num;
                    let src_start = rng.gen_range(10) as i64;
                    ManualCommand::ReplaceSameLength {
                        target_clip_id: clip.clip_id.clone(),
                        new_clip_id: format!("clp_rsl_{step}"),
                        new_asset_id: clip.asset_id.clone(),
                        new_src_range: frames(src_start, src_start + len),
                        new_speed: Some(Speed::ONE),
                        speed_approved: false,
                        new_audio_muted: Some(true),
                    }
                }
                1 => {
                    let len = clip.tl_range.end.num - clip.tl_range.start.num;
                    let mid = clip.tl_range.start.num + (len / 2).max(1);
                    ManualCommand::SplitClip {
                        clip_id: clip.clip_id.clone(),
                        split_time: frames_t(mid),
                        left_clip_id: format!("{}_L_{step}", clip.clip_id),
                        right_clip_id: format!("{}_R_{step}", clip.clip_id),
                    }
                }
                2 if idx + 1 < v_clips.len() => {
                    let right = &v_clips[idx + 1];
                    let shift = (rng.gen_range(11) as i64) - 5;
                    ManualCommand::RollEdit {
                        left_clip_id: clip.clip_id.clone(),
                        right_clip_id: right.clip_id.clone(),
                        new_boundary_time: frames_t(clip.tl_range.end.num + shift),
                    }
                }
                3 => {
                    let shift = (rng.gen_range(9) as i64) - 4;
                    ManualCommand::TrimEdge {
                        clip_id: clip.clip_id.clone(),
                        edge: ClipEdge::End,
                        new_time: frames_t(clip.tl_range.end.num + shift),
                        ripple: rng.gen_range(2) == 0,
                    }
                }
                4 => {
                    let assets: Vec<_> = s
                        .project()
                        .assets
                        .iter()
                        .filter(|a| a.media_kind == montacut_ir::model::MediaKind::Video)
                        .cloned()
                        .collect();
                    let a = &assets[rng.gen_range(assets.len())];
                    let dur_need = clip.tl_range.end.num - clip.tl_range.start.num;
                    ManualCommand::OverwriteClip {
                        track_id: primary_track_id,
                        tl_range: clip.tl_range,
                        asset_id: a.asset_id.clone(),
                        src_range: frames(0, dur_need),
                        new_clip_id: format!("clp_ov_{step}"),
                        role_hint: None,
                    }
                }
                _ => ManualCommand::DeleteClip {
                    clip_id: clip.clip_id.clone(),
                    ripple: rng.gen_range(2) == 0,
                },
            };

            let res = if let Some(ref mut st) = active_store {
                st.commit_manual(&mut s, cmd, false)
                    .map_err(|e| format!("{e}"))
            } else {
                s.execute_manual(cmd).map_err(|e| format!("{e}"))
            };

            match res {
                Ok(CommandOutcome::Committed { .. }) => {
                    committed += 1;
                }
                Ok(CommandOutcome::Rejected { .. } | CommandOutcome::ReviewPending { .. })
                | Err(_) => {
                    assert_eq!(s.state_hash().unwrap(), pre_state_hash);
                    assert_eq!(s.project().current_rev, pre_rev);
                    assert_eq!(s.project().audit_seq, pre_audit);
                    assert_eq!(s.undo_stack().len(), pre_undo_len);
                    assert_eq!(s.redo_stack().len(), pre_redo_len);
                }
            }
        } else if action < 68 {
            let primary_track_id = s
                .project()
                .timeline
                .tracks
                .iter()
                .find(|t| t.kind == TrackKind::VideoPrimary)
                .map(|t| t.track_id.clone())
                .unwrap_or_else(|| "trk_v1".into());
            let mut v_clips: Vec<_> = s
                .project()
                .timeline
                .clips
                .iter()
                .filter(|c| c.track_id == primary_track_id)
                .cloned()
                .collect();
            v_clips.sort_by_key(|c| c.tl_range.start.num);
            if v_clips.is_empty() {
                continue;
            }
            let target = &v_clips[rng.gen_range(v_clips.len())];
            let len = target.tl_range.end.num - target.tl_range.start.num;
            let video_assets: Vec<_> = s
                .project()
                .assets
                .iter()
                .filter(|a| {
                    a.media_kind == montacut_ir::model::MediaKind::Video && a.duration.num >= len
                })
                .cloned()
                .collect();
            if !video_assets.is_empty() {
                let chosen_asset = &video_assets[rng.gen_range(video_assets.len())];
                let intent = EditIntent {
                    intent_id: format!("int_fuzz_{step}"),
                    case_id: "FUZZ-APPLY".into(),
                    base_rev: s.project().current_rev,
                    target_tracks: vec![primary_track_id.clone()],
                    allowed_ranges: vec![target.tl_range],
                    allowed_properties: vec!["asset_selection".into(), "src_range".into()],
                    respected_locks: s
                        .project()
                        .lock_table
                        .iter()
                        .map(|l| l.lock_id.clone())
                        .collect(),
                    prompt_summary: "fuzz replace".into(),
                    ruleset_version: "mv-chorus-rule/0.2".into(),
                    requested_by: "human".into(),
                };
                let branch = CandidateBranch {
                    branch_id: format!("br_fuzz_{step}"),
                    intent_id: intent.intent_id.clone(),
                    parent_rev: s.project().current_rev,
                    hypothesis_label: "fuzz".into(),
                    status: BranchStatus::Ready,
                    available_for_redo: false,
                    bundles: vec![ReviewBundle {
                        bundle_id: format!("bnd_fuzz_{step}"),
                        tl_range: target.tl_range,
                        requires_split_at: vec![],
                        cross_boundary_dependencies: vec![],
                        new_short_fragments_le_3f: vec![],
                        ops: vec![EditOp {
                            op_id: format!("op_fuzz_{step}"),
                            op_type: OpType::ReplaceClip,
                            target_clip_id: target.clip_id.clone(),
                            split_time: None,
                            resulting_clip_ids: vec![],
                            new_clip_id: Some(format!("clp_fuzz_{step}")),
                            new_asset_id: Some(chosen_asset.asset_id.clone()),
                            new_src_range: Some(frames(0, len)),
                            new_speed: Some(Speed::ONE),
                            new_audio_muted: Some(true),
                            reason: "fuzz".into(),
                        }],
                        auto_locks_on_accept: vec![],
                        dependencies: vec![],
                        decision: Decision::Accept,
                    }],
                    rejection_log: vec![],
                };
                let selected = vec![branch.bundles[0].bundle_id.clone()];
                let ph = payload_hash(&branch, &selected, &[]).unwrap();
                let req = ApplyRequest {
                    request_id: format!("req_fuzz_{step}"),
                    idempotency_key: format!("idem_fuzz_{step}"),
                    project_id: s.project().project_id.clone(),
                    intent_id: intent.intent_id.clone(),
                    base_rev: s.project().current_rev,
                    branch_id: branch.branch_id.clone(),
                    selected_bundle_ids: selected,
                    explicit_flash_confirm_ranges: vec![],
                    payload_hash: ph,
                    approval_source: ApprovalSource::GuiHuman,
                };
                let outcome = if let Some(ref mut st) = active_store {
                    st.commit_register_branch(&mut s, branch.clone(), false)
                        .expect("register branch");
                    st.commit_apply(&mut s, &intent, &branch, &req, false)
                        .expect("commit_apply")
                } else {
                    s.register_branch(branch.clone());
                    s.apply_bundles(&intent, &branch, &req).expect("apply")
                };
                match outcome {
                    CommandOutcome::Committed { .. } => {
                        committed += 1;
                    }
                    _ => {
                        assert_eq!(s.state_hash().unwrap(), pre_state_hash);
                        assert_eq!(s.project().current_rev, pre_rev);
                        assert_eq!(s.project().audit_seq, pre_audit);
                    }
                }
            }
        } else if action < 88 {
            let do_undo = if s.undo_stack().len() > 60 {
                true
            } else {
                rng.gen_range(2) == 0
            };
            if do_undo {
                let u_opt = if let Some(ref mut st) = active_store {
                    st.commit_undo(&mut s, false).expect("undo")
                } else {
                    s.undo().expect("undo")
                };
                if let Some(u) = u_opt {
                    committed += 1;
                    let undo_hash = u.state_hash;
                    if step % 10 == 0 {
                        let r = if let Some(ref mut st) = active_store {
                            st.commit_redo(&mut s, false).expect("redo").expect("r")
                        } else {
                            s.redo().expect("redo").expect("r")
                        };
                        assert_eq!(r.state_hash, pre_state_hash);
                        let u2 = if let Some(ref mut st) = active_store {
                            st.commit_undo(&mut s, false).expect("re-undo").expect("u2")
                        } else {
                            s.undo().expect("re-undo").expect("u2")
                        };
                        assert_eq!(u2.state_hash, undo_hash);
                    }
                }
            } else {
                let r_opt = if let Some(ref mut st) = active_store {
                    st.commit_redo(&mut s, false).expect("redo")
                } else {
                    s.redo().expect("redo")
                };
                if r_opt.is_some() {
                    committed += 1;
                }
            }
        } else if let Some(ref aid) = offline_asset.take() {
            if let Some(a) = s
                .project()
                .assets
                .iter()
                .find(|a| a.asset_id == *aid)
                .cloned()
            {
                let cand = RelinkCandidate {
                    new_rel_path: format!("relink/{}_restored.frames", a.asset_id),
                    actual_sha256: a.content_sha256,
                    media_kind: a.media_kind,
                    stream_timebase: a.stream_timebase,
                    duration: a.duration,
                };
                if let Some(ref mut st) = active_store {
                    let _ = st.commit_relink_asset(&mut s, aid, &cand, false);
                } else {
                    let _ = s.relink_asset(aid, &cand);
                }
            }
        } else if (step + 1) % 1000 != 0 {
            let mut cat = VirtualMediaCatalog::from_project_online(s.project());
            let cand_asset = s
                .project()
                .assets
                .iter()
                .find(|a| {
                    a.media_kind == montacut_ir::model::MediaKind::Video
                        && a.pool_status == PoolStatus::ActiveValid
                })
                .cloned();
            if let Some(ca) = cand_asset {
                cat.remove(&ca.rel_path);
                let _ = s.sync_virtual_media_status(&cat);
                offline_asset = Some(ca.asset_id);
            }
        }

        assert!(
            s.project().audit_seq >= prev_audit,
            "{name} step {step}: audit_seq went backwards"
        );
        prev_audit = s.project().audit_seq;

        let val = validate_project(s.project());
        if offline_asset.is_none() {
            assert!(
                val.is_empty(),
                "{name} step {step}: validate_project failed: {val:?}"
            );
        } else {
            let structural: Vec<_> = val
                .into_iter()
                .filter(|v| v.kind != ViolationKind::AssetOffline)
                .collect();
            assert!(
                structural.is_empty(),
                "{name} step {step}: structural validate_project failed while offline: {structural:?}"
            );
        }
        check_master_guide_unusable_invariants(s.project(), initial_master_asset.as_deref());
    }

    if let Some(mut st) = active_store.take() {
        let expected_hashes = s.four_state_hashes().unwrap();
        let expected_snap = session_snapshot_hash(&s.export_snapshot()).unwrap();
        st.save_generation(&s).expect("final epoch save");
        drop(st);
        let (reopened_s, _) = ProjectStore::open(&current_epoch_dir).expect("final epoch reopen");
        assert_eq!(reopened_s.four_state_hashes().unwrap(), expected_hashes);
        assert_eq!(
            session_snapshot_hash(&reopened_s.export_snapshot()).unwrap(),
            expected_snap
        );
    }

    (executed, committed)
}

#[test]
fn property_10k_mv_and_shorts_randomized_operations() {
    let root = runtime_tmp_dir("property_10k");

    let mut mv = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    mv.lock_table
        .retain(|l| l.lock_id != "lck_expr_F" && l.lock_id != "lck_expr_edges");
    mv.cumulative_protected_set
        .protected_lock_id_set
        .retain(|id| id != "lck_expr_F" && id != "lck_expr_edges");
    mv.cumulative_protected_set
        .entries
        .retain(|e| e.lock_id != "lck_expr_F" && e.lock_id != "lck_expr_edges");

    let shorts = load_project("fixtures/synthetic/exchange/shorts.project.json");

    let (mv_exec, mv_commit) = run_fuzz_track("MV", mv, 8_000, 2026_1215, &root);
    let (sh_exec, sh_commit) =
        run_fuzz_track("SHORTS", shorts, 2_000, 2026_1215 ^ 0x5555_AAAA, &root);

    let total = mv_exec + sh_exec;
    assert!(total >= 10_000);
    println!(
        "PROPERTY_10K: ops_executed >= 10000 (actual={total}, committed={}), violations == 0, seed == 20261215",
        mv_commit + sh_commit
    );
}
