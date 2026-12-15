//! Headless benchmark harness for Montacut (`montacut-bench`).

fn summary() -> String {
    format!(
        "montacut-bench {} (ir {})",
        env!("CARGO_PKG_VERSION"),
        montacut_core::ir_version()
    )
}

fn main() {
    println!("{}", summary());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_test() {
        assert_eq!(summary(), "montacut-bench 0.1.0 (ir 0.1.0)");
        assert_eq!(montacut_ir::crate_version(), "0.1.0");
    }
}
