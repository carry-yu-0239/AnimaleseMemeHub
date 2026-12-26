// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import {sha256Data,validateWorkspace,workspaceBlobKeys,WORKSPACE_PROJECT_LIMIT} from './workspace-model.mjs';

export const MATERIAL_LIMIT=300;
export const MAX_WORKSPACE_PACKAGE_BYTES=128*1024*1024;
const PACKAGE_FORMAT='AnimaleseMemeHubWorkspace';
const own=(o,k)=>o!=null&&Object.hasOwn(o,k);
const record=o=>o!=null&&typeof o==='object'&&!Array.isArray(o);
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);
const validHash=key=>typeof key==='string'&&/^[0-9a-f]{64}$/.test(key);
const validName=name=>typeof name==='string'&&name.trim().length>0&&name.length<=200;
const validKind=kind=>kind==='image'||kind==='audio';
const within=(n,min,max)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
const validTime=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const live=entry=>entry.deletedAt==null;
const clone=value=>JSON.parse(JSON.stringify(value));
const fail=message=>{throw new Error(message)};
const materialKey=(blobKey,kind)=>kind+':'+blobKey;

function metadata(meta){
 if(!record(meta)||!validKind(meta.kind)||!validHash(meta.blobKey)||!validName(meta.name))fail('素材信息不正确');
 const item={blobKey:meta.blobKey,kind:meta.kind,name:meta.name};
 if(meta.kind==='image'){
  if(!within(meta.width,0,32768)||!within(meta.height,0,32768))fail('图片尺寸不正确');
  item.width=meta.width;item.height=meta.height;
 }else{
  if(!within(meta.duration,0,86400)||meta.duration===0)fail('音频时长不正确');
  item.duration=meta.duration;
 }
 return item;
}
function validateLibrary(workspace){
 validateWorkspace(workspace);
 const library=workspace.library||[];
 if(library.length>MATERIAL_LIMIT)fail('收藏素材最多 300 个');
 const seen=new Set();
 for(const entry of library){
  metadata(entry);
  const key=materialKey(entry.blobKey,entry.kind);
  const allowed=new Set(['id','blobKey','kind','name','pinnedAt',...(entry.kind==='image'?['width','height']:['duration'])]);
  if(seen.has(key)||Object.keys(entry).some(k=>!allowed.has(k))||entry.pinnedAt!=null&&!validTime(entry.pinnedAt))fail('收藏素材记录不正确');
  seen.add(key);
 }
 return library;
}
function knownKinds(workspace){
 const kinds=new Map();
 const register=(blobKey,kind)=>{
  if(kinds.has(blobKey)&&kinds.get(blobKey)!==kind)fail('同一素材存在冲突的类型引用');
  kinds.set(blobKey,kind);
 };
 for(const entry of workspace.projects){
  for(const asset of Object.values(entry.project.assets))register(asset.blobKey,'image');
  for(const asset of Object.values(entry.project.soundAssets||{}))register(asset.blobKey,'audio');
 }
 for(const item of workspace.library||[])register(item.blobKey,item.kind);
 return kinds;
}

export function listMaterials(workspace,{query='',kind='all',pinnedOnly=false}={}){
 const library=validateLibrary(workspace);knownKinds(workspace);
 if(kind!=='all'&&!validKind(kind))fail('素材类型不正确');
 const found=new Map();
 function add(item,project){
  const key=materialKey(item.blobKey,item.kind);
  if(!found.has(key))found.set(key,{...item,pinned:false,projectNames:[],refCount:0});
  const entry=found.get(key);
  if(project){
   entry.refCount++;
   if(!entry.projectNames.includes(project.title))entry.projectNames.push(project.title);
  }
  return entry;
 }
 for(const project of workspace.projects.filter(live)){
  for(const [id,asset] of Object.entries(project.project.assets)){
   const scene=project.project.scenes.find(s=>s.assetId===id);
   add({blobKey:asset.blobKey,kind:'image',name:(scene?.name||project.title)+' · 图片',width:asset.width,height:asset.height},project);
  }
  for(const asset of Object.values(project.project.soundAssets||{})){
   add({blobKey:asset.blobKey,kind:'audio',name:asset.name,duration:asset.duration},project);
  }
 }
 for(const pinned of library){
  const item=metadata(pinned), entry=add(item);
  Object.assign(entry,item,{pinned:true});
 }
 const keywords=String(query).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
 return [...found.values()].filter(item=>{
  if(kind!=='all'&&item.kind!==kind||pinnedOnly&&!item.pinned)return false;
  const corpus=[item.name,...item.projectNames].join(' ').toLocaleLowerCase();
  return keywords.every(term=>corpus.includes(term));
 }).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||a.name.localeCompare(b.name)||a.blobKey.localeCompare(b.blobKey));
}

function allocator(reserved,makeId,prefix){
 let n=0;
 return ()=>{
  for(let i=0;i<16;i++){
   const id=makeId?.()??globalThis.crypto?.randomUUID?.();
   if(validId(id)&&!reserved.has(id)){reserved.add(id);return id;}
  }
  let id;do{id=prefix+'-'+(++n)}while(reserved.has(id));reserved.add(id);return id;
 };
}

/** Pin only metadata. A separate blob write/manifest commit is responsible
 * for verifying the actual immutable media exists in persistent storage. */
export function pinMaterial(workspace,meta,makeId,now=Date.now()){
 const library=validateLibrary(workspace),item=metadata(meta),kinds=knownKinds(workspace);
 if(kinds.has(item.blobKey)&&kinds.get(item.blobKey)!==item.kind)fail('素材类型不匹配');
 if(library.some(entry=>entry.blobKey===item.blobKey&&entry.kind===item.kind))return workspace;
 if(library.length>=MATERIAL_LIMIT)fail('收藏素材最多 300 个');
 if(!validTime(now))fail('收藏时间格式不正确');
 const createId=allocator(new Set(library.map(entry=>entry.id)),makeId,'material');
 const result={...workspace,library:[...library,{id:createId(),...item,pinnedAt:now}]};
 validateLibrary(result);return result;
}

export function unpinMaterial(workspace,blobKey,kind){
 const library=validateLibrary(workspace);
 if(!validHash(blobKey)||!validKind(kind))fail('素材引用格式不正确');
 const result={...workspace,library:library.filter(entry=>entry.blobKey!==blobKey||entry.kind!==kind)};
 validateLibrary(result);return result;
}

function checkData(data,kind){
 if(typeof data!=='string'||data.length>MAX_WORKSPACE_PACKAGE_BYTES)fail('素材内容格式不正确');
 const comma=data.indexOf(',');
 if(comma<0||!(kind==='image'?/^data:image\/[A-Za-z0-9.+_-]+;base64$/:/^data:audio\/[A-Za-z0-9.+_-]+;base64$/).test(data.slice(0,comma)))fail('素材类型不匹配');
 const payload=data.slice(comma+1);
 if(!payload.length||payload.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(payload))fail('素材 Base64 内容不正确');
}
async function verifyBlob(key,data,kind,hashData){
 if(typeof data!=='string')fail('素材缺失：'+key);
 checkData(data,kind);
 if(await hashData(data)!==key)fail('素材校验失败：'+key);
}
const utf8Size=value=>new TextEncoder().encode(value).length;
function packageEnvelope(manifest){
 return {version:1,format:PACKAGE_FORMAT,manifest,blobs:{}};
}
function budget(manifest){
 let size=utf8Size(JSON.stringify(packageEnvelope(manifest)));
 if(size>MAX_WORKSPACE_PACKAGE_BYTES)fail('工作区备份超过 128 MiB');
 return (key,data)=>{
  // ASCII base64 URI and sha256 key cannot require JSON escaping. Account
  // for quotes, colon and separator (one extra byte for first entry is safe).
  size+=key.length+data.length+6;
  if(size>MAX_WORKSPACE_PACKAGE_BYTES)fail('工作区备份超过 128 MiB');
 };
}

/** Portable backup includes live and trashed projects and pinned standalone
 * assets. Every referenced blob is fetched and verified exactly once. */
export async function exportWorkspacePackage(workspace,getBlob,hashData=sha256Data){
 validateLibrary(workspace);
 if(typeof getBlob!=='function')fail('素材读取方法不存在');
 const kinds=knownKinds(workspace), keys=workspaceBlobKeys(workspace), pack=packageEnvelope(clone(workspace)), addBudget=budget(pack.manifest);
 for(const key of keys){
  const data=await getBlob(key);
  if(typeof data!=='string')fail('素材缺失：'+key);
  addBudget(key,data);
  await verifyBlob(key,data,kinds.get(key),hashData);
  pack.blobs[key]=data;
 }
 return pack;
}

// JSON.parse alone silently discards earlier duplicate object keys. Backup
// strings must not hide conflicting project, manifest or blob records. Scan
// validated JSON without inspecting/copying long base64 value strings.
function rejectDuplicateJsonKeys(source){
 const stack=[];
 for(let i=0;i<source.length;i++){
  const ch=source[i];
  if(ch==='{'||ch==='['){stack.push(ch==='{'?new Set():null);continue}
  if(ch==='}'||ch===']'){stack.pop();continue}
  if(ch!=='"')continue;
  const start=i;
  let end=i;
  while(true){
   end=source.indexOf('"',end+1);
   if(end<0)fail('工作区备份格式不正确');
   let n=0;for(let j=end-1;j>start&&source[j]==='\\';j--)n++;
   if(n%2===0)break;
  }
  i=end;
  let next=end+1;while(next<source.length&&/\s/.test(source[next]))next++;
  const keys=stack.at(-1);
  if(keys&&source[next]===':'){
   const key=JSON.parse(source.slice(start,end+1));
   if(keys.has(key))fail('工作区备份含重复记录键');
   keys.add(key);
  }
 }
}

/** Verify a portable package before any modifying storage call. The returned
 * Map deduplicates by hash and contains only manifest-reachable blobs. */
export async function importWorkspacePackage(packageData,hashData=sha256Data){
 let pack=packageData;
 if(typeof pack==='string'){
  if(pack.length>MAX_WORKSPACE_PACKAGE_BYTES||utf8Size(pack)>MAX_WORKSPACE_PACKAGE_BYTES)fail('工作区备份超过 128 MiB');
  const source=pack;try{pack=JSON.parse(source)}catch{fail('工作区备份格式不正确')}
  rejectDuplicateJsonKeys(source);
 }
 if(!record(pack)||pack.version!==1||pack.format!==PACKAGE_FORMAT||!record(pack.blobs)||Object.keys(pack).some(k=>!['version','format','manifest','blobs'].includes(k)))fail('工作区备份格式不正确');
 validateLibrary(pack.manifest);
 const kinds=knownKinds(pack.manifest), keys=workspaceBlobKeys(pack.manifest), supplied=Object.keys(pack.blobs);
 if(supplied.length!==keys.size||supplied.some(key=>!keys.has(key)))fail('工作区备份的素材引用不完整或含未知素材');
 const addBudget=budget(pack.manifest), blobs=new Map();
 for(const key of keys){
  if(!own(pack.blobs,key))fail('素材缺失：'+key);
  const data=pack.blobs[key];
  if(typeof data!=='string')fail('素材缺失：'+key);
  addBudget(key,data);
  await verifyBlob(key,data,kinds.get(key),hashData);
  blobs.set(key,data);
 }
 return {workspace:clone(pack.manifest),blobs};
}

/** Add incoming projects without overwriting any record (including deleted
 * ones). Blob references do not change; pins already present retain current
 * metadata. All checks run before returning the new manifest. */
export function mergeWorkspace(current,incoming,makeId,now=Date.now()){
 const currentLibrary=validateLibrary(current),incomingLibrary=validateLibrary(incoming);
 if(!validTime(now))fail('导入时间格式不正确');
 knownKinds(current);knownKinds(incoming);
 if(current.projects.length+incoming.projects.length>WORKSPACE_PROJECT_LIMIT)fail('合并后项目超过 100 个');
 const projectReserved=new Set([...current.projects,...incoming.projects].map(p=>p.id));
 const projectIds=new Set(current.projects.map(p=>p.id)),createProjectId=allocator(projectReserved,makeId,'project');
 const importedIds=new Map(), projects=[...current.projects];
 for(const source of incoming.projects){
  const id=projectIds.has(source.id)?createProjectId():source.id;
  importedIds.set(source.id,id);projectIds.add(id);
  projects.push({...clone(source),id});
 }
 const libraryReserved=new Set([...currentLibrary,...incomingLibrary].map(entry=>entry.id));
 const libraryIds=new Set(currentLibrary.map(entry=>entry.id)),createMaterialId=allocator(libraryReserved,makeId,'material');
 const pinKeys=new Set(currentLibrary.map(entry=>materialKey(entry.blobKey,entry.kind)));
 const library=[...currentLibrary];
 for(const entry of incomingLibrary){
  const key=materialKey(entry.blobKey,entry.kind);
  if(pinKeys.has(key))continue;
  if(library.length>=MATERIAL_LIMIT)fail('合并后收藏素材超过 300 个');
  const id=libraryIds.has(entry.id)?createMaterialId():entry.id;
  libraryIds.add(id);pinKeys.add(key);
  library.push({...clone(entry),id});
 }
 const activeId=current.activeId??(incoming.activeId==null?null:importedIds.get(incoming.activeId));
 const merged={...current,projects,library,activeId};
 validateLibrary(merged);knownKinds(merged);
 return merged;
}
