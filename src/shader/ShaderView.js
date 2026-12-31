// 数式だけで描く画面。生の WebGL2 で、頂点データも画像も持たない。
// 渡すのはカメラ・車の姿勢・太陽と、物理が動かした砂の量だけ。
import * as THREE from 'three';
import { BLOCK } from '../sand/SandField.js';
import { WIND_X, WIND_Z } from '../sand/dunes.js';
import { SPEC } from '../vehicle/Vehicle.js';
import { duneFormula } from './formula.js';
import { VERT, BLOBS } from './common.glsl.js';
import { BAKE, PRE, MAIN, VOL, TAA, FINAL } from './passes.glsl.js';

const N = 768; // 砂の状態を渡す範囲(20cm 刻みで約 154m 四方)
const NB = N / BLOCK;
const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };

export class ShaderView {
  constructor(canvas, field) {
    this.canvas = canvas;
    this.field = field;
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' }));
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('この環境ではシェーダー版を表示できない(WebGL2 の浮動小数の描画に未対応)');
    this.baked = !!gl.getExtension('OES_texture_float_linear');
    gl.bindVertexArray(gl.createVertexArray());
    this.scale = 0.85;
    this.calm = 0;
    // すべて投げてから結果を待つと、コンパイルが並列に進む
    const src = { bake: BAKE, pre: PRE, main: MAIN, vol: VOL, taa: TAA, final: FINAL };
    this.prog = {};
    const jobs = Object.entries(src).map(([name, fs]) => [name, this.#compile(VERT, fs)]);
    this.ready = this.#link(jobs);

    // 砂の状態
    this.slot = new Int32Array(NB * NB).fill(-1);
    this.base = new Float32Array(N * N);
    this.data = new Float32Array(BLOCK * BLOCK * 4);
    this.dir = new Int8Array(field.n * field.n * 2);
    this.fresh = new Uint8Array(field.bn * field.bn);
    this.meshDirty = new Uint8Array(field.bn * field.bn);
    this.state = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.state);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, N, N);
    this.#filter(gl.LINEAR, gl.LINEAR, gl.REPEAT);

    this.puffs = [];
    this.puffTime = 0;
    this.frameNo = 0;
    this.blob = new Float32Array(BLOBS * 4);
    this.blobD = new Float32Array(BLOBS);
    this.prev = null;
    this.time = 0;
  }

  #compile(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    const s = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, text]) => {
      const x = gl.createShader(type);
      gl.shaderSource(x, text);
      gl.compileShader(x);
      gl.attachShader(p, x);
      return x;
    });
    gl.linkProgram(p);
    return { p, s };
  }

  async #link(jobs) {
    const gl = this.gl, ext = gl.getExtension('KHR_parallel_shader_compile');
    for (const [name, { p, s }] of jobs) {
      while (ext && !gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR)) await new Promise((r) => setTimeout(r, 30));
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${name}: ${gl.getProgramInfoLog(p)}\n${s.map((x) => gl.getShaderInfoLog(x)).join('\n')}`);
      const loc = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(p, i); loc[u.name.replace('[0]', '')] = gl.getUniformLocation(p, u.name); }
      this.prog[name] = { p, loc };
    }
    if (this.baked) this.#bake();
    this.ok = true;
  }

  #bake() {
    const gl = this.gl;
    this.dune = this.#target(2048, 2048, { fmt: gl.R32F });
    this.u = {};
    this.baked = false;
    this.#use('bake', this.dune);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.baked = true;
  }

  #filter(min, mag, wrap = this.gl.CLAMP_TO_EDGE) {
    const gl = this.gl;
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, min], [gl.TEXTURE_MAG_FILTER, mag], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  }

  #target(w, h, { fmt = this.gl.RGBA16F, linear = true, mips = 1 } = {}) {
    const gl = this.gl, tex = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, mips, fmt, w, h);
    this.#filter(mips > 1 ? gl.LINEAR_MIPMAP_NEAREST : linear ? gl.LINEAR : gl.NEAREST, linear ? gl.LINEAR : gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  }

  /** out: 表示の大きさ。計算はその scale 倍で行い、最後に引き伸ばす */
  resize(cssW, cssH, ratio) {
    this.size = [cssW, cssH, ratio];
    const gl = this.gl, out = Math.max(1, ratio);
    this.canvas.width = Math.round(cssW * out);
    this.canvas.height = Math.round(cssH * out);
    const w = Math.max(8, Math.round(cssW * this.scale)), h = Math.max(8, Math.round(cssH * this.scale));
    if (this.t) for (const t of Object.values(this.t)) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    const mips = Math.floor(Math.log2(Math.max(w, h))) + 1;
    this.t = {
      pre: this.#target(Math.ceil(w / 8), Math.ceil(h / 8), { fmt: gl.R32F, linear: false }),
      main: this.#target(w, h, { linear: false }),
      vol: this.#target(Math.ceil(w / 2), Math.ceil(h / 2)),
      a: this.#target(w, h, { mips }),
      b: this.#target(w, h, { mips }),
    };
    this.cut = true;
  }

  // ---- 砂の状態 ----
  /** 変化した砂のブロックを覚える。ポリゴン版を描かない間は、その分も預かっておく */
  collect(meshActive) {
    const { dirty } = this.field;
    for (let b = 0; b < dirty.length; b++) {
      if (dirty[b]) { this.fresh[b] = 1; if (!meshActive) { this.meshDirty[b] = 1; dirty[b] = 0; } }
      if (meshActive && this.meshDirty[b]) { dirty[b] = 1; this.meshDirty[b] = 0; }
    }
  }

  clearTracks() {
    this.dir.fill(0);
    this.puffs.length = 0;
    this.slot.fill(-1);
  }

  #block(bx, bz, full) {
    const { gl, field, base, data, dir } = this, n = field.n;
    const sx = bx % NB, sz = bz % NB;
    field.syncAttr(bx, bz);
    let q = 0;
    for (let j = 0; j < BLOCK; j++) {
      for (let i = 0; i < BLOCK; i++, q += 4) {
        const x = bx * BLOCK + i, z = bz * BLOCK + j, k = z * n + x, s = (sz * BLOCK + j) * N + sx * BLOCK + i;
        if (full) base[s] = duneFormula((x - field.half) * field.cell, (z - field.half) * field.cell);
        data[q] = field.S[k] - base[s];
        data[q + 1] = Math.min(1, (field.attr[k * 4] * 0.5 + field.attr[k * 4 + 1]) / 255);
        data[q + 2] = dir[k * 2] / 127;
        data[q + 3] = dir[k * 2 + 1] / 127;
      }
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, sx * BLOCK, sz * BLOCK, BLOCK, BLOCK, gl.RGBA, gl.FLOAT, data);
  }

  #syncState(pos) {
    const { gl, field, slot, fresh } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.state);
    const cx = Math.floor((pos.x / field.cell + field.half) / BLOCK) - NB / 2, cz = Math.floor((pos.z / field.cell + field.half) / BLOCK) - NB / 2;
    const jump = !this.stateAt || Math.hypot(this.stateAt[0] - pos.x, this.stateAt[1] - pos.z) > 8 || slot[0] < 0;
    this.stateAt = [pos.x, pos.z];
    let budget = jump ? 1e9 : 8;
    for (let j = 0; j < NB; j++) {
      for (let i = 0; i < NB; i++) {
        const bx = cx + i, bz = cz + j;
        if (bx < 0 || bz < 0 || bx >= field.bn || bz >= field.bn) continue;
        const b = bz * field.bn + bx, s = (bz % NB) * NB + (bx % NB);
        if (slot[s] !== b) {
          if (budget-- <= 0) continue;
          slot[s] = b;
          this.#block(bx, bz, true);
          fresh[b] = 0;
        } else if (fresh[b]) {
          this.#block(bx, bz, false);
          fresh[b] = 0;
        }
      }
    }
  }

  /** 物理 1 刻みごと: 轍の向きと、巻き上げた砂煙を記録する */
  step(dt, car) {
    const { field, dir, puffs } = this;
    const vx = car.vel[0], vz = car.vel[2], sp = Math.hypot(vx, vz);
    let work = 0, px = 0, py = 0, pz = 0;
    for (const w of car.wheels) {
      if (!w.contact) continue;
      const [x, y, z] = w.ground;
      if (sp > 0.4 && field.inside(x, z, 2)) {
        const cx = Math.round(x * field.inv + field.half), cz = Math.round(z * field.inv + field.half);
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const k = ((cz + j) * field.n + cx + i) * 2;
          dir[k] = (vx / sp) * 127; dir[k + 1] = (vz / sp) * 127;
        }
      }
      const q = Math.min(1.5, Math.min(7, Math.abs(w.slipSpeed)) * 0.075 + Math.abs(w.sideSpeed) * 0.12 + sp * 0.021 + w.spray * 0.35) * (1 - 0.9 * field.p.moisture);
      if (sp < 0.5 && Math.abs(w.slipSpeed) < 0.5) continue;
      work += q; px += x * q; py += y * q; pz += z * q;
    }
    this.puffWork = (this.puffWork || 0) + work * dt;
    if (work > 0) this.puffAt = [px / work, py / work, pz / work];
    this.puffTime += dt;
    if (this.puffTime > 0.11) {
      const m = this.puffWork / this.puffTime;
      if (m > 0.05 && this.puffAt) {
        // 左右の車輪から交互に出す
        this.side = -(this.side || 1);
        const r = car.m;
        puffs.unshift({ x: this.puffAt[0] + r[0] * 0.55 * this.side, y: this.puffAt[1] + 0.15, z: this.puffAt[2] + r[2] * 0.55 * this.side, vx: vx * 0.42, vz: vz * 0.42, vy: 1.1 + Math.random() * 0.8, d: Math.min(0.75, m * 0.36), age: 0 });
      }
      this.puffTime = this.puffWork = 0;
    }
    const wx = WIND_X * field.p.wind * 7, wz = WIND_Z * field.p.wind * 7, k = Math.min(1, 2.1 * dt);
    for (const p of puffs) {
      p.age += dt;
      p.vx += (wx - p.vx) * k; p.vz += (wz - p.vz) * k; p.vy += (0.12 - p.vy) * k;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    }
    while (puffs.length > BLOBS || (puffs.length && puffs[puffs.length - 1].age > 3.4)) puffs.pop();
  }

  // ---- 描画 ----
  #use(name, target) {
    const gl = this.gl, { p, loc } = this.prog[name];
    gl.useProgram(p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, target ? target.w : this.canvas.width, target ? target.h : this.canvas.height);
    const u = this.u;
    for (const k in u) {
      const l = loc[k], v = u[k];
      if (!l) continue;
      if (typeof v === 'number') (k === 'uBlobN' || k === 'uSteps' ? gl.uniform1i(l, v) : gl.uniform1f(l, v));
      else if (k === 'uBlob' || k === 'uWheel') gl.uniform4fv(l, v);
      else if (k === 'uBlobD') gl.uniform1fv(l, v);
      else if (v.length === 9) gl.uniformMatrix3fv(l, false, v);
      else gl[`uniform${v.length}fv`](l, v);
    }
    let unit = 0;
    this.tex = (n, t) => { if (!loc[n]) return; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc[n], unit++); };
    this.tex('uState', this.state);
    if (loc.uBaked) gl.uniform1f(loc.uBaked, this.baked ? 1 : 0);
    if (this.baked) this.tex('tDune', this.dune.tex);
    else if (loc.tDune) gl.uniform1i(loc.tDune, 0);
    return loc;
  }

  render(dt, { camera, pose, car, env, field, gate, whip, flagDir, braking, cut }) {
    if (!this.ok || !this.t) return;
    const gl = this.gl, T = this.t;
    this.time += dt;
    this.#syncState(pose.pos);
    const e = camera.matrixWorld.elements, rot = [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]];
    const c = new THREE.Matrix4().makeRotationFromQuaternion(pose.quat).elements;
    const ty = Math.tan((camera.fov * Math.PI) / 360);
    const i = (this.frameNo++ % 8) + 1;
    const now = { uCam: camera.position.toArray(), uRot: rot, uTan: [ty * camera.aspect, ty], uCarPos: pose.pos.toArray(), uCarRot: [c[0], c[1], c[2], c[4], c[5], c[6], c[8], c[9], c[10]] };
    if (cut || this.cut || !this.prev) { this.prev = now; this.noHist = true; }
    this.cut = false;
    const P = this.prev, mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    let nb = 0;
    for (const p of this.puffs) {
      const t = p.age / 3.4, r = 0.3 + 1.5 * Math.sqrt(p.age) * 0.75, d = p.d * Math.min(1, p.age * 9) * (1 - t) ** 1.5 * Math.min(1.5, 0.75 / r);
      if (d < 0.004) continue;
      this.blob.set([p.x, p.y + r * 0.3, p.z, 1 / (r * r)], nb * 4);
      this.blobD[nb++] = d;
      [p.x, p.y + r * 0.3, p.z].forEach((v, a) => { mn[a] = Math.min(mn[a], v - r * 2); mx[a] = Math.max(mx[a], v + r * 2); });
    }
    const wheel = car.wheels.flatMap((w, k) => [SPEC.mountY - pose.len[k], w.steer, pose.spin[k] % (Math.PI * 2), braking ? 1 : 0]);
    this.u = {
      ...now, uJit: [halton(i, 2) - 0.5, halton(i, 3) - 0.5], uRes: [T.main.w, T.main.h], uTime: this.time % 600,
      uAdapt: 1 + 0.55 * (1 - (env.adapt ?? 1)), uMoist: field.p.moisture, uSun: env.sunDir.toArray(), uAir: [env.time.dust, env.time.fog, env.time.key],
      uWheel: wheel, uStateC: [pose.pos.x, pose.pos.z], uBlob: this.blob, uBlobD: this.blobD, uBlobMin: mn, uBlobMax: mx, uBlobN: nb,
      uPreRes: [T.pre.w, T.pre.h], uWhip: whip.toArray(), uFlagU: flagDir.toArray(), uGate: gate,
      uPCam: P.uCam, uPRot: P.uRot, uPTan: P.uTan, uPCarPos: P.uCarPos, uPCarRot: P.uCarRot, uCut: this.noHist ? 0 : 1,
      uOut: [this.canvas.width, this.canvas.height], uBlur: dt > 0 ? Math.min(1.4, 0.011 / dt) : 0,
    };
    const jit = this.u.uJit;
    this.u.uJit = [T.pre.w, T.pre.h];
    this.#use('pre', T.pre); gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.u.uJit = jit;
    this.#use('main', T.main); this.tex('tPre', T.pre.tex); gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.#use('vol', T.vol); this.tex('tMain', T.main.tex); gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.#use('taa', T.a); this.tex('tMain', T.main.tex); this.tex('tVol', T.vol.tex); this.tex('tPrev', T.b.tex); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, T.a.tex); gl.generateMipmap(gl.TEXTURE_2D);
    this.#use('final', null); this.tex('tHdr', T.a.tex); gl.drawArrays(gl.TRIANGLES, 0, 3);
    [T.a, T.b] = [T.b, T.a];
    this.noHist = false;
    this.prev = now;
  }
}
