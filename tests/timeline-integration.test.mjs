// Real built-editor browser integration. Optional Playwright harness as in timeline-drag.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;
try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build the editor and provide the optional Playwright harness':false;
async function setup(t,viewport){
 const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport});const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url.href);
 await page.waitForFunction(()=>!document.querySelector('main').inert&&document.querySelector('#timelineTrack')?.dataset.pixelsPerSecond);
 return {page,errors};
}
async function assertGeometry(page, expectVertical){
 await page.waitForTimeout(100);
 const g=await page.evaluate(()=>{
  const root=document.querySelector('#timelineTrack'),clips=document.querySelector('#clips'),sceneTrack=document.querySelector('#sceneTrack'),r=clips.getBoundingClientRect(),vertical=getComputedStyle(clips).flexDirection==='column';
  const origin=vertical?r.top:r.left,scroll=vertical?clips.scrollTop:clips.scrollLeft;
  const measure=(list,base=origin,pos=scroll)=>[...list].map(e=>{const b=e.getBoundingClientRect();return {id:e.dataset.clipId||e.dataset.gapId,scene:e.dataset.sceneId,start:+e.dataset.startSeconds,duration:+e.dataset.durationSeconds,offset:(vertical?b.top:b.left)-base+pos,size:vertical?b.height:b.width}});
  const cards=measure(clips.querySelectorAll('.clip')),gaps=measure(clips.querySelectorAll('.timeline-gap'));
  const sceneRect=sceneTrack.getBoundingClientRect(),sceneScroll=vertical?sceneTrack.scrollTop:sceneTrack.scrollLeft,scenes=measure(sceneTrack.querySelectorAll('.scene-card'),vertical?sceneRect.top:sceneRect.left,sceneScroll);
  const ruler=document.querySelector('#timeRuler'),rr=ruler.getBoundingClientRect(),head=document.querySelector('#timelinePlayhead');
  const ticks=[...ruler.querySelectorAll('span')].map(e=>{const x=e.getBoundingClientRect(),p=parseFloat(e.style.getPropertyValue('--tick'));return {expected:p,actual:(vertical?x.top-rr.top:x.left-rr.left)+(e.classList.contains('first')?0:(vertical?x.height:x.width)/2)}});
  return {vertical,cards,gaps,scenes,sceneScroll,scale:+root.dataset.pixelsPerSecond,offset:scroll,rulerOffset:(vertical?rr.top:ruler.getBoundingClientRect().left)-origin,head:parseFloat(head.style.getPropertyValue('--head-pos')),ticks};
 });
 assert.equal(g.vertical,expectVertical);assert.ok(g.scale>0);assert.ok(g.cards.length>=1);
 for(const c of [...g.cards,...g.gaps,...g.scenes]){assert.ok(Math.abs(c.offset-c.start*g.scale)<1.1,JSON.stringify(c));assert.ok(Math.abs(c.size-c.duration*g.scale)<.3,JSON.stringify(c))}
 assert.ok(Math.abs(g.rulerOffset+g.offset)<1.1,JSON.stringify(g));assert.ok(Math.abs(g.sceneScroll-g.offset)<1.1,JSON.stringify(g));
 for(const tick of g.ticks)assert.ok(Math.abs(tick.actual-tick.expected)<1.1,JSON.stringify(tick));
 return g;
}
test('ruler, playhead and true-duration cards remain aligned across zoom, scroll and orientation',{skip},async t=>{
 const {page,errors}=await setup(t,{width:1440,height:900});
 await assertGeometry(page,false);
 await page.locator('#timelineZoom').click();await page.locator('#timelineZoom').click();
 let g=await assertGeometry(page,false);
 await page.evaluate(()=>{const e=document.querySelector('#clips');e.scrollLeft=250;e.dispatchEvent(new Event('scroll'));const seek=document.querySelector('#seek');seek.value=400;seek.dispatchEvent(new Event('input',{bubbles:true}))});
 g=await assertGeometry(page,false);
 const total=g.scenes.reduce((n,c)=>n+c.duration,0);
 assert.ok(Math.abs(g.head-(total*.4*g.scale-g.offset))<1.1);
 for(const viewport of [{width:390,height:844},{width:844,height:390},{width:568,height:320}]){
  await page.setViewportSize(viewport);await assertGeometry(page,viewport.width>viewport.height);
 }
 assert.deepEqual(errors,[]);
});
test('trim previews exact geometry then commits and is undoable',{skip},async t=>{
 const {page,errors}=await setup(t,{width:1440,height:900});
 await page.locator('#timelineZoom').click();await page.locator('#timelineZoom').click();
 const before=await assertGeometry(page,false),trim=page.locator('.clip-trim:visible').first();
 await trim.scrollIntoViewIfNeeded();const box=await trim.boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
 await page.mouse.move(box.x+box.width/2+before.scale*.3,box.y+box.height/2,{steps:6});
 const during=await assertGeometry(page,false);assert.ok(during.cards[0].duration>before.cards[0].duration);
 await page.mouse.up();const after=await assertGeometry(page,false);assert.equal(after.cards[0].duration,during.cards[0].duration);
 await page.locator('#undo').click();const undone=await assertGeometry(page,false);assert.equal(undone.cards[0].duration,before.cards[0].duration);
 assert.deepEqual(errors,[]);
});
test('shortening a clip below compact threshold retains capture until commit',{skip},async t=>{
 const {page,errors}=await setup(t,{width:1440,height:900});
 await page.locator('#text').fill('');
 // Cycle from 100 to 60; the shortest legal blank clip is less than 84 px.
 for(let i=0;i<5;i++)await page.locator('#timelineZoom').click();
 const first=page.locator('#clips .clip').first(),trim=first.locator('.clip-trim'),g=await assertGeometry(page,false);
 assert.ok(await trim.isVisible());
 const box=await trim.boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
 await page.mouse.move(box.x+box.width/2-g.scale*.9,box.y+box.height/2,{steps:8});
 assert.ok(await first.evaluate(el=>el.classList.contains('compact-clip')&&el.classList.contains('trimming')));
 assert.ok(await trim.isVisible());
 await page.mouse.up();
 assert.equal(await first.evaluate(el=>el.classList.contains('trimming')),false);
 assert.equal(await trim.isVisible(),false);
 assert.ok((await assertGeometry(page,false)).cards[0].duration<g.cards[0].duration);
 assert.deepEqual(errors,[]);
});
test('multi-scene lanes share proportional positions, gaps and scroll without selecting while scrubbing',{skip},async t=>{
 const {page,errors}=await setup(t,{width:1440,height:900});
 await page.locator('#sceneMenu').click();
 await page.locator('#addEmptyScene').click();
 await page.waitForFunction(()=>document.querySelectorAll('#sceneTrack .scene-card').length===2);
 if(!(await page.locator('#sceneDialog').isVisible()))await page.locator('#sceneMenu').click();
 const duration=page.locator('#sceneDuration');await duration.fill('8');await duration.dispatchEvent('change');await page.locator('#closeSceneDialog').click();
 const prior=await assertGeometry(page,false);
 const second=prior.scenes[1],gap=prior.gaps.find(g=>g.scene===second.scene);
 assert.ok(second.duration>=8&&gap.duration>0,JSON.stringify(prior));
 assert.equal(second.start,prior.scenes[0].duration);
 const first=page.locator('#sceneTrack .scene-card').first();
 await first.focus();await page.keyboard.press('Alt+ArrowRight');
 const reordered=await assertGeometry(page,false);assert.equal(reordered.scenes[0].id,second.id);assert.equal(reordered.scenes[0].start,0);
 const active=await page.locator('#sceneTrack .scene-card.active').getAttribute('data-scene-id');
 await page.evaluate(()=>{const seek=document.querySelector('#seek');seek.value=950;seek.dispatchEvent(new Event('input',{bubbles:true}));const lane=document.querySelector('#sceneTrack');lane.scrollLeft=200;lane.dispatchEvent(new Event('scroll'))});
 await assertGeometry(page,false);
 assert.equal(await page.locator('#sceneTrack .scene-card.active').getAttribute('data-scene-id'),active);
 await page.setViewportSize({width:844,height:390});await assertGeometry(page,true);
 assert.deepEqual(errors,[]);
});
test('actual adjacent dialogue drag transfers ownership between scenes', {skip}, async t=>{
 const {page,errors}=await setup(t,{width:1440,height:900});
 await page.locator('#sceneMenu').click();await page.locator('#addEmptyScene').click();
 await page.waitForFunction(()=>document.querySelectorAll('#sceneTrack .scene-card').length===2);
 if(await page.locator('#sceneDialog').isVisible())await page.locator('#closeSceneDialog').click();
 const before=await assertGeometry(page,false),first=before.scenes[0].id,second=before.scenes[1].id;
 const source=before.cards.filter(c=>c.scene===first).at(-1),target=before.cards.find(c=>c.scene===second);
 const sourceGrip=page.locator('#clips [data-clip-id="'+source.id+'"] .clip-grip');
 const targetCard=page.locator('#clips [data-clip-id="'+target.id+'"]');
 await page.locator('#clips').evaluate(el=>{el.scrollLeft=el.scrollWidth;el.dispatchEvent(new Event('scroll'))});
 const grip=await sourceGrip.boundingBox(),box=await targetCard.boundingBox();
 await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await page.mouse.down();
 await page.mouse.move(box.x+box.width*.25,box.y+12,{steps:8});
 assert.ok(await targetCard.evaluate(el=>el.classList.contains('drop-before')));
 await page.mouse.up();
 const after=await assertGeometry(page,false);
 assert.equal(after.cards.find(c=>c.id===source.id).scene,second);
 assert.equal(after.cards.filter(c=>c.scene===second).at(0).id,source.id);
 assert.equal(await page.locator('#sceneTrack .scene-card.active').getAttribute('data-scene-id'),second);
 await page.locator('#undo').click();
 assert.equal((await assertGeometry(page,false)).cards.find(c=>c.id===source.id).scene,first);
 assert.deepEqual(errors,[]);
});
