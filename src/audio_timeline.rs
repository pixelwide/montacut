use super::*;
/// Nearest playhead, other clip edge or marker, deterministic lower-sample tie break.
#[cfg(test)]
pub fn snap_sample(target: i64, anchors: &[i64], threshold: i64, enabled: bool) -> i64 {
    snap_candidate(target, anchors, threshold, enabled).unwrap_or(target)
}
fn snap_candidate(target: i64, anchors: &[i64], threshold: i64, enabled: bool) -> Option<i64> {
    if !enabled {
        return None;
    }
    anchors
        .iter()
        .copied()
        .filter(|n| n.abs_diff(target) <= threshold.max(0) as u64)
        .min_by_key(|n| (n.abs_diff(target), *n))
}
impl AddClipSession {
    pub fn nudge_samples(&mut self, id: &str, delta: i64) -> Result<()> {
        let rows = self.rows()?;
        let clip = rows
            .iter()
            .find(|r| r["kind"] == "clips" && r["id"] == id)
            .ok_or("select a clip")?;
        let start = field(clip, "startFrame")?;
        let offset = clip["startOffsetSamples"].as_i64().unwrap_or(0);
        let origin =
            montacut_protocol::clip_start_samples(start, offset).map_err(|_| "sample origin")?;
        let target = origin.checked_add(delta).ok_or("sample nudge overflow")?;
        if target < 0 {
            return Err("audio start before timeline".into());
        }
        // Preserve the frame anchor while the offset fits; normalize only across the +/- 1 s bound.
        let changed = offset.checked_add(delta).ok_or("sample offset overflow")?;
        let (frame, offset) = if (-48000..=48000).contains(&changed) {
            (start, changed)
        } else {
            (target as u64 / 1600, target % 1600)
        };
        self.command(
            "clip.move",
            json!({"clipId":id,"startFrame":frame,"offsetSamples":offset}),
        )?;
        Ok(())
    }
    pub fn drag_snapped(&mut self, id: &str, delta: i64, playhead: u64, snap: bool) -> Result<()> {
        self.drag_samples_snapped(
            id,
            delta.checked_mul(1600).ok_or("drag overflow")?,
            playhead,
            snap,
        )
    }
    pub fn drag_samples_snapped(
        &mut self,
        id: &str,
        delta: i64,
        playhead: u64,
        snap: bool,
    ) -> Result<()> {
        let rows = self.rows()?;
        let clip = rows
            .iter()
            .find(|r| r["kind"] == "clips" && r["id"] == id)
            .ok_or("clip")?;
        let origin = montacut_protocol::clip_start_samples(
            field(clip, "startFrame")?,
            clip["startOffsetSamples"].as_i64().unwrap_or(0),
        )
        .map_err(|_| "clip origin")?;
        let target = origin.checked_add(delta).ok_or("drag overflow")?;
        if target < 0 {
            return Err("drag before timeline".into());
        }
        let mut anchors = vec![playhead as i64 * 1600];
        for row in &rows {
            if row["kind"] == "markers" {
                if let Some(n) = row["frame"].as_i64() {
                    anchors.push(n * 1600);
                }
            }
            if row["kind"] == "clips" && row["id"] != id {
                let start = montacut_protocol::clip_start_samples(
                    field(row, "startFrame")?,
                    row["startOffsetSamples"].as_i64().unwrap_or(0),
                )
                .map_err(|_| "snap origin")?;
                anchors.push(start);
                anchors.push(start + field(row, "durationFrames")? as i64 * 1600);
            }
        }
        let length = field(clip, "durationFrames")? as i64 * 1600;
        let snapped = [
            snap_candidate(target, &anchors, 1600, snap),
            snap_candidate(target + length, &anchors, 1600, snap).map(|n| n - length),
        ]
        .into_iter()
        .flatten()
        .min_by_key(|n| (n.abs_diff(target), *n))
        .unwrap_or(target);
        if snapped < 0 {
            return Err("snap before timeline".into());
        }
        if snapped == origin {
            return Ok(());
        }
        self.command(
            "clip.move",
            json!({"clipId":id,"startFrame":snapped as u64/1600,"offsetSamples":snapped%1600}),
        )?;
        Ok(())
    }
    pub fn marker_add(&mut self, frame: u64, label: &str) -> Result<String> {
        let id = self.unique_id("markers", "marker")?;
        self.command(
            "marker.add",
            json!({"markerId":id,"frame":frame,"label":label}),
        )?;
        Ok(id)
    }
    pub fn marker_remove_at(&mut self, frame: u64) -> Result<()> {
        let row = self
            .rows()?
            .into_iter()
            .find(|r| r["kind"] == "markers" && r["frame"] == frame)
            .ok_or("no marker at playhead")?;
        self.command("marker.remove", json!({"markerId":row["id"]}))?;
        Ok(())
    }
    pub fn mix_track(&mut self, track: &str, delta_db: f64, toggle_mute: bool) -> Result<()> {
        let rows = self.rows()?;
        let t = rows
            .iter()
            .find(|r| r["kind"] == "tracks" && r["id"] == track)
            .ok_or("audio track has no clips")?;
        let commands = if toggle_mute && track == "t" {
            let clips = rows
                .iter()
                .filter(|r| r["kind"] == "clips" && reference(r, "tracks") == Some(track))
                .collect::<Vec<_>>();
            let muted = !clips.iter().all(|r| r["audioMuted"] == true);
            clips
                .into_iter()
                .map(|c| json!({"kind":"clip.audio_mix","args":{"clipId":c["id"],"muted":muted}}))
                .collect()
        } else if toggle_mute {
            vec![json!({"kind":"track.mute","args":{"trackId":track,"muted":t["mute"]!=true}})]
        } else {
            rows.iter().filter(|r|r["kind"]=="clips"&&reference(r,"tracks")==Some(track)).map(|c|
            json!({"kind":"clip.audio_mix","args":{"clipId":c["id"],"gain":(c["audioGain"].as_f64().unwrap_or(0.)+delta_db).clamp(-60.,12.)}})).collect::<Vec<_>>()
        };
        if commands.is_empty() {
            return Err("audio track has no clips".into());
        }
        self.command("command.batch", json!({"commands":commands}))?;
        Ok(())
    }
    pub fn marker_loop(&self, frame: u64) -> Result<(u64, u64)> {
        let mut frames = self
            .rows()?
            .iter()
            .filter(|r| r["kind"] == "markers")
            .filter_map(|r| r["frame"].as_u64())
            .collect::<Vec<_>>();
        frames.sort_unstable();
        frames
            .windows(2)
            .find(|p| p[0] <= frame && frame < p[1])
            .or_else(|| frames.windows(2).next())
            .map(|p| (p[0], p[1]))
            .ok_or("two markers required for loop".into())
    }
}
#[test]
fn snap_toggle_edges_markers_and_ties() {
    let anchors = [0, 1600, 3200, 4800];
    assert_eq!(snap_sample(1700, &anchors, 150, true), 1600);
    assert_eq!(snap_sample(1700, &anchors, 150, false), 1700);
    assert_eq!(snap_sample(2000, &anchors, 150, true), 2000);
    assert_eq!(snap_sample(2400, &anchors, 800, true), 1600);
}

#[test]
fn start_only_snap_candidate_is_not_beaten_by_unmatched_end() {
    let (_dir, mut session) = review_fixture();
    // Start approaches frame 10 by 100 samples; the end is far from every anchor.
    session
        .drag_samples_snapped("c", 10 * 1600 + 100, 10, true)
        .unwrap();
    let row = session
        .rows()
        .unwrap()
        .into_iter()
        .find(|r| r["kind"] == "clips")
        .unwrap();
    assert_eq!(
        montacut_protocol::clip_start_samples(
            field(&row, "startFrame").unwrap(),
            row["startOffsetSamples"].as_i64().unwrap_or(0)
        )
        .unwrap(),
        16000
    );
    session.drag_samples_snapped("c", 100, 10, false).unwrap();
    let row = session
        .rows()
        .unwrap()
        .into_iter()
        .find(|r| r["kind"] == "clips")
        .unwrap();
    assert_eq!(
        montacut_protocol::clip_start_samples(
            field(&row, "startFrame").unwrap(),
            row["startOffsetSamples"].as_i64().unwrap()
        )
        .unwrap(),
        16100
    );
    session.close().unwrap();
}
