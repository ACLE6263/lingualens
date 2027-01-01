// Keep the caption out of the sampled pixels so the compositor need not hide it.
function captionBounds(region, display) {
  const width = Math.min(display.width, Math.max(360, Math.round(region.width)));
  const height = 96;
  const x = Math.max(display.x, Math.min(display.x + display.width - width,
    Math.round(region.x + (region.width - width) / 2)));
  const below = Math.ceil(region.y + region.height) + 6;
  const above = Math.floor(region.y) - height - 6;
  if (below + height <= display.y + display.height) return { x, y: below, width, height };
  if (above >= display.y) return { x, y: above, width, height };
  return null; // A very tall selection must use the normal overlay.
}

// Compare high-contrast strokes, including saturated colors. Soft lighting shifts and
// scrolling low-contrast scenery should not trigger OCR on every subtitle sample.
function strokesChanged(previous, next) {
  if (!previous || previous.width !== next.width || previous.height !== next.height) return true;
  const { width, height, data } = next;
  if (width < 4 || height < 4) return true;
  const before = previous.data;
  let changes = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const right = x + 2 < width ? i + 8 : i;
      const down = y + 2 < height ? i + width * 8 : i;
      if (strokeChanged(before, data, i, right, down) && ++changes >= 4) return true;
    }
  }
  return false;
}

// Two thresholds prevent antialiasing near the cutoff from looking like new strokes.
function edgeChanged(a, b) {
  return (a > 34 && b < 16) || (b > 34 && a < 16)
    || (a < -34 && b > -16) || (b < -34 && a > -16);
}

function strokeChanged(a, b, i, right, down) {
  for (let c = 0; c < 3; c++) {
    const av = a[i + c];
    const bv = b[i + c];
    if (edgeChanged(av - a[right + c], bv - b[right + c])
      || edgeChanged(av - a[down + c], bv - b[down + c])) return true;
  }
  return false;
}

module.exports = { captionBounds, strokesChanged };
