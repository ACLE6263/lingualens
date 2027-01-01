// Compare to a snapshot of the same project before the layout refactor.
const assert = require('node:assert/strict');
const path = require('node:path');
const after = require('../lib/ocr-layout').groupLinesIntoParagraphs;
const before = process.argv[2]
  ? require(path.resolve(process.argv[2], 'lib/ocr-layout.js')).groupLinesIntoParagraphs : after;

function fixture(count, seed) {
  let state = seed;
  const rand = n => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n;
  return Array.from({ length: count }, (_, i) => ({
    id: String(i), text: ['Read this', '重复行', 'Wait!', '次の行'][i % 4],
    confidence: 80 + i % 20,
    bbox: { x: seed ? rand(4) * 170 : 60, y: i * 22, width: 380 + rand(50), height: 18 + rand(3) },
    relative: { x: 0, y: 0, width: 1, height: 1 },
  }));
}
const size = { width: 1000, height: 4000 };
for (let i = 1; i <= 100; i++) {
  const lines = fixture(i + 25, i).reverse();
  assert.deepEqual(after(lines, size), before(lines, size));
  assert.deepEqual(after(lines), before(lines));
}
function run(fn, lines, repeats) {
  const start = performance.now();
  for (let n = 0; n < repeats; n++) fn(lines, size);
  return performance.now() - start;
}
function median(values) { return values.sort((a, b) => a - b)[3].toFixed(2); }
for (const count of [8, 60, 160]) {
  const lines = fixture(count, 0);
  assert.deepEqual(after(lines, size), before(lines, size));
  const repeats = 300;
  const times = [[], []];
  run(before, lines, 50);
  run(after, lines, 50);
  for (let i = 0; i < 7; i++) {
    for (const mode of [i % 2, 1 - i % 2]) times[mode].push(run([before, after][mode], lines, repeats));
  }
  console.log({ count, repeats, beforeMs: median(times[0]), afterMs: median(times[1]) });
}
