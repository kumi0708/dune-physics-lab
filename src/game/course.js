// ラリーのコース生成、経路探索、自動運転。

export const GRID = 5; // 経路探索の格子間隔 [m]

const tan = (d) => Math.tan((d * Math.PI) / 180);

/** 砂丘を一周するウェイポイントを、平らな場所を選んで置く */
export function createWaypoints(field, count = 8) {
  const list = [];
  const R = [150, 215, 175, 225, 160, 220, 185, 205];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + 0.35;
    const cx = Math.cos(a) * R[i % R.length];
    const cz = Math.sin(a) * R[i % R.length];
    let best = null;
    for (let q = 0; q < 90; q++) {
      const t = q * 2.4;
      const r = Math.sqrt(q) * 3.6;
      const x = cx + Math.cos(t) * r;
      const z = cz + Math.sin(t) * r;
      const slope = 1 - field.normalAt(x, z, 4)[1];
      const score = slope * 60 + r * 0.02 - field.heightAt(x, z) * 0.03;
      if (!best || score < best.score) best = { x, z, score };
    }
    list.push({ x: best.x, z: best.z, radius: 9 });
  }
  return list;
}

/** 登れない斜面(スリップフェイス)を避ける経路を A* で求める */
export function findPath(field, from, to) {
  const half = Math.floor((field.extent - 12) / GRID);
  const w = half * 2 + 1;
  const id = (i, j) => (j + half) * w + (i + half);
  const clampI = (v) => Math.max(-half, Math.min(half, Math.round(v / GRID)));
  const h = new Float32Array(w * w);
  for (let j = -half; j <= half; j++) for (let i = -half; i <= half; i++) h[id(i, j)] = field.heightAt(i * GRID, j * GRID);
  // 各格子点の周囲にある最も急な斜面。スリップフェイスの縁は崩れて落ちるので近寄らない
  const steep = new Float32Array(w * w);
  for (let j = -half + 1; j < half; j++) for (let i = -half + 1; i < half; i++) {
    const k = id(i, j);
    steep[k] = Math.max(Math.abs(h[k + 1] - h[k]), Math.abs(h[k - 1] - h[k]), Math.abs(h[k + w] - h[k]), Math.abs(h[k - w] - h[k])) / GRID;
  }
  const hazard = new Float32Array(w * w);
  for (let j = -half + 1; j < half; j++) for (let i = -half + 1; i < half; i++) {
    let m = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) m = Math.max(m, steep[id(i + a, j + b)]);
    hazard[id(i, j)] = Math.min(1, Math.max(0, (m - tan(17)) / (tan(28) - tan(17))));
  }
  const si = clampI(from.x), sj = clampI(from.z);
  const ti = clampI(to.x), tj = clampI(to.z);
  const g = new Float32Array(w * w).fill(Infinity);
  const came = new Int32Array(w * w).fill(-1);
  const heap = [];
  const push = (n) => {
    heap.push(n);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[p][0] <= heap[k][0]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        let c = k * 2 + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[k][0] <= heap[c][0]) break;
        [heap[k], heap[c]] = [heap[c], heap[k]];
        k = c;
      }
    }
    return top;
  };
  const s0 = id(si, sj);
  g[s0] = 0;
  push([0, si, sj]);
  const goal = id(ti, tj);
  while (heap.length) {
    const [, i, j] = pop();
    const k = id(i, j);
    if (k === goal) break;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = i + di, nj = j + dj;
        if (Math.abs(ni) > half || Math.abs(nj) > half) continue;
        const nk = id(ni, nj);
        const len = Math.hypot(di, dj) * GRID;
        // 区間の途中にある急な段差も見落とさないよう、半分ずつ調べて急なほうを採る
        const mh = field.heightAt((i + di / 2) * GRID, (j + dj / 2) * GRID);
        const g1 = ((mh - h[k]) / len) * 2, g2 = ((h[nk] - mh) / len) * 2;
        const grade = Math.max(g1, g2) > 0.12 ? Math.max(g1, g2) : (h[nk] - h[k]) / len;
        // 進行方向に対して横の傾き
        const li = Math.max(-half, Math.min(half, ni - dj)), lj = Math.max(-half, Math.min(half, nj + di));
        const cross = Math.abs(h[id(li, lj)] - h[nk]) / len;
        let cost = len;
        if (grade > 0) cost *= 1 + 5 * grade + (grade > tan(14) ? (grade - tan(14)) * 60 : 0) + (grade > tan(20) ? 14 + (grade - tan(20)) * 400 : 0);
        else cost *= 1 + (grade < -tan(26) ? 0.8 : 0);
        cost *= 1 + cross * cross * 26; // 稜線の際や急な横斜面は滑り落ちやすい
        cost *= 1 + 2.5 * hazard[nk];
        const ng = g[k] + cost;
        if (ng < g[nk]) {
          g[nk] = ng;
          came[nk] = k;
          push([ng + Math.hypot(ti - ni, tj - nj) * GRID, ni, nj]);
        }
      }
    }
  }
  const path = [];
  for (let k = goal; k !== -1; k = came[k]) path.push({ x: ((k % w) - half) * GRID, z: (Math.floor(k / w) - half) * GRID });
  path.reverse();
  path[path.length - 1] = { x: to.x, z: to.z };
  // 格子の角ばりをならす
  for (let it = 0; it < 3; it++) {
    for (let q = 1; q < path.length - 1; q++) {
      path[q] = { x: (path[q - 1].x + path[q].x * 2 + path[q + 1].x) / 4, z: (path[q - 1].z + path[q].z * 2 + path[q + 1].z) / 4 };
    }
  }
  return path;
}

/** 経路に沿って走る自動運転。タイトル画面のデモと、完走できるかの検証に使う */
export class Autopilot {
  constructor(car, pace = 1) {
    this.car = car;
    this.pace = pace;
    this.path = null;
    this.index = 0;
    this.stuck = 0;
    this.reverse = 0;
  }

  setPath(path) {
    this.path = path;
    this.index = 0;
    this.stuck = 0;
  }

  update(dt) {
    const { car, path } = this;
    const I = car.input;
    if (!path) return;
    const x = car.pos[0], z = car.pos[2];
    const v = car.speed;
    let best = Infinity;
    for (let k = this.index; k < Math.min(path.length, this.index + 10); k++) {
      const d = Math.hypot(path[k].x - x, path[k].z - z);
      if (d < best) { best = d; this.index = k; }
    }
    const ahead = (m) => {
      let k = this.index, acc = 0;
      while (k < path.length - 1 && acc < m) {
        acc += Math.hypot(path[k + 1].x - path[k].x, path[k + 1].z - path[k].z);
        k++;
      }
      return path[k];
    };
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const near = ahead(6 + Math.abs(v) * 0.75);
    const far = ahead(14 + Math.abs(v) * 1.7);
    const err = wrap(Math.atan2(near.x - x, near.z - z) - car.heading);
    const bend = Math.abs(wrap(Math.atan2(far.x - x, far.z - z) - car.heading));
    if (this.reverse > 0) {
      this.reverse -= dt;
      I.throttle = 0; I.brake = 0.8; I.steer = -Math.sign(err) * 0.6;
      return;
    }
    let target = Math.max(5.5, (19 - 13 * Math.min(1, bend / 0.9)) * this.pace);
    if (car.m[7] > 0.24) target = Math.max(target, 15 * this.pace); // 登りは勢いを保つ
    if (car.m[7] < -0.3) target = Math.min(target, 9);
    // 横に傾いた斜面や、経路から外れたときは速度を落として立て直す
    const lean = Math.abs(car.m[1]);
    target *= 1 - 0.45 * Math.min(1, Math.max(0, lean - 0.1) / 0.25);
    if (car.m[7] < 0.15) target = Math.max(5, target - Math.max(0, best - 2) * 1.5);
    this.offset = best;
    I.steer = Math.max(-1, Math.min(1, err * 2.1));
    I.throttle = v < target ? Math.min(1, (target - v) * 0.5 + 0.25) : 0;
    I.brake = v > target + 3 ? 0.4 : 0;
    this.stuck = Math.abs(v) < 0.8 ? this.stuck + dt : 0;
    if (this.stuck > 2) { this.stuck = 0; this.reverse = 1.8; }
  }
}
