// SPDX-License-Identifier: LicenseRef-MITNC-1.1

export const MAX_SOUND_ASSETS=40;
export const MAX_SOUND_CLIPS=100;
export const MAX_SOUND_DATA_BYTES=12*1024*1024;
const MAX_CLIP_SECONDS=180;
const own=(o,k)=>o!=null&&Object.hasOwn(o,k);
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);
const finite=(n,min,max=Infinity)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
function audioData(data){
 if(typeof data!=='string'||data.length>MAX_SOUND_DATA_BYTES)return false;
 const comma=data.indexOf(',');
 if(comma<0||!/^data:audio\/[a-zA-Z0-9.+_-]+;base64$/.test(data.slice(0,comma)))return false;
 const payload=data.slice(comma+1);
 return payload.length>0&&payload.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(payload);
}
const validName=name=>typeof name==='string'&&name.trim().length>0&&name.length<=200;
function error(message){throw new Error(message);}
function globalIds(project){
 const ids=new Set(Object.keys(project.assets||{}).filter(validId));
 for(const scene of project.scenes||[]){
  ids.add(scene.id);
  for(const bubble of scene.bubbles||[]) for(const id of [bubble.id,bubble.roleId,...(bubble.pageIds||[])])if(validId(id))ids.add(id);
 }
 return ids;
}
function allIds(project){
 return new Set([...globalIds(project),...Object.keys(project.soundAssets||{}),...(project.soundClips||[]).map(c=>c.id)]);
}
function allocator(reserved,makeId){
 let index=0;
 return prefix=>{
  for(let i=0;i<16;i++){
   const id=makeId?.();if(validId(id)&&!reserved.has(id)){reserved.add(id);return id;}
  }
  let id;do{id='sound-'+prefix+'-'+(++index)}while(reserved.has(id));
  reserved.add(id);return id;
 };
}
function assetIsValid(asset){return asset&&audioData(asset.data)&&validName(asset.name)&&finite(asset.duration,0)&&asset.duration>0;}
function clipIsValid(clip,assets){
 const asset=own(assets,clip.assetId)?assets[clip.assetId]:null;
 return !!asset&&finite(clip.start,0,180)&&finite(clip.offset,0)&&finite(clip.duration,0,MAX_CLIP_SECONDS)
  &&clip.duration>0&&clip.offset+clip.duration<=asset.duration
  &&finite(clip.gain,0,1.5)&&finite(clip.fadeIn,0,clip.duration/2)&&finite(clip.fadeOut,0,clip.duration/2);
}
function dataBytes(assets){return Object.values(assets).reduce((sum,a)=>sum+a.data.length,0);}

export function soundAsset(project,id){return own(project.soundAssets,id)?project.soundAssets[id]:null;}

/** Validate an imported soundtrack atomically. Asset URLs are deduplicated
 * and references remapped, but no invalid clip/reference is silently lost. */
export function normalizeSoundtrack(project,raw,makeId){
 const rawAssets=raw.soundAssets??{}, rawClips=raw.soundClips??[];
 if(!rawAssets||typeof rawAssets!=='object'||Array.isArray(rawAssets)||!Array.isArray(rawClips))error('音轨数据格式不正确');
 if(Object.keys(rawAssets).length>MAX_SOUND_ASSETS||rawClips.length>MAX_SOUND_CLIPS)error('音轨数量超出上限');
 const reserved=new Set([...globalIds(project),...Object.keys(rawAssets).filter(validId),...rawClips.map(c=>c?.id).filter(validId)]);
 const allocate=allocator(reserved,makeId), seen=globalIds(project), ids=new Map(), byData=new Map();
 const assets=Object.create(null), clips=[];
 function assign(id,prefix){
  if(validId(id)&&!seen.has(id)){seen.add(id);return id}
  const next=allocate(prefix);seen.add(next);return next;
 }
 let bytes=0;
 for(const [oldId,asset] of Object.entries(rawAssets)){
  if(!assetIsValid(asset))error('音频素材格式不正确');
  let id=byData.get(asset.data);
  if(id){
   // Metadata differences from repeated decode are harmless; keep enough
   // source duration for all references to the identical immutable audio.
   assets[id].duration=Math.max(assets[id].duration,asset.duration);
  }else{
   id=assign(oldId,'asset');
   assets[id]={data:asset.data,name:asset.name,duration:asset.duration};
   byData.set(asset.data,id);
   bytes+=asset.data.length;
   if(bytes>MAX_SOUND_DATA_BYTES)error('音频素材总大小超过 12 MiB');
  }
  ids.set(oldId,id);
 }
 for(const rawClip of rawClips){
  if(!rawClip||typeof rawClip!=='object'||!ids.has(rawClip.assetId))error('音频片段找不到素材');
  const {start,offset,duration,gain,fadeIn,fadeOut}=rawClip;
  const oldAsset=rawAssets[rawClip.assetId];
  const clip={id:assign(rawClip.id,'clip'),assetId:ids.get(rawClip.assetId),start,offset,duration,gain,fadeIn,fadeOut};
  // Validate the original reference too: deduplication cannot legitimize
  // a span extending beyond its declared source.
  if(!clipIsValid(clip,assets)||offset+duration>oldAsset.duration)error('音频片段时间或音量不正确');
  clips.push(clip);
 }
 project.soundAssets=assets;project.soundClips=clips;
 return project;
}

/** Import a sound and insert a playable clip. All validation precedes mutation. */
export function addSound(project,{data,name,duration,start=0,offset=0,maxDuration=MAX_CLIP_SECONDS},makeId){
 const asset={data,name,duration};
 if(!assetIsValid(asset)||!finite(start,0,180)||!finite(offset,0)||offset>=duration||!finite(maxDuration,0)||maxDuration===0)error('音频素材或插入位置不正确');
 const oldAssets=project.soundAssets||{}, oldClips=project.soundClips||[];
 if(oldClips.length>=MAX_SOUND_CLIPS)error('音频片段最多 100 个');
 let id=Object.keys(oldAssets).find(key=>oldAssets[key].data===data);
 if(!id&&(Object.keys(oldAssets).length>=MAX_SOUND_ASSETS||dataBytes(oldAssets)+data.length>MAX_SOUND_DATA_BYTES))error('音频素材超出数量或大小上限');
 const allocate=allocator(allIds(project),makeId);
 const newAsset=!id;
 if(newAsset)id=allocate('asset');
 let clipDuration=Math.min(MAX_CLIP_SECONDS,maxDuration,duration-offset);
 if(offset+clipDuration>duration)clipDuration-=Number.EPSILON*duration;
 if(!(clipDuration>0))error('音频片段时长不正确');
 const clip={id:allocate('clip'),assetId:id,start,offset,duration:clipDuration,gain:1,fadeIn:0,fadeOut:0};
 if(!project.soundAssets)project.soundAssets=Object.create(null);
 if(!project.soundClips)project.soundClips=[];
 if(newAsset)project.soundAssets[id]=asset;
 else if(project.soundAssets[id].duration<duration)project.soundAssets[id]={...project.soundAssets[id],duration};
 project.soundClips.push(clip);
 return clip;
}

/** Apply an atomic patch; a duration shrink adapts previously set fades. */
export function updateSound(project,id,patch){
 const clip=(project.soundClips||[]).find(c=>c.id===id);
 if(!clip||!patch||typeof patch!=='object')return false;
 const next={...clip};
 for(const key of ['start','offset','duration','gain','fadeIn','fadeOut'])if(own(patch,key))next[key]=patch[key];
 if(own(patch,'duration')&&finite(next.duration,0,MAX_CLIP_SECONDS)){
  if(!own(patch,'fadeIn'))next.fadeIn=Math.min(next.fadeIn,next.duration/2);
  if(!own(patch,'fadeOut'))next.fadeOut=Math.min(next.fadeOut,next.duration/2);
 }
 if(!clipIsValid(next,project.soundAssets))return false;
 if(Object.keys(next).every(key=>next[key]===clip[key]))return false;
 Object.assign(clip,next);
 return true;
}

export function duplicateSound(project,id,makeId){
 const source=(project.soundClips||[]).find(c=>c.id===id);
 if(!source||project.soundClips.length>=MAX_SOUND_CLIPS)return null;
 const duplicate={...source,id:allocator(allIds(project),makeId)('clip')};
 project.soundClips.splice(project.soundClips.indexOf(source)+1,0,duplicate);
 return duplicate;
}
export function removeSound(project,id){
 const index=(project.soundClips||[]).findIndex(c=>c.id===id);
 if(index<0)return false;
 const [clip]=project.soundClips.splice(index,1);
 if(!project.soundClips.some(c=>c.assetId===clip.assetId))delete project.soundAssets[clip.assetId];
 return true;
}

/** Video duration only limits audibility, never mutates or retimes the score. */
export function audibleSoundClips(project,videoDuration){
 if(!finite(videoDuration,0)||videoDuration<=0)return [];
 return (project.soundClips||[]).flatMap(clip=>{
  const duration=Math.min(clip.duration,videoDuration-clip.start);
  if(duration<=0||!soundAsset(project,clip.assetId))return [];
  return [{...clip,duration,fadeIn:Math.min(clip.fadeIn,duration/2),fadeOut:Math.min(clip.fadeOut,duration/2)}];
 });
}
