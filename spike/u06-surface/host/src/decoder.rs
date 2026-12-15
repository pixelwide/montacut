use crate::overlay::{self, RgbaImage};
use crate::{NORMALIZED_H, NORMALIZED_W, ParityTarget, PlaybackManifest, format_timecode_30fps};
use montacut_ir::model::Project;
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Debug, Clone)]
pub struct ProxyFileSpec {
    pub asset_id: String,
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
    pub nb_frames: i64,
}

#[derive(Debug, Clone)]
pub struct DecodedRgbFrame {
    pub width: u32,
    pub height: u32,
    pub data: Arc<Vec<u8>>, // RGB24
}

struct ClipSequentialPipe {
    next_source_frame: i64,
    last_frame: Option<(i64, DecodedRgbFrame)>,
    width: u32,
    height: u32,
    child: Child,
    stdout: BufReader<std::process::ChildStdout>,
}

impl Drop for ClipSequentialPipe {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl ClipSequentialPipe {
    fn open(spec: &ProxyFileSpec, start_frame: i64) -> Result<Self, String> {
        let clamped = start_frame.clamp(0, (spec.nb_frames - 1).max(0));
        let start_sec = (clamped as f64) / 30.0;
        let mut cmd = Command::new("ffmpeg");
        cmd.arg("-v")
            .arg("error")
            .arg("-ss")
            .arg(format!("{start_sec:.6}"))
            .arg("-i")
            .arg(&spec.path)
            .arg("-f")
            .arg("rawvideo")
            .arg("-pix_fmt")
            .arg("rgb24")
            .arg("-")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("spawn ffmpeg pipe {}: {e}", spec.path.display()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "missing ffmpeg stdout".to_string())?;
        Ok(Self {
            next_source_frame: clamped,
            last_frame: None,
            width: spec.width,
            height: spec.height,
            child,
            stdout: BufReader::with_capacity((spec.width * spec.height * 3 * 4) as usize, stdout),
        })
    }

    fn read_frame_at(&mut self, target_frame: i64) -> Result<DecodedRgbFrame, String> {
        if let Some((last_idx, ref frame)) = self.last_frame
            && last_idx == target_frame
        {
            return Ok(frame.clone());
        }
        let frame_bytes = (self.width * self.height * 3) as usize;
        if target_frame < self.next_source_frame {
            return Err("backward seek on sequential pipe".to_string());
        }
        // Skip forward if needed (small hops only)
        while self.next_source_frame < target_frame {
            let mut skip = vec![0u8; frame_bytes];
            self.stdout
                .read_exact(&mut skip)
                .map_err(|e| format!("skip pipe frame {}: {e}", self.next_source_frame))?;
            self.next_source_frame += 1;
        }
        let mut buf = vec![0u8; frame_bytes];
        self.stdout
            .read_exact(&mut buf)
            .map_err(|e| format!("read pipe frame {}: {e}", target_frame))?;
        self.next_source_frame += 1;
        let frame = DecodedRgbFrame {
            width: self.width,
            height: self.height,
            data: Arc::new(buf),
        };
        self.last_frame = Some((target_frame, frame.clone()));
        Ok(frame)
    }
}

type FrameLruCache = (
    HashMap<(String, i64), DecodedRgbFrame>,
    VecDeque<(String, i64)>,
);

pub struct ProxyDecoderPool {
    specs: HashMap<String, ProxyFileSpec>,
    source_to_proxy: HashMap<String, String>,
    cache: Mutex<FrameLruCache>,
    max_cache_entries: usize,
    active_pipes: Mutex<HashMap<String, ClipSequentialPipe>>,
    prewarmed_pipes: Mutex<HashMap<(String, i64), ClipSequentialPipe>>,
}

impl ProxyDecoderPool {
    pub fn from_manifest(
        u06_inputs_dir: &Path,
        manifest: &PlaybackManifest,
    ) -> Result<Self, String> {
        let mut specs = HashMap::new();
        let mut source_to_proxy = HashMap::new();
        let u05_root = Path::new(&manifest.u05_cache_root);

        for binding in &manifest.proxy_bindings {
            let candidate = u05_root.join(&binding.proxy_rel_path);
            let path = if candidate.exists() {
                candidate
            } else {
                u06_inputs_dir.join(&binding.proxy_rel_path)
            };
            specs.insert(
                binding.asset_id.clone(),
                ProxyFileSpec {
                    asset_id: binding.asset_id.clone(),
                    path,
                    width: binding.width,
                    height: binding.height,
                    nb_frames: binding.nb_frames,
                },
            );
            source_to_proxy.insert(binding.source_asset_id.clone(), binding.asset_id.clone());
        }

        // Also register pool500 items so SC-00 random asset switches can decode them on demand
        let catalog_path = u06_inputs_dir.join(&manifest.pool500_catalog_rel_path);
        if catalog_path.exists()
            && let Ok(bytes) = std::fs::read(&catalog_path)
            && let Ok(entries) = serde_json::from_slice::<Vec<crate::PoolAssetEntry>>(&bytes)
        {
            for e in entries {
                specs.insert(
                    e.asset_id.clone(),
                    ProxyFileSpec {
                        asset_id: e.asset_id.clone(),
                        path: u06_inputs_dir.join(&e.proxy_rel_path),
                        width: e.width,
                        height: e.height,
                        nb_frames: e.nb_frames,
                    },
                );
            }
        }

        Ok(Self {
            specs,
            source_to_proxy,
            cache: Mutex::new((HashMap::new(), VecDeque::new())),
            max_cache_entries: 96,
            active_pipes: Mutex::new(HashMap::new()),
            prewarmed_pipes: Mutex::new(HashMap::new()),
        })
    }

    pub fn proxy_id_for_source(&self, source_asset_id: &str) -> Option<&str> {
        if let Some((k, _)) = self.specs.get_key_value(source_asset_id) {
            return Some(k.as_str());
        }
        self.source_to_proxy
            .get(source_asset_id)
            .map(String::as_str)
    }

    pub fn get_spec(&self, proxy_asset_id: &str) -> Option<&ProxyFileSpec> {
        self.specs.get(proxy_asset_id)
    }

    pub fn close_pipes(&self) {
        if let Ok(mut pipes) = self.active_pipes.lock() {
            pipes.clear();
        }
        if let Ok(mut pw) = self.prewarmed_pipes.lock() {
            pw.clear();
        }
    }

    /// Pre-opens and primes frame `frame_idx` on a lookahead worker thread so cut boundaries do not stall playback.
    pub fn prewarm_clip_pipe(&self, proxy_asset_id: &str, frame_idx: i64) -> Result<(), String> {
        let Some(spec) = self.specs.get(proxy_asset_id).cloned() else {
            return Ok(());
        };
        let clamped = frame_idx.clamp(0, (spec.nb_frames - 1).max(0));
        let key = (proxy_asset_id.to_string(), clamped);
        if let Ok(pw) = self.prewarmed_pipes.lock()
            && pw.contains_key(&key)
        {
            return Ok(());
        }
        let mut pipe = ClipSequentialPipe::open(&spec, clamped)?;
        let _ = pipe.read_frame_at(clamped)?;
        if let Ok(mut pw) = self.prewarmed_pipes.lock() {
            if pw.len() >= 24
                && let Some(old_key) = pw.keys().next().cloned()
            {
                pw.remove(&old_key);
            }
            pw.insert(key, pipe);
        }
        Ok(())
    }

    /// Reads sequential playback frame via persistent FFmpeg pipe (reopening cleanly if jumping backwards or >8 frames).
    pub fn decode_sequential(
        &self,
        proxy_asset_id: &str,
        frame_idx: i64,
    ) -> Result<(DecodedRgbFrame, f64), String> {
        let t0 = Instant::now();
        let spec = self
            .specs
            .get(proxy_asset_id)
            .ok_or_else(|| format!("unknown proxy asset {proxy_asset_id}"))?;
        let clamped = frame_idx.clamp(0, (spec.nb_frames - 1).max(0));

        // Fast check cache first only if identical consecutive loop frame
        let mut pipes = self
            .active_pipes
            .lock()
            .map_err(|_| "pipes mutex poisoned".to_string())?;
        let need_reopen = match pipes.get(proxy_asset_id) {
            Some(p) => {
                let is_repeat = p.last_frame.as_ref().is_some_and(|(f, _)| *f == clamped);
                !is_repeat && (clamped < p.next_source_frame || (clamped - p.next_source_frame) > 8)
            }
            None => true,
        };
        if need_reopen {
            let promoted = if let Ok(mut pw) = self.prewarmed_pipes.lock() {
                pw.remove(&(proxy_asset_id.to_string(), clamped))
                    .or_else(|| {
                        let near_key = pw
                            .iter()
                            .find(|((pid, _), p)| {
                                pid == proxy_asset_id
                                    && clamped >= p.next_source_frame
                                    && (clamped - p.next_source_frame) <= 8
                            })
                            .map(|(k, _)| k.clone());
                        near_key.and_then(|k| pw.remove(&k))
                    })
            } else {
                None
            };
            let new_pipe = match promoted {
                Some(p) => p,
                None => ClipSequentialPipe::open(spec, clamped)?,
            };
            pipes.insert(proxy_asset_id.to_string(), new_pipe);
        }
        let pipe = pipes
            .get_mut(proxy_asset_id)
            .ok_or_else(|| "missing pipe".to_string())?;
        let frame = match pipe.read_frame_at(clamped) {
            Ok(f) => f,
            Err(_) => {
                let mut reopened = ClipSequentialPipe::open(spec, clamped)?;
                let f = reopened.read_frame_at(clamped)?;
                *pipe = reopened;
                f
            }
        };
        Ok((frame, t0.elapsed().as_secs_f64() * 1000.0))
    }

    /// Single-frame seek decode for random scrub (SC-04) / asset switch (SC-00), measuring genuine decode_ms.
    pub fn decode_seek_uncached(
        &self,
        proxy_asset_id: &str,
        frame_idx: i64,
        use_cache: bool,
    ) -> Result<(DecodedRgbFrame, f64), String> {
        let t0 = Instant::now();
        let spec = self
            .specs
            .get(proxy_asset_id)
            .ok_or_else(|| format!("unknown proxy asset {proxy_asset_id}"))?;
        let clamped = frame_idx.clamp(0, (spec.nb_frames - 1).max(0));
        let key = (proxy_asset_id.to_string(), clamped);

        if use_cache
            && let Ok(guard) = self.cache.lock()
            && let Some(hit) = guard.0.get(&key)
        {
            return Ok((hit.clone(), t0.elapsed().as_secs_f64() * 1000.0));
        }

        let seek_sec = (clamped as f64) / 30.0;
        let out = Command::new("ffmpeg")
            .arg("-v")
            .arg("error")
            .arg("-ss")
            .arg(format!("{seek_sec:.6}"))
            .arg("-i")
            .arg(&spec.path)
            .arg("-frames:v")
            .arg("1")
            .arg("-f")
            .arg("rawvideo")
            .arg("-pix_fmt")
            .arg("rgb24")
            .arg("-")
            .output()
            .map_err(|e| format!("ffmpeg seek {}: {e}", spec.path.display()))?;
        let expected = (spec.width * spec.height * 3) as usize;
        if !out.status.success() || out.stdout.len() != expected {
            return Err(format!(
                "ffmpeg seek failed {} @ {}f: got {} bytes (expected {}), err={}",
                proxy_asset_id,
                clamped,
                out.stdout.len(),
                expected,
                String::from_utf8_lossy(&out.stderr)
            ));
        }
        let frame = DecodedRgbFrame {
            width: spec.width,
            height: spec.height,
            data: Arc::new(out.stdout),
        };
        if use_cache
            && let Ok(mut guard) = self.cache.lock()
            && !guard.0.contains_key(&key)
        {
            if guard.1.len() >= self.max_cache_entries
                && let Some(old) = guard.1.pop_front()
            {
                guard.0.remove(&old);
            }
            guard.1.push_back(key.clone());
            guard.0.insert(key, frame.clone());
        }
        Ok((frame, t0.elapsed().as_secs_f64() * 1000.0))
    }
}

pub struct CompositorContext {
    pub subtitle_tile: RgbaImage,
    pub decoders: Arc<ProxyDecoderPool>,
}

impl CompositorContext {
    pub fn load(u06_inputs_dir: &Path, manifest: &PlaybackManifest) -> Result<Self, String> {
        let sub_path = u06_inputs_dir.join("subtitle_tile.png");
        let subtitle_tile = RgbaImage::from_png(&sub_path)?;
        let decoders = Arc::new(ProxyDecoderPool::from_manifest(u06_inputs_dir, manifest)?);
        Ok(Self {
            subtitle_tile,
            decoders,
        })
    }

    /// Resolves active V1 (+ optional V2 PIP) clip at `timeline_frame` from `Project`, decodes, and composites 1344x768 RGBA.
    pub fn render_timeline_frame(
        &self,
        project: &Project,
        timeline_frame: i64,
        sequential: bool,
    ) -> Result<(RgbaImage, f64), String> {
        let v1 = project.timeline.clips.iter().find(|c| {
            c.track_id == "trk_v1"
                && timeline_frame >= c.tl_range.start.num
                && timeline_frame
                    < c.tl_range.start.num + c.tl_range.duration().map(|d| d.num).unwrap_or(0)
        });
        let v2 = project.timeline.clips.iter().find(|c| {
            c.track_id == "trk_v2"
                && timeline_frame >= c.tl_range.start.num
                && timeline_frame
                    < c.tl_range.start.num + c.tl_range.duration().map(|d| d.num).unwrap_or(0)
        });

        let mut decode_ms = 0.0;
        let v1_frame = if let Some(c1) = v1 {
            let proxy_id = self
                .decoders
                .proxy_id_for_source(&c1.asset_id)
                .ok_or_else(|| format!("missing proxy for v1 asset {}", c1.asset_id))?;
            let src_frame = c1.src_range.start.num + (timeline_frame - c1.tl_range.start.num);
            let (f, ms) = if sequential {
                self.decoders.decode_sequential(proxy_id, src_frame)?
            } else {
                self.decoders
                    .decode_seek_uncached(proxy_id, src_frame, false)?
            };
            decode_ms += ms;
            Some(f)
        } else {
            None
        };

        let v2_frame = if let Some(c2) = v2 {
            if let Some(proxy_id) = self.decoders.proxy_id_for_source(&c2.asset_id) {
                let src_frame = c2.src_range.start.num + (timeline_frame - c2.tl_range.start.num);
                let (f, ms) = if sequential {
                    self.decoders.decode_sequential(proxy_id, src_frame)?
                } else {
                    self.decoders
                        .decode_seek_uncached(proxy_id, src_frame, false)?
                };
                decode_ms += ms;
                Some(f)
            } else {
                None
            }
        } else {
            None
        };

        let img = if let Some(ref f1) = v1_frame {
            let tc = format_timecode_30fps(timeline_frame);
            overlay::composite_normalized_frame(
                &f1.data,
                f1.width,
                f1.height,
                v2_frame
                    .as_ref()
                    .map(|f2| (f2.data.as_slice(), f2.width, f2.height)),
                &tc,
                &self.subtitle_tile,
            )
        } else {
            RgbaImage::new(NORMALIZED_W, NORMALIZED_H, [12, 14, 20, 255])
        };

        Ok((img, decode_ms))
    }

    pub fn render_parity_target(&self, target: &ParityTarget) -> Result<(RgbaImage, f64), String> {
        let mut decode_ms = 0.0;
        let (f1, ms1) = self.decoders.decode_seek_uncached(
            &target.v1_proxy_asset_id,
            target.v1_source_frame,
            false,
        )?;
        decode_ms += ms1;

        let f2 = if let (Some(p2), Some(sf2)) = (&target.v2_proxy_asset_id, target.v2_source_frame)
        {
            let (f, ms2) = self.decoders.decode_seek_uncached(p2, sf2, false)?;
            decode_ms += ms2;
            Some(f)
        } else {
            None
        };

        let img = overlay::composite_normalized_frame(
            &f1.data,
            f1.width,
            f1.height,
            f2.as_ref().map(|f| (f.data.as_slice(), f.width, f.height)),
            &target.expected_timecode,
            &self.subtitle_tile,
        );
        Ok((img, decode_ms))
    }
}

pub fn load_wav_pcm_f32_stereo(wav_path: &Path) -> Result<(u32, Vec<f32>), String> {
    let f = File::open(wav_path).map_err(|e| format!("open wav {}: {e}", wav_path.display()))?;
    let mut r = BufReader::new(f);
    let mut all = Vec::new();
    r.read_to_end(&mut all)
        .map_err(|e| format!("read wav {}: {e}", wav_path.display()))?;
    if all.len() < 44 || &all[0..4] != b"RIFF" || &all[8..12] != b"WAVE" {
        return Err("invalid WAV header".to_string());
    }
    let mut pos = 12usize;
    let mut sample_rate = 48000u32;
    let mut channels = 2u16;
    let mut bits_per_sample = 16u16;
    let mut data_slice: Option<&[u8]> = None;

    while pos + 8 <= all.len() {
        let id = &all[pos..pos + 4];
        let size =
            u32::from_le_bytes([all[pos + 4], all[pos + 5], all[pos + 6], all[pos + 7]]) as usize;
        pos += 8;
        if pos + size > all.len() {
            break;
        }
        if id == b"fmt " && size >= 16 {
            channels = u16::from_le_bytes([all[pos + 2], all[pos + 3]]);
            sample_rate =
                u32::from_le_bytes([all[pos + 4], all[pos + 5], all[pos + 6], all[pos + 7]]);
            bits_per_sample = u16::from_le_bytes([all[pos + 14], all[pos + 15]]);
        } else if id == b"data" {
            data_slice = Some(&all[pos..pos + size]);
            break;
        }
        pos += size + (size & 1);
    }

    let raw = data_slice.ok_or_else(|| "missing WAV data chunk".to_string())?;
    if bits_per_sample != 16 || channels != 2 {
        return Err(format!(
            "unexpected WAV format channels={channels} bits={bits_per_sample}"
        ));
    }
    let mut out = Vec::with_capacity(raw.len() / 2);
    for c in raw.chunks_exact(2) {
        let s = i16::from_le_bytes([c[0], c[1]]);
        out.push((s as f32) / 32768.0);
    }
    Ok((sample_rate, out))
}
