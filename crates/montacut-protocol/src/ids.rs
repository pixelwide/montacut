use crate::*;
fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_digit() || matches!(b, b'a'..=b'f')
            }
        })
        && matches!(s.as_bytes()[19], b'8' | b'9' | b'a' | b'b')
}
string_type!(Uuid, uuid);
string_type!(UuidV7, |s: &str| uuid(s) && s.as_bytes()[14] == b'7');

impl UuidV7 {
    pub fn unix_ms(&self) -> u64 {
        u64::from_str_radix(&self.0[..13].replace('-', ""), 16).unwrap()
    }
    pub fn from_parts(ms: u64, random: [u8; 10]) -> Check<Self> {
        require(ms < 1 << 48)?;
        let mut b = [0u8; 16];
        b[..6].copy_from_slice(&ms.to_be_bytes()[2..]);
        b[6..].copy_from_slice(&random);
        b[6] = 0x70 | (b[6] & 15);
        b[8] = 0x80 | (b[8] & 63);
        let n = u128::from_be_bytes(b);
        Ok(Self(format!(
            "{:08x}-{:04x}-{:04x}-{:04x}-{:012x}",
            n >> 96,
            (n >> 80) as u16,
            (n >> 64) as u16,
            (n >> 48) as u16,
            n & 0xffffffffffff
        )))
    }
}
macro_rules! decimal {
    ($( $(#[$meta:meta])* $name:ident:$ty:ty),* $(,)?) => {$(
        $(#[$meta])*
        #[derive(Debug,Clone,Copy,PartialEq,Eq,PartialOrd,Ord,Hash,Serialize,Deserialize)]
        #[serde(try_from = "String",into = "String")]
        pub struct $name(pub $ty);

        impl TryFrom<String> for $name {
            type Error = &'static str;
            fn try_from(s:String)->Result<Self,Self::Error> {
                let value=s.parse::<$ty>().map_err(|_|"invalid integer")?;
                if value.to_string()!=s {return Err("noncanonical integer")}
                Ok(Self(value))
            }
        }
        impl From<$name> for String {
            fn from(v:$name)->String {v.0.to_string()}
        }
    )*};
}
decimal!(
    /// Monotonic edit commit number per session generation. Each effective edit,
    /// undo or redo increments once. Saves, job acceptance, rejection and review
    /// do not increment it. Independent of the core history cursor.
    Revision: u64,
    Sequence: u64,
    Generation: u64,
    Unsigned: u64,
    Signed: i64,
);
impl std::fmt::Debug for Uuid {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        self.0.fmt(f)
    }
}
impl std::fmt::Debug for UuidV7 {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        self.0.fmt(f)
    }
}
