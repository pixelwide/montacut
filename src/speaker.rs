use serde_json::json;
use std::{ffi::c_void, time::Instant};

#[repr(C)]
#[derive(Clone, Copy)]
struct Address {
    selector: u32,
    scope: u32,
    element: u32,
}

#[link(name = "CoreAudio", kind = "framework")]
unsafe extern "C" {
    fn AudioObjectGetPropertyData(
        object: u32,
        address: *const Address,
        qualifier_size: u32,
        qualifier: *const c_void,
        data_size: *mut u32,
        data: *mut c_void,
    ) -> i32;
}

fn fourcc(text: &[u8; 4]) -> u32 {
    u32::from_be_bytes(*text)
}

fn read<T: Copy>(object: u32, selector: &[u8; 4], scope: &[u8; 4]) -> Result<T, i32> {
    let address = Address {
        selector: fourcc(selector),
        scope: fourcc(scope),
        element: 0,
    };
    let mut value = std::mem::MaybeUninit::<T>::uninit();
    let mut size = std::mem::size_of::<T>() as u32;
    // SAFETY: CoreAudio writes exactly the property's reported scalar into value.
    let status = unsafe {
        AudioObjectGetPropertyData(
            object,
            &address,
            0,
            std::ptr::null(),
            &mut size,
            value.as_mut_ptr().cast(),
        )
    };
    if status != 0 || size as usize != std::mem::size_of::<T>() {
        return Err(status);
    }
    // SAFETY: a successful exact-size property query initialized value.
    Ok(unsafe { value.assume_init() })
}

#[derive(Clone, Copy)]
pub struct Latency {
    pub latency_frames: u32,
    pub safety_offset_frames: u32,
    pub buffer_frames: u32,
    pub sample_rate: f64,
    pub total_latency_ms: f64,
    pub available: bool,
}

pub fn device_latency() -> Latency {
    let result = (|| -> Result<(u32, u32, u32, f64), i32> {
        let device: u32 = read(1, b"dOut", b"glob")?;
        if device == 0 {
            return Err(-1);
        }
        Ok((
            read(device, b"ltnc", b"outp")?,
            read(device, b"saft", b"outp")?,
            read(device, b"fsiz", b"outp")?,
            read(device, b"nsrt", b"glob")?,
        ))
    })();
    match result {
        Ok((latency, safety, buffer, rate)) if rate > 0.0 => Latency {
            latency_frames: latency,
            safety_offset_frames: safety,
            buffer_frames: buffer,
            sample_rate: rate,
            total_latency_ms: (latency + safety + buffer) as f64 * 1000.0 / rate,
            available: true,
        },
        Err(status) => {
            eprintln!(
                "{}",
                json!({"event":"speaker.latency.fallback","status":status})
            );
            Latency {
                latency_frames: 0,
                safety_offset_frames: 0,
                buffer_frames: 0,
                sample_rate: 0.0,
                total_latency_ms: 0.0,
                available: false,
            }
        }
        _ => Latency {
            latency_frames: 0,
            safety_offset_frames: 0,
            buffer_frames: 0,
            sample_rate: 0.0,
            total_latency_ms: 0.0,
            available: false,
        },
    }
}

pub fn check_json() -> Result<serde_json::Value, String> {
    use std::{fs, io::Write, process::Command};
    let evidence = std::path::Path::new("evidence");
    fs::create_dir_all(evidence).map_err(|e| format!("speaker evidence dir {e}"))?;
    let wav = evidence.join("speaker-latency-silence.wav");
    let sample_rate = 44_100u32;
    let data_size = sample_rate * 2;
    let mut file = fs::File::create(&wav).map_err(|e| format!("speaker wav create {e}"))?;
    file.write_all(b"RIFF")
        .and_then(|_| file.write_all(&(36 + data_size).to_le_bytes()))
        .and_then(|_| file.write_all(b"WAVEfmt "))
        .and_then(|_| file.write_all(&16u32.to_le_bytes()))
        .and_then(|_| file.write_all(&1u16.to_le_bytes()))
        .and_then(|_| file.write_all(&1u16.to_le_bytes()))
        .and_then(|_| file.write_all(&sample_rate.to_le_bytes()))
        .and_then(|_| file.write_all(&(sample_rate * 2).to_le_bytes()))
        .and_then(|_| file.write_all(&2u16.to_le_bytes()))
        .and_then(|_| file.write_all(&16u16.to_le_bytes()))
        .and_then(|_| file.write_all(b"data"))
        .and_then(|_| file.write_all(&data_size.to_le_bytes()))
        .and_then(|_| file.write_all(&vec![0; data_size as usize]))
        .and_then(|_| file.sync_all())
        .map_err(|e| format!("speaker wav write {e}"))?;
    let begin = Instant::now();
    let mut child = Command::new("/usr/bin/afplay")
        .args(["-v", "0.01"])
        .arg(&wav)
        .spawn()
        .map_err(|e| format!("speaker afplay spawn {e}"))?;
    let afplay_spawn_ms = begin.elapsed().as_secs_f64() * 1000.0;
    let _ = child.kill();
    let _ = child.wait();
    let device = device_latency();
    Ok(
        json!({"deviceName":null,"latencyFrames":device.latency_frames,
        "safetyOffsetFrames":device.safety_offset_frames,"bufferFrames":device.buffer_frames,
        "sampleRate":device.sample_rate,"totalLatencyMs":device.total_latency_ms,
        "afplaySpawnMs":afplay_spawn_ms,"deviceQueryAvailable":device.available,
        "fixture":"silent wav"}),
    )
}
