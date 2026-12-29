use super::*;
use std::process::{Command, Stdio};
#[path = "engine_edits.rs"]
mod edits;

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
        let (request, reply) =
            engine_command(&mut self.client, &mut self.replica, self.source, kind, args)?;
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

    pub fn media_frame(&mut self, n: u64, f0: bool) -> Result<Preview> {
        // Only the owner can negotiate the shared-memory pool.
        let f0 = f0 || self.client.hello.role != Role::OwnerUi;
        let rows = self.rows()?;
        let timeline = rows
            .iter()
            .find(|r| r["kind"] == "timeline")
            .ok_or("timeline")?;
        let opened = json!({"sessionId":self.client.hello.session_id,"sessionGeneration":self.client.hello.session_generation,"revision":rows[2]["revision"]});
        let mut channel = self
            .client
            .ticket()
            .and_then(|t| t.connect())
            .map_err(|e| format!("media ticket {e:?}"))?;
        let mut req = request(channel.hello.connection_generation, &opened, timeline, n)?;
        let mut consumer;
        let begin = std::time::Instant::now();
        let (pixels, graph) = if f0 {
            consumer = FrameConsumer::new(req.clone());
            let (header, png) = channel
                .frame_request(&req)
                .map_err(|e| format!("engine media F0 {e:?}"))?;
            let frame = consumer
                .inspect(&header, &png, 0)
                .map_err(|e| format!("media inspect {e:?}"))?;
            consumer
                .submit(&frame, 0)
                .map_err(|e| format!("media submit {e:?}"))?;
            (
                buffer(frame.pixels(), W, H)?,
                header["renderGraphVersion"].clone(),
            )
        } else {
            let pool = channel
                .negotiate_pool(W, H)
                .map_err(|e| format!("media pool {e:?}"))?;
            pool.bind(&mut req);
            consumer = FrameConsumer::new(req.clone());
            let pending = pool
                .receive(&mut channel, &req)
                .map_err(|e| format!("media F1 {e:?}"))?;
            let graph = json!(pending.header().render_graph_version);
            let frame = pool
                .copy(&mut channel, pending, &consumer, 0)
                .map_err(|e| format!("media copy {e:?}"))?
                .map_err(|e| format!("media discard {e:?}"))?;
            consumer
                .submit(&frame, 0)
                .map_err(|e| format!("media submit {e:?}"))?;
            (buffer(frame.pixels(), W, H)?, graph)
        };
        if graph != "cpu-mp4-v1" {
            return Err("real engine compositor required".into());
        }
        let evidence = json!({"engineMedia":true,"graph":graph,"frame":n,"revision":rows[2]["revision"],"sha256":sha256(pixels.as_bytes()),"transport":if f0 {"F0"} else {"F1"},"fallbackCount":0,"requestMs":begin.elapsed().as_secs_f64()*1000.});
        eprintln!(
            "{}",
            json!({"event":"engine.media.received","evidence":evidence})
        );
        Ok(Preview {
            pixels,
            evidence,
            status: format!(
                "Engine media · cpu-mp4-v1 · #{n} · rev {}",
                rows[2]["revision"]
            ),
        })
    }

    pub fn bind_media_window(&self, window: &crate::MainWindow, selected: Option<&str>) -> Result<()> {
        let rows = self.rows()?;
        let duration = self.clip_extent()? as f64 / 30.;
        let scale = (duration / 10.).ceil().max(1.);
        let mut clips = rows
            .iter()
            .filter(|r| r["kind"] == "clips" && reference(r, "tracks") != Some("a"))
            .collect::<Vec<_>>();
        clips.sort_by_key(|r| r["startFrame"].as_u64().unwrap_or(0));
        let timeline = self.media_projection(&rows)?;
        let blocks = clips
            .into_iter()
            .zip(&timeline.video)
            .map(|(row, clip)| -> Result<crate::Block> {
                let at = row["startFrame"].as_u64().ok_or("clip start")? as f64 / 30.;
                let duration = row["durationFrames"].as_u64().ok_or("clip duration")? as f64 / 30.;
                Ok(crate::Block {
                    id: row["id"].as_str().ok_or("clip id")?.into(),
                    selected: row["id"].as_str() == selected,
                    offset: (at / (10. * scale)) as f32,
                    span: (duration / (10. * scale)) as f32,
                    caption: format!(
                        "{} · {}–{}",
                        clip.file, row["sourceStart"], row["sourceEnd"]
                    )
                    .into(),
                })
            })
            .collect::<Result<Vec<_>>>()?;
        window.set_tick_seconds(scale as f32);
        window.set_video_blocks(slint::ModelRc::from(blocks.as_slice()));
        window.set_selected_caption(clips_caption(&rows, selected, &self.media_bindings).into());
        let audio_id = rows.iter().find(|r| r["kind"] == "clips" && reference(r, "tracks") == Some("a"))
            .and_then(|r| r["id"].as_str()).unwrap_or("");
        let audio = timeline.audio;
        let audio = audio
            .into_iter()
            .map(|c| crate::Block {
                id: audio_id.into(), selected: selected == Some(audio_id),
                offset: (c.at / (10. * scale)) as f32,
                span: (c.duration() / (10. * scale)) as f32,
                caption: c.file.into(),
            })
            .collect::<Vec<_>>();
        window.set_audio_blocks(slint::ModelRc::from(audio.as_slice()));
        Ok(())
    }

    pub fn bind_media_selection(&self, window: &crate::MainWindow, selected: Option<&str>) -> Result<()> {
        let rows = self.rows()?;
        select_blocks(window, selected);
        window.set_selected_caption(clips_caption(&rows, selected, &self.media_bindings).into());
        Ok(())
    }

    // Reconstruct only from current rows and private source bindings, including after undo.
    fn snapshot(&self) -> Result<Value> {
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
        let (_, reply) = engine_command(&mut self.client, &mut self.replica, self.source, kind, args)?;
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

    pub fn mix(&self, out: &Path, count: u64, offset: u64) -> Result<()> {
        Self::render_mix(&self.snapshot()?, out, count, offset)
    }
    fn render_mix(doc: &Value, out: &Path, count: u64, offset: u64) -> Result<()> {
        let mut cmd = Command::new(ffmpeg());
        cmd.args([
            "-nostdin",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo",
        ]);
        let mut graph = String::new();
        let mut inputs = String::from("[0:a]");
        let mut n = 1;
        let tracks = doc["tracks"].as_array().ok_or("tracks")?;
        let media = doc["media"].as_array().ok_or("media")?;
        let solo = tracks.iter().any(|track| track["solo"] == true);
        let samples = |frame: u64| frame.checked_mul(1600).ok_or("sample overflow");
        for clip in doc["clips"].as_array().ok_or("clips")? {
            let track = tracks.iter().find(|t| t["id"] == clip["trackId"]).ok_or("track")?;
            if track["mute"] == true || track["output"] == false
                || (solo && track["solo"] != true) || clip["audioMuted"] == true
            {
                continue;
            }
            let item = media.iter().find(|m| m["id"] == clip["mediaId"]).ok_or("media reference")?;
            let path = Path::new(item["sourcePath"].as_str().ok_or("source")?);
            if probe(path, &["-select_streams", "a:0", "-show_streams"])?["streams"]
                .as_array()
                .is_none_or(Vec::is_empty)
            {
                if track["type"] == "audio" {
                    return Err("missing audio".into());
                }
                continue;
            }
            let start = samples(clip["sourceStart"].as_u64().unwrap_or(0))?;
            let end = samples(clip["sourceEnd"].as_u64().ok_or("source end")?)?;
            let delay = samples(clip["startFrame"].as_u64().ok_or("clip start")?)?;
            let gain = clip["gain"].as_f64().unwrap_or(1.0);
            cmd.arg("-i").arg(path);
            graph.push_str(&format!(
                "[{n}:a:0]aresample=48000,atrim=start_sample={start}:end_sample={end},\
                 asetpts=PTS-STARTPTS,volume={gain},adelay={delay}S:all=1[s{n}];"
            ));
            inputs.push_str(&format!("[s{n}]"));
            n += 1;
        }
        graph.push_str(&format!("{inputs}amix=inputs={n}:normalize=0:dropout_transition=0,atrim=start_sample={}:end_sample={},asetpts=PTS-STARTPTS,alimiter=limit=0.98:level=0:latency=1",samples(offset)?,samples(count)?));
        if !cmd
            .args(["-filter_complex", &graph, "-f", "wav", "-n"])
            .arg(out)
            .status()
            .is_ok_and(|s| s.success())
        {
            return Err("audio mix".into());
        }
        Ok(())
    }
    pub fn place(&mut self, path: &Path, at: u64) -> Result<()> {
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
        if !rows.iter().any(|r| r["kind"] == "tracks" && r["id"] == "a") {
            commands.push(json!({"kind":"track.add","args":{"trackId":"a","name":"A1","type":"audio"}}));
        }
        for c in rows.iter().filter(|r| r["kind"] == "clips" && reference(r, "tracks") == Some("a")) {
            commands.push(json!({"kind":"clip.delete","args":{"clipId":c["id"]}}));
        }
        commands.push(json!({"kind":"clip.insert","args":{"clipId":clip_id,"trackId":"a","mediaId":media_id,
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
            .map(|r| field(r, "startFrame")?.checked_add(field(r, "durationFrames")?).ok_or("clip end overflow".into()))
            .collect::<Result<Vec<_>>>().map(|ends| ends.into_iter().max().unwrap_or(0))
    }
    pub fn is_project_path(&self, path: &Path) -> bool {
        use std::os::unix::fs::MetadataExt;
        self.project_path.as_ref().and_then(|p| p.metadata().ok()).zip(path.metadata().ok())
            .is_some_and(|(a,b)| (a.dev(),a.ino()) == (b.dev(),b.ino()))
    }
    pub fn export_media(&mut self, path: &Path, count: u64) -> Result<Value> {
        let revision = self.rows()?[2]["revision"].clone();
        let timeline_count = self.rows()?.iter().find(|r| r["kind"] == "timeline")
            .and_then(|r| r["durationFrames"].as_u64()).ok_or("duration")?;
        if count == 0 || count > timeline_count || path.exists() {
            return Err("export bounds/output".into());
        }
        let scratch = scratch()?;
        let wav = scratch.0.join("mix.wav");
        self.mix(&wav, count, 0)?;
        let mut child = Command::new(ffmpeg())
            .args([
                "-nostdin",
                "-v",
                "error",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgba",
                "-s",
                &format!("{W}x{H}"),
                "-r",
                "30",
                "-i",
                "pipe:0",
                "-i",
                wav.to_str().ok_or("mix path")?,
                "-c:a",
                "aac",
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-preset",
                "ultrafast",
                "-crf",
                "16",
                "-pix_fmt",
                "yuv420p",
                "-n",
            ])
            .arg(path)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "MP4 encoder")?;
        let result = (|| {
            let mut input = child.stdin.take().ok_or("encoder stdin")?;
            for n in 0..count {
                let frame = self.media_frame(n, false)?;
                if frame.evidence["revision"] != revision {
                    return Err("export revision changed".into());
                }
                input
                    .write_all(frame.pixels.as_bytes())
                    .map_err(|_| "encoder pipe")?;
            }
            Ok::<_, String>(())
        })();
        if result.is_err() {
            let _ = child.kill();
        }
        let status = child.wait().map_err(|_| "encoder wait")?;
        result?;
        if !status.success() {
            return Err("MP4 encode failed".into());
        }
        let streams = probe(
            path,
            &[
                "-show_entries",
                "stream=codec_type,codec_name,nb_frames,duration",
            ],
        )?;
        let list = streams["streams"].as_array().ok_or("export streams")?;
        if !list.iter().any(|x| x["codec_name"] == "aac")
            || !list
                .iter()
                .any(|x| x["codec_name"] == "h264" && x["nb_frames"] == count.to_string())
        {
            return Err("MP4 stream verification".into());
        }
        Ok(
            json!({"engineMedia":true,"revision":revision,"ffprobe":streams,"frames":count,"fps":30,"fallbackCount":0,"file":filename(path)?}),
        )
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

pub struct Player {
    child: std::process::Child,
    _dir: Scratch,
    pub started: std::time::Instant,
    pub offset: u64,
}
impl Drop for Player {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl AddClipSession {
    pub fn play(&self, offset: u64) -> Result<Player> {
        let dir = scratch()?;
        let wav = dir.0.join("mix.wav");
        self.mix(&wav, self.length()?, offset)?;
        let spawn_instant = std::time::Instant::now();
        let mut child = Command::new("/usr/bin/afplay")
            .args(["-v", "0.1"])
            .arg(wav)
            .spawn()
            .map_err(|_| "afplay")?;
        let spawn_ms = spawn_instant.elapsed().as_secs_f64() * 1000.0;
        let latency = crate::speaker::device_latency();
        std::thread::sleep(Duration::from_millis(35));
        if child.try_wait().map_err(|_| "afplay status")?.is_some() {
            return Err("afplay stopped".into());
        }
        eprintln!(
            "{}",
            json!({"speakerOutput":true,"pid":child.id(),"offset":offset,"afplaySpawnMs":spawn_ms,
                "deviceLatencyFrames":latency.latency_frames,
                "safetyOffsetFrames":latency.safety_offset_frames,
                "bufferFrames":latency.buffer_frames,"sampleRate":latency.sample_rate,
                "estimatedLatencyMs":latency.total_latency_ms,
                "deviceQueryAvailable":latency.available})
        );
        Ok(Player {
            child,
            _dir: dir,
            started: spawn_instant
                + std::time::Duration::from_secs_f64(latency.total_latency_ms / 1000.0),
            offset,
        })
    }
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
    for model in [window.get_video_blocks(), window.get_audio_blocks()] {
        for i in 0..model.row_count() {
            if let Some(mut block) = model.row_data(i) {
                let next = selected == Some(block.id.as_str());
                if block.selected != next { block.selected = next; model.set_row_data(i, block); }
            }
        }
    }
}
