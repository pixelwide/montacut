mod common;

use common::{save_json, u05_cache_root};
use montacut_ir::model::{
    AssetRole, AudioLink, BeatGridStatus, Clip, ClipOrigin, ConflictCode, CreatedBy,
    CumulativeProtectedSet, LockEntry, Markers, MediaKind, OutputPolicy, PoolStatus, Project,
    QuarantineReason, SCHEMA_VERSION, Sequence, SequenceKind, SyncParent, TimelineState, Track,
    TrackKind, Transform,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;
use montacut_media::MediaError;
use montacut_media::probe::{
    IngestManifest, IngestManifestEntry, hash_file_streaming, ingest_manifest,
};
use montacut_media::proxy::{generate_proxy, generate_waveform};
use montacut_media::recipe::{CompareMode, build_render_recipe};
use montacut_media::render::{EncodePreset, RenderOptions, render_project_local};
use montacut_media::verify::{VerifyRenderConfig, verify_render_pair};
use std::fs::{self, Permissions};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

const HTP_SOURCE_ROOT: &str = "/Volumes/HDD1/31_콘텐츠스튜디오/01_브랜드/ddbase/02_아티스트/lina.dd/04_뮤직비디오/002_Hold_That_Pose";
const HTP_WORK_AUDIO_DIR: &str =
    "/Volumes/HDD1/AI-Work/projects/montacut-experiment-20261215/work/unit02-tuning-htp/audio";
const HTP_WORK_REF_MP4: &str = "/Volumes/HDD1/AI-Work/projects/montacut-experiment-20261215/work/unit02-tuning-htp/ref/baseline_finished_30s_1344x768_BLIND_ONLY.mp4";

/// Exact 46 approved cuts from UNIT02-TUNING-PACK.md §1.4A: (asset_id, role, rel_src_path).
const HTP_46_CUTS: &[(&str, AssetRole, &str)] = &[
    // 노래1 (7)
    (
        "htp_s1_c10",
        AssetRole::Singer1,
        "yaw-9c0ad99a-bdce-42a4-808f-b3a0b39fe85f-9rl9KU/review.mp4",
    ),
    (
        "htp_s1_c11",
        AssetRole::Singer1,
        "yaw-e5a7a36b-a097-4046-8c59-3de55552eace-JnaXz2/review.mp4",
    ),
    (
        "htp_s1_c12",
        AssetRole::Singer1,
        "yaw-6cb142e3-2b4d-4d69-b594-faa449e79a1f-mxb6jT/review.mp4",
    ),
    (
        "htp_s1_c13",
        AssetRole::Singer1,
        "yaw-010d0fa7-cec5-4f7e-8588-738e86979b01-92wLlg/review.mp4",
    ),
    (
        "htp_s1_c14",
        AssetRole::Singer1,
        "yaw-4febbda6-9881-49d3-aacc-97dd1370690f-ZkhZts/review.mp4",
    ),
    (
        "htp_s1_c15",
        AssetRole::Singer1,
        "yaw-4a7764fe-8c56-4a42-a1f9-5433e3049cc3-eOdq78/review.mp4",
    ),
    (
        "htp_s1_c16",
        AssetRole::Singer1,
        "yaw-6280c220-020e-45a8-aa5c-236541727160-4jkaMP/review.mp4",
    ),
    // 노래2 (7)
    (
        "htp_s2_c10",
        AssetRole::Singer2,
        "yaw-ba6a05c6-bf72-459a-b29e-ec9f438ea696-qxlPck/review.mp4",
    ),
    (
        "htp_s2_c11",
        AssetRole::Singer2,
        "yaw-104ff5d4-f107-47f3-b34b-6f4f1dfaf4f0-3mq6Sk/review.mp4",
    ),
    (
        "htp_s2_c12",
        AssetRole::Singer2,
        "yaw-e0e788fc-2453-479e-90ee-f2721246cc35-Mg08Am/review.mp4",
    ),
    (
        "htp_s2_c13",
        AssetRole::Singer2,
        "yaw-fd18a67a-2b7c-4243-bd38-e02fd2174997-RMHQMH/review.mp4",
    ),
    (
        "htp_s2_c14",
        AssetRole::Singer2,
        "yaw-0f667c26-5f51-4616-926d-054ba61fcaa8-rGQoLx/review.mp4",
    ),
    (
        "htp_s2_c15",
        AssetRole::Singer2,
        "yaw-8a7726e0-4f6e-4dbc-9f0e-809c0d8218d6-6P1bi8/review.mp4",
    ),
    (
        "htp_s2_c16",
        AssetRole::Singer2,
        "yaw-c3907847-f1c5-4468-bc9e-2a378c62ba44-WfEqvz/review.mp4",
    ),
    // 댄스1 (8)
    (
        "htp_d1_c09",
        AssetRole::Dance,
        "yaw-b891c7f7-8865-402a-a62f-4e9ccf6fa40f-98vs8Z/review.mp4",
    ),
    (
        "htp_d1_c10",
        AssetRole::Dance,
        "yaw-8aadba69-45f9-4852-9a26-ff545927191f-vRlh8H/review.mp4",
    ),
    (
        "htp_d1_c11",
        AssetRole::Dance,
        "yaw-cf06e09d-a492-4c23-8c14-687fd57eaf8b-ti2xu7/review.mp4",
    ),
    (
        "htp_d1_c12",
        AssetRole::Dance,
        "yaw-47384b28-fc15-4f89-b9bb-1ac2d5bbd376-816BNh/review.mp4",
    ),
    (
        "htp_d1_c13",
        AssetRole::Dance,
        "yaw-c8de5cfb-5222-4366-b420-9d372e7d3709-bWnwFO/review.mp4",
    ),
    (
        "htp_d1_c14",
        AssetRole::Dance,
        "yaw-1895a80b-1ccc-4f73-9fbc-10829b78e976-UxZMXn/review.mp4",
    ),
    (
        "htp_d1_c15",
        AssetRole::Dance,
        "yaw-867c2b15-dee0-426e-a77c-8c255aacdc20-TswPxJ/review.mp4",
    ),
    (
        "htp_d1_c16",
        AssetRole::Dance,
        "yaw-dcdd2a1a-55e1-49ad-af95-70502e1f6696-f4RR8R/review.mp4",
    ),
    // 댄스2 (8)
    (
        "htp_d2_c09",
        AssetRole::Dance,
        "yaw-08c09d05-ad72-43c2-b523-f61db4bd7bb2-9mMHRB/review.mp4",
    ),
    (
        "htp_d2_c10",
        AssetRole::Dance,
        "yaw-bddf536a-ee02-437d-9545-d30eb97004a7-kvL0uk/review.mp4",
    ),
    (
        "htp_d2_c11",
        AssetRole::Dance,
        "yaw-dc6a128b-1a4b-4b3e-88be-d7871eda30f2-0J3wZc/review.mp4",
    ),
    (
        "htp_d2_c12",
        AssetRole::Dance,
        "yaw-45e4f8b5-afc6-49a4-8787-a96eb570d90f-Y0APAO/review.mp4",
    ),
    (
        "htp_d2_c13",
        AssetRole::Dance,
        "yaw-25a30145-1e2b-4163-bec1-f43bf9df9997-BlToFn/review.mp4",
    ),
    (
        "htp_d2_c14",
        AssetRole::Dance,
        "yaw-b9ed3fd0-8592-48c4-987b-8bc91711a20a-63w2EH/review.mp4",
    ),
    (
        "htp_d2_c15",
        AssetRole::Dance,
        "yaw-48779cb9-6471-4dff-a781-8054a2adbec1-xBxaGu/review.mp4",
    ),
    (
        "htp_d2_c16",
        AssetRole::Dance,
        "yaw-0400d2d3-f990-4dd2-bb8f-2308ef910f6e-wfTSpi/review.mp4",
    ),
    // 드라마1 (8)
    (
        "htp_dr1_c09",
        AssetRole::Drama,
        "yaw-2d7015db-cb18-43c2-a63a-3dc39cb81919-517MVv/review.mp4",
    ),
    (
        "htp_dr1_c10",
        AssetRole::Drama,
        "yaw-b3ef32d0-01bc-4e6c-9f7c-53519c70f59f-NAxfne/review.mp4",
    ),
    (
        "htp_dr1_c11",
        AssetRole::Drama,
        "yaw-f46b76ee-8999-4c9f-87a6-c4b1e6678fea-8katkG/review.mp4",
    ),
    (
        "htp_dr1_c12",
        AssetRole::Drama,
        "yaw-884f200b-53dd-4cd5-8b7d-a27d36444dae-WBLFD0/review.mp4",
    ),
    (
        "htp_dr1_c13",
        AssetRole::Drama,
        "yaw-9015ac91-440b-447e-bad5-49f1072c429c-l3Gmak/review.mp4",
    ),
    (
        "htp_dr1_c14",
        AssetRole::Drama,
        "yaw-e1c45fc1-7d2d-4e78-ae13-c849a8b4d985-a9Hlxw/review.mp4",
    ),
    (
        "htp_dr1_c15",
        AssetRole::Drama,
        "yaw-78a5c6b6-c0c7-4ca0-8dd3-914a4112307b-tPdi1c/review.mp4",
    ),
    (
        "htp_dr1_c16",
        AssetRole::Drama,
        "yaw-1919c180-4e60-4f49-a532-f45a0aa6ffd2-lAu7aa/review.mp4",
    ),
    // 댄스3 sel=1 (8)
    (
        "htp_d3_c09",
        AssetRole::Dance,
        "yaw-88b66d29-b24e-48b1-aef3-a8d1651ef4f8-nyPFdd/review.mp4",
    ),
    (
        "htp_d3_c10",
        AssetRole::Dance,
        "yaw-f0805183-998d-48ae-963e-f306e4b98e77-ORMdx9/review.mp4",
    ),
    (
        "htp_d3_c11",
        AssetRole::Dance,
        "yaw-e103ad5b-c5a6-4be8-9486-7db8abf208cf-YmsWNE/review.mp4",
    ),
    (
        "htp_d3_c12",
        AssetRole::Dance,
        "yaw-6d7765eb-726d-422a-8477-fae57722dc10-htJKwq/review.mp4",
    ),
    (
        "htp_d3_c13",
        AssetRole::Dance,
        "yaw-b8010938-f06f-495a-a0b4-4cbecbd1e755-Wg6a5X/review.mp4",
    ),
    (
        "htp_d3_c14",
        AssetRole::Dance,
        "yaw-4fa489f3-d170-4b24-9cd5-e073c62138fb-0e3tHF/review.mp4",
    ),
    (
        "htp_d3_c15",
        AssetRole::Dance,
        "yaw-18571a3e-af05-4403-94c4-9fece0056ae0-PFdFJU/review.mp4",
    ),
    (
        "htp_d3_c16",
        AssetRole::Dance,
        "yaw-0e107c47-add7-484a-b6c2-5caac248812d-OzC0Zq/review.mp4",
    ),
];

fn collect_originals_manifest() -> Vec<(String, PathBuf)> {
    let mut list = Vec::with_capacity(51);
    for (id, _, rel) in HTP_46_CUTS {
        list.push(((*id).to_string(), Path::new(HTP_SOURCE_ROOT).join(rel)));
    }
    for (id, name) in [
        ("original_30s", "original_30s.wav"),
        ("vocal_30s", "vocal_30s.wav"),
        ("mr_30s", "mr_30s.wav"),
    ] {
        list.push((id.to_string(), Path::new(HTP_WORK_AUDIO_DIR).join(name)));
    }
    list.push((
        "quarantine_raw_c10".to_string(),
        Path::new(HTP_SOURCE_ROOT).join("results/raw/S1-C10_H3_INT8_원본_v001.mp4"),
    ));
    list.push(("blind_ref_30s".to_string(), PathBuf::from(HTP_WORK_REF_MP4)));
    list
}

fn snapshot_sha256_lines(entries: &[(String, PathBuf)]) -> Vec<String> {
    entries
        .iter()
        .map(|(id, p)| {
            let sha =
                hash_file_streaming(p).unwrap_or_else(|e| panic!("hash {}: {e}", p.display()));
            format!("{sha}  {id}  {}", p.display())
        })
        .collect()
}

fn stage_readonly_copy(src: &Path, dst: &Path) {
    if dst.exists() {
        let src_sha = hash_file_streaming(src).unwrap();
        let dst_sha = hash_file_streaming(dst).unwrap();
        if src_sha == dst_sha {
            let mode = fs::metadata(dst).unwrap().permissions().mode() & 0o777;
            if mode != 0o444 {
                fs::set_permissions(dst, Permissions::from_mode(0o444)).unwrap();
            }
            return;
        }
        // Reset perms if stale copy somehow differed.
        let _ = fs::set_permissions(dst, Permissions::from_mode(0o644));
    }
    if let Some(p) = dst.parent() {
        fs::create_dir_all(p).unwrap();
    }
    fs::copy(src, dst)
        .unwrap_or_else(|e| panic!("copy {} -> {}: {e}", src.display(), dst.display()));
    fs::set_permissions(dst, Permissions::from_mode(0o444)).unwrap();
}

fn make_htp_clip(
    clip_id: &str,
    track_id: &str,
    asset_id: &str,
    src_range: TimeRange,
    tl_range: TimeRange,
    role: AssetRole,
    audio_muted: bool,
) -> Clip {
    Clip {
        clip_id: clip_id.into(),
        track_id: track_id.into(),
        asset_id: asset_id.into(),
        role_hint: Some(role),
        sub_role_hint: None,
        src_range,
        tl_range,
        speed: Speed::ONE,
        speed_approved: true,
        freeze_pad_frames: 0,
        freeze_pad_approved: true,
        enabled: true,
        transform: Transform::identity(),
        audio_link: AudioLink {
            linked_audio_clip_id: None,
            muted: audio_muted,
            gain_milli_db: 0,
            l_cut_offset: RationalTime::new(0, 24, 1),
            audio_tail_range: None,
        },
        sync_parent: SyncParent {
            parent_clip_id: None,
            offset: RationalTime::new(0, 24, 1),
        },
        transition_in: None,
        transition_out: None,
        speed_ramp: None,
        origin: ClipOrigin {
            created_by: CreatedBy::Human,
            created_at_rev: 1,
            split_from_clip_id: None,
        },
        effects: Vec::new(),
    }
}

#[test]
fn htp_46cuts_readonly_ingest_dual_render_and_audit() {
    assert_eq!(HTP_46_CUTS.len(), 46);
    let originals = collect_originals_manifest();
    let before_lines = snapshot_sha256_lines(&originals);

    let cache = u05_cache_root();
    let logs_dir = cache.join("logs");
    fs::create_dir_all(&logs_dir).unwrap();
    fs::write(
        logs_dir.join("htp_originals_before.sha256"),
        before_lines.join("\n") + "\n",
    )
    .unwrap();

    // Stage read-only copies (`chmod 444`) under external cache only.
    let copy_root = cache.join("htp-approved-copy");
    let mut entries = Vec::with_capacity(51);

    for (id, role, rel) in HTP_46_CUTS {
        let src = Path::new(HTP_SOURCE_ROOT).join(rel);
        let dst_rel = format!("video/{id}.mp4");
        stage_readonly_copy(&src, &copy_root.join(&dst_rel));
        entries.push(IngestManifestEntry {
            asset_id: (*id).to_string(),
            rel_path: dst_rel,
            media_kind: MediaKind::Video,
            role: *role,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            rights_note: "htp_approved_readonly_copy".into(),
        });
    }

    for (id, name, role) in [
        (
            "htp_master_audio",
            "original_30s.wav",
            AssetRole::MasterAudio,
        ),
        ("htp_vocal_guide", "vocal_30s.wav", AssetRole::VocalGuide),
        ("htp_mr_guide", "mr_30s.wav", AssetRole::MrGuide),
    ] {
        let src = Path::new(HTP_WORK_AUDIO_DIR).join(name);
        let dst_rel = format!("audio/{name}");
        stage_readonly_copy(&src, &copy_root.join(&dst_rel));
        entries.push(IngestManifestEntry {
            asset_id: id.into(),
            rel_path: dst_rel,
            media_kind: MediaKind::Audio,
            role,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            rights_note: "htp_approved_readonly_copy".into(),
        });
    }

    // Also stage quarantine & reference-isolated assets to verify pre-render gate rejects real footage.
    let q_rel = "quarantine_ref/S1-C10_H3_INT8_원본_v001.mp4";
    stage_readonly_copy(
        &Path::new(HTP_SOURCE_ROOT).join("results/raw/S1-C10_H3_INT8_원본_v001.mp4"),
        &copy_root.join(q_rel),
    );
    entries.push(IngestManifestEntry {
        asset_id: "htp_unusable_raw".into(),
        rel_path: q_rel.into(),
        media_kind: MediaKind::Video,
        role: AssetRole::Singer1,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::UnusableQuarantined,
        quarantine_reason: Some(QuarantineReason::UnalignedRaw),
        rights_note: "htp_quarantine_ref".into(),
    });

    let ref_rel = "quarantine_ref/baseline_finished_30s_1344x768_BLIND_ONLY.mp4";
    stage_readonly_copy(Path::new(HTP_WORK_REF_MP4), &copy_root.join(ref_rel));
    entries.push(IngestManifestEntry {
        asset_id: "htp_blind_ref".into(),
        rel_path: ref_rel.into(),
        media_kind: MediaKind::Video,
        role: AssetRole::Other,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ReferenceIsolated,
        quarantine_reason: None,
        rights_note: "htp_reference_isolated".into(),
    });

    let fps24 = Fps { num: 24, den: 1 };
    let seq = Sequence {
        sequence_id: "seq_htp_30s".into(),
        name: "Hold That Pose 30s 24fps".into(),
        kind: SequenceKind::Mv,
        width: 1344,
        height: 768,
        aspect_ratio: "7:4".into(),
        fps: fps24,
        audio_sample_rate: 48000,
        color_space: "bt709".into(),
        target_duration: RationalTime::new(720, 24, 1),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::MasterAudio],
            embedded_audio_allowed: false,
        },
    };

    let manifest = IngestManifest {
        project_id: "htp-46cuts-u05".into(),
        media_root: copy_root.clone(),
        sequence: seq.clone(),
        entries,
    };
    let ingest = ingest_manifest(&manifest).expect("ingest 46 HTP cuts + audio + ref");
    assert_eq!(ingest.assets.len(), 51);

    // Verify all 46 active cuts are 1344x768 @ 24fps with embedded_audio_present=true,
    // and generate CFR proxies + stereo waveforms across all 46 cuts + 3 WAVs.
    for (asset, probe) in ingest.assets.iter().zip(ingest.probes.iter()) {
        if asset.pool_status == PoolStatus::ActiveValid {
            let abs = copy_root.join(&asset.rel_path);
            match asset.media_kind {
                MediaKind::Video => {
                    let v = probe.video.as_ref().unwrap();
                    assert_eq!((v.width, v.height), (1344, 768));
                    assert_eq!(v.r_frame_rate, fps24);
                    assert!(
                        asset.embedded_audio_present,
                        "{} missing embedded audio",
                        asset.asset_id
                    );
                    let (_px, sidecar) = generate_proxy(&abs, asset, fps24, &cache).unwrap();
                    assert!(sidecar.width.max(sidecar.height) <= 640);
                    let (_wf, wf_idx) = generate_waveform(&abs, asset, &cache).unwrap();
                    assert_eq!(wf_idx.sample_rate, 48000);
                }
                MediaKind::Audio => {
                    let (_wf, wf_idx) = generate_waveform(&abs, asset, &cache).unwrap();
                    assert_eq!(wf_idx.total_samples, 1_440_000);
                }
                _ => {}
            }
        }
    }

    // Build a 720-frame (30.00s) 24fps timeline spanning all 6 approved roles + original_30s.wav.
    let f = |n: i64| RationalTime::new(n, 24, 1);
    let fr = |a: i64, b: i64| TimeRange {
        start: f(a),
        end: f(b),
    };
    let sr = |a: i64, b: i64| TimeRange {
        start: RationalTime::new(a, 48000, 1),
        end: RationalTime::new(b, 48000, 1),
    };

    let clips = vec![
        make_htp_clip(
            "clp_htp_master",
            "trk_a_master",
            "htp_master_audio",
            sr(0, 1_440_000),
            fr(0, 720),
            AssetRole::MasterAudio,
            false,
        ),
        make_htp_clip(
            "clp_htp_vocal",
            "trk_a_vocal_guide",
            "htp_vocal_guide",
            sr(0, 1_440_000),
            fr(0, 720),
            AssetRole::VocalGuide,
            false,
        ),
        make_htp_clip(
            "clp_htp_mr",
            "trk_a_mr_guide",
            "htp_mr_guide",
            sr(0, 1_440_000),
            fr(0, 720),
            AssetRole::MrGuide,
            false,
        ),
        // 7 timeline cuts hitting exact UNIT02 anchor boundaries (64, 173, 299, 432, 530, 650 -> 720)
        make_htp_clip(
            "clp_1",
            "trk_v1",
            "htp_s1_c10",
            fr(0, 64),
            fr(0, 64),
            AssetRole::Singer1,
            true,
        ),
        make_htp_clip(
            "clp_2",
            "trk_v1",
            "htp_d1_c11",
            fr(0, 109),
            fr(64, 173),
            AssetRole::Dance,
            true,
        ),
        make_htp_clip(
            "clp_3",
            "trk_v1",
            "htp_dr1_c12",
            fr(0, 126),
            fr(173, 299),
            AssetRole::Drama,
            true,
        ),
        make_htp_clip(
            "clp_4",
            "trk_v1",
            "htp_s2_c13",
            fr(0, 133),
            fr(299, 432),
            AssetRole::Singer2,
            true,
        ),
        make_htp_clip(
            "clp_5",
            "trk_v1",
            "htp_d2_c14",
            fr(0, 98),
            fr(432, 530),
            AssetRole::Dance,
            true,
        ),
        make_htp_clip(
            "clp_6",
            "trk_v1",
            "htp_d3_c15",
            fr(0, 120),
            fr(530, 650),
            AssetRole::Dance,
            true,
        ),
        make_htp_clip(
            "clp_7",
            "trk_v1",
            "htp_s1_c16",
            fr(0, 70),
            fr(650, 720),
            AssetRole::Singer1,
            true,
        ),
    ];

    let tracks = vec![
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
        Track {
            track_id: "trk_a_vocal_guide".into(),
            kind: TrackKind::AudioVocalGuide,
            order: 2,
            magnetic_mode: false,
            muted: true,
            solo: false,
            export_enabled: false,
        },
        Track {
            track_id: "trk_a_mr_guide".into(),
            kind: TrackKind::AudioMrGuide,
            order: 3,
            magnetic_mode: false,
            muted: true,
            solo: false,
            export_enabled: false,
        },
    ];

    let htp_project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "htp-46cuts-u05".into(),
        current_rev: 1,
        audit_seq: 1,
        active_branch_id: None,
        assets: ingest.assets.clone(),
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence: seq,
            tracks,
            clips,
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::PartialCuesOnly,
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
            as_of_rev: 1,
            protected_lock_id_set: Vec::new(),
            entries: Vec::new(),
        },
        marker_layer: Default::default(),
    };
    assert!(validate_project(&htp_project).is_empty());

    // Save project JSON in cache so CLI verification tests can reuse it directly too.
    save_json(&copy_root.join("htp_project.json"), &htp_project);

    let out_dir = cache.join("renders/htp_test");
    fs::create_dir_all(&out_dir).unwrap();
    let sw_opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Medium,
    };

    // Negative gate checks on real HTP quarantine/isolated & guide audio before rendering.
    let mut bad_q = htp_project.clone();
    bad_q
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_1")
        .unwrap()
        .asset_id = "htp_unusable_raw".into();
    let blk_mp4 = out_dir.join("blk_htp_q.mp4");
    let blk_wav = out_dir.join("blk_htp_q.wav");
    assert!(matches!(
        render_project_local(&bad_q, &copy_root, &blk_mp4, &blk_wav, None, sw_opts.clone()),
        Err(MediaError::PreRenderBlocked(d)) if d.iter().any(|x| x.diagnostic.primary_code == ConflictCode::UnusableOrIsolated)
    ));
    assert!(!blk_mp4.exists() && !blk_wav.exists());

    let mut bad_ref = htp_project.clone();
    bad_ref
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_1")
        .unwrap()
        .asset_id = "htp_blind_ref".into();
    assert!(matches!(
        render_project_local(&bad_ref, &copy_root, &blk_mp4, &blk_wav, None, sw_opts.clone()),
        Err(MediaError::PreRenderBlocked(d)) if d.iter().any(|x| x.diagnostic.primary_code == ConflictCode::UnusableOrIsolated)
    ));

    let mut bad_emb = htp_project.clone();
    bad_emb
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_1")
        .unwrap()
        .audio_link
        .muted = false;
    render_project_local(&bad_emb, &copy_root, &blk_mp4, &blk_wav, None, sw_opts.clone())
        .expect("embedded video audio flag must auto-exclude, not block");
    let _ = fs::remove_file(&blk_mp4);
    let _ = fs::remove_file(&blk_wav);

    // SwBitExact dual render & verify against original_30s.wav.
    let recipe_path = out_dir.join("htp.recipe.json");
    let sw_a = render_project_local(
        &htp_project,
        &copy_root,
        &out_dir.join("htp_sw_a.mp4"),
        &out_dir.join("htp_sw_a.wav"),
        Some(&recipe_path),
        sw_opts.clone(),
    )
    .expect("HTP SwBitExact Run A");
    let sw_b = render_project_local(
        &htp_project,
        &copy_root,
        &out_dir.join("htp_sw_b.mp4"),
        &out_dir.join("htp_sw_b.wav"),
        None,
        sw_opts,
    )
    .expect("HTP SwBitExact Run B");
    let recipe = build_render_recipe(&htp_project).unwrap();
    let master_wav = copy_root.join("audio/original_30s.wav");

    let sw_rep = verify_render_pair(
        &sw_a.out_mp4,
        &sw_a.out_wav,
        &sw_b.out_mp4,
        &sw_b.out_wav,
        &htp_project,
        &recipe,
        &copy_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            master_wav: Some(master_wav.clone()),
            forbidden_tones_hz: Vec::new(),
            check_synthetic_cuts: false,
        },
    )
    .unwrap();
    save_json(&logs_dir.join("test_htp_sw_report.json"), &sw_rep);
    assert!(
        sw_rep.passed,
        "HTP SwBitExact failed: {:?}",
        sw_rep.failure_reasons
    );
    assert!(sw_rep.mp4_bytes_equal);
    assert!(sw_rep.wav_bytes_equal);
    assert_eq!(sw_rep.run_a.video_stream_meta.nb_frames, 720);
    assert_eq!(sw_rep.run_a.audio_stream_meta.wav_sample_count, 1_440_000);
    assert_eq!(sw_rep.master_pcm_max_abs_diff, Some(0));

    // HwDecodeExact dual render & verify.
    let hw_opts = RenderOptions {
        compare_mode: CompareMode::HwDecodeExact,
        preset: EncodePreset::Medium,
    };
    let hw_a = render_project_local(
        &htp_project,
        &copy_root,
        &out_dir.join("htp_hw_a.mp4"),
        &out_dir.join("htp_hw_a.wav"),
        None,
        hw_opts.clone(),
    )
    .expect("HTP HwDecodeExact Run A");
    let hw_b = render_project_local(
        &htp_project,
        &copy_root,
        &out_dir.join("htp_hw_b.mp4"),
        &out_dir.join("htp_hw_b.wav"),
        None,
        hw_opts,
    )
    .expect("HTP HwDecodeExact Run B");
    let hw_rep = verify_render_pair(
        &hw_a.out_mp4,
        &hw_a.out_wav,
        &hw_b.out_mp4,
        &hw_b.out_wav,
        &htp_project,
        &recipe,
        &copy_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::HwDecodeExact),
            master_wav: Some(master_wav),
            forbidden_tones_hz: Vec::new(),
            check_synthetic_cuts: false,
        },
    )
    .unwrap();
    save_json(&logs_dir.join("test_htp_hw_report.json"), &hw_rep);
    assert!(
        hw_rep.passed,
        "HTP HwDecodeExact failed: {:?}",
        hw_rep.failure_reasons
    );
    assert!(hw_rep.wav_bytes_equal);
    assert!(hw_rep.decoded_video_framemd5_equal);
    assert!(hw_rep.decoded_audio_pcm_equal);
    assert_eq!(hw_rep.master_pcm_max_abs_diff, Some(0));

    // Post-test SHA-256 audit of ALL 46 original cuts + 3 WAVs + 2 quarantine/ref originals.
    let after_lines = snapshot_sha256_lines(&originals);
    fs::write(
        logs_dir.join("htp_originals_after.sha256"),
        after_lines.join("\n") + "\n",
    )
    .unwrap();
    assert_eq!(
        before_lines, after_lines,
        "ORIGINALS MUTATED DURING HTP TEST!"
    );
    println!(
        "HTP_46CUTS_RO: cuts=46/46, frames=720, master_pcm_max_abs_diff=0, originals_sha256_diff=0 PASS"
    );
}
