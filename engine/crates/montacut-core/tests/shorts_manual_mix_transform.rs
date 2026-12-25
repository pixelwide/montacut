mod common;

use common::{assert_all_15_invariants_clean, frames, frames_t, load_project};
use montacut_core::{ClipEdge, CommandOutcome, ManualCommand, Session, ordered_codes};
use montacut_ir::model::{ConflictCode, Crop, Subtitle, Transform, TransitionKind};

fn expect_committed(outcome: CommandOutcome, label: &str) {
    match outcome {
        CommandOutcome::Committed { diff_report, .. } => {
            assert_all_15_invariants_clean(&diff_report);
        }
        other => panic!("{label}: expected Committed, got {other:?}"),
    }
}

fn expect_rejected(outcome: CommandOutcome, expected_code: Option<ConflictCode>, label: &str) {
    match outcome {
        CommandOutcome::Rejected { diagnostics, .. } => {
            assert!(
                !diagnostics.is_empty(),
                "{label}: expected diagnostics on rejection"
            );
            if let Some(code) = expected_code {
                assert!(
                    diagnostics
                        .iter()
                        .any(|d| ordered_codes(&d.diagnostic).contains(&code)),
                    "{label}: expected {code:?}, got {diagnostics:?}"
                );
            }
        }
        other => panic!("{label}: expected Rejected, got {other:?}"),
    }
}

#[test]
fn shorts_transform_audio_mix_korean_subtitles_and_undo_redo() {
    let project = load_project("fixtures/synthetic/exchange/shorts.project.json");
    let mut session = Session::new(project);
    let rev0_hash = session.state_hash().unwrap();

    // 1. 9:16 Transform (Scale / Position / Crop) on unlocked clip + invalid transform guard
    let fill_transform = Transform {
        x_micro: -120_000,
        y_micro: 0,
        scale_x_micro: 1_777_778,
        scale_y_micro: 1_777_778,
        crop: Crop {
            top_micro: 0,
            right_micro: 100_000,
            bottom_micro: 0,
            left_micro: 100_000,
        },
        opacity_micro: 1_000_000,
        keyframes: vec![],
    };
    let out_tf = session
        .execute_manual(ManualCommand::SetClipTransform {
            clip_id: "clp_ending".into(),
            transform: fill_transform.clone(),
        })
        .unwrap();
    expect_committed(out_tf, "SetClipTransform on clp_ending");
    assert_eq!(
        session
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_ending")
            .unwrap()
            .transform,
        fill_transform
    );

    let invalid_crop = session
        .execute_manual(ManualCommand::SetClipTransform {
            clip_id: "clp_ending".into(),
            transform: Transform {
                crop: Crop {
                    top_micro: 0,
                    right_micro: 500_000,
                    bottom_micro: 0,
                    left_micro: 500_000,
                },
                ..Transform::identity()
            },
        })
        .unwrap();
    expect_rejected(invalid_crop, Some(ConflictCode::GapOrDuration), "invalid crop sum");

    // 2. Dialogue / SFX / BGM multi-track gain & fade + guide audio guard
    let out_dial = session
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: "clp_dialogue".into(),
            gain_milli_db: 0,
            muted: false,
            fade_in_frames: 5,
            fade_out_frames: 5,
        })
        .unwrap();
    expect_committed(out_dial, "unmute dialogue with fade");

    let out_sfx = session
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: "clp_sfx_hit".into(),
            gain_milli_db: -3_000,
            muted: false,
            fade_in_frames: 2,
            fade_out_frames: 2,
        })
        .unwrap();
    expect_committed(out_sfx, "unmute sfx hit");

    let out_bgm = session
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: "clp_bgm".into(),
            gain_milli_db: -6_000,
            muted: false,
            fade_in_frames: 15,
            fade_out_frames: 15,
        })
        .unwrap();
    expect_committed(out_bgm, "unmute bgm with ducking and fades");

    let bgm_clip = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_bgm")
        .unwrap();
    assert!(!bgm_clip.audio_link.muted);
    assert_eq!(bgm_clip.audio_link.gain_milli_db, -6_000);
    assert_eq!(
        bgm_clip.transition_in.as_ref().map(|t| (t.kind, t.spans_adjacent_frames)),
        Some((TransitionKind::FadeIn, 15))
    );
    assert_eq!(
        bgm_clip.transition_out.as_ref().map(|t| (t.kind, t.spans_adjacent_frames)),
        Some((TransitionKind::FadeOut, 15))
    );

    let guide_unmute = session
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: "clp_vocal_guide".into(),
            gain_milli_db: 0,
            muted: false,
            fade_in_frames: 0,
            fade_out_frames: 0,
        })
        .unwrap();
    expect_committed(guide_unmute, "guide audio unmute (preview-only stem)");

    let excessive_gain = session
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: "clp_bgm".into(),
            gain_milli_db: 30_000,
            muted: false,
            fade_in_frames: 0,
            fade_out_frames: 0,
        })
        .unwrap();
    expect_rejected(excessive_gain, Some(ConflictCode::GapOrDuration), "excessive gain");

    let excessive_fade = session
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: "clp_sfx_hit".into(),
            gain_milli_db: 0,
            muted: false,
            fade_in_frames: 8,
            fade_out_frames: 8,
        })
        .unwrap();
    expect_rejected(excessive_fade, Some(ConflictCode::GapOrDuration), "fade longer than clip");

    // 3. Korean multi-line subtitles: Add -> Update -> Delete + Undo/Redo
    let new_sub = Subtitle {
        subtitle_id: "sub_03_ko".into(),
        track_id: "trk_sub".into(),
        tl_range: frames(360, 440),
        text: "세 번째 줄까지\n한글 자막이\n선명하게 들어간다".into(),
        language: "ko".into(),
        font_sha256: None,
        style: None,
    };
    expect_committed(
        session
            .execute_manual(ManualCommand::AddSubtitle { subtitle: new_sub })
            .unwrap(),
        "AddSubtitle Korean 3-line",
    );
    assert_eq!(session.project().timeline.subtitles.len(), 3);

    expect_committed(
        session
            .execute_manual(ManualCommand::UpdateSubtitle {
                subtitle_id: "sub_03_ko".into(),
                new_tl_range: frames(365, 445),
                new_text: "수정된 한글 자막\n세이프 존 확인".into(),
                new_style: None,
            })
            .unwrap(),
        "UpdateSubtitle Korean",
    );

    let after_edit_hash = session.state_hash().unwrap();

    expect_committed(
        session
            .execute_manual(ManualCommand::DeleteSubtitle {
                subtitle_id: "sub_03_ko".into(),
            })
            .unwrap(),
        "DeleteSubtitle",
    );
    assert_eq!(session.project().timeline.subtitles.len(), 2);

    // Undo back to edited state, Redo delete, then undo all the way to rev0
    session.undo().unwrap().expect("undo delete subtitle");
    assert_eq!(session.state_hash().unwrap(), after_edit_hash);
    session.redo().unwrap().expect("redo delete subtitle");
    assert_eq!(session.project().timeline.subtitles.len(), 2);

    while session.undo().unwrap().is_some() {}
    assert_eq!(session.state_hash().unwrap(), rev0_hash);
}

#[test]
fn shorts_lock05_four_negative_guards() {
    let project = load_project("fixtures/synthetic/exchange/shorts.project.json");
    let mut session = Session::new(project);
    let initial_hash = session.state_hash().unwrap();

    // 1. lck_speaker (0..180): deleting protected speaker clip is blocked
    let r1 = session
        .execute_manual(ManualCommand::DeleteClip {
            clip_id: "clp_speaker".into(),
            ripple: false,
        })
        .unwrap();
    expect_rejected(r1, None, "LOCK-05 lck_speaker delete");

    // 2. lck_dialogue_end (150): shortening dialogue end violates dialogue_end anchor
    let r2 = session
        .execute_manual(ManualCommand::TrimEdge {
            clip_id: "clp_dialogue".into(),
            edge: ClipEdge::End,
            new_time: frames_t(135),
            ripple: false,
        })
        .unwrap();
    expect_rejected(r2, None, "LOCK-05 lck_dialogue_end trim");

    // 3. lck_pause (150..180, min_gap_frames 30): trimming speaker below 180 breaks the pause guard
    let r3 = session
        .execute_manual(ManualCommand::TrimEdge {
            clip_id: "clp_speaker".into(),
            edge: ClipEdge::End,
            new_time: frames_t(170),
            ripple: false,
        })
        .unwrap();
    expect_rejected(r3, None, "LOCK-05 lck_pause gap violation");

    // 4. lck_reversal (180..210): deleting reversal clip is blocked
    let r4 = session
        .execute_manual(ManualCommand::DeleteClip {
            clip_id: "clp_reversal".into(),
            ripple: false,
        })
        .unwrap();
    expect_rejected(r4, None, "LOCK-05 lck_reversal delete");

    assert_eq!(session.state_hash().unwrap(), initial_hash);
}
