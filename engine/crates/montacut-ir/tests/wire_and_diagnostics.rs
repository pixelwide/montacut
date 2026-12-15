//! i64 wire encoding (TS-safe integers), the fixed diagnostic form and schema enums.

mod common;

use montacut_ir::canon::{canonical_text, to_value};
use montacut_ir::model::*;
use montacut_ir::synthetic::sample_diagnostics;
use montacut_ir::time::{RationalTime, Speed};
use serde_json::{Value, json};
use std::collections::BTreeSet;

fn rt(num: i64) -> Value {
    serde_json::to_value(RationalTime::new(num, 30, 1)).unwrap()
}

#[test]
fn i64_values_round_trip_without_loss() {
    const SAFE: i64 = 9_007_199_254_740_991;
    for (n, as_string) in [
        (0, false),
        (1, false),
        (-1, false),
        (SAFE, false),
        (-SAFE, false),
        (SAFE + 1, true),
        (-SAFE - 1, true),
        (9_007_199_254_740_993, true), // not representable as a double
        (i64::MAX, true),
        (i64::MIN, true),
        (i64::MIN + 1, true),
    ] {
        let j = rt(n);
        assert_eq!(j["num"].is_string(), as_string, "{n}: {j}");
        if as_string {
            assert_eq!(j["num"], n.to_string());
        } else {
            assert_eq!(j["num"].as_i64(), Some(n));
        }
        let back: RationalTime = serde_json::from_value(j).unwrap();
        assert_eq!(back.num, n);
        // Both spellings are accepted on input.
        let text = format!(r#"{{"num":"{n}","timebase":30,"rate_den":1}}"#);
        assert_eq!(serde_json::from_str::<RationalTime>(&text).unwrap().num, n);
    }
    // A JSON number beyond the safe range is still a valid i64 for the Rust reader.
    let t: RationalTime =
        serde_json::from_str(r#"{"num":9007199254740993,"timebase":30,"rate_den":1}"#).unwrap();
    assert_eq!(t.num, 9_007_199_254_740_993);
    // Canonical text of the boundary value keeps every digit.
    let c = canonical_text(&rt(i64::MAX)).unwrap();
    assert!(c.contains("\"9223372036854775807\""), "{c}");
}

#[test]
fn out_of_range_and_malformed_i64_are_rejected() {
    for bad in [
        r#""9223372036854775808""#,  // i64::MAX + 1
        r#""-9223372036854775809""#, // i64::MIN - 1
        r#"9223372036854775808"#,    // u64 above i64
        r#"18446744073709551616"#,   // above u64
        r#"1.5"#,
        r#"1e3"#,
        r#""12.0""#,
        r#""+5""#,
        r#""007""#,
        r#""-0""#,
        r#""""#,
        r#"" 5""#,
        r#""0x10""#,
        r#"null"#,
        r#"true"#,
    ] {
        let text = format!(r#"{{"num":{bad},"timebase":30,"rate_den":1}}"#);
        assert!(
            serde_json::from_str::<RationalTime>(&text).is_err(),
            "{bad} must be rejected"
        );
    }
    // timebase is an unsigned 32-bit value.
    for bad in ["-1", "4294967296", "1.5"] {
        let text = format!(r#"{{"num":1,"timebase":{bad},"rate_den":1}}"#);
        assert!(
            serde_json::from_str::<RationalTime>(&text).is_err(),
            "timebase {bad}"
        );
    }
    // Unknown members are errors (strict schema).
    assert!(
        serde_json::from_str::<RationalTime>(r#"{"num":1,"timebase":30,"rate_den":1,"x":1}"#)
            .is_err()
    );
    // rate_den is optional on input and defaults to 1, then it is always written.
    let t: RationalTime = serde_json::from_str(r#"{"num":3,"timebase":30}"#).unwrap();
    assert_eq!(t.rate_den, 1);
    assert_eq!(serde_json::to_value(t).unwrap()["rate_den"], 1);
    // Speed numerators use the same wire rule.
    let s = Speed {
        num: i64::MAX,
        den: 3,
    };
    let back: Speed = serde_json::from_value(serde_json::to_value(s).unwrap()).unwrap();
    assert_eq!(back, s);
}

#[test]
fn optional_i64_members_use_the_wire_form_and_null() {
    let d = ConflictDiagnostic {
        primary_code: ConflictCode::SyncDrift,
        secondary_codes: vec![],
        signed_drift_frames: Some(i64::MIN),
    };
    let j = serde_json::to_value(&d).unwrap();
    assert_eq!(j["signed_drift_frames"], i64::MIN.to_string());
    assert_eq!(serde_json::from_value::<ConflictDiagnostic>(j).unwrap(), d);
    let none = ConflictDiagnostic {
        signed_drift_frames: None,
        ..d.clone()
    };
    assert!(serde_json::to_value(&none).unwrap()["signed_drift_frames"].is_null());
    // Omitted equals null on input.
    let omitted: ConflictDiagnostic =
        serde_json::from_str(r#"{"primary_code":"CONFLICT_SYNC_DRIFT","secondary_codes":[]}"#)
            .unwrap();
    assert_eq!(omitted.signed_drift_frames, None);
}

#[test]
fn fixed_vocal_diagnostic_is_one_exact_form() {
    let text = r#"{"primary_code":"CONFLICT_LOCK_VIOLATION","secondary_codes":["CONFLICT_SYNC_DRIFT"],"signed_drift_frames":-1}"#;
    let d: ConflictDiagnostic = serde_json::from_str(text).unwrap();
    assert_eq!(d.primary_code, ConflictCode::LockViolation);
    assert_eq!(d.secondary_codes, vec![ConflictCode::SyncDrift]);
    assert_eq!(d.signed_drift_frames, Some(-1));
    // Serialized text is byte-identical to the fixed example, and so is the canonical text.
    assert_eq!(serde_json::to_string(&d).unwrap(), text);
    assert_eq!(canonical_text(&to_value(&d).unwrap()).unwrap(), text);
    // Exactly three keys on the external form.
    assert_eq!(to_value(&d).unwrap().as_object().unwrap().len(), 3);
    // +1 drift, and unknown members are rejected.
    let plus = text.replace(":-1", ":1");
    assert_eq!(
        serde_json::from_str::<ConflictDiagnostic>(&plus)
            .unwrap()
            .signed_drift_frames,
        Some(1)
    );
    assert!(
        serde_json::from_str::<ConflictDiagnostic>(&text.replace("}", ",\"extra\":1}")).is_err()
    );
    // The sample set starts with exactly this form.
    let first = &sample_diagnostics()[0];
    assert_eq!(serde_json::to_string(&first.diagnostic).unwrap(), text);
    // Round trip through the envelope keeps the diagnostic unchanged.
    let env: DiagnosticEnvelope =
        serde_json::from_value(serde_json::to_value(first).unwrap()).unwrap();
    assert_eq!(&env, first);
}

#[test]
fn thirteen_conflict_codes_have_a_sample_each() {
    let codes: BTreeSet<&str> = ConflictCode::ALL.iter().map(|c| c.as_str()).collect();
    assert_eq!(ConflictCode::ALL.len(), 13);
    assert_eq!(codes.len(), 13);
    assert!(codes.iter().all(|c| c.starts_with("CONFLICT_")));
    let samples = sample_diagnostics();
    let primary: BTreeSet<&str> = samples
        .iter()
        .map(|d| d.diagnostic.primary_code.as_str())
        .collect();
    assert_eq!(primary, codes, "every IR 5.3 code has a sample diagnostic");
    for c in ConflictCode::ALL {
        let t = serde_json::to_string(c).unwrap();
        assert_eq!(t, format!("\"{}\"", c.as_str()));
        assert_eq!(serde_json::from_str::<ConflictCode>(&t).unwrap(), *c);
    }
    assert!(serde_json::from_str::<ConflictCode>("\"CONFLICT_UNKNOWN\"").is_err());
    println!("CONFLICT_CODES covered=13/13");
}

#[test]
fn enums_reject_unknown_values_and_write_exact_text() {
    for (text, ok) in [
        ("\"active_valid\"", true),
        ("\"unusable_quarantined\"", true),
        ("\"reserve_unselected\"", true),
        ("\"reference_isolated\"", true),
        ("\"ACTIVE_VALID\"", false),
        ("\"active\"", false),
    ] {
        assert_eq!(
            serde_json::from_str::<PoolStatus>(text).is_ok(),
            ok,
            "{text}"
        );
    }
    for (text, ok) in [
        ("\"HARD_LOCK\"", true),
        ("\"AI_GUARD\"", true),
        ("\"SOFT\"", false),
    ] {
        assert_eq!(
            serde_json::from_str::<LockStrength>(text).is_ok(),
            ok,
            "{text}"
        );
    }
    for (text, ok) in [
        ("\"PINNED_FIXED_0F\"", true),
        ("\"SYNC_TEST_OR_NEW_PICK\"", true),
        ("\"PINNED\"", false),
    ] {
        assert_eq!(
            serde_json::from_str::<SyncPolicy>(text).is_ok(),
            ok,
            "{text}"
        );
    }
    assert_eq!(to_value(&LockCode::L05).unwrap(), json!("LOCK-05"));
    assert_eq!(LockCode::ALL.len(), 5);
}

#[test]
fn schema_version_is_the_test_schema() {
    assert_eq!(SCHEMA_VERSION, "montacut-ir/0.2.1");
}
