// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import { normalizeClipOrder, orderedPages } from './clip-order.mjs';
import { normalizeSoundtrack } from './sound-project.mjs';
import { normalizeCameraKeyframes } from './camera-motion.mjs';

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
  && !['__proto__', 'constructor', 'prototype'].includes(id);
const imageData = data => typeof data === 'string' && data.startsWith('data:image/');
const dimension = n => Number.isFinite(n) && n > 0 ? n : 0;
const copy = value => JSON.parse(JSON.stringify(value));
const own = (value, key) => value && Object.hasOwn(value, key);
const cloneBubble = bubble => copy(bubble);

const localKeys = ['photoFit','filter','digicamStrength','digicamStamp','digicamDate',
  'zoom','photoX','photoY','bubbles','clipOrder','clipHolds','clipPauses','cameraMotion','cameraKeyframes'];
const globalKeys = ['title','ratio','sourceWidth','sourceHeight','anim','loop','mode'];
const sceneDefaults = {photoFit:'contain',filter:'none',digicamStrength:80,digicamStamp:true,
  digicamDate:'2004-06-18',zoom:100,photoX:50,photoY:50,cameraMotion:'none',minDuration:1.2,transition:'cut',clipPauses:{}};
const fallbackBubble = () => ({speaker:'角色 1',pages:[''],x:.5,y:.28,width:.38,rotation:0,
  mirror:false,style:'line1',color:'#282a25',fontSize:100,personality:'normal',hz:425,rate:10,
  volume:90,soundEnabled:true,motion:'pop',hold:.6});

function fresh(reserved, makeId, prefix) {
  for (let i = 0; i < 16; i++) {
    const id = makeId?.();
    if (validId(id) && !reserved.has(id)) { reserved.add(id); return id; }
  }
  let n = 1;
  while (reserved.has(prefix + '-' + n)) n++;
  const id = prefix + '-' + n;
  reserved.add(id);
  return id;
}

function reservedIds(project) {
  const ids = new Set([...Object.keys(project.assets || {}),...Object.keys(project.soundAssets || {}),...(Array.isArray(project.soundClips) ? project.soundClips.map(c=>c?.id) : [])].filter(validId));
  for (const scene of project.scenes || []) {
    if (validId(scene.id)) ids.add(scene.id);
    for (const b of scene.bubbles || []) {
      for (const id of [b.id,b.roleId,...(Array.isArray(b.pageIds) ? b.pageIds : [])])
        if (validId(id)) ids.add(id);
    }
  }
  return ids;
}

function sceneById(project, id) { return project.scenes.find(scene => scene.id === id); }
export function activeScene(project) {
  return sceneById(project, project.activeSceneId) || project.scenes[0] || null;
}

export function assetFor(project, sceneId = project.activeSceneId) {
  const scene = sceneById(project, sceneId);
  return scene && own(project.assets, scene.assetId) ? project.assets[scene.assetId] : null;
}

function internAsset(project, data, width, height, makeId, preferredId, reserved = reservedIds(project)) {
  if (!imageData(data)) return null;
  for (const [id, asset] of Object.entries(project.assets)) {
    if (asset.data === data) {
      if (!asset.width) asset.width = dimension(width);
      if (!asset.height) asset.height = dimension(height);
      return id;
    }
  }
  const id = validId(preferredId) && !own(project.assets, preferredId)
    ? preferredId : fresh(reserved, makeId, 'asset');
  reserved.add(id);
  project.assets[id] = {data,width:dimension(width),height:dimension(height)};
  return id;
}

function deleteUnusedAsset(project, id) {
  if (id && !project.scenes.some(s => s.assetId === id)) delete project.assets[id];
}

export function setScenePhoto(project, sceneId, data, width, height, makeId) {
  const scene = sceneById(project, sceneId);
  if (!scene || (data != null && !imageData(data))) return null;
  const previous = scene.assetId;
  scene.assetId = internAsset(project, data, width, height, makeId);
  if (previous !== scene.assetId) deleteUnusedAsset(project, previous);
  return scene.assetId;
}

/** Non-enumerable adapter for legacy UI: snapshots contain scene data once. */
export function bindActiveScene(project, makeId) {
  for (const key of localKeys) {
    Object.defineProperty(project, key, {
      enumerable:false, configurable:true,
      get() { return activeScene(this)?.[key]; },
      set(value) { const scene = activeScene(this); if (scene) scene[key] = value; }
    });
  }
  Object.defineProperty(project, 'photo', {
    enumerable:false, configurable:true,
    get() { return assetFor(this, activeScene(this)?.id)?.data ?? null; },
    set(data) {
      const scene = activeScene(this);
      if (scene) setScenePhoto(this, scene.id, data, 0, 0, makeId);
    }
  });
  return project;
}

function localFrom(legacy) {
  const fields = {...sceneDefaults};
  for (const key of localKeys) if (own(legacy,key)) fields[key] = legacy[key];
  return fields;
}
function normalizeDuration(n) {
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 3600) : sceneDefaults.minDuration;
}

export function normalizeSceneProject(raw, makeId, normalizeLegacy) {
  if (!raw || typeof raw !== 'object' || typeof normalizeLegacy !== 'function') throw Error('项目文件格式不正确');
  if (raw.version != null && raw.version !== 1 && raw.version !== 2) throw Error('不支持该项目版本');
  const v2 = raw.version === 2;
  if (v2 && (!Array.isArray(raw.scenes) || !raw.scenes.length)) throw Error('项目文件格式不正确');

  const rawScenes = v2 ? raw.scenes : [raw];
  const prepared = rawScenes.map(s => {
    if (!s || typeof s !== 'object') throw Error('场景格式不正确');
    const asset = v2 && validId(s.assetId) && own(raw.assets,s.assetId) ? raw.assets[s.assetId] : null;
    // Do not mutate the caller's input or share mutable arrays with snapshots.
    const sceneRaw = copy(s);
    if (v2) {
      for (const key of globalKeys) sceneRaw[key] = raw[key];
      sceneRaw.photo = imageData(asset?.data) ? asset.data : s.photo;
    }
    return {raw:s, legacy:normalizeLegacy(sceneRaw), asset};
  });

  const project = {version:2,...Object.fromEntries(globalKeys.map(k => [k, prepared[0].legacy[k]])),
    scenes:[], assets:Object.create(null), activeSceneId:null};
  project.sourceWidth = dimension(raw.sourceWidth);
  project.sourceHeight = dimension(raw.sourceHeight);
  const reserved = reservedIds({scenes:prepared.map(p => ({...p.legacy,id:p.raw.id})), assets:v2 ? raw.assets : {},soundAssets:raw.soundAssets,soundClips:raw.soundClips});
  const seen = new Set(), assetRemap = new Map(), roleRemap = new Map(), sceneRemap = new Map();

  if (v2 && raw.assets && typeof raw.assets === 'object' && !Array.isArray(raw.assets)) {
    for (const [oldId, asset] of Object.entries(raw.assets)) {
      if (!imageData(asset?.data)) continue;
      const id = internAsset(project,asset.data,asset.width,asset.height,makeId,oldId,reserved);
      assetRemap.set(oldId,id); seen.add(id);
    }
  }
  function assign(id, prefix) {
    if (validId(id) && !seen.has(id)) { seen.add(id); reserved.add(id); return id; }
    const generated = fresh(reserved,makeId,prefix); seen.add(generated); return generated;
  }

  for (const [i, {raw:s,legacy,asset}] of prepared.entries()) {
    normalizeClipOrder(legacy,makeId);
    const id = assign(v2 ? s.id : null,'scene');
    if (!sceneRemap.has(s.id)) sceneRemap.set(s.id,id);
    let assetId = assetRemap.get(s.assetId) ?? null;
    if (!assetId && imageData(legacy.photo)) {
      assetId = internAsset(project,legacy.photo,asset?.width || raw.sourceWidth,asset?.height || raw.sourceHeight,makeId,null,reserved);
      seen.add(assetId);
    }
    const scene = { ...localFrom(legacy), id, name:String(v2 ? s.name || '场景 '+(i+1) : '场景 1').slice(0,40),
      assetId,minDuration:normalizeDuration(v2 ? s.minDuration : undefined),
      transition:typeof s.transition === 'string' && s.transition ? s.transition.slice(0,30) : 'cut' };
    if (own(s,'cameraKeyframes') || scene.cameraMotion==='custom') scene.cameraKeyframes=normalizeCameraKeyframes(s.cameraKeyframes,scene);
    else delete scene.cameraKeyframes;
    const pageRemap = new Map(), rolesInScene = new Set();
    for (const b of scene.bubbles) {
      b.id = assign(b.id,'bubble');
      const originalRole = b.roleId;
      let role = validId(originalRole) ? roleRemap.get(originalRole) : null;
      if (!role && validId(originalRole)) {
        role = assign(originalRole,'role');
        roleRemap.set(originalRole,role);
      }
      if (!role || rolesInScene.has(role)) role = assign(null,'role');
      b.roleId = role;
      rolesInScene.add(role);
      b.pageIds = b.pageIds.map(old => {
        const pageId = assign(old,'page');
        if (!pageRemap.has(old)) pageRemap.set(old,pageId);
        return pageId;
      });
    }
    scene.clipOrder = legacy.clipOrder.map(old => pageRemap.get(old)).filter(Boolean);
    scene.clipHolds = Object.fromEntries(Object.entries(legacy.clipHolds || {})
      .filter(([old,v]) => pageRemap.has(old) && Number.isFinite(v))
      .map(([old,v]) => [pageRemap.get(old),v]));
    scene.clipPauses = Object.fromEntries(Object.entries(s.clipPauses || {}).filter(([old,v]) => pageRemap.has(old) && Number.isFinite(v) && v >= .1 && v <= 20).map(([old,v]) => [pageRemap.get(old),v]));
    normalizeClipOrder(scene,makeId);
    project.scenes.push(scene);
  }
  project.activeSceneId = sceneRemap.get(raw.activeSceneId) || project.scenes[0].id;
  const asset = assetFor(project, project.scenes[0].id);
  project.sourceWidth ||= asset?.width || 0;
  project.sourceHeight ||= asset?.height || 0;
  normalizeSoundtrack(project,raw,makeId);
  return bindActiveScene(project, makeId);
}

function blankBubble(template, reserved, makeId, keepRole = true) {
  const b = cloneBubble(template || fallbackBubble());
  b.id = fresh(reserved,makeId,'bubble');
  b.roleId = keepRole && validId(b.roleId) ? b.roleId : fresh(reserved,makeId,'role');
  b.pages = [''];
  b.pageIds = [fresh(reserved,makeId,'page')];
  return b;
}

export function addScene(project,makeId,{afterId,photoData,width,height,templateBubble}={}) {
  const active = activeScene(project), reserved = reservedIds(project);
  const bubble = blankBubble(templateBubble || active?.bubbles[0],reserved,makeId);
  const scene = {...sceneDefaults,id:fresh(reserved,makeId,'scene'),name:'场景 '+(project.scenes.length+1),
    assetId:null,bubbles:[bubble],clipOrder:[...bubble.pageIds],clipHolds:{},clipPauses:{}};
  const index = project.scenes.findIndex(s => s.id === (afterId ?? active?.id));
  project.scenes.splice(index < 0 ? project.scenes.length : index+1,0,scene);
  if (imageData(photoData)) setScenePhoto(project,scene.id,photoData,width,height,makeId);
  project.activeSceneId = scene.id;
  return scene;
}

function assignNewBubbleIds(scene, reserved, makeId) {
  const pageRemap = new Map();
  for (const bubble of scene.bubbles) {
    bubble.id = fresh(reserved,makeId,'bubble');
    if (!validId(bubble.roleId)) bubble.roleId = fresh(reserved,makeId,'role');
    bubble.pageIds = bubble.pageIds.map(old => {
      const id = fresh(reserved,makeId,'page'); pageRemap.set(old,id); return id;
    });
  }
  scene.clipOrder = scene.clipOrder.map(id => pageRemap.get(id));
  scene.clipHolds = Object.fromEntries(Object.entries(scene.clipHolds || {}).filter(([id]) => pageRemap.has(id)).map(([id,v]) => [pageRemap.get(id),v]));
  scene.clipPauses = Object.fromEntries(Object.entries(scene.clipPauses || {}).filter(([id]) => pageRemap.has(id)).map(([id,v]) => [pageRemap.get(id),v]));
}

export function duplicateScene(project,sceneId,makeId) {
  const src = sceneById(project,sceneId);
  if (!src) return null;
  const reserved = reservedIds(project), scene = copy(src);
  scene.id = fresh(reserved,makeId,'scene');
  scene.name = (src.name + ' 副本').slice(0,40);
  assignNewBubbleIds(scene,reserved,makeId);
  project.scenes.splice(project.scenes.indexOf(src)+1,0,scene);
  project.activeSceneId = scene.id;
  return scene;
}

export function removeScene(project,sceneId) {
  const index = project.scenes.findIndex(s => s.id === sceneId);
  if (index < 0 || project.scenes.length <= 1) return false;
  const [removed] = project.scenes.splice(index,1);
  if (project.activeSceneId === sceneId) project.activeSceneId = project.scenes[Math.min(index,project.scenes.length-1)].id;
  deleteUnusedAsset(project,removed.assetId);
  return true;
}

export function moveScene(project,sourceId,targetId,after=false) {
  if (sourceId === targetId) return false;
  const from = project.scenes.findIndex(s=>s.id===sourceId), target = project.scenes.findIndex(s=>s.id===targetId);
  if (from < 0 || target < 0) return false;
  const destination = target + (after ? 1:0) - (from < target ? 1:0);
  if (destination === from) return false;
  const [scene] = project.scenes.splice(from,1);
  project.scenes.splice(destination,0,scene);
  return true;
}

function deleteDialogue(scene,bubble,index,reserved,makeId) {
  const clipId = bubble.pageIds[index];
  bubble.pages.splice(index,1); bubble.pageIds.splice(index,1);
  scene.clipOrder = scene.clipOrder.filter(id=>id!==clipId);
  delete scene.clipHolds[clipId];
  if(scene.clipPauses) delete scene.clipPauses[clipId];
  if (!bubble.pages.length) {
    if (scene.bubbles.length > 1) scene.bubbles.splice(scene.bubbles.indexOf(bubble),1);
    else {
      const id = fresh(reserved,makeId,'page');
      bubble.pages = ['']; bubble.pageIds = [id]; scene.clipOrder.push(id);
    }
  }
}

/** Move rather than copy a clip, retaining clip ID, local hold, text and voice. */
export function moveDialogue(project,sourceSceneId,clipId,targetSceneId,makeId,afterClipId) {
  const source = sceneById(project,sourceSceneId), target = sceneById(project,targetSceneId);
  if (!source || !target || source===target) return false;
  const entry = orderedPages(source).find(p=>p.id===clipId);
  if (!entry) return false;
  const reserved = reservedIds(project), b = entry.bubble;
  const role = validId(b.roleId) ? b.roleId : fresh(reserved,makeId,'role');
  // Keep the voice immutable for the moving clip: only reuse a role bubble
  // when appearance/voice properties match, otherwise create its own bubble.
  let destination = target.bubbles.find(other=>other.roleId===role && equivalentBubble(other,b));
  if (destination ? destination.pages.length>=30 : target.bubbles.length>=40) return false;
  if (!destination) {
    destination = cloneBubble(b);
    destination.id = fresh(reserved,makeId,'bubble');
    destination.roleId = target.bubbles.some(other=>other.roleId===role) ? fresh(reserved,makeId,'role') : role;
    destination.pages = []; destination.pageIds = [];
    target.bubbles.push(destination);
  }
  b.roleId = role;
  destination.pages.push(entry.text); destination.pageIds.push(clipId);
  const anchor = target.clipOrder.indexOf(afterClipId);
  target.clipOrder.splice(anchor>=0 ? anchor+1 : target.clipOrder.length,0,clipId);
  if (own(source.clipHolds,clipId)) target.clipHolds[clipId] = source.clipHolds[clipId];
  if (own(source.clipPauses,clipId)) (target.clipPauses ||= {})[clipId] = source.clipPauses[clipId];
  deleteDialogue(source,b,entry.index,reserved,makeId);
  return true;
}

function equivalentBubble(a,b) {
  // Ignore identity and dialogue; every other field (voice, styling, layout)
  // is meaningful and should survive a cross-scene move.
  const strip = x => Object.fromEntries(Object.entries(x).filter(([k])=>!['id','roleId','pages','pageIds'].includes(k)).sort(([a],[b])=>a.localeCompare(b)));
  return JSON.stringify(strip(a))===JSON.stringify(strip(b));
}

/** Split AFTER a clip, retaining original clip identities and asset reference. */
export function splitScene(project,sceneId,afterClipId,makeId) {
  const source = sceneById(project,sceneId);
  if (!source) return null;
  const boundary = source.clipOrder.indexOf(afterClipId);
  if (boundary<0 || boundary>=source.clipOrder.length-1) return null;
  const reserved = reservedIds(project), suffix = source.clipOrder.slice(boundary+1);
  const suffixSet = new Set(suffix), target = copy(source);
  target.id = fresh(reserved,makeId,'scene'); target.name = (source.name+' · 续').slice(0,40);
  target.bubbles=[]; target.clipOrder=suffix; target.clipHolds={}; target.clipPauses={};
  const remain = [];
  for (const bubble of source.bubbles) {
    const left=[], right=[];
    bubble.pageIds.forEach((id,index)=>(suffixSet.has(id)?right:left).push({id,text:bubble.pages[index]}));
    if (!validId(bubble.roleId)) bubble.roleId=fresh(reserved,makeId,'role');
    if (right.length) {
      const next = cloneBubble(bubble);
      next.id = fresh(reserved,makeId,'bubble');
      next.pages = right.map(p=>p.text); next.pageIds=right.map(p=>p.id);
      target.bubbles.push(next);
    }
    if (left.length) {
      bubble.pages=left.map(p=>p.text); bubble.pageIds=left.map(p=>p.id);
      remain.push(bubble);
    }
  }
  for (const id of suffix) if (own(source.clipHolds,id)) {
    target.clipHolds[id]=source.clipHolds[id]; delete source.clipHolds[id];
  }
  for (const id of suffix) if (own(source.clipPauses,id)) {
    target.clipPauses[id]=source.clipPauses[id]; delete source.clipPauses[id];
  }
  source.bubbles = remain; source.clipOrder = source.clipOrder.slice(0,boundary+1);
  // The original transition belongs to the original outgoing boundary.
  source.transition = 'cut';
  project.scenes.splice(project.scenes.indexOf(source)+1,0,target);
  project.activeSceneId = target.id;
  return target;
}
