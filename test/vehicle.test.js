import test from 'node:test';
import assert from 'node:assert/strict';
import { SandField } from '../src/sand/SandField.js';
import { Ejecta } from '../src/sand/Ejecta.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';

function world(fn, n = 1024, params = {}) {
  const field = new SandField({ n, params: { wind: 0, ...params } });
  field.fill(fn);
  const ejecta = new Ejecta(field);
  const car = new Vehicle(field, ejecta);
  const run = (sec, input = {}, each) => {
    Object.assign(car.input, { throttle: 0, brake: 0, steer: 0, handbrake: 0 }, input);
    for (let i = 0; i < sec * 60; i++) {
      car.step(1 / 60);
      field.step(1 / 60);
      ejecta.step(1 / 60);
      each?.(i / 60);
    }
  };
  return { field, ejecta, car, run };
}

const tan = (d) => Math.tan((d * Math.PI) / 180);

test('平地に置くと沈んで静止する', () => {
  const { car, run } = world(() => 0, 256);
  car.place(0, 0, 0);
  run(4);
  const sink = car.wheels.map((w) => (w.sink * 100).toFixed(1));
  console.log('  沈下[cm]', sink.join(' '), ' 高さ', car.pos[1].toFixed(2), ' 荷重', car.wheels.map((w) => w.load | 0).join(' '), 'len', car.wheels.map((w) => w.len.toFixed(2)).join(' '));
  assert.ok(Math.hypot(...car.vel) < 0.03, `速度 ${car.vel}`);
  assert.ok(car.up > 0.999);
  assert.ok(car.wheels.every((w) => w.sink > 0.015 && w.sink < 0.16));
});

test('加速・旋回・制動ができ、砂の総量は保存される', () => {
  const { car, run, field, ejecta } = world(() => 0, 1536);
  car.place(0, -140, 0);
  const total = () => field.totalVolume() + ejecta.totalVolume() + car.pendingVolume();
  const before = total();
  run(1);
  let t60 = 0;
  run(8, { throttle: 1 }, (t) => { if (!t60 && car.speed > 16.7) t60 = t; });
  const top = car.speed;
  console.log('  0-60km/h', t60.toFixed(1), 's / 8秒後', (top * 3.6).toFixed(0), 'km/h, ギア', car.gear, '沈下', (car.wheels[2].sink * 100).toFixed(1), 'スリップ', car.wheels[2].slip.toFixed(2));
  assert.ok(top > 14, `速度 ${top}`);
  assert.ok(Math.abs(car.pos[0]) < 1.5, `直進性 ${car.pos[0]}`);
  const h = car.heading;
  run(1.2, { throttle: 0.4, steer: 1 });
  console.log('  旋回', (((car.heading - h) * 180) / Math.PI).toFixed(0), '度 up', car.up.toFixed(2));
  assert.ok(car.heading - h > 0.2, '左に曲がる');
  assert.ok(car.up > 0.85);
  let ts = 0;
  run(5, { brake: 1 }, (t) => { if (!ts && car.speed < 1) ts = t; });
  console.log('  停止まで', ts.toFixed(1), 's');
  assert.ok(ts > 0.5 && ts < 4.5);
  run(2);
  assert.ok(Math.abs(total() - before) < 0.03, `体積差 ${total() - before}`);
});

test('TC なしの急発進は砂を掘り、TC ありより深く沈む', () => {
  const go = (tc) => {
    const { car, run } = world(() => 0);
    car.place(0, -60, 0);
    car.tractionControl = tc;
    run(1);
    let sink = 0;
    run(3, { throttle: 1 }, () => { sink = Math.max(sink, car.wheels[2].sink); });
    return { d: car.pos[2] + 60, sink };
  };
  const on = go(true);
  const off = go(false);
  console.log('  3秒の距離: TC有', on.d.toFixed(1), 'm / 無', off.d.toFixed(1), 'm, 最大沈下', (on.sink * 100).toFixed(1), (off.sink * 100).toFixed(1), 'cm');
  assert.ok(off.sink > on.sink);
});

test('登坂: 緩い風上斜面は登れ、安息角の斜面は登りきれない', () => {
  const climb = (deg) => {
    const { car, run } = world((x, z) => Math.max(0, z) * tan(deg));
    car.place(0, -6, 0);
    run(0.7);
    run(9, { throttle: 1 });
    const z = car.pos[2];
    run(2, { throttle: 1 });
    return [z, (car.pos[2] - z) / 2];
  };
  const r = [10, 15, 20, 25, 32].map((d) => [d, ...climb(d)]);
  console.log('  ', r.map(([d, z, v]) => `${d}度:${z.toFixed(0)}m(${v.toFixed(1)}m/s)`).join('  '));
  assert.ok(r[0][1] > 40);
  assert.ok(r[1][1] > 25);
  assert.ok(r[4][1] < 15 && r[4][2] < 0.8, '安息角の斜面では失速する');
});

test('空気圧を下げると沈下が減る', () => {
  const sink = (bar) => {
    const { car, run } = world(() => 0, 256);
    car.tirePressure = bar;
    car.place(0, 0, 0);
    run(3);
    return car.wheels.reduce((s, w) => s + w.sink, 0) / 4;
  };
  const lo = sink(0.6);
  const hi = sink(2.4);
  console.log('  0.6bar', (lo * 100).toFixed(1), 'cm / 2.4bar', (hi * 100).toFixed(1), 'cm');
  assert.ok(lo < hi);
});

test('5m からの落下でも発散しない', () => {
  const { car, run } = world(() => 0, 256);
  car.place(0, 0, 0.3);
  car.pos[1] += 5;
  let max = 0;
  run(5, {}, () => { max = Math.max(max, ...car.wheels.map((w) => w.sink)); });
  console.log('  最大沈下', (max * 100).toFixed(0), 'cm / 最終高さ', car.pos[1].toFixed(2));
  assert.ok(car.pos.every(Number.isFinite));
  assert.ok(Math.hypot(...car.vel) < 0.1);
  assert.ok(max > 0.1 && max < 0.7);
});

test('横転しても発散しない', () => {
  const { car, run } = world(() => 0, 256);
  car.place(0, 0, 0);
  car.pos[1] += 1.5;
  car.ang = [0, 0, 5];
  run(6);
  console.log('  up', car.up.toFixed(2), '速度', Math.hypot(...car.vel).toFixed(3));
  assert.ok(car.pos.every(Number.isFinite) && Math.abs(car.pos[1]) < 2);
  assert.ok(Math.hypot(...car.vel) < 0.3);
});
