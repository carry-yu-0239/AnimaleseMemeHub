// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {
 createWorkspace,externalizeProject,hydrateProject,sha256Data,validateWorkspace,upsertWorkspaceProject,
 openWorkspaceProject,duplicateWorkspaceProject,trashWorkspaceProject,restoreWorkspaceProject,purgeWorkspaceProject,
 listWorkspaceProjects,workspaceBlobKeys,WORKSPACE_PROJECT_LIMIT
} from '../src/workspace-model.mjs';

const photo='data:image/png;base64,AAAA';
const photo2='data:image/jpeg;base64,DDDD';
const audio='data:audio/wav;base64,BBBB';
const cover='data:image/jpeg;base64,CCCC';
const hashData=data=>createHash('sha256').update(data,'utf8').digest('hex');
const makeId=()=>{let i=0;return ()=> 'id-'+(++i)};
const plain=o=>JSON.parse(JSON.stringify(o));
function fixture(){
 return {version:2,title:'编辑项目',ratio:'4:3',sourceWidth:800,sourceHeight:600,
   scenes:[{id:'s1',name:'场景1',assetId:'pic',bubbles:[],clipOrder:[]},{id:'s2',name:'场景2',assetId:'duplicate',bubbles:[],clipOrder:[]}],
   activeSceneId:'s1',assets:{pic:{data:photo,width:800,height:600},duplicate:{data:photo,width:800,height:600}},
   soundAssets:{v1:{data:audio,name:'one.wav',duration:6},v2:{data:audio,name:'two.wav',duration:6}},
   soundClips:[{id:'c',assetId:'v1',duration:3,start:0,offset:0,gain:1,fadeIn:0,fadeOut:0}]};
}
async function metadata(){return (await externalizeProject(fixture(),hashData)).project}

test('content address hashes UTF-8 data URI, not payload bytes',async()=>{
 assert.equal(await sha256Data(photo),hashData(photo));
 assert.equal(await sha256Data(audio),hashData(audio));
 assert.notEqual(hashData(photo),createHash('sha256').update(Buffer.from('AAAA','base64')).digest('hex'));
});

test('externalization and hydration deduplicate immutable media and retain independent metadata',async()=>{
 const p=fixture();
 let calls=0;
 const ext=await externalizeProject(p,data=>{calls++;return hashData(data)});
 assert.equal(calls,2);assert.equal(ext.blobs.size,2);
 assert.equal(ext.project.assets.pic.blobKey,ext.project.assets.duplicate.blobKey);
 assert.equal(ext.project.soundAssets.v1.blobKey,ext.project.soundAssets.v2.blobKey);
 const data=JSON.stringify(ext.project);
 for(const uri of [photo,audio])assert.ok(!data.includes(uri));
 assert.equal(Object.hasOwn(ext.project.assets.pic,'data'),false);
 assert.equal(Object.hasOwn(ext.project.soundAssets.v1,'data'),false);
 let reads=0;
 const hydrated=await hydrateProject(ext.project,key=>{reads++;return ext.blobs.get(key)},hashData);
 assert.equal(reads,2);assert.deepEqual(plain(hydrated),plain(p));
 hydrated.assets.pic.width=999;hydrated.scenes[0].name='changed';
 assert.equal(ext.project.assets.pic.width,800);assert.equal(ext.project.scenes[0].name,'场景1');assert.equal(p.assets.pic.width,800);
});

test('hydration fails loudly on missing, corrupt, malformed media, wrong MIME and inline metadata',async()=>{
 const {project,blobs}=await externalizeProject(fixture(),hashData);
 await assert.rejects(()=>hydrateProject(project,()=>null,hashData),/素材缺失/);
 await assert.rejects(()=>hydrateProject(project,key=>key===hashData(photo)?photo2:blobs.get(key),hashData),/校验失败/);
 const wrong=plain(project);wrong.assets.pic.blobKey=hashData(audio);
 await assert.rejects(()=>hydrateProject(wrong,key=>blobs.get(key),hashData),/类型不匹配/);
 const bad=fixture();bad.assets.pic.data='data:text/plain;base64,AAAA';
 await assert.rejects(()=>externalizeProject(bad,hashData));
 const dangling=fixture();dangling.scenes[0].assetId='missing';
 await assert.rejects(()=>externalizeProject(dangling,hashData));
 const invalid=plain(project);invalid.assets.pic.data=photo;
 await assert.rejects(()=>hydrateProject(invalid,key=>blobs.get(key),hashData));
});

test('checksum collision rejects rather than replacing previous blob bytes',async()=>{
 await assert.rejects(()=>externalizeProject(fixture(),()=> '0'.repeat(64)),/发生冲突/);
 await assert.rejects(()=>externalizeProject(fixture(),()=> 'bad'),/格式不正确/);
});

test('pure project lifecycle keeps active selection, ordering, timestamps and cover',async()=>{
 const empty=createWorkspace(),m=await metadata(),gen=makeId();
 const first=upsertWorkspaceProject(empty,null,m,{updatedAt:10,cover},gen);
 assert.equal(empty.projects.length,0);assert.equal(first.activeId,'id-1');
 let w=upsertWorkspaceProject(first,'manual',m,{title:'second',updatedAt:20});
 assert.equal(w.activeId,'id-1');assert.deepEqual(listWorkspaceProjects(w).map(e=>e.id),['manual','id-1']);
 w=upsertWorkspaceProject(w,'id-1',m,{title:'renamed',updatedAt:30,createdAt:30});
 assert.equal(w.projects[0].createdAt,10);assert.equal(w.projects[0].cover,cover);assert.equal(w.projects[0].project.title,'renamed');
 assert.equal(first.projects[0].title,'编辑项目');
 const selected=openWorkspaceProject(w,'manual');assert.equal(selected.activeId,'manual');assert.equal(w.activeId,'id-1');
 assert.throws(()=>trashWorkspaceProject(selected,'manual',40));
 const trashed=trashWorkspaceProject(selected,'id-1',40);
 assert.equal(listWorkspaceProjects(trashed).length,1);
 assert.equal(listWorkspaceProjects(trashed,{includeDeleted:true}).length,2);
 assert.equal(trashed.projects[0].deletedAt,40);
 assert.throws(()=>openWorkspaceProject(trashed,'id-1'));
 assert.throws(()=>purgeWorkspaceProject(trashed,'manual'));
 const restored=restoreWorkspaceProject(trashed,'id-1');
 assert.equal(restored.projects[0].deletedAt,null);assert.equal(restored.activeId,'manual');
 const purged=purgeWorkspaceProject(trashed,'id-1');
 assert.equal(purged.projects.length,1);assert.equal(trashed.projects.length,2);
});

test('duplicate uses unique project id and copies metadata, never duplicates media or scene IDs',async()=>{
 const m=await metadata(),gen=makeId(),orig=upsertWorkspaceProject(createWorkspace(),null,m,{updatedAt:10},gen);
 let next=duplicateWorkspaceProject(orig,orig.activeId,gen,20);
 assert.equal(next.activeId,'id-2');
 const [a,b]=next.projects;assert.equal(b.title,'编辑项目 副本');assert.equal(b.updatedAt,20);
 assert.equal(b.project.scenes[0].id,a.project.scenes[0].id);
 assert.equal(b.project.assets.pic.blobKey,a.project.assets.pic.blobKey);
 b.project.scenes[0].name='独立';assert.notEqual(a.project.scenes[0].name,b.project.scenes[0].name);
 assert.deepEqual(workspaceBlobKeys(next),workspaceBlobKeys(orig));
});

test('trash continues owning refs and library entries participate in reachability',async()=>{
 const a=await externalizeProject(fixture(),hashData);
 const other=fixture();other.assets.pic.data=photo2;
 const b=await externalizeProject(other,hashData);
 let w=upsertWorkspaceProject(createWorkspace(),'p1',a.project,{updatedAt:10});
 w=upsertWorkspaceProject(w,'p2',b.project,{updatedAt:20});
 w=openWorkspaceProject(w,'p2');
 w={...w,library:[{id:'lib',blobKey:'f'.repeat(64),kind:'image',name:'素材'}]};
 const before=workspaceBlobKeys(w);
 w=trashWorkspaceProject(w,'p1',30);
 assert.deepEqual(workspaceBlobKeys(w),before);
 w=purgeWorkspaceProject(w,'p1');
 assert.ok(workspaceBlobKeys(w).has(hashData(photo))); // still shared by duplicate in p2
 assert.ok(workspaceBlobKeys(w).has('f'.repeat(64)));
});

test('invalid active refs, cover, project count, title and corrupt metadata reject',async()=>{
 const m=await metadata(),base=upsertWorkspaceProject(createWorkspace(),'p',m,{updatedAt:10});
 assert.throws(()=>validateWorkspace({...base,activeId:null}));
 assert.throws(()=>validateWorkspace({...base,activeId:'missing'}));
 assert.throws(()=>validateWorkspace({...base,projects:[{...base.projects[0],deletedAt:20}]}));
 assert.throws(()=>upsertWorkspaceProject(base,'p',m,{title:'x'.repeat(41)}));
 assert.throws(()=>upsertWorkspaceProject(base,'p',m,{cover:'data:image/jpeg;base64,'+'A'.repeat(65536)}));
 assert.throws(()=>upsertWorkspaceProject(base,'p',m,{cover:photo}));
 let full=base;
 for(let i=1;i<WORKSPACE_PROJECT_LIMIT;i++)full=upsertWorkspaceProject(full,'p-'+i,m,{updatedAt:10+i});
 assert.throws(()=>upsertWorkspaceProject(full,'overflow',m,{updatedAt:200}));
});
