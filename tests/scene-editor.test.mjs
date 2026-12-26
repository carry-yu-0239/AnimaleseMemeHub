// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Actual app browser integration, optional Playwright harness as in other tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;
try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright harness':false;
const photos=[
 ['red','iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGO8I6fBQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAL50BUrw+16cAAAAASUVORK5CYII='],
 ['green','iVBORw0KGgoAAAANSUhEUgAAABgAAAAgCAIAAACHPC9vAAAAJ0lEQVR4nGOUO2HEQA3ARBVTRg0aNWjUoFGDRg0aNWjUoFGDBtwgACaBAVjkO5eHAAAAAElFTkSuQmCC'],
 ['blue','iVBORw0KGgoAAAANSUhEUgAAADAAAAAbCAIAAAC1C5slAAAAPElEQVR4nO3OMQHAIADAMIYQRMy/iinaz5MTjkZBnvV+4ybzdGBXSApJISkkhaSQFJJCUkgKSSEpJNeFfv1AAVhovopaAAAAAElFTkSuQmCC']
].map(([name,data])=>({name:name+'.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')}));
async function setup(t){const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url.href);await page.waitForFunction(()=>!document.querySelector('main').inert);return{page,errors}}
test('multi-photo scene imports preserve project aspect, reuse role, dedupe copied assets and restore after reload',{skip},async t=>{
 const {page,errors}=await setup(t);
 await page.locator('#photo').setInputFiles(photos[0]);
 await page.waitForFunction(()=>document.querySelector('#photoThumb').dataset.uploaded==='true');
 const aspect=await page.locator('#dimensions').textContent();
 await page.locator('#sceneFiles').setInputFiles(photos.slice(1));
 await page.waitForFunction(()=>document.querySelectorAll('#sceneStrip .scene-card').length===3);
 assert.equal(await page.locator('#dimensions').textContent(),aspect);
 const role=page.locator('.select-trigger[aria-controls=menu-reuseRole]');
 await role.click();await page.locator('#menu-reuseRole button').filter({hasText:'小狗'}).click();
 assert.equal(await page.locator('#speaker').inputValue(),'小狗');await page.locator('#text').fill('最后一幕');
 await page.locator('#sceneMenu').click();await page.locator('#duplicateScene').click();assert.equal(await page.locator('#sceneStrip .scene-card').count(),4);
 await page.locator('#projectMenu').click();const pending=page.waitForEvent('download');await page.locator('#backupProject').click();const dl=await pending;const p=JSON.parse(fs.readFileSync(await dl.path(),'utf8'));assert.equal(p.version,2);assert.equal(p.scenes.length,4);assert.equal(Object.keys(p.assets).length,3);assert.equal(p.scenes[2].assetId,p.scenes[3].assetId);assert.equal(p.scenes[2].bubbles[0].roleId,p.scenes[3].bubbles[0].roleId);
 await page.locator('#projectDialog').evaluate(d=>d.close());await page.locator('#sceneMenu').click();await page.locator('#deleteScene').click();assert.equal(await page.locator('#sceneStrip .scene-card').count(),3);
 await page.waitForTimeout(600);await page.reload();await page.waitForFunction(()=>!document.querySelector('main').inert);assert.equal(await page.locator('#sceneStrip .scene-card').count(),3);
 assert.deepEqual(errors,[]);
});
test('scrubbing across image scenes draws each real image on stable project canvas',{skip},async t=>{
 const {page,errors}=await setup(t);
 await page.locator('#photo').setInputFiles(photos[0]);await page.waitForFunction(()=>document.querySelector('#photoThumb').dataset.uploaded==='true');
 await page.locator('#sceneFiles').setInputFiles(photos.slice(1));await page.waitForFunction(()=>document.querySelectorAll('#sceneTrack .scene-card').length===3);
 const shots=await page.locator('#sceneTrack .scene-card').evaluateAll(a=>a.map(e=>({start:+e.dataset.startSeconds,duration:+e.dataset.durationSeconds})));const total=shots.at(-1).start+shots.at(-1).duration;
 for(const [i,shot] of shots.entries()){
  const t=shot.start+shot.duration*.7;
  await page.locator('#seek').evaluate((e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))},Math.round(t/total*1000));
  await page.waitForFunction(i=>{const c=document.querySelector('#canvas'),rgb=c.getContext('2d').getImageData(Math.floor(c.width*.5),Math.floor(c.height*.75),1,1).data;return rgb[i]>150&&rgb[i]>rgb[(i+1)%3]*1.5&&rgb[i]>rgb[(i+2)%3]*1.5},i,{timeout:3000});
 }
 assert.deepEqual(errors,[]);
});
