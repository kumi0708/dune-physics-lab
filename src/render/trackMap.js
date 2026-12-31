// タイヤ痕の細かい凹凸(1.25cm 単位)。車の周囲 51m だけを環状に使い回す。
// 大きな轍は SandField が持つので、ここではトレッドの刻印と砂粒の落下跡だけを扱う。
import * as THREE from 'three';
import { SPEC } from '../vehicle/Vehicle.js';

export const TRACK_N = 4096;
export const TRACK_TEXEL = 0.0125;
const B = 64;
const BN = TRACK_N / B;
const NEUTRAL = 128;
export const LUGS = 26;
const PITCH = (Math.PI * 2 * SPEC.radius) / LUGS;

export class TrackMap {
  constructor(renderer) {
    this.renderer = renderer;
    this.data = new Uint8Array(TRACK_N * TRACK_N).fill(NEUTRAL);
    this.tex = new THREE.DataTexture(this.data, TRACK_N, TRACK_N, THREE.RedFormat, THREE.UnsignedByteType);
    this.tex.wrapS = this.tex.wrapT = THREE.RepeatWrapping;
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.unpackAlignment = 1;
    this.tex.needsUpdate = true;
    this.owner = new Int32Array(BN * BN * 2).fill(0x7fffffff); // 各ブロックが表すワールド上の位置
    this.dirty = new Uint8Array(BN * BN);
    this.center = new THREE.Vector2();
  }

  clear() {
    this.data.fill(NEUTRAL);
    this.owner.fill(0x7fffffff);
    this.dirty.fill(1);
  }

  /** 車の移動で新しく入ってきた範囲を白紙に戻す */
  follow(x, z) {
    this.center.set(x, z);
    const w = B * TRACK_TEXEL;
    const cx = Math.floor(x / w), cz = Math.floor(z / w);
    if (cx === this.cx && cz === this.cz) return;
    this.cx = cx; this.cz = cz;
    const h = BN / 2;
    for (let j = cz - h; j < cz + h; j++) {
      for (let i = cx - h; i < cx + h; i++) {
        const b = (((j % BN) + BN) % BN) * BN + (((i % BN) + BN) % BN);
        if (this.owner[b * 2] === i && this.owner[b * 2 + 1] === j) continue;
        const fresh = this.owner[b * 2] === 0x7fffffff;
        this.owner[b * 2] = i; this.owner[b * 2 + 1] = j;
        if (fresh) continue;
        const x0 = (b % BN) * B, y0 = Math.floor(b / BN) * B;
        for (let q = 0; q < B; q++) this.data.fill(NEUTRAL, (y0 + q) * TRACK_N + x0, (y0 + q) * TRACK_N + x0 + B);
        this.dirty[b] = 1;
      }
    }
  }

  #put(ix, iz, v, blend) {
    const x = ix & (TRACK_N - 1), z = iz & (TRACK_N - 1);
    const k = z * TRACK_N + x;
    this.data[k] += (v - this.data[k]) * blend;
    this.dirty[(z >> 6) * BN + (x >> 6)] = 1;
  }

  /** 接地面にトレッドを押し付ける */
  stamp(car) {
    const inv = 1 / TRACK_TEXEL;
    for (const w of car.wheels) {
      if (!w.contact || !w.t) continue;
      const [tx, , tz] = w.t, [ax, , az] = w.a;
      const gx = w.ground[0], gz = w.ground[2];
      const half = SPEC.width * 0.5;
      const len = 0.17 + Math.min(0.16, Math.abs(car.speed) / 120);
      const smear = Math.min(1, Math.abs(w.slipSpeed) * 0.16 + Math.abs(w.sideSpeed) * 0.35);
      const amp = 1 - 0.8 * smear;
      const rx = (Math.abs(tx) * len + Math.abs(ax) * (half + 0.12)) * inv;
      const rz = (Math.abs(tz) * len + Math.abs(az) * (half + 0.12)) * inv;
      const cx = gx * inv, cz = gz * inv;
      const s0 = w.spin * SPEC.radius;
      for (let j = Math.floor(cz - rz); j <= cz + rz; j++) {
        for (let i = Math.floor(cx - rx); i <= cx + rx; i++) {
          const dx = i * TRACK_TEXEL - gx, dz = j * TRACK_TEXEL - gz;
          const u = dx * tx + dz * tz, v = dx * ax + dz * az;
          if (Math.abs(u) > len) continue;
          const e = Math.abs(v) - half;
          if (e > 0.11) continue;
          if (e > 0) {
            // 縁に押し出された砂の粒立ち
            if (Math.random() < 0.05) this.#put(i, j, NEUTRAL + (Math.random() * 90 - 22) * (1 - e / 0.11), 0.7);
            continue;
          }
          const side = v > 0 ? 0.5 : 0;
          let p = (s0 + u + Math.abs(v) * 0.5) / PITCH + side;
          p -= Math.floor(p);
          const lug = p < 0.5 && Math.abs(v) > 0.012 ? 1 : 0;
          const rough = (Math.random() - 0.5) * (14 + 34 * smear);
          this.#put(i, j, NEUTRAL + (lug ? -46 : 40) * amp - 8 + rough, 0.85);
        }
      }
    }
  }

  /** 砂の塊が落ちた跡。小さな山やくぼみになる */
  splat(x, z, vol) {
    if (Math.abs(x - this.center.x) > 24 || Math.abs(z - this.center.y) > 24) return;
    const r = 1 + Math.min(4, Math.cbrt(vol) * 60 * (0.5 + Math.random()));
    const h = Math.random() < 0.72 ? 60 : -42;
    const cx = x / TRACK_TEXEL + (Math.random() - 0.5) * 14, cz = z / TRACK_TEXEL + (Math.random() - 0.5) * 14;
    for (let j = Math.floor(cz - r); j <= cz + r; j++) {
      for (let i = Math.floor(cx - r); i <= cx + r; i++) {
        const d = ((i - cx) ** 2 + (j - cz) ** 2) / (r * r);
        if (d < 1) this.#put(i, j, NEUTRAL + h * (1 - d), 0.75);
      }
    }
  }

  upload() {
    const t = this.renderer.properties.get(this.tex).__webglTexture;
    if (!t) return;
    const gl = this.renderer.getContext();
    let bound = false;
    for (let bz = 0; bz < BN; bz++) {
      for (let bx = 0; bx < BN; bx++) {
        if (!this.dirty[bz * BN + bx]) continue;
        const from = bx;
        while (bx < BN && this.dirty[bz * BN + bx]) this.dirty[bz * BN + bx++] = 0;
        if (!bound) {
          bound = true;
          this.renderer.state.bindTexture(gl.TEXTURE_2D, t);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.pixelStorei(gl.UNPACK_ROW_LENGTH, TRACK_N);
        }
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, from * B);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, bz * B);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, from * B, bz * B, (bx - from) * B, B, gl.RED, gl.UNSIGNED_BYTE, this.data);
      }
    }
    if (bound) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    }
  }
}
