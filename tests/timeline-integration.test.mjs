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
  const root=document.querySelector('#timelineTrack'),clips=document.querySelector('#clips'),r=clips.getBoundingClientRect(),vertical=getComputedStyle(clips).flexDirection==='column';
  const origin=vertical?r.top:r.left,scroll=vertical?clips.scrollTop:clips.scrollLeft;
  const cards=[...clips.querySelectorAll('.clip')].map(e=>{const b=e.getBoundingClientRect();return {start:+e.dataset.startSeconds,duration:+e.dataset.durationSeconds,offset:(vertical?b.top:b.left)-origin+scroll,size:vertical?b.height:b.width}});
  const ruler=document.querySelector('#timeRuler'),rr=ruler.getBoundingClientRect(),head=document.querySelector('#timelinePlayhead');
  const ticks=[...ruler.querySelectorAll('span')].map(e=>{const x=e.getBoundingClientRect(),p=parseFloat(e.style.getPropertyValue('--tick'));return {expected:p,actual:(vertical?x.top-rr.top:x.left-rr.left)+(e.classList.contains('first')?0:(vertical?x.height:x.width)/2)}});
  return {vertical,cards,scale:+root.dataset.pixelsPerSecond,offset:scroll,rulerOffset:(vertical?rr.top:ruler.getBoundingClientRect().left)-origin,head:parseFloat(head.style.getPropertyValue('--head-pos')),ticks};
 });
 assert.equal(g.vertical,expectVertical);assert.ok(g.scale>0);assert.ok(g.cards.length>=1);
 for(const c of g.cards){assert.ok(Math.abs(c.offset-c.start*g.scale)<1.1,JSON.stringify(c));assert.ok(Math.abs(c.size-c.duration*g.scale)<.3,JSON.stringify(c))}
 assert.ok(Math.abs(g.rulerOffset+g.offset)<1.1,JSON.stringify(g));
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
 const total=g.cards.reduce((n,c)=>n+c.duration,0);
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
 const first=page.locator('.clip').first(),trim=first.locator('.clip-trim'),g=await assertGeometry(page,false);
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
