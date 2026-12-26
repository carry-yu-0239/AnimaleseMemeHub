import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCameraKeyframes, interpolatePose, cameraPose, transformBubbleForCamera } from '../src/camera-motion.mjs';
import { photoRect } from '../src/photo-geometry.mjs';

const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-10, `expected ${expected}; received ${actual}`);
const from={zoom:100,x:20,y:80},to={zoom:180,x:80,y:20};

test('normalization clamps finite values, repairs invalid values, and copies inputs',()=>{
  const raw={from:{zoom:500,x:-25,y:NaN},to:{zoom:80,x:Infinity,y:150},easing:'unknown',bubbleFollow:'yes'};
  const keyframes=normalizeCameraKeyframes(raw,{zoom:125,photoX:30,photoY:72});
  assert.deepEqual(keyframes,{from:{zoom:200,x:0,y:72},to:{zoom:100,x:0,y:100},easing:'easeInOut',bubbleFollow:false});
  assert.equal(raw.from.zoom,500);
  const good=normalizeCameraKeyframes({from,to,easing:'linear',bubbleFollow:true});
  assert.deepEqual(good,{from,to,easing:'linear',bubbleFollow:true});
  assert.notStrictEqual(good.from,from);assert.notStrictEqual(good.to,to);
});

test('missing endpoints use a stable static crop and edited start pose',()=>{
  const base={zoom:145,photoX:22,photoY:68};
  const k=normalizeCameraKeyframes(undefined,base);
  assert.deepEqual(k.from,{zoom:145,x:22,y:68});assert.deepEqual(k.to,k.from);
  assert.notStrictEqual(k.to,k.from);
  const partial=normalizeCameraKeyframes({from:{zoom:180}},base);
  assert.deepEqual(partial.from,{zoom:180,x:22,y:68});assert.deepEqual(partial.to,partial.from);
});

test('all easing curves have exact endpoints and expected midpoints',()=>{
  for (const ease of ['linear','ease','easeInOut']) {
    assert.deepEqual(interpolatePose(from,to,-5,ease),from);
    assert.deepEqual(interpolatePose(from,to,1.5,ease),to);
  }
  assert.deepEqual(interpolatePose(from,to,.5,'linear'),{zoom:140,x:50,y:50});
  assert.deepEqual(interpolatePose(from,to,.5,'ease'),{zoom:170,x:72.5,y:27.5});
  assert.deepEqual(interpolatePose(from,to,.5,'easeInOut'),{zoom:140,x:50,y:50});
  close(interpolatePose(from,to,.25,'easeInOut').zoom,105);
  assert.deepEqual(interpolatePose(from,to,NaN,'linear'),from);
});

test('custom pose reads scene-local time and legacy modes keep base crop',()=>{
  const scene={zoom:110,photoX:15,photoY:85,cameraMotion:'custom',cameraKeyframes:{from,to,easing:'linear'}};
  assert.deepEqual(cameraPose(scene,0,5),from);
  assert.deepEqual(cameraPose(scene,2.5,5),{zoom:140,x:50,y:50});
  assert.deepEqual(cameraPose(scene,7,5),to);
  assert.deepEqual(cameraPose(scene,5,0),from);
  assert.deepEqual(cameraPose(scene,NaN,5),from);
  for (const mode of ['none','push','pan']) assert.deepEqual(cameraPose({...scene,cameraMotion:mode},2.5,5),{zoom:110,x:15,y:85});
});

test('bubble anchor and width preserve source-image coordinates across cover crops',()=>{
  const w=1200,h=675;
  const a=photoRect(w,h,800,900,{fit:'cover',zoom:100,x:20,y:80});
  const z=photoRect(w,h,800,900,{fit:'cover',zoom:175,x:65,y:15});
  const b={id:'b1',x:.3,y:.65,width:.4,rotation:15,pages:['hello']};
  const actual=transformBubbleForCamera(b,a,z,w,h);
  close((actual.x*w-z.x)/z.width,(b.x*w-a.x)/a.width);
  close((actual.y*h-z.y)/z.height,(b.y*h-a.y)/a.height);
  close(actual.width/b.width,z.width/a.width);
  assert.equal(actual.rotation,15);assert.equal(actual.id,'b1');assert.strictEqual(actual.pages,b.pages);
  assert.equal(b.x,.3);assert.equal(b.width,.4);
});

test('portrait contain mapping allows offscreen positions and restores by inverse transform',()=>{
  const w=675,h=1200;
  const a=photoRect(w,h,1600,900,{fit:'contain',zoom:100,x:50,y:50});
  const z=photoRect(w,h,1600,900,{fit:'contain',zoom:200,x:100,y:100});
  const b={x:.1,y:.1,width:.6};
  const result=transformBubbleForCamera(b,a,z,w,h);
  assert.ok(result.x<0);assert.ok(result.width>1);
  const inverse=transformBubbleForCamera(result,z,a,w,h);
  close(inverse.x,b.x);close(inverse.y,b.y);close(inverse.width,b.width);
  const invalid=transformBubbleForCamera(b,{...a,width:0},z,w,h);
  assert.deepEqual(invalid,b);
});
