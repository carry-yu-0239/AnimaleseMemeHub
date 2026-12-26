// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Actual built application browser regression, optional Playwright harness.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;
try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright harness':false;
async function setup(t,viewport={width:1440,height:900}){const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>browser.close());const page=await browser.newPage({viewport,acceptDownloads:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url.href);await page.waitForFunction(()=>!document.querySelector('main').inert);return{page,errors}}
const clipIds=p=>p.locator('#clips .clip').evaluateAll(es=>es.map(e=>e.dataset.clipId));
async function apply(p){await p.locator('#scriptApply').click();await p.waitForFunction(()=>!document.querySelector('#scriptDialog').open)}
test('script cancel is non-mutating; append applies as one undoable transaction with stable clip IDs',{skip},async t=>{
 const {page,errors}=await setup(t);const ids=await clipIds(page),original=await page.locator('#text').inputValue();
 await page.locator('#scriptOpen').click();await page.locator('.script-line').first().fill('不应保存');await page.locator('#scriptCancel').click();assert.equal(await page.locator('#text').inputValue(),original);assert.deepEqual(await clipIds(page),ids);
 await page.locator('#scriptOpen').click();await page.locator('.script-line').first().fill('新的开场');await page.getByRole('button',{name:'为此场景添加停顿'}).first().click();await page.locator('.script-row-pause input').fill('2.3');await apply(page);
 const after=await clipIds(page);assert.deepEqual(after.slice(0,ids.length),ids);assert.equal(after.length,ids.length+1);assert.equal(await page.locator('#text').inputValue(),'新的开场');
 await page.locator('#clips .clip').last().click();assert.equal(await page.locator('#pauseDuration').inputValue(),'2.3');assert.ok(Math.abs(Number(await page.locator('#clips .clip').last().getAttribute('data-duration-seconds'))-2.3)<.01);
 await page.locator('#pauseDuration').fill('1.7');await page.locator('#pauseDuration').press('Tab');assert.ok(Math.abs(Number(await page.locator('#clips .clip').last().getAttribute('data-duration-seconds'))-1.7)<.01);
 await page.locator('#undo').click();assert.ok(Math.abs(Number(await page.locator('#clips .clip').last().getAttribute('data-duration-seconds'))-2.3)<.01);await page.locator('#undo').click();assert.deepEqual(await clipIds(page),ids);await page.locator('#clips .clip').first().click();assert.equal(await page.locator('#text').inputValue(),original);
 await page.locator('#redo').click();await page.waitForTimeout(630);await page.reload();await page.waitForFunction(()=>!document.querySelector('main').inert);assert.deepEqual(await clipIds(page),after);
 assert.deepEqual(errors,[]);
});
test('bulk story input appends real scenes and exact pauses and can be canceled or saved',{skip},async t=>{
 const {page,errors}=await setup(t,{width:390,height:844});
 await page.locator('#scriptOpenMobile').click();
 await page.locator('#scriptBulkInput').evaluate(e=>{e.closest('details').open=true});
 await page.locator('#scriptBulkInput').fill('[场景 门口]\n小猫：回家啦\n[停顿 0.5]\n[场景 房间]\n小狗：欢迎！');
 await page.locator('#scriptImportLines').click();assert.equal(await page.locator('.script-scene').count(),3);
 assert.equal(await page.locator('#sceneTrack .scene-card').count(),1);
 await apply(page);assert.equal(await page.locator('#sceneTrack .scene-card').count(),3);
 assert.ok((await page.locator('#clips .clip').evaluateAll(e=>e.map(x=>+x.dataset.durationSeconds))).some(x=>Math.abs(x-.5)<.001));
 for(const [width,height] of [[320,568],[390,844],[844,390],[568,320],[1440,900]]){await page.setViewportSize({width,height});await page.waitForTimeout(120);const open=width>980&&height>520?'#scriptOpen':'#scriptOpenMobile';await page.locator(open).click();const r=await page.locator('#scriptDialog').boundingBox();assert.ok(r.x>=0&&r.y>=0&&r.x+r.width<=width+1&&r.y+r.height<=height+1,JSON.stringify({width,height,r}));assert.ok(await page.locator('#scriptApply').isVisible());await page.locator('#scriptCancel').click()}
 assert.deepEqual(errors,[]);
});
