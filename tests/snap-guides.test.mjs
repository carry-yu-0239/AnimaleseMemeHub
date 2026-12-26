import test from 'node:test';import assert from 'node:assert/strict';import {snapPosition} from '../src/snap-guides.mjs';
test('snap threshold is CSS pixels and targets centers',()=>{
 assert.deepEqual(snapPosition({x:.493,y:.31,width:600,height:400,others:[{x:.7,y:.30}]}),{x:.5,y:.30,guides:{x:.5,y:.30}});
 const r=snapPosition({x:.48,y:.26,width:600,height:400,others:[{x:.7,y:.3}]});assert.equal(r.x,.48);assert.equal(r.guides.x,null);assert.equal(r.y,.26);
});
test('modifier bypasses automatic snap',()=>assert.deepEqual(snapPosition({x:.499,y:.499,width:300,height:300,disabled:true}),{x:.499,y:.499,guides:{}}));
