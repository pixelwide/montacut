// Exact rational arithmetic (BigInt numerator/denominator) equivalent to
// Python's fractions.Fraction for this module's time calculations.

export class ValueError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValueError";
  }
}

function gcd(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function toBigIntStrict(value, name) {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isInteger(value)) {
    return BigInt(value);
  }
  throw new ValueError(`${name} must be an integer`);
}

function describeType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

// Parse the shortest decimal representation produced by Number#toString().
// This mirrors Python's Fraction(str(float)) behavior for finite floats.
function rationalFromDecimalString(str) {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(str);
  if (!match) {
    throw new ValueError(`invalid number representation: ${str}`);
  }
  const [, sign, intPart, fracPart = "", expPart = "0"] = match;
  const digits = intPart + fracPart;
  let num = BigInt(digits);
  if (sign === "-") num = -num;
  let den = 10n ** BigInt(fracPart.length);
  const exp = Number(expPart);
  if (exp > 0) {
    num *= 10n ** BigInt(exp);
  } else if (exp < 0) {
    den *= 10n ** BigInt(-exp);
  }
  return new Rational(num, den);
}

export class Rational {
  constructor(num, den = 1n) {
    let n = toBigIntStrict(num, "numerator");
    let d = toBigIntStrict(den, "denominator");
    if (d === 0n) {
      throw new ValueError("denominator must not be zero");
    }
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    if (n === 0n) {
      d = 1n;
    } else {
      const g = gcd(n, d);
      n /= g;
      d /= g;
    }
    this.num = n;
    this.den = d;
    Object.freeze(this);
  }

  static from(value, name = "value") {
    if (value instanceof Rational) return value;
    if (typeof value === "boolean") {
      throw new ValueError(`${name} must be a number, got bool`);
    }
    if (typeof value === "bigint") {
      return new Rational(value, 1n);
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        throw new ValueError(`${name} must be finite`);
      }
      return rationalFromDecimalString(String(value));
    }
    throw new ValueError(
      `${name} must be a number, got ${describeType(value)}`,
    );
  }

  add(other) {
    const o = Rational.from(other);
    return new Rational(this.num * o.den + o.num * this.den, this.den * o.den);
  }

  sub(other) {
    const o = Rational.from(other);
    return new Rational(this.num * o.den - o.num * this.den, this.den * o.den);
  }

  mul(other) {
    const o = Rational.from(other);
    return new Rational(this.num * o.num, this.den * o.den);
  }

  div(other) {
    const o = Rational.from(other);
    if (o.num === 0n) {
      throw new ValueError("division by zero");
    }
    return new Rational(this.num * o.den, this.den * o.num);
  }

  neg() {
    return new Rational(-this.num, this.den);
  }

  abs() {
    return this.num < 0n ? new Rational(-this.num, this.den) : this;
  }

  compare(other) {
    const o = Rational.from(other);
    const left = this.num * o.den;
    const right = o.num * this.den;
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  }

  equals(other) {
    return this.compare(other) === 0;
  }

  lt(other) {
    return this.compare(other) < 0;
  }

  lte(other) {
    return this.compare(other) <= 0;
  }

  gt(other) {
    return this.compare(other) > 0;
  }

  gte(other) {
    return this.compare(other) >= 0;
  }

  isZero() {
    return this.num === 0n;
  }

  isPositive() {
    return this.num > 0n;
  }

  isNegative() {
    return this.num < 0n;
  }

  toNumber() {
    return Number(this.num) / Number(this.den);
  }

  toString() {
    return this.den === 1n ? this.num.toString() : `${this.num}/${this.den}`;
  }

  toJSON() {
    return this.toString();
  }

  formatMs() {
    return `${this.toNumber().toFixed(3)}ms`;
  }
}

export function floorRational(value) {
  const r = Rational.from(value);
  let q = r.num / r.den;
  if (r.num < 0n && r.num % r.den !== 0n) q -= 1n;
  return q;
}

export function ceilRational(value) {
  const r = Rational.from(value);
  let q = r.num / r.den;
  if (r.num > 0n && r.num % r.den !== 0n) q += 1n;
  return q;
}

export function roundHalfUp(value) {
  const r = Rational.from(value);
  // floor(x + 1/2), matching Python's math.floor(x + Fraction(1, 2)).
  const numerator = 2n * r.num + r.den;
  const denominator = 2n * r.den;
  let q = numerator / denominator;
  if (numerator < 0n && numerator % denominator !== 0n) q -= 1n;
  return q;
}
