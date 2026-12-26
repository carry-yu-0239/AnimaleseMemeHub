// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright':false;
function wav(duration=2){
 const rate=8000,count=Math.round(rate*duration),buf=Buffer.alloc(44+count*2);
 buf.write('RIFF',0);buf.writeUInt32LE(buf.length-8,4);buf.write('WAVEfmt ',8);buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);buf.writeUInt32LE(rate,24);buf.writeUInt32LE(rate*2,28);buf.writeUInt16LE(2,32);buf.writeUInt16LE(16,34);buf.write('data',36);buf.writeUInt32LE(count*2,40);
 // A low-level check tone, not a recording or musical excerpt.
 for(let i=0;i<count;i++)buf.writeInt16LE(Math.round(Math.sin(i/rate*Math.PI*2*220)*150),44+i*2);
 return buf;
}
async function setup(t,touch=false){
 const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:touch?{width:390,height:844}:{width:1440,height:900},hasTouch:touch,isMobile:touch}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url.href);await page.waitForFunction(()=>!document.querySelector('main').inert);
 await page.locator('#soundOpen').click();await page.locator('#soundFiles').setInputFiles({name:'check-tone.wav',mimeType:'audio/wav',buffer:wav()});await page.waitForFunction(()=>document.querySelectorAll('.sound-row').length===1);return {page,errors};
}
async function setField(page,key,val){const field=page.locator('.sound-row').first().locator(`[data-sound-field="${key}"]`);await field.fill(String(val));await field.dispatchEvent('change');await page.waitForTimeout(80)}
async function geometry(page){
 await page.waitForTimeout(100);
 const g=await page.evaluate(()=>{
  const root=document.querySelector('#timelineTrack'),lane=document.querySelector('#soundTrack'),main=document.querySelector('#clips'),vertical=getComputedStyle(main).flexDirection==='column',lr=lane.getBoundingClientRect(),mr=main.getBoundingClientRect(),scroll=vertical?lane.scrollTop:lane.scrollLeft;
  return {vertical,scale:+root.dataset.pixelsPerSecond,scroll,mainScroll:vertical?main.scrollTop:main.scrollLeft,origin:vertical?lr.top-mr.top:lr.left-mr.left,cards:[...lane.querySelectorAll('.sound-clip')].map(el=>{const r=el.getBoundingClientRect();return {id:el.dataset.soundId,start:+el.dataset.startSeconds,visible:+el.dataset.visibleSeconds,range:+el.dataset.durationSeconds,pos:(vertical?r.top-lr.top:r.left-lr.left)+scroll,size:vertical?r.height:r.width,cross:vertical?r.x-lr.x:r.y-lr.y}})};
 });
 assert.ok(Math.abs(g.origin)<1);assert.ok(Math.abs(g.scroll-g.mainScroll)<1.1);for(const c of g.cards){assert.ok(Math.abs(c.start*g.scale-c.pos)<1.1,JSON.stringify(c));assert.ok(Math.abs(c.visible*g.scale-c.size)<.4,JSON.stringify(c))}
 return g;
}
test('import, numeric edits, audition and overlapping absolute audio lanes',{skip},async t=>{
 const {page,errors}=await setup(t);
 await setField(page,'start',1.25);await setField(page,'duration',1);
 await setField(page,'gain',70);
 const row=page.locator('.sound-row').first(),play=row.getByRole('button',{name:'试听音频'});
 await play.click();await page.waitForFunction(()=>document.querySelector('.sound-row [aria-pressed=true]'));await page.waitForFunction(()=>!document.querySelector('.sound-row [aria-pressed=true]'),undefined,{timeout:10000});
 await row.getByRole('button',{name:'复制音频片段'}).click();await page.waitForFunction(()=>document.querySelectorAll('.sound-row').length===2);
 await page.locator('#closeSoundDialog').click();let g=await geometry(page);assert.equal(g.cards.length,2);assert.equal(g.cards[0].start,1.25);assert.equal(g.cards[0].range,1);assert.notEqual(g.cards[0].cross,g.cards[1].cross);
 await page.locator('#timelineZoom').click();await page.locator('#timelineZoom').click();
 await page.evaluate(()=>{const el=document.querySelector('#clips');el.scrollLeft=200;el.dispatchEvent(new Event('scroll'))});await geometry(page);
 for(const viewport of [{width:390,height:844},{width:320,height:568},{width:844,height:390},{width:568,height:320}]){await page.setViewportSize(viewport);g=await geometry(page);assert.equal(g.vertical,viewport.width>viewport.height);const size=await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight]);assert.ok(size[0]<=viewport.width+1&&size[1]<=viewport.height+1,JSON.stringify({viewport,size}))}
 assert.deepEqual(errors,[]);
});
test('drag changes only audio start, suppresses release click and Undo restores it',{skip},async t=>{
 const {page,errors}=await setup(t);await setField(page,'start',.6);await setField(page,'duration',1);await page.locator('#closeSoundDialog').click();
 const before=await geometry(page),clip=page.locator('.sound-clip').first(),box=await clip.locator('.sound-move').boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+before.scale*.4,box.y+box.height/2,{steps:8});
 assert.ok(await clip.evaluate(el=>el.classList.contains('sound-moving')));await page.mouse.up();
 const after=await geometry(page);assert.ok(Math.abs(after.cards[0].start-1)<.02);assert.equal(after.cards[0].range,1);assert.equal(await page.locator('#soundDialog').isVisible(),false);
 await page.locator('#undo').click();const restored=await geometry(page);assert.equal(restored.cards[0].start,.6);assert.equal(restored.cards[0].id,before.cards[0].id);
 await page.locator('.sound-clip').first().click();assert.equal(await page.locator('#soundDialog').isVisible(),true);
 assert.deepEqual(errors,[]);
});
test('portrait touch grip moves an audio interval without opening the settings dialog',{skip},async t=>{
 const {page,errors}=await setup(t,true);await setField(page,'start',.4);await setField(page,'duration',1);await page.locator('#closeSoundDialog').click();
 const before=await geometry(page),grip=await page.locator('.sound-move').first().boundingBox(),cdp=await page.context().newCDPSession(page);
 const x=grip.x+grip.width/2,y=grip.y+grip.height/2,delta=before.scale*.25;
 const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
 await touch('touchStart',x,y);await touch('touchMove',x+delta,y);await touch('touchEnd');
 const after=await geometry(page);assert.ok(Math.abs(after.cards[0].start-.65)<.03,JSON.stringify(after));assert.equal(await page.locator('#soundDialog').isVisible(),false);assert.deepEqual(errors,[]);
});
