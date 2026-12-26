import test from 'node:test';
import assert from 'node:assert/strict';
import {composeSceneTimeline} from '../src/scene-timeline.mjs';
import {projectTimeline} from '../src/timeline-view.mjs';
const scenes=[{id:'a',minDuration:3},{id:'b',minDuration:1},{id:'c',minDuration:2}];
test('scenes share contiguous time, including trailing silence and an empty scene',()=>{
 const schedule=composeSceneTimeline(scenes,s=>s.id==='a'?[{clipId:'x',duration:1}]:s.id==='c'?[{clipId:'y',duration:3}]:[]);
 assert.equal(schedule.duration,7);
 assert.deepEqual(schedule.timeline.map(c=>[c.clipId,c.sceneId,c.start,c.duration]),[['x','a',0,1],['y','c',4,3]]);
 assert.deepEqual(schedule.sceneTimeline.map(c=>[c.sceneId,c.start,c.duration,c.end]),[['a',0,3,3],['b',3,1,4],['c',4,3,7]]);
 assert.deepEqual(schedule.items.map(c=>[c.id,c.duration]),[['x',1],['gap:a',2],['gap:b',1],['y',3],['gap:c',0]]);
 const projected=projectTimeline(schedule.items,{zoom:1,basePixelsPerSecond:100});
 assert.equal(projected.clips.find(c=>c.id==='y').startPx,400);
 assert.equal(projected.sizePx,700);
});
test('lengthening dialogue consumes existing silence before extending scene clock',()=>{
 const compose=d=>composeSceneTimeline(scenes,s=>s.id==='a'?[{clipId:'x',duration:d}]:[]);
 assert.equal(compose(2).sceneTimeline[1].start,3);
 assert.equal(compose(4).sceneTimeline[1].start,4);
 assert.equal(compose(0).items.find(x=>x.id==='gap:a').duration,3);
});
