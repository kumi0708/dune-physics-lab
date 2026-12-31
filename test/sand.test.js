import test from 'node:test';
import assert from 'node:assert/strict';
import { SandField } from '../src/sand/SandField.js';
import { Ejecta } from '../src/sand/Ejecta.js';

const maxSlopeDeg = (f) => {
  let m = 0;
  const { S, n, cell } = f;
  for (let j = 2; j < n - 2; j++) {
    for (let i = 2; i < n - 2; i++) {
      const k = j * n + i;
      m = Math.max(m, Math.abs(S[k] - S[k + 1]) / cell, Math.abs(S[k] - S[k + n]) / cell,
        Math.abs(S[k] - S[k + n + 1]) / cell / Math.SQRT2, Math.abs(S[k] - S[k + n - 1]) / cell / Math.SQRT2);
    }
  }
  return (Math.atan(m) * 180) / Math.PI;
};

test('円柱状の砂山は安息角まで崩れ、体積は保存される', () => {
  const f = new SandField({ n: 128, params: { wind: 0 } });
  f.fill((x, z) => (Math.hypot(x, z) < 3 ? 3 : 0));
  for (let b = 0; b < f.awake.length; b++) f.awake[b] = 24;
  const before = f.totalVolume();
  for (let i = 0; i < 60 * 25; i++) f.step(1 / 60);
  const deg = maxSlopeDeg(f);
  console.log('  最終斜度', deg.toFixed(1), '度 / 活動ブロック', f.stats.activeBlocks);
  assert.ok(deg > 27 && deg < 37, `斜度 ${deg}`);
  assert.ok(Math.abs(f.totalVolume() - before) < before * 1e-4);
  assert.equal(f.stats.activeBlocks, 0, '崩れ終わったら計算を止める');
  // 山が方位によらず丸く崩れているか
  const a = f.heightAt(4, 0);
  const d = f.heightAt(4 * Math.SQRT1_2, 4 * Math.SQRT1_2);
  assert.ok(Math.abs(a - d) < 0.25, `異方性 ${a} ${d}`);
});

test('静止安息角より緩い斜面は動かない', () => {
  const f = new SandField({ n: 96, params: { wind: 0 } });
  f.fill((x) => x * Math.tan((33 * Math.PI) / 180));
  for (let b = 0; b < f.awake.length; b++) f.awake[b] = 24;
  const h = f.heightAt(1, 1);
  for (let i = 0; i < 120; i++) f.step(1 / 60);
  assert.ok(Math.abs(f.heightAt(1, 1) - h) < 1e-6);
});

test('準安定な斜面の足元を掘ると雪崩が上へ広がる', () => {
  const f = new SandField({ n: 160, params: { wind: 0 } });
  f.fill((x) => Math.max(-4, Math.min(4, x * Math.tan((34.5 * Math.PI) / 180))));
  const probe = f.heightAt(3.5, 0);
  for (let i = 0; i < 30; i++) for (let q = -5; q <= 5; q++) f.dig(-3, q * 0.2, 0.012);
  for (let i = 0; i < 600; i++) f.step(1 / 60);
  assert.ok(probe - f.heightAt(3.5, 0) > 0.01, `上部の低下 ${probe - f.heightAt(3.5, 0)}`);
});

test('押すと沈み、2 回目は締まっているので沈みにくい', () => {
  const f = new SandField({ n: 64, params: { wind: 0 } });
  f.fill(() => 0);
  const push = () => {
    // 荷重 30kPa と釣り合うまで押し込む
    let y = f.heightAt(0.1, 0.1);
    const start = y;
    for (let i = 0; i < 3000; i++) {
      const p = f.pressAt(0.1, y, 0.1, 1 / 300, 0);
      y -= (30000 - p) * 2e-8;
    }
    return start - f.heightAt(0.1, 0.1);
  };
  const first = push();
  const second = push();
  console.log('  1回目', (first * 100).toFixed(1), 'cm / 2回目', (second * 100).toFixed(2), 'cm');
  assert.ok(first > 0.02 && first < 0.15);
  assert.ok(second < first * 0.25);
  assert.ok(f.compactionAt(0.1, 0.1) > 0.1);
});

test('風は轍を埋めるが体積は変えない', () => {
  const f = new SandField({ n: 64, params: { wind: 1 } });
  f.fill(() => 0);
  for (let i = -20; i < 20; i++) f.deposit(0.3, i * 0.15, f.dig(0, i * 0.15, 0.08));
  const before = f.totalVolume();
  const rut = f.heightAt(0, 0);
  for (let i = 0; i < 60 * 60; i++) f.step(1 / 60);
  assert.ok(f.heightAt(0, 0) > rut * 0.6, `${rut} -> ${f.heightAt(0, 0)}`);
  assert.ok(Math.abs(f.totalVolume() - before) < 1e-3);
});

test('飛散した砂は着地すると地形に戻る', () => {
  const f = new SandField({ n: 64, params: { wind: 0 } });
  f.fill(() => 0);
  const e = new Ejecta(f);
  for (let i = 0; i < 50; i++) e.emit(0, 0.2, 0, Math.random() * 3, 4, 0, 1e-4);
  assert.ok(Math.abs(e.totalVolume() - 5e-3) < 1e-6);
  for (let i = 0; i < 120; i++) e.step(1 / 60);
  assert.equal(e.count, 0);
  assert.ok(Math.abs(f.totalVolume() - 5e-3) < 1e-5);
});
