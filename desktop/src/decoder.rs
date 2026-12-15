use crate::overlay::{OverlayOptions, RgbaImage, composite_canvas_frame};
use crate::{
    PlaybackManifest, PoolAssetEntry, format_timecode, frames_to_seconds, project_canvas,
};
use montacut_ir::model::{MediaKind, Project};
use montacut_ir::time::Fps;
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

pub const DEFAULT_SCRUB_CACHE_CAPACITY: usize = 256;
pub const ADJACENT_GOP_WINDOW_FRAMES: i64 = 15;

#[derive(Debug, Clone)]
pub struct ProxyFileSpec {
    pub asset_id: String,
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
    pub nb_frames: i64,
    pub fps: Fps,
}

#[derive(Debug, Clone)]
pub struct DecodedRgbFrame {
    pub width: u32,
    pub height: u32,
    pub data: Arc<Vec<u8>>, // RGB24
}

#[derive(Debug, Clone, Copy, Default)]
pub struct CacheLookupStats {
    pub hits: u64,
    pub misses: u64,
    pub gop_pipe_hits: u64,
    pub cache_enabled: bool,
    pub entries: usize,
    pub capacity: usize,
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
        let start_sec = frames_to_seconds(clamped, spec.fps);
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

/// Bounded LRU frame cache keyed by `(proxy_asset_id, src_frame)`.
/// Promoted to back on hit so recently scrubbed frames stay warm while
/// memory stays bounded at `capacity` frames.
struct LruFrameStore {
    map: HashMap<(String, i64), DecodedRgbFrame>,
    order: VecDeque<(String, i64)>,
    capacity: usize,
    hits: u64,
    misses: u64,
    gop_pipe_hits: u64,
}

impl LruFrameStore {
    fn new(capacity: usize) -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
            capacity: capacity.max(1),
            hits: 0,
            misses: 0,
            gop_pipe_hits: 0,
        }
    }

    fn get_and_promote(&mut self, key: &(String, i64)) -> Option<DecodedRgbFrame> {
        let hit = self.map.get(key).cloned();
        if hit.is_some() {
            self.hits += 1;
            if let Some(pos) = self.order.iter().position(|k| k == key) {
                self.order.remove(pos);
            }
            self.order.push_back(key.clone());
        } else {
            self.misses += 1;
        }
        hit
    }

    fn insert(&mut self, key: (String, i64), frame: DecodedRgbFrame) {
        if self.map.contains_key(&key) {
            if let Some(pos) = self.order.iter().position(|k| k == &key) {
                self.order.remove(pos);
            }
            self.order.push_back(key.clone());
            self.map.insert(key, frame);
            return;
        }
        while self.order.len() >= self.capacity {
            if let Some(oldest) = self.order.pop_front() {
                self.map.remove(&oldest);
            } else {
                break;
            }
        }
        self.order.push_back(key.clone());
        self.map.insert(key, frame);
    }

    fn clear(&mut self) {
        self.map.clear();
        self.order.clear();
    }
}

pub struct ProxyDecoderPool {
    specs: Mutex<HashMap<String, ProxyFileSpec>>,
    source_to_proxy: Mutex<HashMap<String, String>>,
    lru: Mutex<LruFrameStore>,
    default_use_cache: AtomicBool,
    active_pipes: Mutex<HashMap<String, ClipSequentialPipe>>,
    prewarmed_pipes: Mutex<HashMap<(String, i64), ClipSequentialPipe>>,
}

impl ProxyDecoderPool {
    pub fn empty(enable_scrub_cache: bool) -> Self {
        Self {
            specs: Mutex::new(HashMap::new()),
            source_to_proxy: Mutex::new(HashMap::new()),
            lru: Mutex::new(LruFrameStore::new(DEFAULT_SCRUB_CACHE_CAPACITY)),
            default_use_cache: AtomicBool::new(enable_scrub_cache),
            active_pipes: Mutex::new(HashMap::new()),
            prewarmed_pipes: Mutex::new(HashMap::new()),
        }
    }

    pub fn from_manifest(
        u06_inputs_dir: &Path,
        manifest: &PlaybackManifest,
        enable_scrub_cache: bool,
    ) -> Result<Self, String> {
        let pool = Self::empty(enable_scrub_cache);
        let u05_root = Path::new(&manifest.u05_cache_root);
        let fps = Fps {
            num: manifest.playback_window.fps_num.max(1),
            den: manifest.playback_window.fps_den.max(1),
        };
        {
            let mut specs = pool.specs.lock().map_err(|_| "specs lock".to_string())?;
            let mut s2p = pool
                .source_to_proxy
                .lock()
                .map_err(|_| "s2p lock".to_string())?;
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
                        fps,
                    },
                );
                s2p.insert(binding.source_asset_id.clone(), binding.asset_id.clone());
            }

            let catalog_path = u06_inputs_dir.join(&manifest.pool500_catalog_rel_path);
            if catalog_path.exists()
                && let Ok(bytes) = std::fs::read(&catalog_path)
                && let Ok(entries) = serde_json::from_slice::<Vec<PoolAssetEntry>>(&bytes)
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
                            fps,
                        },
                    );
                }
            }
        }
        Ok(pool)
    }

    /// Registers proxy/media video assets referenced in a `Project` so standalone `--project`
    /// and `--store-dir` sessions decode without needing a U06 benchmark manifest.
    pub fn register_project_assets(&self, project: &Project, media_root: Option<&Path>) {
        let fps = project.timeline.sequence.fps;
        let Ok(mut specs) = self.specs.lock() else {
            return;
        };
        let Ok(mut s2p) = self.source_to_proxy.lock() else {
            return;
        };
        for asset in &project.assets {
            if asset.media_kind != MediaKind::Video {
                continue;
            }
            if specs.contains_key(&asset.asset_id) {
                continue;
            }
            let candidates = [asset.proxy_map_ref.as_deref(), Some(asset.rel_path.as_str())];
            let resolved = candidates.into_iter().flatten().find_map(|rel| {
                if rel.trim().is_empty() {
                    return None;
                }
                let direct = PathBuf::from(rel);
                if direct.exists() {
                    return Some(direct);
                }
                if let Some(root) = media_root {
                    let p = root.join(rel);
                    if p.exists() {
                        return Some(p);
                    }
                }
                None
            });
            if let Some(path) = resolved {
                let nb_frames = asset.duration.num.max(1);
                specs.insert(
                    asset.asset_id.clone(),
                    ProxyFileSpec {
                        asset_id: asset.asset_id.clone(),
                        path,
                        width: project.timeline.sequence.width,
                        height: project.timeline.sequence.height,
                        nb_frames,
                        fps,
                    },
                );
                s2p.insert(asset.asset_id.clone(), asset.asset_id.clone());
            }
        }
    }

    pub fn set_scrub_cache_enabled(&self, enabled: bool) {
        self.default_use_cache.store(enabled, Ordering::Release);
        if !enabled && let Ok(mut lru) = self.lru.lock() {
            lru.clear();
        }
    }

    pub fn scrub_cache_enabled(&self) -> bool {
        self.default_use_cache.load(Ordering::Acquire)
    }

    pub fn cache_stats(&self) -> CacheLookupStats {
        let enabled = self.scrub_cache_enabled();
        if let Ok(lru) = self.lru.lock() {
            CacheLookupStats {
                hits: lru.hits,
                misses: lru.misses,
                gop_pipe_hits: lru.gop_pipe_hits,
                cache_enabled: enabled,
                entries: lru.map.len(),
                capacity: lru.capacity,
            }
        } else {
            CacheLookupStats {
                cache_enabled: enabled,
                capacity: DEFAULT_SCRUB_CACHE_CAPACITY,
                ..Default::default()
            }
        }
    }

    pub fn proxy_id_for_source(&self, source_asset_id: &str) -> Option<String> {
        if let Ok(specs) = self.specs.lock()
            && specs.contains_key(source_asset_id)
        {
            return Some(source_asset_id.to_string());
        }
        self.source_to_proxy
            .lock()
            .ok()
            .and_then(|s2p| s2p.get(source_asset_id).cloned())
    }

    pub fn get_spec(&self, proxy_asset_id: &str) -> Option<ProxyFileSpec> {
        self.specs
            .lock()
            .ok()
            .and_then(|specs| specs.get(proxy_asset_id).cloned())
    }

    pub fn close_pipes(&self) {
        if let Ok(mut pipes) = self.active_pipes.lock() {
            pipes.clear();
        }
        if let Ok(mut pw) = self.prewarmed_pipes.lock() {
            pw.clear();
        }
    }

    pub fn prewarm_clip_pipe(&self, proxy_asset_id: &str, frame_idx: i64) -> Result<(), String> {
        let Some(spec) = self.get_spec(proxy_asset_id) else {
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

    pub fn decode_sequential(
        &self,
        proxy_asset_id: &str,
        frame_idx: i64,
    ) -> Result<(DecodedRgbFrame, f64), String> {
        let t0 = Instant::now();
        let spec = self
            .get_spec(proxy_asset_id)
            .ok_or_else(|| format!("unknown proxy asset {proxy_asset_id}"))?;
        let clamped = frame_idx.clamp(0, (spec.nb_frames - 1).max(0));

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
                None => ClipSequentialPipe::open(&spec, clamped)?,
            };
            pipes.insert(proxy_asset_id.to_string(), new_pipe);
        }
        let pipe = pipes
            .get_mut(proxy_asset_id)
            .ok_or_else(|| "missing pipe".to_string())?;
        let frame = match pipe.read_frame_at(clamped) {
            Ok(f) => f,
            Err(_) => {
                let mut reopened = ClipSequentialPipe::open(&spec, clamped)?;
                let f = reopened.read_frame_at(clamped)?;
                *pipe = reopened;
                f
            }
        };
        Ok((frame, t0.elapsed().as_secs_f64() * 1000.0))
    }

    /// Scrub / random seek decode with bounded 256-frame LRU + adjacent forward GOP pipe reuse.
    /// Pass `cache_override = Some(false)` or run host with `--no-scrub-cache` for uncached baseline.
    pub fn decode_scrub(
        &self,
        proxy_asset_id: &str,
        frame_idx: i64,
        cache_override: Option<bool>,
    ) -> Result<(DecodedRgbFrame, f64, bool), String> {
        let t0 = Instant::now();
        let spec = self
            .get_spec(proxy_asset_id)
            .ok_or_else(|| format!("unknown proxy asset {proxy_asset_id}"))?;
        let clamped = frame_idx.clamp(0, (spec.nb_frames - 1).max(0));
        let key = (proxy_asset_id.to_string(), clamped);
        let use_cache = cache_override.unwrap_or_else(|| self.scrub_cache_enabled());

        if use_cache
            && let Ok(mut lru) = self.lru.lock()
            && let Some(hit) = lru.get_and_promote(&key)
        {
            return Ok((hit, t0.elapsed().as_secs_f64() * 1000.0, true));
        }

        // Adjacent forward GOP window reuse via existing active pipe when cache is enabled
        if use_cache
            && let Ok(mut pipes) = self.active_pipes.lock()
            && let Some(pipe) = pipes.get_mut(proxy_asset_id)
            && clamped >= pipe.next_source_frame
            && (clamped - pipe.next_source_frame) <= ADJACENT_GOP_WINDOW_FRAMES
            && let Ok(f) = pipe.read_frame_at(clamped)
        {
            if let Ok(mut lru) = self.lru.lock() {
                lru.gop_pipe_hits += 1;
                lru.insert(key, f.clone());
            }
            return Ok((f, t0.elapsed().as_secs_f64() * 1000.0, false));
        }

        let seek_sec = frames_to_seconds(clamped, spec.fps);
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
        if use_cache && let Ok(mut lru) = self.lru.lock() {
            lru.insert(key, frame.clone());
        }
        Ok((frame, t0.elapsed().as_secs_f64() * 1000.0, false))
    }
}

pub struct CompositorContext {
    pub subtitle_tile: Option<RgbaImage>,
    pub decoders: Arc<ProxyDecoderPool>,
}

#[derive(Debug, Clone, Copy)]
pub struct PreviewRenderFlags<'a> {
    pub sequential: bool,
    pub cache_override: Option<bool>,
    pub show_safe_area: bool,
    pub show_timecode: bool,
    pub show_subtitles: bool,
    pub active_branch_badge: Option<&'a str>,
}

impl Default for PreviewRenderFlags<'_> {
    fn default() -> Self {
        Self {
            sequential: false,
            cache_override: None,
            show_safe_area: true,
            show_timecode: true,
            show_subtitles: true,
            active_branch_badge: None,
        }
    }
}

impl CompositorContext {
    pub fn empty(enable_scrub_cache: bool) -> Self {
        Self {
            subtitle_tile: None,
            decoders: Arc::new(ProxyDecoderPool::empty(enable_scrub_cache)),
        }
    }

    pub fn load(
        u06_inputs_dir: &Path,
        manifest: &PlaybackManifest,
        enable_scrub_cache: bool,
    ) -> Result<Self, String> {
        let sub_path = u06_inputs_dir.join("subtitle_tile.png");
        let subtitle_tile = if sub_path.exists() {
            RgbaImage::from_png(&sub_path).ok()
        } else {
            None
        };
        let decoders = Arc::new(ProxyDecoderPool::from_manifest(
            u06_inputs_dir,
            manifest,
            enable_scrub_cache,
        )?);
        Ok(Self {
            subtitle_tile,
            decoders,
        })
    }

    /// Resolves active V1 (+ optional V2 PIP) clip at `timeline_frame` from `Project` using
    /// `project.timeline.sequence.{width, height, fps}`, decodes, and composites canvas RGBA.
    pub fn render_timeline_frame(
        &self,
        project: &Project,
        timeline_frame: i64,
        flags: PreviewRenderFlags<'_>,
    ) -> Result<(RgbaImage, f64, bool), String> {
        let canvas = project_canvas(project);
        let fps = project.timeline.sequence.fps;
        let v1 = project.timeline.clips.iter().find(|c| {
            (c.track_id == "trk_v1" || c.track_id.ends_with("v1"))
                && timeline_frame >= c.tl_range.start.num
                && timeline_frame
                    < c.tl_range.start.num + c.tl_range.duration().map(|d| d.num).unwrap_or(0)
        });
        let v2 = project.timeline.clips.iter().find(|c| {
            (c.track_id == "trk_v2" || c.track_id.ends_with("v2"))
                && timeline_frame >= c.tl_range.start.num
                && timeline_frame
                    < c.tl_range.start.num + c.tl_range.duration().map(|d| d.num).unwrap_or(0)
        });

        let mut decode_ms = 0.0;
        let mut cache_hit = false;

        let decode_clip = |asset_id: &str, src_frame: i64| -> Result<Option<(DecodedRgbFrame, f64, bool)>, String> {
            let Some(proxy_id) = self.decoders.proxy_id_for_source(asset_id) else {
                return Ok(None);
            };
            if flags.sequential {
                let (f, ms) = self.decoders.decode_sequential(&proxy_id, src_frame)?;
                Ok(Some((f, ms, false)))
            } else {
                let (f, ms, hit) =
                    self.decoders
                        .decode_scrub(&proxy_id, src_frame, flags.cache_override)?;
                Ok(Some((f, ms, hit)))
            }
        };

        let v1_frame = if let Some(c1) = v1 {
            let src_frame = c1.src_range.start.num + (timeline_frame - c1.tl_range.start.num);
            if let Some((f, ms, hit)) = decode_clip(&c1.asset_id, src_frame)? {
                decode_ms += ms;
                cache_hit |= hit;
                Some(f)
            } else {
                None
            }
        } else {
            None
        };

        let v2_frame = if let Some(c2) = v2 {
            let src_frame = c2.src_range.start.num + (timeline_frame - c2.tl_range.start.num);
            if let Some((f, ms, hit)) = decode_clip(&c2.asset_id, src_frame)? {
                decode_ms += ms;
                cache_hit |= hit;
                Some(f)
            } else {
                None
            }
        } else {
            None
        };

        let active_sub = project.timeline.subtitles.iter().find(|s| {
            timeline_frame >= s.tl_range.start.num
                && timeline_frame
                    < s.tl_range.start.num + s.tl_range.duration().map(|d| d.num).unwrap_or(0)
        });
        let tc = format_timecode(timeline_frame, fps);
        let opts = OverlayOptions {
            canvas,
            timecode: &tc,
            show_safe_area: flags.show_safe_area,
            show_timecode: flags.show_timecode,
            show_subtitles: flags.show_subtitles,
            active_subtitle_text: active_sub.map(|s| s.text.as_str()),
            active_branch_badge: flags.active_branch_badge,
            subtitle_tile: self.subtitle_tile.as_ref(),
        };

        let img = if let Some(ref f1) = v1_frame {
            composite_canvas_frame(
                &f1.data,
                f1.width,
                f1.height,
                v2_frame
                    .as_ref()
                    .map(|f2| (f2.data.as_slice(), f2.width, f2.height)),
                &opts,
            )
        } else {
            // Even on empty gap frames, render canvas + timecode + active overlays cleanly
            let empty_rgb = [14u8, 17, 24];
            composite_canvas_frame(&empty_rgb, 1, 1, None, &opts)
        };

        Ok((img, decode_ms, cache_hit))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lru_eviction_and_recency_promotion_bound_at_256() {
        let mut lru = LruFrameStore::new(DEFAULT_SCRUB_CACHE_CAPACITY);
        assert_eq!(lru.capacity, 256);

        let dummy = || DecodedRgbFrame {
            width: 2,
            height: 2,
            data: Arc::new(vec![0u8; 12]),
        };

        for f in 0..256 {
            lru.insert(("asset_a".into(), f), dummy());
        }
        assert_eq!(lru.map.len(), 256);

        // Promote frame 0 to MRU
        assert!(lru.get_and_promote(&("asset_a".into(), 0)).is_some());
        // Inserting frame 256 evicts LRU (frame 1), preserving frame 0
        lru.insert(("asset_a".into(), 256), dummy());
        assert_eq!(lru.map.len(), 256);
        assert!(lru.map.contains_key(&("asset_a".into(), 0)));
        assert!(!lru.map.contains_key(&("asset_a".into(), 1)));
        assert!(lru.map.contains_key(&("asset_a".into(), 256)));
    }
}
