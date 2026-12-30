// Lanczos coefficients for ln Γ (g = 7, n = 9).
const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
] as const;

/** ln Γ(x) for x > 0. */
function lnGamma(x: number): number {
  // Γ(x) = Γ(x + 1)/x keeps small x accurate.
  if (x < 0.5) return lnGamma(x + 1) - Math.log(x);
  const z = x - 1;
  const t = z + 7.5;
  const sum = LANCZOS.reduce((acc, c, i) => (i === 0 ? c : acc + c / (z + i)), 0);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

const TINY = 1e-300;
const nonZero = (x: number) => (Math.abs(x) < TINY ? TINY : x);

/** The continued fraction of the incomplete beta function, by Lentz's method. */
function betaFraction(x: number, a: number, b: number): number {
  let c = 1;
  let d = 1 / nonZero(1 - ((a + b) * x) / (a + 1));
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    const even = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 / nonZero(1 + even * d);
    c = nonZero(1 + even / c);
    h *= d * c;
    const odd = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 / nonZero(1 + odd * d);
    c = nonZero(1 + odd / c);
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < 1e-14) break;
  }
  return h;
}

/**
 * The value x with P(X ≤ x) = p for X ~ Beta(a, b): the inverse of the regularised incomplete beta
 * function. Newton steps, with bisection whenever a step would leave the bracket.
 */
export function betaQuantile(p: number, a: number, b: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const lnBeta = lnGamma(a) + lnGamma(b) - lnGamma(a + b);
  let low = 0;
  let high = 1;
  let x = a / (a + b);
  for (let i = 0; i < 200 && high - low > 1e-15; i++) {
    // x can round to an end of [0, 1] when nearly all the mass sits there.
    if (x <= low || x >= high) x = (low + high) / 2;
    if (x <= low || x >= high) break;
    const lnPower = a * Math.log(x) + b * Math.log1p(-x) - lnBeta;
    // The fraction converges fast only on this side of the mean; use the symmetry for the other.
    const cdf =
      x < (a + 1) / (a + b + 2)
        ? (Math.exp(lnPower) * betaFraction(x, a, b)) / a
        : 1 - (Math.exp(lnPower) * betaFraction(1 - x, b, a)) / b;
    if (cdf < p) low = x;
    else high = x;
    const density = Math.exp(lnPower) / (x * (1 - x));
    const next = x - (cdf - p) / density;
    if (Math.abs(next - x) < 1e-13) return Math.min(high, Math.max(low, next));
    x = next;
  }
  return low;
}
