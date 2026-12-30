//! Frame-accurate edits derived from authenticated engine rows.
use super::*;

// A drag changes only this clip's timeline origin. Reject underflow rather than
// silently snapping a negative requested start to zero.
fn drag_args(rows: &[Value], id: &str, delta: i64) -> Result<Option<Value>> {
    let clip = rows
        .iter()
        .find(|r| r["kind"] == "clips" && r["id"] == id)
        .ok_or("select a clip")?;
    let target = field(clip, "startFrame")?
        .checked_add_signed(delta)
        .ok_or("drag start outside timeline range")?;
    Ok((delta != 0).then(|| json!({"clipId":id,"startFrame":target})))
}

fn ripple_moves(rows: &[Value], clip: &Value, change: i64) -> Result<Vec<Value>> {
    let old_len = field(clip, "durationFrames")?;
    let shift = change.checked_mul(1600).ok_or("ripple shift overflow")?;
    let mut commands = Vec::new();
    let origin = |row: &Value| {
        montacut_protocol::clip_start_samples(
            field(row, "startFrame")?,
            row["startOffsetSamples"].as_i64().unwrap_or(0),
        ).map_err(|_| "ripple origin".to_string())
    };
    let duration = i64::try_from(old_len).ok().and_then(|n| n.checked_mul(1600))
        .ok_or("clip duration overflow")?;
    let old_end = origin(clip)?.checked_add(duration).ok_or("clip end overflow")?;
    for c in rows.iter().filter(|r| {
        r["kind"] == "clips" && r["id"] != clip["id"] && reference(r, "tracks") == reference(clip, "tracks")
    }) {
        let current = origin(c)?;
        if current < old_end {
            continue;
        }
        let target = current.checked_add(shift).ok_or("ripple range")?;
        // Preserve existing sample offsets when the shifted frame anchor fits.
        // Otherwise rebase the same audible position onto a representable frame.
        let args = if let Some(frame) = field(c, "startFrame")?.checked_add_signed(change) {
            json!({"clipId":c["id"],"startFrame":frame})
        } else {
            let frame = target.max(0) / 1600;
            let offset = target - frame * 1600;
            montacut_protocol::clip_start_samples(frame as u64, offset).map_err(|_| "ripple range")?;
            json!({"clipId":c["id"],"startFrame":frame,"offsetSamples":offset})
        };
        commands.push(json!({"kind":"clip.move","args":args}));
    }
    Ok(commands)
}

fn trim_commands(rows: &[Value], id: &str, edge: &str, delta: i64) -> Result<Vec<Value>> {
    if delta == 0 {
        return Err("trim requires a nonzero frame delta".into());
    }
    let clip = rows
        .iter()
        .find(|r| r["kind"] == "clips" && r["id"] == id)
        .ok_or("select a clip")?;
    let start = field(clip, "startFrame")?;
    let old_len = field(clip, "durationFrames")?;
    let lo = field(clip, "sourceStart")?;
    let hi = field(clip, "sourceEnd")?;
    let (new_lo, new_hi, change) = match edge {
        "start" => (
            lo.checked_add_signed(delta).ok_or("trim source start")?,
            hi,
            delta.checked_neg().ok_or("trim overflow")?,
        ),
        "end" => (
            lo,
            hi.checked_add_signed(delta).ok_or("trim source end")?,
            delta,
        ),
        _ => return Err("trim edge must be start or end".into()),
    };
    let new_len = old_len
        .checked_add_signed(change)
        .filter(|n| *n > 0)
        .ok_or("clip must retain one frame")?;
    let media = reference(clip, "media").ok_or("clip media")?;
    let limit = rows
        .iter()
        .find(|r| r["kind"] == "media" && r["id"] == media)
        .and_then(|r| r["durationFrames"].as_u64())
        .ok_or("media duration")?;
    if new_hi > limit || new_hi.checked_sub(new_lo) != Some(new_len) {
        return Err("trim exceeds source media".into());
    }
    // For start trims the engine moves the left edge; ripple keeps this slot's start.
    let mut commands = vec![];
    if edge == "start" && start.checked_add_signed(delta).is_none() {
        let temporary = start
            .checked_add(delta.unsigned_abs())
            .ok_or("trim timeline overflow")?;
        commands.push(json!({"kind":"clip.move","args":{"clipId":id,"startFrame":temporary}}));
    }
    commands.push(json!({"kind":"clip.trim_edge","args":{"clipId":id,"edge":edge,"deltaFrames":delta.to_string()}}));
    if edge == "start" {
        commands.push(json!({"kind":"clip.move","args":{"clipId":id,"startFrame":start}}));
    }
    commands.extend(ripple_moves(rows, clip, change)?);
    Ok(commands)
}

impl AddClipSession {
    pub fn drag(&mut self, id: &str, delta: i64) -> Result<()> {
        if let Some(args) = drag_args(&self.rows()?, id, delta)? {
            self.command("clip.move", args)?;
        }
        Ok(())
    }

    pub fn unique_id(&self, kind: &str, prefix: &str) -> Result<String> {
        let rows = self.rows()?;
        for n in 1..=rows.len() + self.media_bindings.len() + 1 {
            let id = if n == 1 {
                prefix.into()
            } else {
                format!("{prefix}{n}")
            };
            if !rows.iter().any(|r| r["kind"] == kind && r["id"] == id)
                && (kind != "media" || !self.media_bindings.contains_key(&id))
            {
                return Ok(id);
            }
        }
        Err("unique id exhausted".into())
    }
    pub fn split_at(&mut self, frame: u64) -> Result<String> {
        let rows = self.rows()?;
        let clips = video_rows(&rows);
        let inside = clips
            .iter()
            .filter(|c| {
                let origin = montacut_protocol::clip_start_samples(
                    field(c, "startFrame").unwrap_or(u64::MAX),
                    c["startOffsetSamples"].as_i64().unwrap_or(0),
                );
                origin.is_ok_and(|origin| {
                    let sample = i128::from(frame) * 1600;
                    sample > i128::from(origin)
                        && sample < i128::from(origin) + i128::from(field(c, "durationFrames").unwrap_or(0)) * 1600
                })
            })
            .collect::<Vec<_>>();
        if inside.len() != 1 {
            return Err("split requires playhead strictly inside one video clip".into());
        }
        let id = self.unique_id("clips", "c")?;
        self.command(
            "command.batch",
            json!({"commands":[{"kind":"clip.split","args":{
            "clipId":inside[0]["id"],"newClipId":id,"atFrame":frame}}]}),
        )?;
        Ok(id)
    }
    pub fn trim(&mut self, id: &str, edge: &str, delta: i64) -> Result<()> {
        let commands = trim_commands(&self.rows()?, id, edge, delta)?;
        self.command("command.batch", json!({"commands":commands}))?;
        Ok(())
    }
    pub fn move_to_slot(&mut self, id: &str, slot: usize) -> Result<()> {
        let rows = self.rows()?;
        let mut clips = video_rows(&rows);
        let index = clips
            .iter()
            .position(|c| c["id"] == id)
            .ok_or("select a video clip")?;
        if slot >= clips.len() || slot == index {
            return Err("clip already at slot or slot outside track".into());
        }
        let c = clips.remove(index);
        clips.insert(slot, c);
        let mut at = 0u64;
        let mut commands = vec![];
        for c in clips {
            if field(c, "startFrame")? != at {
                commands
                    .push(json!({"kind":"clip.move","args":{"clipId":c["id"],"startFrame":at}}));
            }
            at = at
                .checked_add(field(c, "durationFrames")?)
                .ok_or("move overflow")?;
        }
        self.command("command.batch", json!({"commands":commands}))?;
        Ok(())
    }
    pub fn delete(&mut self, id: &str, ripple: bool) -> Result<()> {
        let rows = self.rows()?;
        let clip = rows
            .iter()
            .find(|r| r["kind"] == "clips" && r["id"] == id)
            .ok_or("select a clip")?;
        let len = field(clip, "durationFrames")?;
        let mut commands = vec![json!({"kind":"clip.delete","args":{"clipId":id}})];
        if ripple {
            let change = -i64::try_from(len).map_err(|_| "ripple length")?;
            commands.extend(ripple_moves(&rows, clip, change)?);
        }
        self.command("command.batch", json!({"commands":commands}))?;
        Ok(())
    }
    pub fn undo(&mut self) -> Result<()> {
        self.history(false)
    }
    pub fn redo(&mut self) -> Result<()> {
        self.history(true)
    }
    fn history(&mut self, redo: bool) -> Result<()> {
        let rows = self.rows()?;
        let key = if redo { "canRedo" } else { "canUndo" };
        if rows
            .iter()
            .find(|r| r["kind"] == "history")
            .ok_or("history")?[key]
            != true
        {
            return Err(if redo {
                "Nothing to redo"
            } else {
                "Nothing to undo"
            }
            .into());
        }
        self.command(
            if redo { "history.redo" } else { "history.undo" },
            json!({}),
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_trim_ripples_only_followers_on_its_track() {
        let clip = |id: &str, track: &str, start: u64| {
            json!({
                "kind":"clips","id":id,"startFrame":start,"durationFrames":20,
                "sourceStart":10,"sourceEnd":30,
                "refs":[{"kind":"tracks","id":track},{"kind":"media","id":"m"}]
            })
        };
        let rows = vec![
            json!({"kind":"media","id":"m","durationFrames":100}),
            clip("audio", "a", 30),
            clip("audio-before", "a", 0),
            clip("audio-overlap", "a", 45),
            clip("audio-after", "a", 57),
            clip("video-after", "t", 57),
            clip("other-audio", "a2", 57),
        ];
        for (edge, delta, follower_start) in [
            ("start", 2, 55),
            ("start", -2, 59),
            ("end", -2, 55),
            ("end", 2, 59),
        ] {
            let commands = trim_commands(&rows, "audio", edge, delta).unwrap();
            let trimmed = commands
                .iter()
                .filter(|c| c["kind"] == "clip.trim_edge")
                .collect::<Vec<_>>();
            assert_eq!(trimmed.len(), 1);
            assert_eq!(
                trimmed[0]["args"],
                json!({"clipId":"audio","edge":edge,"deltaFrames":delta.to_string()})
            );
            let followers = commands
                .iter()
                .filter(|c| c["args"]["clipId"] != "audio")
                .collect::<Vec<_>>();
            assert_eq!(
                followers.len(),
                1,
                "other tracks and earlier/overlapping clips must stay fixed"
            );
            assert_eq!(
                followers[0],
                &json!({"kind":"clip.move","args":{"clipId":"audio-after","startFrame":follower_start}})
            );
            let reset = commands
                .iter()
                .find(|c| c["kind"] == "clip.move" && c["args"]["clipId"] == "audio");
            if edge == "start" {
                assert_eq!(reset.unwrap()["args"]["startFrame"], 30);
            } else {
                assert!(reset.is_none());
            }
        }
    }

    #[test]
    fn ripple_classifies_followers_by_audible_start() {
        let clip = |id: &str, start: u64, offset: i64| json!({
            "kind":"clips","id":id,"startFrame":start,"startOffsetSamples":offset,
            "durationFrames":20,"sourceStart":10,"sourceEnd":30,
            "refs":[{"kind":"tracks","id":"a"},{"kind":"media","id":"m"}]
        });
        let rows = vec![
            json!({"kind":"media","id":"m","durationFrames":100}),
            clip("edited", 30, 800),
            clip("overlap", 50, 0),
            clip("follower", 49, 3200),
        ];
        let commands = trim_commands(&rows, "edited", "end", -2).unwrap();
        assert_eq!(commands.len(), 2);
        assert_eq!(commands[1]["args"]["clipId"], "follower");
        assert_eq!(commands[1]["args"]["startFrame"], 47);
    }

    #[test]
    fn ripple_follower_can_cross_frame_zero_with_positive_offset() {
        let rows = vec![
            json!({"kind":"media","id":"m","durationFrames":100}),
            json!({"kind":"clips","id":"edited","startFrame":0,"durationFrames":2,
                   "sourceStart":0,"sourceEnd":2,
                   "refs":[{"kind":"tracks","id":"a"},{"kind":"media","id":"m"}]}),
            json!({"kind":"clips","id":"after","startFrame":0,"startOffsetSamples":3200,
                   "refs":[{"kind":"tracks","id":"a"}]}),
        ];
        let commands = trim_commands(&rows, "edited", "end", -1).unwrap();
        assert_eq!(commands[1]["args"], json!({"clipId":"after","startFrame":1,"offsetSamples":0}));
        let deletion = ripple_moves(&rows, &rows[1], -2).unwrap();
        assert_eq!(deletion[0]["args"], json!({"clipId":"after","startFrame":0,"offsetSamples":0}));
    }

    #[test]
    fn drag_targets_exact_frames_for_video_and_audio() {
        let rows = vec![
            json!({"kind":"clips","id":"video","startFrame":20}),
            json!({"kind":"clips","id":"audio","startFrame":75}),
        ];
        // Small moves within the same ordering, gap moves and overlaps all use
        // the requested frame, without any slot or track filtering.
        for (id, delta, target) in [("video", 1, 21), ("audio", -6, 69), ("audio", -55, 20)] {
            assert_eq!(
                drag_args(&rows, id, delta).unwrap(),
                Some(json!({"clipId":id,"startFrame":target}))
            );
        }
        assert_eq!(drag_args(&rows, "audio", 0).unwrap(), None);
        assert!(drag_args(&rows, "video", -21).is_err());
        assert_eq!(
            drag_args(&rows, "video", -20).unwrap(),
            Some(json!({"clipId":"video","startFrame":0}))
        );
        assert!(drag_args(&rows, "missing", 0).is_err());
        let overflow = vec![json!({"kind":"clips","id":"video","startFrame":u64::MAX})];
        assert!(drag_args(&overflow, "video", 1).is_err());
    }
}

#[test]
fn split_selection_uses_offset_bounds_including_extended_tail() {
    let (_dir, mut session) = review_fixture();
    session.command("clip.trim_edge", json!({"clipId":"c","edge":"end","deltaFrames":"-30"})).unwrap();
    session.command("clip.move", json!({"clipId":"c","startFrame":10,"offsetSamples":4800})).unwrap();
    let before = session.snapshot().unwrap();
    assert!(session.split_at(11).unwrap_err().contains("strictly inside"));
    assert_eq!(session.snapshot().unwrap(), before);
    let right_id = session.split_at(41).unwrap();
    let doc = session.snapshot().unwrap();
    let right = doc["clips"].as_array().unwrap().iter().find(|c| c["id"]==right_id).unwrap();
    assert_eq!(right["sourceStart"], 28);
    assert_eq!(right["durationFrames"], 2);
    assert_eq!(montacut_protocol::clip_start_samples(right["startFrame"].as_u64().unwrap(), right["startOffsetSamples"].as_i64().unwrap()).unwrap(), 41*1600);
    session.command("clip.move", json!({"clipId":right_id,"startFrame":41,"offsetSamples":480})).unwrap();
    let before = session.snapshot().unwrap();
    assert!(session.split_at(42).unwrap_err().contains("INVALID_TIME"));
    assert_eq!(session.snapshot().unwrap(), before);
    session.close().unwrap();
}
