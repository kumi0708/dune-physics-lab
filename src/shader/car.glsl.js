// 車の形と塗装の数式。座標は物理と同じ(原点=重心, X=左, Y=上, Z=前)。
import { station } from '../render/carModel.js';

// ポリゴン版と同じ設計寸法を、25cm おきの断面の表にする
const NK = 21, Z0 = -2.5;
const f = (v) => v.toFixed(4);
const rows = Array.from({ length: NK }, (_, i) => station(Math.max(-2.08, Math.min(2.14, Z0 + i * 0.25))));
const table = (pick) => `vec4[](${rows.map((r) => `vec4(${pick.map((k) => f(r[k])).join(',')})`).join(',')})`;

export const CAR = /* glsl */ `
const vec4 KA[${NK}] = ${table([7, 4, 2, 5])}; // 屋根, 肩, 幅, 窓下幅
const vec4 KB[${NK}] = ${table([6, 1, 3, 8])}; // 屋根幅, 床, 最大幅の高さ, 膨らみ
void stat(float z, out vec4 a, out vec4 b) {
  float g = clamp((z - ${f(Z0)}) / 0.25, 1.0, ${(NK - 2).toFixed(1)}), i = floor(g + 0.5), t = g - i;
  vec3 w = vec3(0.5 * sq(0.5 - t), 0.75 - t * t, 0.5 * sq(0.5 + t));
  int k = int(i);
  a = KA[k - 1] * w.x + KA[k] * w.y + KA[k + 1] * w.z;
  b = KB[k - 1] * w.x + KB[k] * w.y + KB[k + 1] * w.z;
}
float box(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
float cap(vec3 p, vec3 a, vec3 b, float r) { vec3 q = p - a, d = b - a; return length(q - d * sat(dot(q, d) / dot(d, d))) - r; }
float cyl(float r, float x, float R, float h, float e) { vec2 q = vec2(r - R, abs(x) - h) + e; return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - e; }

float hull(vec3 p) {
  vec4 a, b; stat(p.z, a, b);
  float side = p.x - a.z + 0.05 * sq((p.y - b.z) / 0.42);
  float low = smax(smax(side, p.y - a.y - 0.012, 0.11), b.y - p.y, 0.09);
  vec2 n = normalize(vec2(a.x - a.y + 0.02, a.w - b.x));
  float top = (p.y - a.x - b.w * (1.0 - 0.9 * sq(p.x / b.x))) * 0.86;
  float cab = max(smax(dot(vec2(p.x - a.w, p.y - a.y), n), top, 0.12), b.y - p.y);
  float d = smin(low, cab, 0.05);
  d = smax(d, abs(p.z - 0.03) - 2.11, 0.12);
  // オーバーフェンダーと、くり抜いたホイールアーチ
  bool front = p.z > 0.0;
  float R = front ? 0.615 : 0.625;
  float r = length(vec2(p.z - (front ? 1.45 : -1.42), p.y + 0.1));
  float fen = smax(smax(r - R - 0.10, p.x - 1.105, 0.08), max(0.5 - p.x, -0.14 - p.y), 0.05);
  d = smin(d, fen, 0.15);
  float lip = max(abs(r - R - 0.012) - 0.016, max(abs(p.x - 1.085) - 0.03, -0.14 - p.y));
  d = min(d, lip - 0.008);
  return smax(d, -max(r - R, 0.46 - p.x), 0.012);
}

// 素材: 1 塗装 2 黒樹脂 3 鉄 4 ゴム 5 合金 6 橙 7 前照灯 8 尾灯 9 鏡 10 内張り
vec2 pick(vec2 a, float d, float m) { return d < a.x ? vec2(d, m) : a; }
vec3 toWheel(vec3 p, out float s) {
  int k = (p.z > 0.0 ? 0 : 2) + (p.x > 0.0 ? 0 : 1);
  vec4 w = uWheel[k];
  s = p.x > 0.0 ? 1.0 : -1.0;
  vec3 q = p - vec3(0.92 * s, w.x, p.z > 0.0 ? 1.45 : -1.42);
  float c = cos(w.y), n = sin(w.y);
  q.xz = vec2(q.x * c - q.z * n, q.x * n + q.z * c);
  return q;
}
vec2 wheel(vec3 p) {
  float s; vec3 q = toWheel(p, s);
  float bound = length(vec2(max(length(q.yz) - 0.48, 0.0), max(abs(q.x) - 0.2, 0.0)));
  if (bound > 0.12) return vec2(bound, 4.0);
  int k = (p.z > 0.0 ? 0 : 2) + (p.x > 0.0 ? 0 : 1);
  float c = cos(uWheel[k].z), n = sin(uWheel[k].z);
  q.yz = vec2(q.y * c + q.z * n, -q.y * n + q.z * c);
  float r = length(q.yz), a = atan(q.z, q.y), x = abs(q.x);
  // 山の高いオフロードタイヤ。V 字の溝と肩のブロック
  float lug = 26.0 / 6.2831853;
  float t = fract(a * lug + (q.x > 0.0 ? 0.5 : 0.0) + x * 2.6) - 0.5;
  float mid = smoothstep(0.0, 0.05, 0.30 - abs(t)) * smoothstep(0.004, 0.012, x) * smoothstep(0.004, 0.010, abs(x - 0.098));
  float tread = mid * 0.017 * smoothstep(0.38, 0.43, r);
  float tire = cyl(r, q.x, 0.456, 0.178, 0.058) - tread;
  tire = max(tire, 0.262 - r);
  tire += 0.003 * smoothstep(0.006, 0.0, abs(r - 0.36)) + 0.002 * smoothstep(0.005, 0.0, abs(r - 0.33));
  vec2 h = vec2(tire, 4.0);
  // ホイール: 7 本のツインスポーク
  float o = x - 0.115 - r * 0.16;
  float sa = (fract(a * 7.0 / 6.2831853 + 0.5) - 0.5) * 6.2831853 / 7.0;
  float sp = abs(abs(sin(sa) * r) - 0.024 - r * 0.05) - 0.012;
  float al = max(max(sp, abs(o) - 0.016), r - 0.25);
  al = min(al, max(abs(r - 0.248) - 0.012, x - 0.165));
  al = min(al, cyl(r, x - 0.10, 0.078, 0.03, 0.008));
  h = pick(h, al * 0.8, 5.0);
  float ba = (fract(a * 24.0 / 6.2831853) - 0.5) * 6.2831853 / 24.0;
  float ring = length(vec2(r - 0.272, x - 0.176)) - 0.013;
  h = pick(h, ring, 6.0);
  h = pick(h, length(vec3(r - 0.274, sin(ba) * r, x - 0.187)) - 0.0065, 5.0);
  h = pick(h, cyl(r, q.x, 0.18, 0.013, 0.004), 3.0);
  h.x *= 0.85;
  return h;
}
vec2 car(vec3 P) {
  vec3 p = vec3(abs(P.x), P.yz);
  vec2 h = vec2(hull(p) * 0.82, 1.0);
  // 屋根まわり
  if (p.y > 0.55) {
    float xi = clamp(floor(p.x / 0.185 + 0.5), 0.0, 2.0) * 0.185;
    vec3 q = p - vec3(xi, 1.215, 0.24);
    h = pick(h, box(p - vec3(0, 1.16, 0.2), vec3(0.47, 0.03, 0.05), 0.02), 2.0);
    float lamp = cyl(length(q.xy), q.z, 0.078, 0.05, 0.012);
    lamp = max(lamp, 0.036 - length(vec3(q.xy, q.z - 0.075)));
    h = pick(h, lamp, q.z > 0.018 && length(q.xy) < 0.064 ? 7.0 : 2.0);
    h = pick(h, box(p - vec3(0, 1.175, -0.34), vec3(0.17, 0.05, 0.22), 0.045), 2.0);
    h = pick(h, box(p - vec3(0, 0.962 - (p.z + 1.79) * 0.12, -1.79), vec3(0.64, 0.011, 0.12), 0.008), 2.0);
    h = pick(h, box(p - vec3(0.56, 0.86, -1.75), vec3(0.012, 0.11, 0.13), 0.01), 2.0);
    vec3 m = p - vec3(0.94, 0.735, 0.62);
    h = pick(h, box(m, vec3(0.085, 0.058, 0.05), 0.035), m.z < -0.04 && box(m, vec3(0.068, 0.042, 1.0), 0.02) < 0.0 ? 9.0 : 2.0);
    h = pick(h, cap(p, vec3(0.74, 0.66, 0.64), vec3(0.88, 0.7, 0.63), 0.013), 2.0);
  } else {
    // 床下と前後の部品
    h = pick(h, box(p - vec3(0, -0.24, 0), vec3(0.46, 0.07, 1.8), 0.03), 2.0);
    h = pick(h, cap(p, vec3(0.84, -0.27, 0.78), vec3(0.84, -0.27, -0.76), 0.045), 2.0);
    if (p.z > 1.6) {
      vec3 q = p - vec3(0.585, 0.355, 2.075); q.x -= (q.z) * -0.3;
      float r = length(q.xy), l = max(cyl(r, q.z, 0.122, 0.13, 0.02), 0.075 - length(vec3(q.xy, q.z - 0.185)));
      h = pick(h, l, r < 0.103 && q.z > 0.02 ? 7.0 : 2.0);
      h = pick(h, cap(p, vec3(0, 0.035, 2.235), vec3(0.5, 0.05, 2.21), 0.024), 3.0);
      h = pick(h, cap(p, vec3(0.5, 0.05, 2.21), vec3(0.6, 0.17, 2.05), 0.024), 3.0);
      h = pick(h, cap(p, vec3(0.44, 0.04, 2.2), vec3(0.38, -0.2, 2.0), 0.02), 3.0);
      vec3 k = p - vec3(0, -0.12, 1.93);
      k.yz = vec2(k.y * 0.825 - k.z * 0.565, k.y * 0.565 + k.z * 0.825);
      h = pick(h, box(k, vec3(0.46, 0.007, 0.3), 0.005), 3.0);
      vec3 o = p - vec3(0.3, -0.01, 2.245);
      h = pick(h, length(vec2(length(o.yz) - 0.034, o.x)) - 0.011, 6.0);
    }
    if (p.z < -1.6) {
      h = pick(h, box(p - vec3(0.92, -0.22, -2.03), vec3(0.17, 0.17, 0.007), 0.005), 2.0);
      h = pick(h, box(p - vec3(0.45, 0.47, -2.07), vec3(0.125, 0.05, 0.03), 0.02), 2.0);
      vec3 q = p - vec3(0.45 + clamp(floor((p.x - 0.45) / 0.075 + 0.5), -1.0, 1.0) * 0.075, 0.47, -2.095);
      h = pick(h, cyl(length(q.xy), q.z, 0.029, 0.014, 0.006), 8.0);
      vec3 e = p - vec3(0.29, 0.03, -2.12);
      h = pick(h, max(cyl(length(e.xy), e.z, 0.04, 0.1, 0.004), 0.031 - length(e.xy)), 3.0);
      h = pick(h, box(p - vec3(0, 0.2, -2.1), vec3(0.17, 0.055, 0.012), 0.004), 11.0);
    }
  }
  vec2 w = wheel(P);
  if (w.x < h.x) h = w;
  // 足回り
  if (abs(p.z) > 0.9 && p.x < 0.9 && p.x > 0.2 && p.y < 0.5) {
    int k = (P.z > 0.0 ? 0 : 2) + (P.x > 0.0 ? 0 : 1);
    float z = p.z > 0.0 ? 1.45 : -1.42, y = uWheel[k].x, dz = abs(p.z - z);
    vec3 q = vec3(p.xy, dz);
    h = pick(h, cap(q, vec3(0.34, -0.22, 0.26), vec3(0.79, y - 0.12, 0.01), 0.021), 3.0);
    h = pick(h, cap(q, vec3(0.4, 0.1, 0.18), vec3(0.79, y + 0.15, 0.0), 0.016), 3.0);
    vec3 a = vec3(0.52, 0.42, 0.06), b = vec3(0.66, y - 0.06, 0.05), d = b - a;
    float u = sat(dot(q - a, d) / dot(d, d)), l = length(q - a - d * u);
    h = pick(h, l - 0.022, 9.0);
    h = pick(h, (l - 0.05 - 0.013 * sin(u * 56.0)) * 0.5 + step(0.82, u), 6.0);
  }
  return h;
}
const vec3 BMIN = vec3(-1.16, -1.0, -2.3), BMAX = vec3(1.16, 1.33, 2.32);
vec3 carN(vec3 p, float e) {
  vec2 k = vec2(1, -1);
  return normalize(k.xyy * car(p + k.xyy * e).x + k.yyx * car(p + k.yyx * e).x + k.yxy * car(p + k.yxy * e).x + k.xxx * car(p + k.xxx * e).x);
}
/** 車が太陽を遮る割合。遠いほど輪郭がぼける */
float carShade(vec3 w, float lift) {
  vec3 o = (w - uCarPos) * uCarRot, d = uSun * uCarRot;
  vec3 iv = 1.0 / d, u = (BMIN - o) * iv, v = (BMAX - o) * iv, m = min(u, v), M = max(u, v);
  float a = max(max(max(m.x, m.y), m.z), lift), b = min(min(M.x, M.y), M.z);
  if (a >= b) return 1.0;
  float r = 1.0, t = a;
  for (int i = 0; i < 44; i++) {
    float h = car(o + d * t).x;
    r = min(r, 0.5 + 0.5 * h / (0.004 + 0.011 * t));
    if (r < 0.02 || t > b) break;
    t += clamp(h, 0.03, 0.4);
  }
  if (t < b) return 0.0; // 車体すれすれを進み続けた光は、届かないとみなす
  r = sat(r);
  return r * r * (3.0 - 2.0 * r);
}

// ---- 塗装の図柄 ----
float seg(vec2 p, vec2 a, vec2 b) { vec2 q = p - a, d = b - a; return length(q - d * sat(dot(q, d) / dot(d, d))); }
float arc(vec2 p, float r, float a0, float a1) { // 角度 a0 から a1(反時計回り)の弧
  float m = (a0 + a1) * 0.5, h = (a1 - a0) * 0.5, a = atan(p.y, p.x) - m;
  a = abs(atan(sin(a), cos(a)));
  return a < h ? abs(length(p) - r) : length(vec2(cos(a - h) * length(p) - r, sin(a - h) * length(p)));
}
float glyph(vec2 p, int c) { // 高さ 1、幅 0.55 ほどの線文字
  float d = 9.0;
  if (c == 0) d = min(min(seg(p, vec2(-.34, .5), vec2(-.18, -.5)), seg(p, vec2(-.18, -.5), vec2(0, .3))), min(seg(p, vec2(0, .3), vec2(.18, -.5)), seg(p, vec2(.18, -.5), vec2(.34, .5)))); // W
  else if (c == 1) d = min(min(seg(p, vec2(-.24, -.5), vec2(0, .5)), seg(p, vec2(0, .5), vec2(.24, -.5))), seg(p, vec2(-.15, -.2), vec2(.15, -.2))); // A
  else if (c == 2) d = min(min(seg(p, vec2(-.2, -.5), vec2(-.2, .5)), min(seg(p, vec2(-.2, .5), vec2(.02, .5)), seg(p, vec2(-.2, -.5), vec2(.02, -.5)))), min(seg(p, vec2(.2, .3), vec2(.2, -.3)), min(arc(p - vec2(.02, .32), .18, 0., 1.57), arc(p - vec2(.02, -.32), .18, -1.57, 0.)))); // D
  else if (c == 3) d = min(min(seg(p, vec2(-.2, .3), vec2(-.2, -.3)), arc(p - vec2(0, .3), .2, .1, 3.14)), arc(p - vec2(0, -.3), .2, 3.14, 6.18)); // C
  else if (c == 4) d = min(min(seg(p, vec2(-.2, .5), vec2(-.2, -.5)), seg(p, vec2(.2, .5), vec2(.2, -.5))), seg(p, vec2(-.2, 0), vec2(.2, 0))); // H
  else if (c == 5) d = seg(p, vec2(0, .5), vec2(0, -.5)); // I, 1
  else if (c == 6) d = min(arc(p - vec2(0, .25), .23, -1.3, 2.6), arc(p - vec2(0, -.25), .25, -2.6, 1.3)); // 3
  else if (c == 7) d = min(arc(p - vec2(0, -.24), .24, 0., 6.283), min(seg(p, vec2(-.24, -.24), vec2(-.24, .22)), arc(p - vec2(0, .24), .24, .5, 3.14))); // 6
  return d;
}
float word(vec2 p) { // WADACHI
  const int W[7] = int[](0, 1, 2, 1, 3, 4, 5);
  float g = p.x / 0.62 + 3.5; int i = int(clamp(floor(g), 0.0, 6.0));
  return glyph(vec2(p.x - (float(i) - 3.0) * 0.62, p.y), W[i]);
}
float num(vec2 p) { return p.x < -.3 ? glyph(p + vec2(.56, 0), 6) : p.x < .26 ? min(glyph(p + vec2(.0, 0), 5), seg(p, vec2(0, .5), vec2(-.12, .38))) : glyph(p - vec2(.54, 0), 7); }

const vec3 PETROL = vec3(0.0033, 0.050, 0.072), CREAM = vec3(0.69, 0.60, 0.44), ORANGE = vec3(0.62, 0.069, 0.006), INK = vec3(0.006);
/** 塗装の色。gl: ガラス, pl: 樹脂, gap: 分割線 */
vec3 livery(vec3 P, vec3 n, float px, out float gl, out float pl, out float gap) {
  vec3 p = vec3(abs(P.x), P.yz);
  float e = max(px, 0.0015);
  #define LT(d) smoothstep(e, -e, d)
  vec4 a, b; stat(p.z, a, b);
  vec3 c = PETROL; gl = pl = gap = 0.0;
  bool side = abs(n.x) * 0.92 - max(n.y, 0.0) * 0.12 > 0.46 || (p.y > 0.66 && p.x > 0.5);
  if (side) {
    float y1 = p.z < -0.5 ? mix(0.115, 0.30, (-0.5 - p.z) / 1.8) : p.z < 1.2 ? mix(0.02, 0.115, (1.2 - p.z) / 1.7) : 0.02 + (p.z - 1.2) * 0.036;
    c = mix(c, CREAM, LT(p.y - y1));
    c = mix(c, ORANGE, LT(abs(p.y - y1 - 0.02) - 0.021));
    c = mix(c, PETROL, smoothstep(1.86, 1.88, p.z));
    // ゼッケンとロゴ。左右どちらからも正しく読める向きにする
    float f = P.x > 0.0 ? -1.0 : 1.0;
    vec2 q = vec2(p.z - 0.33, p.y - 0.225);
    float plate = max(abs(q.x) - 0.25, abs(q.y) - 0.205);
    c = mix(c, vec3(0.80, 0.76, 0.65), LT(plate));
    c = mix(c, ORANGE, LT(max(abs(q.x) - 0.243, abs(q.y - 0.17) - 0.028)));
    c = mix(c, INK, LT((num(vec2(q.x * f, q.y + 0.035) / 0.25) - 0.085) * 0.25));
    c = mix(c, CREAM, LT((word(vec2((p.z + 0.43) * f, p.y - 0.335) / 0.115) - 0.105) * 0.115));
    // 窓
    float roof = a.x - 0.085;
    float win = max(max(0.672 - p.y, p.y - min(roof, 1.03)), max(dot(vec2(p.z - 0.79, p.y - 0.66), vec2(0.62, 0.785)), dot(vec2(p.z + 0.88, p.y - 0.70), vec2(-0.96, 0.24))));
    pl = LT(win - 0.022);
    gl = LT(max(win, 0.022 - abs(p.z + 0.075)));
    // ドアと分割線
    float dr = abs(max(abs(p.z - 0.355) - 0.385, abs(p.y - 0.25) - 0.375));
    dr = min(dr, abs(max(abs(p.z + 0.40) - 0.33, abs(p.y - 0.25) - 0.375)));
    if (p.y > 0.63) dr = 1.0;
    gap = smoothstep(0.005 + e, 0.003, dr);
    pl = max(pl, LT(p.y + 0.13) * step(abs(p.z), 0.87));
    pl = max(pl, LT(max(abs(abs(p.z + 0.23) - 0.36) - 0.07, abs(p.y - 0.50) - 0.017)));
    float vent = p.z - 0.93 - (p.y - 0.35) * 0.5;
    pl = max(pl, LT(max(abs(vent) - 0.045, abs(p.y - 0.35) - 0.09)) * step(0.5, fract(p.y * 20.0)));
  } else {
    float w = 0.13 + (2.4 - p.z) * 0.0146;
    c = mix(c, ORANGE, LT(p.x - w - 0.03));
    c = mix(c, CREAM, LT(p.x - w));
    float ws = max(max(p.z - 0.96, 0.29 - p.z), p.x - 0.60);
    if (n.y > 0.1 || p.z > 0.0) { pl = LT(ws); gl = LT(ws + 0.035); }
    float rw = max(max(-1.52 - p.z, p.z + 1.0), p.x - 0.46);
    pl = max(pl, LT(rw) * (0.35 + 0.65 * smoothstep(0.35, 0.5, abs(fract(p.z * 13.0) - 0.5) + 0.1)));
    float hood = abs(max(max(p.z - 2.0, 1.09 - p.z), p.x - 0.43 - (2.0 - p.z) * 0.18));
    hood = min(hood, abs(max(abs(p.z + 0.13) - 0.29, p.x - 0.5)));
    gap = smoothstep(0.005 + e, 0.003, hood);
    float du = max(max(p.z - 1.66, 1.34 - p.z), abs(p.x - 0.33) - 0.09);
    pl = max(pl, LT(du)); gap = max(gap, LT(du) * smoothstep(0.32, 0.4, abs(fract(p.z * 15.0) - 0.5)));
  }
  // 前の格子、下面、フェンダーの縁
  float gr = max(abs(p.y - 0.165) - 0.085, p.x - 0.40);
  if (p.z > 2.0 && n.z > 0.4) { pl = max(pl, LT(gr)); gap = max(gap, LT(gr) * smoothstep(0.2, 0.35, abs(fract(p.y * 34.0) - 0.5))); }
  if (n.y < -0.55 || p.z < -2.09) pl = 1.0;
  float r = length(vec2(p.z - (p.z > 0.0 ? 1.45 : -1.42), p.y + 0.1));
  if (p.x > 0.5 && r < 0.665) { pl = 1.0; gl = 0.0; gap = 0.0; }
  // フェンダーを留めるボルト
  float an = atan(p.y + 0.1, abs(p.z) - 1.43), bo = length(vec2((fract(an * 4.5) - 0.5) / 4.5 * r, r - 0.69));
  if (p.x > 0.9) gap = max(gap, smoothstep(0.0105, 0.0085, bo) * 0.8);
  return c;
}
`;
