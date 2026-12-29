use super::*;
use std::process::{Command, Stdio};
#[path = "engine_edits.rs"]
mod edits;
#[path = "frame_worker.rs"]
pub mod frame_worker;
#[path = "streaming_audio.rs"]
mod streaming_audio;
pub use streaming_audio::Player;
#[path = "export_job.rs"]
pub mod export_job;
#[path = "waveform.rs"]
pub mod waveform;
#[path = "audio_timeline.rs"]
pub mod audio_timeline;
#[path = "commercial_check.rs"]
pub mod commercial_check;
pub use export_job::{ExportJob,ExportSize,ExportControl};

fn clip_id(id: usize) -> String {
    if id == 1 {
        "c".into()
    } else {
        format!("c{id}")
    }
}
fn exact_frame(seconds: f64) -> Result<u64> {
    let n = seconds * 30.;
    if !n.is_finite() || n < 0. || (n - n.round()).abs() > 1e-7 {
        return Err("exact 30/1 frame required".into());
    }
    Ok(n.round() as u64)
}

impl AddClipSession {
    pub fn command(&mut self, kind: &str, args: Value) -> Result<Value> {
        self.cancel_frames();
        let (request, reply) =
            engine_command(&mut *self.client.lock().map_err(|_|"control lock")?, &mut self.replica, self.source, kind, args)?;
        if reply["outcome"] != "Committed" || reply["changed"] != true {
            return Err(format!("engine command refused: {reply}"));
        }
        let rows = self.refresh()?;
        if rows[2]["revision"] != reply["newRevision"] {
            return Err("engine revision mismatch".into());
        }
        eprintln!(
            "{}",
            json!({"event":"engine.edit.committed","kind":request["kind"],"revision":reply["newRevision"],"outcome":reply["outcome"]})
        );
        Ok(reply)
    }

    pub fn edit(&mut self, edit: Edit) -> Result<Timeline> {
        let before = self.timeline()?;
        let mut next = before.clone();
        apply_command(&mut next, edit.clone())?;
        let mut commands = Vec::new();
        match edit {
            Edit::Split(id, at) => commands.push(json!({"kind":"clip.split","args":{"clipId":clip_id(id),"newClipId":clip_id(before.video.len()+1),"atFrame":exact_frame(at)?}})),
            Edit::Trim(id, lo, hi) => {
                let old = before.video.iter().find(|c|c.id==id).ok_or("clip")?;
                if lo != old.start { commands.push(json!({"kind":"clip.trim_edge","args":{"clipId":clip_id(id),"edge":"start","deltaFrames":((exact_frame(lo)? as i64)-(exact_frame(old.start)? as i64)).to_string()}})); }
                if hi != old.end { commands.push(json!({"kind":"clip.trim_edge","args":{"clipId":clip_id(id),"edge":"end","deltaFrames":((exact_frame(hi)? as i64)-(exact_frame(old.end)? as i64)).to_string()}})); }
            }
            Edit::PlaceAudio(_,at,lo,hi) => {
                if before.audio.is_some(){return Err("A1 occupied".into())}
                commands.push(json!({"kind":"track.add","args":{"trackId":"a","type":"audio","name":"A1"}}));
                commands.push(json!({"kind":"clip.insert","args":{"trackId":"a","clipId":"music","mediaId":"sound","startFrame":exact_frame(at)?,"sourceStart":exact_frame(lo)?,"sourceEnd":exact_frame(hi)?,"durationFrames":exact_frame(hi)?-exact_frame(lo)?}}));
            }
            Edit::Move(..) => (),
            _ => return Err("use submit for AddClip".into())
        }
        for c in &next.video {
            commands.push(json!({"kind":"clip.move","args":{"clipId":clip_id(c.id),"startFrame":exact_frame(c.at)?}}));
        }
        self.command("command.batch", json!({"commands":commands}))?;
        let projected = self.timeline()?;
        if projected.video.len() != next.video.len()
            || projected.video.iter().zip(&next.video).any(|(a, b)| {
                a.id != b.id
                    || a.file != b.file
                    || (a.start - b.start).abs() > 1e-8
                    || (a.end - b.end).abs() > 1e-8
                    || (a.at - b.at).abs() > 1e-8
            })
            || projected.audio != next.audio
        {
            return Err("engine edit projection mismatch".into());
        }
        Ok(projected)
    }

    pub fn request_media_frame(&self,n:u64,f0:bool,width:u32,height:u32)->Result<u64> {
        let rows=self.rows()?;
        let timeline=rows.iter().find(|r|r["kind"]=="timeline").ok_or("timeline")?.clone();
        let hello=self.client.lock().map_err(|_|"control lock")?.hello.clone();
        let opened=json!({"sessionId":hello.session_id,"sessionGeneration":hello.session_generation,"revision":rows[2]["revision"]});
        self.frame_io.request(n,width,height,f0 || hello.role!=Role::OwnerUi,opened,timeline)
    }
    pub fn poll_media_frame(&self)->Option<frame_worker::Decoded> {self.frame_io.poll()}
    pub fn cancel_frames(&self) {self.frame_io.cancel();}
    pub fn frame_counters(&self)->Value {
        use std::sync::atomic::Ordering::Relaxed;
        let c=&self.frame_io.counters;
        json!({"connectionCreations":c.connections.load(Relaxed),"poolNegotiations":c.negotiations.load(Relaxed),
            "staleDiscarded":c.discarded.load(Relaxed),"reconnects":c.reconnects.load(Relaxed)})
    }
    pub fn media_frame(&mut self,n:u64,f0:bool)->Result<Preview> {self.media_frame_size(n,f0,W,H)}
    pub fn media_frame_size(&mut self,n:u64,f0:bool,width:u32,height:u32)->Result<Preview> {
        let generation=self.request_media_frame(n,f0,width,height)?;
        self.frame_io.wait(generation)?.preview()
    }

    pub fn bind_media_window(&self,window:&crate::MainWindow,selected:Option<&str>)->Result<()> {
        let rows=self.rows()?;let duration=self.clip_extent()? as f64/30.;let scale=(duration/10.).ceil().max(1.);
        let blocks=|track:&str|->Result<Vec<crate::Block>> {
            rows.iter().filter(|r|r["kind"]=="clips"&&reference(r,"tracks")==Some(track)).map(|row|{
                let origin=montacut_protocol::clip_start_samples(field(row,"startFrame")?,row["startOffsetSamples"].as_i64().unwrap_or(0)).map_err(|_|"block origin")?;
                let media=reference(row,"media").ok_or("clip media")?;
                let name=self.media_bindings.get(media).ok_or("media binding")?["name"].as_str().ok_or("media name")?;
                Ok(crate::Block{id:row["id"].as_str().ok_or("clip id")?.into(),selected:row["id"].as_str()==selected,
                    offset:(origin as f64/(48000.*10.*scale)) as f32,span:(field(row,"durationFrames")? as f64/(300.*scale)) as f32,
                    caption:format!("{} · {}–{}",name,row["sourceStart"],row["sourceEnd"]).into()})
            }).collect()
        };
        window.set_tick_seconds(scale as f32);
        window.set_video_blocks(slint::ModelRc::from(blocks("t")?.as_slice()));
        window.set_audio_blocks(slint::ModelRc::from(blocks("a")?.as_slice()));
        window.set_sfx_blocks(slint::ModelRc::from(blocks("sfx")?.as_slice()));
        let markers=rows.iter().filter(|r|r["kind"]=="markers").map(|r|crate::MarkerView{
            offset:(r["frame"].as_u64().unwrap_or(0) as f64/(300.*scale)) as f32,
            label:r["label"].as_str().unwrap_or("").into(),frame:r["frame"].as_u64().unwrap_or(0) as i32}).collect::<Vec<_>>();
        window.set_markers(slint::ModelRc::from(markers.as_slice()));
        for (track,index) in [("t",0),("a",1),("sfx",2)] {
            let muted=if track=="t"{let clips=rows.iter().filter(|r|r["kind"]=="clips"&&reference(r,"tracks")==Some(track)).collect::<Vec<_>>();
                !clips.is_empty()&&clips.iter().all(|r|r["audioMuted"]==true)
            }else{rows.iter().find(|r|r["kind"]=="tracks"&&r["id"]==track).is_some_and(|r|r["mute"]==true)};
            let gains=rows.iter().filter(|r|r["kind"]=="clips"&&reference(r,"tracks")==Some(track)).map(|c|c["audioGain"].as_f64().unwrap_or(0.)).collect::<Vec<_>>();
            let text=if gains.is_empty(){"0 dB".to_string()}else if gains.iter().all(|g|*g==gains[0]){format!("{:.0} dB",gains[0])}else{"± dB".into()};
            match index {0=>{window.set_original_gain(text.into());window.set_original_muted(muted);},1=>{window.set_music_gain(text.into());window.set_music_muted(muted);},_=>{window.set_sfx_gain(text.into());window.set_sfx_muted(muted);}}
        }
        window.set_selected_caption(clips_caption(&rows,selected,&self.media_bindings).into());Ok(())
    }

    pub fn bind_media_selection(&self, window: &crate::MainWindow, selected: Option<&str>) -> Result<()> {
        let rows = self.rows()?;
        select_blocks(window, selected);
        window.set_selected_caption(clips_caption(&rows, selected, &self.media_bindings).into());
        Ok(())
    }

    // Reconstruct only from current rows and private source bindings, including after undo.
    pub(crate) fn snapshot(&self) -> Result<Value> {
        let rows = self.rows()?;
        let mut doc = self.document.clone();
        let timeline = rows.iter().find(|r| r["kind"] == "timeline").ok_or("timeline")?;
        doc["timeline"] = timeline.clone();
        doc["timeline"].as_object_mut().unwrap().remove("kind");
        for kind in ["media", "tracks", "clips", "effects", "subtitles", "markers"] {
            let mut list = Vec::new();
            for row in rows.iter().filter(|r| r["kind"] == kind) {
                let mut item = if kind == "media" {
                    self.media_bindings.get(row["id"].as_str().ok_or("media id")?)
                        .ok_or("media binding")?.clone()
                } else { json!({}) };
                let object = item.as_object_mut().ok_or("row")?;
                for (key, value) in row.as_object().ok_or("row")? {
                    if key != "kind" && key != "refs" { object.insert(key.clone(), value.clone()); }
                }
                for link in row["refs"].as_array().ok_or("refs")? {
                    let field = match link["kind"].as_str() {
                        Some("tracks") => "trackId", Some("media") => "mediaId",
                        Some("clips") => "clipId", _ => return Err("ref kind".into()),
                    };
                    object.insert(field.into(), link["id"].clone());
                }
                list.push(item);
            }
            doc[kind] = json!(list);
        }
        Ok(doc)
    }
    pub fn save_media(&mut self, path: &Path) -> Result<String> {
        let path = absolute_destination(path)?;
        let (kind, args) = if self.project_path.as_ref() == Some(&path) {
            ("project.save", json!({}))
        } else { ("project.save_as", json!({"path":path})) };
        let (_, reply) = engine_command(&mut *self.client.lock().map_err(|_|"control lock")?, &mut self.replica, self.source, kind, args)?;
        if reply["outcome"] != "Committed" || reply["changed"] != false {
            return Err(format!("engine save refused: {}", reply["error"]["code"]));
        }
        let rows = self.refresh()?;
        if rows.iter().find(|r| r["kind"] == "project").ok_or("project")?["dirty"] != false {
            return Err("engine save remained dirty".into());
        }
        self.project_path = Some(path.clone());
        Ok(sha256(&fs::read(path).map_err(|_| "saved file read")?))
    }

    #[cfg(test)]
    fn render_mix(doc:&Value,out:&Path,count:u64,offset:u64)->Result<()> {
        let mut cmd=mix_command(doc,count,offset)?;
        if !cmd.args(["-f","wav","-n"]).arg(out).status().is_ok_and(|s|s.success()) {return Err("audio mix".into());}
        Ok(())
    }
    pub fn place(&mut self,path:&Path,at:u64)->Result<()> {self.place_on(path,at,"a",true)}
    pub fn place_on(&mut self, path: &Path, at: u64, track:&str, replace:bool) -> Result<()> {
        let length = self.length()?;
        if at >= length { return Err("audio start must be before timeline end".into()); }
        if probe(path, &["-select_streams", "a:0", "-show_streams"])?["streams"]
            .as_array().is_none_or(Vec::is_empty) { return Err("audio stream".into()); }
        let duration = number(&probe(path, &["-show_format"])?["format"]["duration"])?;
        let full_frames = (duration * 30.).floor() as u64;
        let frames = full_frames.min(length - at);
        if frames == 0 { return Err("empty audio range".into()); }
        let rows = self.rows()?;
        let media_id = self.unique_id("media", "m")?;
        let clip_id = self.unique_id("clips", "music")?;
        let binding = media_binding(&media_id, &filename(path)?, "audio", full_frames, path)?;
        let mut commands = vec![media_add(&binding)];
        if !rows.iter().any(|r| r["kind"] == "tracks" && r["id"] == track) {
            commands.push(json!({"kind":"track.add","args":{"trackId":track,"name":if track=="a" {"A1"}else{"SFX"},"type":"audio"}}));
        }
        for c in rows.iter().filter(|r| r["kind"] == "clips" && replace && reference(r, "tracks") == Some(track)) {
            commands.push(json!({"kind":"clip.delete","args":{"clipId":c["id"]}}));
        }
        commands.push(json!({"kind":"clip.insert","args":{"clipId":clip_id,"trackId":track,"mediaId":media_id,
            "startFrame":at,"durationFrames":frames,"sourceStart":0,"sourceEnd":frames}}));
        self.command("command.batch", json!({"commands":commands}))?;
        self.media_bindings.insert(media_id, binding);
        Ok(())
    }
    pub fn length(&self) -> Result<u64> {
        self.rows()?.iter().find(|r| r["kind"] == "timeline")
            .and_then(|r| r["durationFrames"].as_u64()).ok_or("timeline duration".into())
    }
    fn clip_extent(&self) -> Result<u64> {
        self.rows()?.iter().filter(|r| r["kind"] == "clips")
            .map(|r| montacut_protocol::clip_end_frame(field(r, "startFrame")?, r["startOffsetSamples"].as_i64().unwrap_or(0), field(r, "durationFrames")?).map_err(|_| "clip end overflow".into()))
            .collect::<Result<Vec<_>>>().map(|ends| ends.into_iter().max().unwrap_or(0))
    }
    pub fn is_project_path(&self, path: &Path) -> bool {
        use std::os::unix::fs::MetadataExt;
        self.project_path.as_ref().and_then(|p| p.metadata().ok()).zip(path.metadata().ok())
            .is_some_and(|(a,b)| (a.dev(),a.ino()) == (b.dev(),b.ino()))
    }

}

fn mad(a: &[u8], b: &[u8]) -> Result<f64> {
    if a.len() != b.len() || a.is_empty() {
        return Err("MAD dimensions".into());
    }
    Ok(a.iter()
        .zip(b)
        .enumerate()
        .filter(|(i, _)| i % 4 != 3)
        .map(|(_, (&x, &y))| x.abs_diff(y) as u64)
        .sum::<u64>() as f64
        / (a.len() / 4 * 3) as f64)
}
fn decode_reference(path: &Path, n: u64) -> Result<Vec<u8>> {
    let filter = format!(
        "select=eq(n\\,{n}),scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=rgba"
    );
    let output = Command::new(ffmpeg())
        .args([
            "-nostdin",
            "-v",
            "error",
            "-threads",
            "1",
            "-noautorotate",
            "-i",
        ])
        .arg(path)
        .args([
            "-an",
            "-vf",
            &filter,
            "-frames:v",
            "1",
            "-threads",
            "1",
            "-pix_fmt",
            "rgba",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .map_err(|_| "reference decoder")?;
    if !output.status.success() || output.stdout.len() != (W * H * 4) as usize {
        return Err("reference decode".into());
    }
    Ok(output.stdout)
}

pub fn verify(args: &[String]) -> Result<Value> {
    let options = options(args, &["--media", "--out-dir"])?;
    if options.len() != 2 {
        return Err("--media FILE --out-dir FRESH_DIR required".into());
    }
    let media = options["--media"].canonicalize().map_err(|_| "source")?;
    let out = &options["--out-dir"];
    fs::create_dir(out).map_err(|_| "fresh output directory required")?;
    let mut s = AddClipSession::open(&media, Source::Ui)?;
    if s.frames < 90 {
        return Err("at least 90 source frames required".into());
    }
    let black = s.media_frame(10, false)?;
    let (_, insert) = s.submit("c", 0, 90, 0)?;
    if insert["outcome"] != "Committed" {
        return Err("insert".into());
    }
    let before = s.media_frame(10, false)?;
    let expected_before = decode_reference(&media, 10)?;
    let before_split = s.media_frame(55, false)?;
    let split = s.command(
        "clip.split",
        json!({"clipId":"c","newClipId":"c2","atFrame":45}),
    )?;
    let split_frame = s.media_frame(55, false)?;
    let split_mad = mad(split_frame.pixels.as_bytes(), &decode_reference(&media, 55)?)?;
    let trim = s.command(
        "clip.trim_edge",
        json!({"clipId":"c2","edge":"start","deltaFrames":"15"}),
    )?;
    let gap = s.media_frame(55, false)?;
    let control = s.media_frame(10, false)?;
    let moved = s.command("clip.move", json!({"clipId":"c2","startFrame":0}))?;
    let after = s.media_frame(10, false)?;
    let expected_after = decode_reference(&media, 70)?;
    let f0 = s.media_frame(10, true)?;
    let control_export = s.media_frame(35, false)?;
    let black_export = s.media_frame(55, false)?;
    let saved_hash = s.save_media(&out.join("project.json"))?;
    let export_count = s.length()?;
    let export = s.export_media(&out.join("output.mp4"), export_count)?;
    let output = decode_reference(&out.join("output.mp4"), 10)?;
    let export_comparisons = json!([
        {"frame":10,"mad":mad(after.pixels.as_bytes(),&output)?},
        {"frame":35,"mad":mad(control_export.pixels.as_bytes(),&decode_reference(&out.join("output.mp4"),35)?)?},
        {"frame":55,"mad":mad(black_export.pixels.as_bytes(),&decode_reference(&out.join("output.mp4"),55)?)?}
    ]);
    let changes = json!({"addClipBlackMad":mad(black.pixels.as_bytes(),before.pixels.as_bytes())?,"beforeReferenceMad":mad(before.pixels.as_bytes(),&expected_before)?,"splitReferenceMad":split_mad,"splitBeforeAfterMad":mad(before_split.pixels.as_bytes(),split_frame.pixels.as_bytes())?,"trimBeforeAfterMad":mad(split_frame.pixels.as_bytes(),gap.pixels.as_bytes())?,"trimGapBlackMad":mad(gap.pixels.as_bytes(),black.pixels.as_bytes())?,"unchangedControlMad":mad(control.pixels.as_bytes(),before.pixels.as_bytes())?,"moveReferenceMad":mad(after.pixels.as_bytes(),&expected_after)?,"moveWrongSourceMad":mad(after.pixels.as_bytes(),&expected_before)?,"f0F1Mad":mad(f0.pixels.as_bytes(),after.pixels.as_bytes())?,"previewExportMad":mad(after.pixels.as_bytes(),&output)?});
    fs::write(out.join("before.rgba"), before.pixels.as_bytes()).map_err(|_| "before frame")?;
    fs::write(out.join("after.rgba"), after.pixels.as_bytes()).map_err(|_| "after frame")?;
    let mut canvas = crate::render::Canvas::new()?;
    s.bind_media_window(canvas.window(), None)?;
    canvas.show(&after, 10. / 30., export_count as f64 / 30.)?;
    let canvas_evidence = canvas.png(&out.join("preview.png"))?;
    s.close()?;
    let mut resumed = AddClipSession::restore(&out.join("project.json"))?;
    let resumed_frame = resumed.media_frame(10, false)?;
    let resume_mad = mad(resumed_frame.pixels.as_bytes(), after.pixels.as_bytes())?;
    resumed.close()?;
    if changes["addClipBlackMad"].as_f64().unwrap() <= 5.
        || changes["beforeReferenceMad"].as_f64().unwrap() > 0.1
        || split_mad > 0.1
        || changes["splitBeforeAfterMad"] != 0.
        || changes["trimBeforeAfterMad"].as_f64().unwrap() <= 5.
        || export_comparisons
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["mad"].as_f64().unwrap() >= 10.)
        || changes["trimGapBlackMad"] != 0.
        || changes["unchangedControlMad"] != 0.
        || changes["moveReferenceMad"].as_f64().unwrap() > 0.1
        || changes["moveWrongSourceMad"].as_f64().unwrap() <= 5.
        || changes["f0F1Mad"] != 0.
        || changes["previewExportMad"].as_f64().unwrap() >= 10.
        || resume_mad != 0.
    {
        return Err(format!(
            "frame verification failed {changes} resumeMAD={resume_mad}"
        ));
    }
    if LEGACY_MEDIA_CALLS.load(std::sync::atomic::Ordering::Relaxed) != 0 {
        return Err("temporary media path entered".into());
    }
    let report = json!({"ok":true,"engineMedia":true,"temporaryMediaCalls":LEGACY_MEDIA_CALLS.load(std::sync::atomic::Ordering::Relaxed),"fallbackCount":0,"legacyBlocked":env::var_os("MONTACUT_BLOCK_APP_MEDIA").is_some(),"sourceSha256":sha256(&fs::read(&media).map_err(|_|"source hash")?),"commands":[insert,split,trim,moved],"frames":changes,"preview":after.evidence,"canvas":canvas_evidence,"export":export,"exportComparisons":export_comparisons,"savedHash":saved_hash,"resumeMad":resume_mad,"resumed":resumed_frame.evidence,"screenCapture":false,"speakerOutput":false});
    fs::write(out.join("report.json"), report.to_string()).map_err(|_| "report")?;
    Ok(report)
}

impl AddClipSession {
    pub fn play(&self,offset:u64)->Result<Player> {Player::start(self.snapshot()?,offset,self.length()?)}
    pub fn import(path: &Path) -> Result<Self> {
        let mut s = Self::open(path, Source::Ui)?;
        let (_, reply) = s.submit("c", 0, s.frames, 0)?;
        s.refresh()?;
        if reply["outcome"] != "Committed"
            || reply["changed"] != true
            || s.rows()?[2]["revision"] != reply["newRevision"]
            || s.length()? != s.frames
            || s.timeline()?.video.len() != 1
        {
            return Err("import projection".into());
        }
        Ok(s)
    }
    pub fn append(&mut self, path: &Path) -> Result<()> {
        let (name, _, _, frames) = addclip_media(path)?;
        let start = self.length()?;
        start.checked_add(frames).ok_or("timeline overflow")?;
        let media_id = self.unique_id("media", "m")?;
        let clip_id = self.unique_id("clips", "c")?;
        let binding = media_binding(&media_id, &name, "video", frames, path)?;
        self.command("command.batch", json!({"commands":[media_add(&binding),
            {"kind":"clip.insert","args":{"trackId":"t","clipId":clip_id,"mediaId":media_id,
            "startFrame":start,"durationFrames":frames,"sourceStart":0,"sourceEnd":frames}}]}))?;
        self.media_bindings.insert(media_id, binding);
        Ok(())
    }
    pub fn validate_restore(path: &Path) -> Result<()> {
        let (_, doc) = restore_document(path)?;
        let s = Self::open_document(doc, Source::Ui)?;
        s.timeline()?;
        s.close()
    }
    pub fn restore(path: &Path) -> Result<Self> {
        let (path, doc) = restore_document(path)?;
        let s = Self::open_document_at(doc, Source::Ui, Some(path))?;
        s.timeline()?;
        if s.rows()?.iter().find(|r| r["kind"] == "project").ok_or("project")?["dirty"] != false {
            return Err("restored project must be clean".into());
        }
        Ok(s)
    }
    pub fn hash(&self) -> Result<String> {
        Ok(self.timeline()?.hash())
    }

}

#[test]
fn delayed_mix_and_seek() {
    let dir = scratch().unwrap();
    let source = dir.0.join("fixture.json");
    assert!(
        Command::new(ffmpeg())
            .args([
                "-nostdin",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=480:duration=1",
                "-f",
                "wav"
            ])
            .arg(&source)
            .status()
            .unwrap()
            .success()
    );
    let out = dir.0.join("mix.wav");
    let doc = json!({"tracks":[{"id":"v","type":"video"},{"id":"a","type":"audio"}],
        "media":[{"id":"a","sourcePath":source},{"id":"v","sourcePath":source}],
        "clips":[{"trackId":"v","mediaId":"v","startFrame":0,"sourceStart":30,"sourceEnd":90,"durationFrames":60},
            {"trackId":"a","mediaId":"a","startFrame":30,"sourceStart":0,"sourceEnd":30,"durationFrames":30}]});
    for offset in [0, 30] {
        AddClipSession::render_mix(&doc, &out, 60, offset).unwrap();
        let raw = Command::new(ffmpeg())
            .args(["-v", "error", "-i"])
            .arg(&out)
            .args(["-ac", "1", "-f", "s16le", "pipe:1"])
            .output()
            .unwrap();
        assert!(raw.status.success());
        assert_eq!(raw.stdout.len(), (60 - offset) as usize * 3200);
        let onset = raw
            .stdout
            .chunks_exact(2)
            .position(|p| i16::from_le_bytes([p[0], p[1]]).unsigned_abs() > 100)
            .unwrap();
        assert!(onset.abs_diff((30 - offset) as usize * 1600) < 10);
        eprintln!(
            "{}",
            json!({"event":"mix.test","offsetFrames":offset,"onsetSample":onset,"sampleRate":48000})
        );
        fs::remove_file(&out).unwrap();
    }
}

#[test]
fn mix_peak_and_onset() {
    let dir=scratch().unwrap();
    let source=dir.0.join("tone.wav");
    assert!(Command::new(ffmpeg()).args(["-v","error","-f","lavfi","-i","sine=frequency=480:duration=3:sample_rate=48000","-af","volume=7,adelay=1000,atrim=duration=3"]).arg(&source).status().unwrap().success());
    let doc = json!({"tracks":[{"id":"v","type":"video"},{"id":"a","type":"audio"}],
        "media":[{"id":"a","sourcePath":source},{"id":"v","sourcePath":source}],
        "clips":[{"trackId":"v","mediaId":"v","startFrame":0,"sourceStart":0,"sourceEnd":90,"durationFrames":90},
            {"trackId":"v","mediaId":"v","startFrame":0,"sourceStart":0,"sourceEnd":90,"durationFrames":90},
            {"trackId":"a","mediaId":"a","startFrame":30,"sourceStart":30,"sourceEnd":90,"durationFrames":60}]});
    let out=dir.0.join("mix.wav");
    AddClipSession::render_mix(&doc,&out,90,0).unwrap();
    let raw=Command::new(ffmpeg()).args(["-v","error","-i"]).arg(out).args(["-ac","2","-f","f32le","-"]).output().unwrap();
    assert!(raw.status.success());
    let samples:Vec<_>=raw.stdout.chunks_exact(4).map(|p|f32::from_le_bytes(p.try_into().unwrap()).abs()).collect();
    let onset=samples.iter().position(|x|*x>0.003).unwrap()/2;
    let peak=samples.iter().copied().fold(0f32,f32::max);
    eprintln!("{}",json!({"event":"mix.peak","peak":peak,"onset":onset,"stereoFrames":samples.len()/2}));
    assert_eq!(samples.len(),288000);
    assert!(peak<=0.99 && peak>0.9 && onset.abs_diff(48000)<10);
}


pub(crate) fn reference<'a>(row: &'a Value, kind: &str) -> Option<&'a str> {
    row["refs"].as_array()?.iter().find(|r| r["kind"] == kind)?["id"].as_str()
}
pub(crate) fn video_rows(rows: &[Value]) -> Vec<&Value> {
    let mut clips = rows.iter().filter(|r| r["kind"] == "clips" && reference(r, "tracks") == Some("t")).collect::<Vec<_>>();
    clips.sort_by_key(|r| (r["startFrame"].as_u64().unwrap_or(0), r["id"].as_str().unwrap_or("")));
    clips
}
fn field(row: &Value, name: &str) -> Result<u64> { row[name].as_u64().ok_or_else(|| format!("clip {name}")) }
fn media_binding(id: &str, name: &str, kind: &str, frames: u64, path: &Path) -> Result<Value> {
    Ok(json!({"id":id,"name":name,"type":kind,"durationFrames":frames,"available":true,"generation":0,
        "sourcePath":path.canonicalize().map_err(|_| "media path")?,"frameRateNum":30,"frameRateDen":1}))
}
fn media_add(m: &Value) -> Value {
    json!({"kind":"media.add","args":{"mediaId":m["id"],"name":m["name"],"type":m["type"],
        "durationFrames":m["durationFrames"],"sourcePath":m["sourcePath"]}})
}
fn absolute_destination(path: &Path) -> Result<PathBuf> {
    let path = if path.is_absolute() { path.to_owned() } else { env::current_dir().map_err(|_| "working directory")?.join(path) };
    let parent = path.parent().ok_or("save parent")?.canonicalize().map_err(|_| "save parent unavailable")?;
    Ok(parent.join(path.file_name().ok_or("save filename")?))
}
fn clips_caption(rows: &[Value], selected: Option<&str>, bindings: &std::collections::BTreeMap<String, Value>) -> String {
    let Some(c) = rows.iter().find(|r| r["kind"] == "clips" && r["id"].as_str() == selected) else { return String::new() };
    let name = reference(c, "media").and_then(|id| bindings.get(id)).and_then(|m| m["name"].as_str()).unwrap_or("");
    format!("{} · {} · {}f · {}–{}", c["id"].as_str().unwrap_or(""), name, c["durationFrames"], c["sourceStart"], c["sourceEnd"])
}

fn restore_document(path: &Path) -> Result<(PathBuf, Value)> {
    let (path, _) = project(Path::new("."), Some(path))?;
    let mut doc: Value = serde_json::from_reader(fs::File::open(&path).map_err(|_| "snapshot")?
        .take(montacut_protocol::BOOTSTRAP_BYTES as u64 + 1)).map_err(|_| "snapshot JSON")?;
    if doc["mediaPipeline"] != "cpu-mp4-v1" || doc["media"][0]["id"] != "m" {
        return Err("app snapshot required".into());
    }
    for m in doc["media"].as_array_mut().ok_or("media")? {
        let binding = path.parent().ok_or("project folder")?.join(m["sourcePath"].as_str().ok_or("binding")?);
        if !binding.is_file() { return Err("missing binding".into()); }
        m["sourcePath"] = json!(binding);
    }
    Ok((path, doc))
}

// Keep the model identity and TouchArea press state when selection changes on pointer-down.
pub(crate) fn select_blocks(window: &crate::MainWindow, selected: Option<&str>) {
    use slint::Model;
    for model in [window.get_video_blocks(), window.get_audio_blocks(),window.get_sfx_blocks()] {
        for i in 0..model.row_count() {
            if let Some(mut block) = model.row_data(i) {
                let next = selected == Some(block.id.as_str());
                if block.selected != next { block.selected = next; model.set_row_data(i, block); }
            }
        }
    }
}

/// One graph builder for PCM streaming, check WAVs and export audio. Origins are samples, not rounded frames.
fn mix_command(doc:&Value,count:u64,offset:u64)->Result<Command> {
    let begin=i64::try_from(offset.checked_mul(1600).ok_or("sample overflow")?).map_err(|_|"sample overflow")?;
    let finish=i64::try_from(count.checked_mul(1600).ok_or("sample overflow")?).map_err(|_|"sample overflow")?;
    if finish<=begin{return Err("empty mix interval".into());}
    let mut cmd=Command::new(ffmpeg());
    cmd.args(["-nostdin","-v","error","-filter_complex_threads","1","-f","lavfi","-i","anullsrc=r=48000:cl=stereo"]);
    let tracks=doc["tracks"].as_array().ok_or("tracks")?;
    let media=doc["media"].as_array().ok_or("media")?;
    let solo=tracks.iter().any(|t|t["solo"]==true);
    struct Segment {path:PathBuf,second:u64,residual:u64,length:u64,delay:i64,gain:f64}
    let mut segments=Vec::new();
    let mut audio_streams=std::collections::BTreeMap::new();
    for clip in doc["clips"].as_array().ok_or("clips")? {
        let track=tracks.iter().find(|t|t["id"]==clip["trackId"]).ok_or("track")?;
        if track["mute"]==true || track["output"]==false || (solo&&track["solo"]!=true) || clip["audioMuted"]==true{continue;}
        let origin=montacut_protocol::clip_start_samples(clip["startFrame"].as_u64().ok_or("clip start")?,clip["startOffsetSamples"].as_i64().unwrap_or(0)).map_err(|_|"sample origin")?;
        let lo=clip["sourceStart"].as_u64().unwrap_or(0).checked_mul(1600).ok_or("source samples")?;
        let hi=clip["sourceEnd"].as_u64().ok_or("source end")?.checked_mul(1600).ok_or("source samples")?;
        let duration=i64::try_from(hi.checked_sub(lo).ok_or("source bounds")?).map_err(|_|"sample duration")?;
        let end=origin.checked_add(duration).ok_or("sample end")?;
        if end<=begin || origin>=finish {continue;}
        let item=media.iter().find(|m|m["id"]==clip["mediaId"]).ok_or("media reference")?;
        let path=Path::new(item["sourcePath"].as_str().ok_or("source path")?);
        let has_audio=if let Some(known)=audio_streams.get(path){*known}else{
            let present=probe(path,&["-select_streams","a:0","-show_streams"])?["streams"].as_array().is_some_and(|s|!s.is_empty());
            audio_streams.insert(path.to_owned(),present);present
        };
        if !has_audio{
            if track["type"]=="audio" {return Err("missing audio".into());}continue;
        }
        let skip=(begin-origin).max(0) as u64;
        let start=lo.checked_add(skip).ok_or("source start")?;
        let length=(end.min(finish)-origin.max(begin)) as u64;
        let delay=(origin-begin).max(0);
        // Input seek starts at the requested region. Residual samples remain exact at 48 kHz.
        let seconds=start/48000;let residual=start%48000;

        let db=clip["audioGain"].as_f64().unwrap_or(0.);
        let gain=10f64.powf(db/20.);
        segments.push(Segment{path:path.to_owned(),second:seconds,residual,length,delay,gain});
    }
    // Repeated clips share one decoder per source/seek-second; split PCM in the filter graph.
    let mut groups=std::collections::BTreeMap::<(PathBuf,u64),Vec<usize>>::new();
    for (index,segment) in segments.iter().enumerate(){groups.entry((segment.path.clone(),segment.second)).or_default().push(index);}
    let mut graph=String::new();
    for (input,((path,second),indices)) in groups.iter().enumerate(){
        cmd.args(["-ss",&second.to_string(),"-threads","1","-i"]).arg(path);
        let labels=indices.iter().map(|n|format!("[decoded{n}]")).collect::<String>();
        graph.push_str(&format!("[{}:a:0]aresample=48000,aformat=channel_layouts=stereo,asplit={}{labels};",input+1,indices.len()));
    }
    let mut inputs=String::from("[0:a]");
    for (index,segment) in segments.iter().enumerate(){
        let Segment{residual,length,gain,delay,..}=segment;
        graph.push_str(&format!("[decoded{index}]atrim=start_sample={residual}:end_sample={},asetpts=PTS-STARTPTS,volume={gain},adelay={delay}S:all=1[s{index}];",residual+length));
        inputs.push_str(&format!("[s{index}]"));
    }
    let n=segments.len()+1;
    graph.push_str(&format!("{inputs}amix=inputs={n}:normalize=0:dropout_transition=0,atrim=end_sample={},asetpts=PTS-STARTPTS,alimiter=limit=0.98:level=0:latency=1",finish-begin));
    cmd.args(["-filter_complex",&graph]);Ok(cmd)
}

#[test]
fn shared_graph_sample_offset_gain_mute_and_solo() {
    let dir=scratch().unwrap();let path=dir.0.join("kick.wav");commercial_check::write_kick(&path,12000).unwrap();
    let mut doc=json!({"tracks":[{"id":"a","type":"audio"},{"id":"sfx","type":"audio"}],
        "media":[{"id":"m","sourcePath":path}],"clips":[{"id":"music","trackId":"a","mediaId":"m","startFrame":10,
        "startOffsetSamples":480,"sourceStart":3,"sourceEnd":30,"durationFrames":27,"audioGain":0.0}]});
    let out=dir.0.join("mix.wav");
    let mut peak_values=vec![];
    for phase in 0..5 {
        if phase==1 {doc["clips"][0]["audioGain"]=json!(-6.0);}
        if phase==2 {doc["tracks"][0]["mute"]=json!(true);}
        if phase==3 {doc["tracks"][0]["mute"]=json!(false);doc["tracks"][1]["solo"]=json!(true);}
        if phase==4 {doc["tracks"][1]["solo"]=json!(false);doc["clips"][0]["audioMuted"]=json!(true);}
        AddClipSession::render_mix(&doc,&out,60,0).unwrap();
        let raw=Command::new(ffmpeg()).args(["-v","error","-i"]).arg(&out).args(["-ac","1","-ar","48000","-f","s16le","pipe:1"]).output().unwrap();
        assert!(raw.status.success());let samples=raw.stdout.chunks_exact(2).map(|b|i16::from_le_bytes([b[0],b[1]])).collect::<Vec<_>>();
        let (at,peak)=samples.iter().enumerate().max_by_key(|(_,v)|v.unsigned_abs()).unwrap();
        if phase<=1 {assert_eq!(at,10*1600+480+12000-3*1600);if phase==1{assert!((peak.unsigned_abs() as f64/peak_values[0] as f64-0.501187).abs()<0.001);}}else{assert_eq!(*peak,0);}
        peak_values.push(peak.unsigned_abs());fs::remove_file(&out).unwrap();
    }
    assert!(peak_values[0]>0);fs::remove_file(path).unwrap();
}

#[cfg(test)]
pub(crate) fn review_fixture() -> (Scratch, AddClipSession) {
    let dir = scratch().unwrap();
    let media = dir.0.join("video.mp4");
    assert!(Command::new(ffmpeg()).args(["-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "color=c=black:s=64x64:r=30:d=2", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p"])
        .arg(&media).status().unwrap().success());
    let session = AddClipSession::import(&media).unwrap();
    (dir, session)
}

#[test]
fn last_offset_clip_keeps_final_sample_in_playback_and_export_mix() {
    let (dir, mut session) = review_fixture();
    let audio = dir.0.join("tail.wav");
    commercial_check::write_kick(&audio, 95999).unwrap();
    session.place(&audio, 0).unwrap();
    session.command("clip.move", json!({"clipId":"music","startFrame":0,"offsetSamples":480})).unwrap();
    assert_eq!(session.length().unwrap(), 61);
    assert_eq!(session.clip_extent().unwrap(), 61);
    // The export graph and the playback graph (seek into the formerly clipped tail).
    for (offset, expected_length, peak) in [(0, 97600, 96479), (60, 1600, 479)] {
        let result = mix_command(&session.snapshot().unwrap(), session.length().unwrap(), offset).unwrap()
            .args(["-f","s16le","-acodec","pcm_s16le","-ar","48000","-ac","1","pipe:1"])
            .output().unwrap();
        assert!(result.status.success());
        let pcm = result.stdout.chunks_exact(2).map(|b|i16::from_le_bytes([b[0],b[1]])).collect::<Vec<_>>();
        assert_eq!(pcm.len(), expected_length);
        assert_eq!(pcm.iter().enumerate().max_by_key(|(_,v)|v.unsigned_abs()).unwrap().0, peak);
        assert!(pcm[peak].unsigned_abs() > 1000);
    }
    session.close().unwrap();
}
