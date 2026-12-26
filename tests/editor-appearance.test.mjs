// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Run against the built application, with optional Playwright harness.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;
try { ({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright')); } catch {}
const url=new URL('../dist/index.html',import.meta.url);
const unavailable=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright to test the actual application':false;
async function setup(t, viewport={width:1440,height:900}, colorScheme='light'){
  const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport,colorScheme});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url.href);
  await page.waitForFunction(()=>!document.querySelector('main').inert);
  return {page,errors};
}
const getTheme=page=>page.locator('html').getAttribute('data-theme');
const canvasHash=page=>page.locator('#canvas').evaluate(c=>c.toDataURL());
test('dark appearance persists across reload and does not recolor the artwork',{skip:unavailable},async t=>{
  const {page,errors}=await setup(t);
  const light=await canvasHash(page);
  await page.locator('#themeToggle').click();
  assert.equal(await getTheme(page),'dark');
  assert.equal(await canvasHash(page),light);
  await page.reload();
  await page.waitForFunction(()=>!document.querySelector('main').inert);
  assert.equal(await getTheme(page),'dark');
  await page.locator('#projectMenu').click();
  await page.locator('[data-theme-choice=system]').click();
  assert.equal(await getTheme(page),'light');
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  assert.equal(await page.locator('[data-theme-choice=system]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(errors,[]);
});
test('custom color picker has clear selection, accessible keyboard navigation and escape',{skip:unavailable},async t=>{
  const {page,errors}=await setup(t);
  await page.locator('.color-trigger').click();
  const panel=page.locator('.color-popup');
  assert.equal(await panel.isVisible(),true);
  assert.equal(await panel.locator('[aria-pressed=true]').textContent(),'✓');
  const before=await page.evaluate(()=>document.activeElement.dataset.color);
  await page.keyboard.press('ArrowRight');
  const after=await page.evaluate(()=>document.activeElement.dataset.color);
  assert.notEqual(after,before);
  await page.keyboard.press('Enter');
  assert.equal(await panel.isVisible(),false);
  assert.equal(await page.locator('#color').inputValue(),after);
  await page.locator('.color-trigger').click();
  await page.keyboard.press('Escape');
  assert.equal(await panel.isVisible(),false);
  assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('color-trigger')),true);
  assert.deepEqual(errors,[]);
});
test('custom select keyboard Tab closes list and advances rather than trapping focus',{skip:unavailable},async t=>{
  const {page,errors}=await setup(t);
  const control=page.locator('.select-trigger[aria-controls=menu-ratio]');
  await control.click();
  assert.equal(await page.locator('#menu-ratio').isVisible(),true);
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('#menu-ratio').isVisible(),false);
  assert.notEqual(await page.evaluate(()=>document.activeElement.getAttribute('aria-controls')),'menu-ratio');
  assert.deepEqual(errors,[]);
});
test('light and dark fit narrow portrait and landscape work areas',{skip:unavailable},async t=>{
 const {page,errors}=await setup(t,{width:320,height:568});
 for (const viewport of [{width:320,height:568},{width:390,height:844},{width:568,height:320},{width:844,height:390},{width:1280,height:800}]){
  await page.setViewportSize(viewport);await page.waitForTimeout(150);
  for(const theme of ['light','dark']){
   await page.evaluate(theme=>{document.documentElement.dataset.theme=theme},theme);
   const size=await page.evaluate(()=>({w:document.documentElement.scrollWidth,h:document.documentElement.scrollHeight,innerW:innerWidth,innerH:innerHeight}));
   assert.ok(size.w<=size.innerW+1,JSON.stringify({viewport,theme,size}));
   assert.ok(size.h<=size.innerH+1,JSON.stringify({viewport,theme,size}));
  }
 }
 assert.deepEqual(errors,[]);
});
