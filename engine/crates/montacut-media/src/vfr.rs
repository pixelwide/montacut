//! VFR packet PTS inspection and exact rational CFR frame mapping.

use crate::{MediaError, run_tool};
use montacut_ir::model::VfrPtsEntry;
use montacut_ir::time::{Fps, RationalTime};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PacketPtsInfo {
    pub pts: i64,
    pub dts: Option<i64>,
    pub duration: i64,
    pub flags: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VfrInspection {
    pub stream_timebase: u32,
    pub packets: Vec<PacketPtsInfo>,
    pub vfr_pts_map: Vec<VfrPtsEntry>,
    pub is_vfr: bool,
    pub total_duration_pts: i64,
    pub nominal_fps: Fps,
}

#[derive(Debug, Deserialize)]
struct FfprobePacketsOutput {
    #[serde(default)]
    packets: Vec<FfprobeRawPacket>,
}

#[derive(Debug, Deserialize)]
struct FfprobeRawPacket {
    pts: Option<i64>,
    dts: Option<i64>,
    duration: Option<i64>,
    #[serde(default)]
    flags: String,
}

/// Inspects every packet of a video stream via `ffprobe -show_packets`,
/// sorts by presentation timestamp (for B-frame reorder tolerance), and rejects invalid PTS.
pub fn inspect_video_vfr(
    path: &Path,
    stream_index: usize,
    stream_timebase: u32,
    r_frame_rate: Fps,
    avg_frame_rate: Fps,
) -> Result<VfrInspection, MediaError> {
    if stream_timebase == 0 {
        return Err(MediaError::PtsInvalid("stream_timebase is 0".into()));
    }
    let path_str = path
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", path.display())))?;
    let stream_sel = stream_index.to_string();
    let out = run_tool(
        "ffprobe",
        &[
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-select_streams",
            &stream_sel,
            "-show_entries",
            "packet=pts,dts,duration,flags",
            "-of",
            "json",
            path_str,
        ],
    )?;

    parse_packet_pts_json(&out.stdout, stream_timebase, r_frame_rate, avg_frame_rate)
}

/// Parses `ffprobe -show_entries packet=... -of json` output into a validated [`VfrInspection`].
pub fn parse_packet_pts_json(
    json_bytes: &[u8],
    stream_timebase: u32,
    r_frame_rate: Fps,
    avg_frame_rate: Fps,
) -> Result<VfrInspection, MediaError> {
    if stream_timebase == 0 {
        return Err(MediaError::PtsInvalid("stream_timebase is 0".into()));
    }
    let parsed: FfprobePacketsOutput = serde_json::from_slice(json_bytes)
        .map_err(|e| MediaError::ProbeParse(format!("ffprobe packet JSON: {e}")))?;

    if parsed.packets.is_empty() {
        return Err(MediaError::PtsInvalid(
            "video stream contains zero packets".into(),
        ));
    }

    let mut packets = Vec::with_capacity(parsed.packets.len());
    for (raw_idx, pkt) in parsed.packets.into_iter().enumerate() {
        let pts = pkt.pts.ok_or_else(|| {
            MediaError::PtsInvalid(format!("packet #{raw_idx} missing pts (N/A)"))
        })?;
        let duration = pkt.duration.unwrap_or(0);
        if duration < 0 {
            return Err(MediaError::PtsInvalid(format!(
                "packet #{raw_idx} negative duration {duration}"
            )));
        }
        packets.push(PacketPtsInfo {
            pts,
            dts: pkt.dts,
            duration,
            flags: pkt.flags,
        });
    }

    // B-frame streams arrive in decode (DTS) order; sort by PTS before monotonicity checks.
    packets.sort_by_key(|p| (p.pts, p.dts.unwrap_or(p.pts)));

    for w in packets.windows(2) {
        if w[1].pts <= w[0].pts {
            return Err(MediaError::PtsInvalid(format!(
                "non-monotonic or duplicate pts after B-frame sort: {} -> {}",
                w[0].pts, w[1].pts
            )));
        }
    }

    let deltas: Vec<i64> = packets.windows(2).map(|w| w[1].pts - w[0].pts).collect();
    let has_non_uniform_deltas = deltas
        .first()
        .is_some_and(|first| deltas.iter().any(|d| d != first));

    // Also inspect duration mismatch between r_frame_rate and avg_frame_rate when > 1 frame.
    let rate_differs_significantly = if packets.len() > 1
        && r_frame_rate.num > 0
        && r_frame_rate.den > 0
        && avg_frame_rate.num > 0
        && avg_frame_rate.den > 0
    {
        let r_lhs = (r_frame_rate.num as i128) * (avg_frame_rate.den as i128);
        let a_rhs = (avg_frame_rate.num as i128) * (r_frame_rate.den as i128);
        let diff = (r_lhs - a_rhs).abs();
        diff * 1000 > r_lhs.abs().max(1)
    } else {
        false
    };

    let is_vfr = has_non_uniform_deltas || rate_differs_significantly;

    let first_pts = packets[0].pts;
    let last_pkt = packets.last().expect("non-empty verified above");
    let last_dur = if last_pkt.duration > 0 {
        last_pkt.duration
    } else {
        *deltas.last().unwrap_or(&0)
    };
    let total_duration_pts = (last_pkt.pts + last_dur) - first_pts.min(0);

    let vfr_pts_map = packets
        .iter()
        .enumerate()
        .map(|(idx, p)| VfrPtsEntry {
            pts: RationalTime::new(p.pts, stream_timebase, 1),
            frame_index: idx as i64,
        })
        .collect();

    Ok(VfrInspection {
        stream_timebase,
        packets,
        vfr_pts_map,
        is_vfr,
        total_duration_pts,
        nominal_fps: r_frame_rate,
    })
}

/// Validates a `vfr_pts_map` is non-empty and strictly monotonic in seconds.
pub fn validate_vfr_pts_map(map: &[VfrPtsEntry]) -> Result<(), MediaError> {
    if map.is_empty() {
        return Err(MediaError::PtsInvalid("empty vfr_pts_map".into()));
    }
    for (i, entry) in map.iter().enumerate() {
        if entry.pts.timebase == 0 || entry.pts.rate_den == 0 {
            return Err(MediaError::PtsInvalid(format!(
                "vfr_pts_map[{i}] has zero denominator"
            )));
        }
        if entry.frame_index < 0 {
            return Err(MediaError::PtsInvalid(format!(
                "vfr_pts_map[{i}] has negative frame_index {}",
                entry.frame_index
            )));
        }
        if i > 0 {
            let prev = map[i - 1].pts.seconds()?;
            let curr = entry.pts.seconds()?;
            if matches!(
                curr.cmp_exact(prev)?,
                std::cmp::Ordering::Less | std::cmp::Ordering::Equal
            ) {
                return Err(MediaError::PtsInvalid(format!(
                    "vfr_pts_map[{i}] is not strictly increasing"
                )));
            }
        }
    }
    Ok(())
}

/// Returns the source `RationalTime` PTS recorded for `frame_index`.
pub fn source_pts_for_frame(
    vfr_pts_map: &[VfrPtsEntry],
    frame_index: i64,
) -> Result<RationalTime, MediaError> {
    validate_vfr_pts_map(vfr_pts_map)?;
    vfr_pts_map
        .iter()
        .find(|e| e.frame_index == frame_index)
        .map(|e| e.pts)
        .ok_or_else(|| {
            MediaError::PtsInvalid(format!(
                "frame_index {frame_index} out of bounds for vfr_pts_map"
            ))
        })
}

/// Maps a CFR timeline frame index at `fps` to the source `frame_index` whose
/// `pts <= target_time` (upper_bound - 1) using exact `i128` rational arithmetic.
/// Matches FFmpeg's `fps=<num>/<den>:round=up` filter cadence.
pub fn frame_index_for_cfr_time(
    vfr_pts_map: &[VfrPtsEntry],
    cfr_frame: i64,
    fps: Fps,
) -> Result<i64, MediaError> {
    if fps.num == 0 || fps.den == 0 {
        return Err(MediaError::PtsInvalid("CFR fps has zero component".into()));
    }
    if cfr_frame < 0 {
        return Err(MediaError::PtsInvalid(format!(
            "negative cfr_frame {cfr_frame}"
        )));
    }
    validate_vfr_pts_map(vfr_pts_map)?;

    let target_num = (cfr_frame as i128) * (fps.den as i128);
    let target_den = fps.num as i128;

    // Find upper_bound: first index where entry.pts > target_time.
    let idx = vfr_pts_map.partition_point(|entry| {
        let lhs = (entry.pts.num as i128) * (entry.pts.rate_den as i128) * target_den;
        let rhs = target_num * (entry.pts.timebase as i128);
        lhs <= rhs
    });

    if idx == 0 {
        Ok(vfr_pts_map[0].frame_index)
    } else {
        Ok(vfr_pts_map[idx - 1].frame_index)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bframe_reorder_passes_and_duplicate_pts_fails() {
        // Packets arrive in DTS order: frame 0 (PTS 0), B-frame 2 (PTS 1024), B-frame 1 (PTS 512)
        let bframe_json = br#"{
            "packets": [
                {"pts": 0, "dts": -512, "duration": 512, "flags": "K__"},
                {"pts": 1024, "dts": 0, "duration": 512, "flags": "___"},
                {"pts": 512, "dts": 512, "duration": 512, "flags": "___"}
            ]
        }"#;
        let fps24 = Fps { num: 24, den: 1 };
        let insp = parse_packet_pts_json(bframe_json, 12288, fps24, fps24).unwrap();
        assert!(!insp.is_vfr);
        assert_eq!(insp.packets.len(), 3);
        assert_eq!(insp.packets[1].pts, 512);
        assert_eq!(insp.packets[2].pts, 1024);

        // Missing PTS (N/A) must fail loudly with PtsInvalid.
        let missing_pts =
            br#"{"packets": [{"pts": 0, "duration": 512}, {"dts": 512, "duration": 512}]}"#;
        assert!(matches!(
            parse_packet_pts_json(missing_pts, 12288, fps24, fps24),
            Err(MediaError::PtsInvalid(_))
        ));

        // Duplicate PTS after sorting must fail loudly.
        let dup_pts = br#"{"packets": [{"pts": 0, "duration": 512}, {"pts": 512, "duration": 512}, {"pts": 512, "duration": 512}]}"#;
        assert!(matches!(
            parse_packet_pts_json(dup_pts, 12288, fps24, fps24),
            Err(MediaError::PtsInvalid(_))
        ));
    }

    #[test]
    fn vfr_pts_roundtrip_math_matches_upper_bound() {
        let map = vec![
            VfrPtsEntry {
                pts: RationalTime::new(0, 12000, 1),
                frame_index: 0,
            },
            VfrPtsEntry {
                pts: RationalTime::new(800, 12000, 1),
                frame_index: 1,
            },
            VfrPtsEntry {
                pts: RationalTime::new(1600, 12000, 1),
                frame_index: 2,
            },
            VfrPtsEntry {
                pts: RationalTime::new(2400, 12000, 1),
                frame_index: 3,
            },
        ];
        let fps30 = Fps { num: 30, den: 1 };
        // At 30fps, CFR step is 400 ticks in 1/12000 timebase:
        // f0=0 -> src 0, f1=400 -> src 0, f2=800 -> src 1, f3=1200 -> src 1, f4=1600 -> src 2.
        assert_eq!(frame_index_for_cfr_time(&map, 0, fps30).unwrap(), 0);
        assert_eq!(frame_index_for_cfr_time(&map, 1, fps30).unwrap(), 0);
        assert_eq!(frame_index_for_cfr_time(&map, 2, fps30).unwrap(), 1);
        assert_eq!(frame_index_for_cfr_time(&map, 3, fps30).unwrap(), 1);
        assert_eq!(frame_index_for_cfr_time(&map, 4, fps30).unwrap(), 2);
        assert_eq!(source_pts_for_frame(&map, 2).unwrap().num, 1600);
    }
}
