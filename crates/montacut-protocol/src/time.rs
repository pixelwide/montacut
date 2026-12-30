use crate::*;
use std::num::NonZeroU32;

wire!(RationalTime {
    pub value: Signed,
    pub rate_num: NonZeroU32,
    pub rate_den: NonZeroU32,
});

impl RationalTime {
    pub fn new(value: i64, num: u32, den: u32) -> Check<Self> {
        Ok(Self {
            value: Signed(value),
            rate_num: num.try_into().map_err(|_| ErrorCode::InvalidTime)?,
            rate_den: den.try_into().map_err(|_| ErrorCode::InvalidTime)?,
        })
    }
    fn scaled(&self, num: u32) -> i128 {
        i128::from(self.value.0) * i128::from(self.rate_den.get()) * i128::from(num)
    }
    pub fn compare(&self, other: &Self) -> std::cmp::Ordering {
        self.scaled(other.rate_num.get())
            .cmp(&other.scaled(self.rate_num.get()))
    }
    pub fn convert(&self, num: u32, den: u32, nearest: bool) -> Check<Self> {
        let mut out = Self::new(0, num, den)?;
        let n = self.scaled(num);
        let d = i128::from(den) * i128::from(self.rate_num.get());
        let v = n.div_euclid(d) + i128::from(nearest && n.rem_euclid(d) * 2 >= d);
        out.value = Signed(v.try_into().map_err(|_| ErrorCode::InvalidTime)?);
        Ok(out)
    }
}

impl RationalTime {
    pub fn floor_at(&self, num: u32, den: u32) -> Check<Self> {
        self.convert(num, den, false)
    }
    pub fn nearest_at(&self, num: u32, den: u32) -> Check<Self> {
        self.convert(num, den, true)
    }
}

/// Timeline audio origin at 48 kHz and 30 fps; old documents imply zero offset.
pub fn clip_start_samples(frame: u64, offset: i64) -> Check<i64> {
    if !(-48_000..=48_000).contains(&offset) { return Err(ErrorCode::InvalidTime); }
    i64::try_from(i128::from(frame) * 1600 + i128::from(offset))
        .map_err(|_| ErrorCode::InvalidTime)
}
#[test]
fn sample_origin_supports_subframes_negative_offsets_and_overflow() {
    assert_eq!(clip_start_samples(28, 480), Ok(45_280));
    assert_eq!(clip_start_samples(0, -480), Ok(-480));
    assert!(clip_start_samples(0, 48_001).is_err());
    assert!(clip_start_samples(u64::MAX, 0).is_err());
}

/// Exclusive clip end rounded up to a complete 30 fps frame.
pub fn clip_end_frame(frame: u64, offset: i64, length: u64) -> Check<u64> {
    let origin = clip_start_samples(frame, offset)?;
    let end = i128::from(origin) + i128::from(length) * 1600;
    u64::try_from((end + 1599).div_euclid(1600).max(0))
        .map_err(|_| ErrorCode::InvalidTime)
}
#[test]
fn clip_end_rounds_positive_offset_up_and_handles_negative_origins() {
    assert_eq!(clip_end_frame(0, 480, 30), Ok(31));
    assert_eq!(clip_end_frame(10, 4800, 30), Ok(43));
    assert_eq!(clip_end_frame(0, -480, 30), Ok(30));
    assert!(clip_end_frame(u64::MAX, 0, 1).is_err());
}

/// Resolve a relative audio edit once. Persist the absolute clip.move arguments
/// in recipes so replay never depends on a selection or a second read.
pub fn sample_nudge_args(
    id: &str,
    start: u64,
    offset: i64,
    delta: i64,
) -> Result<serde_json::Value, String> {
    let origin = clip_start_samples(start, offset).map_err(|_| "sample origin")?;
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
    Ok(serde_json::json!({"clipId":id,"startFrame":frame,"offsetSamples":offset}))
}
