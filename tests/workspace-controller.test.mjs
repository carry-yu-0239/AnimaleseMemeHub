// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright':false;
async function setup(t){
 const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url.href);
 await page.waitForFunction(()=>!document.querySelector('main').inert);
 return {page,errors};
}
async function manager(page){
 if(!await page.locator('#projectDialog').isVisible())await page.locator('#projectMenu').click();
 await page.locator('#projectsActive').click();
 await page.waitForFunction(()=>document.querySelectorAll('#projectList .workspace-project').length>0);
}
const projectCard=(page,id)=>page.locator('#projectList [data-project-id="'+id+'"]');
async function ids(page){return page.locator('#projectList .workspace-project').evaluateAll(els=>els.map(e=>({id:e.dataset.projectId,active:e.classList.contains('active')})))}
async function waitCount(page,n){await page.waitForFunction(n=>document.querySelectorAll('#projectList .workspace-project').length===n,n)}
test('workspace manager retains multiple projects, restore and explicit purge', {skip}, async t=>{
 const {page,errors}=await setup(t);await manager(page);const original=(await ids(page))[0].id;
 assert.equal(await projectCard(page,original).getByRole('button',{name:'移入回收站'}).isDisabled(),true);
 await page.locator('#newProject').click();
 await page.waitForFunction(()=>!document.querySelector('main').inert&&document.querySelectorAll('#projectList .workspace-project').length===2);
 await manager(page);await waitCount(page,2);
 const before=await ids(page),other=before.find(p=>p.id!==original);assert.ok(other.active);
 await projectCard(page,original).locator('[data-workspace-action=open]').click();
 await manager(page);assert.equal((await ids(page)).find(p=>p.id===original).active,true);
 await projectCard(page,other.id).getByRole('button',{name:'移入回收站'}).click();await waitCount(page,1);
 await page.locator('#projectsTrash').click();await waitCount(page,1);assert.equal((await ids(page))[0].id,other.id);
 await projectCard(page,other.id).getByRole('button',{name:'恢复',exact:true}).click();await waitCount(page,0);
 await page.locator('#projectsActive').click();await waitCount(page,2);
 await projectCard(page,other.id).getByRole('button',{name:'移入回收站'}).click();await waitCount(page,1);await page.locator('#projectsTrash').click();await waitCount(page,1);
 await projectCard(page,other.id).getByRole('button',{name:'永久删除',exact:true}).click();assert.equal(await page.locator('#purgeDialog').isVisible(),true);
 await page.locator('#purgeCancel').click();await waitCount(page,1);assert.equal((await ids(page))[0].id,other.id);
 await projectCard(page,other.id).getByRole('button',{name:'永久删除',exact:true}).click();await page.locator('#purgeConfirm').click();await waitCount(page,0);
 await page.locator('#projectsActive').click();await waitCount(page,1);assert.equal((await ids(page))[0].id,original);
 await page.reload();await page.waitForFunction(()=>!document.querySelector('main').inert);await manager(page);await waitCount(page,1);assert.equal((await ids(page))[0].id,original);
 await page.locator('#projectsTrash').click();await waitCount(page,0);assert.deepEqual(errors,[]);
});
test('double activation of duplicate is coalesced and cards use safe embedded covers', {skip}, async t=>{
 const {page,errors}=await setup(t);await manager(page);const start=await ids(page),original=start[0].id;
 await projectCard(page,original).getByRole('button',{name:'复制项目'}).evaluate(btn=>{btn.click();btn.click()});
 await page.waitForFunction(n=>document.querySelectorAll('#projectList .workspace-project').length===n,start.length+1);await manager(page);await waitCount(page,start.length+1);
 const covers=await page.locator('.workspace-cover img').evaluateAll(els=>els.map(e=>e.getAttribute('src')));
 assert.ok(covers.every(src=>/^data:image\/(jpeg|png|webp|gif);base64,/.test(src)));
 for(const viewport of [{width:390,height:844},{width:320,height:568},{width:844,height:390},{width:568,height:320}]){
  await page.setViewportSize(viewport);await page.waitForTimeout(100);
  const box=await page.locator('#projectDialog').boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width+1&&box.y+box.height<=viewport.height+1);
  const scroll=await page.locator('#projectDialog').evaluate(el=>({width:el.scrollWidth,client:el.clientWidth}));assert.ok(scroll.width<=scroll.client+1,JSON.stringify(scroll))
 }
 assert.deepEqual(errors,[]);
});
