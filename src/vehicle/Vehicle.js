// 6 自由度の車両。独立懸架 4 輪と、砂との相互作用(テラメカニクス)を計算する。
//
// 座標系: ワールドは Y が上。車体ローカルは X=左, Y=上, Z=前。原点は重心。
//
// タイヤ力は接地面を 9×3 点に分けて積分する(Wong–Reece の考え方):
//   垂直応力 … 砂の弾塑性モデル(SandField.pressAt)の反力。タイヤ面の法線方向に働く
//   せん断応力 … (c + σ tanφ)(1 - exp(-j/K))  (Janosi–花本の式)
// 沈下による走行抵抗や、轍・段差・砂丘の斜面の影響は、この積分から自然に出てくる。

export const SPEC = {
  mass: 1780,
  inertia: [2900, 3250, 1050], // X(ピッチ), Y(ヨー), Z(ロール)
  wheelMass: 52,
  wheelInertia: 2.6,
  radius: 0.47,
  width: 0.36,
  trackHalf: 0.92,
  axleFront: 1.45,
  axleRear: -1.42,
  mountY: 0.2,
  travelMax: 0.56, // 伸びきり時の取付点からハブまでの距離
  travel: 0.44,
  spring: 31000,
  dampBump: 2700,
  dampRebound: 3700,
  antiRoll: 7000,
  bumpStop: 210000,
  steerMax: 0.6,
  brakeTorque: 3600,
  handbrakeTorque: 5200,
  gears: [3.1, 2.15, 1.6, 1.25, 1.0],
  reverse: 3.0,
  final: 6.0,
  dragArea: 0.85,
};

const RHO_G = 1600 * 9.81;
const SUB = 5;
const NL = 4; // 前後方向の片側サンプル数

// 車体と砂が触れる点(ローカル座標)と受け持ち面積
const HULL = [
  [0.4, -0.36, 1.35, 0.13], [-0.4, -0.36, 1.35, 0.13],
  [0.45, -0.38, 0.45, 0.16], [-0.45, -0.38, 0.45, 0.16],
  [0.45, -0.38, -0.45, 0.16], [-0.45, -0.38, -0.45, 0.16],
  [0.4, -0.34, -1.4, 0.13], [-0.4, -0.34, -1.4, 0.13],
  [0.6, -0.08, 2.08, 0.1], [-0.6, -0.08, 2.08, 0.1],
  [0.6, -0.02, -2.05, 0.1], [-0.6, -0.02, -2.05, 0.1],
  [0.7, 1.08, 0.3, 0.1], [-0.7, 1.08, 0.3, 0.1],
  [0.7, 1.08, -0.7, 0.1], [-0.7, 1.08, -0.7, 0.1],
  [1.06, 0.3, 1.45, 0.09], [-1.06, 0.3, 1.45, 0.09],
  [1.06, 0.3, -1.42, 0.09], [-1.06, 0.3, -1.42, 0.09],
  [0.75, 0.5, 1.7, 0.08], [-0.75, 0.5, 1.7, 0.08],
];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function engineTorque(rpm) {
  if (rpm > 7000) return 0;
  const x = (rpm - 4300) / 4300;
  return 640 * (1 - 0.62 * x * x);
}

export class Vehicle {
  constructor(field, ejecta) {
    this.field = field;
    this.ejecta = ejecta;
    this.pos = [0, 0, 0];
    this.vel = [0, 0, 0];
    this.quat = [0, 0, 0, 1];
    this.ang = [0, 0, 0]; // ワールド角速度
    this.acc = [0, 0, 0];
    this.m = new Float64Array(9); // 列優先: X軸, Y軸, Z軸
    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
    this.steer = 0;
    this.throttle = 0;
    this.gear = 1; // -1=R, 1..5
    this.shiftTimer = 0;
    this.rpm = 900;
    this.tirePressure = 1.2; // [bar]
    this.tractionControl = true;
    this.diffLock = false;
    this.gravity = 9.81;
    this.airTime = 0;
    this.lastJump = 0;
    this.impact = 0; // 直近の着地衝撃(演出用)
    this.bodyContact = 0;
    this.wheels = [];
    const S = SPEC;
    for (const [x, z, front] of [
      [S.trackHalf, S.axleFront, true], [-S.trackHalf, S.axleFront, true],
      [S.trackHalf, S.axleRear, false], [-S.trackHalf, S.axleRear, false],
    ]) {
      this.wheels.push({
        x, z, front,
        len: 0.42, lenVel: 0, omega: 0, spin: 0, steer: 0,
        load: 0, slip: 0, slipSpeed: 0, sideSpeed: 0, sink: 0, comp: 0, contact: false,
        center: [0, 0, 0], ground: [0, 0, 0], rate: 0, spray: 0, tc: 1,
        displaced: 0, digVol: 0, emitAcc: 0,
      });
    }
    this.#rotation();
  }

  /** 指定位置に置き直す。heading は +Z からの回転角 */
  place(x, z, heading = 0) {
    const n = this.field.normalAt(x, z, 1.4);
    // 地面の法線に車体の上方向を合わせる
    const f0 = [Math.sin(heading), 0, Math.cos(heading)];
    const d = f0[0] * n[0] + f0[2] * n[2];
    const f = [f0[0] - n[0] * d, -n[1] * d, f0[2] - n[2] * d];
    const fl = Math.hypot(...f);
    f[0] /= fl; f[1] /= fl; f[2] /= fl;
    const l = [n[1] * f[2] - n[2] * f[1], n[2] * f[0] - n[0] * f[2], n[0] * f[1] - n[1] * f[0]];
    this.quat = quatFromAxes(l, n, f);
    // 傾斜や起伏に埋まらないよう、4 輪の下で最も高い点を基準にする
    let lift = -Infinity;
    for (const w of this.wheels) {
      const wx = x + l[0] * w.x + f[0] * w.z;
      const wz = z + l[2] * w.x + f[2] * w.z;
      const wy = l[1] * w.x + f[1] * w.z;
      lift = Math.max(lift, this.field.heightAt(wx, wz) - wy);
    }
    this.pos = [x + n[0] * 0.75, lift + 0.75, z + n[2] * 0.75];
    this.vel = [0, 0, 0];
    this.ang = [0, 0, 0];
    this.acc = [0, 0, 0];
    this.steer = 0;
    this.throttle = 0;
    this.gear = 1;
    this.airTime = 0;
    for (const w of this.wheels) Object.assign(w, { len: 0.46, lenVel: 0, omega: 0, displaced: 0, digVol: 0, emitAcc: 0 });
    this.#rotation();
  }

  get speed() {
    return this.vel[0] * this.m[6] + this.vel[1] * this.m[7] + this.vel[2] * this.m[8];
  }

  get up() {
    return this.m[4];
  }

  get heading() {
    return Math.atan2(this.m[6], this.m[8]);
  }

  #rotation() {
    const [x, y, z, w] = this.quat;
    const m = this.m;
    m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w);
    m[3] = 2 * (x * y - z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z + x * w);
    m[6] = 2 * (x * z + y * w); m[7] = 2 * (y * z - x * w); m[8] = 1 - 2 * (x * x + y * y);
  }

  step(dt) {
    this.#controls(dt);
    const h = dt / SUB;
    this.impact *= Math.exp(-5 * dt);
    this.bodyContact *= Math.exp(-10 * dt);
    for (let i = 0; i < SUB; i++) this.#substep(h);
    this.#throwSand(dt);
    if (this.wheels.some((w) => w.contact) || this.bodyContact > 0.05) {
      if (this.airTime > 0.25) this.lastJump = this.airTime;
      this.airTime = 0;
    } else {
      this.airTime += dt;
    }
  }

  #controls(dt) {
    const I = this.input;
    const v = this.speed;
    const av = Math.abs(v);
    const S = SPEC;

    // 前進中のブレーキは制動、ほぼ停止していれば後退に切り替える
    let throttle = I.throttle;
    let brake = I.brake;
    if (this.gear > 0 && I.brake > 0.1 && v < 0.8 && I.throttle < 0.1) this.gear = -1;
    if (this.gear < 0) {
      if (I.throttle > 0.1 && v > -0.8) this.gear = 1;
      else {
        [throttle, brake] = [I.brake, I.throttle];
        throttle *= Math.max(0, Math.min(1, (v + 8) / 2)); // 後退は時速 25km ほどで頭打ちにする
      }
    }
    this.throttle += clamp(throttle - this.throttle, -6 * dt, 2.8 * dt);
    this.brake = brake;

    const limit = S.steerMax / (1 + (av / 15) ** 1.5);
    const target = clamp(I.steer, -1, 1) * limit;
    this.steer += clamp(target - this.steer, -2.4 * dt, 2.4 * dt);

    // 変速は車速から決める(空転で勝手にシフトアップしないように)
    this.shiftTimer -= dt;
    const ratio = this.ratio;
    let wheel = 0;
    for (const w of this.wheels) wheel += Math.abs(w.omega) / 4;
    const toRpm = (Math.abs(ratio) * 60) / (2 * Math.PI);
    const roadRpm = (av / S.radius) * toRpm;
    const rpm = Math.max(950 + this.throttle * 1500, wheel * toRpm);
    this.rpm += (Math.min(rpm, 7100) - this.rpm) * Math.min(1, 14 * dt);
    if (this.gear > 0 && this.shiftTimer <= 0) {
      const up = 3400 + 2300 * this.throttle;
      if (roadRpm > up && this.gear < S.gears.length) {
        this.gear++;
        this.shiftTimer = 0.4;
      } else if (this.gear > 1 && roadRpm < 1500 + 1700 * this.throttle) {
        this.gear--;
        this.shiftTimer = 0.3;
      }
    }
    const cut = this.shiftTimer > 0.22 ? 0.25 : 1;
    this.driveTorque = engineTorque(rpm) * this.throttle * ratio * 0.86 * cut;
    this.engineBrake = (1 - this.throttle) * Math.abs(ratio) * 7;
  }

  get ratio() {
    return (this.gear > 0 ? SPEC.gears[this.gear - 1] : -SPEC.reverse) * SPEC.final;
  }

  #substep(dt) {
    const { m, pos, vel, ang, field } = this;
    const S = SPEC;
    this.#rotation();
    const F = [0, -S.mass * this.gravity, 0];
    const T = [0, 0, 0];
    const addForce = (fx, fy, fz, px, py, pz) => {
      const rx = px - pos[0];
      const ry = py - pos[1];
      const rz = pz - pos[2];
      F[0] += fx; F[1] += fy; F[2] += fz;
      T[0] += ry * fz - rz * fy;
      T[1] += rz * fx - rx * fz;
      T[2] += rx * fy - ry * fx;
    };

    // 空気抵抗
    const sp = Math.hypot(vel[0], vel[1], vel[2]);
    const drag = S.dragArea * sp;
    F[0] -= drag * vel[0]; F[1] -= drag * vel[1]; F[2] -= drag * vel[2];

    // 駆動系の等価慣性。低いギアほど空転の立ち上がりが鈍る
    const inertia = S.wheelInertia + (this.ratio * this.ratio * 0.09) / 4;

    // デフの差動制限(平均回転数への緩和)
    this.#couple(0, 1, this.diffLock ? 9000 : 60, dt / inertia);
    this.#couple(2, 3, this.diffLock ? 9000 : 240, dt / inertia);
    const cf = (this.wheels[0].omega + this.wheels[1].omega) / 2;
    const cr = (this.wheels[2].omega + this.wheels[3].omega) / 2;
    const ck = ((cf - cr) / 2) * (1 - Math.exp(-((this.diffLock ? 9000 : 300) * dt) / inertia));
    this.wheels[0].omega -= ck; this.wheels[1].omega -= ck;
    this.wheels[2].omega += ck; this.wheels[3].omega += ck;

    for (let q = 0; q < 4; q++) this.#wheel(this.wheels[q], this.wheels[q ^ 1], dt, inertia, addForce, T);

    // 車体の接触(亀の子状態、横転、ノーズの突き刺さり)
    for (const [lx, ly, lz, area] of HULL) {
      const rx = m[0] * lx + m[3] * ly + m[6] * lz;
      const ry = m[1] * lx + m[4] * ly + m[7] * lz;
      const rz = m[2] * lx + m[5] * ly + m[8] * lz;
      const x = pos[0] + rx;
      const y = pos[1] + ry;
      const z = pos[2] + rz;
      const ground = field.heightAt(x, z);
      if (y >= ground) continue;
      const p = field.pressAt(x, y, z, dt, ground + 0.05);
      if (field.hitDisplaced > 0) {
        const s = Math.random() < 0.5 ? 0.45 : -0.45;
        field.deposit(x + m[0] * s, z + m[2] * s, field.hitDisplaced);
      }
      const vx = vel[0] + ang[1] * rz - ang[2] * ry;
      const vy = vel[1] + ang[2] * rx - ang[0] * rz;
      const vz = vel[2] + ang[0] * ry - ang[1] * rx;
      const fn = Math.max(0, p * area - vy * 2600);
      const vt = Math.hypot(vx, vz);
      const ft = (0.5 * fn) / (vt + 0.35);
      addForce(-ft * vx, fn, -ft * vz, x, y, z);
      this.bodyContact = Math.min(1, this.bodyContact + (fn / 40000) * dt * 60);
      if (vy < -2.5) this.impact = Math.max(this.impact, -vy * 0.12);
    }

    // 並進
    const im = 1 / S.mass;
    for (let a = 0; a < 3; a++) {
      this.acc[a] = F[a] * im;
      vel[a] += this.acc[a] * dt;
      pos[a] += vel[a] * dt;
    }
    // 回転(ローカル軸で慣性を適用)
    const lt = [0, 0, 0];
    const lw = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      lt[a] = T[0] * m[a * 3] + T[1] * m[a * 3 + 1] + T[2] * m[a * 3 + 2];
      lw[a] = ang[0] * m[a * 3] + ang[1] * m[a * 3 + 1] + ang[2] * m[a * 3 + 2];
    }
    const [ix, iy, iz] = S.inertia;
    lw[0] += ((lt[0] - (iz - iy) * lw[1] * lw[2]) / ix) * dt;
    lw[1] += ((lt[1] - (ix - iz) * lw[2] * lw[0]) / iy) * dt;
    lw[2] += ((lt[2] - (iy - ix) * lw[0] * lw[1]) / iz) * dt;
    const ad = Math.exp(-0.25 * dt);
    for (let a = 0; a < 3; a++) ang[a] = clamp((m[a] * lw[0] + m[3 + a] * lw[1] + m[6 + a] * lw[2]) * ad, -12, 12);
    const [x, y, z, w] = this.quat;
    const h = dt / 2;
    const nx = x + h * (ang[0] * w + ang[1] * z - ang[2] * y);
    const ny = y + h * (ang[1] * w + ang[2] * x - ang[0] * z);
    const nz = z + h * (ang[2] * w + ang[0] * y - ang[1] * x);
    const nw = w - h * (ang[0] * x + ang[1] * y + ang[2] * z);
    const l = 1 / Math.hypot(nx, ny, nz, nw);
    this.quat[0] = nx * l; this.quat[1] = ny * l; this.quat[2] = nz * l; this.quat[3] = nw * l;
    this.#rotation();
  }

  #couple(a, b, k, dtI) {
    const A = this.wheels[a];
    const B = this.wheels[b];
    const d = ((A.omega - B.omega) / 2) * (1 - Math.exp(-k * dtI));
    A.omega -= d;
    B.omega += d;
  }

  #wheel(w, pair, dt, inertia, addForce, T) {
    const { m, pos, vel, ang, field } = this;
    const S = SPEC;
    const R = S.radius;
    const X0 = m[0], X1 = m[1], X2 = m[2];
    const Y0 = m[3], Y1 = m[4], Y2 = m[5];
    const Z0 = m[6], Z1 = m[7], Z2 = m[8];
    w.steer = w.front ? this.steer : 0;
    const cs = Math.cos(w.steer);
    const sn = Math.sin(w.steer);
    const a0 = X0 * cs - Z0 * sn, a1 = X1 * cs - Z1 * sn, a2 = X2 * cs - Z2 * sn; // 車軸(左向き)

    const ly = S.mountY - w.len;
    const c0 = pos[0] + X0 * w.x + Y0 * ly + Z0 * w.z;
    const c1 = pos[1] + X1 * w.x + Y1 * ly + Z1 * w.z;
    const c2 = pos[2] + X2 * w.x + Y2 * ly + Z2 * w.z;
    w.center[0] = c0; w.center[1] = c1; w.center[2] = c2;

    // 車輪面内で最も下を向く方向 D と、それに直交する前方向 E
    let d0 = a0 * a1, d1 = -1 + a1 * a1, d2 = a2 * a1;
    const dl = Math.hypot(d0, d1, d2);
    let fc0 = 0, fc1 = 0, fc2 = 0; // 砂から車輪への合力
    let omega = w.omega;
    const brakeT = this.brake * S.brakeTorque * (w.front ? 1.1 : 0.9) + (w.front ? 0 : this.input.handbrake * S.handbrakeTorque) + this.engineBrake / 4;
    const split = w.front ? 0.21 : 0.29;
    let drive = this.driveTorque * split;
    if (!w.front && this.input.handbrake > 0.3) drive = 0;
    w.contact = false;
    let load = 0;
    let p0 = c0, p1 = c1 - R, p2 = c2;
    let solved = false;

    if (dl > 0.25) {
      d0 /= dl; d1 /= dl; d2 /= dl;
      const e0 = d1 * a2 - d2 * a1, e1 = d2 * a0 - d0 * a2, e2 = d0 * a1 - d1 * a0;
      // 轍の外側の高さを「元の地面」とみなす
      const side = 0.78;
      const ref = (field.heightAt(c0 + a0 * side, c2 + a2 * side) + field.heightAt(c0 - a0 * side, c2 - a2 * side)) / 2;
      const bottom = c1 + d1 * R;
      // 斜面では支持力が落ち、安息角に近いほど足元から崩れる
      const g1 = field.heightAt(c0 + e0 * 0.9, c2 + e2 * 0.9) - field.heightAt(c0 - e0 * 0.9, c2 - e2 * 0.9);
      const g2 = field.heightAt(c0 + a0 * 0.9, c2 + a2 * 0.9) - field.heightAt(c0 - a0 * 0.9, c2 - a2 * 0.9);
      const incline = Math.hypot(g1, g2) / 1.8 / 0.7;
      const strength = clamp(1 - 0.75 * incline * incline, 0.2, 1);

      // 空気圧が低いほど接地面が平らに広がり、接地圧が下がる
      const flat = clamp(0.42 + 0.26 * this.tirePressure, 0.5, 1);
      const width = S.width * (1.12 - 0.1 * this.tirePressure);

      // 接地点の速度(サスペンションの伸縮を含む)
      const rx = c0 + d0 * R - pos[0], ry = c1 + d1 * R - pos[1], rz = c2 + d2 * R - pos[2];
      const v0 = vel[0] + ang[1] * rz - ang[2] * ry - Y0 * w.lenVel;
      const v1 = vel[1] + ang[2] * rx - ang[0] * rz - Y1 * w.lenVel;
      const v2 = vel[2] + ang[0] * ry - ang[1] * rx - Y2 * w.lenVel;

      let n0 = 0, n1 = 0, n2 = 0;
      let sumPA = 0, sumA = 0, sumC = 0, disp = 0;
      let first = 99, last = -99;
      const arc = R * 0.2;
      PA.fill(0);
      for (let i = -NL; i <= NL; i++) {
        const st = i * 0.2;
        const ct = Math.sqrt(1 - st * st);
        const drop = R * (1 - ct) * flat;
        const sf = st * flat;
        const nl = 1 / Math.hypot(sf, ct);
        const nd = ct * nl, ne = sf * nl; // 面の法線(外向き)= D*nd + E*ne
        const dA = (arc / nd) * (width / 3);
        for (let l = -1; l <= 1; l++) {
          const o = (l * width) / 3;
          const x = c0 + d0 * (R - drop) + e0 * R * st + a0 * o;
          const y = c1 + d1 * (R - drop) + e1 * R * st + a1 * o;
          const z = c2 + d2 * (R - drop) + e2 * R * st + a2 * o;
          let p = field.pressAt(x, y, z, dt, ref, strength);
          if (p <= 0) continue;
          disp += field.hitDisplaced;
          // タイヤと砂の減衰。面へ近づく速度に比例する
          const vn = v0 * (d0 * nd + e0 * ne) + v1 * (d1 * nd + e1 * ne) + v2 * (d2 * nd + e2 * ne);
          p = Math.max(0, p * (1 + clamp(vn, -1.5, 4) * 0.22)) * nd;
          const f = p * dA;
          n0 -= f * (d0 * nd + e0 * ne);
          n1 -= f * (d1 * nd + e1 * ne);
          n2 -= f * (d2 * nd + e2 * ne);
          PA[i + NL] += f;
          sumPA += f;
          sumA += dA;
          sumC += field.hitCompaction * f;
          if (i < first) first = i;
          if (i > last) last = i;
        }
      }
      w.displaced += disp;

      if (sumPA > 1) {
        w.contact = true;
        load = sumPA;
        const comp = sumC / sumPA;
        w.comp = comp;
        fc0 = n0; fc1 = n1; fc2 = n2;
        const nn = 1 / Math.hypot(n0, n1, n2);
        const u0 = n0 * nn, u1 = n1 * nn, u2 = n2 * nn;
        // 接地面の接線方向(前)
        const t0 = a1 * u2 - a2 * u1, t1 = a2 * u0 - a0 * u2, t2 = a0 * u1 - a1 * u0;
        const vx = v0 * t0 + v1 * t1 + v2 * t2;
        const vy = v0 * a0 + v1 * a1 + v2 * a2;
        let vs = Math.hypot(omega * R - vx, vy);
        if (vs < 1e-3) vs = 1e-3;
        const vref = Math.max(Math.abs(omega * R), Math.abs(vx), 0.35);
        const jRate = vs / vref / 0.026;
        const fwd = vx + omega * R * 0.05 >= 0;
        // 締まった砂ほど摩擦角が大きい
        const tanPhi = 0.58 + 0.15 * comp + 0.05 * field.p.moisture;
        const coh = 350 + 5000 * field.p.moisture + 900 * comp;
        const grip = 0.7 + 0.3 * strength; // 急斜面では踏んだ砂ごと滑り落ちる
        const rowA = sumA / (last - first + 1);
        let shear = 0;
        for (let i = first; i <= last; i++) {
          const f = PA[i + NL];
          if (f <= 0) continue;
          const dist = ((fwd ? last - i : i - first) + 0.5) * arc;
          shear += (coh * rowA + f * tanPhi) * grip * (1 - Math.exp(-dist * jRate));
        }
        // 割線剛性 G による半陰解法。固い接地でも車輪速が振動しない
        const G = shear / vs;
        const roll = sumPA * R * (0.012 + 0.012 / Math.max(0.5, this.tirePressure)) * Math.tanh(omega * 2);
        if (this.tractionControl && this.driveTorque * omega >= 0) {
          const s = Math.abs(omega * R - vx) / Math.max(Math.abs(vx), 3.2);
          const g = clamp(1 - (s - 0.26) / 0.34, 0.1, 1);
          w.tc += (g - w.tc) * Math.min(1, 30 * dt);
          drive *= w.tc;
        }
        const den = inertia + dt * R * R * G;
        let o = (inertia * omega + dt * (drive - roll + R * G * vx)) / den;
        const db = (dt * brakeT) / den;
        o -= clamp(o, -db, db);
        const fl = G * (o * R - vx);
        // 深く沈んだタイヤの側面が受ける受働土圧
        const sink = Math.max(0, ref - bottom);
        const wall = Math.min(0.5 * RHO_G * 3.6 * sink * sink * 0.75, (400 * Math.abs(vy)) / Math.max(dt * 6, 1e-4));
        const ft = -G * vy - Math.sign(vy) * wall;
        fc0 += fl * t0 + ft * a0;
        fc1 += fl * t1 + ft * a1;
        fc2 += fl * t2 + ft * a2;
        T[0] -= (a0 * S.wheelInertia * (o - omega)) / dt;
        T[1] -= (a1 * S.wheelInertia * (o - omega)) / dt;
        T[2] -= (a2 * S.wheelInertia * (o - omega)) / dt;
        omega = o;
        solved = true;

        w.sink = sink;
        w.slipSpeed = o * R - vx;
        w.sideSpeed = vy;
        w.slip = clamp(w.slipSpeed / Math.max(Math.abs(o * R), Math.abs(vx), 0.6), -1, 1);
        // 荷重の中心を接地点とする
        p0 = c0 - u0 * R; p1 = c1 - u1 * R; p2 = c2 - u2 * R;
        this.#excavate(w, dt, sumPA / Math.max(sumA, 0.01), d0, d2, e0, e2, a0, a2, width);
        w.t = [t0, t1, t2];
        w.a = [a0, a1, a2];
        w.refHeight = ref;
      }
    }
    if (!solved) {
      let o = omega + (dt * drive * (this.tractionControl ? 0.35 : 1)) / inertia;
      const db = (dt * brakeT) / inertia;
      o -= clamp(o, -db, db);
      const k = (S.wheelInertia * (o - omega)) / dt;
      T[0] -= a0 * k; T[1] -= a1 * k; T[2] -= a2 * k;
      omega = o;
      w.slip = 0; w.slipSpeed = 0; w.sideSpeed = 0; w.sink = 0;
    }
    w.omega = clamp(omega, -160, 160);
    w.spin += w.omega * dt;
    w.load += (load - w.load) * 0.2;
    w.ground[0] = p0; w.ground[1] = p1; w.ground[2] = p2;

    // サスペンション(ばね、減衰、スタビライザー、バンプストップ)
    const comp = S.travelMax - w.len;
    const cv = -w.lenVel;
    let fs = S.spring * comp + (cv > 0 ? S.dampBump : S.dampRebound) * cv + S.antiRoll * (pair.len - w.len);
    if (comp > S.travel * 0.8) fs += S.bumpStop * (comp - S.travel * 0.8);
    if (comp > S.travel * 0.9 && cv > 1.6) this.impact = Math.max(this.impact, cv * 0.14);
    fs = Math.max(0, fs);
    const fu = fc0 * Y0 + fc1 * Y1 + fc2 * Y2;
    const chassis = this.acc[0] * Y0 + (this.acc[1] + this.gravity) * Y1 + this.acc[2] * Y2;
    w.lenVel += ((fs - fu) / S.wheelMass + chassis) * dt;
    w.len += w.lenVel * dt;
    if (w.len > S.travelMax) {
      w.len = S.travelMax;
      if (w.lenVel > 0) w.lenVel = 0;
    }
    let strut = fs;
    const min = S.travelMax - S.travel;
    if (w.len < min) {
      w.len = min;
      if (w.lenVel < 0) w.lenVel = 0;
      strut = Math.max(fs, fu); // 底突き。砂の反力が直接車体に伝わる
    }
    addForce(Y0 * strut, Y1 * strut, Y2 * strut, c0, c1, c2);
    // ロールセンターを少し上げ、砂の上で転びにくくする
    addForce(fc0 - Y0 * fu, fc1 - Y1 * fu, fc2 - Y2 * fu, p0 + Y0 * 0.12, p1 + Y1 * 0.12, p2 + Y2 * 0.12);
  }

  /** 空転・横滑りで砂を掘る。掘った砂は後で飛ばす */
  #excavate(w, dt, pressure, d0, d2, e0, e2, a0, a2, width) {
    const slip = Math.abs(w.slipSpeed);
    const side = Math.abs(w.sideSpeed);
    if (slip < 0.25 && side < 0.4) return;
    const bite = pressure / (pressure + 15000);
    const rate = (0.011 * slip + 0.004 * side) * width * bite;
    const dz = Math.min(0.004, (rate * dt) / 6 / this.field.cellArea);
    const back = w.slipSpeed >= 0 ? -1 : 1;
    const R = SPEC.radius;
    const c = w.center;
    for (let i = 0; i < 2; i++) {
      for (let l = -1; l <= 1; l++) {
        const s = back * i * 0.17 * R * 2;
        w.digVol += this.field.dig(c[0] + d0 * R + e0 * s + (a0 * l * width) / 3, c[2] + d2 * R + e2 * s + (a2 * l * width) / 3, dz);
      }
    }
  }

  /** 押しのけた砂を轍の縁に盛り、掘った砂を弾道で飛ばす */
  #throwSand(dt) {
    const { field, ejecta, vel } = this;
    for (const w of this.wheels) {
      w.spray *= Math.exp(-9 * dt);
      if (!w.t) continue;
      const g = w.ground;
      const [t0, t1, t2] = w.t;
      const [a0, , a2] = w.a;
      const speed = Math.hypot(vel[0], vel[2]);

      if (w.displaced > 0) {
        const splash = clamp((speed - 5) / 22, 0, 0.55);
        const flying = w.displaced * splash;
        const rest = w.displaced - flying;
        const bias = clamp(w.sideSpeed * 0.22, -0.85, 0.85);
        const off = SPEC.width / 2 + 0.19;
        const ahead = w.omega >= 0 ? 0.3 : -0.3;
        for (const s of [1, -1]) {
          const share = rest * 0.42 * (1 + s * bias);
          const j = off + Math.random() * 0.12;
          const k = (Math.random() - 0.5) * 0.3;
          field.deposit(g[0] + a0 * s * j + t0 * k, g[2] + a2 * s * j + t2 * k, share);
        }
        field.deposit(g[0] + t0 * ahead, g[2] + t2 * ahead, rest * 0.16);
        if (flying > 0) {
          const cnt = Math.min(8, 1 + Math.floor(flying / 6e-5));
          for (let i = 0; i < cnt; i++) {
            const s = i & 1 ? 1 : -1;
            const out = 1 + Math.random() * (1.2 + speed * 0.14);
            const upv = 0.8 + Math.random() * (0.8 + speed * 0.11);
            ejecta.emit(g[0] + a0 * s * 0.24, g[1] + 0.12, g[2] + a2 * s * 0.24,
              vel[0] * 0.45 + a0 * s * out, upv, vel[2] * 0.45 + a2 * s * out, flying / cnt);
          }
          w.spray = Math.min(1, w.spray + flying * 260);
        }
        w.displaced = 0;
      }

      if (w.digVol > 0) {
        const slip = w.slipSpeed;
        const cnt = Math.min(14, 1 + Math.floor(w.digVol / 5e-5));
        const back = slip >= 0 ? -1 : 0.35;
        const mag = Math.min(16, Math.abs(slip));
        for (let i = 0; i < cnt; i++) {
          const q = 0.3 + Math.random() * 0.55;
          const lat = (Math.random() - 0.5) * (0.5 + mag * 0.16) + w.sideSpeed * 0.4;
          const f = back * mag * q;
          const o = (Math.random() - 0.5) * 0.32;
          ejecta.emit(
            g[0] + t0 * back * 0.34 + a0 * o, g[1] + 0.1 + Math.random() * 0.1, g[2] + t2 * back * 0.34 + a2 * o,
            vel[0] * 0.8 + t0 * f + a0 * lat,
            vel[1] * 0.5 + t1 * f + 0.5 + mag * (0.12 + Math.random() * 0.42),
            vel[2] * 0.8 + t2 * f + a2 * lat,
            w.digVol / cnt,
          );
        }
        w.spray = Math.min(1, w.spray + w.digVol * 160);
        w.digVol = 0;
      }
    }
  }

  /** 車両がまだ地面に戻していない砂の体積 */
  pendingVolume() {
    return this.wheels.reduce((s, w) => s + w.displaced + w.digVol, 0);
  }
}

const PA = new Float64Array(NL * 2 + 1);

function quatFromAxes(X, Y, Z) {
  const m00 = X[0], m10 = X[1], m20 = X[2];
  const m01 = Y[0], m11 = Y[1], m21 = Y[2];
  const m02 = Z[0], m12 = Z[1], m22 = Z[2];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
  }
  return q;
}
