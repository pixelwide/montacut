use super::*;
/// Rank both edges in start-sample coordinates. An end anchor before the
/// clip length cannot place the clip on the timeline, even if it is closest.
fn snapped_start(target: i64, length: i64, anchors: &[i64], threshold: u64, snap: bool) -> i64 {
    let fallback = target.max(0);
    if !snap {
        return fallback;
    }
    anchors
        .iter()
        .flat_map(|&anchor| [Some(anchor), anchor.checked_sub(length)])
        .flatten()
        .filter(|&start| start >= 0 && start.abs_diff(target) <= threshold)
        .min_by_key(|&start| (start.abs_diff(target), start))
        .unwrap_or(fallback)
}

#[test]
fn snap_off_negative_target_stops_at_zero() {
    assert_eq!(snapped_start(-1, 48000, &[100], 1600, false), 0);
}

#[test]
fn snap_negative_target_without_anchors_stops_at_zero() {
    assert_eq!(snapped_start(-3200, 48000, &[], 1600, true), 0);
}

#[test]
fn snap_near_zero_keeps_a_legal_drag() {
    // A playhead one frame before the end would move the start before zero.
    assert_eq!(snapped_start(0, 48000, &[46400], 1600, true), 0);
}
#[test]
fn snap_near_zero_uses_next_legal_end() {
    // The closest end implies -48 samples. The next one starts at +480.
    assert_eq!(snapped_start(48, 48000, &[47952, 48480], 1600, true), 480);
}
#[test]
fn snap_preserves_edge_ties_and_sample_precision() {
    let anchors = [-48, 480, 48160];
    assert_eq!(snapped_start(320, 48000, &anchors, 1600, true), 160);
    assert_eq!(snapped_start(320, 48000, &anchors, 1600, false), 320);
    assert_eq!(snapped_start(0, 48000, &[-48, 480], 1600, true), 480);
}

impl AddClipSession {
    pub fn begin_alignment(&mut self, target: &str) -> Result<()> {
        let reference = self.alignment_reference.as_deref().ok_or("sound alignment")?;
        if reference == target || self.pending_alignment.is_some() {
            return Err("sound alignment".into());
        }
        let (_, reply) = engine_command(
            &mut *self.client.lock().map_err(|_| "control lock")?,
            &mut self.replica, self.source, "analysis.sound_alignment",
            json!({"referenceClipId":reference,"clipIds":[target]}),
        )?;
        if !reply["jobId"].is_string() { return Err("sound alignment".into()); }
        self.pending_alignment = Some((reply["jobId"].clone(), std::time::Instant::now()));
        Ok(())
    }

    pub fn poll_alignment(&mut self) -> Result<bool> {
        let Some((job, next)) = self.pending_alignment.as_ref() else { return Ok(false) };
        if std::time::Instant::now() < *next { return Ok(false); }
        let job = job.clone();
        self.pending_alignment = None;
        let reply = self.client.lock().map_err(|_| "control lock")?
            .request(json!({"type":"job.get", "jobId":job, "requestId":id()?}))
            .map_err(|_| "sound alignment")?;
        match reply["job"]["state"].as_str() {
            Some("QUEUED" | "RUNNING") => {
                self.pending_alignment = Some((job, std::time::Instant::now() + std::time::Duration::from_millis(125)));
                Ok(false)
            }
            Some("SUCCEEDED") => {
                self.cancel_frames();
                let (_, result) = engine_command(
                    &mut *self.client.lock().map_err(|_| "control lock")?,
                    &mut self.replica, self.source, "alignment.apply", json!({"jobId":job}),
                )?;
                if result["outcome"] != "Committed" { return Err("sound alignment".into()); }
                if result["changed"] == true && self.refresh()?[2]["revision"] != result["newRevision"] {
                    return Err("engine revision mismatch".into());
                }
                Ok(true)
            }
            _ => Err("sound alignment".into()),
        }
    }

    pub fn nudge_samples(&mut self, id: &str, delta: i64) -> Result<()> {
        let rows = self.rows()?;
        let clip = rows
            .iter()
            .find(|r| r["kind"] == "clips" && r["id"] == id)
            .ok_or("select a clip")?;
        let start = field(clip, "startFrame")?;
        let offset = clip["startOffsetSamples"].as_i64().unwrap_or(0);
        let args = montacut_protocol::sample_nudge_args(id, start, offset, delta)?;
        self.command("clip.move", args)?;
        Ok(())
    }
    pub fn drag_snapped(
        &mut self,
        id: &str,
        frames: i64,
        samples: i64,
        playhead: u64,
        snap: bool,
    ) -> Result<()> {
        let rows = self.rows()?;
        let clip = rows
            .iter()
            .find(|r| r["kind"] == "clips" && r["id"] == id)
            .ok_or("clip")?;
        let video = reference(clip, "tracks") == Some("t");
        let delta = if video {
            frames.checked_mul(1600).ok_or("drag overflow")?
        } else {
            samples
        };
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
        // Video moves must stay on the frame grid even near sample-accurate audio.
        if video {
            anchors.retain(|anchor| anchor % 1600 == 0);
        }
        let length = field(clip, "durationFrames")? as i64 * 1600;
        let snapped = snapped_start(target, length, &anchors, 1600, snap);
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
    assert_eq!(snapped_start(1700, 48000, &anchors, 150, true), 1600);
    assert_eq!(snapped_start(1700, 48000, &anchors, 150, false), 1700);
    assert_eq!(snapped_start(2000, 48000, &anchors, 150, true), 2000);
    assert_eq!(snapped_start(2400, 48000, &anchors, 800, true), 1600);
}

#[test]
fn start_only_snap_candidate_is_not_beaten_by_unmatched_end() {
    let (dir, mut session) = review_fixture();
    let audio = dir.0.join("snap.wav");
    commercial_check::write_kick(&audio, 12000).unwrap();
    session.place(&audio, 0).unwrap();
    let rows = session.rows().unwrap();
    let clip = rows.iter().find(|r| r["kind"] == "clips" && reference(r, "tracks") != Some("t")).unwrap();
    let id = clip["id"].as_str().unwrap();
    // Start approaches frame 10 by 100 samples; the end is far from every anchor.
    session
        .drag_snapped(id, 10, 10 * 1600 + 100, 10, true)
        .unwrap();
    let row = session
        .rows()
        .unwrap()
        .into_iter()
        .find(|r| r["kind"] == "clips" && r["id"] == id)
        .unwrap();
    assert_eq!(
        montacut_protocol::clip_start_samples(
            field(&row, "startFrame").unwrap(),
            row["startOffsetSamples"].as_i64().unwrap_or(0)
        )
        .unwrap(),
        16000
    );
    session.drag_snapped(id, 0, 100, 10, false).unwrap();
    let row = session
        .rows()
        .unwrap()
        .into_iter()
        .find(|r| r["kind"] == "clips" && r["id"] == id)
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

#[test]
fn video_drag_ignores_subframe_audio_anchor() {
    let (_dir, mut session) = review_fixture();
    session.command("clip.duplicate", json!({"clipId":"c","newClipId":"neighbor","startFrame":70})).unwrap();
    session.nudge_samples("neighbor", 480).unwrap();
    session.drag_snapped("c", 10, 16000, 0, true).unwrap();
    let rows = session.rows().unwrap();
    let clip = rows.iter().find(|r| r["kind"] == "clips" && r["id"] == "c").unwrap();
    assert_eq!(clip["startOffsetSamples"].as_i64().unwrap_or(0), 0);
    session.undo().unwrap();
    let rows = session.rows().unwrap();
    assert_eq!(rows.iter().find(|r| r["id"] == "c").unwrap()["startFrame"], 0);
}

#[test]
fn drag_back_to_zero_with_playhead_before_clip_end_is_undoable() {
    let (_dir, mut session) = review_fixture();
    session.drag_snapped("c", 10, 16000, 0, false).unwrap();
    session.drag_snapped("c", -10, -16000, 59, true).unwrap();
    let start = |session: &AddClipSession| {
        let rows = session.rows().unwrap();
        field(rows.iter().find(|r| r["id"] == "c").unwrap(), "startFrame").unwrap()
    };
    assert_eq!(start(&session), 0);
    session.undo().unwrap();
    assert_eq!(start(&session), 10);
    session.close().unwrap();
}
