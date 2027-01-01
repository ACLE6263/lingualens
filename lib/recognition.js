const { groupLinesIntoParagraphs } = require('./ocr-layout');

async function translateOcrResult(ocrResult, settings, { translateBlocks, translateText }) {
  const sourceText = String(ocrResult.text ?? '').trim();
  if (!sourceText) {
    return { sourceText: '', translatedText: '', translatedBlocks: [], provider: '', detectedSource: '' };
  }

  if (ocrResult.lines.length > 0) {
    // 行合并成段后按段翻译：句子完整、请求数大幅减少、覆盖层不再互相压盖。
    const translatedBlocks = await translateBlocks(groupLinesIntoParagraphs(ocrResult.lines, ocrResult.imageSize), settings);
    const providers = [...new Set(
      translatedBlocks.map((block) => block.provider).filter((provider) => provider && provider !== 'Original'),
    )];
    return {
      sourceText,
      translatedText: translatedBlocks.map((block) => block.translatedText).join('\n'),
      translatedBlocks,
      provider: providers.join(' + ') || '原文回退',
      detectedSource: translatedBlocks.find((block) => block.detectedSource)?.detectedSource ?? '',
    };
  }

  const translation = await translateText(sourceText, settings);
  return {
    sourceText,
    translatedText: translation.text,
    translatedBlocks: [],
    provider: translation.provider,
    detectedSource: translation.detectedSource,
  };
}

async function recognizeAndTranslate(imageBuffer, settings, { ocrService, translation, onProgress, onTranslate, isCurrent }) {
  const ocrResult = await ocrService.recognize(
    imageBuffer,
    settings.ocrLanguages,
    onProgress,
  );
  if (isCurrent && !isCurrent()) return null;
  if (ocrResult.text.trim()) onTranslate?.(ocrResult);
  return { ocrResult, ...await translateOcrResult(ocrResult, settings, translation) };
}

function resultFields(result) {
  const { sourceText, translatedText, translatedBlocks, provider, detectedSource, ocrResult } = result;
  return {
    phase: sourceText ? 'complete' : 'empty',
    sourceText, translatedText, translatedBlocks, provider, detectedSource,
    confidence: ocrResult.confidence,
    ocrLineCount: ocrResult.lines.length,
    progress: 1,
    error: null,
  };
}

module.exports = { recognizeAndTranslate, resultFields };
