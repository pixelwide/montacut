mod common;

use common::{frames_t, load_project};
use montacut_core::{CommandOutcome, CrashPoint, ManualCommand, ProjectStore, Session, StoreError};
use montacut_ir::canon::sha256_hex;
use montacut_ir::time::Speed;
use std::fs::{self, OpenOptions};
use std::io::Write;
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
        (self.next_u64() as usize) % upper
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
    // Use OS NVMe tempdir for 100-iter fsync loop to avoid external HDD flush stalls; auto-cleans on drop.
    let dir = std::env::temp_dir().join(format!("montacut_u04_{name}_{}", std::process::id()));
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior test dir");
    }
    fs::create_dir_all(&dir).expect("create tmp test dir");
    ScopedTempDir(dir)
}

fn unlocked_mv_v0() -> montacut_ir::model::Project {
    let mut p = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    p.lock_table
        .retain(|l| l.lock_id != "lck_expr_F" && l.lock_id != "lck_expr_edges");
    p.cumulative_protected_set
        .protected_lock_id_set
        .retain(|id| id != "lck_expr_F" && id != "lck_expr_edges");
    p.cumulative_protected_set
        .entries
        .retain(|e| e.lock_id != "lck_expr_F" && e.lock_id != "lck_expr_edges");
    p
}

fn quarantine_contains_sha(store_dir: &std::path::Path, expected_sha: &str) -> bool {
    let qdir = store_dir.join("quarantine");
    if !qdir.exists() {
        return false;
    }
    fs::read_dir(&qdir)
        .unwrap()
        .filter_map(|e| e.ok())
        .any(|entry| {
            let path = entry.path();
            if path.is_file()
                && let Ok(bytes) = fs::read(path)
            {
                return format!("sha256:{}", sha256_hex(&bytes)) == expected_sha;
            }
            false
        })
}

#[test]
fn crash_recovery_100_deterministic_and_negative_control() {
    let root = runtime_tmp_dir("crash_recovery_100");
    let base_proj = unlocked_mv_v0();
    let mut rng = SplitMix64(2026_1215);

    let mut counts = [0usize; 6];
    let mut verified_quarantine = 0usize;

    for iter in 0..100 {
        let mode = match iter {
            0..=19 => 0,  // 20x: TruncateOpLogMidLine
            20..=34 => 1, // 15x: TruncateSnapshotTmp
            35..=54 => 2, // 20x: StopBeforeCurrentRename
            55..=69 => 3, // 15x: CURRENT missing or corrupt
            70..=89 => 4, // 20x: latest generation snapshot.json corrupt + fallback to prev gen + tail replay
            _ => 5,       // 10x: StopAfterOpLogSyncBeforeSnapshot + corrupt tail bytes
        };
        counts[mode] += 1;

        let store_dir = root.join(format!("iter_{iter:03}"));
        let mut s = Session::new(base_proj.clone());
        let (mut store, _) = ProjectStore::init_handle(&store_dir, &s).expect("init store");

        // Commit op1 + gen-000002 cleanly
        let boundary1 = frames_t(298 - (iter as i64 % 3));
        assert!(matches!(
            store
                .commit_manual(
                    &mut s,
                    ManualCommand::RollEdit {
                        left_clip_id: "clp_expr_F".into(),
                        right_clip_id: "clp_dance_D".into(),
                        new_boundary_time: boundary1,
                    },
                    true,
                )
                .unwrap(),
            CommandOutcome::Committed { .. }
        ));
        let hashes_after_op1 = s.four_state_hashes().unwrap();

        // Prepare second committed operation (slip source window on clp_dance_D via ReplaceSameLength)
        let d_len = {
            let d = s
                .project()
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == "clp_dance_D")
                .unwrap();
            d.tl_range.end.num - d.tl_range.start.num
        };
        let offset = (rng.gen_range(80) as i64) + 1;
        let op2_cmd = ManualCommand::ReplaceSameLength {
            target_clip_id: "clp_dance_D".into(),
            new_clip_id: format!("clp_d_op2_{iter}"),
            new_asset_id: "ast_dance_D".into(),
            new_src_range: common::frames(offset, offset + d_len),
            new_speed: Some(Speed::ONE),
            speed_approved: false,
            new_audio_muted: Some(true),
        };

        let mut injected_corrupt_sha: Option<String> = None;
        let expected_final_hashes = match mode {
            0 => {
                // Mid-line truncated op_log during op2: op2 NOT committed, recovers cleanly to op1
                let keep = rng.gen_range(80) + 5;
                store.set_crash_point(CrashPoint::TruncateOpLogMidLine(keep));
                let res = store.commit_manual(&mut s, op2_cmd, true);
                assert!(matches!(res, Err(StoreError::SimulatedCrash(_))));
                drop(store);
                let corrupt_oplog = fs::read(store_dir.join("op_log.jsonl")).unwrap();
                injected_corrupt_sha = Some(format!("sha256:{}", sha256_hex(&corrupt_oplog)));
                hashes_after_op1
            }
            1 => {
                // TruncateSnapshotTmp after op_log synced: op2 WAS synced to op_log, recovers via tail replay!
                let keep = rng.gen_range(200) + 10;
                store.set_crash_point(CrashPoint::TruncateSnapshotTmp(keep));
                let res = store.commit_manual(&mut s, op2_cmd, true);
                assert!(matches!(res, Err(StoreError::SimulatedCrash(_))));
                let hashes_op2 = s.four_state_hashes().unwrap();
                let tmp_bytes =
                    fs::read(store_dir.join("generations/gen-000003/snapshot.tmp.json")).unwrap();
                injected_corrupt_sha = Some(format!("sha256:{}", sha256_hex(&tmp_bytes)));
                drop(store);
                hashes_op2
            }
            2 => {
                // StopBeforeCurrentRename: gen-3 snapshot.json written & synced, CURRENT still at gen-2
                store.set_crash_point(CrashPoint::StopBeforeCurrentRename);
                let res = store.commit_manual(&mut s, op2_cmd, true);
                assert!(matches!(res, Err(StoreError::SimulatedCrash(_))));
                let hashes_op2 = s.four_state_hashes().unwrap();
                drop(store);
                hashes_op2
            }
            3 => {
                // Complete op2 + gen-3, then delete or corrupt CURRENT
                assert!(matches!(
                    store.commit_manual(&mut s, op2_cmd, true).unwrap(),
                    CommandOutcome::Committed { .. }
                ));
                let hashes_op2 = s.four_state_hashes().unwrap();
                drop(store);
                let current_path = store_dir.join("CURRENT");
                if iter % 2 == 0 {
                    fs::remove_file(&current_path).unwrap();
                } else {
                    let bad = b"{corrupt_current_pointer";
                    injected_corrupt_sha = Some(format!("sha256:{}", sha256_hex(bad)));
                    fs::write(&current_path, bad).unwrap();
                }
                hashes_op2
            }
            4 => {
                // Complete op2 + gen-3, then corrupt gen-3/snapshot.json -> fallback to gen-2 + replay op_log
                assert!(matches!(
                    store.commit_manual(&mut s, op2_cmd, true).unwrap(),
                    CommandOutcome::Committed { .. }
                ));
                let hashes_op2 = s.four_state_hashes().unwrap();
                drop(store);
                let snap3_path = store_dir.join("generations/gen-000003/snapshot.json");
                let mut snap_bytes = fs::read(&snap3_path).unwrap();
                let flip_idx = (rng.gen_range(snap_bytes.len().saturating_sub(2))) + 1;
                snap_bytes[flip_idx] ^= 0x1F;
                injected_corrupt_sha = Some(format!("sha256:{}", sha256_hex(&snap_bytes)));
                fs::write(&snap3_path, &snap_bytes).unwrap();
                hashes_op2
            }
            _ => {
                // StopAfterOpLogSyncBeforeSnapshot + extra torn garbage appended to op_log tail
                store.set_crash_point(CrashPoint::StopAfterOpLogSyncBeforeSnapshot);
                let res = store.commit_manual(&mut s, op2_cmd, true);
                assert!(matches!(res, Err(StoreError::SimulatedCrash(_))));
                let hashes_op2 = s.four_state_hashes().unwrap();
                drop(store);
                let mut f = OpenOptions::new()
                    .append(true)
                    .open(store_dir.join("op_log.jsonl"))
                    .unwrap();
                f.write_all(b"{\"corrupt_partial_tail\":123").unwrap();
                f.sync_all().unwrap();
                let corrupt_log = fs::read(store_dir.join("op_log.jsonl")).unwrap();
                injected_corrupt_sha = Some(format!("sha256:{}", sha256_hex(&corrupt_log)));
                hashes_op2
            }
        };

        // Open and verify recovery!
        let (mut recovered_store, mut recovered_s, report) =
            ProjectStore::open_store(&store_dir).expect("recovery open must succeed");
        assert_eq!(
            recovered_s.four_state_hashes().unwrap(),
            expected_final_hashes,
            "iter {iter} mode {mode} hash mismatch after recovery"
        );
        assert!(
            montacut_ir::validate::validate_project(recovered_s.project()).is_empty(),
            "iter {iter} validate_project failed"
        );

        if let Some(sha) = injected_corrupt_sha {
            assert!(
                quarantine_contains_sha(&store_dir, &sha),
                "iter {iter} mode {mode} did not preserve corrupt bytes in quarantine/"
            );
            verified_quarantine += 1;
        }
        let _ = report;

        // Verify post-recovery workflow works: manual split -> undo -> redo -> save
        let target_split_clip = recovered_s
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.track_id == "trk_v1" && c.tl_range.start.num == 420)
            .unwrap()
            .clip_id
            .clone();
        let post_cmd = ManualCommand::SplitClip {
            clip_id: target_split_clip,
            split_time: frames_t(500),
            left_clip_id: format!("clp_post_l_{iter}"),
            right_clip_id: format!("clp_post_r_{iter}"),
        };
        let pre_post_hash = recovered_s.state_hash().unwrap();
        let out_post = recovered_store
            .commit_manual(&mut recovered_s, post_cmd, false)
            .expect("post recovery edit");
        assert!(matches!(out_post, CommandOutcome::Committed { .. }));
        let undone = recovered_store
            .commit_undo(&mut recovered_s, false)
            .expect("post recovery undo")
            .expect("undo present");
        assert_eq!(undone.state_hash, pre_post_hash);
        let redone = recovered_store
            .commit_redo(&mut recovered_s, true)
            .expect("post recovery redo + save")
            .expect("redo present");
        assert_ne!(redone.state_hash, pre_post_hash);

        drop(recovered_store);

        // Second open after save is idempotent
        let (reopen_2, _) = ProjectStore::open(&store_dir).expect("second open after save");
        assert_eq!(reopen_2.state_hash().unwrap(), redone.state_hash);
    }

    assert_eq!(counts, [20, 15, 20, 15, 20, 10]);

    // Negative control: corrupt ALL valid generations -> must fail closed with UnrecoverableCorruption!
    let neg_dir = root.join("negative_control_all_corrupt");
    let s_neg = Session::new(base_proj);
    let (neg_store, _) = ProjectStore::init_handle(&neg_dir, &s_neg).expect("init neg control");
    drop(neg_store);
    fs::write(
        neg_dir.join("generations/gen-000001/snapshot.json"),
        b"CORRUPT",
    )
    .unwrap();
    let neg_res = ProjectStore::open(&neg_dir);
    assert!(
        matches!(neg_res, Err(StoreError::UnrecoverableCorruption(_))),
        "0 valid generations must return UnrecoverableCorruption, got {neg_res:?}"
    );

    println!(
        "CRASH_RECOVERY_100: 100/100 PASS (seed=20261215, quarantine_verified={verified_quarantine}, negative_control=UnrecoverableCorruption)"
    );
}
