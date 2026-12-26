/** SPDX-License-Identifier: LicenseRef-MITNC-1.1
 * Y2K Digicam — a deterministic, photo-only digital compact camera approximation.
 * All computations operate in bounded-size sRGB space; no face detection, external
 * assets or random-per-frame effects. Cache createDigicam() by source and strength.
 */
const clamp = (x: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, x));
const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const luminance = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// A modest foreground cue, not semantic detection. Warm, bright, central areas
// tend to be the closest lit subject in a snapshot. Warm non-skin objects are
// intentionally treated the same way.
function warmSurface(r: number, g: number, b: number): number {
  return smooth(7, 34, r - b) * smooth(0, 18, r - g)
    * (1 - smooth(43, 90, Math.max(r, g, b) - Math.min(r, g, b)))
    * smooth(35, 112, luminance(r, g, b));
}

function hash32(n: number): number {
  let h = n | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Pure bounded pixel pass, useful for tests or worker-based processing later. */
export function processDigicamPixels(input: Uint8ClampedArray, width: number, height: number, strength = 1): Uint8ClampedArray {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || input.length !== width * height * 4)
    throw new RangeError('Invalid Digicam image dimensions');
  const amount = clamp(Number.isFinite(strength) ? strength : 1);
  const out = new Uint8ClampedArray(input);
  if (!amount) return out;

  const n = width * height;
  const lum = new Float32Array(n);
  let centroidX = 0, centroidY = 0, centroidWeight = 0;
  // Use a sparse set of warm, reasonably exposed central pixels to place a
  // slight subject bias. Limit movement so the flash still appears frontal.
  const sample = Math.max(1, Math.floor(Math.min(width, height) / 130));
  for (let y = 0; y < height; y++) {
    const ny = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const k = y * width + x, p = k * 4;
      const l = lum[k] = luminance(input[p], input[p + 1], input[p + 2]);
      if (x % sample || y % sample || input[p + 3] < 128) continue;
      const nx = (x + 0.5) / width;
      const dx = nx - 0.5, dy = ny - 0.48;
      const central = Math.max(0, 1 - 2 * (dx * dx + dy * dy));
      const weight = warmSurface(input[p], input[p + 1], input[p + 2]) * smooth(55, 165, l) * central;
      centroidX += nx * weight; centroidY += ny * weight; centroidWeight += weight;
    }
  }
  const estimatedX = centroidWeight > 0.5 ? centroidX / centroidWeight : 0.5;
  const estimatedY = centroidWeight > 0.5 ? centroidY / centroidWeight : 0.48;
  const cx = 0.5 + 0.48 * (clamp(estimatedX, 0.21, 0.79) - 0.5);
  const cy = 0.48 + 0.48 * (clamp(estimatedY, 0.20, 0.76) - 0.48);

  // Precalculate 8×8 block offsets. Early JPEG compression often had modest
  // block-correlated chroma errors; the effect is deliberately restrained.
  const bw = Math.ceil(width / 8), bh = Math.ceil(height / 8);
  const blocks = new Float32Array(bw * bh);
  const seed = hash32(width * 19577 + height * 11687 + 41);
  for (let i = 0; i < blocks.length; i++) blocks[i] = (hash32(seed ^ Math.imul(i + 1, 0x9e3779b9)) / 0xffffffff - 0.5) * 2;

  for (let y = 0; y < height; y++) {
    const ny = (y + 0.5) / height;
    const north = Math.max(0, y - 1) * width, south = Math.min(height - 1, y + 1) * width;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const k = row + x, p = k * 4;
      const nx = (x + 0.5) / width;
      if (!input[p + 3]) continue;
      const left = row + Math.max(0, x - 1), right = row + Math.min(width - 1, x + 1);
      const up = north + x, down = south + x;
      const l = lum[k];
      const neighbor = (lum[left] + lum[right] + lum[up] + lum[down]) * 0.25;
      const bright = smooth(30, 220, l);
      const warm = warmSurface(input[p], input[p + 1], input[p + 2]);
      const dx = (nx - cx) / 0.48, dy = (ny - cy) / 0.54;
      const center = 1 / (1 + 2.35 * (dx * dx + dy * dy));
      const near = clamp(center * (0.48 + bright * 0.39 + warm * 0.34) + warm * 0.16);
      // Bright frontal compact flash plus darker ambient exposure. The luma
      // difference introduces firm edge contrast without inventing geometry.
      const flash = near * (0.80 + 0.20 * near);
      const exposure = 0.72 + bright * 0.09 + flash * 0.81;
      const glare = flash * smooth(105, 228, l) * 19;
      const detail = clamp((l - neighbor) * (0.12 + 0.22 * flash), -14, 14);
      const edgeX = (nx - 0.5) * 2, edgeY = (ny - 0.5) * 2;
      const edge = Math.min(1.5, edgeX * edgeX + edgeY * edgeY);
      const vignette = 1 - 0.12 * smooth(0.35, 1.65, edge);
      const shadow = 1 - smooth(80, 195, l);
      const warmHighlight = smooth(145, 244, l) * (0.35 + 0.65 * flash);
      const noisy = 1 - clamp((l * exposure + glare) / 255);
      const seedPixel = hash32(seed ^ Math.imul(k + 3, 0x9e3779b1));
      const grain = ((seedPixel & 1023) / 511.5 - 1) * (1.4 + noisy * noisy * 9.0);
      const chromaA = (((seedPixel >>> 10) & 1023) / 511.5 - 1) * (1.0 + noisy * 3.9);
      const chromaB = (((seedPixel >>> 20) & 1023) / 511.5 - 1) * (1.0 + noisy * 3.7);
      const block = blocks[(y >> 3) * bw + (x >> 3)] * (0.6 + noisy * 0.9);
      const quant = 1.3 + noisy * 0.9;
      // A fraction of a pixel of radial colour fringing toward image edges.
      // Opposing R/B directions; G, which carries most luminance, stays put.
      const shift = 0.18 * smooth(0.36, 1.6, edge);
      const outward = Math.abs(edgeX) > Math.abs(edgeY) ? (edgeX < 0 ? left : right) : (edgeY < 0 ? up : down);
      const inward = Math.abs(edgeX) > Math.abs(edgeY) ? (edgeX < 0 ? right : left) : (edgeY < 0 ? down : up);
      for (let c = 0; c < 3; c++) {
        const orig = input[p + c];
        // Slight pixel softness from the in-camera downsample; preserve detail
        // by sharpening luminance more strongly along high-contrast edges.
        const avg = (input[left * 4 + c] + input[right * 4 + c] + input[up * 4 + c] + input[down * 4 + c]) * 0.25;
        let v = orig * 0.82 + avg * 0.18;
        if (c === 0) v = v * (1 - shift) + input[outward * 4] * shift;
        if (c === 2) v = v * (1 - shift) + input[inward * 4 + 2] * shift;
        v = (v * exposure + glare + detail) * vignette;
        // Imperfect auto white balance: cyan/green shadows, warm built-in flash.
        if (c === 0) v += 5.5 * warmHighlight - 3.4 * shadow + chromaA;
        else if (c === 1) v += 3.4 * shadow + 1.7 * warmHighlight - chromaA * 0.25 - chromaB * 0.2 + block * 0.5;
        else v += 2.1 * shadow - 7.8 * warmHighlight + chromaB - block * 0.65;
        v += grain + block * 0.35;
        v = Math.round(v / quant) * quant;
        out[p + c] = orig + (clamp(v, 0, 255) - orig) * amount;
      }
    }
  }
  return out;
}

/**
 * Converts a source to compact camera pixels once. The long side is capped at
 * 800 px, keeping processing bounded and creating low-resolution CCD softness.
 * Do not run this every animation frame; draw the cached canvas normally.
 */
export function createDigicam(source: CanvasImageSource, strength = 1): HTMLCanvasElement {
  const s = source as CanvasImageSource & {
    naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number;
    displayWidth?: number; displayHeight?: number; width?: number; height?: number;
  };
  const sw = Number(s.naturalWidth || s.videoWidth || s.displayWidth || s.width);
  const sh = Number(s.naturalHeight || s.videoHeight || s.displayHeight || s.height);
  if (!(sw > 0 && sh > 0)) throw new RangeError('Digicam source has no dimensions');
  const amount = clamp(Number.isFinite(strength) ? strength : 1);
  const maxSize = amount ? 800 : Math.max(sw, sh);
  const scale = Math.min(1, maxSize / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (amount) {
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    image.data.set(processDigicamPixels(image.data, canvas.width, canvas.height, amount));
    ctx.putImageData(image, 0, 0);
  }
  return canvas;
}

// Classic date-stamp numerals, drawn rather than relying on an OS font. Each
// glyph is a set of filled beveled seven-segment polygons.
const SEGMENTS: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg',
  '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
};
const SEG_POS: Record<string, [number, number, boolean]> = {
  a:[1,0,false], b:[5,1,true], c:[5,6,true], d:[1,10,false],
  e:[0,6,true], f:[0,1,true], g:[1,5,false],
};
function segment(ctx: CanvasRenderingContext2D, x: number, y: number, vertical: boolean): void {
  ctx.beginPath();
  if (vertical) {
    ctx.moveTo(x + .6, y); ctx.lineTo(x + 1.2, y + .6); ctx.lineTo(x + 1.2, y + 3.9);
    ctx.lineTo(x + .6, y + 4.5); ctx.lineTo(x, y + 3.9); ctx.lineTo(x, y + .6);
  } else {
    ctx.moveTo(x, y + .6); ctx.lineTo(x + .6, y); ctx.lineTo(x + 3.9, y);
    ctx.lineTo(x + 4.5, y + .6); ctx.lineTo(x + 3.9, y + 1.2); ctx.lineTo(x + .6, y + 1.2);
  }
  ctx.closePath(); ctx.fill();
}

/** Draw optional orange date stamp in the lower right of the output frame. */
export function drawDigicamDate(ctx: CanvasRenderingContext2D, width: number, height: number, date: string, strength = 1): void {
  if (typeof date !== 'string') return;
  const str = date.trim().replace(/[^0-9\-:/' .]/g, '').slice(0, 20);
  const opacity = clamp(Number.isFinite(strength) ? strength : 1);
  if (!str || !opacity || width <= 0 || height <= 0) return;
  const span = Array.from(str).reduce((sum, ch) => sum + (SEGMENTS[ch] ? 8 : ch === ' ' ? 4 : 3.5), 0);
  const margin = Math.max(3, Math.min(width, height) * 0.032);
  const scale = Math.min(Math.max(0.85, Math.min(width, height) * 0.027 / 11.2), (width - margin * 2) / span);
  if (!(scale > 0)) return;
  ctx.save();
  ctx.translate(width - margin - span * scale, height - margin - 12 * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ff9b2d';
  ctx.shadowColor = 'rgba(98,38,0,0.55)';
  ctx.shadowBlur = Math.max(0.6, scale * 0.75);
  ctx.shadowOffsetY = Math.max(0.5, scale * 0.45);
  ctx.globalAlpha *= opacity * 0.96;
  let x = 0;
  for (const char of str) {
    if (SEGMENTS[char]) {
      for (const item of SEGMENTS[char]) {
        const [sx, sy, vertical] = SEG_POS[item];
        segment(ctx, x + sx, sy, vertical);
      }
      x += 8;
    } else {
      if (char === '-') ctx.fillRect(x, 5, 2.8, 1.1);
      else if (char === ':') { ctx.fillRect(x + 0.9, 3.2, 1.1, 1.1); ctx.fillRect(x + 0.9, 7.6, 1.1, 1.1); }
      else if (char === '.') ctx.fillRect(x + 0.8, 10, 1.2, 1.2);
      else if (char === "'") ctx.fillRect(x + 0.8, 0, 1.1, 3.1);
      else if (char === '/') {
        ctx.beginPath(); ctx.moveTo(x + 0.1, 10.8); ctx.lineTo(x + 1, 10.8);
        ctx.lineTo(x + 3.1, 0.4); ctx.lineTo(x + 2.2, 0.4); ctx.closePath(); ctx.fill();
      }
      x += char === ' ' ? 4 : 3.5;
    }
  }
  ctx.restore();
}
