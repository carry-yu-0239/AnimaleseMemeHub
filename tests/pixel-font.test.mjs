import test from 'node:test';
import assert from 'node:assert/strict';

test('pixel font is lazy, concurrent loads share a promise, failure retries', async () => {
  let constructed = 0;
  let started = 0;
  let added = 0;
  let fail = true;
  const family = 'Fusion Pixel 12px';
  globalThis.document = {
    baseURI: 'https://example.test/AnimaleseMemeHub/',
    fonts: { add(font) { assert.equal(font.name, family); added++; } },
  };
  globalThis.FontFace = class {
    constructor(name, source, descriptors) {
      this.name = name;
      constructed++;
      assert.equal(name, family);
      assert.equal(source, 'url("https://example.test/AnimaleseMemeHub/fonts/fusion-pixel.woff2") format("woff2")');
      assert.equal(descriptors.weight, '400');
    }
    async load() {
      started++;
      if (fail) throw new Error('offline');
      return this;
    }
  };

  try {
    const { PIXEL_FONT, isPixelFontReady, loadPixelFont } = await import('../src/font.ts');
    assert.equal(PIXEL_FONT, family);
    assert.equal(isPixelFontReady(), false);
    assert.equal(constructed, 0);
    const first = loadPixelFont();
    const second = loadPixelFont();
    assert.strictEqual(first, second);
    await assert.rejects(first, /offline/);
    assert.equal(constructed, 1);
    assert.equal(added, 0);
    fail = false;
    const retry = loadPixelFont();
    assert.strictEqual(retry, loadPixelFont());
    await retry;
    assert.equal(isPixelFontReady(), true);
    await loadPixelFont();
    assert.equal(constructed, 2);
    assert.equal(started, 2);
    assert.equal(added, 1);
  } finally {
    delete globalThis.document;
    delete globalThis.FontFace;
  }
});
