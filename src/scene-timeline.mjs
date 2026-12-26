// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// The project clock consists of contiguous scenes, dialogue, then any silence
// necessary to satisfy each scene's minimum length.
export function composeSceneTimeline(scenes, entriesForScene, minimumLength=.5){
 const timeline=[],sceneTimeline=[],items=[];
 let cursor=0;
 for(const scene of scenes){
  const start=cursor;
  for(const entry of entriesForScene(scene)){
   const duration=Math.max(0,Number(entry.duration)||0);
   const dialogue={...entry,sceneId:scene.id,start:cursor,duration};
   timeline.push(dialogue);
   items.push({...dialogue,id:dialogue.clipId,kind:entry.kind==='pause'?'pause':'dialogue'});
   cursor+=duration;
  }
  const target=Math.max(minimumLength,Number(scene.minDuration)||0);
  const gap=Math.max(0,target-(cursor-start));
  // Keep even a zero-size gap in the geometry so trim preview can grow it
  // without replacing the actively captured trim handle's surrounding DOM.
  items.push({kind:'gap',id:'gap:'+scene.id,sceneId:scene.id,start:cursor,duration:gap});
  cursor+=gap;
  sceneTimeline.push({sceneId:scene.id,scene,start,duration:cursor-start,end:cursor});
 }
 return {timeline,sceneTimeline,items,duration:Math.max(minimumLength,cursor)};
}
