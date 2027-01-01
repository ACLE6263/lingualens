const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SETTINGS = Object.freeze({
  hotkey: 'Alt+Shift+T',
  inputHotkey: 'Shift+Alt+R',
  fullScreenHotkey: 'Shift+Alt+G',
  retranslateHotkey: 'Shift+Alt+V',
  targetLanguage: 'zh-CN',
  inputPanelTargetLanguage: 'en',
  translationProvider: 'free',
  ocrLanguages: 'eng',
  liveIntervalMs: 1500,
  quietCapture: false,
  adaptiveLive: false,
  frameChangeThreshold: 0.025,
  // 默认关闭：开启后窗口调用 SetWindowDisplayAffinity，NVIDIA ShadowPlay
  // （即时回放）等录屏软件会因"受保护内容"停止录制；关闭时应用改用
  // 截图瞬间临时隐藏自身窗口的方式避免 OCR 读到自己的界面。
  captureProtection: false,
  google: { endpoint: 'https://translate.googleapis.com/translate_a/single' },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    apiKeyEncrypted: '',
  },
  ollama: {
    baseUrl: 'http://127.0.0.1:11434',
    model: 'qwen2.5:3b',
  },
});

function mergeSettings(input = {}) {
  const interval = Number(input.liveIntervalMs ?? DEFAULT_SETTINGS.liveIntervalMs);
  const threshold = Number(input.frameChangeThreshold ?? DEFAULT_SETTINGS.frameChangeThreshold);
  return {
    ...DEFAULT_SETTINGS,
    ...input,
    // 超出 Node 定时器范围的间隔会被当作 1 ms。读取历史配置与保存时使用同一边界。
    liveIntervalMs: Number.isFinite(interval) && interval <= 0x7fffffff - 800
      ? Math.max(500, interval) : DEFAULT_SETTINGS.liveIntervalMs,
    frameChangeThreshold: Number.isFinite(threshold)
      ? Math.max(0.005, Math.min(0.25, threshold)) : DEFAULT_SETTINGS.frameChangeThreshold,
    google: { ...DEFAULT_SETTINGS.google, ...input.google },
    openai: { ...DEFAULT_SETTINGS.openai, ...input.openai },
    ollama: { ...DEFAULT_SETTINGS.ollama, ...input.ollama },
  };
}

class SettingsStore {
  constructor({ filePath, safeStorage }) {
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    this.settings = this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8').replace(/^\uFEFF/, '');
      return mergeSettings(JSON.parse(raw));
    } catch {
      return mergeSettings();
    }
  }

  write(settings) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    fs.renameSync(temporaryPath, this.filePath);
  }

  encryptSecret(secret) {
    if (!secret) return '';
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error('系统安全存储不可用，无法保存 API Key。');
    }
    return this.safeStorage.encryptString(secret).toString('base64');
  }

  decryptSecret(encrypted) {
    if (!encrypted) return '';
    try {
      return this.safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
    } catch {
      return '';
    }
  }

  save(input = {}) {
    const current = this.settings;
    // 所有字段缺省时保留现值、空白时回退默认：支持只改一个字段的部分保存
    // （如主界面切换目标语言），不会意外重置其余设置。
    const hotkey = String(input.hotkey ?? current.hotkey).trim() || DEFAULT_SETTINGS.hotkey;
    const inputHotkey = String(input.inputHotkey ?? current.inputHotkey).trim() || DEFAULT_SETTINGS.inputHotkey;
    const fullScreenHotkey = String(input.fullScreenHotkey ?? current.fullScreenHotkey).trim()
      || DEFAULT_SETTINGS.fullScreenHotkey;
    const apiKey = String(input.openai?.apiKey ?? '').trim();
    const next = mergeSettings({
      ...current,
      ...input,
      hotkey,
      inputHotkey,
      fullScreenHotkey,
      retranslateHotkey: String(input.retranslateHotkey ?? current.retranslateHotkey).trim()
        || DEFAULT_SETTINGS.retranslateHotkey,
      targetLanguage: String(input.targetLanguage ?? current.targetLanguage) || DEFAULT_SETTINGS.targetLanguage,
      inputPanelTargetLanguage: String(input.inputPanelTargetLanguage ?? current.inputPanelTargetLanguage)
        || DEFAULT_SETTINGS.inputPanelTargetLanguage,
      translationProvider: String(input.translationProvider ?? current.translationProvider),
      ocrLanguages: String(input.ocrLanguages ?? current.ocrLanguages),
      liveIntervalMs: input.liveIntervalMs ?? current.liveIntervalMs,
      frameChangeThreshold: input.frameChangeThreshold ?? current.frameChangeThreshold,
      quietCapture: Boolean(input.quietCapture ?? current.quietCapture),
      adaptiveLive: Boolean(input.adaptiveLive ?? current.adaptiveLive),
      captureProtection: Boolean(input.captureProtection ?? current.captureProtection),
      google: { ...current.google, ...input.google },
      ollama: { ...current.ollama, ...input.ollama },
      openai: {
        ...current.openai,
        ...input.openai,
        apiKeyEncrypted: apiKey ? this.encryptSecret(apiKey) : current.openai.apiKeyEncrypted,
      },
    });
    delete next.openai.apiKey;
    delete next.openai.hasApiKey;
    this.write(next);
    this.settings = next;
    return this.getRuntimeSettings();
  }

  getPublicSettings() {
    const publicSettings = {
      ...this.settings,
      openai: {
        ...this.settings.openai,
        hasApiKey: Boolean(this.settings.openai.apiKeyEncrypted),
      },
    };
    delete publicSettings.openai.apiKeyEncrypted;
    return publicSettings;
  }

  getRuntimeSettings() {
    return {
      ...this.settings,
      openai: {
        ...this.settings.openai,
        apiKey: this.decryptSecret(this.settings.openai.apiKeyEncrypted),
      },
    };
  }
}

module.exports = { DEFAULT_SETTINGS, SettingsStore, mergeSettings };


