// 全パス共通の数式: 乱数、砂丘の高さ、大気。
import { WIND_X, WIND_Z } from '../sand/dunes.js';

export const BLOBS = 28;

export const COMMON = /* glsl */ `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
#define PI 3.14159265359
#define sat(x) clamp(x, 0.0, 1.0)
uniform vec3 uCam; uniform mat3 uRot; uniform vec2 uTan, uJit, uRes;
uniform float uTime, uAdapt, uMoist;
uniform vec3 uSun, uAir; // 太陽の向き / 砂塵の量, 霞, 露出の基準
uniform vec3 uCarPos; uniform mat3 uCarRot; uniform vec4 uWheel[4];
uniform sampler2D uState; uniform vec2 uStateC;
uniform vec4 uBlob[${BLOBS}]; uniform float uBlobD[${BLOBS}]; uniform vec3 uBlobMin, uBlobMax; uniform int uBlobN;

const vec2 WIND = vec2(${WIND_X}, ${WIND_Z});
float sq(float x) { return x * x; }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float hash1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float hash3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y);
}
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec2 p) { float a = 0.0, w = 0.53; for (int i = 0; i < 4; i++) { a += w * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; w *= 0.5; } return a; }

// ---- 砂丘。物理と同じ整数の乱数を使うので、同じ場所に同じ砂丘が立つ ----
float ih(ivec2 p, int s) {
  uint h = uint(p.x) * 374761393u ^ uint(p.y) * 668265263u ^ uint(s) * 1274126177u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h = (h ^ (h >> 16)) * 2246822519u;
  return float(h ^ (h >> 15)) * 2.3283064365e-10;
}
float vn(vec2 p, int s) {
  vec2 fl = floor(p), f = p - fl; ivec2 i = ivec2(fl);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = ih(i, s), b = ih(i + ivec2(1, 0), s), c = ih(i + ivec2(0, 1), s), d = ih(i + ivec2(1, 1), s);
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}
float duneProfile(float phase, float H, float L) {
  float f = fract(phase), lee = clamp(H / (L * 0.63707026), 0.06, 0.45), crest = 1.0 - lee, k = min(0.7, 0.35 * H);
  float t = f / crest;
  float up = t < 1.0 ? 0.45 * t + 0.55 * t * t * (3.0 - 2.0 * t) : 1.0 + 0.45 * (t - 1.0);
  float h = smin(H * up, H * (1.0 - (f - crest) / lee), k);
  h = smax(h, -H * f / lee, k);
  return smax(h, H * 0.45 * (f - 1.0) / crest, k);
}
float duneBig(vec2 p) {
  float u = dot(p, WIND), v = dot(p, vec2(-WIND.y, WIND.x));
  float warp = (vn(vec2(u / 310.0, v / 190.0), 7) - 0.5) * 1.25 + (vn(vec2(u / 150.0, v / 74.0), 8) - 0.5) * 0.34;
  float H = 1.6 + 17.5 * pow(vn(vec2(u / 240.0, v / 105.0), 9), 1.35);
  return (vn(p / 420.0, 12) - 0.5) * 9.0 + duneProfile(u / 118.0 + warp, H, 118.0);
}
float duneSmall(vec2 p) {
  float u = dot(p, WIND), v = dot(p, vec2(-WIND.y, WIND.x));
  float h2 = 2.1 * max(0.0, vn(vec2(u / 120.0, v / 90.0), 11) - 0.35);
  float h = (vn(p / 11.0, 13) - 0.5) * 0.22;
  return h + duneProfile(u / 33.0 + (vn(vec2(u / 80.0, v / 46.0), 10) - 0.5) * 1.5, h2 + 0.05, 33.0);
}
float dune(vec2 p) { return duneBig(p) + duneSmall(p); }

// 物理が動かした砂。r: 式との高さの差, g: 乱れ+締まり, ba: 轍の向き
const float SW = 153.6;
float stateW(vec2 p) { vec2 d = abs(p - uStateC); return 1.0 - smoothstep(52.0, 68.0, max(d.x, d.y)); }
vec4 stateAt(vec2 p) { return texture(uState, (p / 0.2 + 1536.5) / 768.0); }
vec4 stateSmooth(vec2 p) { // 3 次 B スプライン
  vec2 g = p / 0.2 + 1536.0, i = floor(g), f = g - i, f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 a = w0 + w1, b = w2 + w3, pa = (i - 1.0 + w1 / a + 0.5) / 768.0, pb = (i + 1.0 + w3 / b + 0.5) / 768.0;
  return (texture(uState, pa) * a.x + texture(uState, vec2(pb.x, pa.y)) * b.x) * a.y + (texture(uState, vec2(pa.x, pb.y)) * a.x + texture(uState, pb) * b.x) * b.y;
}
// 同じ式を最初に一度だけ解いた控え(30cm 刻み)。大まかに歩くときだけ使う
uniform sampler2D tDune; uniform float uBaked;
float duneC(vec2 p) { return uBaked > 0.5 && max(abs(p.x), abs(p.y)) < 306.0 ? textureLod(tDune, p / 614.4 + 0.5, 0.0).r : dune(p); }
float groundC(vec2 p) { float w = stateW(p); return duneC(p) + (w > 0.0 ? stateAt(p).r * w : 0.0); }
float ground(vec2 p) { float w = stateW(p); return dune(p) + (w > 0.0 ? stateAt(p).r * w : 0.0); }

// ---- 大気 ----
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6), OZ = vec3(0.65e-6, 1.88e-6, 0.085e-6), SUN_E = vec3(21.0, 20.2, 19.4);
float airmass(float mu, float X) { return 1.0 / (mu + exp(-mu * X * 0.35) / X); }
vec3 sunT(float h, float mu) {
  float am = airmass(mu, 35.0), aM = airmass(mu, 82.0), ao = 1.0 / sqrt(1.0 - (1.0 - mu * mu) * 0.992);
  return exp(-(BR * 8000.0 * exp(-h / 8000.0) * am + vec3(5.6e-6, 5.5e-6, 5.5e-6) * uAir.x * 1500.0 * exp(-h / 1500.0) * aM + OZ * 15000.0 * ao));
}
vec3 sky(vec3 d, int N) {
  float mu = max(d.y, 0.002), c = dot(normalize(vec3(d.x, max(d.y, 0.0), d.z)), uSun);
  float pr = 0.0596831 * (1.0 + c * c);
  float pm = 0.82 * 0.4816 / (4.0 * PI * pow(1.5184 - 1.44 * c, 1.5)) + 0.18 * 0.96 / (4.0 * PI * pow(1.04 - 0.4 * c, 1.5));
  float L = sqrt(4.0597e13 * mu * mu + 1.02504e12) - 6371060.0 * mu;
  vec3 od = vec3(0.0), o = vec3(0.0), ms = vec3(5.2e-6, 4.7e-6, 3.9e-6) * uAir.x, me = vec3(5.6e-6, 5.5e-6, 5.5e-6) * uAir.x;
  float last = 0.0;
  for (int i = 0; i < N; i++) {
    float b = pow(float(i + 1) / float(N), 2.2) * L, t = (last + b) * 0.5, dt = b - last; last = b;
    float h = 60.0 + t * mu + t * t * (1.0 - mu * mu) / 12742000.0;
    float er = exp(-h / 8000.0), em = exp(-h / 1500.0), eo = max(0.0, 1.0 - abs(h - 25000.0) / 15000.0);
    vec3 ex = BR * er + me * em + OZ * eo, mid = exp(-(od + ex * dt * 0.5));
    vec3 T = sunT(h, max(0.02, (6371060.0 * uSun.y + t * c) / (6371000.0 + h)));
    o += SUN_E * mid * ((BR * er * pr + ms * em * pm) * T + (BR * er + ms * em) * 0.055 * (0.35 + 0.65 * (uSun.y + 0.12))) * dt;
    od += ex * dt;
  }
  return o;
}
`;

/** 頂点は 3 つしかないので、光の全体量はここで丁寧に積分して渡す */
export const VERT = `${COMMON}
flat out vec3 vSun, vA0, vAx, vAy, vAz, vGround; flat out float vExpo;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
  vec3 E = sunT(60.0, uSun.y) * SUN_E, S = vec3(0.0);
  vSun = E / PI;
  vec3 a = vec3(0.0), x = a, y = a, z = a;
  const int N = 72;
  vec3 al = vec3(0.46, 0.235, 0.105);
  for (int i = 0; i < N; i++) {
    float h = (float(i) + 0.5) / float(N), r = sqrt(1.0 - h * h), g = float(i) * 2.399963;
    vec3 d = vec3(cos(g) * r, h, sin(g) * r), L = sky(d, 14) / float(2 * N);
    S += L * h * 4.0 * PI; a += L; x += L * d.x; y += L * d.y; z += L * d.z;
  }
  vGround = al / PI * (E * uSun.y * 0.8 + S);
  a += vGround * 0.5; y -= vGround * 0.25;
  vA0 = a; vAx = x * 2.0; vAy = y * 2.0; vAz = z * 2.0;
  vExpo = uAir.z / lum(al / PI * (E * max(0.3, uSun.y) + S)) * uAdapt;
}`;

export const LIGHT = /* glsl */ `
flat in vec3 vSun, vA0, vAx, vAy, vAz, vGround; flat in float vExpo;
vec3 ambient(vec3 n) { return max(vec3(0.0), vA0 + vAx * n.x + vAy * n.y + vAz * n.z); }
vec3 fog(vec3 c, vec3 d, float t) {
  float dy = clamp(d.y * t * 0.03, -6.0, 30.0);
  float layer = exp(-max(uCam.y, -4.0) * 0.03) * (abs(dy) > 1e-3 ? (1.0 - exp(-dy)) / dy : 1.0);
  vec3 ex = exp(-t * uAir.y * (0.45 + 1.5 * layer) * vec3(0.86, 1.0, 1.24));
  if (ex.g > 0.985) return c;
  return c * ex + sky(normalize(vec3(d.x, max(d.y, 0.0) * 0.5 + 0.02, d.z)), 7) * (1.0 - ex) * 0.94;
}
vec3 rayDir(vec2 px) { vec2 q = (px / uRes * 2.0 - 1.0) * uTan; return normalize(uRot * vec3(q, -1.0)); }
`;

/** 砂煙。車が巻き上げた塊の並びを、数式のノイズで崩して濃さにする */
export const DUST = /* glsl */ `
float blobs(vec3 p) {
  float s = 0.0;
  for (int i = 0; i < ${BLOBS}; i++) {
    if (i >= uBlobN) break;
    vec3 q = p - uBlob[i].xyz; q.y *= 1.25;
    s += uBlobD[i] * exp(-dot(q, q) * uBlob[i].w);
  }
  return s;
}
vec2 boxHit(vec3 o, vec3 d, vec3 a, vec3 b) {
  vec3 i = 1.0 / d, u = (a - o) * i, v = (b - o) * i, m = min(u, v), M = max(u, v);
  return vec2(max(max(m.x, m.y), m.z), min(min(M.x, M.y), M.z));
}
float dustShade(vec3 p) {
  if (uBlobN == 0) return 1.0;
  vec2 h = boxHit(p, uSun, uBlobMin, uBlobMax);
  if (h.y <= max(h.x, 0.0)) return 1.0;
  float a = max(h.x, 0.0), s = (h.y - a) / 4.0, o = 0.0;
  for (int i = 0; i < 4; i++) o += blobs(p + uSun * (a + s * (float(i) + 0.5)));
  return exp(-o * s * 0.75);
}
`;
