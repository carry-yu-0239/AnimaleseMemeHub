// SPDX-License-Identifier: LicenseRef-MITNC-1.1

export const WORKSPACE_PROJECT_LIMIT=100;
export const WORKSPACE_COVER_LIMIT=64*1024;
const own=(value,key)=>value!=null&&Object.hasOwn(value,key);
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);
const validHash=key=>typeof key==='string'&&/^[0-9a-f]{64}$/.test(key);
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const timestamp=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
const copy=value=>JSON.parse(JSON.stringify(value));
const fail=message=>{throw new Error(message)};
const live=entry=>entry.deletedAt==null;
const validTitle=title=>typeof title==='string'&&title.trim().length>0&&title.length<=40;
const validCover=cover=>cover==null||typeof cover==='string'&&cover.length<=WORKSPACE_COVER_LIMIT&&cover.startsWith('data:image/jpeg;base64,')&&mediaUri(cover,'image');
function mediaUri(data,kind){
  if(typeof data!=='string')return false;
  const comma=data.indexOf(',');
  if(comma<0)return false;
  const mime=data.slice(0,comma);
  if(!(kind==='image'?/^data:image\/[A-Za-z0-9.+_-]+;base64$/:/^data:audio\/[A-Za-z0-9.+_-]+;base64$/).test(mime))return false;
  const payload=data.slice(comma+1);
  return payload.length>0&&payload.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(payload);
}

export async function sha256Data(data){
 if(typeof data!=='string')fail('素材内容格式不正确');
 if(!globalThis.crypto?.subtle)fail('当前环境不支持素材完整性校验');
 const digest=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(data));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
async function checkedHash(data,hashData){
 const result=await hashData(data);
 if(!validHash(result))fail('素材校验码格式不正确');
 return result;
}

function assetRecord(value,kind){
 if(!record(value))fail('素材记录格式不正确');
 if(kind==='image'){
  if(!Number.isFinite(value.width)||value.width<0||!Number.isFinite(value.height)||value.height<0)fail('图片尺寸格式不正确');
  return {width:value.width,height:value.height};
 }
 if(typeof value.name!=='string'||!value.name.trim()||value.name.length>200||!Number.isFinite(value.duration)||value.duration<=0)fail('音频素材格式不正确');
 return {name:value.name,duration:value.duration};
}

function validateReferences(project){
 if(!record(project)||project.version!==2||!Array.isArray(project.scenes)||!project.scenes.length||project.scenes.length>60)fail('项目格式不正确');
 if(!record(project.assets)||!record(project.soundAssets??{}))fail('项目素材表格式不正确');
 const sceneIds=new Set();
 for(const scene of project.scenes){
  if(!record(scene)||!validId(scene.id)||sceneIds.has(scene.id))fail('场景标识不正确');
  sceneIds.add(scene.id);
  if(scene.assetId!=null&&(!validId(scene.assetId)||!own(project.assets,scene.assetId)))fail('场景缺少图片素材');
  if(own(scene,'photo')&&scene.photo!=null)fail('场景含未归档的图片素材');
 }
 if(!sceneIds.has(project.activeSceneId))fail('当前场景不存在');
 const soundClips=project.soundClips??[];
 if(!Array.isArray(soundClips))fail('音轨格式不正确');
 for(const clip of soundClips)if(!record(clip)||!validId(clip.assetId)||!own(project.soundAssets,clip.assetId))fail('音轨缺少音频素材');
}

function validateMetadata(project){
 validateReferences(project);
 if(own(project,'photo')&&project.photo!=null)fail('项目含未归档的图片素材');
 for(const [kind,assets] of [['image',project.assets],['audio',project.soundAssets||{}]]){
  for(const [id,asset] of Object.entries(assets)){
   if(!validId(id)||!record(asset)||!validHash(asset.blobKey)||own(asset,'data'))fail('项目素材引用格式不正确');
   assetRecord(asset,kind);
  }
 }
 return project;
}

function metadataWithoutMedia(project){
 // Never pass media-bearing properties through JSON serialization. Other
 // fields are independently cloned, while media is handled by its own map.
 return copy(Object.fromEntries(Object.entries(project)
  .filter(([key])=>key!=='assets'&&key!=='soundAssets'&&key!=='photo')));
}

/** Hash the UTF-8 data URI itself, so native storage and browser integrity
 * verification share precisely the same bytes. Identical media lives once. */
export async function externalizeProject(project,hashData=sha256Data){
 validateReferences(project);
 const metadata=metadataWithoutMedia(project);
 metadata.assets=Object.create(null);metadata.soundAssets=Object.create(null);
 const blobs=new Map(), byData=new Map();
 for(const [kind,assets,target] of [['image',project.assets,metadata.assets],['audio',project.soundAssets||{},metadata.soundAssets]]){
  for(const [id,asset] of Object.entries(assets)){
   if(!validId(id)||!record(asset)||!mediaUri(asset.data,kind))fail('素材数据格式不正确');
   const info=assetRecord(asset,kind);
   let key=byData.get(asset.data);
   if(!key){
    key=await checkedHash(asset.data,hashData);
    if(blobs.has(key)&&blobs.get(key)!==asset.data)fail('素材校验码发生冲突');
    byData.set(asset.data,key);blobs.set(key,asset.data);
   }
   target[id]={blobKey:key,...info};
  }
 }
 validateMetadata(metadata);
 return {project:metadata,blobs};
}

/** Load and verify every referenced blob, once per content hash. Returns a
 * fresh hydrated raw v2 object; a missing/corrupt blob cannot become a blank
 * image or silently muted audio. */
export async function hydrateProject(metadata,getBlob,hashData=sha256Data){
 validateMetadata(metadata);
 if(typeof getBlob!=='function')fail('素材读取方法不存在');
 const project=metadataWithoutMedia(metadata);
 project.assets=Object.create(null);project.soundAssets=Object.create(null);
 const cache=new Map();
 for(const [kind,assets,target] of [['image',metadata.assets,project.assets],['audio',metadata.soundAssets||{},project.soundAssets]]){
  for(const [id,asset] of Object.entries(assets)){
   const key=asset.blobKey;
   let data=cache.get(key);
   if(!data){
    data=await getBlob(key);
    if(typeof data!=='string')fail('素材缺失：'+key);
    if(await checkedHash(data,hashData)!==key)fail('素材校验失败：'+key);
    cache.set(key,data);
   }
   if(!mediaUri(data,kind))fail('素材类型不匹配：'+key);
   target[id]={data,...assetRecord(asset,kind)};
  }
 }
 return project;
}

export function createWorkspace(){
 return {version:1,activeId:null,projects:[],library:[]};
}

/** Manifest-level validation only: validates references, never fetches blobs. */
export function validateWorkspace(workspace){
 if(!record(workspace)||workspace.version!==1||!Array.isArray(workspace.projects)||workspace.projects.length>WORKSPACE_PROJECT_LIMIT||!Array.isArray(workspace.library??[]))fail('项目库格式不正确');
 const ids=new Set();
 let liveCount=0,activeFound=false;
 for(const entry of workspace.projects){
  if(!record(entry)||!validId(entry.id)||ids.has(entry.id)||!validTitle(entry.title)
    ||!timestamp(entry.createdAt)||!timestamp(entry.updatedAt)||entry.updatedAt<entry.createdAt
    ||!validCover(entry.cover)||(!live(entry)&&!timestamp(entry.deletedAt)))fail('项目记录格式不正确');
  ids.add(entry.id);
  validateMetadata(entry.project);
  if(live(entry)){liveCount++;if(entry.id===workspace.activeId)activeFound=true;}
 }
 if(liveCount===0?workspace.activeId!==null:!activeFound)fail('当前项目不存在');
 const libraryIds=new Set();
 for(const entry of workspace.library||[]){
  if(!record(entry)||!validId(entry.id)||libraryIds.has(entry.id)||!validHash(entry.blobKey)
   ||typeof entry.kind!=='string'||!entry.kind||typeof entry.name!=='string'||!entry.name)fail('素材库记录格式不正确');
  libraryIds.add(entry.id);
 }
 return workspace;
}
export const validateWorkspaceManifest=validateWorkspace;

function makeWorkspaceId(workspace,makeId){
 const used=new Set(workspace.projects.map(p=>p.id));
 for(let i=0;i<16;i++){
  const id=makeId?.()??globalThis.crypto?.randomUUID?.();
  if(validId(id)&&!used.has(id))return id;
 }
 let n=1;while(used.has('project-'+n))n++;
 return 'project-'+n;
}
function find(workspace,id){
 const entry=workspace.projects.find(p=>p.id===id);
 if(!entry)fail('找不到项目');
 return entry;
}
function checkAndReturn(workspace){return validateWorkspace(workspace);}

/** Upsert immutable metadata. Existing createdAt is retained; a new record
 * activates only when this was an empty workspace. Pass null id to allocate. */
export function upsertWorkspaceProject(workspace,id,metadata,options={},makeId){
 validateWorkspace(workspace);validateMetadata(metadata);
 if(id==null||id==='')id=makeWorkspaceId(workspace,makeId);
 if(!validId(id))fail('项目标识格式不正确');
 const found=workspace.projects.find(entry=>entry.id===id);
 if(found&&!live(found))fail('请先恢复项目');
 if(!found&&workspace.projects.length>=WORKSPACE_PROJECT_LIMIT)fail('项目库最多保存 100 个项目');
 const title=options.title??metadata.title??found?.title;
 if(!validTitle(title))fail('项目名称格式不正确');
 const now=options.updatedAt??Date.now();
 const createdAt=found?.createdAt??options.createdAt??now;
 if(!timestamp(now)||!timestamp(createdAt)||now<createdAt)fail('项目时间格式不正确');
 const cover=own(options,'cover')?options.cover:found?.cover??null;
 if(!validCover(cover))fail('项目封面格式不正确或超过 64 KiB');
 const entry={id,title,createdAt,updatedAt:now,cover:cover??null,project:{...copy(metadata),title},deletedAt:null};
 const projects=found?workspace.projects.map(p=>p.id===id?entry:p):[...workspace.projects,entry];
 return checkAndReturn({...workspace,projects,activeId:workspace.activeId??id,library:workspace.library??[]});
}

export function openWorkspaceProject(workspace,id){
 validateWorkspace(workspace);
 if(!live(find(workspace,id)))fail('请先恢复项目');
 return checkAndReturn({...workspace,activeId:id});
}
export const selectWorkspaceProject=openWorkspaceProject;

export function duplicateWorkspaceProject(workspace,id,makeId,now=Date.now()){
 validateWorkspace(workspace);
 const source=find(workspace,id);
 if(!live(source))fail('请先恢复项目');
 const duplicateId=makeWorkspaceId(workspace,makeId);
 const title=source.title.slice(0,37)+' 副本';
 const next=upsertWorkspaceProject(workspace,duplicateId,source.project,{title,createdAt:now,updatedAt:now,cover:source.cover});
 return openWorkspaceProject(next,duplicateId);
}
export function trashWorkspaceProject(workspace,id,now=Date.now()){
 validateWorkspace(workspace);
 const source=find(workspace,id);
 if(!live(source))fail('项目已在废纸篓');
 if(workspace.activeId===id)fail('请先切换到其他项目');
 if(!timestamp(now))fail('删除时间格式不正确');
 return checkAndReturn({...workspace,projects:workspace.projects.map(p=>p.id===id?{...p,deletedAt:now}:p)});
}
export function restoreWorkspaceProject(workspace,id){
 validateWorkspace(workspace);
 const source=find(workspace,id);
 if(live(source))fail('项目尚未删除');
 return checkAndReturn({...workspace,activeId:workspace.activeId??id,projects:workspace.projects.map(p=>p.id===id?{...p,deletedAt:null}:p)});
}
export function purgeWorkspaceProject(workspace,id){
 validateWorkspace(workspace);
 if(live(find(workspace,id)))fail('只能永久删除废纸篓中的项目');
 return checkAndReturn({...workspace,projects:workspace.projects.filter(p=>p.id!==id)});
}

export function listWorkspaceProjects(workspace,{includeDeleted=false}={}){
 validateWorkspace(workspace);
 return workspace.projects.filter(entry=>includeDeleted||live(entry)).sort((a,b)=>b.updatedAt-a.updatedAt||b.createdAt-a.createdAt||a.id.localeCompare(b.id));
}

/** Trash entries still own their blobs until an explicit permanent purge.
 * Returns references only; callers decide whether/when to garbage collect. */
export function workspaceBlobKeys(workspace){
 validateWorkspace(workspace);
 const keys=new Set();
 for(const {project} of workspace.projects){
  for(const asset of Object.values(project.assets))keys.add(asset.blobKey);
  for(const asset of Object.values(project.soundAssets||{}))keys.add(asset.blobKey);
 }
 for(const entry of workspace.library||[])keys.add(entry.blobKey);
 return keys;
}
