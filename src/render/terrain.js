// 砂丘の描画。CDLOD(連続的に詳細度が変わる四分木)で、シミュレーションの
// 高さ場をそのまま頂点とピクセルの両方から参照する。
import * as THREE from 'three';
import { BLOCK } from '../sand/SandField.js';
import { MACRO_CELL, MACRO_N, WIND_X, WIND_Z } from '../sand/dunes.js';
import { ENV_GLSL } from './env.js';

const LEVELS = 11;
const LEAF = 6.4;
const RANGE0 = 26;
const MAX_NODES = 1600;

export const heightGLSL = (field) => /* glsl */ `
uniform highp sampler2D uHeight;
uniform highp sampler2D uMacro;
const float CELL = ${field.cell.toFixed(3)};
const float GN = ${field.n.toFixed(1)};
const float MC = ${MACRO_CELL.toFixed(2)};
const float MN = ${MACRO_N.toFixed(1)};
float bil(highp sampler2D t, vec2 g) {
  ivec2 i = ivec2(floor(g));
  vec2 f = fract(g);
  float a = mix(texelFetch(t, i, 0).r, texelFetch(t, i + ivec2(1, 0), 0).r, f.x);
  float b = mix(texelFetch(t, i + ivec2(0, 1), 0).r, texelFetch(t, i + ivec2(1, 1), 0).r, f.x);
  return mix(a, b, f.y);
}
bool inField(vec2 g) { return all(greaterThan(g, vec2(3.0))) && all(lessThan(g, vec2(GN - 4.0))); }
float heightAt(vec2 p) {
  vec2 g = p / CELL + GN * 0.5;
  if (inField(g)) return bil(uHeight, g);
  return bil(uMacro, clamp(p / MC + MN * 0.5, vec2(0.0), vec2(MN - 1.01)));
}
`;

const vertexShader = (field) => /* glsl */ `
attribute vec4 iNode; // xz, 大きさ, レベル
uniform vec3 uEye; // xz と、地面からの高さ
uniform float uGrid;
varying vec3 vWorld;
${heightGLSL(field)}
void main() {
  vec2 g = position.xz;
  vec2 p = iNode.xy + g / uGrid * iNode.z;
  float dist = length(vec3(p - uEye.xz, uEye.y));
  float range = ${RANGE0.toFixed(1)} * exp2(iNode.w);
  float morph = clamp((dist / range - 0.72) / 0.24, 0.0, 1.0);
  g -= fract(g * 0.5) * 2.0 * morph;
  p = iNode.xy + g / uGrid * iNode.z;
  vWorld = vec3(p.x, heightAt(p), p.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const fragmentShader = (field, linear) => /* glsl */ `
varying vec3 vWorld;
${linear ? '#define LINEAR_FLOAT' : ''}
uniform sampler2D uAttr, uRipple, uGrain, uClump, uTrack;
uniform highp sampler2D uCarDepth;
uniform mat4 uCarMatrix, uCarInv;
uniform vec2 uWind, uTrackCenter;
uniform float uGlint, uWindPower, uView, uMoist, uRepose;
${heightGLSL(field)}
${ENV_GLSL}

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// 近距離用: 3次Bスプラインで高さと勾配を求める(格子の折れ目が見えない)
vec3 smoothHeight(vec2 g) {
  ivec2 b = ivec2(floor(g));
  vec2 t = fract(g), t2 = t * t, t3 = t2 * t;
  vec4 wx = vec4(1.0 - 3.0 * t.x + 3.0 * t2.x - t3.x, 3.0 * t3.x - 6.0 * t2.x + 4.0, -3.0 * t3.x + 3.0 * t2.x + 3.0 * t.x + 1.0, t3.x) / 6.0;
  vec4 wy = vec4(1.0 - 3.0 * t.y + 3.0 * t2.y - t3.y, 3.0 * t3.y - 6.0 * t2.y + 4.0, -3.0 * t3.y + 3.0 * t2.y + 3.0 * t.y + 1.0, t3.y) / 6.0;
  vec4 dx = vec4(-1.0 + 2.0 * t.x - t2.x, 3.0 * t2.x - 4.0 * t.x, -3.0 * t2.x + 2.0 * t.x + 1.0, t2.x) / 2.0;
  vec4 dy = vec4(-1.0 + 2.0 * t.y - t2.y, 3.0 * t2.y - 4.0 * t.y, -3.0 * t2.y + 2.0 * t.y + 1.0, t2.y) / 2.0;
  vec3 r = vec3(0.0);
  for (int j = 0; j < 4; j++) {
    vec4 h = vec4(
      texelFetch(uHeight, b + ivec2(-1, j - 1), 0).r, texelFetch(uHeight, b + ivec2(0, j - 1), 0).r,
      texelFetch(uHeight, b + ivec2(1, j - 1), 0).r, texelFetch(uHeight, b + ivec2(2, j - 1), 0).r);
    float a = dot(h, wx);
    r += vec3(a * wy[j], dot(h, dx) * wy[j], a * dy[j]);
  }
  return vec3(r.x, r.yz / CELL);
}
// 影や遮蔽に使う速い参照。対応環境ではハードウェア補間を使う
float heightFast(vec2 p) {
#ifdef LINEAR_FLOAT
  return texture2D(uHeight, (p / CELL + GN * 0.5 + 0.5) / GN).r;
#else
  return heightAt(p);
#endif
}
vec2 gradFast(vec2 p, float s) {
  return vec2(heightFast(p + vec2(s, 0)) - heightFast(p - vec2(s, 0)), heightFast(p + vec2(0, s)) - heightFast(p - vec2(0, s))) / (2.0 * s);
}
vec2 gradAt(vec2 p, float s) {
  return vec2(heightAt(p + vec2(s, 0)) - heightAt(p - vec2(s, 0)), heightAt(p + vec2(0, s)) - heightAt(p - vec2(0, s))) / (2.0 * s);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

// 車の影。遮るものから離れるほど輪郭がぼける
float carShadow(vec3 w) {
  vec4 q = uCarMatrix * vec4(w, 1.0);
  vec3 c = q.xyz * 0.5 + 0.5;
  if (any(lessThan(c.xy, vec2(0.02))) || any(greaterThan(c.xy, vec2(0.98)))) return 1.0;
  float a0 = ign(gl_FragCoord.xy) * 6.2831853;
  // 低い太陽では影の範囲が奥の限界を越える。何もない所を影と間違えないよう手前で止める
  float z = min(c.z - 0.0007, 0.9995), block = 0.0, nb = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = a0 + float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 8.0) * 0.012;
    float d = texture2D(uCarDepth, c.xy + vec2(cos(a), sin(a)) * r).r;
    if (d < z) { block += d; nb += 1.0; }
  }
  if (nb < 0.5) return 1.0;
  float pen = clamp((z - block / nb) * 39.0 * 0.0009 * 1.6, 0.0006, 0.012);
  float s = 0.0;
  for (int i = 0; i < 18; i++) {
    float a = a0 + float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 18.0) * pen;
    s += step(z, texture2D(uCarDepth, c.xy + vec2(cos(a), sin(a)) * r).r);
  }
  return s / 18.0;
}
vec3 ramp(float t) {
  vec3 a = vec3(0.02, 0.10, 0.18), b = vec3(0.03, 0.38, 0.40), c = vec3(0.95, 0.68, 0.16), d = vec3(0.85, 0.12, 0.04);
  t = clamp(t, 0.0, 1.0) * 3.0;
  return t < 1.0 ? mix(a, b, t) : t < 2.0 ? mix(b, c, t - 1.0) : mix(c, d, t - 2.0);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

void main() {
  vec2 p = vWorld.xz;
  vec3 V = cameraPosition - vWorld;
  float dist = length(V);
  V /= dist;
  vec2 g = p / CELL + GN * 0.5;
  bool in0 = inField(g);

  float px = dist * 0.0011 / max(abs(V.y), 0.1);
  vec2 grad;
  if (in0 && dist < 70.0) {
    vec2 near = smoothHeight(g).yz;
    grad = dist > 45.0 ? mix(near, gradFast(p, max(CELL, px)), (dist - 45.0) / 25.0) : near;
  } else {
    grad = in0 ? gradFast(p, max(CELL, px)) : gradAt(p, MC * 0.5);
  }
  float slope = length(grad);
  vec3 at = in0 ? texture2D(uAttr, (g + 0.5) / GN).rgb : vec3(0.0);
  float comp = at.r, flow = at.b;
  vec4 big = texture2D(uNoise, p * 0.0061);
  vec4 mid = texture2D(uNoise, p * 0.047 + 0.37);
  // 乱れた範囲の縁を不規則に崩す
  float worn = smoothstep(0.12, 0.62, at.g + (mid.a - 0.5) * 0.35 * step(0.004, at.g));
  if (worn > 0.03 && dist < 70.0) grad += (grad - gradFast(p, 0.9)) * worn * 0.35 * (1.0 - smoothstep(40.0, 70.0, dist));

  // ---- 細部の凹凸(勾配として足し合わせる)----
  vec2 dg = vec2(0.0);
  float cav = 0.0; // くぼみ具合。環境光と色に使う
  float lee = smoothstep(0.42, 0.58, slope);
  float calm = (1.0 - worn) * (1.0 - lee) * (1.0 - uMoist * 0.75);

  // 風紋: 風の座標系で参照し、大きなノイズで蛇行させる
  mat2 W = mat2(uWind.x, -uWind.y, uWind.y, uWind.x);
  vec2 wp = W * p;
  vec2 bend = (big.rg - 0.5) * 4.0 + (mid.rg - 0.5) * 0.35;
  float ampR = calm * (0.35 + 0.85 * smoothstep(0.3, 0.62, big.b * 0.6 + mid.b * 0.4));
  vec4 r1 = texture2D(uRipple, (wp + bend) / 5.1);
  vec4 r2 = texture2D(uRipple, (rot(0.16) * wp + bend * 1.7) / 7.9 + 0.31);
  float pick = smoothstep(0.42, 0.58, mid.g);
  vec3 rp = mix(r1.rgb, vec3(rot(-0.16) * (r2.rg - 0.5) + 0.5, r2.b), pick) - 0.5;
  // 遠くまで残る大きな波紋
  vec3 r3 = texture2D(uRipple, (rot(-0.09) * wp + bend * 3.0) / 41.0 + 0.11).rgb - 0.5;
  vec2 rg = (rp.xy * 0.4 * ampR + r3.xy * 0.13 * calm);
  dg += vec2(rg.x * uWind.x - rg.y * uWind.y, rg.x * uWind.y + rg.y * uWind.x);
  cav += -rp.z * ampR * 0.5 - r3.z * calm * 0.16;

  // 風下斜面を流れ落ちた砂の舌
  if (lee > 0.0) {
    vec2 q = vec2(wp.y * 0.09 + (mid.r - 0.5) * 0.05, wp.x * 0.012);
    vec4 t0 = texture2D(uNoise, q), t1 = texture2D(uNoise, q + vec2(0.004, 0.0));
    float tongue = (t1.r - t0.r) * 9.0 * lee * (1.0 - worn * 0.5);
    dg += vec2(-uWind.y, uWind.x) * tongue * 0.55;
    cav -= (t0.r - 0.5) * lee * 0.5;
  }

  // 荒れた砂の塊。踏み固められた所では弱まる
  float loose = worn * (1.0 - comp * 0.55) + flow * 0.4;
  if (loose > 0.01) {
    vec4 c1 = texture2D(uClump, p / 1.45), c2 = texture2D(uClump, rot(1.1) * p / 0.47);
    vec2 g2 = (c2.rg - 0.5) * rot(1.1);
    dg += ((c1.rg - 0.5) * 0.85 + g2 * 0.6) * loose;
    cav -= ((c1.b - 0.5) * 1.1 + (c2.b - 0.5) * 0.6) * loose;
  }

  // 砂粒
  float grainFade = 1.0 - smoothstep(3.0, 16.0, dist);
  vec4 gr = texture2D(uGrain, p / 0.42);
  vec4 gr2 = texture2D(uGrain, rot(0.7) * p / 1.31);
  dg += ((gr.rg - 0.5) * 0.85 + (gr2.rg - 0.5) * rot(0.7) * 0.55) * (0.75 + 0.5 * loose) * mix(0.35, 1.0, grainFade);

  // タイヤの刻印
  float imprint = 0.0;
  vec2 td = abs(p - uTrackCenter);
  float tf = (1.0 - smoothstep(19.0, 24.0, max(td.x, td.y))) * (1.0 - smoothstep(12.0, 26.0, dist)) * smoothstep(0.0, 0.25, at.g);
  if (tf > 0.0) {
    const float TS = 0.0125, TW = 51.2;
    float e = max(TS, px * 0.8);
    float tc = texture2D(uTrack, p / TW).r;
    vec2 tg = vec2(texture2D(uTrack, (p + vec2(e, 0)) / TW).r - texture2D(uTrack, (p - vec2(e, 0)) / TW).r,
                   texture2D(uTrack, (p + vec2(0, e)) / TW).r - texture2D(uTrack, (p - vec2(0, e)) / TW).r);
    dg += tg / (2.0 * e) * 0.058 * tf;
    imprint = (0.5 - tc) * tf;
    cav += imprint * 1.6;
  }

  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  vec2 full = grad + dg;
  vec3 n = normalize(vec3(-full.x, 1.0, -full.y));

  // ---- 影 ----
  float shade = duneShade(vWorld) * (dist < 70.0 ? dustShade(vWorld) : 1.0);
  float sun = shade * carShadow(vWorld + N * 0.01);
  if (in0 && dist < 48.0 && sun > 0.01) {
    float occ = 0.0;
    vec2 sd = uSunDir.xz;
    float jit = 0.6 + 0.8 * ign(gl_FragCoord.xy);
    for (int i = 0; i < 8; i++) {
      float t = 0.07 * (float(i) + jit) * (1.0 + 0.2 * float(i));
      float h = heightFast(p + sd * t) - (vWorld.y + uSunDir.y * t);
      occ = max(occ, h / (0.012 + 0.03 * t));
    }
    sun *= 1.0 - clamp(occ, 0.0, 1.0) * (1.0 - smoothstep(32.0, 48.0, dist));
  }
  // 風紋や塊が自分の陰に入る分
  float graze = clamp(uSunDir.y * 2.2, 0.0, 1.0);
  sun *= 1.0 - clamp(cav * mix(0.95, 0.35, graze), 0.0, 0.72);

  // ---- 色 ----
  vec3 albedo = mix(vec3(0.43, 0.205, 0.082), vec3(0.50, 0.275, 0.130), smoothstep(0.3, 0.7, big.r * 0.65 + mid.g * 0.35));
  // 風紋の谷には重く暗い粒、山には明るい粒が集まる
  albedo *= 1.0 + rp.z * ampR * 0.2 + r3.z * calm * 0.1;
  albedo *= 1.0 + (mid.a - 0.5) * 0.16 + (big.a - 0.5) * 0.18;
  // 掘り返された下の砂は湿り気を含んで少し濃い
  albedo = mix(albedo, albedo * vec3(0.86, 0.82, 0.79), worn * (0.45 + 0.55 * comp));
  albedo = mix(albedo, albedo * vec3(1.10, 1.09, 1.08), max(flow * 0.7, lee * (1.0 - worn) * 0.5));
  albedo *= 1.0 - imprint * 0.35;
  // 粒ごとの色(石英、長石、黒い重鉱物)
  float gt = (gr.a - 0.5) * 1.1 + (gr2.a - 0.5) * 0.7;
  albedo *= 1.0 + gt * mix(0.18, 0.62, grainFade);
  albedo *= mix(vec3(1.0), vec3(0.50, 0.46, 0.43), uMoist);

  // ---- 光 ----
  float nl = dot(n, uSunDir), nv = max(dot(n, V), 0.02);
  float ndl = max(nl, 0.0);
  // Oren–Nayar(粗さ 0.55)
  float s = dot(uSunDir, V) - ndl * nv;
  float t = s > 0.0 ? max(ndl, nv) : 1.0;
  float on = ndl * (0.79 + 0.38 * max(0.0, s) / max(t, 0.05));
  // 大きな面が太陽に背を向けているときは細部だけが光らないようにする
  float macro = smoothstep(-0.06, 0.1, dot(N, uSunDir));
  vec3 direct = uSunColor * on * sun * macro;
  // 砂粒の中を通った光が明暗の境目をわずかに赤くにじませる
  direct += uSunColor * vec3(0.10, 0.030, 0.008) * smoothstep(-0.25, 0.12, nl) * (1.0 - smoothstep(0.12, 0.5, nl)) * sun;

  float occl = 1.0 - clamp(cav * 0.85, -0.1, 0.62);
  if (in0 && dist < 60.0) {
    float m = (heightFast(p + vec2(0.45, 0)) + heightFast(p - vec2(0.45, 0)) + heightFast(p + vec2(0, 0.45)) + heightFast(p - vec2(0, 0.45))) * 0.25 - vWorld.y;
    occl *= 1.0 - clamp(m * 4.2, -0.08, 0.6) * (1.0 - smoothstep(40.0, 60.0, dist));
  }
  // 車体が空を遮る分
  vec3 cl = (uCarInv * vec4(vWorld, 1.0)).xyz;
  vec2 cd = max(abs(cl.xz) - vec2(0.62, 1.55), 0.0);
  float under = exp(-dot(cd, cd) * 3.2) * (1.0 - smoothstep(0.35, 1.6, -cl.y - 0.35)) * step(cl.y, 0.4);
  occl *= 1.0 - 0.8 * under;

  vec3 amb = ambientLight(n);
  // 周囲の砂からの照り返し
  vec3 bounce = albedo * uSunColor * max(uSunDir.y, 0.1) * (0.10 + 0.55 * (1.0 - N.y)) * (0.45 + 0.55 * shade) * (1.0 - under);
  vec3 col = albedo * (direct + (amb + bounce) * occl);

  // 鏡面反射。斜めから見た砂は白く光る
  vec3 H = normalize(uSunDir + V);
  float vh = max(dot(V, H), 0.0);
  float rough = mix(0.62, 0.34, uMoist);
  float a2 = pow(rough, 4.0);
  float nh = max(dot(n, H), 0.0);
  float D = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
  float F = 0.04 + 0.96 * pow(1.0 - vh, 5.0);
  col += uSunColor * PI * D * F * 0.25 / max(0.15, nv + ndl) * ndl * sun * 0.55;
  float fres = pow(1.0 - nv, 5.0) * 0.12;
  col += skyColor(normalize(vec3(-V.x, 0.25, -V.z))) * fres * occl * (0.4 + uMoist);

  // 石英の粒のきらめき
  if (dist < 22.0) {
    vec2 c = floor(p * 230.0);
    float r = hash(c);
    if (r > 0.991) {
      vec3 m = normalize(n + (vec3(hash(c + 1.3), hash(c + 2.7), hash(c + 4.1)) - 0.5) * 1.5);
      col += uSunColor * pow(max(dot(m, H), 0.0), 90.0) * sun * 4.0 * uGlint * (1.0 - smoothstep(7.0, 22.0, dist));
    }
  }

  // 地表を這う飛砂
  float along = dot(p, uWind), side = wp.y;
  float gust = texture2D(uNoise, vec2(along * 0.006 - uTime * 0.05, side * 0.007)).r;
  float st = texture2D(uNoise, vec2(along * 0.018 - uTime * 0.26, side * 0.16 + gust * 0.3)).r * 0.6
           + texture2D(uNoise, vec2(along * 0.05 - uTime * 0.6, side * 0.55 + gust)).a * 0.4;
  float drift = smoothstep(0.5, 0.78, st) * smoothstep(0.45, 0.7, gust) * uWindPower * (1.0 - uMoist);
  drift *= smoothstep(2.0, 14.0, dist) * (1.0 - smoothstep(120.0, 320.0, dist));
  col = mix(col, vec3(0.50, 0.30, 0.16) * (uSunColor * 0.6 * shade + ambientLight(vec3(0, 1, 0))), drift * 0.42);

  if (uView > 0.5) {
    float light = 0.25 + 0.75 * clamp(on * sun + 0.25, 0.0, 1.0);
    vec3 d;
    if (uView < 1.5) d = ramp(comp * 1.15);
    else if (uView < 2.5) d = ramp(pow(slope / uRepose, 2.2) * 0.92);
    else d = ramp(max(flow, worn * 0.3));
    float k = dot(uSunColor, vec3(0.333)) * 0.42;
    col = mix(col * 0.3, d * light * k, 0.86);
  }

  gl_FragColor = vec4(applyFog(col, vWorld, cameraPosition), 1.0);
}`;

function gridGeometry(cells) {
  const g = new THREE.InstancedBufferGeometry();
  const pos = [];
  const index = [];
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) pos.push(i, 0, j);
  const w = cells + 1;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * w + i;
      index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
    }
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  const nodes = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NODES * 4), 4);
  nodes.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('iNode', nodes);
  g.instanceCount = 0;
  return g;
}

export class TerrainView {
  constructor(renderer, scene, field, env, textures, track) {
    this.renderer = renderer;
    this.field = field;
    const n = field.n;
    const tex = (data, size, format, type) => {
      const t = new THREE.DataTexture(data, size, size, format, type);
      t.minFilter = t.magFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      return t;
    };
    this.heightTex = tex(field.S, n, THREE.RedFormat, THREE.FloatType);
    const linear = !!renderer.extensions.has('OES_texture_float_linear');
    if (linear) this.heightTex.minFilter = this.heightTex.magFilter = THREE.LinearFilter;
    this.attrTex = tex(field.attr, n, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.attrTex.minFilter = this.attrTex.magFilter = THREE.LinearFilter;
    this.macroTex = tex(field.macro, MACRO_N, THREE.RedFormat, THREE.FloatType);

    // 車の影だけを描く小さな深度マップ
    this.carTarget = new THREE.WebGLRenderTarget(2048, 2048, { depthTexture: new THREE.DepthTexture(2048, 2048, THREE.UnsignedIntType) });
    this.carCam = new THREE.OrthographicCamera(-5, 5, 5, -5, 1, 40);
    this.carCam.layers.set(1);
    this.carMatrix = new THREE.Matrix4();
    this.depthMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });

    this.uniforms = {
      ...env.uniforms,
      uHeight: { value: this.heightTex },
      uMacro: { value: this.macroTex },
      uAttr: { value: this.attrTex },
      uCarDepth: { value: this.carTarget.depthTexture },
      uCarMatrix: { value: this.carMatrix },
      uWind: { value: new THREE.Vector2(WIND_X, WIND_Z) },
      uWindPower: { value: 0.35 },
      uView: { value: 0 },
      uMoist: { value: 0 }, uGlint: { value: 1 },
      uRepose: { value: 0.65 },
      uEye: { value: new THREE.Vector3() },
      uRipple: { value: textures.ripple },
      uGrain: { value: textures.grain },
      uClump: { value: textures.clump },
      uTrack: { value: track.tex },
      uTrackCenter: { value: track.center },
      uCarInv: { value: new THREE.Matrix4() },
    };
    this.meshes = [32, 16].map((cells) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: { ...this.uniforms, uGrid: { value: cells } },
        vertexShader: vertexShader(field),
        fragmentShader: fragmentShader(field, linear),
      });
      const mesh = new THREE.Mesh(gridGeometry(cells), mat);
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    });
    this.frustum = new THREE.Frustum();
    this.box = new THREE.Box3();
    this.pv = new THREE.Matrix4();
    this.nodeCount = 0;
  }

  /** 地形全体を送り直す(生成直後、リセット時) */
  uploadAll() {
    this.heightTex.needsUpdate = true;
    this.attrTex.needsUpdate = true;
    this.field.dirty.fill(0);
  }

  /** 変化したブロックだけを GPU へ転送する */
  uploadDirty() {
    const { field, renderer } = this;
    const { dirty, bn, n } = field;
    const props = renderer.properties;
    const ht = props.get(this.heightTex).__webglTexture;
    const at = props.get(this.attrTex).__webglTexture;
    if (!ht || !at) return;
    const runs = [];
    for (let bz = 0; bz < bn; bz++) {
      for (let bx = 0; bx < bn; bx++) {
        if (!dirty[bz * bn + bx]) continue;
        const from = bx;
        while (bx < bn && dirty[bz * bn + bx]) {
          dirty[bz * bn + bx] = 0;
          field.syncAttr(bx, bz);
          bx++;
        }
        runs.push(from, bz, bx - from);
      }
    }
    if (!runs.length) return;
    const gl = renderer.getContext();
    const send = (texture, format, type, data) => {
      renderer.state.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, n);
      for (let q = 0; q < runs.length; q += 3) {
        const x = runs[q] * BLOCK;
        const y = runs[q + 1] * BLOCK;
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, runs[q + 2] * BLOCK, BLOCK, format, type, data);
      }
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    };
    send(ht, gl.RED, gl.FLOAT, field.S);
    send(at, gl.RGBA, gl.UNSIGNED_BYTE, field.attr);
  }

  renderCarShadow(scene, carPos, sunDir) {
    const cam = this.carCam;
    cam.position.copy(carPos).addScaledVector(sunDir, 20);
    cam.lookAt(carPos);
    cam.updateMatrixWorld();
    this.carMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const r = this.renderer;
    const prev = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    scene.overrideMaterial = this.depthMat;
    r.setRenderTarget(this.carTarget);
    r.clear();
    r.render(scene, cam);
    r.setRenderTarget(null);
    scene.overrideMaterial = null;
    r.shadowMap.autoUpdate = prev;
  }

  update(camera) {
    const eye = camera.position;
    const alt = Math.max(0, eye.y - this.field.heightAt(eye.x, eye.z));
    this.uniforms.uEye.value.set(eye.x, alt, eye.z);
    this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv);
    this.counts = [0, 0];
    this.arrays = this.meshes.map((m) => m.geometry.attributes.iNode.array);
    const root = LEAF * 2 ** (LEVELS - 1);
    this.#select(-root / 2, -root / 2, root, LEVELS - 1, eye, alt);
    this.meshes.forEach((m, k) => {
      m.geometry.instanceCount = this.counts[k];
      const a = m.geometry.attributes.iNode;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.counts[k] * 4);
      a.needsUpdate = true;
    });
    this.nodeCount = this.counts[0] + this.counts[1];
  }

  #within(x, z, size, eye, alt, range) {
    const dx = Math.max(x - eye.x, 0, eye.x - x - size);
    const dz = Math.max(z - eye.z, 0, eye.z - z - size);
    return dx * dx + dz * dz + alt * alt < range * range;
  }

  #visible(x, z, size) {
    this.box.min.set(x, -14, z);
    this.box.max.set(x + size, 34, z + size);
    return this.frustum.intersectsBox(this.box);
  }

  #add(kind, x, z, size, level) {
    if (!this.#visible(x, z, size) || this.counts[kind] >= MAX_NODES) return;
    this.arrays[kind].set([x, z, size, level], this.counts[kind]++ * 4);
  }

  #select(x, z, size, level, eye, alt) {
    if (!this.#within(x, z, size, eye, alt, RANGE0 * 2 ** level)) return false;
    if (!this.#visible(x, z, size)) return true;
    if (level === 0 || !this.#within(x, z, size, eye, alt, RANGE0 * 2 ** (level - 1))) {
      this.#add(0, x, z, size, level);
      return true;
    }
    const h = size / 2;
    for (let q = 0; q < 4; q++) {
      const cx = x + (q & 1) * h;
      const cz = z + (q >> 1) * h;
      if (!this.#select(cx, cz, h, level - 1, eye, alt)) this.#add(1, cx, cz, h, level);
    }
    return true;
  }
}
