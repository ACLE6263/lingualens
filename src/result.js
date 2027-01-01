const elements = {
  subtitleButton: document.querySelector('#subtitleButton'),
  quietCaptureInput: document.querySelector('#quietCaptureInput'),
  adaptiveLiveInput: document.querySelector('#adaptiveLiveInput'),
  captureButton: document.querySelector('#captureButton'),
  captureProtectionInput: document.querySelector('#captureProtectionInput'),
  closeButton: document.querySelector('#closeButton'),
  confidenceText: document.querySelector('#confidenceText'),
  copyButton: document.querySelector('#copyButton'),
  errorText: document.querySelector('#errorText'),
  hotkeyInput: document.querySelector('#hotkeyInput'),
  retranslateHotkeyInput: document.querySelector('#retranslateHotkeyInput'),
  fullScreenHotkeyInput: document.querySelector('#fullScreenHotkeyInput'),
  inputHotkeyInput: document.querySelector('#inputHotkeyInput'),
  liveButton: document.querySelector('#liveButton'),
  liveIntervalInput: document.querySelector('#liveIntervalInput'),
  metaText: document.querySelector('#metaText'),
  minimizeButton: document.querySelector('#minimizeButton'),
  ocrLanguagesInput: document.querySelector('#ocrLanguagesInput'),
  openaiApiKeyInput: document.querySelector('#openaiApiKeyInput'),
  openaiBaseUrlInput: document.querySelector('#openaiBaseUrlInput'),
  openaiFields: document.querySelector('#openaiFields'),
  openaiModelInput: document.querySelector('#openaiModelInput'),
  ollamaBaseUrlInput: document.querySelector('#ollamaBaseUrlInput'),
  ollamaFields: document.querySelector('#ollamaFields'),
  ollamaModelInput: document.querySelector('#ollamaModelInput'),
  overlayButton: document.querySelector('#overlayButton'),
  phaseDot: document.querySelector('#phaseDot'),
  pinButton: document.querySelector('#pinButton'),
  previewCard: document.querySelector('#previewCard'),
  previewImage: document.querySelector('#previewImage'),
  progressBar: document.querySelector('#progressBar'),
  providerText: document.querySelector('#providerText'),
  retryButton: document.querySelector('#retryButton'),
  settingsButton: document.querySelector('#settingsButton'),
  settingsCloseButton: document.querySelector('#settingsCloseButton'),
  settingsError: document.querySelector('#settingsError'),
  settingsForm: document.querySelector('#settingsForm'),
  settingsPanel: document.querySelector('#settingsPanel'),
  sourceText: document.querySelector('#sourceText'),
  statusText: document.querySelector('#statusText'),
  targetLanguageSelect: document.querySelector('#targetLanguageSelect'),
  toast: document.querySelector('#toast'),
  translatedText: document.querySelector('#translatedText'),
};

let currentState = {};
let languageChange = 0;
let pinned = false;
let settings = null;

function toast(message) {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { elements.toast.hidden = true; }, 1800);
}

function updateMeta(state = currentState) {
  const hotkey = settings?.hotkey ?? 'Alt+Shift+T';
  if (state.liveRunning) {
    elements.metaText.textContent = `${hotkey} · 实时 · 跳过 ${state.liveSkippedFrames ?? 0}`;
  } else {
    elements.metaText.textContent = hotkey;
  }
}

function render(state) {
  const sourceChanged = state.sourceText !== currentState.sourceText
    || state.imageDataUrl !== currentState.imageDataUrl || state.liveUpdatedAt !== currentState.liveUpdatedAt;
  currentState = state;
  elements.statusText.textContent = state.message ?? '等待截取';
  // 翻译流程进行中时自动收起设置面板，避免面板盖住结果或误以为弹出设置。
  if (!state.liveRunning && ['capture', 'selecting', 'ocr', 'translate'].includes(state.phase)
    && elements.settingsPanel.classList.contains('open')) {
    closeSettings();
  }
  elements.progressBar.style.width = `${Math.max(0, Math.min(1, state.progress ?? 0)) * 100}%`;
  elements.errorText.hidden = !state.error;
  elements.errorText.textContent = state.error ?? '';
  elements.phaseDot.className = 'phase-dot';
  if (['capture', 'selecting', 'ocr', 'translate'].includes(state.phase) || state.liveStatus === 'processing') {
    elements.phaseDot.classList.add('busy');
  } else if (state.phase === 'error' || state.liveStatus === 'error') {
    elements.phaseDot.classList.add('error');
  } else if (state.phase === 'complete' || state.liveRunning) {
    elements.phaseDot.classList.add('complete');
  }

  if (state.imageDataUrl) {
    if (elements.previewImage.getAttribute('src') !== state.imageDataUrl) elements.previewImage.src = state.imageDataUrl;
    elements.previewCard.hidden = false;
  }
  if (sourceChanged && typeof state.sourceText === 'string') elements.sourceText.value = state.sourceText;
  if (state.translatedText) {
    elements.translatedText.textContent = state.translatedText;
    elements.translatedText.classList.remove('empty');
  } else {
    elements.translatedText.textContent = state.phase === 'translate'
      ? '正在生成译文…'
      : state.phase === 'empty' ? '当前画面未识别到文字。' : '等待翻译结果…';
    elements.translatedText.classList.add('empty');
  }

  const confidenceParts = [];
  if (Number.isFinite(state.confidence)) confidenceParts.push(`OCR ${state.confidence}%`);
  if (Number.isFinite(state.ocrLineCount) && state.ocrLineCount > 0) confidenceParts.push(`${state.ocrLineCount} 行`);
  elements.confidenceText.textContent = confidenceParts.join(' · ');
  elements.providerText.textContent = [state.provider, state.liveRunning ? '实时' : ''].filter(Boolean).join(' · ');

  const hasTranslation = Boolean(state.translatedText);
  const hasBlocks = Array.isArray(state.translatedBlocks) && state.translatedBlocks.length > 0;
  const captureBusy = ['capture', 'selecting'].includes(state.phase);
  elements.captureButton.disabled = captureBusy;
  elements.subtitleButton.disabled = captureBusy || (!state.liveRunning && ['ocr', 'translate'].includes(state.phase));
  elements.subtitleButton.textContent = state.subtitles && state.liveRunning ? '停止实时字幕' : '框选实时字幕';
  elements.subtitleButton.classList.toggle('live-active', Boolean(state.subtitles && state.liveRunning));
  elements.captureButton.textContent = state.phase === 'capture'
    ? '正在准备截取…'
    : state.phase === 'selecting' ? '正在框选…' : '⌖ 开始截取';
  updateRetryButton();
  elements.copyButton.disabled = !hasTranslation;
  elements.overlayButton.disabled = Boolean(state.subtitles) || (!hasTranslation && !hasBlocks) || !state.selectionBounds;
  elements.liveButton.disabled = !state.liveRunning && (!state.selectionBounds || captureBusy
    || ['ocr', 'translate'].includes(state.phase));
  elements.liveButton.textContent = state.liveRunning ? '停止实时翻译' : '开始实时翻译';
  elements.liveButton.classList.toggle('live-active', Boolean(state.liveRunning));
  updateMeta(state);
}

function updateRetryButton() {
  const busy = ['capture', 'selecting', 'ocr', 'translate'].includes(currentState.phase);
  elements.retryButton.disabled = busy || currentState.liveRunning || !elements.sourceText.value.trim();
}

elements.sourceText.addEventListener('input', updateRetryButton);

function setProviderFields(provider) {
  elements.openaiFields.classList.toggle('visible', provider === 'openai');
  elements.ollamaFields.classList.toggle('visible', provider === 'ollama');
}

async function openSettings() {
  settings = await window.linguaLens.getSettings();
  elements.hotkeyInput.value = settings.hotkey;
  elements.retranslateHotkeyInput.value = settings.retranslateHotkey;
  elements.fullScreenHotkeyInput.value = settings.fullScreenHotkey ?? 'Shift+Alt+G';
  elements.inputHotkeyInput.value = settings.inputHotkey ?? 'Shift+Alt+R';
  elements.ocrLanguagesInput.value = settings.ocrLanguages;
  elements.liveIntervalInput.value = String(settings.liveIntervalMs);
  elements.quietCaptureInput.checked = Boolean(settings.quietCapture);
  elements.adaptiveLiveInput.checked = Boolean(settings.adaptiveLive);
  elements.captureProtectionInput.checked = Boolean(settings.captureProtection);
  elements.openaiBaseUrlInput.value = settings.openai.baseUrl;
  elements.openaiModelInput.value = settings.openai.model;
  elements.openaiApiKeyInput.value = '';
  elements.openaiApiKeyInput.placeholder = settings.openai.hasApiKey ? '已安全保存；留空保持不变' : 'sk-…';
  elements.ollamaBaseUrlInput.value = settings.ollama.baseUrl;
  elements.ollamaModelInput.value = settings.ollama.model;
  const selectedProvider = document.querySelector(`input[name="provider"][value="${settings.translationProvider}"]`);
  if (selectedProvider) selectedProvider.checked = true;
  setProviderFields(settings.translationProvider);
  elements.targetLanguageSelect.value = settings.targetLanguage;
  elements.settingsError.hidden = true;
  elements.settingsPanel.classList.add('open');
  elements.settingsPanel.setAttribute('aria-hidden', 'false');
  updateMeta();
}

function closeSettings() {
  elements.settingsPanel.classList.remove('open');
  elements.settingsPanel.setAttribute('aria-hidden', 'true');
}

elements.subtitleButton.addEventListener('click', async () => {
  try {
    if (currentState.subtitles && currentState.liveRunning) await window.linguaLens.toggleLiveTranslation();
    else await window.linguaLens.startSubtitles();
  } catch (error) {
    toast(error.message ?? String(error));
  }
});
elements.captureButton.addEventListener('click', async () => {
  try {
    await window.linguaLens.startCapture();
  } catch (error) {
    toast(error.message ?? String(error));
  }
});
elements.retryButton.addEventListener('click', async () => {
  try {
    await window.linguaLens.retryTranslation(elements.sourceText.value);
  } catch (error) {
    toast(error.message ?? String(error));
  }
});
elements.copyButton.addEventListener('click', () => {
  window.linguaLens.copyText(currentState.translatedText ?? '');
  toast('译文已复制');
});
elements.overlayButton.addEventListener('click', () => {
  window.linguaLens.showOverlay();
  toast('译文已按文本位置覆盖');
});
elements.liveButton.addEventListener('click', async () => {
  try {
    const result = await window.linguaLens.toggleLiveTranslation();
    toast(result.running ? '实时翻译已启动' : '实时翻译已停止');
  } catch (error) {
    toast(error.message ?? String(error));
  }
});
elements.settingsButton.addEventListener('click', openSettings);
elements.settingsCloseButton.addEventListener('click', closeSettings);
elements.minimizeButton.addEventListener('click', () => window.linguaLens.minimizeWindow());
elements.closeButton.addEventListener('click', () => window.linguaLens.closeWindow());
elements.pinButton.addEventListener('click', () => {
  pinned = !pinned;
  window.linguaLens.setPinned(pinned);
  elements.pinButton.textContent = pinned ? '◆' : '◇';
  toast(pinned ? '窗口已置顶' : '已取消置顶');
});

document.querySelectorAll('input[name="provider"]').forEach((input) => {
  input.addEventListener('change', () => setProviderFields(input.value));
});

elements.settingsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const provider = document.querySelector('input[name="provider"]:checked').value;
  try {
    const result = await window.linguaLens.saveSettings({
      hotkey: elements.hotkeyInput.value,
      retranslateHotkey: elements.retranslateHotkeyInput.value,
      fullScreenHotkey: elements.fullScreenHotkeyInput.value,
      inputHotkey: elements.inputHotkeyInput.value,
      ocrLanguages: elements.ocrLanguagesInput.value,
      liveIntervalMs: Number(elements.liveIntervalInput.value),
      frameChangeThreshold: settings.frameChangeThreshold,
      quietCapture: elements.quietCaptureInput.checked,
      adaptiveLive: elements.adaptiveLiveInput.checked,
      captureProtection: elements.captureProtectionInput.checked,
      translationProvider: provider,
      google: settings.google,
      openai: {
        baseUrl: elements.openaiBaseUrlInput.value,
        model: elements.openaiModelInput.value,
        apiKey: elements.openaiApiKeyInput.value,
      },
      ollama: {
        baseUrl: elements.ollamaBaseUrlInput.value,
        model: elements.ollamaModelInput.value,
      },
    });
    if (!result.ok) {
      elements.settingsError.textContent = result.error;
      elements.settingsError.hidden = false;
      return;
    }
    settings = result.settings;
    closeSettings();
    updateMeta();
    toast('设置已保存');
  } catch (error) {
    elements.settingsError.textContent = error.message ?? String(error);
    elements.settingsError.hidden = false;
  }
});

elements.targetLanguageSelect.addEventListener('change', async () => {
  const sequence = ++languageChange;
  const language = elements.targetLanguageSelect.value;
  let previous = settings?.targetLanguage;
  const languageName = elements.targetLanguageSelect.selectedOptions[0]?.textContent ?? language;
  try {
    const current = await window.linguaLens.getSettings();
    if (sequence !== languageChange) return;
    previous = current.targetLanguage;
    const result = await window.linguaLens.saveSettings({ targetLanguage: language });
    if (sequence !== languageChange) return;
    if (!result.ok) {
      elements.targetLanguageSelect.value = current.targetLanguage;
      toast(result.error ?? '保存失败');
      return;
    }
    settings = result.settings;
    const source = elements.sourceText.value.trim();
    if (source) {
      toast(`目标语言：${languageName}，正在重新翻译…`);
      try {
        await window.linguaLens.retryTranslation(source);
      } catch (error) {
        if (sequence === languageChange) toast(error.message ?? String(error));
      }
    } else {
      toast(`目标语言：${languageName}`);
    }
  } catch (error) {
    if (sequence !== languageChange) return;
    if (previous) elements.targetLanguageSelect.value = previous;
    toast(error.message ?? String(error));
  }
});

window.linguaLens.onResultState(render);
window.linguaLens.getSettings().then((value) => {
  if (languageChange) return;
  settings = value;
  elements.targetLanguageSelect.value = value.targetLanguage;
  updateMeta();
});
