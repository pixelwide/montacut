use std::process::Command;

#[test]
fn p0_requires_all_inputs_without_opening_a_window() {
    let output = Command::new(env!("CARGO_BIN_EXE_montacut"))
        .arg("--p0-check")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["ok"], false);
    assert!(
        report["error"]
            .as_str()
            .unwrap()
            .starts_with("usage: --p0-check")
    );
}

#[test]
fn smoke_validates_all_language_tables_without_engine_or_window() {
    let output = Command::new(env!("CARGO_BIN_EXE_montacut"))
        .arg("--smoke-test")
        .output()
        .unwrap();
    assert!(output.status.success());
    let text = String::from_utf8(output.stdout).unwrap();
    for language in ["KO", "EN", "JA"] {
        let line = text
            .lines()
            .find(|s| s.starts_with(&format!("{language} ")))
            .unwrap();
        assert_eq!(line.split(" / ").count(), 42);
    }
}
