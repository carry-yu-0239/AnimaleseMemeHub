// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import {orderedPages} from './clip-order.mjs';
import {activeScene,addScene,bindActiveScene} from './scene-model.mjs';

const own=(object,key)=>object!=null&&Object.hasOwn(object,key);
const copy=value=>JSON.parse(JSON.stringify(value));
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);
const fail=message=>{throw new Error(message)};
const validHold=n=>Number.isFinite(n)&&n>=0&&n<=2.5;
const validPause=n=>Number.isFinite(n)&&n>=.1&&n<=20;
const isPause=(scene,id)=>own(scene.clipPauses,id)&&validPause(scene.clipPauses[id]);

export function extractScript(project){
  return project.scenes.map(scene=>({
    sceneId:scene.id,name:scene.name,
    rows:orderedPages(scene).map(({id,bubble,text})=>({
      clipId:id,roleId:bubble.roleId,speaker:bubble.speaker,text,
      hold:scene.clipHolds?.[id]??bubble.hold??.6,
      kind:isPause(scene,id)?'pause':'dialogue',
      pauseSeconds:isPause(scene,id)?scene.clipPauses[id]:null
    }))
  }));
}

function allocateIdFactory(project,makeId){
  const used=new Set([...Object.keys(project.assets||{}),...Object.keys(project.soundAssets||{}),...(project.soundClips||[]).map(c=>c.id)]);
  for(const scene of project.scenes){
    used.add(scene.id);
    for(const b of scene.bubbles){used.add(b.id);used.add(b.roleId);b.pageIds.forEach(id=>used.add(id));}
  }
  let counter=0;
  return ()=> {
    for(let i=0;i<16;i++){
      const id=makeId?.();
      if(validId(id)&&!used.has(id)){used.add(id);return id;}
    }
    let id;do{id='script-'+(++counter)}while(used.has(id));
    used.add(id);return id;
  };
}

function string(value,label,max,allowBlank=false){
  if(typeof value!=='string'||(!allowBlank&&!value.trim())||value.length>max)fail(label+'格式不正确（最多 '+max+' 字）');
  return value;
}

/**
 * Apply a full script draft transactionally to a fresh project snapshot.
 * Existing scene/clip/role IDs are references, never hints to recreate
 * unknown objects. New entities omit IDs; removals are explicit omissions.
 */
export function applyScript(project,draft,makeId,makeBubble){
  if(!Array.isArray(draft)||draft.length<1||draft.length>60)fail('剧本须包含 1—60 个场景');
  if(typeof makeBubble!=='function')fail('缺少角色创建方法');
  const result=bindActiveScene({...copy(Object.fromEntries(Object.entries(project).filter(([k])=>k!=='assets'&&k!=='soundAssets'))),assets:Object.fromEntries(Object.entries(project.assets||{}).map(([id,a])=>[id,{...a}])),soundAssets:Object.fromEntries(Object.entries(project.soundAssets||{}).map(([id,a])=>[id,{...a}]))},makeId);
  const allocate=allocateIdFactory(result,makeId);
  const scenesById=new Map(result.scenes.map(s=>[s.id,s]));
  const entries=new Map(), roleTemplates=new Map(), speakerRoles=new Map();
  for(const scene of result.scenes)for(const {id,bubble,text} of orderedPages(scene)){
    entries.set(id,{scene,bubble,text,hold:scene.clipHolds?.[id]});
    if(validId(bubble.roleId)){
      if(!roleTemplates.has(bubble.roleId))roleTemplates.set(bubble.roleId,bubble);
      if(!speakerRoles.has(bubble.speaker))speakerRoles.set(bubble.speaker,bubble.roleId);
    }
  }
  const seenScenes=new Set(), seenClips=new Set(), out=[];
  const oldActive=result.activeSceneId;
  const activeTemplate=activeScene(result)?.bubbles[0];
  function getRole(row,entry,scene){
    if(row.roleId!=null&&row.roleId!==''){
      if(!validId(row.roleId)||!roleTemplates.has(row.roleId))fail('找不到角色');
      return row.roleId;
    }
    if(entry&&(!row.speaker||entry.bubble.speaker===row.speaker)&&validId(entry.bubble.roleId))return entry.bubble.roleId;
    const local=scene.bubbles.find(b=>b.speaker===row.speaker&&validId(b.roleId));
    if(local)return local.roleId;
    if(speakerRoles.has(row.speaker))return speakerRoles.get(row.speaker);
    const roleId=allocate();
    const template=copy(makeBubble(scene.bubbles.length));
    template.roleId=roleId;template.speaker=row.speaker;
    roleTemplates.set(roleId,template);speakerRoles.set(row.speaker,roleId);
    return roleId;
  }
  for(const next of draft){
    if(!next||typeof next!=='object'||!Array.isArray(next.rows))fail('场景格式不正确');
    let scene;
    if(next.sceneId!=null&&next.sceneId!==''){
      if(seenScenes.has(next.sceneId)||!scenesById.has(next.sceneId))fail('场景重复或已不存在');
      seenScenes.add(next.sceneId);scene=scenesById.get(next.sceneId);
    }else{
      const prior=out.at(-1)||activeScene(result);scene=addScene(result,allocate,{templateBubble:prior?.bubbles?.[0]||activeTemplate||makeBubble(0)});if(prior){scene.assetId=prior.assetId;for(const k of ['photoFit','filter','digicamStrength','digicamStamp','digicamDate','zoom','photoX','photoY','cameraMotion'])scene[k]=prior[k];if(prior.cameraKeyframes)scene.cameraKeyframes=copy(prior.cameraKeyframes)}
    }
    const sourceBubbles=scene.bubbles;
    scene.name=string(next.name??scene.name,'场景名',40);
    const groups=new Map(), clipOrder=[], clipHolds={}, clipPauses={};
    // Resolve all rows against immutable original templates, not partially
    // reconciled scenes. This also permits rows to move in either direction.
    const rows=next.rows.length?next.rows:[{speaker:sourceBubbles[0]?.speaker||'角色 1',roleId:roleTemplates.has(sourceBubbles[0]?.roleId)?sourceBubbles[0].roleId:undefined,text:'',kind:'dialogue'}];
    for(const row of rows){
      if(!row||typeof row!=='object')fail('台词格式不正确');
      const supplied=row.clipId!=null&&row.clipId!=='';
      if(supplied&&(seenClips.has(row.clipId)||!entries.has(row.clipId)))fail('片段重复或已不存在');
      const entry=supplied?entries.get(row.clipId):null;
      if(supplied)seenClips.add(row.clipId);
      const kind=row.kind??'dialogue';
      if(kind!=='dialogue'&&kind!=='pause')fail('片段类型不正确');
      const speaker=string(row.speaker||entry?.bubble.speaker||sourceBubbles[0]?.speaker||'角色 1','角色名',30);
      const roleId=getRole({...row,speaker},entry,scene);
      const text=kind==='pause'?'':string(row.text??entry?.text??'','台词',500,true);
      const id=supplied?row.clipId:allocate();
      if(kind==='pause'&&!validPause(row.pauseSeconds))fail('停顿须为 0.1—20 秒');
      if(row.hold!=null&&!validHold(row.hold))fail('尾停须为 0—2.5 秒');
      let bubble=groups.get(roleId);
      if(!bubble){
        if(groups.size>=40)fail('每个场景最多 40 个角色');
        // Prefer the target scene role, then the moving clip's original
        // bubble, then a template from another scene/new role.
        const local=sourceBubbles.find(b=>b.roleId===roleId);
        const template=local||(entry?.bubble.roleId===roleId?entry.bubble:roleTemplates.get(roleId));
        bubble=copy(template);
        bubble.id=local?local.id:allocate();
        bubble.roleId=roleId;bubble.speaker=speaker;bubble.pages=[];bubble.pageIds=[];
        groups.set(roleId,bubble);
      }else if(bubble.speaker!==speaker)fail('同一场景中的同一角色名称须一致');
      if(bubble.pages.length>=30)fail('每个角色最多 30 个片段');
      bubble.pages.push(text);bubble.pageIds.push(id);clipOrder.push(id);
      const originalHold=entry?.hold;
      const requestedHold=row.hold??originalHold;
      // An unchanged effective hold keeps its original override status.
      // If changing role/scene default would alter duration, keep the value.
      if(requestedHold!=null&&(originalHold!=null||requestedHold!==bubble.hold))clipHolds[id]=requestedHold;
      if(kind==='pause')clipPauses[id]=row.pauseSeconds;
    }
    out.push({...scene,bubbles:[...groups.values()],clipOrder,clipHolds,clipPauses});
  }
  result.scenes=out;
  result.activeSceneId=out.some(s=>s.id===oldActive)?oldActive:out[0].id;
  const referenced=new Set(out.map(s=>s.assetId));
  for(const scene of project.scenes)if(scene.assetId&&!referenced.has(scene.assetId))delete result.assets[scene.assetId];
  return bindActiveScene(result,makeId);
}

/** Plain-text input never deletes existing rows. Its output is an appendable draft. */
export function parseScriptText(text,defaultRole='角色 1'){
  if(typeof text!=='string')fail('请输入剧本文字');
  string(defaultRole,'角色名',30);
  const scenes=[];
  let scene;
  let lastSpeaker=defaultRole;
  const start=name=>{
    if(scenes.length>=60)fail('剧本最多 60 个场景');
    scene={name:string(name,'场景名',40),rows:[]};
    scenes.push(scene);
  };
  for(const raw of text.split(/\r?\n/)){
    const line=raw.trim();
    if(!line)continue;
    const heading=line.match(/^\[\s*场景(?:\s+|[:：]\s*)(.+?)\s*\]$/);
    if(heading){start(heading[1]);continue}
    const pause=line.match(/^\[\s*停顿(?:\s+|[:：]\s*)([^\]]+?)\s*\]$/);
    if(!scene)start('场景 1');
    if(pause){
      const seconds=Number(pause[1]);
      if(!validPause(seconds))fail('停顿须为 0.1—20 秒');
      scene.rows.push({speaker:lastSpeaker,text:'',kind:'pause',pauseSeconds:seconds});
      continue;
    }
    const dialogue=line.match(/^([^:：]+)[:：](.*)$/);
    const speaker=dialogue?dialogue[1].trim():lastSpeaker;
    const content=dialogue?dialogue[2].trimStart():line;
    string(speaker,'角色名',30);string(content,'台词',500,true);
    lastSpeaker=speaker;
    scene.rows.push({speaker,text:content,kind:'dialogue',pauseSeconds:null});
  }
  return scenes;
}
