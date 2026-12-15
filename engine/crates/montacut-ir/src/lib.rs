//! Intermediate representation (IR) crate for Montacut.
//!
//! M0 (`U01`) bootstrap skeleton; full IR schema and rational time types are
//! scheduled for `U02`.

/// Returns the crate package version for bootstrap smoke verification.
pub fn crate_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_test() {
        assert_eq!(crate_version(), "0.1.0");
    }
}
