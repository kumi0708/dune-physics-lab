// ラリーレイド車両のモデル。座標は物理と同じ(原点=重心, X=左, Y=上, Z=前)。
// 外板は断面を補間した一枚の曲面で作り、分割線・窓・ロゴは投影テクスチャで描く。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SPEC } from '../vehicle/Vehicle.js';
import { LUGS } from './trackMap.js';
import { ENV_GLSL } from './env.js';

// 砂丘と砂煙の影を、車体の画素ごとに太陽光へ掛ける
const SUN_LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  'getDirectionalLightInfo( directionalLight, directLight );\n directLight.color *= duneShade(vWorldP) * dustShade(vWorldP);',
);

const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const ARCH = [[SPEC.axleFront, -0.1, 0.615], [SPEC.axleRear, -0.1, 0.625]]; // z, y, 半径

// ---- 外板の曲面 -------------------------------------------------------------
// 前後方向の各位置での寸法。[z, 床, 最大幅, 幅が最大の高さ, 肩の高さ, 窓下幅, 屋根幅, 屋根の高さ, 中央の膨らみ]
const KEYS = [
  [2.14, 0.05, 0.50, 0.15, 0.27, 0.40, 0.30, 0.29, 0.015],
  [2.06, -0.05, 0.62, 0.14, 0.36, 0.50, 0.38, 0.39, 0.025],
  [1.88, -0.14, 0.72, 0.14, 0.47, 0.56, 0.42, 0.485, 0.03],
  [1.50, -0.2, 0.76, 0.14, 0.555, 0.58, 0.44, 0.555, 0.035],
  [1.12, -0.24, 0.79, 0.12, 0.585, 0.62, 0.48, 0.60, 0.04],
  [0.94, -0.25, 0.82, 0.10, 0.592, 0.69, 0.57, 0.64, 0.05],
  [0.60, -0.26, 0.86, 0.08, 0.60, 0.745, 0.63, 0.86, 0.06],
  [0.28, -0.26, 0.875, 0.08, 0.61, 0.765, 0.635, 1.045, 0.05],
  [0.0, -0.26, 0.88, 0.08, 0.62, 0.77, 0.635, 1.11, 0.045],
  [-0.4, -0.26, 0.88, 0.09, 0.635, 0.765, 0.63, 1.115, 0.045],
  [-0.8, -0.25, 0.875, 0.11, 0.65, 0.745, 0.605, 1.075, 0.045],
  [-1.15, -0.22, 0.85, 0.14, 0.655, 0.71, 0.57, 0.985, 0.04],
  [-1.55, -0.13, 0.81, 0.18, 0.645, 0.66, 0.53, 0.86, 0.035],
  [-1.92, 0.0, 0.76, 0.22, 0.615, 0.60, 0.49, 0.735, 0.03],
  [-2.08, 0.1, 0.68, 0.26, 0.57, 0.52, 0.42, 0.62, 0.02],
];

const hermite = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));

export function station(z) {
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1][0] > z) i++;
  const k = [KEYS[Math.max(0, i - 1)], KEYS[i], KEYS[i + 1], KEYS[Math.min(KEYS.length - 1, i + 2)]];
  const t = Math.min(1, Math.max(0, (KEYS[i][0] - z) / (KEYS[i][0] - KEYS[i + 1][0])));
  // 間隔が不均一でも行き過ぎないよう、線形補間と混ぜる
  return KEYS[0].map((_, c) => hermite(k[0][c], k[1][c], k[2][c], k[3][c], t) * 0.65 + (k[1][c] + (k[2][c] - k[1][c]) * t) * 0.35);
}

/** 断面の制御点。角は細かい丸みを持つ */
function profile(z) {
  const [, yb, w, ym, ys, wg, wt, yt, cr] = station(z);
  return [
    [0, yb], [w * 0.74, yb], [w * 0.9, yb + 0.03], [w * 0.965, yb + 0.11], [w, ym], [w * 0.992, ys - 0.15],
    [w * 0.965, ys - 0.05], [w * 0.925, ys - 0.012], [wg + 0.012, ys + 0.008], [wg - 0.008, ys + 0.03],
    [wg + (wt - wg) * 0.55, ys + (yt - ys) * 0.55], [wt, yt - 0.055], [wt * 0.955, yt - 0.015], [wt * 0.86, yt + cr * 0.22], [wt * 0.45, yt + cr * 0.8], [0, yt + cr],
  ];
}

const SEG_T = 110;
/** u: 0(底の中央)→ 1(上の中央) */
function hullPoint(z, u, P = profile(z)) {
  const g = u * (P.length - 1);
  const i = Math.min(P.length - 2, Math.floor(g)), t = g - i;
  const a = P[Math.max(0, i - 1)], b = P[i], c = P[i + 1], d = P[Math.min(P.length - 1, i + 2)];
  let x = hermite(a[0], b[0], c[0], d[0], t) * 0.6 + (b[0] + (c[0] - b[0]) * t) * 0.4;
  let y = hermite(a[1], b[1], c[1], d[1], t) * 0.6 + (b[1] + (c[1] - b[1]) * t) * 0.4;
  x = Math.max(0, x);
  // オーバーフェンダー: ホイールアーチの縁へ向かって張り出す
  if (x > 0.35 && y > -0.35) {
    for (const [az, ay, R] of ARCH) {
      const dist = Math.hypot(z - az, (y - ay) * 0.98);
      const e = dist - R;
      const f = e < 0 ? 1 : Math.exp(-((e / 0.155) ** 2));
      const top = THREE.MathUtils.smoothstep(x, 0.42, 0.66) * (1 - 0.62 * THREE.MathUtils.smoothstep(Math.abs(z), 1.9, 2.16));
      const target = 1.115 - Math.max(0, e) * 0.35;
      if (target > x) x += (target - x) * f * top;
      y += 0.075 * f * top * THREE.MathUtils.smoothstep(y, 0.3, 0.5);
    }
  }
  return [x, y];
}

function hullGeometry() {
  const zs = [];
  const z0 = KEYS[0][0], z1 = KEYS[KEYS.length - 1][0];
  const NZ = 190;
  for (let i = 0; i <= NZ; i++) zs.push(z0 + (z1 - z0) * (i / NZ));
  const pos = [], idx = [];
  const W = SEG_T * 2 + 1;
  for (const z of zs) {
    const P = profile(z);
    for (let k = -SEG_T; k <= SEG_T; k++) {
      const [x, y] = hullPoint(z, 1 - Math.abs(k) / SEG_T, P);
      pos.push(k < 0 ? x : -x, y, z);
    }
  }
  for (let i = 0; i < NZ; i++) {
    for (let k = 0; k < W - 1; k++) {
      const a = i * W + k, b = a + 1, c = a + W, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  // 前後の端をふさぐ
  for (const [row, flip] of [[0, true], [NZ, false]]) {
    const base = pos.length / 3;
    const z = zs[row];
    const s = station(z);
    for (let k = 0; k < W; k++) pos.push(pos[(row * W + k) * 3], pos[(row * W + k) * 3 + 1], z);
    pos.push(0, (s[1] + s[7]) / 2, z + (flip ? 0.03 : -0.03));
    for (let k = 0; k < W - 1; k++) flip ? idx.push(base + W, base + k, base + k + 1) : idx.push(base + W, base + k + 1, base + k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 高さ y の側面が x いくつにあるか */
function sideX(z, y) {
  const P = profile(z);
  let best = 0, bd = 9;
  for (let k = Math.round(SEG_T * 0.13); k < SEG_T * 0.87; k++) {
    const [x, yy] = hullPoint(z, k / SEG_T, P);
    const d = Math.abs(yy - y);
    if (d < bd - 1e-4 && x > 0.4) { bd = d; best = x; }
  }
  return best;
}

// ---- 部品の道具 -------------------------------------------------------------
const place = (g, x, y, z, rx = 0, ry = 0, rz = 0) => {
  g.applyMatrix4(new THREE.Matrix4().compose(v3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), v3(1, 1, 1)));
  return g;
};
const rbox = (w, h, d, x, y, z, rx, ry, rz, r = 0.012) => place(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), x, y, z, rx, ry, rz);
const cyl = (r, h, x, y, z, rx, ry, rz, seg = 24, r2 = r) => place(new THREE.CylinderGeometry(r, r2, h, seg), x, y, z, rx, ry, rz);
const tube = (pts, r, closed = false, tension = 0.12) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => v3(...p)), closed, 'catmullrom', tension), Math.max(12, pts.length * 10), r, 10, closed);
function merge(list) {
  return mergeGeometries(list.map((g) => {
    const f = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(f.attributes)) if (k !== 'position' && k !== 'normal') f.deleteAttribute(k);
    return f;
  }));
}

// ---- タイヤとホイール -------------------------------------------------------
function wheelGeometry() {
  const R = SPEC.radius, W = SPEC.width / 2;
  const prof = [[0.262, -W * 0.78], [0.272, -W * 0.93], [0.3, -W * 1.0], [0.345, -W * 1.035], [0.39, -W * 1.03], [0.425, -W * 0.98], [R - 0.024, -W * 0.88], [R - 0.0165, -W * 0.7], [R - 0.0145, -W * 0.3], [R - 0.014, 0], [R - 0.0145, W * 0.3], [R - 0.0165, W * 0.7], [R - 0.024, W * 0.88], [0.425, W * 0.98], [0.39, W * 1.03], [0.345, W * 1.035], [0.3, W * 1.0], [0.272, W * 0.93], [0.262, W * 0.78]];
  const curve = new THREE.CatmullRomCurve3(prof.map(([r, y]) => v3(r, y, 0)), false, 'catmullrom', 0.3);
  const parts = [new THREE.LatheGeometry(curve.getPoints(70).map((p) => new THREE.Vector2(p.x, p.y)), 72)];
  // トレッド。中央の V 字ブロック、肩のブロック、サイドウォールまで回り込む突起
  const block = (w, d, h, taper) => {
    const g = new THREE.BoxGeometry(h, w, d, 1, 1, 1);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) if (p.getX(k) > 0) { p.setY(k, p.getY(k) * taper); p.setZ(k, p.getZ(k) * taper); }
    g.computeVertexNormals();
    return g;
  };
  for (let i = 0; i < LUGS; i++) {
    for (const s of [-1, 1]) {
      const a = ((i + (s > 0 ? 0.5 : 0)) / LUGS) * Math.PI * 2;
      parts.push(place(place(block(W * 0.52, 0.048, 0.02, 0.86), R - 0.006, s * W * 0.27, 0, s * 0.46), 0, 0, 0, 0, a));
      parts.push(place(place(block(W * 0.4, 0.052, 0.022, 0.85), R - 0.0085, s * W * 0.76, -0.022, s * 0.2, 0, -s * 0.07), 0, 0, 0, 0, a));
      parts.push(place(place(block(0.014, 0.036, 0.05, 0.8), 0.428, s * W * 0.985, -0.024, 0, 0, s * 0.16), 0, 0, 0, 0, a));
    }
  }
  const lay = (g) => { g.rotateZ(Math.PI / 2); return g; };
  const rubber = lay(merge(parts));

  // 鍛造風の 7 本ツインスポーク。外側へ反った断面を持つ
  const alloy = [];
  const barrel = [[0.262, -W * 0.84], [0.25, -W * 0.8], [0.24, -W * 0.45], [0.228, 0], [0.24, W * 0.45], [0.25, W * 0.8], [0.262, W * 0.84]];
  alloy.push(new THREE.LatheGeometry(barrel.map(([r, y]) => new THREE.Vector2(r, y)), 64));
  for (const s of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      for (const o of [-0.12, 0.12]) {
        const a = (i / 7) * Math.PI * 2;
        const p0 = v3(0.06, s * W * 0.36, o * 0.2), p1 = v3(0.15, s * W * 0.5, o * 0.3), p2 = v3(0.243, s * W * 0.72, o * 0.62);
        const sh = new THREE.Shape();
        sh.moveTo(-0.014, -0.017); sh.lineTo(0.014, -0.012); sh.lineTo(0.014, 0.012); sh.lineTo(-0.014, 0.017);
        const g = new THREE.ExtrudeGeometry(sh, { steps: 10, bevelEnabled: false, extrudePath: new THREE.CatmullRomCurve3([p0, p1, p2]) });
        g.rotateY(a);
        alloy.push(g);
      }
    }
    alloy.push(cyl(0.075, 0.03, 0, s * W * 0.36, 0, 0, 0, 0, 40, 0.082));
    alloy.push(cyl(0.032, 0.05, 0, s * W * 0.42, 0, 0, 0, 0, 24));
  }
  const metal = lay(merge(alloy));

  // ビードロックリングとボルト
  const ringG = [], bolts = [];
  for (const s of [-1, 1]) {
    const pts = [[0.252, 0.78], [0.256, 0.95], [0.268, 1.0], [0.288, 0.99], [0.293, 0.9]].map(([r, y]) => new THREE.Vector2(r, s * W * y));
    ringG.push(new THREE.LatheGeometry(s > 0 ? pts : pts.reverse(), 64));
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      bolts.push(cyl(0.0065, 0.012, Math.cos(a) * 0.274, s * W * 1.0, Math.sin(a) * 0.274, 0, 0, 0, 6));
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      bolts.push(cyl(0.0095, 0.022, Math.cos(a) * 0.054, s * W * 0.4, Math.sin(a) * 0.054, 0, 0, 0, 6));
    }
  }
  const disc = [];
  disc.push(cyl(0.178, 0.026, 0, 0.0, 0, 0, 0, 0, 56));
  return { rubber, metal, ring: lay(merge(ringG)), bolts: lay(merge(bolts)), disc: lay(merge(disc)) };
}

// ---- 塗装の図柄 -------------------------------------------------------------
const TEX_W = 2048, TEX_H = 1024;
const SPAN = 4.4; // テクスチャが覆う前後の長さ [m]
const SIDE_Y0 = -0.45, SIDE_H = SPAN * (TEX_H / TEX_W);
const PETROL = '#0b3f4c', CREAM = '#d9cbb0', ORANGE = '#cf4a12', BLACK = '#101112';

/**
 * 側面(side=true, 縦軸 Y)または上面(縦軸 X)の図柄を描く。
 * color: 塗装色 / mask: R=溝, G=ガラス, B=樹脂・カーボン
 */
function livery(side) {
  const make = () => { const c = document.createElement('canvas'); c.width = TEX_W; c.height = TEX_H; return c; };
  const cc = make(), mc = make();
  const c = cc.getContext('2d'), m = mc.getContext('2d');
  const S = TEX_W / SPAN;
  // 描画座標をメートルにする。横軸は前(+Z)が右
  for (const x of [c, m]) {
    x.setTransform(S, 0, 0, -S, TEX_W / 2, side ? TEX_H + SIDE_Y0 * S : TEX_H / 2);
    x.lineJoin = x.lineCap = 'round';
  }
  const poly = (x, pts, fill) => { x.fillStyle = fill; x.beginPath(); pts.forEach((p, i) => x[i ? 'lineTo' : 'moveTo'](...p)); x.closePath(); x.fill(); };
  const rpoly = (x, pts, r, op, style, lw) => {
    x.beginPath();
    pts.forEach((p, i) => {
      const n = pts[(i + 1) % pts.length], q = pts[(i + pts.length - 1) % pts.length];
      if (i === 0) x.moveTo((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
      x.arcTo(p[0], p[1], n[0], n[1], r);
    });
    x.closePath();
    if (op === 'fill') { x.fillStyle = style; x.fill(); } else { x.strokeStyle = style; x.lineWidth = lw; x.stroke(); }
  };
  const text = (s, z, y, size, color, weight = 700, align = 'center', flip = 1) => {
    c.save();
    c.translate(z, y);
    c.scale(flip / 100, -1 / 100);
    c.font = `${weight} ${size * 100}px "Barlow Condensed", sans-serif`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(s, 0, 0);
    c.restore();
  };
  const gap = (pts, r = 0.04, lw = 0.0085) => rpoly(m, pts, r, 'stroke', '#ff0000', lw);
  c.fillStyle = PETROL; c.fillRect(-3, -2, 6, 4);
  m.fillStyle = '#000'; m.fillRect(-3, -2, 6, 4);

  if (side) {
    // 塗り分け: 後ろへ流れる斜めの帯
    poly(c, [[-2.3, -0.6], [-2.3, 0.30], [-0.5, 0.115], [1.2, 0.02], [2.3, 0.06], [2.3, -0.6]], CREAM);
    poly(c, [[-2.3, 0.30], [-2.3, 0.365], [-0.5, 0.155], [1.2, 0.05], [2.3, 0.085], [2.3, 0.06], [1.2, 0.02], [-0.5, 0.115]], ORANGE);
    // 窓
    const win = [[0.83, 0.655], [0.34, 1.0], [0.05, 1.052], [-0.62, 1.04], [-0.86, 0.96], [-0.95, 0.70]];
    rpoly(m, win, 0.07, 'fill', '#0000ff');
    m.globalCompositeOperation = 'source-over';
    rpoly(m, [[0.76, 0.672], [0.33, 0.978], [0.06, 1.026], [-0.03, 1.026], [-0.05, 0.676]], 0.05, 'fill', '#00ff00');
    rpoly(m, [[-0.1, 0.676], [-0.085, 1.024], [-0.6, 1.014], [-0.82, 0.945], [-0.9, 0.712]], 0.05, 'fill', '#00ff00');
    // ドアとパネルの分割線
    gap([[0.74, 0.62], [0.78, 0.2], [0.72, -0.12], [-0.02, -0.12], [-0.05, 0.62]], 0.08);
    gap([[-0.08, 0.62], [-0.06, -0.12], [-0.6, -0.12], [-0.72, 0.1], [-0.78, 0.64]], 0.1);
    m.strokeStyle = '#ff0000'; m.lineWidth = 0.008;
    m.beginPath(); m.moveTo(-0.98, 0.66); m.lineTo(-1.02, 0.52); m.moveTo(-2.0, 0.6); m.lineTo(-1.9, 0.3); m.moveTo(2.05, 0.3); m.lineTo(1.98, 0.05); m.moveTo(2.2, 0.36); m.lineTo(1.7, 0.5); m.lineTo(1.02, 0.575); m.stroke();
    // ドアハンドルと給油口、エアアウトレット
    rpoly(m, [[0.06, 0.52], [0.2, 0.52], [0.2, 0.485], [0.06, 0.485]], 0.015, 'fill', '#0000ff');
    rpoly(m, [[-0.66, 0.53], [-0.52, 0.53], [-0.52, 0.495], [-0.66, 0.495]], 0.015, 'fill', '#0000ff');
    m.strokeStyle = '#ff0000'; m.beginPath(); m.arc(-0.92, 0.5, 0.055, 0, 7); m.stroke();
    for (let i = 0; i < 4; i++) rpoly(m, [[0.9 - i * 0.03, 0.42 - i * 0.05], [0.98 - i * 0.03, 0.44 - i * 0.05], [0.97 - i * 0.03, 0.415 - i * 0.05], [0.89 - i * 0.03, 0.395 - i * 0.05]], 0.006, 'fill', '#ff00ff');
    // 下回りの樹脂パネル
    rpoly(m, [[0.86, -0.13], [0.9, -0.5], [-0.86, -0.5], [-0.82, -0.13]], 0.03, 'fill', '#0000ff');
    // 留め具
    m.fillStyle = '#c00000';
    for (let i = 0; i < 12; i++) { m.beginPath(); m.arc(0.78 - i * 0.14, -0.155, 0.006, 0, 7); m.fill(); }
    // ゼッケンとロゴ
    rpoly(c, [[0.58, 0.43], [0.58, 0.02], [0.08, 0.02], [0.08, 0.43]], 0.012, 'fill', '#e8e2d2');
    poly(c, [[0.575, 0.425], [0.575, 0.365], [0.085, 0.365], [0.085, 0.425]], ORANGE);
  } else {
    // 上面: 中央の帯、ボンネットの分割線とダクト、フロントガラス
    poly(c, [[-2.4, -0.2], [2.4, -0.13], [2.4, 0.13], [-2.4, 0.2]], CREAM);
    poly(c, [[-2.4, 0.2], [2.4, 0.13], [2.4, 0.155], [-2.4, 0.235]], ORANGE);
    poly(c, [[-2.4, -0.2], [2.4, -0.13], [2.4, -0.155], [-2.4, -0.235]], ORANGE);
    const ws = [[0.95, -0.6], [1.0, 0], [0.95, 0.6], [0.32, 0.56], [0.27, 0], [0.32, -0.56]];
    rpoly(m, [[0.97, -0.655], [1.03, 0], [0.97, 0.655], [0.29, 0.6], [0.235, 0], [0.29, -0.6]], 0.05, 'fill', '#0000ff');
    rpoly(m, ws, 0.06, 'fill', '#00ff00');
    rpoly(m, [[-1.0, -0.5], [-1.02, 0], [-1.0, 0.5], [-1.5, 0.44], [-1.52, 0], [-1.5, -0.44]], 0.05, 'fill', '#0000ff');
    for (let i = 0; i < 6; i++) { m.strokeStyle = '#ff00ff'; m.lineWidth = 0.02; m.beginPath(); m.moveTo(-1.08 - i * 0.075, -0.38); m.lineTo(-1.08 - i * 0.075, 0.38); m.stroke(); }
    gap([[2.02, -0.42], [2.06, 0], [2.02, 0.42], [1.1, 0.6], [1.08, 0], [1.1, -0.6]], 0.06);
    gap([[0.16, -0.5], [0.16, 0.5], [-0.42, 0.5], [-0.42, -0.5]], 0.05);
    for (const s of [1, -1]) {
      rpoly(m, [[1.66, s * 0.22], [1.66, s * 0.4], [1.34, s * 0.45], [1.34, s * 0.24]], 0.03, 'fill', '#0000ff');
      m.strokeStyle = '#ff00ff'; m.lineWidth = 0.016;
      for (let i = 0; i < 4; i++) { m.beginPath(); m.moveTo(1.6 - i * 0.07, s * 0.24); m.lineTo(1.6 - i * 0.07, s * 0.42); m.stroke(); }
      m.fillStyle = '#c00000';
      for (const [z, x] of [[1.96, 0.36], [1.18, 0.52]]) { m.beginPath(); m.arc(z, s * x, 0.017, 0, 7); m.fill(); }
    }
  }
  return { cc, mc, text, c };
}

function liveryTextures() {
  const tex = (c, srgb) => {
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const top = livery(false);
  // 左右で文字が裏返らないよう、側面の図柄は 2 枚作る
  const sides = [1, -1].map((flip) => {
    const s = livery(true);
    // 車体左側(+X)から見ると前は左にある
    const f = flip > 0 ? -1 : 1;
    s.text('316', 0.33, 0.19, 0.34, BLACK, 700, 'center', f);
    s.text('WADACHI RAID', 0.33, 0.395, 0.052, '#fff6e6', 700, 'center', f);
    s.text('WADACHI', -0.42, 0.33, 0.17, CREAM, 700, 'center', f);
    s.text('SAND LAB', -1.72, 0.44, 0.085, CREAM, 700, 'center', f);
    s.text('DUNE WORKS', 0.45, -0.055, 0.075, PETROL, 700, 'center', f);
    s.text('ERG', -0.38, -0.02, 0.12, ORANGE, 700, 'center', f);
    s.text('ERG', 1.55, 0.53, 0.055, CREAM, 700, 'center', f);
    return s;
  });
  return { sideL: tex(sides[0].cc, true), sideR: tex(sides[1].cc, true), sideM: tex(sides[0].mc), top: tex(top.cc, true), topM: tex(top.mc) };
}

// ---- 砂ぼこり ---------------------------------------------------------------
/** どの素材にも砂をかぶせる。上向きの面、低い位置、奥まった所ほど厚い */
function dusty(mat, shared, { amount = 1, extraPars = '', extraColor = '', extraRough = '', extraNormal = '' } = {}) {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, mat.userData.uniforms || {});
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN; varying vec3 vLoc; varying vec3 vLocN; varying vec3 vWorldP; uniform mat4 uCarInvM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorldP = (modelMatrix * vec4(position, 1.0)).xyz; vLoc = position; vLocN = normal;\nvObj = (uCarInvM * modelMatrix * vec4(position, 1.0)).xyz; vObjN = normalize(mat3(uCarInvM) * mat3(modelMatrix) * normal);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vObj; varying vec3 vObjN; varying vec3 vLoc; varying vec3 vLocN; varying vec3 vWorldP;
        ${ENV_GLSL}
        uniform sampler2D uNoiseT; uniform float uDust;
        float gDust; float gGap; float gClean = 0.0;
        ${extraPars}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        gGap = 0.0;
        ${extraColor}
        {
          vec3 q = vLoc;
          vec3 w = abs(vLocN); w /= w.x + w.y + w.z;
          vec4 a = texture2D(uNoiseT, q.zy * 0.62) * w.x + texture2D(uNoiseT, q.xz * 0.62) * w.y + texture2D(uNoiseT, q.xy * 0.62) * w.z;
          vec4 b = texture2D(uNoiseT, q.zy * mat2(1.12, 0.71, -0.71, 1.12)) * w.x + texture2D(uNoiseT, q.xz * mat2(1.12, 0.71, -0.71, 1.12)) * w.y + texture2D(uNoiseT, q.xy * mat2(1.12, 0.71, -0.71, 1.12)) * w.z;
          float up = max(vObjN.y, 0.0);
          float low = 1.0 - smoothstep(-0.35, 0.55, vObj.y);
          float rear = smoothstep(-0.7, -2.0, vObj.z);
          float d = up * 0.34 + low * 0.62 + rear * 0.42 + 0.12;
          d = d * (0.72 + 0.56 * a.r) + (b.a - 0.5) * 0.3 + (texture2D(uNoiseT, q.zy * mat2(3.1, -2.3, 2.3, 3.1) + q.x * 2.7).a - 0.5) * 0.24 + gGap * 0.5;
          // 流れ落ちた筋
          d += (texture2D(uNoiseT, vec2(q.z * 1.6, q.y * 0.12)).a - 0.5) * 0.4 * w.x;
          gDust = clamp(smoothstep(0.05, 1.25, d) * uDust * ${amount.toFixed(2)}, 0.0, 0.94);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.43, 0.245, 0.122) * (0.8 + 0.4 * b.a), gDust * (1.0 - 0.45 * gClean));
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        ${extraRough}
        roughnessFactor = mix(roughnessFactor, 0.97, smoothstep(0.0, 0.55, gDust));`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor *= 1.0 - smoothstep(0.0, 0.6, gDust);`)
      .replace('#include <lights_fragment_begin>', SUN_LIGHTS)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${extraNormal}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= 1.0 - smoothstep(0.02, 0.4, gDust);
        #endif`);
  };
  mat.customProgramCacheKey = () => `${amount}|${extraPars.length}|${extraColor.length}|${extraNormal.length}`;
  return mat;
}

export class CarModel {
  constructor(scene, textures, env) {
    const root = (this.root = new THREE.Group());
    scene.add(root);
    this.shared = { ...env.uniforms, uNoiseT: { value: textures.noise }, uDust: { value: 0.5 }, uCarInvM: { value: new THREE.Matrix4() } };
    const sh = this.shared;
    const std = (o, d) => dusty(new THREE.MeshStandardMaterial(o), sh, d);
    const L = liveryTextures();
    // 物理材質を使うが、窓・樹脂・溝は 1 枚の外板の中で描き分ける
    const paint = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.06 });
    paint.userData.uniforms = { tSideL: { value: L.sideL }, tSideR: { value: L.sideR }, tSideM: { value: L.sideM }, tTop: { value: L.top }, tTopM: { value: L.topM } };
    dusty(paint, sh, {
      extraPars: /* glsl */ `
        uniform sampler2D tSideL, tSideR, tSideM, tTop, tTopM;
        vec3 gMask; float gGlass; float gPlastic;
        vec2 sideUv(vec3 p) { return vec2(p.z / ${SPAN.toFixed(2)} + 0.5, (p.y - ${SIDE_Y0.toFixed(2)}) / ${SIDE_H.toFixed(2)}); }
        vec2 topUv(vec3 p) { return vec2(p.z / ${SPAN.toFixed(2)} + 0.5, p.x / ${SIDE_H.toFixed(2)} + 0.5); }
        vec3 maskAt(vec3 p, float k) { return mix(texture2D(tTopM, topUv(p)).rgb, texture2D(tSideM, sideUv(p)).rgb, k); }
        float gSide;`,
      extraColor: /* glsl */ `
        // ホイールアーチを切り抜く
        if (abs(vObj.x) > 0.5) {
          if (length(vObj.zy - vec2(${ARCH[0][0]}, ${ARCH[0][1]})) < ${ARCH[0][2]} || length(vObj.zy - vec2(${ARCH[1][0]}, ${ARCH[1][1]})) < ${ARCH[1][2]}) discard;
        }
        // 側面と上面の図柄を、面の向きで切り替える
        gSide = smoothstep(0.42, 0.5, abs(vObjN.x) * 0.92 - max(vObjN.y, 0.0) * 0.12);
        if (vObj.y > 0.66 && abs(vObj.x) > 0.52) gSide = 1.0;
        vec3 side = vObj.x > 0.0 ? texture2D(tSideL, sideUv(vObj)).rgb : texture2D(tSideR, sideUv(vObj)).rgb;
        diffuseColor.rgb = mix(texture2D(tTop, topUv(vObj)).rgb, side, gSide);
        gMask = maskAt(vObj, gSide);
        gGlass = smoothstep(0.4, 0.6, gMask.g) * step(gMask.b, 0.5);
        gPlastic = smoothstep(0.4, 0.6, gMask.b);
        if (vObjN.y < -0.55 || abs(vObj.z) > 2.09) gPlastic = 1.0;
        gGap = gMask.r;
        vec3 plastic = vec3(0.022) + 0.012 * texture2D(uNoiseT, vObj.zy * 9.0).a;
        // カーボンの綾織り
        vec2 cq = (gSide > 0.5 ? vObj.zy : vObj.zx) * 160.0;
        plastic *= 0.8 + 0.5 * step(0.5, fract((floor(cq.x) + floor(cq.y)) * 0.25));
        diffuseColor.rgb = mix(diffuseColor.rgb, plastic, gPlastic);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.006, 0.008, 0.009), gGlass);
        diffuseColor.rgb *= 1.0 - gGap * 0.93;`,
      extraRough: /* glsl */ `
        roughnessFactor = mix(roughnessFactor, 0.52, gPlastic);
        roughnessFactor = mix(roughnessFactor, 0.05, gGlass);`,
      extraNormal: /* glsl */ `
        {
          // 分割線の溝と、板金のわずかなゆがみ
          float e = 0.0035;
          vec3 g = vec3(maskAt(vObj + vec3(e, 0, 0), gSide).r - maskAt(vObj - vec3(e, 0, 0), gSide).r,
                        maskAt(vObj + vec3(0, e, 0), gSide).r - maskAt(vObj - vec3(0, e, 0), gSide).r,
                        maskAt(vObj + vec3(0, 0, e), gSide).r - maskAt(vObj - vec3(0, 0, e), gSide).r);
          vec3 wob = vec3(texture2D(uNoiseT, vObj.zy * 0.42).rg - 0.5, texture2D(uNoiseT, vObj.xz * 0.42).b - 0.5) * 0.022 * (1.0 - gGlass);
          vec3 no = normalize(vObjN + g * 0.55 + wob);
          normal = normalize((viewMatrix * vec4(inverse(mat3(uCarInvM)) * no, 0.0)).xyz) * faceDirection;
        }`,
    });
    paint.side = THREE.FrontSide;
    // ゆがみ計算のためフラグメント側でも逆行列を使う
    const base = paint.onBeforeCompile;
    paint.onBeforeCompile = (s) => {
      base(s);
      s.fragmentShader = s.fragmentShader.replace('uniform sampler2D uNoiseT;', 'uniform mat4 uCarInvM; uniform sampler2D uNoiseT;');
    };

    const M = {
      paint,
      black: std({ color: 0x141516, roughness: 0.58 }),
      matte: std({ color: 0x0c0d0e, roughness: 0.92, side: THREE.DoubleSide }, { amount: 1.0 }),
      steel: std({ color: 0x55585b, roughness: 0.42, metalness: 0.9 }),
      alloy: std({ color: 0x3b3d3f, roughness: 0.36, metalness: 0.85 }, { amount: 0.8 }),
      bolt: std({ color: 0xb9bcbe, roughness: 0.3, metalness: 1 }, { amount: 0.6 }),
      ring: std({ color: 0xb23a0a, roughness: 0.4, metalness: 0.35 }, { amount: 0.75 }),
      disc: std({ color: 0x8d8f90, roughness: 0.32, metalness: 0.95 }, { amount: 0.45 }),
      spring: std({ color: 0xc23f0c, roughness: 0.38 }, { amount: 0.7 }),
      chrome: std({ color: 0xd8dadb, roughness: 0.12, metalness: 1 }, { amount: 0.35 }),
      rubber: std({ color: 0x171615, roughness: 0.93 }, { amount: 1.12 }),
      lens: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, transmission: 0, transparent: true, opacity: 0.22, clearcoat: 1 }),
      led: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0d8, emissiveIntensity: 16 }),
      tail: new THREE.MeshStandardMaterial({ color: 0x3a0503, emissive: 0xff1c08, emissiveIntensity: 2, roughness: 0.25 }),
    };
    this.M = M;
    const add = (mat, ...geos) => {
      const m = new THREE.Mesh(merge(geos), mat);
      root.add(m);
      return m;
    };
    root.add(new THREE.Mesh(hullGeometry(), paint));

    // ホイールハウスの内張りと骨組み
    const inner = [];
    for (const [z, y, R] of ARCH) {
      for (const s of [1, -1]) {
        const g = new THREE.CylinderGeometry(R + 0.015, R + 0.015, 0.62, 40, 1, true, -Math.PI / 2 - 0.35, Math.PI + 0.7);
        g.rotateX(-Math.PI / 2);
        g.rotateY(Math.PI / 2);
        g.translate(0.8 * s, y, z);
        inner.push(g);
        inner.push(place(new THREE.CircleGeometry(R + 0.015, 40), 0.5 * s, y, z, 0, (s * Math.PI) / 2));
      }
    }
    add(M.matte, ...inner);
    // アーチの縁の樹脂モール
    const lips = [];
    for (const [z, y, R] of ARCH) {
      for (const s of [1, -1]) {
        const pts = [];
        for (let k = 0; k <= 30; k++) {
          const a = -0.2 + (k / 30) * (Math.PI + 0.4);
          const pz = z + Math.cos(a) * R, py = y + Math.sin(a) * R;
          pts.push([s * (Math.max(0.86, sideX(pz, py)) + 0.004), py, pz]);
        }
        lips.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => v3(...p))), 90, 0.017, 8));
      }
    }
    add(M.black, ...lips);

    // シャシー
    const chassis = [rbox(0.92, 0.1, 3.5, 0, -0.26, 0), rbox(0.5, 0.2, 0.5, 0, -0.14, 1.42), rbox(0.5, 0.22, 0.5, 0, -0.13, -1.42)];
    for (const s of [1, -1]) chassis.push(rbox(0.09, 0.09, 1.5, 0.83 * s, -0.27, 0, 0, 0, 0, 0.03), rbox(0.36, 0.3, 0.012, 0.92 * s, -0.27, -2.02, 0.14), rbox(0.05, 0.05, 0.4, 0.9 * s, -0.12, -1.94));
    add(M.black, ...chassis);

    // 前後のバンパー、スキッドプレート、牽引フック
    add(M.steel,
      place(rbox(0.96, 0.014, 0.66, 0, 0, 0), 0, -0.16, 1.92, -0.6),
      place(rbox(0.8, 0.012, 0.44, 0, 0, 0), 0, -0.1, -1.94, 0.62),
      tube([[0.56, 0.16, 2.06], [0.5, 0.05, 2.2], [0.0, 0.035, 2.225], [-0.5, 0.05, 2.2], [-0.56, 0.16, 2.06]], 0.024),
      tube([[0.5, 0.05, 2.2], [0.42, -0.2, 2.02]], 0.02), tube([[-0.5, 0.05, 2.2], [-0.42, -0.2, 2.02]], 0.02),
      cyl(0.034, 0.18, 0.34, 0.03, -2.12, Math.PI / 2, 0, 0, 24, 0.038), cyl(0.034, 0.18, 0.24, 0.03, -2.12, Math.PI / 2, 0, 0, 24, 0.038));
    const hooks = [];
    for (const s of [1, -1]) hooks.push(place(new THREE.TorusGeometry(0.034, 0.011, 10, 24), 0.3 * s, -0.01, 2.23, 0, Math.PI / 2), place(new THREE.TorusGeometry(0.034, 0.011, 10, 24), 0.48 * s, 0.1, -2.12, 0, Math.PI / 2));
    add(M.ring, ...hooks);

    // グリル
    const grille = [rbox(0.78, 0.17, 0.03, 0, 0.16, 2.145)];
    for (let i = 0; i < 5; i++) grille.push(rbox(0.76, 0.011, 0.03, 0, 0.1 + i * 0.03, 2.165, 0.35, 0, 0, 0.003));
    add(M.black, ...grille);

    // 前照灯: 角型 LED。ハウジング、反射板、レンズを重ねる
    const housings = [], leds = [], lenses = [], reflect = [];
    for (const s of [1, -1]) {
      const y = 0.335, z = 2.015;
      const x = (sideX(z, y) - 0.17) * s;
      const turn = (g) => place(g, 0, 0, 0, Math.PI / 2, 0, 0);
      const put = (g, d) => place(place(g, 0, 0, d), x, y, z, -0.06, s * 0.3, 0);
      housings.push(put(turn(new THREE.CylinderGeometry(0.108, 0.09, 0.16, 48, 1, true)), 0.02), put(new THREE.TorusGeometry(0.105, 0.013, 12, 56), 0.1));
      reflect.push(put(turn(new THREE.CylinderGeometry(0.098, 0.045, 0.07, 48, 1, false)), 0.03));
      for (const o of [-0.036, 0.036]) {
        housings.push(put(turn(new THREE.CylinderGeometry(0.031, 0.031, 0.03, 32, 1, true)), 0.075));
        leds.push(put(place(turn(new THREE.CylinderGeometry(0.02, 0.02, 0.012, 24)), o, 0, 0), 0.07));
      }
      const ring = new THREE.TorusGeometry(0.083, 0.0045, 8, 56);
      leds.push(put(ring, 0.074));
      const g = new THREE.SphereGeometry(0.2, 40, 10, 0, Math.PI * 2, 0, 0.53);
      g.rotateX(Math.PI / 2);
      lenses.push(put(g, -0.077));
    }
    // 屋根のライトポッド
    housings.push(rbox(0.98, 0.075, 0.16, 0, 1.145, 0.2, 0.1, 0, 0, 0.03));
    for (const x of [-0.37, -0.185, 0, 0.185, 0.37]) {
      housings.push(cyl(0.077, 0.09, x, 1.19, 0.24, Math.PI / 2, 0, 0, 36, 0.062));
      reflect.push(cyl(0.066, 0.03, x, 1.19, 0.279, Math.PI / 2, 0, 0, 36, 0.03));
      leds.push(cyl(0.015, 0.012, x, 1.19, 0.274, Math.PI / 2, 0, 0, 20));
      const g = new THREE.SphereGeometry(0.12, 32, 10, 0, Math.PI * 2, 0, 0.6);
      g.rotateX(Math.PI / 2);
      lenses.push(place(g, x, 1.19, 0.19));
      const rim = new THREE.TorusGeometry(0.071, 0.008, 10, 40);
      housings.push(place(rim, x, 1.19, 0.286));
    }
    add(M.black, ...housings);
    add(M.chrome, ...reflect);
    this.leds = add(M.led, ...leds);
    this.lens = add(M.lens, ...lenses);
    this.tail = add(M.tail, rbox(0.17, 0.035, 0.02, 0.45 * 1, 0.47, -2.085), rbox(0.17, 0.035, 0.02, -0.45, 0.47, -2.085), rbox(0.3, 0.02, 0.02, 0, 0.74, -1.98));

    // ミラー、吸気ダクト、リアウイング、ワイパー、窓枠のモール
    const trim = [];
    for (const s of [1, -1]) {
      trim.push(rbox(0.17, 0.115, 0.1, 0.94 * s, 0.735, 0.62, 0, s * 0.12, 0, 0.035), tube([[0.76 * s, 0.67, 0.64], [0.88 * s, 0.7, 0.63]], 0.013));
      trim.push(rbox(0.024, 0.2, 0.34, 0.56 * s, 0.86, -1.74, -0.2, 0, 0, 0.01));
      trim.push(tube([[0.2 * s, 0.655, 1.0], [0.36 * s, 0.76, 0.83], [0.44 * s, 0.83, 0.72]], 0.007), tube([[0.02 * s + 0.02, 0.655, 1.02], [0.2 * s, 0.655, 1.0]], 0.009));
    }
    trim.push(rbox(1.26, 0.022, 0.24, 0, 0.955, -1.79, 0.12, 0, 0, 0.01), rbox(0.36, 0.1, 0.44, 0, 1.18, -0.34, 0.05, 0, 0, 0.045));
    add(M.black, ...trim);
    add(M.matte, rbox(0.3, 0.06, 0.02, 0, 1.19, -0.115, 0, 0, 0, 0.01));
    const glassM = [];
    for (const s of [1, -1]) glassM.push(rbox(0.14, 0.088, 0.006, 0.94 * s, 0.735, 0.568, 0, s * 0.12));
    add(M.chrome, ...glassM);

    // ---- 足回り ----
    const W = wheelGeometry();
    const wheel = () => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(W.rubber, M.rubber), new THREE.Mesh(W.metal, M.alloy), new THREE.Mesh(W.ring, M.ring), new THREE.Mesh(W.bolts, M.bolt), new THREE.Mesh(W.disc, M.disc));
      return g;
    };
    this.wheels = [SPEC.trackHalf, -SPEC.trackHalf, SPEC.trackHalf, -SPEC.trackHalf].map((x, i) => {
      const steer = new THREE.Group();
      const spin = wheel();
      steer.add(spin);
      const s = Math.sign(x);
      // ナックルとキャリパー(回らない部分)
      const cal = new THREE.Mesh(merge([rbox(0.075, 0.15, 0.085, 0, 0.12, -0.115, -0.75, 0, 0, 0.018)]), M.ring);
      const upright = new THREE.Mesh(merge([rbox(0.05, 0.32, 0.09, -0.115 * s, 0.02, 0, 0, 0, 0, 0.02), cyl(0.06, 0.13, -0.07 * s, 0, 0, 0, 0, Math.PI / 2)]), M.steel);
      steer.add(cal, upright);
      root.add(steer);
      const z = i < 2 ? SPEC.axleFront : SPEC.axleRear;
      const link = (a, off, r, mat) => ({ a: v3(...a), off: v3(...off), r, mat });
      const links = [
        link([0.34 * s, -0.22, z + 0.27], [-0.13 * s, -0.12, 0.01], 0.021, M.steel),
        link([0.34 * s, -0.22, z - 0.27], [-0.13 * s, -0.12, -0.01], 0.021, M.steel),
        link([0.4 * s, 0.1, z + 0.18], [-0.13 * s, 0.15, 0], 0.016, M.steel),
        link([0.4 * s, 0.1, z - 0.18], [-0.13 * s, 0.15, 0], 0.016, M.steel),
        link([0.22 * s, -0.1, z], [-0.1 * s, 0, 0], 0.023, M.black), // ドライブシャフト
        link([0.52 * s, 0.4, z + 0.07], [-0.27 * s, -0.09, 0.04], 0.026, M.chrome),
        link([0.52 * s, 0.4, z - 0.1], [-0.27 * s, -0.09, -0.05], 0.03, M.black),
      ].map((l) => {
        l.mesh = new THREE.Mesh(new THREE.CylinderGeometry(l.r, l.r, 1, 16), l.mat);
        root.add(l.mesh);
        return l;
      });
      const pts = [];
      for (let k = 0; k <= 180; k++) {
        const t = k / 180;
        pts.push(v3(Math.cos(t * Math.PI * 18) * 0.056, t - 0.5, Math.sin(t * Math.PI * 18) * 0.056));
      }
      const coil = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 260, 0.0085, 7), M.spring);
      root.add(coil);
      return { steer, spin, links, coil };
    });

    // アンテナと旗
    this.whip = new THREE.Group();
    this.whip.position.set(-0.5, 0.72, -1.72);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.008, 2.1, 8), M.black);
    rod.position.y = 1.05;
    const flagGeo = new THREE.PlaneGeometry(0.4, 0.25, 18, 6);
    flagGeo.translate(0.2, 0, 0);
    this.flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color: 0xb53a0c, roughness: 0.9, side: THREE.DoubleSide }));
    this.flag.position.y = 1.95;
    this.flagBase = flagGeo.attributes.position.array.slice();
    this.whip.add(rod, this.flag);
    root.add(this.whip);
    this.sway = { x: 0, z: 0, vx: 0, vz: 0 };

    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.material !== M.lens;
      o.receiveShadow = true;
      o.layers.enable(1);
    });
    this.lens.layers.disable(1);
  }

  update(dt, pose, car, wind) {
    this.root.position.copy(pose.pos);
    this.root.quaternion.copy(pose.quat);
    this.root.updateMatrixWorld();
    this.shared.uCarInvM.value.copy(this.root.matrixWorld).invert();
    const up = v3(0, 1, 0);
    car.wheels.forEach((w, i) => {
      const V = this.wheels[i];
      const hub = v3(w.x, SPEC.mountY - pose.len[i], w.z);
      V.steer.position.copy(hub);
      V.steer.rotation.y = w.steer;
      V.spin.rotation.x = pose.spin[i];
      V.links.forEach((l, k) => {
        const b = hub.clone().add(l.off);
        const d = b.clone().sub(l.a);
        const L = d.length();
        l.mesh.position.copy(l.a).addScaledVector(d, 0.5);
        l.mesh.scale.y = L;
        l.mesh.quaternion.setFromUnitVectors(up, d.normalize());
        if (k === 5) {
          V.coil.position.copy(l.a).addScaledVector(d, L * 0.42);
          V.coil.quaternion.copy(l.mesh.quaternion);
          V.coil.scale.y = L * 0.72;
        }
      });
    });
    this.M.tail.emissiveIntensity = car.brake > 0.1 && car.gear > 0 ? 26 : 2.5;
    // 走るほど砂をかぶる
    const u = this.shared.uDust;
    u.value = Math.min(1, u.value + dt * Math.min(20, Math.abs(car.speed)) * 0.00012);

    // アンテナは車体の加速度で揺れる
    const inv = this.root.quaternion.clone().invert();
    const acc = v3(...car.acc).applyQuaternion(inv);
    const vel = v3(...car.vel).applyQuaternion(inv);
    const s = this.sway;
    const h = Math.min(dt, 1 / 40);
    s.vx += (-s.x * 90 - s.vx * 4 - THREE.MathUtils.clamp(acc.z, -20, 20) * 0.9 - vel.z * 0.35) * h;
    s.vz += (-s.z * 90 - s.vz * 4 + THREE.MathUtils.clamp(acc.x, -20, 20) * 0.9) * h;
    s.x = THREE.MathUtils.clamp(s.x + s.vx * h, -0.6, 0.6);
    s.z = THREE.MathUtils.clamp(s.z + s.vz * h, -0.6, 0.6);
    this.whip.rotation.set(s.x, 0, s.z);
    const flow = v3(wind.x * 5, 0, wind.y * 5).applyQuaternion(inv).sub(vel);
    this.flag.rotation.y = Math.atan2(-flow.z, flow.x);
    this.t = (this.t || 0) + dt * (4 + Math.min(20, flow.length()));
    const p = this.flag.geometry.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = this.flagBase[k * 3], y = this.flagBase[k * 3 + 1];
      p.array[k * 3 + 2] = (Math.sin(x * 17 - this.t + y * 3) * 0.045 + Math.sin(x * 31 - this.t * 1.7 - y * 5) * 0.014) * (x / 0.4);
      p.array[k * 3 + 1] = y - x * x * 0.16;
    }
    p.needsUpdate = true;
    this.flag.geometry.computeVertexNormals();
  }
}
