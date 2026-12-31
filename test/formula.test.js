import test from 'node:test';
import assert from 'node:assert/strict';
import { duneFormula } from '../src/shader/formula.js';
import { createDuneFunction, fillDunes } from '../src/sand/dunes.js';
import { SandField } from '../src/sand/SandField.js';

test('シェーダー版の砂丘の式は、物理の砂面とほぼ同じ高さになる', () => {
  const field = new SandField({ n: 512 });
  fillDunes(field.S, field.n, field.cell, createDuneFunction(7));
  let sum = 0, n = 0;
  for (let z = -45; z < 45; z += 1.3) for (let x = -45; x < 45; x += 1.3) { sum += Math.abs(field.heightAt(x, z) - duneFormula(x, z)); n++; }
  assert.ok(sum / n < 0.06, `平均の差 ${(sum / n).toFixed(3)} m`);
});

test('砂丘の式に段差や折れ目がない', () => {
  const e = 0.05;
  for (let z = -120; z < 120; z += 17) {
    for (let x = -200; x < 200; x += e) {
      const bend = (duneFormula(x + e, z) - 2 * duneFormula(x, z) + duneFormula(x - e, z)) / e;
      assert.ok(Math.abs(bend) < 0.12, `x=${x.toFixed(2)} z=${z} で勾配が ${bend.toFixed(3)} 変わる`);
    }
  }
});
