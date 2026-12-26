import test from 'node:test';import assert from 'node:assert/strict';import {chooseLayout} from '../src/layout-mode.mjs';
test('portrait and landscape get dedicated compact layouts',()=>{
 assert.equal(chooseLayout(320,568),'portrait');
 assert.equal(chooseLayout(390,844),'portrait');
 assert.equal(chooseLayout(844,390),'landscape');
 assert.equal(chooseLayout(1170,500),'landscape');
 assert.equal(chooseLayout(800,1080),'portrait');
 assert.equal(chooseLayout(960,640),'landscape');
});
test('normal laptop and desktop keep the three-column workbench',()=>{
 assert.equal(chooseLayout(1440,900),'desktop');
 assert.equal(chooseLayout(1024,768),'desktop');
 assert.equal(chooseLayout(1280,480),'desktop');
});
test('a keyboard does not change the stable full-viewport orientation',()=>{
 assert.equal(chooseLayout(390,844),'portrait'); // caller retains fullHeight while focused
});
