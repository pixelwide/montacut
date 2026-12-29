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
