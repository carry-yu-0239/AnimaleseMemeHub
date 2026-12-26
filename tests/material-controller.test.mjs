// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright':false;
function wav(duration=1.2){const rate=8000,count=Math.round(duration*rate),buf=Buffer.alloc(44+count*2);buf.write('RIFF',0);buf.writeUInt32LE(buf.length-8,4);buf.write('WAVEfmt ',8);buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);buf.writeUInt32LE(rate,24);buf.writeUInt32LE(rate*2,28);buf.writeUInt16LE(2,32);buf.writeUInt16LE(16,34);buf.write('data',36);buf.writeUInt32LE(count*2,40);for(let i=0;i<count;i++)buf.writeInt16LE(Math.round(Math.sin(i/rate*Math.PI*2*220)*100),44+i*2);return buf}
async function setup(t){
 const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url.href);await page.waitForFunction(()=>!document.querySelector('main').inert);return {page,errors};
}
async function open(page){if(!await page.locator('#projectDialog').isVisible())await page.locator('#projectMenu').click();await page.locator('#materialLibraryOpen').click();await page.waitForFunction(()=>document.querySelector('#materialDialog').open)}
async function importAssets(page){
 const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=32;c.height=24;const x=c.getContext('2d');x.fillStyle='#83c6ad';x.fillRect(0,0,32,24);return c.toDataURL('image/png').split(',')[1]});
 await page.locator('#materialFiles').setInputFiles([{name:'sample-mint.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')},{name:'sample-check-tone.wav',mimeType:'audio/wav',buffer:wav()}]);
 await page.waitForFunction(()=>[...document.querySelectorAll('.material-title')].some(e=>e.textContent.includes('sample-mint'))&&[...document.querySelectorAll('.material-title')].some(e=>e.textContent.includes('sample-check-tone')));
}
const card=(page,name)=>page.locator('.material-card').filter({has:page.locator('.material-title').filter({hasText:name})});
test('material library imports, filters, previews and reuses immutable assets', {skip},async t=>{
 const {page,errors}=await setup(t);await open(page);await importAssets(page);
 await page.locator('#materialPinnedOnly').setChecked(true);await page.locator('button[data-material-kind=image]').click();
 const image=card(page,'sample-mint');assert.ok(await image.isVisible());assert.equal(await card(page,'sample-check-tone').count(),0);
 await image.scrollIntoViewIfNeeded();await page.waitForFunction(()=>!![...document.querySelectorAll('.material-card')].find(e=>e.textContent.includes('sample-mint'))?.querySelector('.material-preview img[src^="data:image/"]'));
 await page.locator('#materialSearch').fill('不存在的素材名');await page.waitForFunction(()=>document.querySelectorAll('.material-card').length===0);
 await page.locator('#materialSearch').fill('sample-mint');await page.waitForFunction(()=>document.querySelectorAll('.material-card').length===1);
 const oldScenes=await page.locator('#sceneStrip .scene-card').count();await image.getByRole('button',{name:'新建场景',exact:true}).click();
 await page.waitForFunction(n=>!document.querySelector('#materialDialog').open&&document.querySelectorAll('#sceneStrip .scene-card').length===n+1,oldScenes);
 await open(page);await page.locator('#materialSearch').fill('');await page.locator('#materialPinnedOnly').setChecked(false);await page.locator('button[data-material-kind=image]').click();
 await page.waitForFunction(()=>[...document.querySelectorAll('.material-card')].some(e=>e.textContent.includes('sample-mint')&&/\d+ 处引用/.test(e.textContent)));
 assert.ok((await card(page,'sample-mint').locator('.material-refs').textContent()).includes('1 处引用'));
 await card(page,'sample-mint').getByRole('button',{name:'取消收藏',exact:true}).click();await page.waitForFunction(()=>[...document.querySelectorAll('.material-card')].some(e=>e.textContent.includes('sample-mint')&&e.querySelector('[data-material-action="pin"][aria-pressed=false]')));
 await card(page,'sample-mint').getByRole('button',{name:'收藏',exact:true}).click();await page.waitForFunction(()=>[...document.querySelectorAll('.material-card')].some(e=>e.textContent.includes('sample-mint')&&e.querySelector('[data-material-action="pin"][aria-pressed=true]')));
 await page.waitForFunction(()=>document.querySelector('#materialStatus').textContent==='已收藏');
 await page.locator('#materialCleanup').click();assert.equal(await page.locator('#materialCleanupConfirmDialog').isVisible(),true);
 await page.locator('#materialCleanupConfirmDialog').getByRole('button',{name:'取消'}).click();
 await page.waitForFunction(()=>!document.querySelector('#materialCleanupConfirmDialog').open&&!document.querySelector('#materialStatus').textContent);
 assert.equal(await page.locator('#materialDialog').isVisible(),true);
 assert.deepEqual(errors,[]);
});
test('audio preview ends, filter changes stop preview, reusing audio adds a sound clip', {skip},async t=>{
 const {page,errors}=await setup(t);await open(page);await importAssets(page);await page.locator('button[data-material-kind=audio]').click();
 const audio=card(page,'sample-check-tone'),preview=audio.getByRole('button',{name:'试听音频'});await preview.click();
 await page.waitForFunction(()=>!!document.querySelector('[data-material-action="preview"][aria-pressed=true]'));
 await page.waitForFunction(()=>!document.querySelector('[data-material-action="preview"][aria-pressed=true]'),undefined,{timeout:10000});
 await preview.click();await page.locator('button[data-material-kind=image]').click();await page.locator('button[data-material-kind=audio]').click();assert.equal(await audio.locator('[data-material-action=preview]').getAttribute('aria-pressed'),'false');
 await audio.getByRole('button',{name:'加入音效轨',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#materialDialog').open&&document.querySelectorAll('#soundTrack .sound-clip').length===1);
 assert.ok((await page.locator('#soundTrack .sound-clip').first().getAttribute('title')).includes('sample-check-tone'));
 assert.deepEqual(errors,[]);
});
