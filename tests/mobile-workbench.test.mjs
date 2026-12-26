// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright harness':false;
test('phone workbench keeps artwork substantial, timeline horizontal, controls reachable and dedicated tool sheets',{skip,timeout:60000},async t=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>b.close());
 for(const [w,h] of [[320,568],[390,844],[568,320],[844,390]]){
  const p=await b.newPage({viewport:{width:w,height:h},deviceScaleFactor:1,isMobile:true,hasTouch:true});let errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url.href);await p.waitForFunction(()=>!document.querySelector('main').inert);
  const m=await p.evaluate(()=>{let r=document.querySelector('#canvas').getBoundingClientRect();let dock=[...document.querySelectorAll('.mobile-dock button')].map(b=>{let q=b.getBoundingClientRect();return [q.width,q.height]});return {w:r.width,h:r.height,axis:getComputedStyle(document.querySelector('#clips')).flexDirection,scroll:document.documentElement.scrollWidth,view:innerWidth,dock}});
  assert.equal(m.axis,'row');assert.ok(m.scroll<=m.view+1,JSON.stringify(m));assert.ok(m.dock.every(([x,y])=>x>=42&&y>=42),JSON.stringify(m));
  if(h>w)assert.ok(m.w>=w*.84,JSON.stringify(m));else assert.ok(m.w>=Math.min(200,w*.33)&&m.h>=126,JSON.stringify(m));
  await p.locator('[data-mobile-tool=text]').click();await p.waitForFunction(()=>document.body.dataset.mobilePanel==='text');
  assert.equal(await p.locator('.inspector-tabs').isVisible(),false);assert.ok(await p.locator('#text').isVisible());await p.locator('#text').fill('移动端测试台词');await p.locator('#text').press('Tab');
  await p.locator('[data-mobile-tool=text]').click();await p.waitForFunction(()=>document.body.dataset.mobilePanel==='');
  await p.locator('#mobileSceneMenu').click();await p.locator('#sceneDialog').waitFor();assert.ok(await p.locator('#sceneImportPhotos').isVisible());await p.locator('#addEmptyScene').click();await p.waitForFunction(()=>!document.querySelector('#sceneDialog').open&&document.querySelectorAll('#sceneTrack .scene-card').length===2);
  await p.locator('#projectMenu').click();await p.locator('#projectDialog').waitFor();await p.locator('#materialLibraryOpen').click();await p.locator('#materialDialog').waitFor();
  let box=await p.locator('#materialDialog').boundingBox();assert.ok(box.width>=w-2&&box.height>=h-2,JSON.stringify(box));
  await p.locator('#materialClose').click();await p.getByRole('button',{name:'关闭项目管理'}).click();
  await p.locator('#scriptOpenMobile').click();await p.locator('#scriptDialog').waitFor();assert.ok(await p.locator('#scriptApply').isVisible());await p.locator('#scriptClose').click();
  await p.reload();await p.waitForFunction(()=>!document.querySelector('main').inert);assert.equal(await p.locator('#sceneTrack .scene-card').count(),2);assert.deepEqual(errors,[]);await p.close();
 }
});
