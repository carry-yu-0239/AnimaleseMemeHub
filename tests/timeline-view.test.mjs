import test from 'node:test';import assert from 'node:assert/strict';import {formatTime,clipMetrics,speechMarks} from '../src/timeline-view.mjs';
test('ruler formats time without rolling minutes prematurely',()=>{assert.equal(formatTime(5.28,true),'00:05.2');assert.equal(formatTime(61.01,true),'01:01.0')});
test('timeline marks correspond to scheduled marks and hold split',()=>{let c={duration:2,lead:.2,speech:1,plan:{schedule:{events:[{type:'mark',time:.1},{type:'sound',time:.2},{type:'mark',time:.8}]}}};assert.deepEqual(speechMarks(c).map(x=>Math.round(x)),[15,50]);assert.equal(clipMetrics(c).speechPercent,60);assert.ok(clipMetrics(c,160).width>clipMetrics(c,100).width)});

import { projectTimeline, timeToPixel, pixelToTime } from '../src/timeline-view.mjs';
const fixture = () => [
  { id:'a1', speaker:'A', duration:.22 },
  { id:'b1', speaker:'B', duration:25.5 },
  { id:'a2', speaker:'A', duration:.35 }
];
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' ≠ ' + expected);

test('cross-role sequence, cumulative time and contiguous pixel boundaries', () => {
  const clips = fixture();
  const p = projectTimeline(clips, { viewportSize: 700 });
  assert.deepEqual(p.clips.map(c => c.id), ['a1','b1','a2']);
  near(p.duration, 26.07);
  near(p.clips[1].start, .22);
  near(p.clips[2].start, 25.72);
  near(p.clips[2].end, p.duration);
  near(p.clips[2].endPx, p.sizePx);
  p.clips.forEach((c,i) => {
    near(c.sizePx, clips[i].duration * p.pixelsPerSecond);
    if (i) assert.equal(c.startPx, p.clips[i-1].endPx);
  });
  // No minimum per-clip width or maximum long-clip width.
  assert.ok(p.clips[0].sizePx < 140);
  assert.ok(p.clips[1].sizePx > 560);
});

test('fit, zoom and minimum pixel density apply equally on either axis', () => {
  const clips = [{duration:2}, {duration:3}];
  const horizontal = projectTimeline(clips, { viewportSize:700 });
  near(horizontal.pixelsPerSecond, 140);
  near(horizontal.sizePx, 700);
  const vertical = projectTimeline(clips, { viewportSize:280, zoom:.6 });
  near(vertical.pixelsPerSecond, 60);
  near(vertical.sizePx, 300);
  const zoomed = projectTimeline(clips, { viewportSize:700, zoom:2.2 });
  near(zoomed.sizePx, 1540);
  for (let i = 0; i < clips.length; i++) near(zoomed.clips[i].sizePx, horizontal.clips[i].sizePx * 2.2);
});

test('short sequence and custom density options stay within fit cap', () => {
  const p = projectTimeline([{ duration:.25 }], { viewportSize:1200, basePixelsPerSecond:40, minPixelsPerSecond:30, maxFitPixelsPerSecond:80 });
  near(p.pixelsPerSecond, 80);
  near(p.sizePx, 20);
});

test('time and pixel conversion is invertible at all ordinary zoom levels', () => {
  for (const zoom of [.6,1,1.6,2.2]) {
    const p = projectTimeline(fixture(), { viewportSize:1200, zoom });
    const t = 17.31;
    near(pixelToTime(timeToPixel(t,p.pixelsPerSecond),p.pixelsPerSecond),t);
    p.clips.forEach(c => near(pixelToTime(c.startPx, p.pixelsPerSecond), c.start));
  }
});

test('adaptive ruler shares scale, spaces labels and never extends beyond the timeline', () => {
  for (const zoom of [.6,1,1.6,2.2]) {
    const p = projectTimeline(fixture(), { viewportSize:800, zoom });
    assert.equal(p.ticks[0].time,0);
    for (let i=0; i<p.ticks.length; i++) {
      const t=p.ticks[i];
      near(t.px,t.time*p.pixelsPerSecond);
      assert.ok(t.px<=p.sizePx+1e-9);
      if(i) assert.ok(t.time>p.ticks[i-1].time);
      assert.equal(Boolean(t.label),t.major);
    }
    const major=p.ticks.filter(t=>t.major);
    for(let i=1;i<major.length;i++) assert.ok(major[i].px-major[i-1].px>=72-1e-9);
  }
  const dense=projectTimeline([{duration: 2.15}], { viewportSize:1200, zoom:2.2 });
  assert.ok(dense.ticks.some(t=>t.major && t.label.includes('.')));
});

test('empty and zero duration sequences produce finite nonnegative geometry', () => {
  let p=projectTimeline([], { viewportSize:0, zoom:0 });
  assert.equal(p.duration,0);
  assert.equal(p.sizePx,0);
  assert.equal(p.ticks[0].time,0);
  p=projectTimeline([{duration:0},{duration:-1},{duration:NaN}]);
  assert.equal(p.duration,0);
  assert.ok(p.clips.every(c=>c.startPx===0&&c.endPx===0&&c.sizePx===0));
});

test('long sessions have bounded ruler tick count',()=>{
  const p=projectTimeline([{duration:36000}], {viewportSize:480,zoom:2.2});
  assert.ok(p.ticks.length<=2001);
  assert.ok(p.sizePx>1000000);
});
