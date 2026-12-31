// 砂の質感テクスチャを起動時に合成する(外部画像は使わない)。
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- 2 次元 FFT -------------------------------------------------------------
function fft1(re, im, off, stride, n, inv, cosT, sinT) {
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      const a = off + i * stride, c = off + j * stride;
      let t = re[a]; re[a] = re[c]; re[c] = t;
      t = im[a]; im[a] = im[c]; im[c] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = cosT[k * step], wi = inv ? sinT[k * step] : -sinT[k * step];
        const a = off + (i + k) * stride, b = a + half * stride;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

function fft2(re, im, n, inv) {
  const c = new Float64Array(n / 2), s = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { c[i] = Math.cos((2 * Math.PI * i) / n); s[i] = Math.sin((2 * Math.PI * i) / n); }
  for (let j = 0; j < n; j++) fft1(re, im, j * n, 1, n, inv, c, s);
  // 列方向は転置してから処理する(メモリの局所性のため)
  const tr = new Float32Array(n * n), ti = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { tr[i * n + j] = re[j * n + i]; ti[i * n + j] = im[j * n + i]; }
  for (let j = 0; j < n; j++) fft1(tr, ti, j * n, 1, n, inv, c, s);
  const k = inv ? 1 / (n * n) : 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { re[j * n + i] = tr[i * n + j] * k; im[j * n + i] = ti[i * n + j] * k; }
}

/** 周波数空間のフィルタを掛けた周期ノイズ。filter(fx, fy) は振幅を返す */
function filteredNoise(n, seed, filter) {
  const r = rng(seed);
  const re = new Float32Array(n * n), im = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) re[k] = r() + r() + r() - 1.5;
  applyFilter(re, im, n, filter);
  return normalize(re);
}

function applyFilter(re, im, n, filter) {
  fft2(re, im, n, false);
  for (let j = 0; j < n; j++) {
    const fy = j < n / 2 ? j : j - n;
    for (let i = 0; i < n; i++) {
      const fx = i < n / 2 ? i : i - n;
      const a = filter(fx, fy);
      re[j * n + i] *= a; im[j * n + i] *= a;
    }
  }
  fft2(re, im, n, true);
}

function normalize(h) {
  let m = 0, v = 0;
  for (const x of h) m += x;
  m /= h.length;
  for (const x of h) v += (x - m) ** 2;
  const s = 1 / Math.sqrt(v / h.length || 1);
  for (let k = 0; k < h.length; k++) h[k] = (h[k] - m) * s;
  return h;
}

/**
 * 風紋。異方性の帯域フィルタと飽和を繰り返して模様を成長させる(Swift–Hohenberg 型)。
 * 本物の風紋と同じく、波が枝分かれし、途切れ、わずかに蛇行する。
 */
function growRipples(n, waves, seed) {
  const r = rng(seed);
  const re = new Float32Array(n * n), im = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) re[k] = r() - 0.5;
  const band = (fx, fy) => {
    const k = Math.hypot(fx, fy);
    if (k < 1) return 0;
    const d = (k - waves) / (waves * 0.17);
    const a = Math.atan2(Math.abs(fy), Math.abs(fx));
    return Math.exp(-d * d) * Math.exp(-((a / 0.3) ** 2));
  };
  for (let it = 0; it < 7; it++) {
    im.fill(0);
    applyFilter(re, im, n, band);
    normalize(re);
    for (let k = 0; k < re.length; k++) re[k] = Math.tanh(re[k] * 1.5);
  }
  im.fill(0);
  applyFilter(re, im, n, (fx, fy) => Math.exp(-((Math.hypot(fx, fy) / (waves * 2.6)) ** 2)));
  normalize(re);
  // 風下側を急にする。山ほど風下へずれるように引き伸ばす
  const out = new Float32Array(n * n);
  const shift = (n / waves) * 0.105;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let x = i;
      for (let q = 0; q < 4; q++) x = i - shift * sample(re, n, x, j);
      out[j * n + i] = sample(re, n, x, j);
    }
  }
  return out;
}

function sample(h, n, x, j) {
  const f = Math.floor(x), t = x - f;
  const a = ((f % n) + n) % n;
  return h[j * n + a] * (1 - t) + h[j * n + ((a + 1) % n)] * t;
}

/** 高さから RG=勾配, B=高さ, A=色むら のテクスチャを作る */
function pack(h, n, slopeScale, tone, renderer) {
  const d = new Uint8Array(n * n * 4);
  const at = (i, j) => h[((j + n) % n) * n + ((i + n) % n)];
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 4;
      d[k] = c(127.5 + (at(i + 1, j) - at(i - 1, j)) * slopeScale);
      d[k + 1] = c(127.5 + (at(i, j + 1) - at(i, j - 1)) * slopeScale);
      d[k + 2] = c(127.5 + h[j * n + i] * 42);
      d[k + 3] = c(127.5 + tone[j * n + i] * 42);
    }
  }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  t.needsUpdate = true;
  return t;
}

export function createSandTextures(renderer) {
  const N = 512;
  // 風紋: 1 タイルに 38 波
  const ripple = growRipples(N, 38, 11);
  const rippleTone = filteredNoise(N, 12, (x, y) => 1 / (1 + Math.hypot(x, y) ** 1.2));

  // 砂粒: 粒径のばらつきを持つ細かい凹凸
  const grain = filteredNoise(N, 21, (x, y) => { const k = Math.hypot(x, y); return (k / 90) ** 1.1 * Math.exp(-((k / 170) ** 2)) + 0.05 * Math.exp(-((k / 14) ** 2)); });
  const grainTone = filteredNoise(N, 22, (x, y) => { const k = Math.hypot(x, y); return Math.exp(-((k / 210) ** 2)) * (0.35 + k / 160); });

  // 荒れた砂: 崩れた塊と小さなくぼみ
  const clump = filteredNoise(N, 31, (x, y) => { const k = Math.hypot(x, y); return k < 2 ? 0 : 1 / (1 + (k / 7) ** 1.55) * Math.exp(-((k / 150) ** 2)); });
  for (let k = 0; k < clump.length; k++) clump[k] = clump[k] > 0 ? clump[k] ** 1.35 * 0.95 : clump[k] * 0.75;
  const clumpTone = filteredNoise(N, 32, (x, y) => 1 / (1 + (Math.hypot(x, y) / 5) ** 1.4));

  // 汎用のフラクタルノイズ(色むら、砂煙、雲)。RGBA に独立な 4 枚
  const fb = [41, 42, 43, 44].map((s, q) => filteredNoise(N, s, (x, y) => { const k = Math.hypot(x, y); return k < 1 ? 0 : k ** -(q === 3 ? 1.15 : 1.75); }));
  const nd = new Uint8Array(N * N * 4);
  for (let k = 0; k < N * N; k++) for (let q = 0; q < 4; q++) nd[k * 4 + q] = Math.max(0, Math.min(255, 127.5 + fb[q][k] * 44));
  const noise = new THREE.DataTexture(nd, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;

  return {
    ripple: pack(ripple, N, 130, rippleTone, renderer),
    grain: pack(grain, N, 34, grainTone, renderer),
    clump: pack(clump, N, 120, clumpTone, renderer),
    noise,
  };
}
