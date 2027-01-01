const test = require('node:test');
const assert = require('node:assert/strict');
const { LiveTranslationSession } = require('../lib/live-translation-session');
const { captionBounds, strokesChanged } = require('../lib/subtitles');
const { mergeSettings } = require('../lib/settings-store');

function frame(gray, color = gray) {
  const width = 128, height = 48;
  const data = Buffer.alloc(width * height * 4, gray);
  for (let y = 14; y < 17; y++) {
    for (let x = 42; x < 45; x++) data[(y * width + x) * 4 + 2] = color;
  }
  return { data, width, height };
}

function fixture(options = {}) {
  const intervals = [];
  const frames = [];
  const results = [];
  const session = new LiveTranslationSession({
    intervalMs: 800,
    captureFrame: async () => ({ signature: frames.shift() }),
    processFrame: async ({ signature }) => signature,
    onResult: result => results.push(result),
    scheduler: { setInterval: (_, ms) => intervals.push(ms), clearInterval() {} },
    ...options,
  });
  session.start({});
  async function push(...samples) {
    for (const sample of samples) {
      frames.push(sample);
      await session.refreshOnce();
    }
  }
  return { intervals, results, session, push };
}

test('old settings keep foreground capture and a fixed cadence', () => {
  assert.equal(mergeSettings().quietCapture, false);
  assert.equal(mergeSettings().adaptiveLive, false);
});

test('caption fits below, above and on a display with negative coordinates', () => {
  const display = { x: -1600, y: -30, width: 1600, height: 900 };
  for (const y of [0, 760]) {
    const area = { x: -180, y, width: 170, height: 70 };
    const box = captionBounds(area, display);
    assert.ok(box.x >= display.x && box.x + box.width <= 0);
    assert.ok(box.y >= display.y && box.y + box.height <= 870);
    assert.ok(y === 0 ? box.y > y + area.height : box.y + box.height < y);
  }
  assert.equal(captionBounds(display, display), null);
});

test('subtitle filter catches a tiny colored punctuation change and removal', () => {
  const dot = frame(20, 220);
  assert.ok(strokesChanged(frame(20), dot));
  assert.ok(strokesChanged(dot, frame(20)));
  assert.ok(strokesChanged(frame(20), frame(20, 60)));
  assert.ok(!strokesChanged(dot, frame(42, 242)));
});

test('adaptive cadence backs off after three stills and resumes on change', async () => {
  const { intervals, push } = fixture({ adaptive: true });
  await push(frame(20), frame(20), frame(20));
  assert.deepEqual(intervals, [800]);
  await push(frame(20), frame(20));
  assert.deepEqual(intervals, [800, 1600]);
  await push(frame(240));
  assert.deepEqual(intervals, [800, 1600, 800]);
});

test('legacy cadence stays fixed, changes in preferences apply immediately', async () => {
  const { intervals, push, session } = fixture();
  await push(...Array(6).fill(frame(20)));
  session.setIntervalMs(1500);
  assert.deepEqual(intervals, [800, 1500]);
});

test('blank subtitle startup keeps fast cadence and detects arrival and clearing', async () => {
  const { intervals, results, push } = fixture({ adaptive: true, subtitles: true });
  const blank = frame(20);
  const text = frame(20, 255);
  await push(blank, blank, blank, blank, blank, text, text, blank);
  assert.deepEqual(results, [blank, text, blank]);
  assert.deepEqual(intervals, [800]);
});

test('soft animation is skipped twice and a persistent faint change is rechecked', async () => {
  const { push, results } = fixture({ subtitles: true });
  const faint = frame(25, 40);
  await push(frame(20), frame(24), faint);
  assert.equal(results.length, 1);
  await push(faint);
  assert.equal(results[1], faint);
});

test('a stopped session invalidates pending OCR progress even after restart', async () => {
  let isCurrent;
  const { push, session } = fixture({ processFrame: async (_, __, valid) => { isCurrent = valid; } });
  await push(frame(20));
  assert.ok(isCurrent());
  session.stop();
  session.start({});
  assert.ok(!isCurrent());
});
