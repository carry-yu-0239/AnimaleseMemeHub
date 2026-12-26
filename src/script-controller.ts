// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import {extractScript,parseScriptText} from './script-model.mjs';

type ScriptRow = {clipId?:string;roleId?:string;speaker?:string;text?:string;hold?:number;kind:'dialogue'|'pause';pauseSeconds?:number};
type ScriptScene = {sceneId?:string;name:string;rows:ScriptRow[]};
type ScriptControllerOptions = {
  getProject:()=>any;
  apply:(draft:ScriptScene[])=>boolean|void|Promise<boolean|void>;
  audition:(row:ScriptRow)=>void|Promise<void>;
  stopAudition?:()=>void;
  beforeOpen?:()=>void;
  canOpen?:()=>boolean;
};
const $=(id:string)=>document.getElementById(id)!;
function node<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text=''){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e}
function button(text:string,title:string,action:()=>void,cls='soft'){
 const b=node('button',cls,text);b.type='button';b.title=title;b.setAttribute('aria-label',title);b.addEventListener('click',action);return b;
}
function fieldLabel(caption:string,control:HTMLElement,cls=''){
 const label=node('label',cls);label.append(node('span','script-field-label',caption),control);return label;
}
function numeric(value:number,min:number,max:number,label:string){
 const e=node('input','input script-number');e.type='number';e.min=String(min);e.max=String(max);e.step='0.1';e.inputMode='decimal';e.value=Number.isFinite(value)?String(value):'';e.setAttribute('aria-label',label);return e;
}
const clone=<T,>(value:T):T=>structuredClone(value);

/** Local, atomic script workshop. No draft edits reach app state until Apply. */
export function installScriptController(options:ScriptControllerOptions){
 const dialog=$('scriptDialog') as HTMLDialogElement, rows=$('scriptRows'),summary=$('scriptSummary'),bulk=$('scriptBulkInput') as HTMLTextAreaElement,applyButton=$('scriptApply') as HTMLButtonElement;
 let draft:ScriptScene[]=[],selectedScene=0,opener:HTMLElement|null=null,dirty=false,applying=false,auditionToken=0,playingButton:HTMLButtonElement|null=null;
 const roleMenu=node('div','select-popup script-role-menu');roleMenu.id='scriptRoleMenu';roleMenu.setAttribute('role','listbox');roleMenu.hidden=true;dialog.append(roleMenu);
 let roleTrigger:HTMLButtonElement|null=null,roleButtons:HTMLButtonElement[]=[],roleFocus=0;
 function closeRoleMenu(restore=false){if(!roleTrigger)return;const trigger=roleTrigger;roleTrigger=null;trigger.setAttribute('aria-expanded','false');if(typeof roleMenu.hidePopover==='function'&&roleMenu.matches(':popover-open'))roleMenu.hidePopover();roleMenu.hidden=true;roleMenu.replaceChildren();if(restore)trigger.focus({preventScroll:true})}
 function positionRoleMenu(){if(!roleTrigger)return;const r=roleTrigger.getBoundingClientRect(),vv=window.visualViewport,vh=vv?.height||innerHeight,vw=vv?.width||innerWidth,top=vv?.offsetTop||0,left=vv?.offsetLeft||0,w=Math.min(vw-20,Math.max(164,r.width)),below=top+vh-r.bottom,above=r.top-top,h=Math.min(roleMenu.scrollHeight+4,240,Math.max(88,below-12,above-12));Object.assign(roleMenu.style,{width:w+'px',maxHeight:h+'px',left:Math.max(left+10,Math.min(left+vw-w-10,r.left))+'px',top:Math.max(top+10,Math.min(top+vh-h-10,below<h+10&&above>below?r.top-h-5:r.bottom+5))+'px'})}
 function focusRoleOption(i:number){if(!roleButtons.length)return;roleFocus=(i+roleButtons.length)%roleButtons.length;roleButtons[roleFocus].focus({preventScroll:true});roleButtons[roleFocus].scrollIntoView({block:'nearest'})}
 function showRoleMenu(trigger:HTMLButtonElement,optionsList:[string,string][],selected:string,choose:(id:string)=>void){
  if(roleTrigger===trigger){closeRoleMenu(true);return}closeRoleMenu();roleTrigger=trigger;roleMenu.replaceChildren();roleButtons=[];
  for(const [id,name] of optionsList){const b=button('',name,()=>{closeRoleMenu(true);choose(id)});b.className='';b.setAttribute('role','option');b.setAttribute('aria-selected',String(id===selected));b.append(node('span','',name),node('span','select-check',id===selected?'✓':''));roleMenu.append(b);roleButtons.push(b)}
  trigger.setAttribute('aria-expanded','true');roleMenu.hidden=false;if(typeof roleMenu.showPopover==='function'){roleMenu.setAttribute('popover','manual');roleMenu.showPopover()}positionRoleMenu();focusRoleOption(Math.max(0,optionsList.findIndex(([id])=>id===selected)));
 }
 roleMenu.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeRoleMenu(true)}else if(e.key==='Tab'){closeRoleMenu(true)}else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();e.stopPropagation();focusRoleOption(e.key==='Home'?0:e.key==='End'?roleButtons.length-1:roleFocus+(e.key==='ArrowDown'?1:-1))}});
 dialog.addEventListener('pointerdown',e=>{if(roleTrigger&&!roleTrigger.contains(e.target as Node)&&!roleMenu.contains(e.target as Node))closeRoleMenu()},true);
 dialog.addEventListener('scroll',()=>{if(roleTrigger)positionRoleMenu()},true);
 window.addEventListener('resize',()=>{if(roleTrigger)positionRoleMenu()});
 window.visualViewport?.addEventListener('resize',()=>{if(roleTrigger)positionRoleMenu()});
 function stopAudition(){auditionToken++;options.stopAudition?.();if(playingButton){playingButton.textContent='▶';playingButton.setAttribute('aria-pressed','false');playingButton=null}}
 function status(error=''){
  const total=draft.reduce((sum,s)=>sum+s.rows.length,0),pauses=draft.reduce((sum,s)=>sum+s.rows.filter(r=>r.kind==='pause').length,0);
  summary.textContent=error||`${draft.length} 个场景 · ${total-pauses} 条台词 · ${pauses} 处停顿${dirty?' · 未应用更改':''}`;
  summary.classList.toggle('script-error',!!error);summary.setAttribute('role',error?'alert':'status');
 }
 function edit(){dirty=true;status()}
 function roles(){
  const source=extractScript(options.getProject()) as ScriptScene[];
  const list=new Map<string,string>();for(const s of [...source,...draft])for(const r of s.rows)if(r.kind==='dialogue'&&r.roleId)list.set(r.roleId,r.speaker||'角色');
  return list;
 }
 function newRow(scene:ScriptScene):ScriptRow{
  const prev=[...scene.rows].reverse().find(r=>r.kind==='dialogue'),known=roles().entries().next().value as [string,string]|undefined;
  return {kind:'dialogue',speaker:prev?.speaker||known?.[1]||'角色 1',roleId:prev?prev.roleId:known?.[0],text:'',hold:prev?.hold??.6};
 }
 function chooseScene(si:number){selectedScene=si;rows.querySelectorAll('.script-scene').forEach((el,i)=>el.classList.toggle('selected',i===si))}
 function focusRow(si:number,ri:number){const section=rows.children[si] as HTMLElement|undefined;section?.querySelectorAll<HTMLElement>('.script-row')[ri]?.querySelector<HTMLElement>('textarea,input,select,button')?.focus({preventScroll:true})}
 function moveRow(si:number,ri:number,delta:number){const list=draft[si].rows,to=ri+delta;if(to<0||to>=list.length)return;stopAudition();[list[ri],list[to]]=[list[to],list[ri]];selectedScene=si;edit();render();focusRow(si,to)}
 function moveScene(si:number,delta:number){const to=si+delta;if(to<0||to>=draft.length)return;stopAudition();[draft[si],draft[to]]=[draft[to],draft[si]];selectedScene=to;edit();render();rows.children[to]?.querySelector<HTMLInputElement>('.script-scene-name')?.focus({preventScroll:true})}
 function addRow(si:number,pause=false){const scene=draft[si];stopAudition();scene.rows.push(pause?{kind:'pause',pauseSeconds:1}:newRow(scene));selectedScene=si;edit();render();focusRow(si,scene.rows.length-1)}
 function addScene(after=draft.length-1){stopAudition();const scene:ScriptScene={name:'场景 '+(draft.length+1),rows:[]};scene.rows.push(newRow(scene));const si=Math.max(0,after+1);draft.splice(si,0,scene);selectedScene=si;edit();render();rows.children[si]?.querySelector<HTMLInputElement>('.script-scene-name')?.focus({preventScroll:true})}
 async function play(row:ScriptRow,b:HTMLButtonElement){
  if(playingButton===b){stopAudition();status();return}
  stopAudition();const token=auditionToken;playingButton=b;b.textContent='■';b.setAttribute('aria-pressed','true');
  try{await options.audition(clone(row))}catch(err){if(token===auditionToken)status(err instanceof Error?err.message:'试听失败')}
  finally{if(token===auditionToken){playingButton=null;b.textContent='▶';b.setAttribute('aria-pressed','false')}}
 }
 function render(){
  closeRoleMenu();const roleList=roles(),fragment=document.createDocumentFragment();
  for(const [si,scene] of draft.entries()){
   const section=node('section','script-scene'+(si===selectedScene?' selected':''));section.dataset.sceneIndex=String(si);section.addEventListener('focusin',()=>chooseScene(si));section.addEventListener('pointerdown',()=>chooseScene(si));
   const header=node('div','script-scene-head'),title=node('input','input script-scene-name');title.type='text';title.maxLength=60;title.value=scene.name;title.setAttribute('aria-label','场景 '+(si+1)+' 名称');title.addEventListener('input',()=>{scene.name=title.value;edit()});
   const order=node('span','script-scene-order',String(si+1).padStart(2,'0'));header.append(order,title);
   const sceneActions=node('div','script-scene-actions');
   const prev=button('↑','上移场景',()=>moveScene(si,-1),'icon-btn');prev.disabled=si===0;
   const next=button('↓','下移场景',()=>moveScene(si,1),'icon-btn');next.disabled=si===draft.length-1;
   const del=button('×','移除场景',()=>{if(draft.length<=1)return;stopAudition();draft.splice(si,1);selectedScene=Math.min(si,draft.length-1);edit();render()},'icon-btn');del.disabled=draft.length<=1;
   sceneActions.append(prev,next,del);header.append(sceneActions);section.append(header);
   for(const [ri,row] of scene.rows.entries()){
    const item=node('div','script-row'+(row.kind==='pause'?' script-row-pause':''));item.dataset.kind=row.kind;item.dataset.rowIndex=String(ri);
    if(row.clipId)item.dataset.clipId=row.clipId;
    const role=node('div','script-row-role');
    const text=node('div','script-row-text'),hold=node('div','script-row-hold');
    if(row.kind==='pause'){
      role.append(node('strong','script-pause-label','停顿'));
      text.append(node('span','script-pause-caption','—'));
      const seconds=numeric(row.pauseSeconds??1,.1,20,'停顿时长（秒）');seconds.addEventListener('input',()=>{row.pauseSeconds=seconds.valueAsNumber;edit()});hold.append(fieldLabel('秒',seconds));
    }else{
      const roleShell=node('div','select-shell'),trigger=node('button','select-trigger script-role-select');trigger.type='button';trigger.setAttribute('role','combobox');trigger.setAttribute('aria-label','台词 '+(ri+1)+' 角色');trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-controls',roleMenu.id);trigger.setAttribute('aria-expanded','false');
      const value=node('span','select-value'),arrow=node('span','select-chevron');arrow.setAttribute('aria-hidden','true');arrow.innerHTML='<svg viewBox="0 0 20 20"><path d="m5 7 5 5 5-5"/></svg>';trigger.append(value,arrow);roleShell.append(trigger);
      const speaker=node('input','input script-new-role');speaker.type='text';speaker.maxLength=30;speaker.placeholder='角色名称';speaker.value=row.speaker||'';speaker.setAttribute('aria-label','新角色名称');
      const syncRole=()=>{value.textContent=row.roleId&&roleList.has(row.roleId)?roleList.get(row.roleId)!:'新角色';speaker.hidden=!!(row.roleId&&roleList.has(row.roleId))};syncRole();
      speaker.addEventListener('input',()=>{row.roleId=undefined;row.speaker=speaker.value;edit()});
      const choose=(id:string)=>{stopAudition();if(id){row.roleId=id;row.speaker=roleList.get(id);speaker.value=row.speaker||''}else{if(row.roleId){row.speaker='';speaker.value=''}row.roleId=undefined}syncRole();if(!id)speaker.focus();edit()};
      const openMenu=()=>showRoleMenu(trigger,[...roleList.entries(),['','新角色']],row.roleId||'',choose);
      trigger.addEventListener('click',openMenu);trigger.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp','Enter',' '].includes(e.key)){e.preventDefault();e.stopPropagation();openMenu()}});
      role.append(roleShell,speaker);
      const ta=node('textarea','input script-line');ta.rows=2;ta.maxLength=500;ta.value=row.text||'';ta.placeholder='输入台词';ta.setAttribute('aria-label','台词 '+(ri+1));ta.addEventListener('input',()=>{row.text=ta.value;edit()});text.append(ta);
      const duration=numeric(row.hold??.6,0,2.5,'台词后停留（秒）');duration.addEventListener('input',()=>{row.hold=duration.valueAsNumber;edit()});hold.append(fieldLabel('停留（秒）',duration));
    }
    const actions=node('div','script-row-actions');const playBtn=button('▶','试听此行',()=>void play(row,playBtn),'icon-btn script-play');playBtn.setAttribute('aria-pressed','false');playBtn.disabled=row.kind==='pause';
    const up=button('↑','上移此行',()=>moveRow(si,ri,-1),'icon-btn');up.disabled=ri===0;
    const down=button('↓','下移此行',()=>moveRow(si,ri,1),'icon-btn');down.disabled=ri===scene.rows.length-1;
    const remove=button('×','删除此行',()=>{stopAudition();scene.rows.splice(ri,1);selectedScene=si;edit();render();focusRow(si,Math.min(ri,scene.rows.length-1))},'icon-btn');
    actions.append(playBtn,up,down,remove);item.append(role,text,hold,actions);section.append(item);
   }
   const add=node('div','script-scene-add');add.append(button('+ 台词','为此场景添加台词',()=>addRow(si)),button('+ 停顿','为此场景添加停顿',()=>addRow(si,true)),button('+ 场景','在此处插入场景',()=>addScene(si)));section.append(add);fragment.append(section);
  }
  rows.replaceChildren(fragment);
 }
 function importLines(){
  if(!bulk.value.trim())return;
  try{
   const selected=draft[Math.min(Math.max(selectedScene,0),draft.length-1)],fallback=[...selected.rows].reverse().find(r=>r.kind==='dialogue')?.speaker||'角色 1';
   const parsed=parseScriptText(bulk.value,fallback) as ScriptScene[];for(const s of parsed)for(const r of s.rows)if(r.kind==='dialogue'&&r.hold==null)r.hold=.6;if(!parsed.length){status('没有可导入的台词');return}
   const hasHeadings=/(?:^|\n)\s*\[\s*场景(?:\s+|[:：]\s*)(.+?)\s*\]\s*(?=\n|$)/u.test(bulk.value);
   stopAudition();
   if(hasHeadings){const pos=selectedScene+1;draft.splice(pos,0,...parsed);selectedScene=pos}
   else selected.rows.push(...parsed.flatMap(s=>s.rows));
   bulk.value='';edit();render();
  }catch(err){status(err instanceof Error?err.message:'无法解析台词')}
 }
 function validate(){
  if(!draft.length)throw Error('至少保留一个场景');
  for(const [si,s] of draft.entries()){
   if(!s.name.trim())throw Error('请填写第 '+(si+1)+' 个场景名称');
   for(const [ri,r] of s.rows.entries()){
    const where=`场景 ${si+1} 的第 ${ri+1} 行`;
    if(r.kind==='pause'){if(!Number.isFinite(r.pauseSeconds)||r.pauseSeconds!<.1||r.pauseSeconds!>20)throw Error(where+'：停顿应为 0.1–20 秒')}
    else if(!(r.speaker||'').trim())throw Error(where+'：请填写角色名称');
    else if(!Number.isFinite(r.hold)||r.hold!<0||r.hold!>2.5)throw Error(where+'：停留应为 0–2.5 秒')
   }
  }
 }
 async function apply(){
  if(applying||!dialog.open)return;stopAudition();if(!dirty){close();return;}
  try{validate();applying=true;applyButton.disabled=true;rows.inert=true;
   const accepted=await options.apply(clone(draft));if(accepted===false){status('更改未能应用');return}
   close();
  }catch(err){status(err instanceof Error?err.message:'无法应用台词')}
  finally{applying=false;applyButton.disabled=false;rows.inert=false}
 }
 function close(){closeRoleMenu();stopAudition();if(dialog.open)dialog.close();else discard()}
 function discard(){closeRoleMenu();stopAudition();draft=[];dirty=false;bulk.value='';rows.replaceChildren();opener?.focus({preventScroll:true});opener=null}
 function open(trigger?:HTMLElement){if(dialog.open||options.canOpen?.()===false)return;options.beforeOpen?.();opener=trigger||document.activeElement as HTMLElement;draft=clone(extractScript(options.getProject()) as ScriptScene[]);selectedScene=Math.max(0,draft.findIndex(s=>s.sceneId===options.getProject().activeSceneId));dirty=false;bulk.value='';render();status();dialog.showModal()}
 for(const id of ['scriptOpen','scriptOpenMobile'])$(id)?.addEventListener('click',e=>open(e.currentTarget as HTMLElement));
 $('scriptAddScene').addEventListener('click',()=>addScene());$('scriptImportLines').addEventListener('click',importLines);applyButton.addEventListener('click',()=>void apply());
 for(const id of ['scriptCancel','scriptClose'])$(id)?.addEventListener('click',()=>{if(!applying)close()});
 dialog.addEventListener('cancel',e=>{e.preventDefault();if(roleTrigger){closeRoleMenu(true);return}if(!applying)close()});dialog.addEventListener('close',discard);
 return {open,close,isOpen:()=>dialog.open};
}
