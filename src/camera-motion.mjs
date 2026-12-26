// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Camera composition uses the same crop coordinates as photoRect(). The scene's
// static crop remains the editing composition; custom keyframes do not mutate it.
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const bounded = (value, fallback, min, max) => clamp(Number.isFinite(value) ? value : fallback, min, max);
const defaults = {zoom:100, x:50, y:50};
const choices = new Set(['linear','ease','easeInOut']);

function basePose(base) {
  return {
    zoom: bounded(base?.zoom, defaults.zoom, 100, 200),
    x: bounded(base?.photoX ?? base?.x, defaults.x, 0, 100),
    y: bounded(base?.photoY ?? base?.y, defaults.y, 0, 100)
  };
}
function normalizedPose(raw, fallback) {
  return {
    zoom: bounded(raw?.zoom, fallback.zoom, 100, 200),
    x: bounded(raw?.x, fallback.x, 0, 100),
    y: bounded(raw?.y, fallback.y, 0, 100)
  };
}

/**
 * The base accepts a scene ({zoom,photoX,photoY}) or a crop pose ({zoom,x,y}).
 * Missing endpoints equal the available pose, not an invented camera move.
 * Invalid values are repaired independently, and all returned objects are fresh.
 */
export function normalizeCameraKeyframes(raw, base) {
  const fallback = basePose(base);
  const from = normalizedPose(raw?.from, fallback);
  const to = normalizedPose(raw?.to, from);
  return {
    from,
    to,
    easing: choices.has(raw?.easing) ? raw.easing : 'easeInOut',
    bubbleFollow: raw?.bubbleFollow === true
  };
}

/** Interpolate crop poses from normalized 0–1 progress, preserving exact ends. */
export function interpolatePose(from, to, progress, easing = 'linear') {
  const a = normalizedPose(from, defaults), b = normalizedPose(to, a);
  const t = clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
  if (t === 0) return a;
  if (t === 1) return b;
  const p = easing === 'ease' ? 1 - (1-t)**3
    : easing === 'easeInOut' ? t < .5 ? 4*t*t*t : 1 - (-2*t+2)**3/2
    : t;
  return {
    zoom: a.zoom + (b.zoom - a.zoom)*p,
    x: a.x + (b.x - a.x)*p,
    y: a.y + (b.y - a.y)*p
  };
}

/**
 * Time is scene-local, not project-global. Existing fixed/push/pan presets keep
 * their original rendering path, so those modes return the static base crop.
 * A degenerate or missing duration evaluates the starting keyframe.
 */
export function cameraPose(scene, t, duration) {
  const base = basePose(scene);
  if (scene?.cameraMotion !== 'custom') return base;
  const keyframes = normalizeCameraKeyframes(scene.cameraKeyframes, base);
  const progress = Number.isFinite(duration) && duration > 0 && Number.isFinite(t) ? t / duration : 0;
  return interpolatePose(keyframes.from,keyframes.to,progress,keyframes.easing);
}

const validRect = r => r && [r.x,r.y,r.width,r.height].every(Number.isFinite) && r.width>0 && r.height>0;

/**
 * Transport a bubble through a camera crop change. Photo rectangles may extend
 * beyond the canvas (cover/zoom) or sit inside it (contain). Keeping the bubble
 * anchor in normalized source-image coordinates guarantees it follows the same
 * image point even if the canvas is a different aspect ratio. No clamp: anchors
 * and widths outside the canvas are meaningful when the camera moves off them.
 * Width is normalized to canvas width; uniform photo scaling changes the bubble
 * dimensions in the same proportion, while rotation, voice, text etc. survive.
 */
export function transformBubbleForCamera(b, fromRect, currentRect, canvasW, canvasH) {
  if (!b || !validRect(fromRect) || !validRect(currentRect)
    || !Number.isFinite(canvasW) || canvasW <= 0 || !Number.isFinite(canvasH) || canvasH <= 0
    || ![b.x,b.y,b.width].every(Number.isFinite)) return {...b};
  const x = (b.x*canvasW - fromRect.x) / fromRect.width;
  const y = (b.y*canvasH - fromRect.y) / fromRect.height;
  return {
    ...b,
    x: (currentRect.x + x*currentRect.width)/canvasW,
    y: (currentRect.y + y*currentRect.height)/canvasH,
    width: b.width*currentRect.width/fromRect.width
  };
}
