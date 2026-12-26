// SPDX-License-Identifier: LicenseRef-MITNC-1.1

export function formatTime(seconds, decimal = false) {
  const t = Math.max(0, Number(seconds) || 0), units = Math.floor(t * (decimal ? 10 : 1));
  const whole = decimal ? Math.floor(units / 10) : units;
  const base = String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
  return decimal ? base + '.' + units % 10 : base;
}

/** Timeline visualizes scheduled speech events, not fabricated amplitude. */
export function speechMarks(clip) {
  const d = Math.max(.001, clip.duration);
  const events = clip.plan?.schedule?.events || [];
  const times = events.filter(e => e.type === 'mark' && Number.isFinite(e.time))
    .map(e => Math.max(0, Math.min(100, (clip.lead + e.time) / d * 100)));
  if (times.length <= 96) return times;
  const stride = Math.ceil(times.length / 96);
  return times.filter((_, index) => index % stride === 0 || index === times.length - 1);
}

const nonnegative = value => Number.isFinite(value) && value > 0 ? value : 0;
const positive = (value, fallback) => Number.isFinite(value) && value > 0 ? value : fallback;

export const timeToPixel = (time, pixelsPerSecond) => time * pixelsPerSecond;
export const pixelToTime = (pixel, pixelsPerSecond) => pixel / pixelsPerSecond;

// A 1-2-5 ruler, with major labels spaced for comfortable reading. Major
// values are exact multiples, so labels never accumulate float errors.
function niceStep(minimum) {
  const scale = 10 ** Math.floor(Math.log10(minimum));
  for (const n of [1, 2, 5, 10]) if (minimum <= n * scale) return n * scale;
  return 10 * scale;
}

function formatTick(seconds, step) {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)));
  const t = Math.round(seconds * 10 ** decimals) / 10 ** decimals;
  const whole = Math.floor(t);
  const clock = String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
  return decimals ? clock + (t - whole).toFixed(decimals).slice(1) : clock;
}

function rulerTicks(duration, scale) {
  if (!duration) return [{ time: 0, px: 0, major: true, label: '00:00' }];
  const majorStep = niceStep(Math.max(72 / scale, duration / 500));
  const minorStep = majorStep / (majorStep * scale >= 144 ? 4 : 2);
  const subdivisions = Math.round(majorStep / minorStep);
  const ticks = [];
  const count = Math.floor(duration / minorStep + 1e-9);
  for (let i = 0; i <= count; i++) {
    const time = Math.min(duration, i * minorStep);
    const major = i % subdivisions === 0;
    ticks.push({ time, px: timeToPixel(time, scale), major, label: major ? formatTick(time, majorStep) : '' });
  }
  return ticks;
}

/**
 * One-dimensional projection shared by horizontal / vertical lanes.
 * viewportSize is the available length (excluding toolbars / cross-axis).
 * Fit a short sequence; scroll a longer sequence instead of compressing
 * each clip independently. The density never drops below the minimum.
 * No rounding or per-clip width adjustments: all positions derive from the
 * same cumulative timeline clock, including playhead and drag targets.
 */
export function projectTimeline(clips, {
  viewportSize = 0, zoom = 1, minPixelsPerSecond = 60,
  basePixelsPerSecond = 100, maxFitPixelsPerSecond = 180
} = {}) {
  const minimum = positive(minPixelsPerSecond, 60);
  const maximum = Math.max(minimum, positive(maxFitPixelsPerSecond, 180));
  const base = Math.min(maximum, Math.max(minimum, positive(basePixelsPerSecond, 100)));
  const factor = Math.max(.1, Math.min(8, positive(zoom, 1)));
  let duration = 0;
  const timeline = clips.map(clip => {
    const start = duration;
    duration += nonnegative(clip.duration);
    return { ...clip, start, end: duration };
  });
  const fit = viewportSize > 0 && duration
    ? Math.min(maximum, Math.max(base, nonnegative(viewportSize) / duration)) : base;
  const pixelsPerSecond = Math.max(minimum, fit * factor);
  const projected = timeline.map(clip => {
    const startPx = timeToPixel(clip.start, pixelsPerSecond);
    const endPx = timeToPixel(clip.end, pixelsPerSecond);
    return { ...clip, startPx, endPx, sizePx: endPx - startPx };
  });
  return {
    clips: projected, duration, pixelsPerSecond, sizePx: timeToPixel(duration, pixelsPerSecond),
    ticks: rulerTicks(duration, pixelsPerSecond)
  };
}

/** The visual speech / hold split is independent of viewport geometry. */
export function clipMetrics(clip, zoom = 100) {
  const factor = Math.max(.6, Math.min(2.2, zoom / 100));
  const sizePx = timeToPixel(nonnegative(clip.duration), 100 * factor);
  return {
    width: sizePx, height: sizePx,
    speechPercent: Math.max(0, Math.min(100, (clip.lead + clip.speech) / Math.max(.001, clip.duration) * 100))
  };
}
