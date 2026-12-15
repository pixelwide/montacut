//! Time arithmetic and the hand-written time vectors
//! (`fixtures/synthetic/expected/time_vectors.json`). Not real-work results.

mod common;

use common::expected;
use montacut_ir::time::*;

fn t(num: i64, tb: u32, rd: u32) -> RationalTime {
    RationalTime::new(num, tb, rd)
}

fn r(n: i128, d: i128) -> Ratio {
    Ratio::new(n, d).unwrap()
}

#[test]
fn samples_per_frame_at_24_25_30_fps() {
    let e = expected("time_vectors.json");
    let mut n = 0;
    for (fps, want) in e["samples_per_frame"].as_object().unwrap() {
        let fps: u32 = fps.parse().unwrap();
        let one = RationalTime::frames(1, fps);
        assert_eq!(
            one.samples_exact(48_000).unwrap(),
            want.as_i64().unwrap(),
            "{fps} fps"
        );
        assert_eq!(
            RationalTime::frames(fps as i64, fps)
                .samples_exact(48_000)
                .unwrap(),
            48_000
        );
        n += 1;
    }
    assert_eq!(n, 3);
}

#[test]
fn ntsc_frame_is_an_exact_fraction_of_samples() {
    let e = expected("time_vectors.json");
    let one = t(1, 30_000, 1001).samples(48_000).unwrap();
    let want1 = &e["ntsc"]["one_frame_samples"];
    assert_eq!(
        (one.n, one.d),
        (
            want1[0].as_i64().unwrap() as i128,
            want1[1].as_i64().unwrap() as i128
        )
    );
    // One NTSC frame is not a whole number of samples: no silent rounding.
    assert_eq!(
        t(1, 30_000, 1001).samples_exact(48_000),
        Err(TimeError::NotRepresentable)
    );
    let five = t(5, 30_000, 1001).samples(48_000).unwrap();
    let want5 = &e["ntsc"]["five_frame_samples"];
    assert_eq!(
        (five.n, five.d),
        (
            want5[0].as_i64().unwrap() as i128,
            want5[1].as_i64().unwrap() as i128
        )
    );
    assert_eq!(t(5, 30_000, 1001).samples_exact(48_000), Ok(8008));
    // Accumulating the rounded one-frame length drifts: that is what the contract forbids.
    let rounded = (8008f64 / 5.0).round() as i64;
    assert_ne!(rounded * 5, 8008);
}

#[test]
fn local_range_maps_to_source_with_the_origin_applied_once() {
    let e = expected("time_vectors.json");
    let lo = &e["local_origin"];
    let fps = lo["fps"].as_u64().unwrap() as u32;
    let origin = RationalTime::frames(lo["origin_frame"].as_i64().unwrap(), fps);
    let b = OriginBinding::derive(
        origin,
        48_000,
        Fps { num: fps, den: 1 },
        lo["legacy_display_sec"].as_str(),
    )
    .unwrap();

    let local = TimeRange::new(
        RationalTime::frames(lo["local_frames"][0].as_i64().unwrap(), fps),
        RationalTime::frames(lo["local_frames"][1].as_i64().unwrap(), fps),
    )
    .unwrap();
    let src_start = b.local_to_source(&local.start).unwrap();
    let src_end = b.local_to_source(&local.end).unwrap();
    assert_eq!(
        src_start,
        RationalTime::frames(lo["source_frames"][0].as_i64().unwrap(), fps)
    );
    assert_eq!(
        src_end,
        RationalTime::frames(lo["source_frames"][1].as_i64().unwrap(), fps)
    );
    let s0 = b.local_to_source_sample(&local.start, 48_000).unwrap();
    let s1 = b.local_to_source_sample(&local.end, 48_000).unwrap();
    assert_eq!(
        [s0, s1],
        [
            lo["audio_samples"][0].as_i64().unwrap(),
            lo["audio_samples"][1].as_i64().unwrap()
        ]
    );
    assert_eq!(b.source_audio_origin_sample, s0);

    // Origin residual is zero: the origin lies exactly on a sample.
    assert_eq!(origin.samples(48_000).unwrap().d, 1);
    assert_eq!(lo["residual_samples"], 0);
    // Legacy display 37.71 s differs by -80 samples (and by -80/2000 of a frame).
    let res = b.rounding_residual_vs_legacy.clone().unwrap();
    assert_eq!(
        res.audio_samples,
        Fraction {
            num: lo["legacy_diff_samples"].as_i64().unwrap(),
            den: 1
        }
    );
    assert_eq!(res.frames, Fraction { num: -1, den: 25 });
    assert_eq!(b.legacy_display_start_sec.as_deref(), Some("37.71"));
    assert_eq!(b.pts_conversion_mode, PtsConversionMode::OriginOnceRational);

    // Every local frame converts from the origin directly; nothing is accumulated.
    for i in 0..720 {
        let lf = RationalTime::frames(i, fps);
        assert_eq!(
            b.local_to_source(&lf).unwrap(),
            RationalTime::frames(905 + i, fps)
        );
        assert_eq!(
            b.local_to_source_sample(&lf, 48_000).unwrap(),
            (905 + i) * 2000
        );
    }
}

#[test]
fn origin_that_is_not_a_whole_sample_is_rejected() {
    let origin = t(1, 30_000, 1001);
    let r = OriginBinding::derive(
        origin,
        48_000,
        Fps {
            num: 30_000,
            den: 1001,
        },
        None,
    );
    assert_eq!(r.unwrap_err(), TimeError::NotRepresentable);
}

#[test]
fn compare_add_sub_scale_across_timebases() {
    use std::cmp::Ordering::*;
    assert_eq!(t(15, 30, 1).cmp_time(&t(12, 24, 1)), Ok(Equal));
    assert_eq!(t(1, 30, 1).cmp_time(&t(1, 24, 1)), Ok(Less));
    assert_eq!(t(30, 30_000, 1001).cmp_time(&t(1001, 1000, 1)), Ok(Equal)); // 1.001 s
    assert_eq!(t(29, 30, 1).cmp_time(&t(30, 30_000, 1001)), Ok(Less));

    assert_eq!(t(20, 30, 1).add(&t(10, 30, 1)), Ok(t(30, 30, 1)));
    assert_eq!(t(20, 30, 1).sub(&t(25, 30, 1)), Ok(t(-5, 30, 1)));
    // Sums are exact in one operand unit or an error, never rounded.
    assert_eq!(t(15, 30, 1).add(&t(8, 24, 1)), Ok(t(25, 30, 1)));
    // Not on the left unit grid but on the right one: the result is in the right unit.
    assert_eq!(t(15, 30, 1).add(&t(1, 24, 1)), Ok(t(13, 24, 1)));
    assert_eq!(t(15, 30, 1).add(&t(12, 24, 1)), Ok(t(30, 30, 1)));
    assert_eq!(
        t(1, 30, 1).add(&t(1, 24, 1)),
        Err(TimeError::NotRepresentable)
    );

    let s32 = Speed { num: 3, den: 2 };
    assert_eq!(t(20, 30, 1).scale(s32), Ok(t(30, 30, 1)));
    assert_eq!(t(1, 30, 1).scale(s32), Err(TimeError::NotRepresentable));
    assert_eq!(t(20, 30, 1).scale(Speed::ONE), Ok(t(20, 30, 1)));
    assert_eq!(
        t(20, 30, 1).scale(Speed { num: 1, den: 2 }),
        Ok(t(10, 30, 1))
    );
    assert_eq!(
        t(7, 30, 1).scale(Speed { num: 1, den: 2 }),
        Err(TimeError::NotRepresentable)
    );
}

#[test]
fn range_contains_adjacent_intersect() {
    let a = TimeRange::new(t(0, 30, 1), t(10, 30, 1)).unwrap();
    let b = TimeRange::new(t(10, 30, 1), t(20, 30, 1)).unwrap();
    let c = TimeRange::new(t(5, 30, 1), t(15, 30, 1)).unwrap();
    assert_eq!(a.contains(&t(0, 30, 1)), Ok(true));
    assert_eq!(a.contains(&t(9, 30, 1)), Ok(true));
    assert_eq!(a.contains(&t(10, 30, 1)), Ok(false)); // half-open
    assert_eq!(a.contains(&t(-1, 30, 1)), Ok(false));
    assert_eq!(
        a.contains_range(&TimeRange::new(t(2, 30, 1), t(10, 30, 1)).unwrap()),
        Ok(true)
    );
    assert_eq!(a.contains_range(&c), Ok(false));
    assert_eq!(a.adjacent(&b), Ok(true));
    assert_eq!(b.adjacent(&a), Ok(true));
    assert_eq!(a.adjacent(&c), Ok(false));
    assert_eq!(a.overlaps(&b), Ok(false));
    assert_eq!(a.intersect(&b), Ok(None));
    assert_eq!(
        a.intersect(&c),
        Ok(Some(TimeRange::new(t(5, 30, 1), t(10, 30, 1)).unwrap()))
    );
    // Mixed timebases: [0, 10/30) vs [6/24, 12/24) -> [6/24, 10/30) = [0.25, 0.3333)
    let d = TimeRange::new(t(6, 24, 1), t(12, 24, 1)).unwrap();
    let i = a.intersect(&d).unwrap().unwrap();
    assert_eq!(i.start, t(6, 24, 1));
    assert_eq!(i.end, t(10, 30, 1));
    assert_eq!(a.duration(), Ok(t(10, 30, 1)));
}

#[test]
fn ranges_must_have_positive_length() {
    assert_eq!(
        TimeRange::new(t(5, 30, 1), t(5, 30, 1)),
        Err(TimeError::EmptyRange)
    );
    assert_eq!(
        TimeRange::new(t(6, 30, 1), t(5, 30, 1)),
        Err(TimeError::ReversedRange)
    );
    // Equal in different units is still empty; one unit less is reversed.
    assert_eq!(
        TimeRange::new(t(5, 30, 1), t(4, 24, 1)),
        Err(TimeError::EmptyRange)
    );
    assert_eq!(
        TimeRange::new(t(5, 30, 1), t(3, 24, 1)),
        Err(TimeError::ReversedRange)
    );
    assert_eq!(
        TimeRange::new(t(5, 30, 1), t(5, 30, 1)).unwrap_err(),
        TimeError::EmptyRange
    );
}

#[test]
fn zero_denominators_and_overflow_are_errors() {
    assert_eq!(t(1, 0, 1).seconds(), Err(TimeError::ZeroDenominator));
    assert_eq!(t(1, 30, 0).seconds(), Err(TimeError::ZeroDenominator));
    assert_eq!(
        t(1, 0, 1).cmp_time(&t(1, 30, 1)),
        Err(TimeError::ZeroDenominator)
    );
    assert_eq!(Ratio::new(1, 0), Err(TimeError::ZeroDenominator));
    assert_eq!(r(1, 2).div(r(0, 1)), Err(TimeError::ZeroDenominator));
    assert_eq!(
        t(1, 30, 1).frame_index(30, 0),
        Err(TimeError::ZeroDenominator)
    );
    assert_eq!(
        Speed { num: 1, den: 0 }.ratio(),
        Err(TimeError::ZeroDenominator)
    );

    // i64 range.
    assert_eq!(
        t(i64::MAX, 30, 1).add(&t(1, 30, 1)),
        Err(TimeError::Overflow)
    );
    assert_eq!(
        t(i64::MIN, 30, 1).sub(&t(1, 30, 1)),
        Err(TimeError::Overflow)
    );
    assert_eq!(
        t(i64::MAX, 30, 1).scale(Speed { num: 2, den: 1 }),
        Err(TimeError::Overflow)
    );
    assert_eq!(
        t(i64::MAX, 1, 1).samples_exact(u32::MAX),
        Err(TimeError::Overflow)
    );
    // i128 range.
    assert_eq!(
        Ratio::int(i128::MAX).mul(Ratio::int(2)),
        Err(TimeError::Overflow)
    );
    assert_eq!(
        Ratio::int(i128::MAX).add(Ratio::int(1)),
        Err(TimeError::Overflow)
    );
    assert_eq!(
        Ratio::int(i128::MIN).sub(Ratio::int(1)),
        Err(TimeError::Overflow)
    );
    // Largest values that still fit are exact.
    assert_eq!(t(i64::MAX, 1, 1).seconds().unwrap().n, i64::MAX as i128);
    assert_eq!(t(i64::MIN, 1, 1).seconds().unwrap().n, i64::MIN as i128);
}

#[test]
fn decimal_parse_is_exact() {
    assert_eq!(Ratio::parse_decimal("37.71"), Ok(r(3771, 100)));
    assert_eq!(Ratio::parse_decimal("-0.5"), Ok(r(-1, 2)));
    assert_eq!(Ratio::parse_decimal("12"), Ok(r(12, 1)));
    for bad in [
        "",
        ".5",
        "1.",
        "1.2.3",
        "abc",
        "1e3",
        "--1",
        "1.0000000000000000001",
    ] {
        assert!(Ratio::parse_decimal(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn frame_and_sample_grids_are_exact() {
    assert_eq!(t(90, 30, 1).frame_index(30, 1), Ok(90));
    assert_eq!(t(3, 1, 1).frame_index(30, 1), Ok(90));
    assert_eq!(
        t(1, 25, 1).frame_index(30, 1),
        Err(TimeError::NotRepresentable)
    ); // 1.2 frames
    assert_eq!(t(1001, 30_000, 1).frame_index(30_000, 1001), Ok(1));
}
