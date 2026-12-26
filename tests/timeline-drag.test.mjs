// Browser regression checks. Optional harness:
// TIMELINE_PLAYWRIGHT_PATH=<path to playwright module> TIMELINE_CHROMIUM=/usr/bin/chromium node --test tests/timeline-drag.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as module from 'node:module';

let chromium;
try {
  ({chromium} = await import(process.env.TIMELINE_PLAYWRIGHT_PATH || 'playwright'));
} catch { /* browser is optional for existing dependency-free Node tests */ }
const unsupported = !chromium || !module.stripTypeScriptTypes
  ? 'Optional Playwright browser harness unavailable' : false;
const fixture = `<meta name="viewport" content="width=device-width, initial-scale=1"><style>
body {margin:0}
#clips {margin:30px;display:flex;gap:8px;width:330px;height:80px;overflow:auto}
.clip {box-sizing:border-box;flex:0 0 100px;width:100px;height:65px;background:#ddd;padding:4px}
.clip-grip {display:block;touch-action:none;background:#888;height:25px;user-select:none}
.drag-source {opacity:.5}
.timeline-drag-ghost {opacity:.8}
.drop-before {outline:2px solid blue}
.drop-after {outline:2px solid red}
</style><div id="clips">
${Array.from({length:7},(_,i)=>`<div class="clip" data-clip-id="${i}" tabindex="0"><span class="clip-grip">grip</span><button data-clip-control>trim</button>Card ${i}</div>`).join('')}
</div><script type="module" id="fixture"></script>`;
async function setup(t, touch=false, extraOptions={}) {
 const browser = await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});
 t.after(()=>browser.close());
 const page = await browser.newPage({viewport:{width:580,height:480},hasTouch:touch,isMobile:touch});
 await page.setContent(fixture);
 const js=module.stripTypeScriptTypes(fs.readFileSync(new URL('../src/timeline-drag.ts',import.meta.url),'utf8')).replace('export function','function');
 await page.addScriptTag({content:`${js}
 const clips=document.querySelector('#clips');
 window.moves=[];window.started=0;window.ended=0;window.clicks=0;
 clips.addEventListener('click',()=>clicks++);
 window.drag=installTimelineDrag(clips,{
  ...${JSON.stringify(extraOptions)},
  onStart:()=>started++,onEnd:()=>ended++,
  onMove:(source,target,after)=>{
   moves.push([source,target,after]);
   const a=clips.querySelector('[data-clip-id="'+source+'"]');
   const b=clips.querySelector('[data-clip-id="'+target+'"]');
   b[after?'after':'before'](a);
  }
 });
 `});
 return page;
}
async function state(page) {
 return page.evaluate(()=>({moves,started,ended,clicks,dragging:drag.isDragging(),clean:!document.querySelector('.timeline-drag-ghost,.drag-source,.drop-before,.drop-after')&&!document.body.classList.contains('timeline-dragging')}));
}
test('mouse drag previews before committing; release click is suppressed', {skip:unsupported}, async t=>{
 const page=await setup(t);
 await page.mouse.move(70,40);await page.mouse.down();
 await page.mouse.move(254,40,{steps:8});
 assert.equal(await page.locator('.timeline-drag-ghost').count(),1);
 assert.equal(await page.locator('.drop-before,.drop-after').count(),1);
 assert.deepEqual((await state(page)).moves,[]);
 await page.mouse.up();
 assert.deepEqual(await state(page),{moves:[['0','2',false]],started:1,ended:1,clicks:0,dragging:false,clean:true});
 await page.locator('[data-clip-id="0"]').click();
 assert.equal((await state(page)).clicks,1);
});
test('escape, ordinary click and control exclusion do not reorder', {skip:unsupported}, async t=>{
 const page=await setup(t);
 await page.mouse.move(70,40);await page.mouse.down();await page.mouse.move(270,40);
 await page.keyboard.press('Escape');await page.mouse.up();
 assert.deepEqual(await state(page),{moves:[],started:1,ended:1,clicks:0,dragging:false,clean:true});
 await page.locator('[data-clip-id="0"] button').hover();await page.mouse.down();
 await page.mouse.move(300,60);await page.mouse.up();
 assert.equal((await state(page)).started,1);
 await page.locator('[data-clip-id="0"]').focus();await page.keyboard.press('Alt+ArrowRight');
 assert.deepEqual((await state(page)).moves,[['0','1',true]]);
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.clipId),'0');
});
test('vertical timeline edge scroll and drop use vertical geometry', {skip:unsupported}, async t=>{
 const page=await setup(t);
 await page.evaluate(()=>Object.assign(document.querySelector('#clips').style,{flexDirection:'column',height:'250px',width:'120px'}));
 await page.mouse.move(70,45);await page.mouse.down();await page.mouse.move(70,265,{steps:8});
 await page.waitForTimeout(350);
 assert.ok(await page.evaluate(()=>document.querySelector('#clips').scrollTop)>100);
 await page.mouse.up();
 const s=await state(page); assert.equal(s.moves.length,1);assert.equal(s.clean,true);
});
test('touch grip drags, ordinary touch card body scrolls', {skip:unsupported}, async t=>{
 const page=await setup(t,true);
 const cdp=await page.context().newCDPSession(page);
 async function touch(type,x,y) {await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});}
 await touch('touchStart',70,40);await touch('touchMove',252,40);await touch('touchEnd');
 assert.deepEqual((await state(page)).moves,[['0','2',false]]);
 await touch('touchStart',270,85);await touch('touchMove',90,85);await touch('touchEnd');
 assert.equal((await state(page)).started,1);
 await page.waitForTimeout(100);
 assert.ok(await page.evaluate(()=>document.querySelector('#clips').scrollLeft)>0);
});
test('scene ownership transfer can use the same global insertion slot', {skip:unsupported}, async t=>{
 const page=await setup(t,false,{groupAttribute:'data-scene-id'});
 await page.evaluate(()=>[...document.querySelectorAll('.clip')].forEach((el,i)=>el.dataset.sceneId=i===0?'a':'b'));
 await page.mouse.move(70,40);await page.mouse.down();
 await page.mouse.move(160,40,{steps:6});
 assert.equal(await page.locator('[data-clip-id="1"].drop-before').count(),1);
 await page.mouse.up();
 assert.deepEqual((await state(page)).moves,[['0','1',false]]);
});
test('custom scene-card IDs, grip and ghost class support independent filmstrip', {skip:unsupported}, async t=>{
 const page=await setup(t,false,{cardSelector:'.scene-card[data-scene-id]',gripSelector:'.scene-grip',idAttribute:'data-scene-id',ghostClass:'scene-drag-ghost'});
 await page.evaluate(()=>[...document.querySelectorAll('.clip')].forEach(el=>{el.classList.add('scene-card');el.dataset.sceneId=el.dataset.clipId;el.querySelector('.clip-grip').classList.add('scene-grip')}));
 await page.mouse.move(70,40);await page.mouse.down();await page.mouse.move(254,40,{steps:8});
 assert.equal(await page.locator('.scene-drag-ghost').count(),1);
 await page.mouse.up();
 assert.deepEqual((await state(page)).moves,[['0','2',false]]);
 assert.equal(await page.locator('.scene-drag-ghost').count(),0);
});
