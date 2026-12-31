// シェーダーと同じ砂丘の式。物理の砂面との差を求めるため、JS 側にも同じものを置く。
import { WIND_X, WIND_Z, valueNoise } from '../sand/dunes.js';

const REPOSE = Math.tan((32.5 * Math.PI) / 180);
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);

/** 稜線と谷を丸めた砂丘の断面 */
function profile(phase, height, wavelength) {
  const f = phase - Math.floor(phase);
  const lee = Math.min(0.45, Math.max(0.06, height / (wavelength * REPOSE)));
  const crest = 1 - lee, k = Math.min(0.7, 0.35 * height);
  const t = f / crest;
  const up = t < 1 ? 0.45 * t + 0.55 * t * t * (3 - 2 * t) : 1 + 0.45 * (t - 1);
  let h = smin(height * up, height * (1 - (f - crest) / lee), k);
  h = smax(h, (-height * f) / lee, k);
  return smax(h, (height * 0.45 * (f - 1)) / crest, k);
}

export function duneFormula(x, z, seed = 7) {
  const u = x * WIND_X + z * WIND_Z, v = -x * WIND_Z + z * WIND_X;
  const warp = (valueNoise(u / 310, v / 190, seed) - 0.5) * 1.25 + (valueNoise(u / 150, v / 74, seed + 1) - 0.5) * 0.34;
  const height = 1.6 + 17.5 * Math.pow(valueNoise(u / 240, v / 105, seed + 2), 1.35);
  const warp2 = (valueNoise(u / 80, v / 46, seed + 3) - 0.5) * 1.5;
  const h2 = 2.1 * Math.max(0, valueNoise(u / 120, v / 90, seed + 4) - 0.35);
  return (valueNoise(x / 420, z / 420, seed + 5) - 0.5) * 9 + profile(u / 118 + warp, height, 118)
    + profile(u / 33 + warp2, h2 + 0.05, 33) + (valueNoise(x / 11, z / 11, seed + 6) - 0.5) * 0.22;
}
