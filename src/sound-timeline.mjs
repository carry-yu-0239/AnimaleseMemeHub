// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Audio is an absolute-time overlay; unlike dialogue, overlapping audio clips
// can occupy distinct lanes and never change the movie's total duration.
export function projectSoundLane(clips,videoDuration,pixelsPerSecond){
 const duration=Math.max(0,Number(videoDuration)||0),scale=Math.max(0,Number(pixelsPerSecond)||0);
 const visible=clips.map((clip,index)=>({clip,index,start:Math.max(0,clip.start),end:Math.min(duration,clip.start+clip.duration)})).filter(c=>c.end>c.start)
  .sort((a,b)=>a.start-b.start||a.index-b.index);
 const ends=[],projected=[];
 for(const {clip,start,end} of visible){
  let lane=ends.findIndex(last=>last<=start+1e-8);if(lane<0)lane=ends.length;ends[lane]=end;
  projected.push({...clip,lane,startPx:start*scale,endPx:end*scale,sizePx:(end-start)*scale,visibleDuration:end-start,trimmed:end<clip.start+clip.duration-1e-8});
 }
 return {clips:projected,laneCount:Math.max(1,ends.length),sizePx:duration*scale};
}
export function clampSoundStart(value,videoDuration){
 const max=Math.min(180,Math.max(0,(Number(videoDuration)||0)-.001));
 return Math.round(Math.max(0,Math.min(max,Number(value)||0))*1000)/1000;
}
