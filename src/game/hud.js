// 計器類。描画は 2D キャンバスと DOM だけで行う。
import { SPEC } from '../vehicle/Vehicle.js';
import { t as text } from './i18n.js';

const $ = (s) => document.querySelector(s);
const INK = '#1d1a16';
const SIGNAL = '#e4571b';

export const formatTime = (t) => `${Math.floor(t / 60)}:${(Math.floor((t % 60) * 10) / 10).toFixed(1).padStart(4, '0')}`;

export class Hud {
  constructor(field) {
    this.field = field;
    this.el = Object.fromEntries(['time', 'penalty', 'toast', 'count', 'moved', 'wpNo', 'lap', 'dist', 'cap', 'kmh', 'gear', 'rpm', 'fTc', 'fLock', 'fBar'].map((k) => [k, $(`#${k}`)]));
    this.map = $('#map canvas').getContext('2d');
    this.section = $('#section canvas').getContext('2d');
    this.tulip = $('#book canvas').getContext('2d');
    this.tyres = [...document.querySelectorAll('.tyre')];
    this.trail = document.createElement('canvas');
    this.trail.width = this.trail.height = 380;
    this.toastTimer = 0;
    this.tick = 0;
    this.drawBase();
  }

  /** 地図の下地。紙に刷った陰影図として描く */
  drawBase() {
    const N = 380;
    const c = (this.base = document.createElement('canvas'));
    c.width = c.height = N;
    const x = c.getContext('2d');
    const img = x.createImageData(N, N);
    const s = (this.field.extent * 2) / N;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const wx = (N / 2 - i) * s; // 地図は上を +Z、右を -X とする(車体の左が +X のため)
        const wz = (N / 2 - j) * s;
        const n = this.field.normalAt(wx, wz, 1.6);
        const h = this.field.heightAt(wx, wz);
        const shade = Math.max(0, Math.min(1, 0.66 + (n[0] * 0.75 + n[2] * 0.5) * 0.95));
        const line = Math.abs(((h / 4) % 1 + 1) % 1 - 0.5) > 0.47 ? 0.9 : 1;
        const k = (j * N + i) * 4;
        const v = (0.52 + 0.48 * shade) * line;
        img.data[k] = 243 * v;
        img.data[k + 1] = 226 * v;
        img.data[k + 2] = 192 * v;
        img.data[k + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
  }

  clearTrail() {
    this.trail.getContext('2d').clearRect(0, 0, 380, 380);
    this.last = null;
  }

  toMap(x, z) {
    const s = 380 / (this.field.extent * 2);
    return [190 - x * s, 190 - z * s];
  }

  toast(message, sec = 2) {
    this.el.toast.textContent = message;
    this.el.toast.classList.add('on');
    this.toastTimer = sec;
  }

  update(dt, car, game) {
    if (this.toastTimer > 0 && (this.toastTimer -= dt) <= 0) this.el.toast.classList.remove('on');
    const E = this.el;
    this.tick++;
    const kmh = Math.round(Math.abs(car.speed) * 3.6);
    E.kmh.textContent = kmh;
    E.gear.textContent = car.gear < 0 ? 'R' : car.gear;
    E.rpm.firstChild.style.transform = `scaleX(${Math.min(1, car.rpm / 7000)})`;
    E.rpm.classList.toggle('red', car.rpm > 6000);
    E.fTc.classList.toggle('off', !car.tractionControl);
    E.fLock.classList.toggle('off', !car.diffLock);
    E.fBar.textContent = `${car.tirePressure.toFixed(1)} bar`;
    car.wheels.forEach((w, i) => {
      const t = this.tyres[i];
      t.classList.toggle('air', !w.contact);
      t.firstChild.style.setProperty('--slip', `${Math.round(Math.abs(w.slip) * 100)}%`);
      if (this.tick % 6 === 0) t.lastChild.textContent = w.contact ? `${(w.sink * 100).toFixed(0)}cm` : text('airborne');
    });
    if (game.race) {
      const r = game.race;
      E.time.textContent = formatTime(r.time);
      E.penalty.textContent = r.penalty ? text('penalty', r.penalty) : '';
      const w = r.next;
      E.wpNo.textContent = r.index % r.points.length || r.points.length;
      E.lap.textContent = text('lap', Math.min(r.laps, r.lap + 1), r.laps);
      const dx = w.x - car.pos[0], dz = w.z - car.pos[2];
      E.dist.textContent = Math.max(0, Math.round(Math.hypot(dx, dz)));
      const a = Math.atan2(dx, dz);
      E.cap.textContent = String(Math.round((((-a * 180) / Math.PI) % 360 + 360) % 360)).padStart(3, '0');
      this.#arrow(Math.atan2(Math.sin(a - car.heading), Math.cos(a - car.heading)));
    }
    if (this.tick % 2 === 0) this.#cross(car);
    else this.#drawMap(car, game);
    if (this.tick % 12 === 0) E.moved.textContent = text('moved', this.field.stats.moved.toFixed(1));
  }

  #arrow(rel) {
    const c = this.tulip;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, 150, 150);
    c.lineWidth = 9;
    c.lineCap = 'round';
    c.strokeStyle = c.fillStyle = INK;
    // 手前の丸が自車、矢印が次の向き(ロードブックのコマ図)
    c.beginPath();
    c.arc(75, 130, 9, 0, 7);
    c.fill();
    c.beginPath();
    c.moveTo(75, 130);
    c.lineTo(75, 84);
    c.stroke();
    c.translate(75, 84);
    c.rotate(-rel);
    c.strokeStyle = c.fillStyle = Math.abs(rel) < 0.25 ? INK : SIGNAL;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(0, -34);
    c.stroke();
    c.beginPath();
    c.moveTo(0, -64);
    c.lineTo(20, -30);
    c.lineTo(-20, -30);
    c.fill();
  }

  /** 後輪の位置で砂を切った断面。色は締まり具合 */
  #cross(car) {
    const c = this.section;
    const W = 640, H = 190;
    c.clearRect(0, 0, W, H);
    const m = car.m;
    const ax = car.pos[0] + m[6] * SPEC.axleRear;
    const az = car.pos[2] + m[8] * SPEC.axleRear;
    const l = Math.hypot(m[0], m[2]) || 1;
    const lx = m[0] / l, lz = m[2] / l;
    const span = 1.75, n = 110;
    const hs = [], cs = [];
    for (let i = 0; i <= n; i++) {
      const o = span - (i / n) * span * 2; // 画面の左が車体の左
      hs.push(this.field.heightAt(ax + lx * o, az + lz * o));
      cs.push(this.field.compactionAt(ax + lx * o, az + lz * o));
    }
    // 横の傾きを取り除き、轍の凹凸だけを見せる
    const tilt = (hs[n] - hs[0]) / n;
    const mid = (hs[0] + hs[n]) / 2;
    const k = 210;
    const Y = (h, i) => 78 - (h - (hs[0] + tilt * i)) * k;
    const X = (i) => (i / n) * W;
    for (let i = 0; i < n; i++) {
      const y0 = Y(hs[i], i);
      const g = Math.min(1, cs[i] * 1.2);
      c.fillStyle = '#dcb98a';
      c.fillRect(X(i), y0, W / n + 1, H - y0);
      if (g > 0.03) {
        c.fillStyle = `rgba(14,77,89,${0.85 * g})`;
        c.fillRect(X(i), y0, W / n + 1, 12 + 34 * g);
      }
    }
    c.lineWidth = 3;
    c.strokeStyle = INK;
    c.beginPath();
    for (let i = 0; i <= n; i++) c[i ? 'lineTo' : 'moveTo'](X(i), Y(hs[i], i));
    c.stroke();
    c.setLineDash([5, 7]);
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(0, 78);
    c.lineTo(W, 78);
    c.stroke();
    c.setLineDash([]);
    for (const w of [car.wheels[2], car.wheels[3]]) {
      const o = (w.center[0] - ax) * lx + (w.center[2] - az) * lz;
      const i = ((span - o) / (span * 2)) * n;
      const y = 78 - (w.center[1] - SPEC.radius - (hs[0] + tilt * i)) * k;
      const ww = (SPEC.width / (span * 2)) * W;
      c.lineWidth = 3;
      c.strokeStyle = SIGNAL;
      c.beginPath();
      c.roundRect(X(i) - ww / 2, y - 400, ww, 400, 12);
      c.stroke();
    }
    c.fillStyle = INK;
    c.font = '500 22px "Barlow Condensed"';
    c.fillRect(W - 14, 78, 3, 0.2 * k);
    c.textAlign = 'right';
    c.fillText('20 cm', W - 22, 78 + 0.1 * k + 8);
    void mid;
  }

  #drawMap(car, game) {
    const c = this.map;
    const [x, y] = this.toMap(car.pos[0], car.pos[2]);
    if (this.last) {
      const t = this.trail.getContext('2d');
      const d = Math.hypot(x - this.last[0], y - this.last[1]);
      if (d > 1.2) {
        if (d < 14 && car.airTime < 0.2) {
          t.strokeStyle = 'rgba(14,77,89,.75)';
          t.lineWidth = 2;
          t.beginPath();
          t.moveTo(...this.last);
          t.lineTo(x, y);
          t.stroke();
        }
        this.last = [x, y];
      }
    } else this.last = [x, y];
    c.drawImage(this.base, 0, 0);
    c.drawImage(this.trail, 0, 0);
    const r = game.race;
    if (r) {
      if (r.path) {
        c.setLineDash([7, 6]);
        c.lineWidth = 2.5;
        c.strokeStyle = SIGNAL;
        c.beginPath();
        r.path.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](...this.toMap(p.x, p.z)));
        c.stroke();
        c.setLineDash([]);
      }
      c.font = '700 21px "Barlow Condensed"';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      r.points.forEach((p, i) => {
        const [px, py] = this.toMap(p.x, p.z);
        const on = p === r.next;
        c.fillStyle = on ? SIGNAL : '#f3ead6';
        c.strokeStyle = INK;
        c.lineWidth = 2;
        c.beginPath();
        c.arc(px, py, on ? 14 : 11, 0, 7);
        c.fill();
        c.stroke();
        c.fillStyle = INK;
        c.fillText(i || r.points.length, px, py + 1);
      });
    }
    c.save();
    c.translate(x, y);
    c.rotate(-car.heading);
    c.fillStyle = INK;
    c.strokeStyle = '#fff';
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(0, -15);
    c.lineTo(10, 11);
    c.lineTo(0, 5);
    c.lineTo(-10, 11);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  }
}
