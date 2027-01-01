const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { compileFunction } = require('node:vm');
const { createRequire } = require('node:module');
const os = require('node:os');
const file = require.resolve('../lib/ocr-service');
const load = createRequire(file);
const png = Buffer.from('89504e470d0a1a0a0000000d494844520000000200000002', 'hex');

function fixture({ failFirst = false } = {}) {
  const log = [];
  let count = 0;
  async function createWorker(lang, _, { logger }) {
    const id = ++count;
    log.push('start ' + lang);
    await new Promise(resolve => setImmediate(resolve));
    return {
      async setParameters() { if (failFirst && id === 1) throw Error('setup failed'); },
      async recognize() {
        log.push('recognize ' + lang);
        logger({ status: lang, progress: 1 });
        return { data: { text: lang, tsv: '', confidence: 90 } };
      },
      async terminate() { log.push('stop ' + lang); },
    };
  }
  const mod = {};
  compileFunction(fs.readFileSync(file, 'utf8'), ['require', 'module'], { filename: file })(
    name => name === 'tesseract.js' ? { createWorker } : load(name), mod);
  return { service: new mod.exports.OcrService({ cachePath: os.tmpdir() }), log };
}

test('overlapping cold OCR calls reuse the worker and keep progress separate', async () => {
  const { service, log } = fixture();
  const updates = [];
  await Promise.all(['a', 'b'].map(tag => service.recognize(png, 'eng', p => updates.push(tag + p.label))));
  await service.terminate();
  assert.deepEqual(log, ['start eng', 'recognize eng', 'recognize eng', 'stop eng']);
  assert.deepEqual(updates, ['aeng', 'beng']);
});

test('switching OCR language does not terminate a worker in use or lose a worker', async () => {
  const { service, log } = fixture();
  const result = await Promise.all(['eng', 'jpn'].map(lang => service.recognize(png, lang)));
  assert.deepEqual(result.map(r => r.text), ['eng', 'jpn']);
  await service.terminate();
  assert.deepEqual(log, ['start eng', 'recognize eng', 'stop eng', 'start jpn', 'recognize jpn', 'stop jpn']);
});

test('a failed OCR setup releases the worker and the next request reinitializes', async () => {
  const { service, log } = fixture({ failFirst: true });
  await assert.rejects(service.recognize(png, 'eng'), /setup failed/);
  await service.recognize(png, 'eng');
  await service.terminate();
  assert.deepEqual(log, ['start eng', 'stop eng', 'start eng', 'recognize eng', 'stop eng']);
});

test('terminate during worker initialization cannot leave a worker running', async () => {
  const { service, log } = fixture();
  const pending = service.recognize(png, 'eng');
  await Promise.all([pending, service.terminate()]);
  assert.equal(log.at(-1), 'stop eng');
});
