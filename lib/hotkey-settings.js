const { isValidAccelerator } = require('./accelerator');

// 先释放所有待变更的组合以允许互换。注册或写盘失败时，按相同顺序恢复原绑定。
function saveWithHotkeys(nextSettings, {
  hotkeys, registeredHotkeys, registerHotkey, unregisterHotkey, reportHotkeyFailure, settingsStore,
}) {
  for (const { key, label } of hotkeys) {
    const value = nextSettings?.[key];
    if (value !== undefined && !isValidAccelerator(value)) {
      return { ok: false, error: `${label}快捷键「${value}」格式无效：需要"修饰键+按键"的组合，例如 Ctrl+Alt+J。` };
    }
  }

  const changedHotkeys = hotkeys
    .filter(({ key }) => nextSettings?.[key] !== undefined)
    .map((hotkey) => ({
      ...hotkey,
      previous: registeredHotkeys.get(hotkey.key),
      accelerator: String(nextSettings[hotkey.key]).trim(),
    }))
    .filter(({ previous, accelerator }) => previous !== accelerator);
  for (const { key } of changedHotkeys) unregisterHotkey(key);
  let saved;
  try {
    for (const hotkey of changedHotkeys) {
      if (!registerHotkey(hotkey, hotkey.accelerator)) {
        return { ok: false, error: `${hotkey.label}快捷键 ${hotkey.accelerator} 无法注册，请换一个组合。` };
      }
    }
    saved = settingsStore.save(nextSettings);
  } finally {
    if (!saved) {
      for (const { key } of changedHotkeys) unregisterHotkey(key);
      for (const hotkey of changedHotkeys) {
        if (hotkey.previous && !registerHotkey(hotkey, hotkey.previous)) {
          reportHotkeyFailure(hotkey.label, hotkey.previous);
        }
      }
    }
  }
  return { ok: true, saved, hotkeysChanged: changedHotkeys.length > 0 };
}

module.exports = { saveWithHotkeys };
