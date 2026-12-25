use crate::frames_to_seconds;
#[cfg(target_os = "macos")]
use coreaudio::audio_unit::render_callback::{self, data};
#[cfg(target_os = "macos")]
use coreaudio::audio_unit::{AudioUnit, IOType, SampleFormat};
use montacut_ir::time::Fps;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

struct AudioState {
    pcm_stereo: Mutex<Arc<Vec<f32>>>,
    src_sample_rate_bits: AtomicU64,
    hw_sample_rate_bits: AtomicU64,
    playing: AtomicBool,
    muted: AtomicBool,
    speed_scale_bits: AtomicU64, // > 0.0 (e.g., 1.0 or 2.0)
    cursor_src_frames_fp: AtomicU64,
    played_frames_fp: AtomicU64,
    played_hw_frames: AtomicU64,
    last_cb_us: AtomicU64,
    prev_num_frames: AtomicU64,
    underruns: AtomicU64,
    start_instant: Mutex<Option<Instant>>,
    using_hardware: AtomicBool,
    pcm_rms_bits: AtomicU64,
    pcm_peak_bits: AtomicU64,
    output_frames: AtomicU64,
    output_samples: AtomicU64,
    output_energy_fp: AtomicU64,
    output_peak_fp: AtomicU64,
    output_silent_callbacks: AtomicU64,
}

const FP_SCALE: u64 = 1_048_576;
const STATS_FP: f64 = 1_000_000.0;
/// Preview playback uses unity gain so the PCM mix level reaches the output
/// device unchanged (the previous fixed 0.14 gain made audible mixes ~-17 dB).
const OUTPUT_GAIN: f32 = 1.0;

fn clamp_output_sample(sample: f32) -> f32 {
    sample.clamp(-1.0, 1.0)
}

fn pcm_stats(pcm: &[f32]) -> (f32, f32) {
    if pcm.is_empty() {
        return (0.0, 0.0);
    }
    let mut sum_sq = 0.0_f64;
    let mut peak = 0.0_f32;
    for &s in pcm {
        let v = s as f64;
        sum_sq += v * v;
        peak = peak.max(s.abs());
    }
    ((sum_sq / pcm.len() as f64).sqrt() as f32, peak)
}

/// Device/output diagnostics exposed for RMS and hardware-path verification.
#[derive(Debug, Clone, serde::Serialize)]
pub struct AudioDiagnostics {
    pub backend: &'static str,
    pub using_hardware: bool,
    pub src_sample_rate: u32,
    pub hw_sample_rate: u32,
    pub pcm_frames: usize,
    pub pcm_rms: f32,
    pub pcm_peak: f32,
    pub output_frames: u64,
    pub output_samples: u64,
    pub output_rms: f32,
    pub output_peak: f32,
    pub output_silent_callbacks: u64,
    pub underruns: u64,
}

/// Backend label used when hardware audio is unavailable (or on non-macOS).
pub const MONOTONIC_FALLBACK_BACKEND: &str = "monotonic_fallback_unverified";
/// Backend label used when macOS CoreAudio hardware output initialized.
#[cfg(target_os = "macos")]
pub const COREAUDIO_HARDWARE_BACKEND: &str = "coreaudio_hardware";

impl AudioState {
    fn src_sample_rate(&self) -> f64 {
        f64::from_bits(self.src_sample_rate_bits.load(Ordering::Acquire)).max(8000.0)
    }

    fn elapsed_audio_ms(&self) -> f64 {
        let speed = f64::from_bits(self.speed_scale_bits.load(Ordering::Acquire)).max(0.1);
        if self.using_hardware.load(Ordering::Acquire) {
            let hw_frames = self.played_hw_frames.load(Ordering::Acquire) as f64;
            let hw_rate =
                f64::from_bits(self.hw_sample_rate_bits.load(Ordering::Acquire)).max(8000.0);
            (hw_frames / hw_rate) * 1000.0 * speed
        } else if self.playing.load(Ordering::Acquire) {
            if let Ok(guard) = self.start_instant.lock()
                && let Some(t0) = *guard
            {
                return t0.elapsed().as_secs_f64() * 1000.0 * speed;
            }
            0.0
        } else {
            let frames = (self.played_frames_fp.load(Ordering::Acquire) as f64) / (FP_SCALE as f64);
            (frames / self.src_sample_rate()) * 1000.0
        }
    }
}

pub struct AudioPlayer {
    state: Arc<AudioState>,
    shutdown: Arc<AtomicBool>,
}

/// Backwards-compatible alias for the previous macOS-specific name.
pub type CoreAudioPlayer = AudioPlayer;

impl Drop for AudioPlayer {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
    }
}

impl AudioPlayer {
    pub fn silent_default() -> Self {
        // 1 second of silence @ 48kHz stereo when a project lacks an audio track yet
        Self::new(48_000, Arc::new(vec![0.0_f32; 48_000 * 2]))
    }

    pub fn new(sample_rate: u32, pcm_stereo: Arc<Vec<f32>>) -> Self {
        let safe_pcm = if pcm_stereo.len() < 2 {
            Arc::new(vec![0.0_f32; 48_000 * 2])
        } else {
            pcm_stereo
        };
        let state = Arc::new(AudioState {
            pcm_stereo: Mutex::new(safe_pcm),
            src_sample_rate_bits: AtomicU64::new((sample_rate.max(8000) as f64).to_bits()),
            hw_sample_rate_bits: AtomicU64::new((sample_rate.max(8000) as f64).to_bits()),
            playing: AtomicBool::new(false),
            muted: AtomicBool::new(false),
            speed_scale_bits: AtomicU64::new(1.0_f64.to_bits()),
            cursor_src_frames_fp: AtomicU64::new(0),
            played_frames_fp: AtomicU64::new(0),
            played_hw_frames: AtomicU64::new(0),
            last_cb_us: AtomicU64::new(0),
            prev_num_frames: AtomicU64::new(0),
            underruns: AtomicU64::new(0),
            start_instant: Mutex::new(None),
            using_hardware: AtomicBool::new(false),
            pcm_rms_bits: AtomicU64::new(0.0_f64.to_bits()),
            pcm_peak_bits: AtomicU64::new(0.0_f64.to_bits()),
            output_frames: AtomicU64::new(0),
            output_samples: AtomicU64::new(0),
            output_energy_fp: AtomicU64::new(0),
            output_peak_fp: AtomicU64::new(0),
            output_silent_callbacks: AtomicU64::new(0),
        });
        let (rms, peak) = pcm_stats(&state.pcm_stereo.lock().map(|g| Arc::clone(&*g)).unwrap_or_default());
        state.pcm_rms_bits.store((rms as f64).to_bits(), Ordering::Release);
        state.pcm_peak_bits.store((peak as f64).to_bits(), Ordering::Release);
        let shutdown = Arc::new(AtomicBool::new(false));

        #[cfg(target_os = "macos")]
        {
            let (init_tx, init_rx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);

            let st_clone = Arc::clone(&state);
            let sd_clone = Arc::clone(&shutdown);
            std::thread::spawn(move || match Self::init_coreaudio(&st_clone) {
                Ok(unit) => {
                    st_clone.using_hardware.store(true, Ordering::Release);
                    let _ = init_tx.send(Ok(()));
                    while !sd_clone.load(Ordering::Acquire) {
                        std::thread::sleep(std::time::Duration::from_millis(50));
                    }
                    drop(unit);
                }
                Err(e) => {
                    let _ = init_tx.send(Err(e));
                }
            });

            if let Ok(Err(e)) = init_rx.recv() {
                eprintln!("[montacut audio_out] CoreAudio fallback to monotonic clock ({e})");
            }
        }

        Self { state, shutdown }
    }

    #[cfg(target_os = "macos")]
    fn init_coreaudio(state: &Arc<AudioState>) -> Result<AudioUnit, String> {
        let mut unit =
            AudioUnit::new(IOType::DefaultOutput).map_err(|e| format!("AudioUnit::new: {e:?}"))?;
        let fmt = unit
            .output_stream_format()
            .map_err(|e| format!("output_stream_format: {e:?}"))?;
        if fmt.sample_format != SampleFormat::F32 {
            return Err(format!("unsupported hw format {:?}", fmt.sample_format));
        }
        let hw_rate = fmt.sample_rate.max(8000.0);
        state
            .hw_sample_rate_bits
            .store(hw_rate.to_bits(), Ordering::Release);
        let cb_state = Arc::clone(state);
        type Args = render_callback::Args<data::NonInterleaved<f32>>;
        let origin = Instant::now();

        unit.set_render_callback(move |args: Args| {
            let Args {
                num_frames,
                mut data,
                ..
            } = args;
            let now_us = origin.elapsed().as_micros() as u64;
            let prev_us = cb_state.last_cb_us.swap(now_us, Ordering::Relaxed);
            let prev_nf = cb_state
                .prev_num_frames
                .swap(num_frames as u64, Ordering::Relaxed);
            if prev_us > 0 && prev_nf > 0 && cb_state.playing.load(Ordering::Relaxed) {
                let expected_us = ((prev_nf as f64 / hw_rate) * 1_000_000.0) as u64;
                if now_us.saturating_sub(prev_us) > expected_us.saturating_mul(4).max(10_000) {
                    cb_state.underruns.fetch_add(1, Ordering::Relaxed);
                }
            }

            if !cb_state.playing.load(Ordering::Acquire) || cb_state.muted.load(Ordering::Acquire) {
                for ch in data.channels_mut() {
                    for s in ch.iter_mut() {
                        *s = 0.0;
                    }
                }
                return Ok(());
            }

            let Ok(guard) = cb_state.pcm_stereo.try_lock() else {
                for ch in data.channels_mut() {
                    for s in ch.iter_mut() {
                        *s = 0.0;
                    }
                }
                return Ok(());
            };
            let pcm = Arc::clone(&*guard);
            drop(guard);

            let total_src_frames = (pcm.len() / 2).max(1) as u64;
            let base_ratio = (cb_state.src_sample_rate() / hw_rate).max(0.1);
            let speed =
                f64::from_bits(cb_state.speed_scale_bits.load(Ordering::Acquire)).clamp(0.1, 8.0);
            let step_fp = (base_ratio * speed * (FP_SCALE as f64)).round() as u64;
            let cur_fp = cb_state.cursor_src_frames_fp.load(Ordering::Acquire);
            let max_fp = (total_src_frames * FP_SCALE).max(FP_SCALE);
            let mut ch_count = 0usize;
            let mut block_energy = 0.0_f64;
            let mut block_peak = 0.0_f32;
            let mut block_samples = 0u64;

            for ch in data.channels_mut() {
                ch_count += 1;
                let mut f_fp = cur_fp;
                let is_right = ch_count.is_multiple_of(2);
                for sample in ch.iter_mut() {
                    let src_f = ((f_fp / FP_SCALE) as usize) % (total_src_frames as usize).max(1);
                    let out = clamp_output_sample(if is_right {
                        pcm[src_f * 2 + 1] * OUTPUT_GAIN
                    } else {
                        pcm[src_f * 2] * OUTPUT_GAIN
                    });
                    *sample = out;
                    let v = out as f64;
                    block_energy += v * v;
                    block_peak = block_peak.max(out.abs());
                    block_samples += 1;
                    f_fp = (f_fp + step_fp) % max_fp;
                }
            }
            if ch_count > 0 {
                let advance = step_fp.saturating_mul(num_frames as u64);
                let next_fp = (cur_fp + advance) % max_fp;
                cb_state
                    .cursor_src_frames_fp
                    .store(next_fp, Ordering::Release);
                cb_state
                    .played_frames_fp
                    .fetch_add(advance, Ordering::Release);
                cb_state
                    .played_hw_frames
                    .fetch_add(num_frames as u64, Ordering::Release);
                cb_state
                    .output_frames
                    .fetch_add(num_frames as u64, Ordering::Release);
                cb_state
                    .output_samples
                    .fetch_add(block_samples, Ordering::Release);
                cb_state.output_energy_fp.fetch_add(
                    (block_energy * STATS_FP).round().max(0.0) as u64,
                    Ordering::Release,
                );
                cb_state.output_peak_fp.fetch_max(
                    (block_peak as f64 * STATS_FP).round().max(0.0) as u64,
                    Ordering::Release,
                );
                if block_peak < 1.0e-7 {
                    cb_state
                        .output_silent_callbacks
                        .fetch_add(1, Ordering::Release);
                }
            }
            Ok(())
        })
        .map_err(|e| format!("set_render_callback: {e:?}"))?;

        unit.start()
            .map_err(|e| format!("AudioUnit::start: {e:?}"))?;
        Ok(unit)
    }

    /// Platform-neutral backend label for diagnostics and seam tests.
    pub fn backend_kind(&self) -> &'static str {
        #[cfg(target_os = "macos")]
        {
            if self.state.using_hardware.load(Ordering::Acquire) {
                COREAUDIO_HARDWARE_BACKEND
            } else {
                MONOTONIC_FALLBACK_BACKEND
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            MONOTONIC_FALLBACK_BACKEND
        }
    }

    /// Whether hardware output is driving the clock (always false on non-macOS).
    pub fn using_hardware(&self) -> bool {
        self.state.using_hardware.load(Ordering::Acquire)
    }

    /// Replaces the backing stereo PCM buffer when a project or specimen changes.
    pub fn replace_pcm(&self, sample_rate: u32, pcm_stereo: Arc<Vec<f32>>) {
        self.stop();
        let safe_pcm = if pcm_stereo.len() < 2 {
            Arc::new(vec![0.0_f32; 48_000 * 2])
        } else {
            pcm_stereo
        };
        let safe_rate = (sample_rate.max(8000)) as f64;
        self.state
            .src_sample_rate_bits
            .store(safe_rate.to_bits(), Ordering::Release);
        if let Ok(mut guard) = self.state.pcm_stereo.lock() {
            *guard = safe_pcm;
        }
        let (rms, peak) = pcm_stats(
            &self
                .state
                .pcm_stereo
                .lock()
                .map(|g| Arc::clone(&*g))
                .unwrap_or_default(),
        );
        self.state
            .pcm_rms_bits
            .store((rms as f64).to_bits(), Ordering::Release);
        self.state
            .pcm_peak_bits
            .store((peak as f64).to_bits(), Ordering::Release);
        self.state.cursor_src_frames_fp.store(0, Ordering::Release);
        self.state.played_frames_fp.store(0, Ordering::Release);
        self.state.played_hw_frames.store(0, Ordering::Release);
        self.state.last_cb_us.store(0, Ordering::Release);
        self.state.prev_num_frames.store(0, Ordering::Release);
        self.state.underruns.store(0, Ordering::Release);
        self.reset_output_stats();
        if let Ok(mut guard) = self.state.start_instant.lock() {
            *guard = None;
        }
    }

    fn reset_output_stats(&self) {
        self.state.output_frames.store(0, Ordering::Release);
        self.state.output_samples.store(0, Ordering::Release);
        self.state.output_energy_fp.store(0, Ordering::Release);
        self.state.output_peak_fp.store(0, Ordering::Release);
        self.state
            .output_silent_callbacks
            .store(0, Ordering::Release);
    }

    pub fn pcm_frame_count(&self) -> usize {
        self.state
            .pcm_stereo
            .lock()
            .map(|g| g.len() / 2)
            .unwrap_or(0)
    }

    pub fn src_sample_rate(&self) -> u32 {
        self.state.src_sample_rate().round() as u32
    }

    pub fn seek_start_and_play(&self, start_timeline_frame: i64, fps: Fps, speed: f64, muted: bool) {
        let total_src_frames = self
            .state
            .pcm_stereo
            .lock()
            .map(|g| (g.len() / 2).max(1) as u64)
            .unwrap_or(1);
        let start_sec = frames_to_seconds(start_timeline_frame, fps);
        let raw_frames = (start_sec * self.state.src_sample_rate()).round() as u64;
        let wrapped_frames = raw_frames % total_src_frames;
        self.state
            .cursor_src_frames_fp
            .store(wrapped_frames * FP_SCALE, Ordering::Release);
        self.state
            .speed_scale_bits
            .store(speed.abs().clamp(0.1, 8.0).to_bits(), Ordering::Release);
        self.state.muted.store(muted, Ordering::Release);
        self.state.played_frames_fp.store(0, Ordering::Release);
        self.state.played_hw_frames.store(0, Ordering::Release);
        self.state.last_cb_us.store(0, Ordering::Release);
        self.state.prev_num_frames.store(0, Ordering::Release);
        self.state.underruns.store(0, Ordering::Release);
        self.reset_output_stats();
        if let Ok(mut guard) = self.state.start_instant.lock() {
            *guard = Some(Instant::now());
        }
        self.state.playing.store(true, Ordering::Release);
    }

    pub fn stop(&self) {
        self.state.playing.store(false, Ordering::Release);
    }

    pub fn audio_clock_ms(&self) -> f64 {
        self.state.elapsed_audio_ms()
    }

    pub fn underruns(&self) -> u64 {
        self.state.underruns.load(Ordering::Acquire)
    }

    pub fn diagnostics(&self) -> AudioDiagnostics {
        let pcm_frames = self.pcm_frame_count();
        let output_samples = self.state.output_samples.load(Ordering::Acquire);
        let energy = self.state.output_energy_fp.load(Ordering::Acquire) as f64 / STATS_FP;
        let output_rms = if output_samples > 0 {
            (energy / output_samples as f64).sqrt() as f32
        } else {
            0.0
        };
        AudioDiagnostics {
            backend: self.backend_kind(),
            using_hardware: self.using_hardware(),
            src_sample_rate: self.src_sample_rate(),
            hw_sample_rate: f64::from_bits(
                self.state.hw_sample_rate_bits.load(Ordering::Acquire),
            )
            .round() as u32,
            pcm_frames,
            pcm_rms: f64::from_bits(self.state.pcm_rms_bits.load(Ordering::Acquire)) as f32,
            pcm_peak: f64::from_bits(self.state.pcm_peak_bits.load(Ordering::Acquire)) as f32,
            output_frames: self.state.output_frames.load(Ordering::Acquire),
            output_samples,
            output_rms,
            output_peak: (self.state.output_peak_fp.load(Ordering::Acquire) as f64
                / STATS_FP) as f32,
            output_silent_callbacks: self
                .state
                .output_silent_callbacks
                .load(Ordering::Acquire),
            underruns: self.underruns(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replace_pcm_updates_buffer_and_resets_cursor() {
        let player = AudioPlayer::silent_default();
        assert_eq!(player.pcm_frame_count(), 48_000);
        assert_eq!(player.src_sample_rate(), 48_000);

        let new_pcm = Arc::new(vec![0.25_f32; 96_000 * 2]);
        player.replace_pcm(44_100, new_pcm);

        assert_eq!(player.pcm_frame_count(), 96_000);
        assert_eq!(player.src_sample_rate(), 44_100);
        assert_eq!(player.state.cursor_src_frames_fp.load(Ordering::Acquire), 0);
        assert_eq!(player.state.played_frames_fp.load(Ordering::Acquire), 0);
        assert!(!player.state.playing.load(Ordering::Acquire));
        let diag = player.diagnostics();
        assert_eq!(diag.pcm_frames, 96_000);
        assert!((diag.pcm_rms - 0.25).abs() < 1e-4, "pcm rms={}", diag.pcm_rms);
        assert!((diag.pcm_peak - 0.25).abs() < 1e-4, "pcm peak={}", diag.pcm_peak);
    }

    #[test]
    fn output_gain_is_unity_and_silence_is_reported() {
        assert!((OUTPUT_GAIN - 1.0).abs() < f32::EPSILON);
        let silent = AudioPlayer::silent_default();
        let diag = silent.diagnostics();
        assert_eq!(diag.pcm_rms, 0.0);
        assert_eq!(diag.output_frames, 0);
        assert!(!diag.using_hardware || diag.backend == COREAUDIO_HARDWARE_BACKEND);
    }

    #[test]
    fn output_sample_is_clamped_to_unit_range() {
        assert_eq!(clamp_output_sample(1.7), 1.0);
        assert_eq!(clamp_output_sample(-1.7), -1.0);
        assert_eq!(clamp_output_sample(0.5), 0.5);
    }
}
