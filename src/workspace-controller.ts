// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import {listWorkspaceProjects} from './workspace-model.mjs';

type Entry={id:string;title:string;createdAt:number;updatedAt:number;cover:string|null;project:{scenes?:unknown[]};deletedAt:number|null};
type Workspace={activeId:string|null;projects:Entry[]};
type WorkspaceControllerOptions={
 getWorkspace:()=>Workspace;
 openProject:(id:string)=>unknown|Promise<unknown>;
 duplicateProject:(id:string)=>unknown|Promise<unknown>;
 trashProject:(id:string)=>unknown|Promise<unknown>;
 restoreProject:(id:string)=>unknown|Promise<unknown>;
 purgeProject:(id:string)=>unknown|Promise<unknown>;
 canAct:()=>boolean;
};
const $=(id:string)=>document.getElementById(id);
function node<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text=''){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e}
function glyph(name:string){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');svg.setAttribute('aria-hidden','true');use.setAttribute('href','#i-'+name);svg.append(use);return svg;
}
function validCover(value:unknown):value is string {
 return typeof value==='string'&&value.length<=65536&&/^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
const dateFormat=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric'});
const fullDateFormat=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'numeric',day:'numeric'});
const timeFormat=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
function friendlyDate(stamp:number){
 if(!Number.isFinite(stamp))return '';
 const date=new Date(stamp),now=new Date(),yesterday=new Date(now.getFullYear(),now.getMonth(),now.getDate()-1),sameDay=(a:Date,b:Date)=>a.toDateString()===b.toDateString();
 if(Number.isNaN(date.getTime()))return '';
 const day=sameDay(date,now)?'今天':sameDay(date,yesterday)?'昨天':date.getFullYear()===now.getFullYear()?dateFormat.format(date):fullDateFormat.format(date);
 return day+' '+timeFormat.format(date);
}
function makeButton(label:string,iconName:string,action:string,run:()=>void,primary=false){
 const b=node('button',primary?'soft workspace-open':'icon-btn workspace-action');b.type='button';b.dataset.workspaceAction=action;b.title=label;b.setAttribute('aria-label',label);
 b.append(glyph(iconName));if(primary)b.append(node('span','',label));
 b.addEventListener('click',run);return b;
}

/** Render the workspace manifest; operations belong to the app's persistent store. */
export function installWorkspaceController(options:WorkspaceControllerOptions){
 const list=$('projectList')!,liveTab=$('projectsActive') as HTMLButtonElement,trashTab=$('projectsTrash') as HTMLButtonElement,count=$('projectListCount');
 const purgeDialog=$('purgeDialog') as HTMLDialogElement,purgeName=$('purgeName');
 const status=$('projectListStatus')||node('p','workspace-list-status');
 if(!status.isConnected){status.id='projectListStatus';status.setAttribute('aria-live','polite');status.hidden=true;list.after(status)}
 let archived=false,busy=false;
 const entries=()=>{const w=options.getWorkspace();if(!w||!Array.isArray(w.projects))return [];return listWorkspaceProjects(w,{includeDeleted:archived}).filter((p:Entry)=>archived?p.deletedAt!=null:p.deletedAt==null) as Entry[]};
 function setStatus(message=''){status.hidden=!message;status.textContent=message;if(message)status.setAttribute('role','alert')}
 function tabState(tab:HTMLButtonElement,active:boolean){tab.classList.toggle('active',active);if(tab.getAttribute('role')==='tab'){tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1}else tab.setAttribute('aria-pressed',String(active));tab.disabled=busy}
 function actionEnabled(){return !busy&&options.canAct()!==false}
 function cover(entry:Entry){
  const wrap=node('div','workspace-cover');
  const placeholder=()=>{wrap.replaceChildren(glyph('film'));wrap.classList.add('workspace-cover-placeholder')};
  if(validCover(entry.cover)){
   const img=node('img');img.alt='';img.decoding='async';img.loading='lazy';img.src=entry.cover;img.addEventListener('error',placeholder,{once:true});wrap.append(img)
  }else placeholder();
  return wrap;
 }
 function confirmPurge(entry:Entry):Promise<boolean>{
  if(!purgeDialog||!purgeName||purgeDialog.open)return Promise.resolve(false);
  purgeName.textContent=entry.title;purgeDialog.returnValue='';
  return new Promise(resolve=>{
   const onClose=()=>resolve(purgeDialog.returnValue==='confirm');
   purgeDialog.addEventListener('close',onClose,{once:true});
   try{purgeDialog.showModal();($('purgeCancel') as HTMLButtonElement|undefined)?.focus({preventScroll:true})}
   catch{purgeDialog.removeEventListener('close',onClose);resolve(false)}
  });
 }
 async function run(entry:Entry,action:string,callback:(id:string)=>unknown|Promise<unknown>){
  if(!actionEnabled())return;busy=true;setStatus();render();
  try{
   if(action==='purge'&&!(await confirmPurge(entry)))return;
   if(options.canAct()===false)return;
   const result=await callback(entry.id);if(result===false)throw Error('未能完成项目操作');
  }catch(err){setStatus(err instanceof Error?err.message:'未能完成项目操作')}
  finally{
   busy=false;render();
   // Preserve focus only while the project manager is still on screen.
   if(list.closest('dialog')?.open){
    const same=Array.from(list.querySelectorAll<HTMLElement>('.workspace-project')).find(el=>el.dataset.projectId===entry.id);
    (same?.querySelector<HTMLButtonElement>(`[data-workspace-action="${action}"]`)||same?.querySelector<HTMLButtonElement>('button')||list.querySelector<HTMLButtonElement>('button')||(archived?trashTab:liveTab))?.focus({preventScroll:true})
   }
  }
 }
 function render(){
  const workspace=options.getWorkspace()||{activeId:null,projects:[]},current=entries(),liveCount=workspace.projects.filter(p=>p.deletedAt==null).length,fragment=document.createDocumentFragment();
  tabState(liveTab,!archived);tabState(trashTab,archived);list.setAttribute('aria-busy',String(busy));
  if(count)count.textContent=current.length+(archived?' 个已移入回收站':' 个项目');
  if(!current.length){const empty=node('div','workspace-empty');empty.append(glyph(archived?'delete':'film'),node('strong','',archived?'回收站为空':'还没有项目'));fragment.append(empty)}
  for(const entry of current){
   const active=!archived&&workspace.activeId===entry.id,card=node('article','workspace-project'+(active?' active':''));card.dataset.projectId=entry.id;if(active)card.setAttribute('aria-current','true');
   card.append(cover(entry));
   const main=node('div','workspace-project-main'),title=node('div','workspace-project-title');title.append(node('strong','',entry.title||'未命名项目'));
   if(active)title.append(node('span','workspace-active-tag','当前项目'));
   const sceneCount=Array.isArray(entry.project?.scenes)?entry.project.scenes.length:0;
   const metadata=node('div','workspace-project-meta');
   metadata.append(node('span','workspace-scene-count',sceneCount+' 个场景'),node('span','workspace-date',(archived?'移入于 ':'')+friendlyDate(archived?entry.deletedAt!:entry.updatedAt)));
   main.append(title,metadata);card.append(main);
   const actions=node('div','workspace-project-actions');
   if(archived){
    actions.append(makeButton('恢复','undo','restore',()=>void run(entry,'restore',options.restoreProject),true),
     makeButton('永久删除','delete','purge',()=>void run(entry,'purge',options.purgeProject)));
   }else{
    const label=active?'继续编辑':'打开';
    const open=makeButton(label,'folder','open',()=>void run(entry,'open',options.openProject),true);
    const duplicate=makeButton('复制项目','copy','duplicate',()=>void run(entry,'duplicate',options.duplicateProject));
    const trash=makeButton('移入回收站','delete','trash',()=>void run(entry,'trash',options.trashProject));
    if(liveCount<=1){trash.disabled=true;trash.title='至少保留一个项目';trash.setAttribute('aria-description','至少保留一个项目')}
    actions.append(open,duplicate,trash)
   }
   if(!actionEnabled())actions.querySelectorAll('button').forEach(b=>b.disabled=true);
   card.append(actions);fragment.append(card);
  }
  list.replaceChildren(fragment);
 }
 function showActive(){if(busy)return;archived=false;setStatus();render()}
 function showTrash(){if(busy)return;archived=true;setStatus();render()}
 liveTab.addEventListener('click',showActive);trashTab.addEventListener('click',showTrash);
 for(const tab of [liveTab,trashTab])tab.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?liveTab:e.key==='End'?trashTab:tab===liveTab?trashTab:liveTab;next.click();next.focus()}});
 render();
 return {refresh:render,showActive,showTrash};
}
