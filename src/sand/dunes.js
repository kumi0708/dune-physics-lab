// 砂丘の初期地形を生成する。
// 横列砂丘(風に直交する尾根)を、緩い風上斜面と安息角に近い風下斜面(スリップフェイス)で作る。

export const WIND_ANGLE = 0.32; // 風の吹いていく向き(XZ平面, rad)
export const WIND_X = Math.cos(WIND_ANGLE);
export const WIND_Z = Math.sin(WIND_ANGLE);

const REPOSE = Math.tan((32.5 * Math.PI) / 180);

function hash2(ix, iz, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** 0..1 を返す滑らかな値ノイズ */
export function valueNoise(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** 非対称な砂丘断面。phase は波長で正規化した風方向の座標 */
function duneProfile(phase, height, wavelength) {
  const f = phase - Math.floor(phase);
  const lee = Math.min(0.45, Math.max(0.06, height / (wavelength * REPOSE)));
  const crest = 1 - lee;
  if (f < crest) {
    const t = f / crest;
    return height * (0.45 * t + 0.55 * t * t * (3 - 2 * t));
  }
  return height * (1 - (f - crest) / lee);
}

/** ワールド座標から砂丘の高さを返す関数を作る */
export function createDuneFunction(seed = 7) {
  return (x, z) => {
    const u = x * WIND_X + z * WIND_Z;
    const v = -x * WIND_Z + z * WIND_X;

    // 大きな砂丘列。高さが場所で変わるので、尾根には低い鞍部ができる
    const warp =
      (valueNoise(u / 310, v / 190, seed) - 0.5) * 1.25 +
      (valueNoise(u / 150, v / 74, seed + 1) - 0.5) * 0.34;
    const hn = valueNoise(u / 240, v / 105, seed + 2);
    const height = 1.6 + 17.5 * Math.pow(hn, 1.35);
    const big = duneProfile(u / 118 + warp, height, 118);

    // 風上斜面に乗る小さな砂丘
    const warp2 = (valueNoise(u / 80, v / 46, seed + 3) - 0.5) * 1.5;
    const h2 = 2.1 * Math.max(0, valueNoise(u / 120, v / 90, seed + 4) - 0.35);
    const small = duneProfile(u / 33 + warp2, h2 + 0.05, 33);

    const base = (valueNoise(x / 420, z / 420, seed + 5) - 0.5) * 9;
    const rough = (valueNoise(x / 11, z / 11, seed + 6) - 0.5) * 0.22;
    return base + big + small + rough;
  };
}

/** 粗い格子の上で安息角を超える斜面を崩し、初期状態を準安定にする */
export function relaxSlopes(h, n, cell, maxTan, iterations) {
  const limit = maxTan * cell;
  for (let it = 0; it < iterations; it++) {
    let moved = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        if (i + 1 < n) {
          const d = h[k] - h[k + 1];
          const over = Math.abs(d) - limit;
          if (over > 0) {
            const q = over * 0.35 * Math.sign(d);
            h[k] -= q;
            h[k + 1] += q;
            moved += over;
          }
        }
        if (j + 1 < n) {
          const d = h[k] - h[k + n];
          const over = Math.abs(d) - limit;
          if (over > 0) {
            const q = over * 0.35 * Math.sign(d);
            h[k] -= q;
            h[k + n] += q;
            moved += over;
          }
        }
      }
    }
    if (moved < 0.5) break;
  }
}

export const MACRO_N = 1024;
export const MACRO_CELL = 6.4;

/** プレイ範囲の外まで広がる遠景用の粗い高さマップ */
export function buildMacro(duneFn) {
  const data = new Float32Array(MACRO_N * MACRO_N);
  for (let j = 0; j < MACRO_N; j++) {
    for (let i = 0; i < MACRO_N; i++) {
      data[j * MACRO_N + i] = duneFn((i - MACRO_N / 2) * MACRO_CELL, (j - MACRO_N / 2) * MACRO_CELL);
    }
  }
  return data;
}

export function sampleMacro(macro, x, z) {
  const gx = Math.min(MACRO_N - 1.001, Math.max(0, x / MACRO_CELL + MACRO_N / 2));
  const gz = Math.min(MACRO_N - 1.001, Math.max(0, z / MACRO_CELL + MACRO_N / 2));
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const fx = gx - i;
  const fz = gz - j;
  const k = j * MACRO_N + i;
  const a = macro[k] + (macro[k + 1] - macro[k]) * fx;
  const b = macro[k + MACRO_N] + (macro[k + MACRO_N + 1] - macro[k + MACRO_N]) * fx;
  return a + (b - a) * fz;
}

/** 1m 格子で作った砂丘を、双三次補間でシミュレーション格子 S に書き込む */
export function fillDunes(S, n, cell, duneFn, macro) {
  const extent = (n * cell) / 2;
  const pad = 6;
  const m = Math.ceil(extent * 2) + pad * 2;
  const org = -m / 2;
  const coarse = new Float32Array(m * m);
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < m; i++) coarse[j * m + i] = duneFn(org + i, org + j);
  }
  relaxSlopes(coarse, m, 1, Math.tan((33 * Math.PI) / 180), 90);

  // Bスプライン補間は凸結合なので、粗い格子より急な斜面を作らない
  const w = new Float32Array(n * 4);
  const idx = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const g = (i - n / 2) * cell - org;
    const b = Math.floor(g);
    const t = g - b;
    idx[i] = b - 1;
    w[i * 4] = (1 - t) ** 3 / 6;
    w[i * 4 + 1] = (3 * t ** 3 - 6 * t * t + 4) / 6;
    w[i * 4 + 2] = (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6;
    w[i * 4 + 3] = t ** 3 / 6;
  }
  const rows = new Float32Array(m * n);
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < n; i++) {
      const c = j * m + idx[i];
      const q = i * 4;
      rows[j * n + i] = coarse[c] * w[q] + coarse[c + 1] * w[q + 1] + coarse[c + 2] * w[q + 2] + coarse[c + 3] * w[q + 3];
    }
  }
  const edge = 18;
  for (let j = 0; j < n; j++) {
    const q = j * 4;
    const r = idx[j] * n;
    const z = (j - n / 2) * cell;
    for (let i = 0; i < n; i++) {
      let h = rows[r + i] * w[q] + rows[r + n + i] * w[q + 1] + rows[r + 2 * n + i] * w[q + 2] + rows[r + 3 * n + i] * w[q + 3];
      if (macro) {
        // 外周は遠景の地形へなめらかにつなぐ
        const x = (i - n / 2) * cell;
        const d = extent - Math.max(Math.abs(x), Math.abs(z));
        if (d < edge) {
          const t = Math.max(0, (d - 1) / (edge - 1));
          h = sampleMacro(macro, x, z) * (1 - t) + h * t;
        }
      }
      S[j * n + i] = h;
    }
  }
}
