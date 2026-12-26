// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeClipOrder} from '../src/clip-order.mjs';
import {normalizeSceneProject,duplicateScene,moveDialogue,splitScene,addScene} from '../src/scene-model.mjs';
import {extractScript,applyScript,parseScriptText} from '../src/script-model.mjs';

const gen=()=>{let n=0;return ()=>'n'+(++n)};
const makeBubble=()=>({id:'unused',speaker:'角色',x:.5,y:.28,width:.38,font:'pixel',hz:425,hold:.6,pages:['']});
const normalizeLegacy=p=>normalizeClipOrder(p,gen());
const data='data:image/png;base64,AAAA';
function fixture(){
 const makeId=gen();
 const p=normalizeSceneProject({version:1,title:'原稿',ratio:'4:3',photo:data,filter:'warm',anim:true,
  bubbles:[{id:'a',speaker:'甲',x:.2,font:'pixel',hz:440,hold:.6,pages:['第一','第三'],pageIds:['a1','a2']},
    {id:'b',speaker:'乙',x:.8,font:'round',hz:500,hold:.8,pages:['第二'],pageIds:['b1']}],
  clipOrder:['a1','b1','a2'],clipHolds:{b1:1.4}},makeId,normalizeLegacy);
 return {p,makeId};
}
const snapshot=p=>JSON.parse(JSON.stringify(p));

test('extract and unchanged apply preserve all fields and no side effects',()=>{
 const {p,makeId}=fixture(); const before=snapshot(p),draft=extractScript(p);
 assert.deepEqual(draft[0].rows.map(r=>r.clipId),['a1','b1','a2']);
 assert.deepEqual(draft[0].rows.map(r=>r.hold),[.6,1.4,.6]);
 const next=applyScript(p,draft,makeId,makeBubble);
 assert.deepEqual(snapshot(next),before);assert.notEqual(next,p);
 assert.deepEqual(snapshot(p),before);assert.equal(next.photo,data);
});

test('new scene and cross scene rows keep clip IDs, voice, geometry, and local durations',()=>{
 const {p,makeId}=fixture(); const draft=extractScript(p), first=draft[0];
 const row=first.rows.splice(1,1)[0]; draft.push({name:'新增',rows:[row,{speaker:'丙',text:'你好'}]});
 const next=applyScript(p,draft,makeId,makeBubble);
 assert.equal(next.scenes[0].assetId,p.scenes[0].assetId);
 assert.deepEqual(next.scenes[0].clipOrder,['a1','a2']);
 assert.equal(next.scenes[1].clipOrder[0],row.clipId);
 assert.equal(next.scenes[1].bubbles[0].roleId,row.roleId);
 assert.equal(next.scenes[1].bubbles[0].hz,500);
 assert.equal(next.scenes[1].bubbles[0].font,'round');
 assert.equal(next.scenes[1].bubbles[0].x,.8);
 assert.equal(next.scenes[1].clipHolds[row.clipId],1.4);
 assert.notEqual(next.scenes[1].bubbles[0].id,'b');
 assert.equal(next.scenes[1].bubbles[1].speaker,'丙');
 assert.equal(p.scenes.length,1);
});

test('existing target role retains target scene settings and dialogue migration keeps timing',()=>{
 const {p,makeId}=fixture();const scene=duplicateScene(p,p.scenes[0].id,makeId);
 scene.bubbles[0].hz=600;scene.bubbles[0].x=.6;
 const draft=extractScript(p),row=draft[0].rows.shift();
 draft[1].rows.push(row);
 const next=applyScript(p,draft,makeId,makeBubble);
 const moved=next.scenes[1].bubbles.find(b=>b.roleId===row.roleId);
 assert.equal(moved.id,scene.bubbles[0].id);assert.equal(moved.hz,600);assert.equal(moved.x,.6);
 assert.ok(moved.pageIds.includes('a1'));
});

test('explicit silent intervals survive normalization, scene duplication, splitting, and movement',()=>{
 const {p,makeId}=fixture(); const draft=extractScript(p);
 draft[0].rows.splice(1,0,{speaker:'甲',kind:'pause',pauseSeconds:2.25,text:''});
 const next=applyScript(p,draft,makeId,makeBubble);
 const src=next.scenes[0],pause=src.clipOrder[1];
 assert.equal(src.clipPauses[pause],2.25);
 assert.equal(extractScript(next)[0].rows[1].kind,'pause');
 const restored=normalizeSceneProject(snapshot(next),makeId,normalizeLegacy);
 assert.equal(restored.clipPauses[pause],2.25);
 const dup=duplicateScene(restored,src.id,makeId);
 const dupPause=dup.clipOrder[1];assert.notEqual(dupPause,pause);assert.equal(dup.clipPauses[dupPause],2.25);
 const split=splitScene(restored,src.id,'a1',makeId);
 assert.equal(split.clipPauses[pause],2.25);assert.equal(restored.scenes[0].clipPauses[pause],undefined);
 assert.equal(moveDialogue(restored,split.id,pause,dup.id,makeId),true);
 assert.equal(dup.clipPauses[pause],2.25);assert.equal(split.clipPauses[pause],undefined);
});

test('blank legacy page remains dialogue; explicit pause has independent duration; removing all rows leaves placeholder',()=>{
 const {p,makeId}=fixture(); p.scenes[0].bubbles[0].pages[0]='';
 const draft=extractScript(p);assert.equal(draft[0].rows[0].kind,'dialogue');
 draft[0].rows[0].kind='pause';draft[0].rows[0].pauseSeconds=4;
 let next=applyScript(p,draft,makeId,makeBubble);assert.equal(next.clipPauses.a1,4);
 const d=extractScript(next);d[0].rows=[];
 next=applyScript(next,d,makeId,makeBubble);
 assert.equal(next.bubbles.length,1);assert.deepEqual(next.bubbles[0].pages,['']);
 assert.deepEqual(next.clipPauses,{});
});

test('invalid/oversized/duplicate references throw without modifying original',()=>{
 const {p,makeId}=fixture(),before=snapshot(p);
 const attempt=mutator=>{const draft=extractScript(p);mutator(draft);assert.throws(()=>applyScript(p,draft,makeId,makeBubble));assert.deepEqual(snapshot(p),before)};
 attempt(d=>d.push(d[0]));
 attempt(d=>d[0].rows.push(d[0].rows[0]));
 attempt(d=>d[0].rows[0].clipId='unknown');
 attempt(d=>d[0].rows[0].text='x'.repeat(501));
 attempt(d=>{d[0].rows[0].kind='pause';d[0].rows[0].pauseSeconds=0});
 attempt(d=>{for(let i=0;i<30;i++)d[0].rows.push({speaker:'甲',text:'额外'})});
 attempt(d=>{for(let i=0;i<40;i++)d[0].rows.push({speaker:'C'+i,text:'额外'})});
 attempt(d=>{for(let i=0;i<60;i++)d.push({name:'额外',rows:[]})});
});

test('bulk parse returns appendable heading, multilingual role, pause and continuation syntax',()=>{
 const d=parseScriptText('[场景 咖啡馆]\n甲：你好！\n[停顿 0.5]\n继续\n[场景:街道]\n乙:好呀');
 assert.deepEqual(d.map(s=>s.name),['咖啡馆','街道']);
 assert.equal(d[0].rows[0].speaker,'甲');assert.equal(d[0].rows[0].text,'你好！');
 assert.equal(d[0].rows[1].pauseSeconds,.5);assert.equal(d[0].rows[1].kind,'pause');
 assert.equal(d[0].rows[2].speaker,'甲');
 assert.equal(d[1].rows[0].speaker,'乙');
 assert.deepEqual(parseScriptText(''),[]);
 assert.throws(()=>parseScriptText('[停顿 21]'));
 assert.equal(parseScriptText('开口','旁白')[0].rows[0].speaker,'旁白');
});
