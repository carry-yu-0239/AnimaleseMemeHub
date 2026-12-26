// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;
try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright':false;
async function setup(t){
 const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1440,height:900}});const errors=[];
 page.on('pageerror',e=>errors.push(e.message));await page.goto(url.href);await page.waitForFunction(()=>!document.querySelector('main').inert);
 await page.locator('#scriptOpen').click();await page.waitForFunction(()=>document.querySelector('#scriptDialog').open);return {page,errors};
}
test('custom role listbox supports keyboard selection, Escape and draft-only edits',{skip},async t=>{
 const {page,errors}=await setup(t),first=page.locator('.script-row').first(),role=first.locator('.script-role-select'),value=await role.textContent();
 assert.equal(await page.locator('#scriptRows select').count(),0);
 await role.focus();await page.keyboard.press('ArrowDown');
 const menu=page.locator('#scriptRoleMenu');
 assert.ok(await menu.isVisible());
 await page.keyboard.press('End');await page.keyboard.press('Enter');
 const newName=first.locator('.script-new-role');assert.ok(await newName.isVisible());
 await newName.fill('访客');
 await role.click();await page.keyboard.press('Escape');assert.equal(await menu.isVisible(),false);assert.ok(await page.locator('#scriptDialog').isVisible());
 await page.locator('#scriptCancel').click();await page.locator('#scriptOpen').click();
 assert.equal(await page.locator('.script-row').first().locator('.script-role-select').textContent(),value);
 assert.deepEqual(errors,[]);
});
test('bulk lines append without replacing and new dialogue can audition prior to Apply',{skip},async t=>{
 const {page,errors}=await setup(t);
 const initial=await page.locator('#scriptRows .script-row').count(),sceneCount=await page.locator('#scriptRows .script-scene').count();
 const oldText=await page.locator('#scriptRows .script-line').first().inputValue();
 await page.locator('.script-bulk summary').click();
 await page.locator('#scriptBulkInput').fill('小猫：你好。\n[停顿 0.25]');
 await page.locator('#scriptImportLines').click();
 assert.equal(await page.locator('#scriptRows .script-row').count(),initial+2);
 assert.equal(await page.locator('#scriptRows .script-scene').count(),sceneCount);
 assert.equal(await page.locator('#scriptRows .script-line').first().inputValue(),oldText);
 const rows=page.locator('#scriptRows .script-row'),pause=rows.last();
 assert.equal(await pause.getAttribute('data-kind'),'pause');
 assert.equal(await pause.locator('.script-play').isDisabled(),true);
 const newLine=rows.nth(initial);assert.equal(await newLine.locator('.script-line').inputValue(),'你好。');
 const play=newLine.locator('.script-play');
 await play.click();await page.waitForFunction(()=>document.querySelector('.script-row .script-play[aria-pressed=true]')!==null);
 assert.equal(await play.getAttribute('aria-pressed'),'true');
 await page.waitForFunction(()=>document.querySelector('.script-row .script-play[aria-pressed=true]')===null,undefined,{timeout:12000});
 assert.equal(await play.getAttribute('aria-pressed'),'false');
 assert.equal(await page.locator('#clips .clip').count(),initial);
 await page.locator('#scriptApply').click();await page.waitForFunction(()=>!document.querySelector('#scriptDialog').open);
 assert.equal(await page.locator('#clips .clip').count(),initial+2);
 const clip=page.locator('#clips .pause-clip');
 assert.equal(await clip.getAttribute('data-duration-seconds'),'0.25');
 assert.equal(await clip.locator('.clip-meter i').count(),0);
 assert.deepEqual(errors,[]);
});
