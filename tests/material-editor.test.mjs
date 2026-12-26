// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
let chromium;try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright harness':false;
async function inspect(page){return page.evaluate(()=>new Promise((ok,no)=>{const open=indexedDB.open('chostudio-v1',2);open.onerror=()=>no(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction(['workspaces','media'],'readonly'),m=tx.objectStore('workspaces').get('current'),keys=tx.objectStore('media').getAllKeys();tx.oncomplete=()=>{db.close();ok({manifest:JSON.parse(m.result),keys:keys.result})}}}))}
function wav(){const sr=8000,n=sr/4,b=Buffer.alloc(44+n*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(sr,24);b.writeUInt32LE(sr*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);for(let i=0;i<n;i++)b.writeInt16LE(Math.round(2000*Math.sin(2*Math.PI*420*i/sr)),44+2*i);return b}
async function openLibrary(page){await page.locator('#projectMenu').click();await page.locator('#materialLibraryOpen').click();await page.waitForFunction(()=>document.querySelector('#materialDialog').open)}
async function closeLibrary(page){await page.locator('#materialClose').click();await page.getByRole('button',{name:'关闭项目管理'}).click()}
test('actual editor cross-project photo and sound reuse, full backup and safe cleanup',{skip,timeout:50000},async t=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url.href);await page.waitForFunction(()=>!document.querySelector('main').inert);
 const photo=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=48;c.height=32;let ctx=c.getContext('2d');ctx.fillStyle='#127ed6';ctx.fillRect(0,0,48,32);return c.toDataURL('image/png')});
 const png=Buffer.from(photo.split(',')[1],'base64');
 await openLibrary(page);await page.locator('#materialFiles').setInputFiles([{name:'blue.png',mimeType:'image/png',buffer:png},{name:'beep.wav',mimeType:'audio/wav',buffer:wav()}]);
 await page.waitForFunction(()=>document.querySelectorAll('.material-card').length===2&&!document.querySelector('#materialImport').disabled);
 let manifest=(await inspect(page)).manifest;assert.equal(manifest.library.length,2);assert.equal((await inspect(page)).keys.length,2);
 const image=page.locator('.material-card[data-kind=image]');await image.locator('img').waitFor();assert.match(await image.textContent(),/blue/);
 await page.locator('#materialSearch').fill('beep');await page.waitForFunction(()=>document.querySelectorAll('.material-card').length===1&&document.querySelector('.material-card').dataset.kind==='audio');await page.locator('#materialSearch').fill('');await page.waitForFunction(()=>document.querySelectorAll('.material-card').length===2);
 await image.locator('[data-material-action=replace]').click();await page.waitForFunction(()=>!document.querySelector('#materialDialog').open&&!document.querySelector('main').inert);
 let m=await inspect(page);const first=m.manifest.projects[0];assert.equal(Object.values(first.project.assets)[0].blobKey,m.manifest.library.find(x=>x.kind==='image').blobKey);
 await page.locator('#projectMenu').click();await page.locator('#newProject').click();await page.waitForFunction(()=>!document.querySelector('#projectDialog').open&&!document.querySelector('main').inert);
 await openLibrary(page);await page.locator('.material-card[data-kind=image] [data-material-action=scene]').click();await page.waitForFunction(()=>!document.querySelector('#materialDialog').open&&!document.querySelector('main').inert);
 m=await inspect(page);assert.equal(m.manifest.projects.length,2);assert.equal(m.keys.length,2);let active=m.manifest.projects.find(x=>x.id===m.manifest.activeId);assert.equal(active.project.scenes.length,2);assert.equal(Object.values(active.project.assets)[0].blobKey,Object.values(first.project.assets)[0].blobKey);
 await openLibrary(page);const aud=page.locator('.material-card[data-kind=audio]');await aud.locator('[data-material-action=preview]').click();await page.waitForFunction(()=>document.querySelector('[data-material-action=preview]').getAttribute('aria-pressed')==='false');await aud.locator('[data-material-action=audio]').click();await page.waitForFunction(()=>!document.querySelector('#materialDialog').open&&!document.querySelector('main').inert);
 m=await inspect(page);active=m.manifest.projects.find(x=>x.id===m.manifest.activeId);assert.equal(active.project.soundClips.length,1);assert.equal(Object.values(active.project.soundAssets)[0].blobKey,m.manifest.library.find(x=>x.kind==='audio').blobKey);
 await openLibrary(page);await page.locator('.material-card[data-kind=image] [data-material-action=pin]').click();await page.waitForFunction(()=>document.querySelector('.material-card[data-kind=image] [data-material-action=pin]').getAttribute('aria-pressed')==='false'&&!document.querySelector('#materialImport').disabled);m=await inspect(page);assert.equal(m.manifest.library.length,1);assert.equal(m.keys.length,2);
 const orphan='data:image/png;base64,YWJjZA==',orphanKey=createHash('sha256').update(orphan).digest('hex');
 await page.evaluate(({key,data})=>new Promise((ok,no)=>{let r=indexedDB.open('chostudio-v1',2);r.onsuccess=()=>{let d=r.result,tx=d.transaction('media','readwrite');tx.objectStore('media').put(data,key);tx.oncomplete=()=>{d.close();ok()};tx.onerror=()=>no(tx.error)}}),{key:orphanKey,data:orphan});
 await page.locator('#materialCleanup').click();await page.locator('#materialCleanupConfirmDialog button[value=cancel]').click();await page.waitForFunction(()=>!document.querySelector('#materialImport').disabled);assert.ok((await inspect(page)).keys.includes(orphanKey));
 await page.locator('#materialCleanup').click();await page.locator('#materialCleanupConfirmDialog button[value=confirm]').click();await page.waitForFunction(()=>!document.querySelector('#materialImport').disabled);assert.ok(!(await inspect(page)).keys.includes(orphanKey));
 await closeLibrary(page);
 await page.locator('#projectMenu').click();const download=page.waitForEvent('download');await page.locator('#workspaceBackup').click();const dl=await download;const path=await dl.path();const backup=JSON.parse(fs.readFileSync(path,'utf8'));assert.equal(backup.manifest.projects.length,2);assert.equal(Object.keys(backup.blobs).length,2);
 await page.locator('#workspaceRestoreFile').setInputFiles({name:'workspace.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});await page.waitForFunction(()=>document.querySelectorAll('.workspace-project').length===4);m=await inspect(page);assert.equal(m.keys.length,2);assert.equal(new Set(m.manifest.projects.map(x=>x.id)).size,4);
 const broken=structuredClone(backup);const key=Object.keys(broken.blobs)[0];broken.blobs[key]='data:image/png;base64,YWJjZA==';await page.locator('#workspaceRestoreFile').setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(broken))});await page.waitForFunction(()=>document.querySelector('#projectListStatus').textContent.includes('导入失败'));assert.equal((await inspect(page)).manifest.projects.length,4);
 await page.reload();await page.waitForFunction(()=>!document.querySelector('main').inert);assert.equal((await inspect(page)).manifest.projects.length,4);assert.deepEqual(errors,[]);
});
