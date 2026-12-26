// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Real app migration: old project survives separately, new workspace references one immutable blob.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;
try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright harness':false;
const legacy={version:1,title:'旧草稿迁移',ratio:'source',photo:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGO8I6fBQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAL50BUrw+16cAAAAASUVORK5CYII=',bubbles:[{id:'old-cat',speaker:'猫',pages:['旧版对白'],x:.25,y:.4}]};
async function inspect(page){return page.evaluate(()=>new Promise((ok,no)=>{const open=indexedDB.open('chostudio-v1',2);open.onerror=()=>no(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction(['workspaces','media','projects'],'readonly'),m=tx.objectStore('workspaces').get('current'),keys=tx.objectStore('media').getAllKeys(),old=tx.objectStore('projects').get('current');tx.oncomplete=()=>{db.close();ok({manifest:typeof m.result==='string'?JSON.parse(m.result):m.result,keys:keys.result,legacy:old.result})}}}))}
test('old single-project draft migrates into independent projects and duplicated media remains one blob',{skip},async t=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1440,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url.href);await page.waitForFunction(()=>!document.querySelector('main').inert);
 await page.evaluate(raw=>new Promise((ok,no)=>{const open=indexedDB.open('chostudio-v1',2);open.onerror=()=>no(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction(['workspaces','media','projects'],'readwrite');tx.objectStore('workspaces').clear();tx.objectStore('media').clear();tx.objectStore('projects').put(raw,'current');tx.oncomplete=()=>{db.close();ok()};tx.onerror=()=>no(tx.error)}}),legacy);
 await page.reload();await page.waitForFunction(()=>!document.querySelector('main').inert);
 assert.equal(await page.locator('#title').inputValue(),legacy.title);assert.equal(await page.locator('#text').inputValue(),'旧版对白');let a=await inspect(page);assert.equal(a.manifest.projects.length,1);assert.equal(a.keys.length,1);assert.deepEqual(a.legacy,legacy);
 await page.locator('#projectMenu').click();await page.getByRole('button',{name:'复制项目'}).click();await page.waitForFunction(()=>document.querySelectorAll('.workspace-project').length===2);let b=await inspect(page);
 assert.equal(b.keys.length,1);assert.equal(Object.values(b.manifest.projects[0].project.assets)[0].blobKey,Object.values(b.manifest.projects[1].project.assets)[0].blobKey);
 await page.locator('#mobileTitle').fill('修改副本');await page.locator('#mobileTitle').press('Tab');await page.locator('#newProject').click();await page.waitForFunction(()=>!document.querySelector('#projectDialog').open);await page.locator('#title').fill('独立新项目');await page.locator('#text').fill('另一段台词');await page.waitForFunction(()=>document.querySelector('#saved').textContent.includes('已保存'));await page.reload();await page.waitForFunction(()=>!document.querySelector('main').inert);
 assert.equal(await page.locator('#title').inputValue(),'独立新项目');assert.equal(await page.locator('#text').inputValue(),'另一段台词');const final=await inspect(page);assert.equal(final.manifest.projects.length,3);assert.equal(final.keys.length,1);assert.deepEqual(final.legacy,legacy);assert.ok(final.manifest.projects.some(x=>x.title==='修改副本'));assert.deepEqual(errors,[]);
});
