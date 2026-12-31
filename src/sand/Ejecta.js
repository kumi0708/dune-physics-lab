// タイヤが跳ね上げた砂の塊。弾道飛行し、着地した場所に体積を戻す。
// 見た目だけのパーティクルではないので、飛んでいる間も砂の総量に含まれる。

export class Ejecta {
  constructor(field, max = 6000) {
    this.field = field;
    this.max = max;
    this.count = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.vol = new Float32Array(max);
    this.info = new Float32Array(max * 2); // 経過時間, 乱数(描画用)
    this.onLand = null;
  }

  clear() {
    this.count = 0;
  }

  emit(x, y, z, vx, vy, vz, vol) {
    if (this.count >= this.max) {
      this.field.deposit(x, z, vol);
      return;
    }
    const k = this.count++;
    this.pos[k * 3] = x;
    this.pos[k * 3 + 1] = y;
    this.pos[k * 3 + 2] = z;
    this.vel[k * 3] = vx;
    this.vel[k * 3 + 1] = vy;
    this.vel[k * 3 + 2] = vz;
    this.vol[k] = vol;
    this.info[k * 2] = 0;
    this.info[k * 2 + 1] = Math.random();
  }

  step(dt, gravity = 9.81) {
    const { pos, vel, vol, info, field } = this;
    const drag = Math.exp(-0.9 * dt);
    for (let k = 0; k < this.count; k++) {
      const a = k * 3;
      info[k * 2] += dt;
      vel[a] *= drag;
      vel[a + 1] = vel[a + 1] * drag - gravity * dt;
      vel[a + 2] *= drag;
      pos[a] += vel[a] * dt;
      pos[a + 1] += vel[a + 1] * dt;
      pos[a + 2] += vel[a + 2] * dt;
      if (pos[a + 1] > field.heightAt(pos[a], pos[a + 2])) continue;
      field.deposit(pos[a], pos[a + 2], vol[k]);
      this.onLand?.(pos[a], pos[a + 2], vol[k]);
      const l = --this.count;
      if (l !== k) {
        const b = l * 3;
        for (let q = 0; q < 3; q++) {
          pos[a + q] = pos[b + q];
          vel[a + q] = vel[b + q];
        }
        vol[k] = vol[l];
        info[k * 2] = info[l * 2];
        info[k * 2 + 1] = info[l * 2 + 1];
        k--;
      }
    }
  }

  totalVolume() {
    let s = 0;
    for (let k = 0; k < this.count; k++) s += this.vol[k];
    return s;
  }
}
