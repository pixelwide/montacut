use crate::*;
use serde::de::{DeserializeOwned, Error, MapAccess, SeqAccess, Visitor};
use std::fmt;
/// Scan structural tokens outside strings before serde can round large integers.
fn scan(bytes: &[u8]) -> Check {
    let mut depth = 0usize;
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'"' => {
                i += 1;
                while i < bytes.len() && bytes[i] != b'"' {
                    if bytes[i] == b'\\' {
                        i += 1
                    }
                    i += 1
                }
            }
            b'{' | b'[' => {
                depth += 1;
                require(depth <= MAX_DEPTH)?
            }
            b'}' | b']' => depth = depth.checked_sub(1).ok_or(ErrorCode::InvalidArgument)?,
            b'-' | b'0'..=b'9' => {
                let start = i;
                while i < bytes.len()
                    && matches!(bytes[i], b'0'..=b'9' | b'-' | b'+' | b'.' | b'e' | b'E')
                {
                    i += 1
                }
                let n = std::str::from_utf8(&bytes[start..i])
                    .map_err(|_| ErrorCode::InvalidArgument)?;
                if !n.contains(['.', 'e', 'E']) {
                    require(n.parse::<u64>().is_ok() || n.parse::<i64>().is_ok())?
                }
                continue;
            }
            _ => {}
        }
        i += 1;
    }
    require(depth == 0)
}
struct Unique;
impl<'de> Deserialize<'de> for Unique {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        d.deserialize_any(Self)
    }
}
impl<'de> Visitor<'de> for Unique {
    type Value = Self;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("JSON")
    }
    fn visit_map<M: MapAccess<'de>>(self, mut m: M) -> Result<Self, M::Error> {
        let mut seen = std::collections::HashSet::new();
        while let Some(key) = m.next_key::<String>()? {
            if !seen.insert(key) {
                return Err(M::Error::custom("duplicate"));
            }
            m.next_value::<Unique>()?;
        }
        Ok(self)
    }
    fn visit_seq<S: SeqAccess<'de>>(self, mut a: S) -> Result<Self, S::Error> {
        while a.next_element::<Unique>()?.is_some() {}
        Ok(self)
    }
    fn visit_unit<E>(self) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_bool<E>(self, _: bool) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_str<E>(self, _: &str) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_i64<E>(self, _: i64) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_u64<E>(self, _: u64) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_f64<E>(self, _: f64) -> Result<Self, E> {
        Ok(self)
    }
}
/// Strict wire entry point. The message length is checked by the channel first.
/// Avoid raw serde_json entry points for untrusted messages.

pub fn decode<T: DeserializeOwned>(bytes: &[u8]) -> Check<T> {
    require(bytes.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'{'))?;
    scan(bytes)?;
    serde_json::from_slice::<Unique>(bytes).map_err(|_| ErrorCode::InvalidArgument)?;
    serde_json::from_slice(bytes).map_err(|_| ErrorCode::InvalidArgument)
}

pub fn canonical<T: Serialize + ?Sized>(v: &T) -> Check<Vec<u8>> {
    fn normalize(v: &mut Value) -> Check {
        match v {
            Value::Object(o) => {
                o.sort_keys();
                for x in o.values_mut() {
                    normalize(x)?
                }
            }
            Value::Array(a) => {
                for x in a {
                    normalize(x)?
                }
            }
            Value::Number(n) if n.is_f64() => {
                let f = n.as_f64().unwrap();
                if f.fract() == 0.0 {
                    require(f.abs() <= 9007199254740991.)?;
                    *v = Value::from(f as i64)
                }
            }
            _ => {}
        }
        Ok(())
    }
    let mut value = serde_json::to_value(v).map_err(|_| ErrorCode::InvalidArgument)?;
    normalize(&mut value)?;
    serde_json::to_vec(&value).map_err(|_| ErrorCode::InvalidArgument)
}

pub fn digest<T: Serialize + ?Sized>(v: &T) -> Check<String> {
    Ok(sha256(&canonical(v)?))
}

/// SHA-256 (FIPS 180-4), encoded as lowercase hexadecimal.

pub fn sha256(input: &[u8]) -> String {
    sha256_bytes(input)
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect()
}

/// Raw digest for keyed authentication.
pub fn sha256_bytes(input: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut state = [
        0x6a09e667u32,
        0xbb67ae85,
        0x3c6ef372,
        0xa54ff53a,
        0x510e527f,
        0x9b05688c,
        0x1f83d9ab,
        0x5be0cd19,
    ];
    let mut data = input.to_vec();
    data.push(128);
    data.resize((data.len() + 8).next_multiple_of(64) - 8, 0);
    data.extend(((input.len() as u64) * 8).to_be_bytes());
    for block in data.chunks_exact(64) {
        let mut w = [0u32; 64];
        for (i, word) in block.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes(word.try_into().unwrap())
        }
        for i in 16..64 {
            let x = w[i - 15];
            let y = w[i - 2];
            let s0 = x.rotate_right(7) ^ x.rotate_right(18) ^ (x >> 3);
            let s1 = y.rotate_right(17) ^ y.rotate_right(19) ^ (y >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1)
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let t2 = s0.wrapping_add((a & b) ^ (a & c) ^ (b & c));
            [a, b, c, d, e, f, g, h] = [t1.wrapping_add(t2), a, b, c, d.wrapping_add(t1), e, f, g];
        }
        for (s, n) in state.iter_mut().zip([a, b, c, d, e, f, g, h]) {
            *s = s.wrapping_add(n)
        }
    }
    let mut out = [0; 32];
    for (chunk, word) in out.chunks_exact_mut(4).zip(state) {
        chunk.copy_from_slice(&word.to_be_bytes());
    }
    out
}
