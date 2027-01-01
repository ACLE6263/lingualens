const test = require('node:test');
const assert = require('node:assert/strict');

const { mergeSettings } = require('../lib/settings-store');

test('mergeSettings preserves nested defaults', () => {
  const settings = mergeSettings({ openai: { model: 'custom-model' } });
  assert.equal(settings.openai.model, 'custom-model');
  assert.equal(settings.openai.baseUrl, 'https://api.openai.com/v1');
  assert.equal(settings.hotkey, 'Alt+Shift+T');
  assert.equal(settings.retranslateHotkey, 'Shift+Alt+V');
});


test('mergeSettings supports four independent custom hotkeys', () => {
  const settings = mergeSettings({
    hotkey: 'Ctrl+Alt+1',
    fullScreenHotkey: 'Ctrl+Alt+2',
    inputHotkey: 'Ctrl+Alt+3',
    retranslateHotkey: 'Ctrl+Alt+4',
  });
  assert.equal(settings.hotkey, 'Ctrl+Alt+1');
  assert.equal(settings.fullScreenHotkey, 'Ctrl+Alt+2');
  assert.equal(settings.inputHotkey, 'Ctrl+Alt+3');
  assert.equal(settings.retranslateHotkey, 'Ctrl+Alt+4');
  assert.equal(settings.inputPanelTargetLanguage, 'en');
});

test('captureProtection 默认关闭（避免触发 NVIDIA ShadowPlay 停录）', () => {
  assert.equal(mergeSettings().captureProtection, false);
  assert.equal(mergeSettings({ captureProtection: true }).captureProtection, true);
});

test('部分保存保留窗口防截屏保护和重译快捷键', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { SettingsStore } = require('../lib/settings-store');
  const fakeSafeStorage = {
    isEncryptionAvailable: () => false,
    encryptString: () => Buffer.from(''),
    decryptString: () => '',
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingualens-test-'));
  const filePath = path.join(dir, 'settings.json');
  const store = new SettingsStore({ filePath, safeStorage: fakeSafeStorage });
  store.save({
    captureProtection: true,
    quietCapture: true,
    adaptiveLive: true,
    retranslateHotkey: 'Ctrl+Alt+V',
    google: { endpoint: 'https://example.test/translate' },
    ollama: { baseUrl: 'http://localhost:12345', model: 'custom-model' },
  });
  const reopened = new SettingsStore({ filePath, safeStorage: fakeSafeStorage });
  assert.equal(reopened.getRuntimeSettings().captureProtection, true);
  assert.equal(reopened.getRuntimeSettings().retranslateHotkey, 'Ctrl+Alt+V');
  reopened.save({ inputPanelTargetLanguage: 'ja', ollama: { model: 'new-model' } });
  assert.equal(reopened.getRuntimeSettings().captureProtection, true);
  assert.equal(reopened.getRuntimeSettings().retranslateHotkey, 'Ctrl+Alt+V');
  assert.equal(reopened.getRuntimeSettings().quietCapture, true);
  assert.equal(reopened.getRuntimeSettings().adaptiveLive, true);
  assert.equal(reopened.getRuntimeSettings().google.endpoint, 'https://example.test/translate');
  assert.deepEqual(reopened.getRuntimeSettings().ollama, { baseUrl: 'http://localhost:12345', model: 'new-model' });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('invalid refresh settings cannot cause rapid polling or disable change detection', () => {
  for (const invalid of [null, 'bad', Infinity, NaN]) {
    const result = mergeSettings({ liveIntervalMs: invalid, frameChangeThreshold: invalid });
    assert.equal(result.liveIntervalMs, 1500);
    assert.equal(result.frameChangeThreshold, 0.025);
  }
  assert.equal(mergeSettings({liveIntervalMs: 10}).liveIntervalMs, 500);
  assert.equal(mergeSettings({liveIntervalMs: 2 ** 31}).liveIntervalMs, 1500);
});

test('failed writes leave the last successful preferences and encrypted key intact', t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { SettingsStore } = require('../lib/settings-store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingualens-write-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, 'demo.json');
  const store = new SettingsStore({ filePath, safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: s => Buffer.from(s),
    decryptString: b => b.toString(),
  } });
  store.save({ targetLanguage: 'ja', openai: { apiKey: 'fixture' } });
  const before = fs.readFileSync(filePath);
  fs.mkdirSync(filePath + '.tmp');
  assert.throws(() => store.save({ targetLanguage: 'de' }));
  assert.deepEqual(fs.readFileSync(filePath), before);
  assert.equal(store.getRuntimeSettings().targetLanguage, 'ja');
  assert.equal(store.getRuntimeSettings().openai.apiKey, 'fixture');
  assert.equal(store.getPublicSettings().openai.apiKeyEncrypted, undefined);
});
