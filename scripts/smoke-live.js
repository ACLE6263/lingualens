// Electron integration smoke. Exercise the real renderers/preload with synthetic frames,
// no system hotkeys, autostart registration, visible windows or translation requests.
const { app, BrowserWindow, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { compileFunction } = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const root = process.argv.find(a => a.startsWith('--root='))?.slice(7) || path.resolve(__dirname, '..');
const folder = path.resolve(__dirname, '../temp-test-data/live-smoke');
fs.mkdirSync(folder, { recursive: true });
app.setPath('userData', folder);
app.on('window-all-closed', () => {});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await wait(40);
  }
  throw Error('Timed out: ' + check.toString());
}

async function run() {
  const entry = path.join(root, 'main.js');
  const load = createRequire(entry);
  const source = fs.readFileSync(entry, 'utf8').split('const hasSingleInstanceLock =')[0];
  const calls = [];
  const errors = [];
  const visible = new Set();
  let overlayHides = 0;
  const trace = [];
  let blockMode = false;
  let esc = null;
  let blank = false;
  const rect = { x: 0, y: 0, width: 900, height: 520 };
  const display = { bounds: rect, workArea: rect, id: 9, scaleFactor: 1 };
  const data = Buffer.alloc(rect.width * rect.height * 4, 25);
  function screenshot() {
    for (let y = 400; y < 412; y++) {
      data.fill(blank ? 25 : 245, (y * rect.width + 200) * 4, (y * rect.width + 310) * 4);
    }
    return nativeImage.createFromBitmap(data, rect);
  }
  const electron = {
    ...require('electron'),
    screen: { dipToScreenRect: (_, bounds) => bounds, getDisplayNearestPoint: () => display, getAllDisplays: () => [display],
      getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    globalShortcut: {
      register: (key, cb) => { assert.equal(key, 'Escape'); esc = cb; return true; },
      unregister: key => { assert.equal(key, 'Escape'); esc = null; },
    },
    desktopCapturer: { getSources: async () => [{ display_id: '9', thumbnail: screenshot() }] },
    BrowserWindow: class extends BrowserWindow {
      constructor(opts) {
        super({ ...opts, alwaysOnTop: false, webPreferences: { ...opts.webPreferences, backgroundThrottling: false } });
        this.webContents.on('console-message', (_e, info) => {
          if (info.level === 'error') errors.push(info.message);
        });
      }
      showInactive() { calls.push('inactive'); visible.add(this); this.emit('show'); }
      show() { calls.push('show'); visible.add(this); this.emit('show'); }
      isVisible() { return visible.has(this); }
      hide() {
        if (this.webContents.getURL().endsWith('translation-overlay.html')) overlayHides++;
        visible.delete(this);
      }
      focus() { calls.push('focus'); }
    },
  };
  const fakeRequire = name => {
    if (name === 'electron') return electron;
    if (name === './lib/translation-service') return {
      translateText: async () => ({ text: '守住阵地', provider: 'offline' }),
      translateBlocks: async blocks => blocks.map(block => ({ ...block, translatedText: '守住阵地', provider: 'offline' })),
    };
    return load(name);
  };
  const api = compileFunction(source + `
    settingsStore = new SettingsStore({ filePath: path.join(app.getPath('userData'), 'demo.json'), safeStorage });
    settingsStore.save({ quietCapture: true, adaptiveLive: true, liveIntervalMs: 800 });
    getForegroundWindowRect = async () => ({ x: 10, y: 10, width: 750, height: 420 });
    const send = sendResultState;
    sendResultState = patch => {
      send(patch);
      if (patch.phase) record([patch.phase, patch.message, currentSession.sourceText, currentSession.translatedText]);
    };
    ocrService = { recognize: async (_, lang, progress) => {
      progress?.({ label: 'fixture OCR', value: 0.5 });
      const lines = withBlocks() ? [{ id: 'a', text: 'Hold the line', confidence: 99,
        bbox: { x: 100, y: 120, width: 240, height: 25 }, relative: { x: .1, y: .2, width: .24, height: .05 } }] : [];
      return { text: empty() ? '' : 'Hold the line', lines, imageSize: { width: 1000, height: 500 }, confidence: 99 };
    } };
    createLiveTranslationSession();
    registerIpcHandlers();
    createResultWindow();
    return { startFullScreenTranslation, startCapture, finishCapture, retranslateLastCapture, closeTranslationOverlay, toggleLiveTranslation,
      resultWindow, settingsStore, state: () => currentSession, overlay: () => translationOverlayWindow,
      selector: () => captureWindow, session: liveTranslationSession, cancelCapture };
  `, ['require', '__dirname', 'empty', 'withBlocks', 'record'], { filename: entry })(
    fakeRequire, root, () => blank, () => blockMode, event => trace.push(event));

  const runJS = (win, script) => win.webContents.executeJavaScript(script);
  const result = script => runJS(api.resultWindow, script);
  await until(() => !api.resultWindow.webContents.isLoading());
  await result('document.querySelector("#settingsButton").click()');
  await until(() => result('document.querySelector("#quietCaptureInput").checked && document.querySelector("#adaptiveLiveInput").checked'));
  await result('document.querySelector("#settingsCloseButton").click()');
  await api.startCapture();
  assert.equal(api.selector().isFocusable(), false);
  assert.equal(typeof esc, 'function');
  esc();
  assert.equal(esc, null);
  assert.equal(api.state().phase, 'ready');
  const bounds = { x: 100, y: 380, width: 640, height: 80 };
  const payload = () => ({ bounds, imageDataUrl: screenshot().crop(bounds).toDataURL() });
  await api.startCapture();
  await api.finishCapture(payload(), display);
  await until(() => api.overlay() && !api.overlay().webContents.isLoading());
  assert.equal(esc, null);
  assert.equal(api.overlay().isFocusable(), false);
  const overlayText = () => runJS(api.overlay(), 'document.querySelector("#overlayFallback").textContent');
  await until(async () => await overlayText() === '守住阵地');
  assert.equal(api.resultWindow.isVisible(), false);
  assert.equal(await runJS(api.overlay(), 'document.querySelector("#overlayStage").classList.contains("compact")'), true);
  await api.retranslateLastCapture();
  await until(() => api.overlay() && !api.overlay().webContents.isLoading());
  assert.equal(api.state().translatedText, '守住阵地');
  assert.ok(calls.every(c => c === 'inactive'));
  blank = true;
  await result('document.querySelector("#subtitleButton").click()');
  await until(() => api.state().phase === 'selecting');
  await api.finishCapture(payload(), display);
  await until(() => api.state().liveUpdatedAt && !api.overlay().webContents.isLoading());
  assert.ok(api.overlay().getBounds().y + api.overlay().getBounds().height < bounds.y);
  assert.equal(await overlayText(), '等待字幕…');
  blank = false;
  await api.session.refreshOnce();
  await until(async () => await overlayText() === '守住阵地');
  blank = true;
  await api.session.refreshOnce();
  await until(async () => await overlayText() === '等待字幕…');
  assert.equal(overlayHides, 0);
  await runJS(api.overlay(), 'document.querySelector("#closeOverlayButton").click(); true').catch(() => {});
  await until(() => !api.overlay() && !api.session.isRunning());
  assert.ok(calls.every(c => c === 'inactive'));
  api.settingsStore.save({ quietCapture: false });
  await api.startCapture();
  assert.equal(api.selector().isFocusable(), true);
  await api.finishCapture(payload(), display);
  assert.equal(api.state().phase, 'empty');
  assert.ok(calls.includes('focus'));
  await until(() => result('!document.querySelector("#liveButton").disabled'));
  assert.ok(api.toggleLiveTranslation().running);
  assert.ok(!api.toggleLiveTranslation().running);
  const checks = [];
  await result("document.querySelector('#sourceText').value = 'draft'");
  api.resultWindow.hide();
  api.resultWindow.show();
  await wait(60);
  checks.push(['draft after reopening', await result("document.querySelector('#sourceText').value"), 'draft']);

  const write = api.settingsStore.write;
  const savedLanguage = api.settingsStore.getPublicSettings().targetLanguage;
  api.settingsStore.write = () => { throw Error('fixture save failed'); };
  await result(`{
    const select = document.querySelector('#targetLanguageSelect');
    select.value = 'ja';
    select.dispatchEvent(new Event('change'));
  }`);
  await until(() => result("document.querySelector('#toast').textContent.includes('fixture save failed')"));
  checks.push(['language after rejected save', await result("document.querySelector('#targetLanguageSelect').value"), savedLanguage]);
  api.settingsStore.write = write;
  console.log('Renderer checks [name, actual, expected]', checks);
  blank = false;
  blockMode = true;
  await api.startFullScreenTranslation();
  await until(() => api.overlay() && !api.overlay().webContents.isLoading());
  await until(async () => await runJS(api.overlay(), "document.querySelector('.translation-block')?.textContent") === '守住阵地');
  assert.equal(api.state().ocrLineCount, 1);
  assert.equal(api.state().provider, 'offline');
  assert.equal(api.state().phase, 'complete');
  assert.deepEqual(errors, []);
  console.log('TRACE', JSON.stringify(trace));
  // A manual translation can finish while the previous-region hotkey is still capturing.
  const capture = electron.desktopCapturer.getSources;
  let release;
  electron.desktopCapturer.getSources = () => new Promise(resolve => { release = () => resolve(capture()); });
  const pendingCapture = api.retranslateLastCapture();
  await until(() => release);
  await result("window.linguaLens.retryTranslation('new draft')");
  release();
  await pendingCapture;
  assert.equal(api.state().sourceText, 'new draft');
  for (const [name, actual, expected] of checks) assert.equal(actual, expected, name);
  assert.deepEqual(errors, []);
  console.log('PASS: settings, quiet selection/cancel/retranslate, caption placement/arrival/clear/stop, classic empty start', calls);
}

app.whenReady().then(run).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
