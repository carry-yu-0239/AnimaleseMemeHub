import test from 'node:test';
import assert from 'node:assert/strict';
import {projectSoundLane,clampSoundStart} from '../src/sound-timeline.mjs';
test('overlap packing keeps absolute time and reuses freed lanes',()=>{
 const clips=[{id:'a',start:1,duration:4},{id:'b',start:2,duration:1},{id:'c',start:3,duration:3},{id:'d',start:8,duration:4}];
 const g=projectSoundLane(clips,10,120);assert.equal(g.sizePx,1200);assert.equal(g.laneCount,2);
 assert.deepEqual(g.clips.map(c=>[c.id,c.lane,c.startPx,c.sizePx]),[['a',0,120,480],['b',1,240,120],['c',1,360,360],['d',0,960,240]]);
 assert.equal(g.clips[3].trimmed,true);assert.equal(clips[3].duration,4);
});
test('visual clip outside movie is omitted while start remains bounded',()=>{
 const g=projectSoundLane([{id:'outside',start:10,duration:5},{id:'near',start:9.9,duration:3}],10,100);
 assert.deepEqual(g.clips.map(c=>c.id),['near']);assert.equal(g.clips[0].trimmed,true);
 assert.equal(clampSoundStart(-10,7),0);assert.equal(clampSoundStart(8,7),6.999);assert.equal(clampSoundStart(10.12345,15),10.123);
});
