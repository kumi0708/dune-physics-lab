// 画面を描く各パス。ポリゴンも画像も使わず、画面全体を覆う 1 枚の三角形の上で計算する。
import { COMMON, LIGHT, DUST } from './common.glsl.js';
import { CAR } from './car.glsl.js';

/** 砂丘の式を格子の上で一度だけ解く */
export const BAKE = `${COMMON}
out vec4 o;
void main() { o = vec4(dune((gl_FragCoord.xy / 2048.0 - 0.5) * 614.4)); }`;

/** 粗い解像度で砂丘までの距離の下限を求め、本描画の歩数を減らす */
export const PRE = `${COMMON}
out vec4 o;
void main() {
  vec2 q = (gl_FragCoord.xy / uJit * 2.0 - 1.0) * uTan; // このパスだけ uJit は粗い画面の大きさ
  vec3 d = normalize(uRot * vec3(q, -1.0));
  float cone = 1.5 * uTan.y / uJit.y * 1.42, t = 0.0, sl = 0.72 * length(d.xz) - d.y;
  if (uCam.y > 26.0) { if (d.y >= 0.0) { o = vec4(1e4); return; } t = (uCam.y - 26.0) / -d.y; }
  for (int i = 0; i < 90; i++) {
    vec3 p = uCam + d * t;
    if (p.y > 26.0 && d.y > 0.0) { t = 1e4; break; }
    float h = p.y - groundC(p.xz) - 0.07;
    float free = h - cone * t * 1.3;
    if (free < 0.0) break;
    t += free / max(sl + cone * 1.3, 0.03);
    if (t > 4000.0) { t = 1e4; break; }
  }
  o = vec4(t * 0.985);
}`;

const SAND = /* glsl */ `
/** 風紋。波の並びを大小のゆらぎで曲げ、枝分かれさせる */
float ripple(vec2 p, float fine) {
  float u = dot(p, WIND), v = dot(p, vec2(-WIND.y, WIND.x));
  float w = (n2(vec2(u * 0.30, v * 0.34)) - 0.5) * 12.0 + (n2(vec2(u * 0.9, v * 1.25) + 9.0) - 0.5) * 5.6 + (n2(vec2(u * 2.6, v * 3.6) + 31.0) - 0.5) * 1.5 * fine;
  float a = u * 41.0 + w, s = sin(a + 0.45 * sin(a + 0.6));
  float amp = 0.55 + 0.75 * n2(vec2(u * 0.5, v * 0.22) + 53.0);
  float b = sin(u * 9.3 + w * 0.42 + 1.7 * n2(p * 0.7)) * 0.4;
  return s * amp + b;
}
/** 遠くまで見える、間隔 1 m ほどの大きな波紋 */
float swell(vec2 p) {
  float u = dot(p, WIND), v = dot(p, vec2(-WIND.y, WIND.x)) - u * 0.09;
  float w = (n2(vec2(u * 0.05, v * 0.06) + 71.0) - 0.5) * 16.0 + (n2(vec2(u * 0.16, v * 0.21) + 17.0) - 0.5) * 7.0;
  float a = u * 5.8 + w;
  return sin(a + 0.4 * sin(a + 0.6)) * (0.35 + 1.1 * n2(vec2(u * 0.09, v * 0.13) + 5.0));
}
float treadCell(vec2 p, vec2 off) {
  vec2 c = (floor(p / 1.4 + off) + 0.5 - off) * 1.4, l = p - c;
  vec2 d = stateAt(c).ba;
  float m = length(d); if (m < 0.2) return 0.0;
  d /= m;
  float a = dot(l, d), b = dot(l, vec2(-d.y, d.x));
  return smoothstep(-0.2, 0.5, sin(a * 55.0 + abs(fract(b * 2.9) - 0.5) * 6.0)) * smoothstep(0.2, 0.6, m) * (1.0 - smoothstep(0.35, 0.68, max(abs(l.x), abs(l.y))));
}
// 轍に残るタイヤの山の跡。半分ずらした升目を重ねて継ぎ目を消す
float tread(vec2 p) { return max(treadCell(p, vec2(0.0)), treadCell(p, vec2(0.5))); }
float duneShadow(vec3 p) {
  if (uSun.y < 0.01) return 0.0;
  float t = 0.5, r = 1.0, k = 0.62 * length(uSun.xz) - uSun.y;
  for (int i = 0; i < 15; i++) {
    vec3 q = p + uSun * t;
    if (q.y > 26.0) break;
    float h = q.y - duneC(q.xz);
    r = min(r, 0.5 + 0.5 * h / (0.06 + 0.012 * t));
    if (r < 0.01) break;
    t += max(abs(h) / max(k + 0.35, 0.3), 0.4 + t * 0.09);
  }
  r = sat(r); return r * r * (3.0 - 2.0 * r);
}
vec3 shadeSand(vec3 p, vec3 V, float t, float px) {
  float e = max(0.05, t * 0.0012), wn = t < 110.0 ? stateW(p.xz) : 0.0;
  // 法線: 砂丘の式の傾き + 物理が動かした分の傾き
  float d0 = dune(p.xz);
  vec2 g = vec2(dune(p.xz + vec2(e, 0)), dune(p.xz + vec2(0, e))) / e - d0 / e;
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  float slope = length(g), lee = smoothstep(0.42, 0.56, slope) * step(0.0, -dot(g, WIND));
  vec4 st = vec4(0.0);
  float hollow = 0.0;
  if (wn > 0.0) {
    st = stateSmooth(p.xz) * wn;
    float q = 0.12;
    vec4 a = stateSmooth(p.xz + vec2(q, 0)), b = stateSmooth(p.xz - vec2(q, 0)), c = stateSmooth(p.xz + vec2(0, q)), d = stateSmooth(p.xz - vec2(0, q));
    g += vec2(a.r - b.r, c.r - d.r) / (2.0 * q) * wn;
    hollow = (a.r + b.r + c.r + d.r - 4.0 * stateSmooth(p.xz).r) * 2.6;
  }
  float worn = sat(st.g);
  float calm = (1.0 - worn) * (1.0 - lee) * (1.0 - uMoist * 0.75);
  // 1 画素が砂の上で波を横切る長さ。波に沿って見るときは、斜めからでも遠くまで見分けられる
  float nv0 = max(dot(N, V), 0.03), cr = sat(abs(dot(V.xz, WIND)) / max(length(V.xz), 1e-3));
  float foot = px * length(vec2(length(vec2(cr, 0.28)) / nv0, 1.0));
  float cav = 0.0, f0 = 1.0 - smoothstep(0.03, 0.10, foot), f1 = 1.0 - smoothstep(0.22, 0.75, foot);
  if (f1 > 0.0 && calm > 0.02) {
    float q = max(0.05, px), A = 0.0095 * calm * f1, w0 = swell(p.xz);
    g += vec2(swell(p.xz + vec2(q, 0)) - w0, swell(p.xz + vec2(0, q)) - w0) / q * A;
    cav -= w0 * 0.07 * calm * f1;
  }
  float rp = 0.0;
  if (f0 > 0.0 && calm > 0.02) {
    float q = max(0.006, px * 0.7), fine = 1.0 - smoothstep(0.004, 0.02, px), A = 0.0052 * calm * f0;
    rp = ripple(p.xz, fine);
    g += vec2(ripple(p.xz + vec2(q, 0), fine) - rp, ripple(p.xz + vec2(0, q), fine) - rp) / q * A;
    cav -= rp * 0.20 * calm * f0;
  }
  // 掘り返された砂の塊とタイヤの跡
  float near = 1.0 - smoothstep(0.006, 0.03, px);
  if (worn > 0.02 && near > 0.0) {
    float q = 0.012, c0 = fbm(p.xz * 9.0) + 0.5 * n2(p.xz * 42.0), tr = tread(p.xz);
    vec2 cg = vec2(fbm((p.xz + vec2(q, 0)) * 9.0) + 0.5 * n2((p.xz + vec2(q, 0)) * 42.0) - c0, fbm((p.xz + vec2(0, q)) * 9.0) + 0.5 * n2((p.xz + vec2(0, q)) * 42.0) - c0) / q;
    vec2 tg = vec2(tread(p.xz + vec2(q, 0)) - tr, tread(p.xz + vec2(0, q)) - tr) / q;
    g += (cg * 0.018 - tg * 0.0055) * worn * near;
    cav += ((0.6 - c0) * 0.45 + tr * 0.16) * worn * near;
  }
  // 粒のざらつき
  float gr = 0.0, gf = 1.0 - smoothstep(0.0015, 0.006, px);
  if (gf > 0.0) {
    vec2 c = floor(p.xz * 420.0); gr = hash1(c) - 0.5;
    g += (vec2(hash1(c + 7.0), hash1(c + 13.0)) - 0.5) * 0.34 * gf;
  }
  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));

  float sun = duneShadow(p + vec3(0, 0.03, 0));
  if (sun > 0.0 && t < 90.0) sun *= carShade(p + N * 0.012, 0.0) * dustShade(p);
  float graze = sat(uSun.y * 2.2);
  sun *= 1.0 - clamp(cav * mix(0.95, 0.35, graze), 0.0, 0.72);

  float big = fbm(p.xz * 0.045), mid = fbm(p.xz * 0.5 + 40.0);
  vec3 al = mix(vec3(0.43, 0.205, 0.082), vec3(0.50, 0.275, 0.130), smoothstep(0.3, 0.7, big * 0.65 + mid * 0.35));
  al *= 1.0 + rp * calm * f0 * 0.09 + (mid - 0.5) * 0.14;
  al = mix(al, al * vec3(0.84, 0.80, 0.77), worn * 0.8);
  al *= 1.0 + lee * 0.05;
  al *= 1.0 + gr * 0.9 * gf;
  al *= mix(vec3(1.0), vec3(0.50, 0.46, 0.43), uMoist);

  float nl = dot(n, uSun), nv = max(dot(n, V), 0.02), ndl = max(nl, 0.0);
  float s = dot(uSun, V) - ndl * nv, tt = s > 0.0 ? max(ndl, nv) : 1.0;
  float on = ndl * (0.79 + 0.38 * max(0.0, s) / max(tt, 0.05));
  vec3 dir = vSun * on * sun * smoothstep(-0.06, 0.1, dot(N, uSun));
  dir += vSun * vec3(0.10, 0.030, 0.008) * smoothstep(-0.25, 0.12, nl) * (1.0 - smoothstep(0.12, 0.5, nl)) * sun;
  float oc = (1.0 - clamp(cav * 0.85, -0.1, 0.62)) * (1.0 - clamp(hollow, -0.08, 0.55));
  // 車が空を遮る分は、車の形からの距離で決める
  vec3 cl = (p - uCarPos) * uCarRot;
  if (max(abs(cl.x) - 2.2, abs(cl.z) - 3.4) < 0.0) {
    vec2 k = max(abs(cl.xz) - vec2(0.62, 1.55), 0.0);
    oc *= 1.0 - 0.8 * exp(-dot(k, k) * 3.2) * (1.0 - smoothstep(0.35, 1.6, -cl.y - 0.35)) * step(cl.y, 0.4);
    vec3 c2 = (p + N * 0.13 - uCarPos) * uCarRot;
    oc *= 0.35 + 0.65 * sat(car(c2).x / 0.13);
  }
  vec3 bounce = al * vSun * max(uSun.y, 0.1) * (0.10 + 0.55 * (1.0 - N.y)) * (0.45 + 0.55 * sun);
  vec3 c = al * (dir + (ambient(n) + bounce) * oc);
  vec3 H = normalize(uSun + V); float nh = max(dot(n, H), 0.0), ro = mix(0.62, 0.34, uMoist), a2 = pow(ro, 4.0);
  c += vSun * a2 / sq(nh * nh * (a2 - 1.0) + 1.0) * (0.04 + 0.96 * pow(1.0 - max(dot(V, H), 0.0), 5.0)) * 0.25 / max(0.15, nv + ndl) * ndl * sun * 0.55;
  c += ambient(vec3(0, 1, 0)) * pow(1.0 - nv, 5.0) * 0.12 * oc * (0.4 + uMoist);
  return c;
}`;

const SHADECAR = /* glsl */ `
vec3 mirror(vec3 p, vec3 r, float rough) { // 映り込み: 空、地平線、日なたの砂
  float az = atan(r.z, r.x), ridge = 0.02 + 0.06 * n2(vec2(az * 5.0, 3.0));
  vec3 s = sky(normalize(vec3(r.x, max(r.y, 0.0) + 0.01, r.z)), 7);
  float cl = smoothstep(0.52, 0.8, fbm(r.xz / (abs(r.y) + 0.2) * 1.8 + 5.0)) * sat(r.y * 3.0);
  s = mix(s, vSun * 0.42 + ambient(vec3(0, 1, 0)) * 0.4, cl * 0.4);
  vec3 g = mix(vGround * (0.8 + 0.4 * n2(r.xz / (abs(r.y) + 0.12) * 1.2)), sky(vec3(r.x, 0.03, r.z), 5), 0.4 * exp(-abs(r.y - ridge) * 14.0));
  g *= mix(0.35, 1.0, smoothstep(0.0, 0.9, length((p - vec3(0, -0.7, 0)).xz + r.xz * (0.7 + p.y) / max(-r.y, 0.05)) - 1.0));
  float w = 0.008 + rough * 0.7;
  return mix(g, s, smoothstep(ridge - w, ridge + w, r.y));
}
vec3 shadeCar(vec3 p, vec3 rd, float id, float t, float px) {
  vec3 n = carN(p, max(0.0012, px * 0.6)), W = uCarPos + uCarRot * p, V = -rd;
  vec3 al = vec3(0.018), em = vec3(0.0); float ro = 0.55, me = 0.0, coat = 0.0, dirt = 1.0, gl = 0.0;
  float ns;
  if (id < 1.5) {
    float pl, gap; al = livery(p, n, px * 0.7, gl, pl, gap);
    float r = length(vec2(p.z - (p.z > 0.0 ? 1.45 : -1.42), p.y + 0.1));
    bool inside = abs(p.x) < 1.02 && r < (p.z > 0.0 ? 0.64 : 0.65) && p.y > -0.6;
    if (inside) { al = vec3(0.010); ro = 0.9; gl = 0.0; }
    else {
      ro = 0.40; coat = 1.0;
      al = mix(al, vec3(0.018) + 0.01 * step(0.5, fract((floor(p.z * 160.0) + floor((p.y + p.x) * 160.0)) * 0.25)), pl);
      coat *= 1.0 - pl; ro = mix(ro, 0.5, pl);
      al = mix(al, vec3(0.004), gl); ro = mix(ro, 0.04, gl); coat = max(coat, gl);
      al *= 1.0 - gap * 0.93; coat *= 1.0 - gap;
      // 塗膜のわずかなうねり
      n = normalize(n + (vec3(n2(p.zy * 7.0), n2(p.xz * 7.0 + 9.0), n2(p.xy * 7.0 + 4.0)) - 0.5) * 0.018 * (1.0 - gl));
    }
  } else if (id < 2.5) { al = vec3(0.016); ro = 0.58; }
  else if (id < 3.5) { al = vec3(0.33); me = 0.9; ro = 0.42; }
  else if (id < 4.5) {
    al = vec3(0.012); ro = 0.92; dirt = 1.15;
    float s; vec3 q = toWheel(p, s); float r = length(q.yz);
    if (r > 0.31 && r < 0.40) { // サイドウォールの文字
      float a = atan(q.y, q.z * s), k = fract(a / PI + 0.5) - 0.5;
      al = mix(al, vec3(0.42, 0.38, 0.32), smoothstep(px, -px, (word(vec2(-k * PI * 0.355, r - 0.355) / 0.05) - 0.13) * 0.05) * 0.8);
    }
  } else if (id < 5.5) { al = vec3(0.30, 0.31, 0.32); me = 0.9; ro = 0.33; dirt = 0.8; }
  else if (id < 6.5) { al = vec3(0.50, 0.055, 0.006); ro = 0.42; dirt = 0.75; }
  else if (id < 7.5) {
    // 灯火: 反射板の溝と発光部
    bool roof = p.y > 1.0;
    vec2 q = roof ? vec2(abs(p.x) - clamp(floor(abs(p.x) / 0.185 + 0.5), 0.0, 2.0) * 0.185, p.y - 1.215) : vec2(abs(p.x) - 0.585, p.y - 0.355);
    float r = length(q), R = roof ? 0.064 : 0.103, a = atan(q.y, q.x);
    al = vec3(0.55) * (0.35 + 0.65 * sq(sin(a * 12.0)) * smoothstep(0.1, 0.5, r / R)); me = 0.9; ro = 0.12; coat = 1.0; dirt = 0.3;
    float led = roof ? smoothstep(0.28, 0.18, r / R) : smoothstep(0.24, 0.17, abs(r / R - 0.8) * 3.0) + smoothstep(0.2, 0.15, length(vec2(abs(q.x) - 0.036, q.y)) / 0.1);
    em = vec3(1.0, 0.94, 0.82) * led * 9.0;
  } else if (id < 8.5) { al = vec3(0.10, 0.004, 0.002); ro = 0.15; coat = 1.0; dirt = 0.35; em = vec3(1.0, 0.035, 0.008) * (uWheel[0].w > 0.5 ? 11.0 : 1.3); }
  else if (id < 9.5) { al = vec3(0.8); me = 1.0; ro = 0.07; dirt = 0.25; }
  else { // ナンバープレート
    al = vec3(0.75, 0.72, 0.62); ro = 0.4;
    al = mix(al, INK, smoothstep(px, -px, (num(vec2(-p.x, p.y - 0.195) / 0.075) - 0.09) * 0.075));
  }

  // 砂ぼこり: 上向きの面、低い所、後ろほど厚い。タイヤの後ろには跳ねた砂の筋
  vec3 wn = abs(n); wn /= wn.x + wn.y + wn.z;
  float a0 = fbm(p.zy * 3.1) * wn.x + fbm(p.xz * 3.1 + 7.0) * wn.y + fbm(p.xy * 3.1 + 3.0) * wn.z;
  float b0 = n3(p * 85.0) * 0.6 + n3(p * 190.0 + 9.0) * 0.4;
  float d = max(n.y, 0.0) * 0.30 + (1.0 - smoothstep(-0.35, 0.5, p.y)) * 0.66 + smoothstep(-0.8, -2.1, p.z) * 0.36 + 0.05;
  float az = p.z > 0.0 ? 1.45 : -1.42;
  d += 0.34 * exp(-sq((p.z - az + 0.72) / 0.3)) * smoothstep(0.55, -0.1, p.y) * step(0.6, abs(p.x));
  d = d * (0.62 + 0.9 * a0) + (b0 - 0.5) * 0.24;
  float wipe = 1.0;
  if (gl > 0.5 && p.z > 0.3 && p.y > 0.6) { // ワイパーが拭いた所だけ砂が落ちている
    vec2 q = vec2(p.x, 1.0 - p.z);
    float w1 = length(q - vec2(0.42, -0.02)), w2 = length(q - vec2(-0.12, -0.02));
    wipe = 1.0 - max(smoothstep(0.54, 0.525, w1) * smoothstep(0.10, 0.12, w1), smoothstep(0.54, 0.525, w2) * smoothstep(0.10, 0.12, w2)) * 0.85;
    d += 0.16;
  }
  float du = clamp(smoothstep(0.08, 1.15, d) * dirt * wipe * 0.92, 0.0, 0.93);
  al = mix(al, vec3(0.43, 0.245, 0.122) * (0.8 + 0.4 * b0), du);
  ro = mix(ro, 0.97, smoothstep(0.0, 0.5, du)); me *= 1.0 - smoothstep(0.0, 0.6, du); coat *= 1.0 - smoothstep(0.03, 0.42, du); em *= 1.0 - du * 0.6;

  vec3 N = uCarRot * n; float nl = max(dot(N, uSun), 0.0), nv = max(dot(N, V), 0.02);
  float sun = nl > 0.0 ? carShade(W + N * 0.012, 0.01) * duneShadow(W) * dustShade(W) : 0.0;
  float ao = 1.0; // 形からの距離で、くぼみほど空が見えない分を引く
  ao *= sat(0.25 + 0.75 * car(p + n * 0.05).x / 0.05); ao *= sat(0.3 + 0.7 * car(p + n * 0.22).x / 0.2);
  vec3 F0 = mix(vec3(0.04), al, me), H = normalize(V + uSun);
  float nh = max(dot(N, H), 0.0), a2 = pow(max(ro, 0.05), 4.0), Fh = pow(1.0 - max(dot(V, H), 0.0), 5.0), Fv = pow(1.0 - nv, 5.0);
  vec3 up = ambient(N);
  vec3 c = al * (1.0 - me) * (vSun * nl * sun + up * ao);
  c += vSun * (F0 + (1.0 - F0) * Fh) * a2 / sq(nh * nh * (a2 - 1.0) + 1.0) * nl * sun * 0.25 / max(0.1, mix(nl, 1.0, ro) * mix(nv, 1.0, ro));
  vec3 R = reflect(rd, N);
  vec3 env = mix(mirror(p, R, ro), up, smoothstep(0.25, 0.85, ro));
  c += env * (F0 + (max(vec3(1.0 - ro), F0) - F0) * Fv) * ao * mix(1.0, 0.5, ro);
  if (coat > 0.01) {
    c *= 1.0 - coat * (0.04 + 0.6 * Fv);
    c += mirror(p, R, 0.02) * coat * (0.045 + 0.95 * Fv) * ao;
    c += vSun * coat * (0.04 + 0.96 * Fh) * min(1.6e-5 / sq(nh * nh * (1.6e-5 - 1.0) + 1.0), 900.0) * nl * sun * 0.25;
  }
  return c + em * vSun.r * 0.5;
}`;

export const MAIN = `${COMMON}${LIGHT}${DUST}${CAR}${SAND}${SHADECAR}
uniform sampler2D tPre; uniform vec2 uPreRes;
uniform vec3 uWhip, uFlagU; uniform vec4 uGate; uniform int uSteps;
out vec4 o;
vec3 skyFull(vec3 d) {
  vec3 c = sky(d, 14); float s = dot(d, uSun);
  if (d.y > 0.0) {
    vec2 q = mat2(0.87, 0.49, -0.49, 0.87) * (d.xz / (d.y + 0.16));
    vec2 w = (vec2(n2(q * 0.7), n2(q * 0.7 + 17.0)) - 0.5) * 0.9 + uTime * 0.0006;
    float a = fbm(q * vec2(0.55, 2.3) + w * 1.5), b = fbm(q * vec2(2.0, 11.0) + w * 5.0), k = fbm(q * 0.32 + 3.3);
    float m = smoothstep(0.42, 0.86, a * 0.72 + b * 0.36) * smoothstep(0.38, 0.62, k) * smoothstep(0.02, 0.24, d.y) * 0.34;
    c = mix(c, vSun * (0.3 + 1.1 * pow(max(s, 0.0), 8.0)) * 0.62 + ambient(vec3(0, -1, 0)) * 0.3 + sky(vec3(d.x, 0.3, d.z), 6) * 0.35, m);
  }
  return c + vSun * 900.0 * smoothstep(0.999955, 0.99997, s);
}
void main() {
  vec2 fc = gl_FragCoord.xy + uJit;
  vec3 d = rayDir(fc);
  float pix = 2.0 * uTan.y / uRes.y;
  // 砂丘まで: 粗いパスが求めた下限から歩き始める
  ivec2 b = ivec2(floor(gl_FragCoord.xy / uRes * uPreRes - 0.5)), hi = ivec2(uPreRes) - 1;
  float t = min(min(texelFetch(tPre, clamp(b, ivec2(0), hi), 0).r, texelFetch(tPre, clamp(b + ivec2(1, 0), ivec2(0), hi), 0).r),
    min(texelFetch(tPre, clamp(b + ivec2(0, 1), ivec2(0), hi), 0).r, texelFetch(tPre, clamp(b + ivec2(1), ivec2(0), hi), 0).r));
  // 大股で進み、砂の下へ出たら直前の点との間を比例配分で詰める
  float sl = 0.46 * length(d.xz) - d.y, t0 = t, h0 = 1.0;
  bool hit = false;
  if (t < 5e3) for (int i = 0; i < 40; i++) {
    vec3 p = uCam + d * t;
    if (p.y > 26.0 && d.y > 0.0) break;
    float h = p.y - groundC(p.xz);
    if (h < 0.05) h = p.y - ground(p.xz);
    if (h < t * pix * 0.35 + 0.0008) {
      hit = true;
      if (h < 0.0 && i > 0) for (int k = 0; k < 3; k++) {
        float m = mix(t0, t, clamp(h0 / (h0 - h), 0.05, 0.95)); vec3 q = uCam + d * m; float g = q.y - ground(q.xz);
        if (g > 0.0) { t0 = m; h0 = g; } else { t = m; h = g; }
        if (abs(g) < m * pix * 0.3) { t = m; break; }
      }
      break;
    }
    t0 = t; h0 = h;
    t += h / max(sl, 0.03);
    if (t > 4000.0) break;
    if (i == 39) hit = true;
  }
  float T = hit ? t : 1e4;
  // 車
  vec3 lo = (uCam - uCarPos) * uCarRot, ld = d * uCarRot;
  vec2 bx = boxHit(lo, ld, BMIN, BMAX);
  float id = 0.0;
  if (bx.y > max(bx.x, 0.0) && bx.x < T) {
    float s = max(bx.x, 0.0), e = min(bx.y, T);
    for (int i = 0; i < 90; i++) {
      vec2 h = car(lo + ld * s);
      if (h.x < s * pix * 0.4 + 0.0004) { id = h.y; T = s; break; }
      s += h.x * 0.92;
      if (s > e) break;
    }
  }
  vec3 c;
  if (id > 0.5) c = shadeCar(lo + ld * T, d, id, T, T * pix);
  else if (hit) c = fog(shadeSand(uCam + d * T, -d, T, T * pix), d, T);
  else c = skyFull(d);
  // アンテナと旗(線と平面なので歩かずに求まる)
  vec3 wa = uCarPos + uCarRot * vec3(-0.5, 0.72, -1.72), wd = uWhip - wa, w0 = uCam - wa;
  float B = dot(d, wd), C = dot(wd, wd), D = dot(d, w0), E = dot(wd, w0), den = C - B * B;
  float u = sat((E - B * D) / den), v = B * u - D;
  if (v > 0.0 && v < T) {
    float r = length(w0 + d * v - wd * u), R = mix(0.008, 0.0035, u), cov = sat((R - r) / (v * pix) + 0.5) * min(1.0, 2.0 * R / (v * pix));
    c = mix(c, vec3(0.012) * (vSun + ambient(vec3(0, 1, 0))), cov);
  }
  vec3 fo = mix(wa, uWhip, 0.93), fv = wd / 2.1, fn = normalize(cross(uFlagU, fv));
  float ft = dot(fo - uCam, fn) / dot(d, fn);
  if (ft > 0.0 && ft < T) {
    vec3 q = uCam + d * ft - fo; float x = dot(q, uFlagU) / dot(uFlagU, uFlagU) * 0.4, wv = x * 17.0 - uTime * 26.0;
    float y = dot(q, fv) + x * x * 0.16 + sin(wv * 0.6) * 0.012 * x / 0.4;
    float L = 0.4 - 0.02 * sq(sin(wv * 0.5));
    if (x > 0.0 && x < L && abs(y) < 0.125) {
      vec3 n = normalize(fn + uFlagU / 0.4 * cos(wv) * 0.75 * x / 0.4); if (dot(n, d) > 0.0) n = -n;
      float nl = dot(n, uSun);
      c = vec3(0.46, 0.045, 0.006) * (vSun * (max(nl, 0.0) + 0.35 * max(-nl, 0.0)) * duneShadow(uCam + d * ft) + ambient(n)); T = ft;
    }
  }
  // 次の目標地点の光の柱
  if (uGate.w > 0.5) {
    vec2 a = uCam.xz - uGate.xz; float q = dot(d.xz, d.xz), s = -dot(a, d.xz) / q;
    if (s > 0.0 && s < T) {
      float r = length(a + d.xz * s), y = uCam.y + d.y * s - uGate.y, R = max(0.5, s * pix * 1.5);
      if (y > -1.0) c = mix(c, vec3(1.6, 0.55, 0.22) * vSun.r, 0.62 * smoothstep(R, R * 0.4, r) * exp(-max(y, 0.0) * 0.022));
    }
  }
  o = vec4(min(c, vec3(2000.0)), T);
}`;

/** 砂煙を半分の解像度で歩いて積分する */
export const VOL = `${COMMON}${LIGHT}${DUST}
uniform sampler2D tMain; out vec4 o;
float carBlob(vec3 p) { // 車の影の簡易形。太陽へ向かう線が車体の箱をどれだけ通るか
  vec3 q = (p - uCarPos) * uCarRot, d = uSun * uCarRot;
  vec2 h = boxHit(q, d, vec3(-0.95, -0.35, -2.0), vec3(0.95, 0.75, 2.05)), k = boxHit(q, d, vec3(-0.62, 0.6, -1.4), vec3(0.62, 1.12, 0.45));
  return exp(-3.5 * max(0.0, h.y - max(h.x, 0.0)) - 3.5 * max(0.0, k.y - max(k.x, 0.0)));
}
void main() {
  o = vec4(0.0);
  if (uBlobN == 0) return;
  ivec2 px = ivec2(gl_FragCoord.xy) * 2;
  vec3 d = rayDir(vec2(px) + 1.0 + uJit);
  vec2 h = boxHit(uCam, d, uBlobMin, uBlobMax);
  float a = max(h.x, 0.25), e = min(h.y, texelFetch(tMain, px, 0).a);
  if (e <= a) return;
  const int N = 13;
  float dt = (e - a) / float(N), T = 1.0, mu = dot(d, uSun), j = fract(ign(gl_FragCoord.xy) + uTime * 37.0);
  float ph = 0.36 + 1.15 * pow(max(mu, 0.0), 6.0) + 0.14 * mu * mu;
  vec3 am = ambient(vec3(0, 1, 0)), sum = vec3(0.0), W = vec3(WIND.x, 0.0, WIND.y);
  float dn = 1.0, tm = 0.0; bool first = true;
  for (int i = 0; i < N; i++) {
    float t = a + dt * (float(i) + j); vec3 p = uCam + d * t;
    float s = blobs(p);
    if (s < 0.012) continue;
    vec3 q = p - W * uTime * 1.6; q.y -= uTime * 0.35;
    float n = n3(q * 1.5) * 0.52 + n3(q * 3.7 + 11.0) * 0.30 + n3(q * 8.9 + 5.0) * 0.18;
    float den = s * smoothstep(0.30, 0.72, n + min(s, 1.6) * 0.13) * 1.5;
    den *= smoothstep(0.0, 0.9, (e - t) + 0.25) * smoothstep(0.2, 2.2, t);
    if (den < 0.004) continue;
    if (first) { dn = 1.0; first = false; }
    float od = blobs(p + uSun * 0.85) * 2.1;
    float self = exp(-od * 0.55), car = carBlob(p);
    vec3 L = vSun * (ph * self * car * 1.3 + 0.15 * pow(self, 0.35) * (0.4 + 0.6 * car)) + am * (0.5 + 0.45 * self) + vGround * 0.35;
    float x = exp(-den * dt);
    sum += T * (1.0 - x) * vec3(0.65, 0.455, 0.275) * L;
    T *= x; tm = t;
    if (T < 0.02) break;
  }
  o = vec4(sum, 1.0 - T);
}`;

/** 前のコマを位置合わせして混ぜ、輪郭のギザギザとざらつきを消す */
export const TAA = `${COMMON}${LIGHT}
uniform sampler2D tMain, tVol, tPrev; uniform vec3 uPCam, uPCarPos; uniform mat3 uPRot, uPCarRot; uniform vec2 uPTan; uniform float uCut;
out vec4 o;
vec3 comp(ivec2 p) {
  p = clamp(p, ivec2(0), ivec2(uRes) - 1);
  vec4 v = textureLod(tVol, (vec2(p) + 0.5) / uRes, 0.0);
  vec3 c = (texelFetch(tMain, p, 0).rgb * (1.0 - v.a) + v.rgb) * vExpo;
  return c / (1.0 + lum(c));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = comp(p), m = c, s = c * c, lo = c, hi = c; float t = texelFetch(tMain, p, 0).a;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    if (i == 0 && j == 0) continue;
    vec3 q = comp(p + ivec2(i, j)); m += q; s += q * q; lo = min(lo, q); hi = max(hi, q);
    t = min(t, texelFetch(tMain, clamp(p + ivec2(i, j), ivec2(0), ivec2(uRes) - 1), 0).a);
  }
  m /= 9.0; s = sqrt(max(s / 9.0 - m * m, 0.0));
  vec3 w = uCam + rayDir(gl_FragCoord.xy) * min(t, 5e3), l = (w - uCarPos) * uCarRot;
  if (all(lessThan(abs(l - vec3(0, 0.2, 0)), vec3(1.2, 1.15, 2.4)))) w = uPCarPos + uPCarRot * l;
  vec3 q = (w - uPCam) * uPRot; vec2 uv = q.xy / -q.z / uPTan * 0.5 + 0.5;
  float k = 0.9 * uCut;
  if (q.z > 0.0 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) k = 0.0;
  vec3 h = textureLod(tPrev, uv, 0.0).rgb; h /= 1.0 + lum(h);
  h = clamp(h, max(lo, m - s * 1.35), min(hi, m + s * 1.35));
  k *= 1.0 - 0.25 * sat(length((uv - gl_FragCoord.xy / uRes) * uRes) / 30.0);
  c = mix(c, h, k);
  o = vec4(c / max(1.0 - lum(c), 0.0015), t);
}`;

/** 現像: 動きぶれ、にじみ、フィルム調の色 */
export const FINAL = `${COMMON}${LIGHT}
uniform sampler2D tHdr; uniform vec3 uPCam, uPCarPos; uniform mat3 uPRot, uPCarRot; uniform vec2 uPTan, uOut; uniform float uBlur;
out vec4 o;
vec3 aces(vec3 c) {
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
bool inCar(vec3 w, out vec3 l) { l = (w - uCarPos) * uCarRot; return all(lessThan(abs(l - vec3(0, 0.2, 0)), vec3(1.2, 1.15, 2.4))); }
void main() {
  vec2 uv = gl_FragCoord.xy / uOut; vec4 h = textureLod(tHdr, uv, 0.0); vec3 c = h.rgb, l;
  vec3 w = uCam + rayDir(uv * uRes) * min(h.a, 5e3); bool k = inCar(w, l);
  // 周りとの差を少し強めて、時間方向にならした分の甘さを戻す
  vec2 e = 1.0 / uRes;
  vec3 nb = (textureLod(tHdr, uv + vec2(e.x, 0), 0.0).rgb + textureLod(tHdr, uv - vec2(e.x, 0), 0.0).rgb + textureLod(tHdr, uv + vec2(0, e.y), 0.0).rgb + textureLod(tHdr, uv - vec2(0, e.y), 0.0).rgb) * 0.25;
  c = max(c + clamp(c - nb, -0.15 * c, 0.25 * c) * 0.6, 0.0);
  vec3 q = ((k ? uPCarPos + uPCarRot * l : w) - uPCam) * uPRot;
  vec2 v = (uv - (q.xy / -q.z / uPTan * 0.5 + 0.5)) * uBlur; float m = length(v); v *= min(1.0, 0.035 / max(m, 1e-5));
  if (m > 0.0008 && q.z < 0.0) {
    float j = ign(gl_FragCoord.xy + fract(uTime) * 61.0), n = 1.0; vec3 s = c;
    for (int i = 0; i < 8; i++) {
      vec2 u = uv + v * ((float(i) + j) / 8.0 - 0.5); vec4 z = textureLod(tHdr, u, 0.0); vec3 a;
      if (inCar(uCam + rayDir(u * uRes) * min(z.a, 5e3), a) == k) { s += min(z.rgb, vec3(20.0)); n += 1.0; }
    }
    c = s / n;
  }
  vec3 bl = vec3(0.0);
  for (int i = 2; i < 8; i++) { float r = exp2(float(i)) * 0.5; vec3 a = vec3(0.0);
    for (int j = 0; j < 4; j++) { vec3 b = textureLod(tHdr, uv + (vec2(j & 1, j >> 1) * 2.0 - 1.0) * r / uRes, float(i)).rgb; a += b / (1.0 + 0.04 * lum(b)); }
    bl += a / 24.0; }
  c = mix(c, bl, 0.075) + bl * 0.018;
  // レンズの中で散る太陽光
  vec3 S = uSun * uRot;
  if (S.z < 0.0) {
    vec2 su = S.xy / -S.z / uTan * 0.5 + 0.5; float vis = 0.0;
    for (int i = 0; i < 8; i++) { float a = float(i) * 2.4; vis += step(5e3, textureLod(tHdr, su + vec2(cos(a) * uOut.y / uOut.x, sin(a)) * 0.008, 0.0).a); }
    if (all(greaterThan(su, vec2(0.0))) && all(lessThan(su, vec2(1.0)))) {
      vec2 g = (uv - su) * vec2(uOut.x / uOut.y, 1.0); float r = length(g), a = atan(g.y, g.x);
      c += vSun / max(vSun.r, vSun.b) * vis / 8.0 * (0.022 * exp(-r * 2.6) + 0.13 * exp(-r * 9.0) * (0.75 + 0.25 * pow(abs(cos(a * 7.0 + 0.4)), 6.0)) + 0.5 * exp(-r * 32.0));
    }
  }
  vec2 g = (uv - 0.5) * vec2(uOut.x / uOut.y, 1.0); c /= sq(1.0 + dot(g, g) * 0.34);
  float L = lum(c);
  c = mix(c * vec3(0.95, 0.99, 1.09), c * vec3(1.03, 1.0, 0.95), smoothstep(0.02, 0.4, L));
  c = aces(max(vec3(0.0), mix(vec3(L), c, 1.06)) * 1.55);
  c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c += (fract(sin(dot(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.022 * (1.0 - 0.6 * dot(c, vec3(0.333)));
  o = vec4(c, 1.0);
}`;
