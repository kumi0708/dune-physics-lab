// タイムアタックの進行。
import { findPath } from './course.js';

export const MEDALS = [
  { key: 'gold', time: 310 },
  { key: 'silver', time: 370 },
  { key: 'bronze', time: 460 },
];

export class Race {
  constructor(field, points, laps = 2) {
    this.field = field;
    this.points = points;
    this.laps = laps;
    this.index = 1; // 通算で何個目の WP を目指しているか(0 はスタート)
    this.time = 0;
    this.penalty = 0;
    this.finished = false;
    this.route(points[0]);
  }

  get next() {
    return this.points[this.index % this.points.length];
  }

  get after() {
    const last = this.points.length * this.laps;
    return this.index + 1 > last ? null : this.points[(this.index + 1) % this.points.length];
  }

  get lap() {
    return Math.floor((this.index - 1) / this.points.length);
  }

  route(from) {
    this.path = findPath(this.field, from, this.next);
    this.sinceRoute = 0;
    const p = this.path;
    const a = p[Math.max(0, p.length - 4)], b = p[p.length - 1];
    this.next.dir = Math.atan2(b.x - a.x, b.z - a.z);
  }

  /** WP を通過したら 'wp' / 'lap' / 'finish' を返す */
  update(dt, x, z) {
    this.time += dt;
    this.sinceRoute += dt;
    const w = this.next;
    if (Math.hypot(w.x - x, w.z - z) > w.radius) {
      // 大きく外れたら経路を引き直す
      if (this.sinceRoute > 6) this.route({ x, z });
      return null;
    }
    if (this.index === this.points.length * this.laps) {
      this.finished = true;
      return 'finish';
    }
    const lapEnd = this.index % this.points.length === 0;
    this.index++;
    this.route({ x: w.x, z: w.z });
    return lapEnd ? 'lap' : 'wp';
  }

  recover() {
    this.penalty += 5;
    this.time += 5;
  }

  get medal() {
    return MEDALS.find((m) => this.time <= m.time) || null;
  }
}
