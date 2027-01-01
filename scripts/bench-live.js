// Run with Electron. Desktop samples are discarded in memory; OCR sees only generated text.
const { app, BrowserWindow, desktopCapturer, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const baseline = process.argv.includes('--baseline');
const { LiveTranslationSession } = baseline
  ? require('../temp-test-data/baseline/lib/live-translation-session')
  : require('../lib/live-translation-session');
const { OcrService } = require('../lib/ocr-service');
const { createFrameSignature } = require('../lib/frame-signature');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const folder = path.resolve(__dirname, '../temp-test-data/live-bench');
fs.mkdirSync(folder, { recursive: true });
app.setPath('userData', folder);
app.on('window-all-closed', () => {});

function stats(label) {
  const start = performance.now();
  const cpu = process.cpuUsage();
  let peak = process.memoryUsage.rss();
  const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage.rss()); }, 25);
  return data => {
    clearInterval(timer);
    const ticks = process.cpuUsage(cpu);
    const elapsed = performance.now() - start;
    console.log(JSON.stringify({ label, baseline, ms: Math.round(elapsed),
      cpuMs: Math.round((ticks.user + ticks.system) / 1000), peakMiB: Math.round(peak / 1048576), ...data }));
  };
}

async function measureIdle() {
  const { bounds, scaleFactor } = screen.getPrimaryDisplay();
  const thumbnailSize = { width: Math.round(bounds.width * scaleFactor), height: Math.round(bounds.height * scaleFactor) };
  const capture = () => desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
  await capture();
  const finish = stats('idle');
  const ticks = [];
  let count = 0;
  const still = createFrameSignature({ width: 640, height: 100, data: Buffer.alloc(256000) });
  const idle = new LiveTranslationSession({
    intervalMs: 800, adaptive: true,
    captureFrame: async () => {
      count++;
      ticks.push(Date.now());
      await sleep(80);
      await capture();
      return { signature: still };
    },
    processFrame: async () => { throw Error('unexpected change'); },
  });
  idle.start(bounds, { initialSignature: still });
  await sleep(12400);
  idle.stop();
  while (idle.inFlight) await sleep(10);
  finish({ thumbnailSize, count, pollingMs: ticks.slice(1).map((t, i) => t - ticks[i]) });

}

async function run() {
  if (!process.argv.includes('--ocr-only')) await measureIdle();
  if (process.argv.includes('--idle-only')) return;
  const { bounds } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({ width: 640, height: 100, show: false, frame: false,
    webPreferences: { offscreen: true, backgroundThrottling: false } });
  await win.loadURL('data:text/html,<body style="margin:0;text-align:center;color:white;font:bold 36px/100px Arial"></body>');
  const service = new OcrService({ cachePath: path.join(folder, 'ocr-cache') });
  const frames = [];
  for (const line of ['', 'Open the gate', 'Hold the line', '', 'We are ready', 'We are ready!', '']) {
    for (const gray of [25, 47, 69, 32]) {
      await win.webContents.executeJavaScript(`document.body.style.background='rgb(${gray},${gray},${gray})';document.body.textContent=${JSON.stringify(line)}`);
      let image;
      for (let attempt = 0; attempt < 5; attempt++) {
        await sleep(65);
        try {
          image = await win.webContents.capturePage();
          if (!image.isEmpty()) break;
        } catch (e) {
          if (attempt === 4) throw e;
        }
      }
      if (!image || image.isEmpty()) throw Error('Empty offscreen frame');
      frames.push({ image, line, signature: createFrameSignature({ ...image.getSize(), data: image.toBitmap() }) });
    }
  }
  const recognize = image => service.recognize(image.toPNG(), 'eng');
  await recognize(frames[4].image);
  const done = stats('subtitles');
  let index = 0;
  const events = [];
  const times = [];
  let last = '';
  let mismatch = 0;
  const session = new LiveTranslationSession({
    intervalMs: 800, subtitles: true, captureFrame: async () => frames[index],
    processFrame: async ({ image }) => {
      const now = performance.now();
      const result = await recognize(image);
      times.push(performance.now() - now);
      return { sourceText: result.text.trim() };
    },
    onResult: result => { last = result.sourceText; events.push([index, last]); },
    scheduler: { setInterval: () => 1, clearInterval() {} },
  });
  session.start(bounds);
  for (; index < frames.length; index++) {
    await session.refreshOnce();
    if (last !== frames[index].line) mismatch++;
  }
  done({ frames: index, ocr: times.length, meanOcrMs: Math.round(times.reduce((a,b) => a+b, 0) / times.length),
    mismatch, events });
  session.stop();
  // A moving, soft background under the same rendered glyphs.
  const moving = frames.map(({ line, signature: s }, n) => {
    const data = Buffer.from(s.data);
    for (let y = 0; y < s.height; y++) {
      for (let x = 0; x < s.width; x++) {
        const i = 4 * (y * s.width + x);
        const shift = Math.round(12 * Math.sin((x + y + n * 28) / 21));
        for (let c = 0; c < 3; c++) data[i+c] = Math.min(255, data[i+c] + shift);
      }
    }
    return { line, signature: { ...s, data } };
  });
  const changed = [];
  let current = '';
  let missed = 0;
  const probe = new LiveTranslationSession({
    subtitles: true, captureFrame: async () => moving[index],
    processFrame: async frame => frame.line,
    onResult: line => { changed.push(index); current = line; },
    scheduler: { setInterval: () => 1, clearInterval() {} },
  });
  probe.start(bounds);
  for (index = 0; index < moving.length; index++) {
    await probe.refreshOnce();
    if (current !== moving[index].line) missed++;
  }
  probe.stop();
  console.log(JSON.stringify({ label: 'moving-detector-only', baseline, changed, missed }));
  await service.terminate();
  win.destroy();
}
app.whenReady().then(run).then(() => app.exit(0), e => { console.error(e); app.exit(1); });
