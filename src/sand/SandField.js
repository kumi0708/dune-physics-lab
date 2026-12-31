// 砂のシミュレーション本体。
//
// 高さ場の各セルに 3 つの量を持つ(単位はすべて m):
//   S … 地表面の高さ(流動層を含む)
//   R … そのうち、いま斜面を流れている砂の厚み(流動層)
//   C … 締め固めで失われた体積(密になった分)
// S + C の総和は、砂を掘っても押しても崩しても変わらない(質量保存)。
//
// 雪崩は BCRE モデル(静止層と流動層の交換)に基づき、
// 静止安息角で崩れ始め、動安息角まで緩むと止まる。

import { WIND_X, WIND_Z, sampleMacro } from './dunes.js';

export const BLOCK = 32;

export const DEFAULT_SAND = {
  reposeDeg: 31.5, // 動安息角。流れている砂が止まる角度
  staticExtraDeg: 4.5, // 崩れ始める角度との差
  moisture: 0, // 0=乾燥, 1=湿った砂。粘着力になる
  wind: 0.35, // 0..1
  stiffness: 1.25e6, // 弾性的な押し返し [Pa/m]
  yield0: 5.5e3, // ふかふかの砂の降伏圧 [Pa]
  hardening: 5.2e5, // 締まりによる硬化 [Pa/m]
  bearing: 2.6e5, // 周囲より深く沈むほど増える支持力 [Pa/m]
  compactShare: 0.4, // 沈下のうち締め固めになる割合
  maxCompact: 0.07, // 締め固めの上限 [m]
  relaxTime: 0.055, // 塑性流動の時定数 [s]。高速走行では沈みきる前に通過できる
};

export class SandField {
  constructor({ n = 3072, cell = 0.2, params = {}, macro = null } = {}) {
    if (n % BLOCK) throw new Error(`n は ${BLOCK} の倍数にする`);
    this.n = n;
    this.cell = cell;
    this.inv = 1 / cell;
    this.half = n / 2;
    this.cellArea = cell * cell;
    this.extent = (n * cell) / 2;
    this.macro = macro;
    this.p = { ...DEFAULT_SAND, ...params };

    const size = n * n;
    this.S = new Float32Array(size);
    this.R = new Float32Array(size);
    this.C = new Float32Array(size);
    this.delta = new Float32Array(size);
    // 描画用属性: [締まり, 攪乱, 流動, 未使用]
    this.attr = new Uint8Array(size * 4);

    this.bn = n / BLOCK;
    const blocks = this.bn * this.bn;
    this.awake = new Uint8Array(blocks); // 雪崩計算の残りステップ数
    this.dirty = new Uint8Array(blocks); // GPU へ未転送
    this.worn = new Uint8Array(blocks); // 走行などで乱れたブロック(風の対象)
    this.wornList = [];
    this.wornTime = new Float32Array(blocks);
    this.windCursor = 0;
    this.time = 0;

    // pressAt の戻り値(毎回の割り当てを避ける)
    this.hitCompaction = 0;
    this.hitDisplaced = 0;

    this.stats = { activeBlocks: 0, flowing: 0, moved: 0 };
  }

  clearState() {
    this.R.fill(0);
    this.C.fill(0);
    this.delta.fill(0);
    this.attr.fill(0);
    this.awake.fill(0);
    this.worn.fill(0);
    this.wornList.length = 0;
    this.dirty.fill(1);
    this.stats.moved = 0;
  }

  fill(fn) {
    const { n, S, cell, half } = this;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) S[j * n + i] = fn((i - half) * cell, (j - half) * cell);
    this.clearState();
  }

  inside(x, z, margin = 0) {
    const e = this.extent - margin - this.cell * 2;
    return x > -e && x < e && z > -e && z < e;
  }

  heightAt(x, z) {
    if (!this.inside(x, z)) return this.macro ? sampleMacro(this.macro, x, z) : 0;
    const gx = x * this.inv + this.half;
    const gz = z * this.inv + this.half;
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const k = j * this.n + i;
    const S = this.S;
    const a = S[k] + (S[k + 1] - S[k]) * fx;
    const b = S[k + this.n] + (S[k + this.n + 1] - S[k + this.n]) * fx;
    return a + (b - a) * fz;
  }

  compactionAt(x, z) {
    if (!this.inside(x, z)) return 0;
    const i = Math.round(x * this.inv + this.half);
    const j = Math.round(z * this.inv + this.half);
    return Math.min(1, this.C[j * this.n + i] / this.p.maxCompact);
  }

  /** 広い範囲でならした法線 */
  normalAt(x, z, step = 0.4, out = [0, 1, 0]) {
    const dx = (this.heightAt(x - step, z) - this.heightAt(x + step, z)) / (2 * step);
    const dz = (this.heightAt(x, z - step) - this.heightAt(x, z + step)) / (2 * step);
    const l = 1 / Math.hypot(dx, 1, dz);
    out[0] = dx * l;
    out[1] = l;
    out[2] = dz * l;
    return out;
  }

  #wake(b) {
    this.awake[b] = 24;
    this.dirty[b] = 1;
    if (!this.worn[b]) {
      this.worn[b] = 1;
      this.wornTime[b] = this.time;
      this.wornList.push(b);
    }
  }

  /** セル(i,j)周辺を計算対象・転送対象にする */
  touch(i, j) {
    const bx = i >> 5;
    const bz = j >> 5;
    this.#wake(bz * this.bn + bx);
    // 双一次の書き込みは隣のブロックへまたがることがある
    const ex = (i & 31) === 31 && bx + 1 < this.bn;
    const ez = (j & 31) === 31 && bz + 1 < this.bn;
    if (ex) this.touch(i + 1, j);
    if (ez) this.touch(i, j + 1);
  }

  /**
   * 固い面を高さ y まで砂に押し当て、砂の反力(圧力 Pa)を返す。
   * 降伏圧を超えた分は塑性変形になり、砂は締まりながら横へ押し出される。
   * strength は斜面などで落ちる支持力の割合。
   * 押し出された体積は hitDisplaced に入るので、呼び出し側が置き場所を決める。
   */
  pressAt(x, y, z, dt, refHeight, strength = 1) {
    this.hitDisplaced = 0;
    this.hitCompaction = 0;
    const P = this.p;
    if (!this.inside(x, z)) {
      const d = this.heightAt(x, z) - y;
      return d > 0 ? P.stiffness * Math.min(d, 0.12) : 0;
    }
    const n = this.n;
    const S = this.S;
    const C = this.C;
    const R = this.R;
    const gx = x * this.inv + this.half;
    const gz = z * this.inv + this.half;
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const k = j * n + i;
    const w0 = (1 - fx) * (1 - fz);
    const w1 = fx * (1 - fz);
    const w2 = (1 - fx) * fz;
    const w3 = fx * fz;
    const s = S[k] * w0 + S[k + 1] * w1 + S[k + n] * w2 + S[k + n + 1] * w3;
    let d = s - y;
    if (d <= 0) return 0;
    const c = C[k] * w0 + C[k + 1] * w1 + C[k + n] * w2 + C[k + n + 1] * w3;
    const comp = Math.min(1, c / P.maxCompact);
    this.hitCompaction = comp;
    if (d > 0.5) d = 0.5;

    const pressure = P.stiffness * d;
    const depth = Math.max(0, refHeight - s);
    const py = (P.yield0 * (1 + 3 * P.moisture) + P.hardening * c + P.bearing * depth) * strength;
    if (pressure <= py) return pressure;

    const dz = ((pressure - py) / P.stiffness) * (1 - Math.exp(-dt / P.relaxTime));
    const dc = Math.min(dz * P.compactShare * (1 - comp), P.maxCompact - Math.min(c, P.maxCompact));
    this.#lower(k, w0, dz, dc);
    this.#lower(k + 1, w1, dz, dc);
    this.#lower(k + n, w2, dz, dc);
    this.#lower(k + n + 1, w3, dz, dc);
    this.touch(i, j);
    this.hitDisplaced = (dz - dc) * this.cellArea;
    this.stats.moved += this.hitDisplaced;
    return P.stiffness * (d - dz);
  }

  #lower(k, w, dz, dc) {
    this.S[k] -= dz * w;
    this.C[k] += dc * w;
    const r = this.R[k] - dz * w;
    this.R[k] = r > 0 ? r : 0;
    if (w > 0.08) this.attr[k * 4 + 1] = 255;
  }

  /** 砂を深さ dz だけ掻き出す。締まった砂はほぐれて膨らむ。取り除いた体積を返す */
  dig(x, z, dz) {
    if (!this.inside(x, z)) return 0;
    const n = this.n;
    const gx = x * this.inv + this.half;
    const gz = z * this.inv + this.half;
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const k = j * n + i;
    const ws = [(1 - fx) * (1 - fz), fx * (1 - fz), (1 - fx) * fz, fx * fz];
    const ks = [k, k + 1, k + n, k + n + 1];
    for (let q = 0; q < 4; q++) {
      const c = ks[q];
      const w = ws[q];
      const loosen = this.C[c] * Math.min(1, dz * w * 14);
      this.C[c] -= loosen;
      this.S[c] += loosen - dz * w;
      this.R[c] = Math.max(0, this.R[c] - dz * w);
      if (w > 0.08) this.attr[c * 4 + 1] = 255;
    }
    this.touch(i, j);
    const vol = dz * this.cellArea;
    this.stats.moved += vol;
    return vol;
  }

  /** 体積 vol [m^3] の砂を落とす。落ちた砂は流動層として扱う */
  deposit(x, z, vol) {
    if (vol <= 0 || !this.inside(x, z)) return;
    const n = this.n;
    const gx = x * this.inv + this.half;
    const gz = z * this.inv + this.half;
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const k = j * n + i;
    const h = vol / this.cellArea;
    this.#raise(k, h * (1 - fx) * (1 - fz));
    this.#raise(k + 1, h * fx * (1 - fz));
    this.#raise(k + n, h * (1 - fx) * fz);
    this.#raise(k + n + 1, h * fx * fz);
    this.touch(i, j);
  }

  #raise(k, h) {
    this.S[k] += h;
    this.R[k] += h;
    const a = this.attr[k * 4 + 1] + h * 60000;
    this.attr[k * 4 + 1] = a > 255 ? 255 : a;
  }

  /** 1 ステップ進める(雪崩 + 風) */
  step(dt) {
    this.time += dt;
    this.#avalanche(dt);
    if (this.p.wind > 0.01) this.#wind(8);
  }

  #avalanche(dt) {
    const { n, S, R, C, delta, bn, awake, dirty, cell, attr } = this;
    const P = this.p;
    const rad = Math.PI / 180;
    const tanD = Math.tan(P.reposeDeg * rad) * (1 + 0.25 * P.moisture);
    const tanS0 = Math.tan((P.reposeDeg + P.staticExtraDeg) * rad) * (1 + 0.9 * P.moisture);
    const D = Math.SQRT1_2;
    const inv = this.inv;
    const active = [];
    for (let b = 0; b < awake.length; b++) if (awake[b]) active.push(b);
    let flowing = 0;
    const invMax = 1 / P.maxCompact;
    const settle = 5.5 * dt;
    const carry = (1.9 * dt) / cell;

    for (const b of active) {
      const bx = b % bn;
      const bz = (b / bn) | 0;
      const x0 = Math.max(1, bx * BLOCK);
      const x1 = Math.min(n - 1, (bx + 1) * BLOCK);
      const z0 = Math.max(1, bz * BLOCK);
      const z1 = Math.min(n - 1, (bz + 1) * BLOCK);
      let busy = false;
      let west = false, east = false, north = false, south = false;
      for (let j = z0; j < z1; j++) {
        for (let i = x0; i < x1; i++) {
          const k = j * n + i;
          const s = S[k];
          const a0 = (s - S[k - 1]) * inv;
          const a1 = (s - S[k + 1]) * inv;
          const a2 = (s - S[k - n]) * inv;
          const a3 = (s - S[k + n]) * inv;
          const a4 = (s - S[k - n - 1]) * inv * D;
          const a5 = (s - S[k - n + 1]) * inv * D;
          const a6 = (s - S[k + n - 1]) * inv * D;
          const a7 = (s - S[k + n + 1]) * inv * D;
          let m = a0;
          if (a1 > m) m = a1;
          if (a2 > m) m = a2;
          if (a3 > m) m = a3;
          if (a4 > m) m = a4;
          if (a5 > m) m = a5;
          if (a6 > m) m = a6;
          if (a7 > m) m = a7;

          let r = R[k];
          if (r === 0 && m <= tanS0) continue;
          const comp = Math.min(1, C[k] * invMax);
          const limit = r > 1e-5 ? tanD : tanS0 * (1 + 0.45 * comp);
          if (m > limit) {
            // 静止層が削られて流動層に加わる
            const e = Math.min(0.22 * (m - tanD) * cell, 0.03);
            const loosen = C[k] * Math.min(1, e * 10);
            C[k] -= loosen;
            S[k] += loosen;
            r += e + loosen;
            attr[k * 4 + 1] = Math.min(255, attr[k * 4 + 1] + e * 9000);
          } else if (r > 0) {
            // 緩い斜面では流動層が静止層へ沈着する
            r -= r * settle * (1 - Math.max(0, m) / tanD) + 2e-6;
            if (r < 2e-5) r = 0;
          }
          R[k] = r;
          if (r === 0 || m <= 0) continue;
          busy = true;
          flowing++;
          if (i === x0) west = true;
          else if (i === x1 - 1) east = true;
          if (j === z0) north = true;
          else if (j === z1 - 1) south = true;

          let sum = 0;
          if (a0 > 0) sum += a0;
          if (a1 > 0) sum += a1;
          if (a2 > 0) sum += a2;
          if (a3 > 0) sum += a3;
          if (a4 > 0) sum += a4;
          if (a5 > 0) sum += a5;
          if (a6 > 0) sum += a6;
          if (a7 > 0) sum += a7;
          // 流速は斜面が急なほど速い。1 ステップで斜度が反転しない量に抑える
          const out = Math.min(r * Math.min(0.6, carry * Math.sqrt(m)), 0.16 * m * cell);
          const q = out / sum;
          delta[k] -= out;
          if (a0 > 0) delta[k - 1] += a0 * q;
          if (a1 > 0) delta[k + 1] += a1 * q;
          if (a2 > 0) delta[k - n] += a2 * q;
          if (a3 > 0) delta[k + n] += a3 * q;
          if (a4 > 0) delta[k - n - 1] += a4 * q;
          if (a5 > 0) delta[k - n + 1] += a5 * q;
          if (a6 > 0) delta[k + n - 1] += a6 * q;
          if (a7 > 0) delta[k + n + 1] += a7 * q;
        }
      }
      // 境界で砂が動くと隣の斜面も支えを失うので、隣のブロックも計算対象にする
      if (west && bx > 0) this.#wake(b - 1);
      if (east && bx + 1 < bn) this.#wake(b + 1);
      if (north && bz > 0) this.#wake(b - bn);
      if (south && bz + 1 < bn) this.#wake(b + bn);
      if (busy) awake[b] = 24;
      else awake[b]--;
      dirty[b] = 1;
    }

    // 移動量を反映する。1 セル外側まで見て、流れ込んだ隣のブロックも起こす
    for (const b of active) {
      const bx = b % bn;
      const bz = (b / bn) | 0;
      const x0 = Math.max(0, bx * BLOCK - 1);
      const x1 = Math.min(n, (bx + 1) * BLOCK + 1);
      const z0 = Math.max(0, bz * BLOCK - 1);
      const z1 = Math.min(n, (bz + 1) * BLOCK + 1);
      for (let j = z0; j < z1; j++) {
        for (let i = x0; i < x1; i++) {
          const k = j * n + i;
          const d = delta[k];
          if (d === 0) continue;
          delta[k] = 0;
          S[k] += d;
          const r = R[k] + d;
          R[k] = r > 0 ? r : 0;
          const o = (j >> 5) * bn + (i >> 5);
          if (o !== b) this.#wake(o);
        }
      }
    }
    this.stats.activeBlocks = active.length;
    this.stats.flowing = flowing;
  }

  /** 風による飛砂。乱れたブロックだけを順番に処理し、轍を埋めて風紋を戻していく */
  #wind(maxBlocks) {
    const { n, S, C, R, attr, bn } = this;
    const list = this.wornList;
    const count = Math.min(maxBlocks, list.length);
    const base = 0.016 * this.p.wind * this.p.wind * (1 - 0.8 * this.p.moisture);
    const kx0 = base * (0.35 + Math.abs(WIND_X));
    const kz0 = base * (0.35 + Math.abs(WIND_Z));
    for (let q = 0; q < count; q++) {
      if (this.windCursor >= list.length) this.windCursor = 0;
      const b = list[this.windCursor];
      const el = Math.min(12, this.time - this.wornTime[b]);
      this.wornTime[b] = this.time;
      const kx = Math.min(0.2, kx0 * el);
      const kz = Math.min(0.2, kz0 * el);
      const decay = Math.min(0.5, base * 0.5 * el);
      const fade = Math.min(0.5, base * 1.2 * el);
      const bx = b % bn;
      const bz = (b / bn) | 0;
      const x1 = Math.min(n - 1, (bx + 1) * BLOCK);
      const z1 = Math.min(n - 1, (bz + 1) * BLOCK);
      let left = 0;
      for (let j = bz * BLOCK; j < z1; j++) {
        for (let i = bx * BLOCK; i < x1; i++) {
          const k = j * n + i;
          const a = attr[k * 4 + 1];
          if (a === 0) continue;
          left++;
          const fx = (S[k] - S[k + 1]) * kx;
          const fz = (S[k] - S[k + n]) * kz;
          S[k] -= fx + fz;
          S[k + 1] += fx;
          S[k + n] += fz;
          const loosen = C[k] * decay;
          C[k] -= loosen;
          S[k] += loosen;
          if (R[k] > 0 && fx + fz > 0) R[k] = Math.max(0, R[k] - fx - fz);
          // 端数は確率的に丸めて、弱い風でも少しずつ減るようにする
          const f = a * fade;
          const whole = Math.floor(f);
          attr[k * 4 + 1] = Math.max(0, a - whole - (Math.random() < f - whole ? 1 : 0));
        }
      }
      this.dirty[b] = 1;
      if (bx + 1 < bn) this.dirty[b + 1] = 1;
      if (bz + 1 < bn) this.dirty[b + bn] = 1;
      if (left === 0 && !this.awake[b]) {
        this.worn[b] = 0;
        list[this.windCursor] = list[list.length - 1];
        list.pop();
      } else {
        this.windCursor++;
      }
    }
  }

  /** 描画用属性をブロック単位で更新する */
  syncAttr(bx, bz) {
    const { n, C, R, attr } = this;
    const s = 255 / this.p.maxCompact;
    for (let j = bz * BLOCK; j < (bz + 1) * BLOCK; j++) {
      for (let i = bx * BLOCK; i < (bx + 1) * BLOCK; i++) {
        const k = j * n + i;
        const a = C[k] * s;
        const r = R[k] * 14000;
        attr[k * 4] = a > 255 ? 255 : a;
        attr[k * 4 + 2] = r > 255 ? 255 : r;
      }
    }
  }

  /** 砂の総量 [m^3]。締め固めで縮んだ分も含むので常に一定になる */
  totalVolume() {
    let sum = 0;
    for (let k = 0; k < this.S.length; k++) sum += this.S[k] + this.C[k];
    return sum * this.cellArea;
  }
}
