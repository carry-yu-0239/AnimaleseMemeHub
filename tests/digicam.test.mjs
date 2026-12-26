import test from 'node:test';
import assert from 'node:assert/strict';
import {processDigicamPixels} from '../src/digicam.ts';
const fixture=(w,h,r,g,b)=>{const pix=new Uint8ClampedArray(w*h*4); for(let i=0;i<pix.length;i+=4){pix[i]=r;pix[i+1]=g;pix[i+2]=b;pix[i+3]=255}return pix;};
const at=(pix,w,x,y)=>Array.from(pix.subarray((y*w+x)*4,(y*w+x)*4+4));
const luminance=([r,g,b])=>r*.2126+g*.7152+b*.0722;

test('digicam pixels are deterministic, non-mutating, and preserve alpha',()=>{
  const input=fixture(96,64,170,145,128); input[3]=0;
  const original=input.slice();
  const a=processDigicamPixels(input,96,64); const b=processDigicamPixels(input,96,64);
  assert.deepEqual(a,b); assert.deepEqual(input,original);
  assert.equal(a[3],0); assert.equal(a[7],255);
  assert.notDeepEqual(a,input);
});

test('flash boosts frontal bright warm areas with darker rapidly falling edges',()=>{
  const pix=fixture(160,160,164,132,108); const res=processDigicamPixels(pix,160,160);
  const middle=luminance(at(res,160,80,80)); const edge=luminance(at(res,160,4,4));
  assert.ok(middle>200, `frontal flash luminance ${middle}`);
  assert.ok(edge<155, `edge ambient luminance ${edge}`);
  assert.ok(middle-edge>60, `falloff ${middle-edge}`);
});

test('fine noise is stronger in dark regions than bright ones',()=>{
  const w=128,h=128;
  function variation(pix){ const out=processDigicamPixels(pix,w,h); let diffs=[]; for(let y=24;y<104;y++){for(let x=24;x<103;x++) diffs.push(luminance(at(out,w,x,y))-luminance(at(out,w,x+1,y)));} return Math.sqrt(diffs.reduce((s,v)=>s+v*v,0)/diffs.length); }
  const dark=variation(fixture(w,h,40,39,38)),bright=variation(fixture(w,h,205,204,202));
  assert.ok(dark>bright*1.5,`dark ${dark}, bright ${bright}`);
});

test('strength zero bypasses all pixel changes and invalid sizes are rejected',()=>{
  const pix=fixture(16,16,40,90,130);
  assert.deepEqual(processDigicamPixels(pix,16,16,0),pix);
  assert.throws(()=>processDigicamPixels(pix,13,16),RangeError);
});
