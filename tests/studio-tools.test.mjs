// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Real built-app camera and audio mix regression; no external audio assets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;
try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright harness':false;
async function setup(t){const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url.href);await page.waitForFunction(()=>!document.querySelector('main').inert);return{page,errors}}
const setRange=(p,id,v)=>p.locator('#'+id).evaluate((e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))},v);
function noiseWav(){const sr=24000,n=sr*2,b=Buffer.alloc(44+n*2);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(sr,24);b.writeUInt32LE(sr*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);let r=13;for(let i=0;i<n;i++){r=(Math.imul(r,1664525)+1013904223)|0;b.writeInt16LE((r>>>20)-2048,44+2*i)}return b}
async function downloadAudio(page){await page.locator('#openExport').click();const d=page.waitForEvent('download');await page.locator('#exportAudio').click();const file=await d;const b=fs.readFileSync(await file.path());await page.locator('#exportDialog').evaluate(e=>e.close());return b}
test('camera endpoint edits cancel without change, apply true crop and persist through undo/reload',{skip},async t=>{
 const {page,errors}=await setup(t);await page.locator('[data-tab=motion]').click();
 await page.locator('#cameraCustomOpen').click();await page.locator('#cameraTo').click();await setRange(page,'cameraZoom',180);await page.locator('#cameraCancel').click();assert.equal(await page.locator('#cameraMotion').inputValue(),'none');
 await page.locator('#cameraCustomOpen').click();await page.locator('#cameraTo').click();await setRange(page,'cameraZoom',180);await setRange(page,'cameraX',85);await setRange(page,'cameraY',25);
 assert.notEqual(await page.locator('#cameraFromCanvas').evaluate(c=>c.toDataURL()),await page.locator('#cameraToCanvas').evaluate(c=>c.toDataURL()));
 await page.locator('#cameraFollow').check();await page.locator('#cameraApply').click();assert.equal(await page.locator('#cameraMotion').inputValue(),'custom');
 await setRange(page,'seek',0);let first=await page.locator('#canvas').evaluate(c=>c.toDataURL());await setRange(page,'seek',990);assert.notEqual(first,await page.locator('#canvas').evaluate(c=>c.toDataURL()));
 await page.locator('#undo').click();assert.equal(await page.locator('#cameraMotion').inputValue(),'none');await page.locator('#redo').click();await page.waitForTimeout(620);await page.reload();await page.waitForFunction(()=>!document.querySelector('main').inert);
 assert.equal(await page.locator('#cameraMotion').inputValue(),'custom');await page.locator('[data-tab=motion]').click();await page.locator('#cameraCustomOpen').click();await page.locator('#cameraTo').click();assert.equal(await page.locator('#cameraZoom').inputValue(),'180');assert.equal(await page.locator('#cameraX').inputValue(),'85');assert.equal(await page.locator('#cameraFollow').isChecked(),true);await page.locator('#cameraCancel').click();assert.deepEqual(errors,[]);
});
test('actual WAV export includes imported nonmusical audio only on its chosen time interval',{skip},async t=>{
 const {page,errors}=await setup(t);await page.locator('#soundOpen').click();await page.locator('#soundFiles').setInputFiles({name:'local-effect.wav',mimeType:'audio/wav',buffer:noiseWav()});await page.waitForFunction(()=>document.querySelectorAll('.sound-row').length===1);
 const start=page.locator('[data-sound-field=start]');await start.fill('1');await start.press('Tab');const gain=page.locator('[data-sound-field=gain]');await gain.fill('50');await gain.press('Tab');await page.locator('#closeSoundDialog').click();
 const mixed=await downloadAudio(page);await page.locator('#soundOpen').click();await page.getByRole('button',{name:'删除音频片段'}).click();await page.locator('#closeSoundDialog').click();const baseline=await downloadAudio(page);
 assert.equal(mixed.length,baseline.length);const sr=mixed.readUInt32LE(24);assert.equal(sr,48000);let peakIn=0,peakOut=0;for(let i=0;i<(mixed.length-44)/2;i++){const d=Math.abs(mixed.readInt16LE(44+2*i)-baseline.readInt16LE(44+2*i));if(i>=sr&&i<3*sr)peakIn=Math.max(peakIn,d);else peakOut=Math.max(peakOut,d)}assert.ok(peakIn>300);assert.equal(peakOut,0);assert.deepEqual(errors,[]);
});
