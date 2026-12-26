import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let chromium;try{({chromium}=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright'))}catch{}
const url=new URL('../dist/index.html',import.meta.url);
const skip=!chromium||!fs.existsSync(url)?'Build editor and provide optional Playwright harness':false;
test('mobile canvas, transport and tool sheets remain accessible in both orientations',{skip},async t=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});
 t.after(()=>browser.close());
 for(const [width,height,minCanvas] of [[320,568,210],[390,844,260],[568,320,145],[844,390,205]]){
  const page=await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url.href);await page.waitForFunction(()=>!document.querySelector('main').inert);
  const bounds=await page.locator('#canvas').boundingBox();assert.ok(bounds.height>=minCanvas-1,JSON.stringify({width,height,bounds}));
  const geometry=await page.evaluate(()=>{const box=id=>{const b=document.querySelector(id).getBoundingClientRect();return {x:b.x,y:b.y,r:b.right,b:b.bottom,w:b.width,h:b.height}};return {time:box('#timing'),buttons:['#play','#stop','#mobileSceneMenu','#soundOpen','#timelineZoom','#addPage'].map(box),axis:getComputedStyle(document.querySelector('#clips')).flexDirection,overflow:document.documentElement.scrollWidth>innerWidth+1||document.documentElement.scrollHeight>innerHeight+1}});
  assert.equal(geometry.axis,'row');assert.equal(geometry.overflow,false);
  for(const b of geometry.buttons){assert.ok(b.w>=43.9&&b.h>=43.9,JSON.stringify({width,b}));assert.ok(b.x>=0&&b.r<=width+1&&b.y>=0&&b.b<=height+1);assert.ok(b.r<=geometry.time.x||b.x>=geometry.time.r||b.b<=geometry.time.y||b.y>=geometry.time.b,JSON.stringify({width,b,time:geometry.time}));}
  await page.locator('#mobileSceneMenu').click();assert.ok(await page.locator('#sceneImportPhotos').isVisible());await page.locator('#closeSceneDialog').click();
  await page.locator('#aboutBrand').click();assert.ok(await page.locator('#aboutDialog').isVisible());await page.locator('#aboutDialog').evaluate(d=>d.close());
  for(const [tool,last] of [['photo','#photoZoom'],['bubbles','#styleGrid'],['text','#mirror'],['voice','#resetVoice'],['motion','#previewMotion']]){
   await page.locator('[data-mobile-tool='+tool+']').click();await page.locator(last).scrollIntoViewIfNeeded();
   assert.ok(await page.locator(last).isVisible(),tool);assert.equal(await page.locator('#inspectorTabs').isVisible(),false);
   if(tool==='motion')assert.ok(await page.locator('#mobileCanvasTools #anim').isVisible());
  }
  await page.locator('[data-mobile-tool=motion]').click();
  assert.deepEqual(errors,[]);
  await page.close();
 }
});
