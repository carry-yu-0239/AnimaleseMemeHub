// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSoundtrack,addSound,updateSound,duplicateSound,removeSound,soundAsset,audibleSoundClips,MAX_SOUND_DATA_BYTES} from '../src/sound-project.mjs';
import {normalizeSceneProject,addScene,duplicateScene,splitScene,moveScene} from '../src/scene-model.mjs';
import {applyScript,extractScript} from '../src/script-model.mjs';
import {normalizeClipOrder} from '../src/clip-order.mjs';

const gen=()=>{let n=0;return ()=>'n'+(++n)};
const uri='data:audio/wav;base64,AAAA', uri2='data:audio/mpeg;base64,BBBB';
const sound=(data=uri,name='audio.wav',duration=10)=>({data,name,duration});
const clip=(id='c',assetId='a',overrides={})=>({id,assetId,start:1,offset:2,duration:3,gain:1,fadeIn:.5,fadeOut:.5,...overrides});
const base=()=>({assets:{photo:{}},scenes:[{id:'s',bubbles:[{id:'b',roleId:'r',pageIds:['p']}]}]});
const fixture=()=>normalizeSoundtrack(base(),{},gen());

test('valid soundtrack import deduplicates identical data and repairs globally colliding IDs',()=>{
 const project=base();
 normalizeSoundtrack(project,{soundAssets:{photo:sound(),a:sound()},soundClips:[clip('p','photo'),clip('p','a')]},()=> 'p');
 assert.equal(Object.keys(project.soundAssets).length,1);
 assert.equal(project.soundClips[0].assetId,project.soundClips[1].assetId);
 assert.notEqual(project.soundClips[0].assetId,'photo');
 assert.notEqual(project.soundClips[0].id,'p');
 assert.notEqual(project.soundClips[0].id,project.soundClips[1].id);
 assert.equal(soundAsset(project,project.soundClips[0].assetId).data,uri);
});

test('invalid references and malformed imported values do not mutate project',()=>{
 const project=fixture(),before=JSON.stringify(project);
 for(const input of [
  {soundAssets:{a:sound()},soundClips:[clip('c','missing')]},
  {soundAssets:{a:sound('data:text/plain;base64,AAAA')}},
  {soundAssets:{a:sound('data:audio/wav;base64,!')}},
  {soundAssets:{a:sound()},soundClips:[clip('c','a',{duration:9})]},
  {soundAssets:{a:sound()},soundClips:[clip('c','a',{fadeOut:2})]},
  {soundAssets:{a:sound()},soundClips:[clip('c','a',{start:181})]},
  {soundAssets:{a:sound()},soundClips:[clip('c','a',{gain:1.6})]},
  {soundAssets:{a:sound()},soundClips:[clip('c','a',{offset:NaN})]}
 ]){assert.throws(()=>normalizeSoundtrack(project,input,gen()));assert.equal(JSON.stringify(project),before)}
});

test('addSound trims long source to 180, offset, or requested duration; deduplicates immutable media',()=>{
 const p=fixture(),makeId=gen();
 const first=addSound(p,{...sound(uri,'long.wav',500),start:4,offset:50},makeId);
 const next=addSound(p,{...sound(uri,'other.wav',500),start:5,offset:499,maxDuration:5},makeId);
 assert.equal(first.duration,180);assert.equal(next.duration,1);
 assert.equal(first.assetId,next.assetId);assert.equal(Object.keys(p.soundAssets).length,1);
 assert.equal(next.gain,1);assert.equal(next.fadeIn,0);
 assert.throws(()=>addSound(p,{...sound(uri2),offset:10},makeId));
 assert.throws(()=>addSound(p,{...sound(uri2),start:181},makeId));
 assert.equal(p.soundClips.length,2);
});

test('patch validation, fade adaptation and no-op behavior',()=>{
 const p=fixture(),makeId=gen(),c=addSound(p,{...sound(),start:0},makeId);
 assert.equal(updateSound(p,c.id,{fadeIn:2,fadeOut:3,gain:1.2}),true);
 assert.equal(updateSound(p,c.id,{gain:1.2}),false);
 assert.equal(updateSound(p,c.id,{offset:8}),false);
 assert.equal(updateSound(p,c.id,{duration:2,offset:8}),true);
 assert.equal(c.fadeIn,1);assert.equal(c.fadeOut,1);
 assert.equal(updateSound(p,c.id,{fadeIn:9}),false);
 assert.equal(c.offset,8);
});

test('duplicate retains timeline start and asset; removal releases only last file reference',()=>{
 const p=fixture(),makeId=gen(),c=addSound(p,{...sound(),start:3},makeId);
 const dupe=duplicateSound(p,c.id,makeId);
 assert.notEqual(dupe.id,c.id);assert.equal(dupe.assetId,c.assetId);assert.equal(dupe.start,c.start);
 assert.equal(removeSound(p,c.id),true);assert.ok(soundAsset(p,dupe.assetId));
 assert.equal(removeSound(p,dupe.id),true);assert.equal(soundAsset(p,dupe.assetId),null);
 assert.equal(removeSound(p,dupe.id),false);
});

test('audible spans overlap movie duration without mutating independent tracks',()=>{
 const p=fixture(),makeId=gen();
 const c=addSound(p,{...sound(),start:3,offset:2},makeId);updateSound(p,c.id,{fadeOut:2});
 addSound(p,{...sound(uri2),start:20},makeId);
 const before=JSON.stringify(p), spans=audibleSoundClips(p,5);
 assert.equal(spans.length,1);assert.equal(spans[0].duration,2);assert.equal(spans[0].offset,2);
 assert.equal(spans[0].fadeOut,1);assert.notEqual(spans[0],c);assert.equal(JSON.stringify(p),before);
 assert.deepEqual(audibleSoundClips(p,2),[]);
});

test('encoded media budget checked before mutation, clip limit exact',()=>{
 const p=fixture(),makeId=gen();
 const huge='data:audio/wav;base64,'+'A'.repeat(MAX_SOUND_DATA_BYTES);
 assert.throws(()=>addSound(p,{...sound(huge)},makeId));
 assert.equal(p.soundClips.length,0);
 // Two individually reasonable assets must also fit the aggregate budget.
 const half='A'.repeat(Math.floor(MAX_SOUND_DATA_BYTES/8)*4);
 addSound(p,{...sound('data:audio/wav;base64,'+half)},makeId);
 assert.throws(()=>addSound(p,{...sound('data:audio/wav;base64,'+'B'+half.slice(1))},makeId));
 for(let i=1;i<100;i++)duplicateSound(p,p.soundClips[0].id,makeId);
 assert.equal(duplicateSound(p,p.soundClips[0].id,makeId),null);
 assert.throws(()=>addSound(p,{...sound()},makeId));
});

test('scene normalize, script application, and scene operations preserve global soundtrack with independent timing',()=>{
 const makeId=gen();
 const legacy={version:1,title:'sample',ratio:'4:3',bubbles:[{id:'b',speaker:'A',hz:450,hold:.6,pages:['first','second'],pageIds:['p1','p2']}],clipOrder:['p1','p2'],cameraMotion:'custom',cameraKeyframes:{from:{zoom:100,x:50,y:50},to:{zoom:190,x:80,y:80},easing:'linear'}};
 const p=normalizeSceneProject(legacy,makeId,l=>normalizeClipOrder(l,makeId));
 const c=addSound(p,{...sound(),start:2},makeId);
 const before=JSON.stringify({assets:p.soundAssets,clips:p.soundClips});
 const sid=p.scenes[0].id,dupe=duplicateScene(p,sid,makeId);moveScene(p,dupe.id,sid);splitScene(p,sid,'p1',makeId);addScene(p,makeId);
 assert.equal(JSON.stringify({assets:p.soundAssets,clips:p.soundClips}),before);
 const draft=extractScript(p),next=applyScript(p,draft,makeId,()=>({speaker:'new',pages:[''],hold:.6}));
 assert.equal(JSON.stringify({assets:next.soundAssets,clips:next.soundClips}),before);
 assert.notEqual(next.soundAssets[c.assetId],p.soundAssets[c.assetId]);
 assert.equal(next.soundAssets[c.assetId].data,p.soundAssets[c.assetId].data);
 next.soundClips[0].gain=.3;assert.equal(p.soundClips[0].gain,1);
 const restored=normalizeSceneProject(JSON.parse(JSON.stringify(p)),makeId,l=>normalizeClipOrder(l,makeId));
 assert.equal(JSON.stringify({assets:restored.soundAssets,clips:restored.soundClips}),before);
 assert.equal(restored.scenes[0].cameraKeyframes.to.zoom,190);
 assert.equal(restored.scenes[0].cameraKeyframes.bubbleFollow,false);
});
