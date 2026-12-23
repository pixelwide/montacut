//! Exact rational time (IR 0.2.1 §4.2 "시간").
//!
//! `RationalTime` is `num * rate_den / timebase` seconds. All intermediate math
//! uses checked `i128`; a result that does not fit or is not exactly
//! representable is an error. Nothing is rounded implicitly.

use crate::wire;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TimeError {
    ZeroDenominator,
    Overflow,
    NotRepresentable,
    EmptyRange,
    ReversedRange,
    BadDecimal,
}

impl fmt::Display for TimeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            TimeError::ZeroDenominator => "zero denominator",
            TimeError::Overflow => "arithmetic overflow",
            TimeError::NotRepresentable => "value is not exactly representable",
            TimeError::EmptyRange => "range has zero length",
            TimeError::ReversedRange => "range end precedes start",
            TimeError::BadDecimal => "malformed decimal",
        };
        f.write_str(s)
    }
}

impl std::error::Error for TimeError {}

pub type TimeResult<T> = Result<T, TimeError>;

fn gcd(mut a: i128, mut b: i128) -> i128 {
    a = a.abs();
    b = b.abs();
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

/// Exact rational number with a positive denominator, always reduced.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ratio {
    pub n: i128,
    pub d: i128,
}

impl Ratio {
    pub fn new(n: i128, d: i128) -> TimeResult<Ratio> {
        if d == 0 {
            return Err(TimeError::ZeroDenominator);
        }
        let (mut n, mut d) = (n, d);
        if d < 0 {
            n = n.checked_neg().ok_or(TimeError::Overflow)?;
            d = d.checked_neg().ok_or(TimeError::Overflow)?;
        }
        let g = gcd(n, d).max(1);
        Ok(Ratio { n: n / g, d: d / g })
    }

    pub fn int(n: i128) -> Ratio {
        Ratio { n, d: 1 }
    }

    pub fn add(self, o: Ratio) -> TimeResult<Ratio> {
        let n = self
            .n
            .checked_mul(o.d)
            .and_then(|a| o.n.checked_mul(self.d).and_then(|b| a.checked_add(b)))
            .ok_or(TimeError::Overflow)?;
        let d = self.d.checked_mul(o.d).ok_or(TimeError::Overflow)?;
        Ratio::new(n, d)
    }

    pub fn sub(self, o: Ratio) -> TimeResult<Ratio> {
        self.add(Ratio {
            n: o.n.checked_neg().ok_or(TimeError::Overflow)?,
            d: o.d,
        })
    }

    pub fn mul(self, o: Ratio) -> TimeResult<Ratio> {
        let n = self.n.checked_mul(o.n).ok_or(TimeError::Overflow)?;
        let d = self.d.checked_mul(o.d).ok_or(TimeError::Overflow)?;
        Ratio::new(n, d)
    }

    pub fn div(self, o: Ratio) -> TimeResult<Ratio> {
        if o.n == 0 {
            return Err(TimeError::ZeroDenominator);
        }
        self.mul(Ratio { n: o.d, d: o.n }.normalized()?)
    }

    fn normalized(self) -> TimeResult<Ratio> {
        Ratio::new(self.n, self.d)
    }

    pub fn cmp_exact(self, o: Ratio) -> TimeResult<Ordering> {
        let a = self.n.checked_mul(o.d).ok_or(TimeError::Overflow)?;
        let b = o.n.checked_mul(self.d).ok_or(TimeError::Overflow)?;
        Ok(a.cmp(&b))
    }

    pub fn is_integer(self) -> bool {
        self.d == 1
    }

    /// Exact integer value or `NotRepresentable`.
    pub fn to_i64(self) -> TimeResult<i64> {
        if self.d != 1 {
            return Err(TimeError::NotRepresentable);
        }
        i64::try_from(self.n).map_err(|_| TimeError::Overflow)
    }

    /// Parse a plain decimal such as `37.71` or `-0.5` exactly.
    pub fn parse_decimal(s: &str) -> TimeResult<Ratio> {
        let (neg, body) = match s.strip_prefix('-') {
            Some(b) => (true, b),
            None => (false, s),
        };
        let (int_part, frac_part) = body.split_once('.').unwrap_or((body, ""));
        if int_part.is_empty()
            || (body.contains('.') && frac_part.is_empty())
            || !int_part.bytes().all(|b| b.is_ascii_digit())
            || !frac_part.bytes().all(|b| b.is_ascii_digit())
            || frac_part.len() > 18
        {
            return Err(TimeError::BadDecimal);
        }
        let scale = 10i128.pow(frac_part.len() as u32);
        let int_v: i128 = int_part.parse().map_err(|_| TimeError::BadDecimal)?;
        let frac_v: i128 = if frac_part.is_empty() {
            0
        } else {
            frac_part.parse().map_err(|_| TimeError::BadDecimal)?
        };
        let n = int_v
            .checked_mul(scale)
            .and_then(|v| v.checked_add(frac_v))
            .ok_or(TimeError::Overflow)?;
        Ratio::new(if neg { -n } else { n }, scale)
    }
}

/// Rational speed multiplier. `1/1` is normal speed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Speed {
    #[serde(with = "wire")]
    pub num: i64,
    pub den: u32,
}

impl Speed {
    pub const ONE: Speed = Speed { num: 1, den: 1 };
    pub fn is_one(&self) -> bool {
        self.num == 1 && self.den == 1
    }
    pub fn ratio(&self) -> TimeResult<Ratio> {
        Ratio::new(self.num as i128, self.den as i128)
    }
}

/// Reduced fraction on the wire (rounding residuals).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Fraction {
    #[serde(with = "wire")]
    pub num: i64,
    pub den: u32,
}

impl Fraction {
    pub fn from_ratio(r: Ratio) -> TimeResult<Fraction> {
        Ok(Fraction {
            num: i64::try_from(r.n).map_err(|_| TimeError::Overflow)?,
            den: u32::try_from(r.d).map_err(|_| TimeError::Overflow)?,
        })
    }
}

fn default_rate_den() -> u32 {
    1
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RationalTime {
    #[serde(with = "wire")]
    pub num: i64,
    pub timebase: u32,
    #[serde(default = "default_rate_den")]
    pub rate_den: u32,
}

impl RationalTime {
    pub const fn new(num: i64, timebase: u32, rate_den: u32) -> RationalTime {
        RationalTime {
            num,
            timebase,
            rate_den,
        }
    }

    /// Frame count at an integer frame rate (`rate_den == 1`).
    pub const fn frames(num: i64, fps: u32) -> RationalTime {
        RationalTime {
            num,
            timebase: fps,
            rate_den: 1,
        }
    }

    /// Value in seconds as an exact ratio.
    pub fn seconds(&self) -> TimeResult<Ratio> {
        if self.timebase == 0 || self.rate_den == 0 {
            return Err(TimeError::ZeroDenominator);
        }
        let n = (self.num as i128)
            .checked_mul(self.rate_den as i128)
            .ok_or(TimeError::Overflow)?;
        Ratio::new(n, self.timebase as i128)
    }

    pub fn cmp_time(&self, o: &RationalTime) -> TimeResult<Ordering> {
        self.seconds()?.cmp_exact(o.seconds()?)
    }

    /// Express `s` seconds in this value's units.
    fn from_seconds_in(s: Ratio, timebase: u32, rate_den: u32) -> TimeResult<RationalTime> {
        let scaled = s.mul(Ratio::new(timebase as i128, rate_den as i128)?)?;
        Ok(RationalTime {
            num: scaled.to_i64()?,
            timebase,
            rate_den,
        })
    }

    /// Exact result in the units of `self`, else in the units of `o`.
    fn combine(&self, o: &RationalTime, s: Ratio) -> TimeResult<RationalTime> {
        match Self::from_seconds_in(s, self.timebase, self.rate_den) {
            Ok(v) => Ok(v),
            Err(TimeError::NotRepresentable) => Self::from_seconds_in(s, o.timebase, o.rate_den),
            Err(e) => Err(e),
        }
    }

    pub fn add(&self, o: &RationalTime) -> TimeResult<RationalTime> {
        if self.timebase == o.timebase && self.rate_den == o.rate_den {
            let num = self.num.checked_add(o.num).ok_or(TimeError::Overflow)?;
            if self.timebase == 0 || self.rate_den == 0 {
                return Err(TimeError::ZeroDenominator);
            }
            return Ok(RationalTime { num, ..*self });
        }
        self.combine(o, self.seconds()?.add(o.seconds()?)?)
    }

    pub fn sub(&self, o: &RationalTime) -> TimeResult<RationalTime> {
        if self.timebase == o.timebase && self.rate_den == o.rate_den {
            let num = self.num.checked_sub(o.num).ok_or(TimeError::Overflow)?;
            if self.timebase == 0 || self.rate_den == 0 {
                return Err(TimeError::ZeroDenominator);
            }
            return Ok(RationalTime { num, ..*self });
        }
        self.combine(o, self.seconds()?.sub(o.seconds()?)?)
    }

    /// Multiply by a rational speed. Not representable results are errors.
    pub fn scale(&self, speed: Speed) -> TimeResult<RationalTime> {
        let s = self.seconds()?.mul(speed.ratio()?)?;
        Self::from_seconds_in(s, self.timebase, self.rate_den)
    }

    /// Exact sample position at `rate` Hz measured from time zero (`origin` once).
    pub fn samples(&self, rate: u32) -> TimeResult<Ratio> {
        self.seconds()?.mul(Ratio::int(rate as i128))
    }

    /// Exact integer sample position; fractional positions are an error.
    pub fn samples_exact(&self, rate: u32) -> TimeResult<i64> {
        self.samples(rate)?.to_i64()
    }

    /// Nearest integer sample position at `rate` Hz, halves rounded up.
    /// Fractional-fps timelines (for example 30000/1001) can land between
    /// sample boundaries; render/verify both use this same deterministic rule.
    pub fn samples_rounded(&self, rate: u32) -> TimeResult<i64> {
        let scaled = self.samples(rate)?;
        let q = scaled.n.div_euclid(scaled.d);
        let r = scaled.n.rem_euclid(scaled.d);
        let rounded = if r.saturating_mul(2) >= scaled.d {
            q.checked_add(1).ok_or(TimeError::Overflow)?
        } else {
            q
        };
        i64::try_from(rounded).map_err(|_| TimeError::Overflow)
    }

    /// Exact frame index on a `fps_num/fps_den` grid.
    pub fn frame_index(&self, fps_num: u32, fps_den: u32) -> TimeResult<i64> {
        if fps_den == 0 {
            return Err(TimeError::ZeroDenominator);
        }
        self.seconds()?
            .mul(Ratio::new(fps_num as i128, fps_den as i128)?)?
            .to_i64()
    }

    /// Nearest frame index on a `fps_num/fps_den` grid, halves rounded up.
    /// Matches FFmpeg `fps=...:round=near` output frame counts/mapping.
    pub fn frame_index_rounded(&self, fps_num: u32, fps_den: u32) -> TimeResult<i64> {
        if fps_den == 0 {
            return Err(TimeError::ZeroDenominator);
        }
        let scaled = self
            .seconds()?
            .mul(Ratio::new(fps_num as i128, fps_den as i128)?)?;
        let q = scaled.n.div_euclid(scaled.d);
        let r = scaled.n.rem_euclid(scaled.d);
        let rounded = if r.saturating_mul(2) >= scaled.d {
            q.checked_add(1).ok_or(TimeError::Overflow)?
        } else {
            q
        };
        i64::try_from(rounded).map_err(|_| TimeError::Overflow)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TimeRange {
    pub start: RationalTime,
    pub end: RationalTime,
}

impl TimeRange {
    /// Checked constructor: positive length required.
    pub fn new(start: RationalTime, end: RationalTime) -> TimeResult<TimeRange> {
        let r = TimeRange { start, end };
        r.check()?;
        Ok(r)
    }

    pub fn check(&self) -> TimeResult<()> {
        match self.start.cmp_time(&self.end)? {
            Ordering::Less => Ok(()),
            Ordering::Equal => Err(TimeError::EmptyRange),
            Ordering::Greater => Err(TimeError::ReversedRange),
        }
    }

    pub fn duration(&self) -> TimeResult<RationalTime> {
        self.end.sub(&self.start)
    }

    /// Half-open containment of a point.
    pub fn contains(&self, t: &RationalTime) -> TimeResult<bool> {
        Ok(
            self.start.cmp_time(t)? != Ordering::Greater
                && t.cmp_time(&self.end)? == Ordering::Less,
        )
    }

    pub fn contains_range(&self, o: &TimeRange) -> TimeResult<bool> {
        Ok(self.start.cmp_time(&o.start)? != Ordering::Greater
            && o.end.cmp_time(&self.end)? != Ordering::Greater)
    }

    /// True when the ranges touch without sharing a frame.
    pub fn adjacent(&self, o: &TimeRange) -> TimeResult<bool> {
        Ok(self.end.cmp_time(&o.start)? == Ordering::Equal
            || o.end.cmp_time(&self.start)? == Ordering::Equal)
    }

    pub fn intersect(&self, o: &TimeRange) -> TimeResult<Option<TimeRange>> {
        let start = if self.start.cmp_time(&o.start)? == Ordering::Less {
            o.start
        } else {
            self.start
        };
        let end = if self.end.cmp_time(&o.end)? == Ordering::Greater {
            o.end
        } else {
            self.end
        };
        if start.cmp_time(&end)? == Ordering::Less {
            Ok(Some(TimeRange { start, end }))
        } else {
            Ok(None)
        }
    }

    pub fn overlaps(&self, o: &TimeRange) -> TimeResult<bool> {
        Ok(self.intersect(o)?.is_some())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Fps {
    pub num: u32,
    pub den: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PtsConversionMode {
    OriginOnceRational,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Residual {
    pub frames: Fraction,
    pub audio_samples: Fraction,
}

/// Source-origin binding for a partial range edited as local `[0, n)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OriginBinding {
    pub source_video_origin: RationalTime,
    #[serde(with = "wire")]
    pub source_audio_origin_sample: i64,
    /// Original PTS that corresponds to local time zero.
    pub source_pts_origin: RationalTime,
    #[serde(default)]
    pub legacy_display_start_sec: Option<String>,
    #[serde(default)]
    pub rounding_residual_vs_legacy: Option<Residual>,
    pub pts_conversion_mode: PtsConversionMode,
}

impl OriginBinding {
    /// Derive the binding; the audio origin must be an exact integer sample.
    pub fn derive(
        video_origin: RationalTime,
        audio_rate: u32,
        fps: Fps,
        legacy_display_start_sec: Option<&str>,
    ) -> TimeResult<OriginBinding> {
        let audio_origin = video_origin.samples(audio_rate)?;
        let residual = match legacy_display_start_sec {
            None => None,
            Some(txt) => {
                let legacy = Ratio::parse_decimal(txt)?;
                let actual_s = video_origin.seconds()?;
                let frames = actual_s
                    .sub(legacy)?
                    .mul(Ratio::new(fps.num as i128, fps.den as i128)?)?;
                let samples = audio_origin.sub(legacy.mul(Ratio::int(audio_rate as i128))?)?;
                Some(Residual {
                    frames: Fraction::from_ratio(frames)?,
                    audio_samples: Fraction::from_ratio(samples)?,
                })
            }
        };
        Ok(OriginBinding {
            source_video_origin: video_origin,
            source_audio_origin_sample: audio_origin.to_i64()?,
            source_pts_origin: video_origin,
            legacy_display_start_sec: legacy_display_start_sec.map(str::to_string),
            rounding_residual_vs_legacy: residual,
            pts_conversion_mode: PtsConversionMode::OriginOnceRational,
        })
    }

    /// Source time of a local time. The origin is applied once, never accumulated.
    pub fn local_to_source(&self, local: &RationalTime) -> TimeResult<RationalTime> {
        self.source_video_origin.add(local)
    }

    /// Source sample index of a local time at `rate` Hz.
    pub fn local_to_source_sample(&self, local: &RationalTime, rate: u32) -> TimeResult<i64> {
        self.source_audio_origin_sample
            .checked_add(local.samples_exact(rate)?)
            .ok_or(TimeError::Overflow)
    }
}

#[cfg(test)]
mod rounded_frame_index_tests {
    use super::*;

    #[test]
    fn rounded_frame_index_matches_ffmpeg_round_near() {
        // 150f @24 -> 30fps: 187.5 rounds up to 188 (FFmpeg output count).
        let d = RationalTime::new(150, 24, 1);
        assert_eq!(d.frame_index_rounded(30, 1).unwrap(), 188);
        // 150f @24 -> 25fps: 156.25 -> 156; -> 60fps exact 375.
        assert_eq!(d.frame_index_rounded(25, 1).unwrap(), 156);
        assert_eq!(d.frame_index_rounded(60, 1).unwrap(), 375);
        // 151f @30 -> 24fps: 120.8 -> 121; 149f @24 -> 30fps: 186.25 -> 186.
        assert_eq!(RationalTime::new(151, 30, 1).frame_index_rounded(24, 1).unwrap(), 121);
        assert_eq!(RationalTime::new(149, 24, 1).frame_index_rounded(30, 1).unwrap(), 186);
        // Cut boundary frame 138 @24 mapped to 30fps = 172.5 -> 173.
        assert_eq!(RationalTime::new(138, 24, 1).frame_index_rounded(30, 1).unwrap(), 173);
        // Identity grid stays exact.
        assert_eq!(RationalTime::new(150, 24, 1).frame_index_rounded(24, 1).unwrap(), 150);
    }
}
