import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { TEXT } from '../src/game/i18n.js';

test('日本語と英語の文言は、見出しと引数の数がそろっている', () => {
  assert.deepEqual(Object.keys(TEXT.en).sort(), Object.keys(TEXT.ja).sort());
  for (const [key, ja] of Object.entries(TEXT.ja)) {
    const en = TEXT.en[key];
    assert.equal(typeof en, typeof ja, key);
    if (typeof ja === 'function') assert.equal(en.length, ja.length, key);
    else assert.equal(en === '', ja === '', key);
  }
});

test('英語の文言に日本語が残っていない', () => {
  for (const [key, v] of Object.entries(TEXT.en)) assert.doesNotMatch(String(v), /[ぁ-んァ-ヶ一-龠]/, key);
});

test('画面とコードが使う見出しは、すべて文言の表にある', () => {
  const root = new URL('../', import.meta.url);
  const html = readFileSync(new URL('index.html', root), 'utf8');
  const used = [...html.matchAll(/data-t(?:-label)?="([^"]*)"/g)].map((m) => m[1]);
  for (const f of readdirSync(new URL('src/', root), { recursive: true }).filter((n) => n.endsWith('.js'))) {
    const code = readFileSync(new URL(`src/${f}`, root), 'utf8');
    used.push(...[...code.matchAll(/(?<![\w.$])(?:t|text)\('([^']*)'/g)].map((m) => m[1]));
  }
  // 組み立てて使う見出し
  for (const m of ['mesh', 'shader', 'split']) used.push(`${m}Note`, `${m}Name`);
  for (let i = 0; i < 4; i++) used.push(`view${i}`, `legend${i}`);
  used.push('gold', 'silver', 'bronze', 'finished', 'chase', 'far', 'tyre', 'bonnet', 'aerial');
  for (const key of used) assert.ok(key in TEXT.ja, `見出しがない: ${key}`);
  assert.deepEqual(Object.keys(TEXT.ja).filter((k) => !used.includes(k)), [], '使われていない見出し');
});
