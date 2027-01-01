const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const { createRequire } = require('node:module');

// Use the production IPC handlers without running startup, touching registry or opening windows.
function harness({ shortcut, settingsStore } = {}) {
  const file = path.resolve(__dirname, '../main.js');
  const load = createRequire(file);
  const handlers = new Map();
  const requests = [];
  const ipcMain = { handle: (key, fn) => handlers.set(key, fn), on() {} };
  function translateText(text) {
    return new Promise((resolve, reject) => requests.push({ text, resolve, reject }));
  }
  const entry = fs.readFileSync(file, 'utf8').split('const hasSingleInstanceLock =')[0];
  const api = compileFunction(entry + `
    settingsStore = store || { getRuntimeSettings: () => ({}), getPublicSettings: () => ({}) };
    if (store) {
      for (const item of hotkeys) registerHotkey(item, store.getPublicSettings()[item.key]);
    }
    createLiveTranslationSession();
    registerIpcHandlers();
    return { state: () => currentSession, startCapture, bindings: registeredHotkeys };
  `, ['require', '__dirname', 'store'], { filename: file })(name => {
    if (name === 'electron') return { ipcMain, globalShortcut: shortcut, screen: { getCursorScreenPoint() { throw Error('capture failed'); } } };
    if (name === './lib/translation-service') return { translateText };
    if (name === './lib/ocr-service') return {};
    return load(name);
  }, path.dirname(file), settingsStore);
  return { ...api, requests, save: data => handlers.get('settings:save')(null, data), retry: text => handlers.get('translation:retry')(null, text) };
}

test('retry failure exits translate phase, retains editable source and can retry', async () => {
  const { state, retry, requests } = harness();
  const first = retry('one');
  requests[0].reject(Error('offline'));
  await assert.rejects(first, /offline/);
  assert.equal(state().phase, 'error');
  assert.equal(state().error, 'offline');
  assert.equal(state().sourceText, 'one');
  const second = retry('two');
  requests[1].resolve({ text: '二' });
  await second;
  assert.equal(state().phase, 'complete');
  assert.equal(state().translatedText, '二');
  assert.equal(state().error, null);
});

test('delayed retranslation cannot overwrite a newer target or source', async () => {
  const { state, retry, requests } = harness();
  const old = retry('old');
  const latest = retry('new');
  requests[1].resolve({ text: '新' });
  await latest;
  requests[0].resolve({ text: '旧' });
  await old;
  assert.equal(state().sourceText, 'new');
  assert.equal(state().translatedText, '新');
  assert.equal(requests.length, 2);
});

test('starting another capture invalidates a slow retry even on capture failure', async () => {
  const { state, retry, requests, startCapture } = harness();
  const old = retry('old');
  await assert.rejects(startCapture(), /capture failed/);
  requests[0].resolve({ text: '旧' });
  await old;
  assert.equal(state().phase, 'error');
  assert.equal(state().error, 'capture failed');
});

test('stale rejection keeps successful result and preserves rejection to caller', async () => {
  const { state, retry, requests } = harness();
  const old = retry('old');
  const latest = retry('new');
  requests[1].resolve({ text: '新' });
  await latest;
  requests[0].reject(Error('old request'));
  await assert.rejects(old, /old request/);
  assert.equal(state().phase, 'complete');
  assert.equal(state().translatedText, '新');
  assert.equal(state().error, null);
});

function keyFixture() {
  const { mergeSettings } = require('../lib/settings-store');
  const settings = mergeSettings();
  const operations = [];
  const keys = new Set();
  const api = harness({
    settingsStore: {
      getRuntimeSettings: () => settings, getPublicSettings: () => settings,
      save: () => { operations.push('save'); throw Error('disk full'); },
    },
    shortcut: {
      register(key) {
        operations.push('+' + key);
        if (key === 'Alt+F12' || keys.has(key)) return false;
        keys.add(key);
        return true;
      },
      unregister(key) { operations.push('-' + key); keys.delete(key); },
    },
  });
  operations.length = 0;
  return { ...api, operations, keys, settings };
}

test('invalid shortcuts never unregister existing bindings', () => {
  const { save, operations } = keyFixture();
  assert.equal(save({ hotkey: 'Ctrl+Alt' }).ok, false);
  assert.deepEqual(operations, []);
});

test('a second shortcut failing restores both previous bindings, no disk write', () => {
  const { save, operations, keys, bindings, settings } = keyFixture();
  const before = new Set(keys);
  const result = save({ hotkey: 'Alt+F11', fullScreenHotkey: 'Alt+F12' });
  assert.equal(result.ok, false);
  assert.deepEqual(operations, ['-' + settings.hotkey, '-' + settings.fullScreenHotkey,
    '+Alt+F11', '+Alt+F12', '-Alt+F11', '+' + settings.hotkey, '+' + settings.fullScreenHotkey]);
  assert.deepEqual(keys, before);
  assert.equal(bindings.get('hotkey'), settings.hotkey);
});

test('settings write error rolls back a hotkey swap before propagating', () => {
  const { save, operations, keys, bindings, settings } = keyFixture();
  const before = new Map(bindings);
  assert.throws(() => save({ hotkey: settings.fullScreenHotkey, fullScreenHotkey: settings.hotkey }), /disk full/);
  assert.deepEqual(bindings, before);
  assert.deepEqual(keys, new Set(before.values()));
  assert.equal(operations.filter(s => s === 'save').length, 1);
});
