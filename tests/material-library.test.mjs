// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createWorkspace,externalizeProject,upsertWorkspaceProject,openWorkspaceProject,trashWorkspaceProject,workspaceBlobKeys} from '../src/workspace-model.mjs';
import {listMaterials,pinMaterial,unpinMaterial,exportWorkspacePackage,importWorkspacePackage,mergeWorkspace,MATERIAL_LIMIT,MAX_WORKSPACE_PACKAGE_BYTES} from '../src/material-library.mjs';

const photo='data:image/png;base64,AAAA',photo2='data:image/jpeg;base64,BBBB',audio='data:audio/wav;base64,CCCC';
const hash=data=>createHash('sha256').update(data,'utf8').digest('hex');
const gen=()=>{let i=0;return ()=>'id-'+(++i)};
const snap=value=>JSON.parse(JSON.stringify(value));
function raw(title='甲',picture=photo){
 return {version:2,title,ratio:'4:3',activeSceneId:'s',scenes:[{id:'s',name:'暖阳',assetId:'a',bubbles:[],clipOrder:[]}],
   assets:{a:{data:picture,width:800,height:600}},soundAssets:{b:{data:audio,name:'鸟鸣.wav',duration:6}},
   soundClips:[{id:'c',assetId:'b',start:1,offset:0,duration:4}]};
}
async function fixture(){
 const a=await externalizeProject(raw(),hash),b=await externalizeProject(raw('乙'),hash);
 let w=upsertWorkspaceProject(createWorkspace(),'a',a.project,{updatedAt:10});
 w=upsertWorkspaceProject(w,'b',b.project,{updatedAt:20});
 return {w,blobs:new Map([...a.blobs,...b.blobs])};
}
const standalone={blobKey:hash(photo2),kind:'image',name:'备用场景',width:640,height:480};

test('material listing dedupes live project media by content and supports query/kind/pin filters',async()=>{
 const {w}=await fixture();
 const all=listMaterials(w);
 assert.equal(all.length,2);
 const picture=all.find(i=>i.kind==='image');
 assert.equal(picture.refCount,2);assert.deepEqual(picture.projectNames,['甲','乙']);assert.equal(picture.name,'暖阳 · 图片');
 const audioOnly=listMaterials(w,{kind:'audio',query:'鸟鸣 甲'});
 assert.equal(audioOnly.length,1);assert.equal(audioOnly[0].duration,6);
 assert.deepEqual(listMaterials(w,{query:'不存在'}),[]);
 assert.deepEqual(listMaterials(w,{pinnedOnly:true}),[]);
});

test('pin/unpin metadata immutable, idempotent, standalone survives and trash refs are excluded',async()=>{
 const {w}=await fixture(),makeId=gen(),pic=listMaterials(w).find(i=>i.kind==='image');
 const first=pinMaterial(w,pic,makeId,10);
 assert.equal(w.library.length,0);assert.equal(first.library[0].data,undefined);
 assert.equal(pinMaterial(first,pic,makeId,20),first);
 let next=pinMaterial(first,standalone,makeId,30);
 const pinned=listMaterials(next,{pinnedOnly:true});
 assert.equal(pinned.length,2);assert.equal(pinned.find(i=>i.blobKey===standalone.blobKey).refCount,0);
 next=openWorkspaceProject(next,'b');next=trashWorkspaceProject(next,'a',40);
 assert.equal(listMaterials(next).find(i=>i.blobKey===pic.blobKey).refCount,1);
 assert.deepEqual(listMaterials(next).find(i=>i.blobKey===pic.blobKey).projectNames,['乙']);
 next=unpinMaterial(next,pic.blobKey,'image');
 assert.ok(!listMaterials(next).find(i=>i.blobKey===pic.blobKey).pinned);
 next=unpinMaterial(next,standalone.blobKey,'image');
 assert.ok(!listMaterials(next).some(i=>i.blobKey===standalone.blobKey));
});

test('invalid pin metadata, conflicting type and 300-entry library limit reject',async()=>{
 const {w}=await fixture(),makeId=gen();
 assert.throws(()=>pinMaterial(w,{...standalone,width:-1},makeId));
 assert.throws(()=>pinMaterial(w,{...standalone,name:'x'.repeat(201)},makeId));
 assert.throws(()=>pinMaterial(w,{...standalone,blobKey:'invalid'},makeId));
 assert.throws(()=>pinMaterial(w,{blobKey:hash(photo),kind:'audio',name:'wrong',duration:1},makeId));
 let full=w;
 for(let i=0;i<MATERIAL_LIMIT;i++)full=pinMaterial(full,{...standalone,blobKey:hash('fixture '+i)},makeId,i);
 assert.equal(full.library.length,300);assert.throws(()=>pinMaterial(full,standalone,makeId));
 assert.equal(pinMaterial(full,full.library[0],makeId),full);
});

test('portable export/import verifies every unique blob including trash and standalone pin',async()=>{
 const {w,blobs}=await fixture();blobs.set(hash(photo2),photo2);
 let source=pinMaterial(w,standalone,gen(),10);
 source=openWorkspaceProject(source,'b');source=trashWorkspaceProject(source,'a',30);
 let reads=0;
 const pack=await exportWorkspacePackage(source,key=>{reads++;return blobs.get(key)},hash);
 assert.equal(reads,3);assert.equal(Object.keys(pack.blobs).length,3);
 assert.equal(pack.format,'AnimaleseMemeHubWorkspace');
 const received=await importWorkspacePackage(JSON.stringify(pack),hash);
 assert.deepEqual(received.workspace,snap(source));
 assert.deepEqual(received.blobs,blobs);
 assert.notEqual(received.workspace,source);
 assert.equal(received.workspace.projects[0].deletedAt,30);
});

test('portable export/import reject unknown/missing/corrupt blobs, invalid library, wrong format, duplicate JSON keys',async()=>{
 const {w,blobs}=await fixture();
 const pack=await exportWorkspacePackage(w,key=>blobs.get(key),hash);
 const missing=snap(pack);delete missing.blobs[hash(photo)];
 await assert.rejects(()=>importWorkspacePackage(missing,hash));
 const extra=snap(pack);extra.blobs[hash(photo2)]=photo2;
 await assert.rejects(()=>importWorkspacePackage(extra,hash));
 const corrupt=snap(pack);corrupt.blobs[hash(photo)]=photo2;
 await assert.rejects(()=>importWorkspacePackage(corrupt,hash));
 const wrongType=snap(pack);wrongType.manifest.projects[0].project.assets.a.blobKey=hash(audio);
 await assert.rejects(()=>importWorkspacePackage(wrongType,hash));
 const badLibrary=snap(pack);badLibrary.manifest.library=[{id:'x',...standalone,kind:'video'}];
 await assert.rejects(()=>importWorkspacePackage(badLibrary,hash));
 await assert.rejects(()=>importWorkspacePackage({...pack,format:'different'},hash));
 const duplicate=JSON.stringify(pack).replace('"blobs":{','"blobs":{"'+hash(photo)+'":"bad",');
 await assert.rejects(()=>importWorkspacePackage(duplicate,hash),/重复记录键/);
 await assert.rejects(()=>exportWorkspacePackage(w,()=>null,hash));
});

test('oversized package rejected before media verification',async()=>{
 const {w}=await fixture();
 const huge='data:image/png;base64,'+'A'.repeat(MAX_WORKSPACE_PACKAGE_BYTES);
 await assert.rejects(()=>exportWorkspacePackage(w,()=>huge,()=>{assert.fail('hashing oversized package')}),/128 MiB/);
});

test('additive merge remaps live/trash collisions, dedupes pins, preserves existing active and metadata',async()=>{
 const {w}=await fixture(),genId=gen();
 let current=pinMaterial(w,standalone,genId,11);
 current=openWorkspaceProject(current,'b');current=trashWorkspaceProject(current,'a',12);
 const imported=pinMaterial(w,{...standalone,name:'外部名称'},genId,14);
 const original=snap(current), incoming=snap(imported);
 const merged=mergeWorkspace(current,imported,genId,20);
 assert.equal(merged.activeId,'b');assert.equal(merged.projects.length,4);
 assert.equal(new Set(merged.projects.map(p=>p.id)).size,4);
 assert.equal(merged.projects[0].deletedAt,12);
 assert.equal(merged.projects[0].id,'a');
 assert.equal(merged.library.length,1);assert.equal(merged.library[0].name,standalone.name);
 assert.deepEqual(workspaceBlobKeys(merged),workspaceBlobKeys(current));
 assert.deepEqual(snap(current),original);assert.deepEqual(snap(imported),incoming);
 const empty=mergeWorkspace(createWorkspace(),imported,genId,20);
 assert.equal(empty.activeId,imported.activeId);
});

test('merge rejects conflicting blob MIME across manifests and library overlimit, preserves input',async()=>{
 const {w}=await fixture(),genId=gen();
 const empty=createWorkspace();
 const audioPin={blobKey:hash(photo),kind:'audio',name:'bad',duration:3};
 const other=pinMaterial(empty,audioPin,genId);
 assert.throws(()=>mergeWorkspace(w,other,genId),/冲突/);
 let current=empty;
 for(let i=0;i<MATERIAL_LIMIT;i++)current=pinMaterial(current,{...standalone,blobKey:hash('fixture '+i)},genId,i);
 const before=snap(current),incoming=pinMaterial(empty,standalone,genId);
 assert.throws(()=>mergeWorkspace(current,incoming,genId),/300/);
 assert.deepEqual(snap(current),before);
});
