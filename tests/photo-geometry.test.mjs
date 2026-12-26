import test from 'node:test';import assert from 'node:assert/strict';import {canvasDimensions,photoRect,exportDimensions} from '../src/photo-geometry.mjs';
test('original portrait and panorama preserve aspect ratio',()=>{
 assert.deepEqual(canvasDimensions('source',800,1600),[600,1200]);
 assert.deepEqual(canvasDimensions('source',4000,1000),[1200,300]);
 assert.deepEqual(canvasDimensions('16:9'),[1200,675]);
});
test('contain shows every pixel and centers within chosen frame',()=>{
 assert.deepEqual(photoRect(1000,1000,2000,1000),{x:0,y:250,width:1000,height:500});
 assert.deepEqual(photoRect(1000,1000,2000,1000,{fit:'cover'}),{x:-500,y:0,width:2000,height:1000});
});
test('panoramic export is even and bounded',()=>{
 assert.deepEqual(exportDimensions(1200,300,1080),[4096,1024]);
 assert.deepEqual(exportDimensions(600,1200,720),[720,1440]);
});
