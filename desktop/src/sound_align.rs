//! Server-side sound position alignment input + deterministic NCC planner.
//!
//! Mirrors `src/lib/editor/audioAlign.ts::planSoundAlign` so the UI can either
//! compute locally from `/api/waveform` or call `POST /api/sound_align/analyze`
//! and receive the same plan shape from the waveform files generated at import.

use montacut_ir::model::Clip;
use montacut_ir::time::Fps;
use montacut_media::proxy::WaveformBin;
use serde::{Deserialize, Serialize};

pub const SOUND_ALIGN_LOD: u32 = 1024;
pub const SOUND_ALIGN_MAX_BINS: usize = 8192;

#[derive(Debug, Clone)]
pub struct AlignClipInput {
    pub clip_id: String,
    pub envelope: Vec<f64>,
    pub locked: bool,
    pub current_start_frame: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlignCandidate {
    pub start_sec: f64,
    pub score: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlignUnplaced {
    pub clip_id: String,
    pub reason: String,
    pub candidates: Vec<AlignCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlignAssignment {
    pub clip_id: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub start_frame: i64,
    pub end_frame: i64,
    pub score: f64,
    pub track_index: usize,
    pub is_main_track: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlignUndo {
    pub clip_id: String,
    pub from_frame: Option<i64>,
    pub to_frame: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlignRecipe {
    pub kind: String,
    pub version: u32,
    pub method: String,
    pub hop_sec: f64,
    pub fps: f64,
    pub fingerprint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlignPlan {
    pub recipe: AlignRecipe,
    pub assignments: Vec<AlignAssignment>,
    pub unplaced: Vec<AlignUnplaced>,
    pub track_count: usize,
    pub main_track_index: usize,
    pub undo: Vec<AlignUndo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EnvelopeSlice {
    pub start_bin: usize,
    pub count: usize,
    pub envelope: Vec<f64>,
}

fn js_round(v: f64) -> f64 {
    if v >= 0.0 {
        (v + 0.5).floor()
    } else {
        (v - 0.5).ceil()
    }
}

fn round_to(v: f64, factor: f64) -> f64 {
    js_round(v * factor) / factor
}

/// Slices a clip's source range into the 1024-sample waveform envelope used by
/// sound alignment. Matches `sliceAudioWaveformBins` + EditorShell's envelope map.
pub fn envelope_for_clip(
    bins: &[WaveformBin],
    clip: &Clip,
    fps: Fps,
    sample_rate: u32,
    lod: u32,
) -> EnvelopeSlice {
    let fps_val = (fps.num.max(1) as f64 / fps.den.max(1) as f64).max(1.0);
    let start_sec = clip.src_range.start.num.max(0) as f64 / fps_val;
    let end_sec = (clip.src_range.end.num as f64 / fps_val).max(start_sec);
    let sr = sample_rate.max(1) as f64;
    let lod_f = lod.max(1) as f64;
    let start_bin = ((start_sec * sr / lod_f).floor()).max(0.0) as usize;
    let end_bin = ((end_sec * sr / lod_f).ceil()).max(0.0) as usize;
    let requested = end_bin.saturating_sub(start_bin).max(1).min(SOUND_ALIGN_MAX_BINS);
    let start = start_bin.min(bins.len());
    let end = (start + requested).min(bins.len());
    let envelope = bins[start..end]
        .iter()
        .map(|b| (b.min as f64).abs().max((b.max as f64).abs()))
        .collect();
    EnvelopeSlice {
        start_bin: start,
        count: requested,
        envelope,
    }
}

fn match_one(clip: &[f64], track: &[f64], hop_sec: f64) -> Vec<AlignCandidate> {
    let n = clip.len();
    if n == 0 || n > track.len() {
        return Vec::new();
    }
    let nf = n as f64;
    let clip_mean = clip.iter().sum::<f64>() / nf;
    let clip_var = clip
        .iter()
        .map(|v| (v - clip_mean) * (v - clip_mean))
        .sum::<f64>()
        / nf;
    if clip_var.sqrt() < 1e-9 {
        return Vec::new();
    }
    let clip_std = clip_var.sqrt();

    let mut prefix = vec![0.0_f64; track.len() + 1];
    let mut prefix_sq = vec![0.0_f64; track.len() + 1];
    for (i, v) in track.iter().enumerate() {
        prefix[i + 1] = prefix[i] + *v;
        prefix_sq[i + 1] = prefix_sq[i] + *v * *v;
    }

    let windows = track.len() - n + 1;
    let mut scores = Vec::with_capacity(windows);
    for o in 0..windows {
        let seg_sum = prefix[o + n] - prefix[o];
        let seg_sq = prefix_sq[o + n] - prefix_sq[o];
        let mean = seg_sum / nf;
        let var = (seg_sq / nf - mean * mean).max(0.0);
        let s = var.sqrt();
        if s < 1e-9 {
            scores.push(-1.0);
            continue;
        }
        let mut dot = 0.0;
        for j in 0..n {
            dot += clip[j] * track[o + j];
        }
        let cov = (dot - nf * clip_mean * mean) / (nf * clip_std * s);
        scores.push(cov);
    }

    let mut order: Vec<usize> = (0..windows).collect();
    order.sort_by(|&a, &b| {
        scores[b]
            .total_cmp(&scores[a])
            .then_with(|| a.cmp(&b))
    });
    let min_dist = (n / 2).max(1) as f64;
    let mut picked: Vec<AlignCandidate> = Vec::new();
    for idx in order {
        if picked.len() >= 5 {
            break;
        }
        let start_sec = round_to(idx as f64 * hop_sec, 10_000.0);
        if picked
            .iter()
            .any(|p| ((p.start_sec / hop_sec) - idx as f64).abs() < min_dist)
        {
            continue;
        }
        picked.push(AlignCandidate {
            start_sec,
            score: round_to(scores[idx], 1_000_000.0),
        });
    }
    picked
}

fn fingerprint(clips: &[AlignClipInput], track: &[f64]) -> String {
    let mut h: u32 = 2_166_136_261;
    let mut mix = |v: f64| {
        let q = (js_round(v * 1_000_000.0) as i64 & 0xff) as u32;
        h ^= q;
        h = h.wrapping_mul(16_777_619);
    };
    for v in track {
        mix(*v);
    }
    let mut ordered: Vec<&AlignClipInput> = clips.iter().collect();
    ordered.sort_by(|a, b| a.clip_id.cmp(&b.clip_id));
    for c in ordered {
        for ch in c.clip_id.chars() {
            mix(ch as u32 as f64 / 1000.0);
        }
        for v in &c.envelope {
            mix(*v);
        }
    }
    format!("{h:08x}")
}

pub fn plan_sound_align(
    clips: &[AlignClipInput],
    track_envelope: &[f64],
    hop_sec: f64,
    fps: f64,
    main_track_index: usize,
) -> AlignPlan {
    struct PlacedDraft {
        clip_id: String,
        start_sec: f64,
        end_sec: f64,
        start_frame: i64,
        end_frame: i64,
        score: f64,
    }
    let mut placed: Vec<PlacedDraft> = Vec::new();
    let mut unplaced: Vec<AlignUnplaced> = Vec::new();
    for clip in clips {
        if clip.locked {
            unplaced.push(AlignUnplaced {
                clip_id: clip.clip_id.clone(),
                reason: "잠긴 클립이라 건드리지 않음".into(),
                candidates: Vec::new(),
            });
            continue;
        }
        let candidates = match_one(&clip.envelope, track_envelope, hop_sec);
        if candidates.is_empty() {
            unplaced.push(AlignUnplaced {
                clip_id: clip.clip_id.clone(),
                reason: "오디오가 비었거나 원곡보다 김".into(),
                candidates: Vec::new(),
            });
            continue;
        }
        let clip_sec = clip.envelope.len() as f64 * hop_sec;
        let threshold = if clip_sec < 2.0 {
            0.9
        } else if clip_sec < 5.0 {
            0.8
        } else {
            0.7
        };
        let best = &candidates[0];
        if best.score < threshold {
            unplaced.push(AlignUnplaced {
                clip_id: clip.clip_id.clone(),
                reason: format!("신뢰도 낮음 ({:.3} < {:.3})", best.score, threshold),
                candidates,
            });
            continue;
        }
        if let Some(second) = candidates.get(1)
            && best.score - second.score < 0.05
        {
            unplaced.push(AlignUnplaced {
                clip_id: clip.clip_id.clone(),
                reason: "반복 구간이라 후보가 둘 이상 비슷함 — 직접 골라주세요".into(),
                candidates,
            });
            continue;
        }
        let start_frame = js_round(best.start_sec * fps) as i64;
        let dur_frames = (js_round(clip_sec * fps) as i64).max(1);
        placed.push(PlacedDraft {
            clip_id: clip.clip_id.clone(),
            start_sec: round_to(start_frame as f64 / fps, 10_000.0),
            end_sec: round_to((start_frame + dur_frames) as f64 / fps, 10_000.0),
            start_frame,
            end_frame: start_frame + dur_frames,
            score: best.score,
        });
    }
    placed.sort_by(|a, b| {
        a.start_frame
            .cmp(&b.start_frame)
            .then_with(|| a.clip_id.cmp(&b.clip_id))
    });
    let mut track_ends: Vec<i64> = Vec::new();
    let mut assignments = Vec::with_capacity(placed.len());
    for p in &placed {
        let track_index = match track_ends.iter().position(|end| *end <= p.start_frame) {
            Some(i) => {
                track_ends[i] = p.end_frame;
                i
            }
            None => {
                track_ends.push(p.end_frame);
                track_ends.len() - 1
            }
        };
        assignments.push(AlignAssignment {
            clip_id: p.clip_id.clone(),
            start_sec: p.start_sec,
            end_sec: p.end_sec,
            start_frame: p.start_frame,
            end_frame: p.end_frame,
            score: p.score,
            track_index,
            is_main_track: track_index == main_track_index,
        });
    }
    let by_id: std::collections::HashMap<&str, &AlignClipInput> = clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();
    let undo = assignments
        .iter()
        .map(|a| AlignUndo {
            clip_id: a.clip_id.clone(),
            from_frame: by_id
                .get(a.clip_id.as_str())
                .and_then(|c| c.current_start_frame),
            to_frame: a.start_frame,
        })
        .collect();
    AlignPlan {
        recipe: AlignRecipe {
            kind: "audio-match-batch".into(),
            version: 2,
            method: "envelope-ncc".into(),
            hop_sec,
            fps,
            fingerprint: fingerprint(clips, track_envelope),
        },
        assignments,
        unplaced,
        track_count: track_ends.len(),
        main_track_index,
        undo,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use montacut_ir::model::{ClipOrigin, CreatedBy, AudioLink, SyncParent, Transform};
    use montacut_ir::time::{RationalTime, Speed, TimeRange};

    #[test]
    fn places_excerpt_at_matching_offset_and_skips_locked() {
        let track: Vec<f64> = (0..600)
            .map(|i| 0.5 + 0.5 * (i as f64 / 7.0).sin() + if i % 50 == 0 { 1.0 } else { 0.0 })
            .collect();
        let clip_env = track[200..350].to_vec();
        let clips = vec![
            AlignClipInput {
                clip_id: "c1".into(),
                envelope: clip_env.clone(),
                locked: false,
                current_start_frame: Some(0),
            },
            AlignClipInput {
                clip_id: "l1".into(),
                envelope: clip_env,
                locked: true,
                current_start_frame: Some(0),
            },
        ];
        let plan = plan_sound_align(&clips, &track, 0.01, 30.0, 0);
        assert_eq!(plan.assignments.len(), 1);
        assert_eq!(plan.assignments[0].start_frame, 60);
        assert_eq!(plan.undo[0].from_frame, Some(0));
        assert_eq!(plan.undo[0].to_frame, 60);
        assert_eq!(plan.unplaced.len(), 1);
        assert_eq!(plan.unplaced[0].clip_id, "l1");
    }

    #[test]
    fn envelope_slice_matches_clip_source_range() {
        let bins: Vec<WaveformBin> = (0..1000)
            .map(|i| WaveformBin {
                min: -(i as i16 % 1000),
                max: (i as i16 % 500) + 1,
                rms: 0,
            })
            .collect();
        let clip = Clip {
            clip_id: "c".into(),
            track_id: "t".into(),
            asset_id: "a".into(),
            role_hint: None,
            sub_role_hint: None,
            src_range: TimeRange {
                start: RationalTime::new(0, 30, 1),
                end: RationalTime::new(30, 30, 1),
            },
            tl_range: TimeRange {
                start: RationalTime::new(0, 30, 1),
                end: RationalTime::new(30, 30, 1),
            },
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            transform: Transform::identity(),
            audio_link: AudioLink {
                linked_audio_clip_id: None,
                gain_milli_db: 0,
                muted: false,
                l_cut_offset: RationalTime::new(0, 30, 1),
                audio_tail_range: None,
            },
            sync_parent: SyncParent {
                parent_clip_id: None,
                offset: RationalTime::new(0, 30, 1),
            },
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 0,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        };
        let slice = envelope_for_clip(&bins, &clip, Fps { num: 30, den: 1 }, 48_000, 1024);
        assert_eq!(slice.start_bin, 0);
        assert_eq!(slice.count, 47);
        assert_eq!(slice.envelope.len(), 47);
        assert_eq!(slice.envelope[1], 2.0);
    }
}
