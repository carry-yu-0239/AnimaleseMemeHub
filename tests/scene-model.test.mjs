// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeClipOrder,orderedPages} from '../src/clip-order.mjs';
import {normalizeSceneProject,bindActiveScene,activeScene,assetFor,setScenePhoto,
  addScene,duplicateScene,removeScene,moveScene,moveDialogue,splitScene} from '../src/scene-model.mjs';

const gen = () => {let n=0;return ()=> 'id-'+(++n)};
const picture = 'data:image/png;base64,AAAA';
const picture2 = 'data:image/jpeg;base64,BBBB';
const legacy = () => ({version:1,title:'测试',ratio:'source',photo:picture,photoFit:'cover',
  filter:'warm',anim:true,mode:'dialogue',loop:false,zoom:111,cameraMotion:'pan',
  bubbles:[{id:'a',speaker:'A',hz:400,pages:['one','three'],pageIds:['a1','a2']},
    {id:'b',speaker:'B',hz:500,pages:['two'],pageIds:['b1']}],
  clipOrder:['a1','b1','a2'],clipHolds:{b1:1.5}});
function normalizeLegacy(raw){
  if(!Array.isArray(raw.bubbles)||!raw.bubbles.length)throw Error('invalid');
  const p={...raw,bubbles:raw.bubbles.map(b=>({...b,pages:b.pages.length?b.pages:['']}))};
  normalizeClipOrder(p,gen());
  return p;
}
function setup(){const makeId=gen();return {makeId,p:normalizeSceneProject(legacy(),makeId,normalizeLegacy)}}
const text = scene=>orderedPages(scene).map(p=>p.text);
const serialized = p=>JSON.parse(JSON.stringify(p));

test('v1 migration retains custom clip order, fields, data, and exposes nonenumerable scene proxies',()=>{
  const {p}=setup();
  assert.equal(p.version,2);
  assert.deepEqual(text(activeScene(p)),['one','two','three']);
  assert.equal(p.photo,picture);assert.equal(p.zoom,111);assert.equal(p.cameraMotion,'pan');
  assert.equal(p.scenes.length,1);assert.equal(Object.keys(p.assets).length,1);
  assert.equal(p.clipHolds.b1,1.5);p.filter='mono';assert.equal(activeScene(p).filter,'mono');
  const json=JSON.stringify(p);
  assert.equal(json.split(picture).length-1,1);
  assert.equal(Object.hasOwn(serialized(p),'bubbles'),false);
  assert.equal(Object.hasOwn(serialized(p),'photo'),false);
  const restored=normalizeSceneProject(serialized(p),gen(),normalizeLegacy);
  assert.deepEqual(serialized(restored),serialized(p));
});

test('asset references deduplicate, dimensions update, ratio is global, and removal does not remove shared media',()=>{
  const {p,makeId}=setup(); const original=activeScene(p);
  const next=addScene(p,makeId,{photoData:picture,width:600,height:400});
  assert.equal(assetFor(p,next.id),assetFor(p,original.id));
  assert.equal(assetFor(p,next.id).width,600); assert.equal(p.ratio,'source');
  p.photo=picture2; assert.equal(assetFor(p).data,picture2);
  assert.equal(Object.keys(p.assets).length,2);
  setScenePhoto(p,next.id,picture,600,400,makeId);
  assert.equal(Object.keys(p.assets).length,1);
  assert.equal(removeScene(p,original.id),true);
  assert.equal(p.photo,picture);
  assert.equal(removeScene(p,next.id),false);
});

test('global identifier repairs preserve valid per-scene order and hold mappings, reserve imported IDs',()=>{
  const {p}=setup(); const raw=serialized(p);
  const clone=structuredClone(raw.scenes[0]);
  clone.name='copy'; raw.scenes.push(clone); raw.assets.other={data:picture,width:640,height:480};
  clone.assetId='other'; const next=normalizeSceneProject(raw,()=> 'id-1',normalizeLegacy);
  const [first,second]=next.scenes;
  assert.deepEqual(text(first),['one','two','three']);assert.deepEqual(text(second),text(first));
  assert.equal(Object.keys(next.assets).length,1);
  assert.equal(second.assetId,first.assetId);
  assert.equal(second.clipHolds[second.clipOrder[1]],1.5);
  const ids=[...Object.keys(next.assets),...next.scenes.flatMap(s=>[s.id,...s.bubbles.map(b=>b.id),...s.clipOrder])];
  assert.equal(ids.length,new Set(ids).size);
  assert.equal(first.bubbles[0].roleId,second.bubbles[0].roleId);
});

test('duplicate uses independent scene/bubble/clip IDs and independent state, while sharing assets and roles',()=>{
  const {p,makeId}=setup(); const first=activeScene(p);
  const second=duplicateScene(p,first.id,makeId);
  assert.equal(p.activeSceneId,second.id);
  assert.deepEqual(text(second),text(first)); assert.equal(second.assetId,first.assetId);
  assert.notEqual(second.bubbles[0].id,first.bubbles[0].id);
  assert.equal(second.bubbles[0].roleId,first.bubbles[0].roleId);
  assert.ok(second.clipOrder.every(id=>!first.clipOrder.includes(id)));
  assert.equal(second.clipHolds[second.clipOrder[1]],1.5);
  second.bubbles[0].pages[0]='edited'; assert.equal(first.bubbles[0].pages[0],'one');
  assert.equal(moveScene(p,second.id,first.id),true);
  assert.equal(moveScene(p,second.id,first.id),false);
  assert.equal(removeScene(p,second.id),true);assert.equal(p.activeSceneId,first.id);
});

test('cross-scene dialogue moves preserve identity, order, voice, hold and source placeholder',()=>{
  const {p,makeId}=setup();const first=activeScene(p);
  const next=addScene(p,makeId,{templateBubble:first.bubbles[0]});
  assert.equal(moveDialogue(p,first.id,'b1',next.id,makeId),true);
  assert.deepEqual(text(first),['one','three']);
  assert.deepEqual(text(next),['','two']);
  assert.equal(next.clipHolds.b1,1.5);
  assert.equal(orderedPages(next).at(-1).bubble.hz,500);
  assert.equal(moveDialogue(p,first.id,'a1',next.id,makeId,'b1'),true);
  assert.equal(moveDialogue(p,first.id,'a2',next.id,makeId,'a1'),true);
  assert.deepEqual(text(first),['']);assert.equal(first.clipOrder.length,1);
  assert.ok(!['a1','a2','b1'].includes(first.clipOrder[0]));
  assert.deepEqual(text(next),['','two','one','three']);
  assert.equal(moveDialogue(p,first.id,'a1',next.id,makeId),false);
});

test('split follows interleaved timeline boundary rather than grouped bubble order',()=>{
  const {p,makeId}=setup(),first=activeScene(p);
  first.transition='fade';
  const second=splitScene(p,first.id,'a1',makeId);
  assert.deepEqual(text(first),['one']);
  assert.deepEqual(text(second),['two','three']);
  assert.deepEqual(second.clipOrder,['b1','a2']);
  assert.equal(second.clipHolds.b1,1.5);
  assert.equal(first.transition,'cut');assert.equal(second.transition,'fade');
  assert.equal(second.assetId,first.assetId);
  assert.equal(second.bubbles[0].roleId,first.bubbles[0].roleId);
  assert.equal(second.bubbles[0].hz,first.bubbles[0].hz);
  assert.equal(splitScene(p,second.id,'a2',makeId),null);
  const restored=normalizeSceneProject(serialized(p),gen(),normalizeLegacy);
  assert.deepEqual(serialized(restored),serialized(p));
});

test('invalid project or reference changes cannot remove final scene or silently replace media',()=>{
  assert.throws(()=>normalizeSceneProject({version:2,scenes:[]},gen(),normalizeLegacy));
  assert.throws(()=>normalizeSceneProject({version:3},gen(),normalizeLegacy));
  const {p,makeId}=setup(),scene=activeScene(p);
  const before=serialized(p);
  assert.equal(setScenePhoto(p,scene.id,'not image',0,0,makeId),null);
  assert.equal(removeScene(p,scene.id),false);
  assert.equal(moveDialogue(p,scene.id,'unknown',scene.id,makeId),false);
  assert.deepEqual(serialized(p),before);
  assert.equal(bindActiveScene(p),p);
});

test('same role with edited voice becomes distinct target role without changing audio parameters',()=>{
  const {p,makeId}=setup(),src=activeScene(p);
  const target=addScene(p,makeId,{templateBubble:src.bubbles[0]});
  target.bubbles[0].hz=600;
  const oldRole=src.bubbles[0].roleId;
  assert.equal(moveDialogue(p,src.id,'a1',target.id,makeId),true);
  assert.equal(target.bubbles[0].roleId,oldRole);
  assert.notEqual(target.bubbles[1].roleId,oldRole);
  assert.equal(target.bubbles[1].hz,400);
  assert.equal(target.bubbles[0].hz,600);
  const restored=normalizeSceneProject(serialized(p),gen(),normalizeLegacy);
  assert.deepEqual(serialized(restored),serialized(p));
});
