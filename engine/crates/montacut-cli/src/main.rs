//! Headless CLI entry point for Montacut (`montacut-cli`).

fn banner() -> String {
    format!(
        "montacut-cli {} (ir {})",
        env!("CARGO_PKG_VERSION"),
        montacut_core::ir_version()
    )
}

fn main() {
    println!("{}", banner());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_test() {
        assert_eq!(banner(), "montacut-cli 0.1.0 (ir 0.1.0)");
        assert_eq!(montacut_ir::crate_version(), "0.1.0");
    }
}
