// 空・太陽・砂丘の影。大気散乱を計算し、地形・車・砂煙すべてを同じ光で照らす。
import * as THREE from 'three';

export const TIMES = {
  dawn: { label: '朝', elev: 16, az: 222, dust: 1.5, fog: 0.00062, key: 0.3 },
  noon: { label: '昼', elev: 44, az: 140, dust: 1.1, fog: 0.00045, key: 0.33 },
  dusk: { label: '夕', elev: 7.5, az: 34, dust: 1.9, fog: 0.00075, key: 0.25 },
};

const SHADOW_N = 1024;
const SHADOW_CELL = 1.6;
const LUT_W = 128;
const LUT_H = 96;

// ---- 大気 ---------------------------------------------------------------
const RE = 6371e3, RA = 6451e3;
const BR = [5.8e-6, 13.5e-6, 33.1e-6], HR = 8000;
const OZ = [0.65e-6, 1.88e-6, 0.085e-6];
const SUN_E = [21, 20.2, 19.4];
const mieS = (d) => [5.2e-6 * d, 4.7e-6 * d, 3.9e-6 * d]; // 砂塵は青をいくらか吸収する
const mieE = (d) => [5.6e-6 * d, 5.5e-6 * d, 5.5e-6 * d];
const HM = 1500;

const toTop = (r, mu) => -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + RA * RA));

/** 高度 r、天頂角の余弦 mu の方向へ抜けるまでの透過率 */
function transmittance(r, mu, dust, steps = 10) {
  const L = toTop(r, mu);
  let dr = 0, dm = 0, dz = 0;
  for (let i = 0; i < steps; i++) {
    // 下層ほど細かく刻む
    const a = (i / steps) ** 2 * L, b = ((i + 1) / steps) ** 2 * L, t = (a + b) / 2;
    const h = Math.sqrt(r * r + t * t + 2 * r * mu * t) - RE;
    dr += Math.exp(-h / HR) * (b - a);
    dm += Math.exp(-h / HM) * (b - a);
    dz += Math.max(0, 1 - Math.abs(h - 25000) / 15000) * (b - a);
  }
  const me = mieE(dust);
  return [0, 1, 2].map((c) => Math.exp(-(BR[c] * dr + me[c] * dm + OZ[c] * dz)));
}

function skyRadiance(el, azCos, sunEl, dust, tTable) {
  const r0 = RE + 60;
  const mu = Math.sin(Math.max(el, 0.002));
  const muS = Math.sin(sunEl);
  const cosT = Math.cos(el) * Math.cos(sunEl) * azCos + Math.sin(el) * muS;
  const pr = (3 / (16 * Math.PI)) * (1 + cosT * cosT);
  const hg = (g) => (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * cosT) ** 1.5);
  const pm = 0.82 * hg(0.72) + 0.18 * hg(0.2);
  const L = toTop(r0, mu);
  const N = 22;
  const ms = mieS(dust), me = mieE(dust);
  const od = [0, 0, 0], out = [0, 0, 0];
  for (let i = 0; i < N; i++) {
    const a = (i / N) ** 2.2 * L, b = ((i + 1) / N) ** 2.2 * L, t = (a + b) / 2, dt = b - a;
    const r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * mu * t), h = r - RE;
    const er = Math.exp(-h / HR), em = Math.exp(-h / HM), eo = Math.max(0, 1 - Math.abs(h - 25000) / 15000);
    const muL = Math.max(-0.05, (r0 * muS + t * cosT) / r);
    const T = tTable(h, muL);
    for (let c = 0; c < 3; c++) {
      const ext = BR[c] * er + me[c] * em + OZ[c] * eo;
      const mid = Math.exp(-(od[c] + ext * dt * 0.5));
      const sca = BR[c] * er * pr + ms[c] * em * pm;
      // 多重散乱は等方的な底上げで近似する
      const multi = (BR[c] * er + ms[c] * em) * 0.055 * (0.35 + 0.65 * Math.max(0, muS + 0.12));
      out[c] += SUN_E[c] * mid * (sca * T[c] + multi) * dt;
      od[c] += ext * dt;
    }
  }
  return out;
}

export const ENV_GLSL = /* glsl */ `
uniform vec3 uSunDir, uSunColor;
uniform vec3 uSH[9];
uniform float uFog, uTime;
uniform sampler2D uShadeMap, uSky, uNoise, uDustMap;
uniform mat4 uDustMatrix;
#ifndef PI
#define PI 3.14159265359
#endif

vec3 skyColor(vec3 d) {
  float el = asin(clamp(d.y, -1.0, 1.0));
  float v = sqrt(clamp(el, 0.0, 1.5707) / 1.5707963);
  float c = dot(normalize(d.xz + vec2(1e-5, 0.0)), normalize(uSunDir.xz));
  float u = acos(clamp(c, -1.0, 1.0)) / PI;
  return texture2D(uSky, vec2((u * ${(LUT_W - 1).toFixed(1)} + 0.5) / ${LUT_W.toFixed(1)}, (v * ${(LUT_H - 1).toFixed(1)} + 0.5) / ${LUT_H.toFixed(1)})).rgb;
}
// 空と地面からの照り返し(球面調和関数)。値は放射照度/π
vec3 ambientLight(vec3 n) {
  return max(vec3(0.0),
    uSH[0] + uSH[1] * n.y + uSH[2] * n.z + uSH[3] * n.x
    + uSH[4] * (n.x * n.y) + uSH[5] * (n.y * n.z) + uSH[6] * (3.0 * n.z * n.z - 1.0)
    + uSH[7] * (n.x * n.z) + uSH[8] * (n.x * n.x - n.y * n.y));
}
vec3 applyFog(vec3 c, vec3 world, vec3 cam) {
  vec3 v = world - cam;
  float dist = length(v);
  vec3 d = v / max(dist, 1e-3);
  // 高度とともに薄くなる砂塵の層を、視線に沿って解析的に積分する
  const float K = 0.03;
  float y0 = max(cam.y, -4.0);
  float dy = clamp(d.y * dist * K, -6.0, 30.0);
  float layer = exp(-y0 * K) * (abs(dy) > 1e-3 ? (1.0 - exp(-dy)) / dy : 1.0);
  float od = dist * uFog * (0.45 + 1.5 * layer);
  vec3 ext = exp(-od * vec3(0.86, 1.0, 1.24));
  vec3 inscatter = skyColor(normalize(vec3(d.x, max(d.y, 0.0) * 0.5 + 0.02, d.z)));
  return c * ext + inscatter * (1.0 - ext) * 0.94;
}
float duneShade(vec3 p) {
  vec2 uv = p.xz / ${(SHADOW_N * SHADOW_CELL).toFixed(1)} + 0.5;
  if (any(lessThan(uv, vec2(0.002))) || any(greaterThan(uv, vec2(0.998)))) return 1.0;
  // 影の縁が階段状に見えないよう、4 点を平均する
  const float O = 0.0006;
  float top = 0.25 * (texture2D(uShadeMap, uv + vec2(O, O * 0.4)).r + texture2D(uShadeMap, uv + vec2(-O * 0.4, O)).r
    + texture2D(uShadeMap, uv + vec2(-O, -O * 0.4)).r + texture2D(uShadeMap, uv + vec2(O * 0.4, -O)).r);
  return smoothstep(-0.2, 0.26, p.y - top);
}
float duneShadeFast(vec3 p) {
  vec2 uv = p.xz / ${(SHADOW_N * SHADOW_CELL).toFixed(1)} + 0.5;
  if (any(lessThan(uv, vec2(0.002))) || any(greaterThan(uv, vec2(0.998)))) return 1.0;
  return smoothstep(-0.25, 0.35, p.y - texture2D(uShadeMap, uv).r);
}
// 砂煙に遮られて届く太陽光の割合。uDustMap は太陽から見た濃さと、奥行きの平均・ばらつき
float dustShade(vec3 p) {
  vec3 q = (uDustMatrix * vec4(p, 1.0)).xyz;
  vec2 e = abs(q.xy);
  if (max(e.x, e.y) > 1.0) return 1.0;
  vec3 m = texture2D(uDustMap, q.xy * 0.5 + 0.5).rgb;
  if (m.r < 0.004) return 1.0;
  float mean = m.g / m.r;
  float sd = sqrt(max(m.b / m.r - mean * mean, 0.0)) + 0.05;
  float behind = smoothstep(-1.5, 1.5, (q.z * 4.0 - mean) / sd);
  return exp(-m.r * behind * 0.62 * (1.0 - smoothstep(0.8, 1.0, max(e.x, e.y))));
}
`;

export class Environment {
  constructor(scene, field, textures) {
    this.field = field;
    this.shade = new Float32Array(SHADOW_N * SHADOW_N);
    this.shadeHalf = new Uint16Array(SHADOW_N * SHADOW_N);
    this.shadeTex = new THREE.DataTexture(this.shadeHalf, SHADOW_N, SHADOW_N, THREE.RedFormat, THREE.HalfFloatType);
    this.shadeTex.minFilter = this.shadeTex.magFilter = THREE.LinearFilter;
    this.lut = new Float32Array(LUT_W * LUT_H * 3);
    this.lutHalf = new Uint16Array(LUT_W * LUT_H * 4);
    this.skyTex = new THREE.DataTexture(this.lutHalf, LUT_W, LUT_H, THREE.RGBAFormat, THREE.HalfFloatType);
    this.skyTex.minFilter = this.skyTex.magFilter = THREE.LinearFilter;
    this.sunDir = new THREE.Vector3();
    this.uniforms = {
      uSunDir: { value: this.sunDir },
      uSunColor: { value: new THREE.Vector3() }, // 地表に届く直射の放射照度/π
      uSH: { value: Array.from({ length: 9 }, () => new THREE.Vector3()) },
      uFog: { value: 0.001 },
      uTime: { value: 0 },
      uShadeMap: { value: this.shadeTex },
      uSky: { value: this.skyTex },
      uNoise: { value: textures.noise },
      uDustMap: { value: null },
      uDustMatrix: { value: new THREE.Matrix4() },
    };
    this.groundColor = new THREE.Vector3();

    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(10, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: { ...this.uniforms, uGround: { value: this.groundColor }, uProbe: { value: 0 } },
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = position;
            vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
            gl_Position = p.xyww;
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vDir;
          uniform vec3 uGround;
          uniform float uProbe;
          ${ENV_GLSL}
          void main() {
            vec3 d = normalize(vDir);
            vec3 c = skyColor(d);
            float s = dot(d, uSunDir);
            if (d.y > 0.0) {
              // 高層の巻雲。上空の風に引き伸ばされ、太陽の近くで明るく透ける
              vec2 q = d.xz / (d.y + 0.16);
              q = mat2(0.87, 0.49, -0.49, 0.87) * q;
              vec2 w = (texture2D(uNoise, q * 0.045 + uTime * 0.00006).rg - 0.5) * 0.5;
              float a = texture2D(uNoise, q * vec2(0.035, 0.15) + w * 0.6).r;
              float b = texture2D(uNoise, q * vec2(0.13, 0.7) + w * 1.6).a;
              float cover = texture2D(uNoise, q * 0.018 + 0.3).g;
              float m = smoothstep(0.5, 0.95, a * 0.72 + b * 0.36) * smoothstep(0.42, 0.68, cover);
              m *= smoothstep(0.02, 0.24, d.y) * 0.62;
              float ph = 0.3 + 1.1 * pow(max(s, 0.0), 8.0);
              vec3 lit = uSunColor * ph * 0.62 + ambientLight(vec3(0, -1, 0)) * 0.3 + skyColor(vec3(d.x, 0.3, d.z)) * 0.35;
              c = mix(c, lit, m);
            }
            if (uProbe > 0.5) {
              // 反射用: 下半分は日の当たった砂、地平線には砂丘の輪郭を置く
              float az = atan(d.z, d.x);
              float ridge = 0.015 + 0.075 * texture2D(uNoise, vec2(az * 0.318, 0.37)).r;
              float g = 1.0 - smoothstep(ridge - 0.006, ridge + 0.006, d.y);
              float patchy = 0.72 + 0.5 * texture2D(uNoise, d.xz / (abs(d.y) + 0.1) * 0.05).g;
              vec3 ground = mix(uGround * patchy, skyColor(vec3(d.x, 0.02, d.z)), 0.45 * exp(-abs(d.y - ridge) * 14.0));
              c = mix(c, ground, g);
            } else {
              float disc = smoothstep(0.999955, 0.99997, s);
              c += uSunColor * 900.0 * disc * smoothstep(-0.02, 0.02, d.y);
            }
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    );
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    this.light = new THREE.DirectionalLight(0xffffff, 1);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(2048, 2048);
    const c = this.light.shadow.camera;
    c.left = c.bottom = -3.4;
    c.right = c.top = 3.4;
    c.near = 1;
    c.far = 30;
    this.light.shadow.bias = -0.0004;
    this.light.shadow.normalBias = 0.012;
    this.light.shadow.radius = 2.2;
    scene.add(this.light, this.light.target);
  }

  setTime(key) {
    const t = TIMES[key];
    this.key = key;
    this.time = t;
    const e = (t.elev * Math.PI) / 180;
    const a = (t.az * Math.PI) / 180;
    this.sunDir.set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a));
    const T = transmittance(RE + 60, Math.sin(e), t.dust, 40);
    this.sunE = T.map((v, c) => v * SUN_E[c]);
    this.uniforms.uSunColor.value.fromArray(this.sunE).multiplyScalar(1 / Math.PI);
    this.uniforms.uFog.value = t.fog;
    this.#bakeSky(e, t.dust);
    this.bakeShade();
  }

  #bakeSky(sunEl, dust) {
    // 太陽光の透過率を (高度, 角度) の表にしておく
    const TH = 24, TM = 48;
    const table = [];
    for (let i = 0; i < TH; i++) for (let j = 0; j < TM; j++) table.push(transmittance(RE + (i / (TH - 1)) ** 2 * 78000 + 5, -0.05 + (1.05 * j) / (TM - 1), dust));
    const look = (h, mu) => {
      const i = Math.min(TH - 1, Math.round(Math.sqrt(Math.max(0, h) / 78000) * (TH - 1)));
      const g = Math.min(TM - 1.001, Math.max(0, ((mu + 0.05) / 1.05) * (TM - 1)));
      const j = Math.floor(g), f = g - j;
      const p = table[i * TM + j], q = table[i * TM + j + 1];
      return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f];
    };
    const H = THREE.DataUtils.toHalfFloat;
    for (let j = 0; j < LUT_H; j++) {
      const el = (j / (LUT_H - 1)) ** 2 * (Math.PI / 2);
      for (let i = 0; i < LUT_W; i++) {
        const c = skyRadiance(el, Math.cos((i / (LUT_W - 1)) * Math.PI), sunEl, dust, look);
        const k = j * LUT_W + i;
        for (let q = 0; q < 3; q++) { this.lut[k * 3 + q] = c[q]; this.lutHalf[k * 4 + q] = H(c[q]); }
        this.lutHalf[k * 4 + 3] = H(1);
      }
    }
    this.skyTex.needsUpdate = true;
    this.#project();
  }

  skyAt(x, y, z) {
    const el = Math.asin(Math.max(0, Math.min(1, y)));
    const h = Math.hypot(x, z) || 1, s = Math.hypot(this.sunDir.x, this.sunDir.z);
    const c = (x * this.sunDir.x + z * this.sunDir.z) / (h * s);
    const i = Math.round((Math.acos(Math.max(-1, Math.min(1, c))) / Math.PI) * (LUT_W - 1));
    const j = Math.round(Math.sqrt(el / (Math.PI / 2)) * (LUT_H - 1));
    const k = (j * LUT_W + i) * 3;
    return [this.lut[k], this.lut[k + 1], this.lut[k + 2]];
  }

  /** 空と地面の明るさを 2 次の球面調和関数にまとめる */
  #project() {
    const albedo = [0.46, 0.235, 0.105];
    const N = 1600;
    const sky = [0, 0, 0];
    const dirs = [];
    for (let i = 0; i < N; i++) {
      const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), a = i * 2.399963;
      dirs.push([Math.cos(a) * r, y, Math.sin(a) * r]);
    }
    const w = (4 * Math.PI) / N;
    for (const [x, y, z] of dirs) if (y > 0) this.skyAt(x, y, z).forEach((v, c) => { sky[c] += v * y * w; });
    this.skyE = sky;
    // 起伏と影で、平均の照り返しは平地より少し暗い
    const ground = albedo.map((al, c) => (al / Math.PI) * (this.sunE[c] * this.sunDir.y * 0.8 + sky[c]));
    this.groundColor.fromArray(ground);
    const sh = Array.from({ length: 9 }, () => [0, 0, 0]);
    const basis = (x, y, z) => [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)];
    for (const [x, y, z] of dirs) {
      const L = y > 0 ? this.skyAt(x, y, z) : ground;
      const b = basis(x, y, z);
      for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) sh[k][c] += L[c] * b[k] * w;
    }
    const K = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274];
    const A = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25];
    sh.forEach((v, k) => this.uniforms.uSH.value[k].set(v[0], v[1], v[2]).multiplyScalar(K[k] * A[k]));
    // 日なたの砂が決まった明るさになるよう露出を合わせる
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const lit = albedo.map((al, c) => (al / Math.PI) * (this.sunE[c] * Math.max(0.3, this.sunDir.y) + sky[c]));
    this.exposure = this.time.key / lum(lit);
  }

  /** 太陽の方向へ地形をなぞり、影の天井の高さを求める */
  bakeShade() {
    const N = SHADOW_N;
    const { shade, sunDir, field } = this;
    const hl = Math.hypot(sunDir.x, sunDir.z);
    const dx = sunDir.x / hl;
    const dz = sunDir.z / hl;
    const alongX = Math.abs(dx) >= Math.abs(dz);
    const major = alongX ? dx : dz;
    const minor = (alongX ? dz : dx) / Math.abs(major);
    const step = Math.sign(major);
    const fall = (SHADOW_CELL / Math.abs(major)) * (sunDir.y / hl);
    const h = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h[j * N + i] = field.heightAt((i + 0.5 - N / 2) * SHADOW_CELL, (j + 0.5 - N / 2) * SHADOW_CELL);
    const at = (m, q) => (alongX ? q * N + m : m * N + q);
    for (let s = 0; s < N; s++) {
      const m = step > 0 ? N - 1 - s : s;
      const pm = m + step;
      for (let q = 0; q < N; q++) {
        if (s === 0) { shade[at(m, q)] = -100; continue; }
        const g = Math.max(0, Math.min(N - 1.001, q + minor));
        const q0 = Math.floor(g);
        const f = g - q0;
        const k0 = at(pm, q0);
        const k1 = at(pm, q0 + 1);
        const a = Math.max(shade[k0], h[k0]);
        const b = Math.max(shade[k1], h[k1]);
        shade[at(m, q)] = a + (b - a) * f - fall;
      }
    }
    // 稜線の標本化で影の縁が櫛状になるので、光と直交する向きにだけならす(影の長さは変わらない)
    const off = alongX ? N : 1;
    const src = this.shadeTmp || (this.shadeTmp = new Float32Array(N * N));
    for (let it = 0; it < 3; it++) {
      src.set(shade);
      for (let j = 2; j < N - 2; j++) for (let i = 2; i < N - 2; i++) {
        const k = j * N + i;
        if (src[k] < -50) continue;
        shade[k] = src[k] * 0.4 + (Math.max(src[k - off], src[k] - 1.5) + Math.max(src[k + off], src[k] - 1.5)) * 0.3;
      }
    }
    for (let k = 0; k < N * N; k++) this.shadeHalf[k] = THREE.DataUtils.toHalfFloat(shade[k]);
    this.shadeTex.needsUpdate = true;
  }

  shadeAt(x, y, z) {
    const N = SHADOW_N;
    const i = Math.round(x / SHADOW_CELL + N / 2 - 0.5);
    const j = Math.round(z / SHADOW_CELL + N / 2 - 0.5);
    if (i < 1 || j < 1 || i > N - 2 || j > N - 2) return 1;
    return Math.max(0, Math.min(1, (y - this.shade[j * N + i] + 0.3) / 0.8));
  }

  update(dt, carPos) {
    this.uniforms.uTime.value += dt;
    const lit = this.shadeAt(carPos.x, carPos.y + 0.4, carPos.z);
    this.lit = this.lit === undefined ? lit : this.lit + (lit - this.lit) * Math.min(1, dt * 8);
    // 日陰に入ると目が慣れるように、ゆっくり露出を上げる
    this.adapt = this.adapt === undefined ? lit : this.adapt + (lit - this.adapt) * Math.min(1, dt * 0.9);
    const m = Math.max(...this.sunE);
    this.light.color.setRGB(this.sunE[0] / m, this.sunE[1] / m, this.sunE[2] / m);
    this.light.intensity = m; // 砂丘と砂煙の影は、素材の側で画素ごとに掛ける
    this.light.target.position.copy(carPos);
    this.light.position.copy(carPos).addScaledVector(this.sunDir, 15);
  }

  get viewExposure() {
    return this.exposure * (1 + 0.55 * (1 - (this.adapt ?? 1)));
  }
}
