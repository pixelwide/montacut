use coreaudio::audio_unit::render_callback::{self, data};
use coreaudio::audio_unit::{AudioUnit, IOType, SampleFormat};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

struct AudioState {
    pcm_48k_stereo: Arc<Vec<f32>>,
    src_sample_rate: f64,
    hw_sample_rate_bits: AtomicU64,
    playing: AtomicBool,
    cursor_src_frames_fp: AtomicU64, // fixed-point (frames * 1_048_576)
    played_frames_fp: AtomicU64,     // elapsed played src frames (frames * 1_048_576)
    played_hw_frames: AtomicU64,     // exact hardware output frames played since start
    last_cb_us: AtomicU64,
    prev_num_frames: AtomicU64,
    underruns: AtomicU64,
    start_instant: Mutex<Option<Instant>>,
    using_hardware: AtomicBool,
}

const FP_SCALE: u64 = 1_048_576;

impl AudioState {
    fn elapsed_audio_ms(&self) -> f64 {
        if self.using_hardware.load(Ordering::Acquire) {
            let hw_frames = self.played_hw_frames.load(Ordering::Acquire) as f64;
            let hw_rate =
                f64::from_bits(self.hw_sample_rate_bits.load(Ordering::Acquire)).max(8000.0);
            (hw_frames / hw_rate) * 1000.0
        } else if self.playing.load(Ordering::Acquire) {
            if let Ok(guard) = self.start_instant.lock()
                && let Some(t0) = *guard
            {
                return t0.elapsed().as_secs_f64() * 1000.0;
            }
            0.0
        } else {
            let frames = (self.played_frames_fp.load(Ordering::Acquire) as f64) / (FP_SCALE as f64);
            (frames / self.src_sample_rate) * 1000.0
        }
    }
}

pub struct CoreAudioPlayer {
    state: Arc<AudioState>,
    shutdown: Arc<AtomicBool>,
}

impl Drop for CoreAudioPlayer {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
    }
}

impl CoreAudioPlayer {
    pub fn new(sample_rate: u32, pcm_48k_stereo: Arc<Vec<f32>>) -> Self {
        let state = Arc::new(AudioState {
            pcm_48k_stereo,
            src_sample_rate: sample_rate as f64,
            hw_sample_rate_bits: AtomicU64::new((sample_rate as f64).to_bits()),
            playing: AtomicBool::new(false),
            cursor_src_frames_fp: AtomicU64::new(0),
            played_frames_fp: AtomicU64::new(0),
            played_hw_frames: AtomicU64::new(0),
            last_cb_us: AtomicU64::new(0),
            prev_num_frames: AtomicU64::new(0),
            underruns: AtomicU64::new(0),
            start_instant: Mutex::new(None),
            using_hardware: AtomicBool::new(false),
        });
        let shutdown = Arc::new(AtomicBool::new(false));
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
            eprintln!("[u06 audio_out] CoreAudio fallback to monotonic clock ({e})");
        }

        Self { state, shutdown }
    }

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
        let ratio = (state.src_sample_rate / hw_rate).max(0.1);
        let cb_state = Arc::clone(state);
        type Args = render_callback::Args<data::NonInterleaved<f32>>;
        let total_src_frames = (cb_state.pcm_48k_stereo.len() / 2) as u64;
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
                // Flag underrun if callback gap exceeds 4x expected hardware buffer period (and >= 10ms)
                if now_us.saturating_sub(prev_us) > expected_us.saturating_mul(4).max(10_000) {
                    cb_state.underruns.fetch_add(1, Ordering::Relaxed);
                }
            }

            if !cb_state.playing.load(Ordering::Acquire) {
                for ch in data.channels_mut() {
                    for s in ch.iter_mut() {
                        *s = 0.0;
                    }
                }
                return Ok(());
            }

            let step_fp = (ratio * (FP_SCALE as f64)).round() as u64;
            let cur_fp = cb_state.cursor_src_frames_fp.load(Ordering::Acquire);
            let max_fp = (total_src_frames * FP_SCALE).max(FP_SCALE);
            let mut ch_count = 0usize;

            let gain = 0.12_f32;
            for ch in data.channels_mut() {
                ch_count += 1;
                let mut f_fp = cur_fp;
                let is_right = ch_count.is_multiple_of(2);
                for sample in ch.iter_mut() {
                    let src_f = ((f_fp / FP_SCALE) as usize) % (total_src_frames as usize).max(1);
                    *sample = if is_right {
                        cb_state.pcm_48k_stereo[src_f * 2 + 1] * gain
                    } else {
                        cb_state.pcm_48k_stereo[src_f * 2] * gain
                    };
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
            }
            Ok(())
        })
        .map_err(|e| format!("set_render_callback: {e:?}"))?;

        unit.start()
            .map_err(|e| format!("AudioUnit::start: {e:?}"))?;
        Ok(unit)
    }

    pub fn seek_start_and_play(&self, start_timeline_frame: i64) {
        let total_src_frames = (self.state.pcm_48k_stereo.len() / 2).max(1) as u64;
        let start_sec = (start_timeline_frame.max(0) as f64) / 30.0;
        let raw_frames = (start_sec * self.state.src_sample_rate).round() as u64;
        let wrapped_frames = raw_frames % total_src_frames;
        self.state
            .cursor_src_frames_fp
            .store(wrapped_frames * FP_SCALE, Ordering::Release);
        self.state.played_frames_fp.store(0, Ordering::Release);
        self.state.played_hw_frames.store(0, Ordering::Release);
        self.state.last_cb_us.store(0, Ordering::Release);
        self.state.prev_num_frames.store(0, Ordering::Release);
        self.state.underruns.store(0, Ordering::Release);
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
}
