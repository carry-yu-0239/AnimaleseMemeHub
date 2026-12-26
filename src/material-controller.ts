// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import {listMaterials} from './material-library.mjs';

type Kind='all'|'image'|'audio';
type Material={blobKey:string;kind:'image'|'audio';name:string;width?:number;height?:number;duration?:number;pinned:boolean;projectNames:string[];refCount:number};
type Options={
 getWorkspace:()=>any;
 getPreview:(item:Material)=>Promise<string|null|undefined>|string|null|undefined;
 previewAudio:(item:Material,onEnded:()=>void)=>Promise<boolean>;
 stopAudio:()=>void;
 pin:(item:Material)=>unknown|Promise<unknown>;
 unpin:(item:Material)=>unknown|Promise<unknown>;
 use:(item:Material,action:'replace'|'scene'|'audio')=>unknown|Promise<unknown>;
 importFiles:(files:File[])=>unknown|Promise<unknown>;
 cleanup:()=>unknown|Promise<unknown>;
 canAct:()=>boolean;
};
const $=(id:string)=>document.getElementById(id)!;
function node<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text=''){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e}
function glyph(name:string){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');svg.setAttribute('aria-hidden','true');use.setAttribute('href','#i-'+name);svg.append(use);return svg;
}
function button(label:string,icon:string|null,action:string,run:()=>void,cls='soft'){
 const b=node('button',cls);b.type='button';b.dataset.materialAction=action;b.title=label;b.setAttribute('aria-label',label);if(icon)b.append(glyph(icon));b.append(node('span','',label));b.addEventListener('click',run);return b;
}
const keyOf=(item:Material)=>item.kind+':'+item.blobKey;
function previewData(value:unknown):value is string {
 return typeof value==='string'&&value.length<=262144&&/^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
const seconds=(value?:number)=>Number.isFinite(value)?Number(value!.toFixed(2))+' 秒':'音频';
const dimension=(w?:number,h?:number)=>Number.isFinite(w)&&Number.isFinite(h)&&w!>0&&h!>0?`${Math.round(w!)} × ${Math.round(h!)}`:'图片';

/** Workspace assets are immutable shared blobs. This controller only issues
 * explicit actions; listing, previewing and filtering never edit a project. */
export function installMaterialController(options:Options){
 const dialog=$('materialDialog') as HTMLDialogElement,search=$('materialSearch') as HTMLInputElement,pinned=$('materialPinnedOnly') as HTMLInputElement,list=$('materialList'),status=$('materialStatus'),count=$('materialCount'),add=$('materialImport') as HTMLButtonElement,files=$('materialFiles') as HTMLInputElement,cleanup=$('materialCleanup') as HTMLButtonElement;
 const filters=Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-material-kind]'));
 let kind:Kind='all',busy=false,opener:HTMLElement|null=null,searchTimer=0,previewToken=0,audioKey:string|null=null;
 let generation=0,observer:IntersectionObserver|null=null,activeLoads=0;
 type PreviewJob={generation:number;item:Material;target:HTMLElement};
 let previewQueue:PreviewJob[]=[];
 const cache=new Map<string,string|null>();
 let cacheBytes=0;
 function remember(key:string,value:string|null){
  if(cache.has(key)){cacheBytes-=cache.get(key)?.length||0;cache.delete(key)}
  cache.set(key,value);cacheBytes+=value?.length||0;
  while(cache.size>64||cacheBytes>5*1024*1024){const oldest=cache.keys().next().value as string;cacheBytes-=cache.get(oldest)?.length||0;cache.delete(oldest)}
 }
 function clearPreviewQueue(){generation++;observer?.disconnect();observer=null;previewQueue=[]}
 function fillPreview(target:HTMLElement,value:string|null){if(!value)return;const image=node('img');image.alt='';image.decoding='async';image.src=value;image.addEventListener('error',()=>{if(image.parentElement===target)target.replaceChildren(glyph('image'))},{once:true});target.replaceChildren(image)}
 function pump(){
  while(activeLoads<3&&previewQueue.length){
   const job=previewQueue.shift()!;if(job.generation!==generation||!dialog.open||!job.target.isConnected)continue;
   const key=keyOf(job.item);if(cache.has(key)){fillPreview(job.target,cache.get(key)||null);continue}
   activeLoads++;Promise.resolve().then(()=>options.getPreview(job.item)).then(value=>{
    const safe=previewData(value)?value:null;remember(key,safe);
    if(job.generation===generation&&dialog.open)fillPreview(job.target,safe)
   },()=>{/* corrupt/missing previews stay as a neutral placeholder; retry on refresh */}).finally(()=>{activeLoads--;pump()});
  }
 }
 function setStatus(message='',error=false){
  status.textContent=message;status.hidden=!message;status.classList.toggle('material-error',error);status.setAttribute('role',error?'alert':'status');
 }
 function refreshAudioButtons(){
  for(const row of list.querySelectorAll<HTMLElement>('.material-card[data-material-key]')){
   const b=row.querySelector<HTMLButtonElement>('[data-material-action="preview"]');if(!b)continue;
   const playing=row.dataset.materialKey===audioKey;b.setAttribute('aria-pressed',String(playing));b.setAttribute('aria-label',playing?'停止试听':'试听音频');b.title=playing?'停止试听':'试听音频';b.replaceChildren(glyph(playing?'stop':'play'),node('span','',playing?'停止试听':'试听'))
  }
 }
 function stopPreview(){
  previewToken++;audioKey=null;
  try{options.stopAudio()}catch{}refreshAudioButtons()
 }
 async function play(item:Material){
  if(busy||options.canAct()===false)return;
  const key=keyOf(item);if(audioKey===key){stopPreview();return}
  stopPreview();const token=previewToken;audioKey=key;refreshAudioButtons();
  try{
   const playing=await options.previewAudio(item,()=>{if(token===previewToken){audioKey=null;refreshAudioButtons()}});
   if(token!==previewToken)return;
   if(!playing){audioKey=null;refreshAudioButtons()}
  }catch(err){if(token===previewToken){audioKey=null;refreshAudioButtons();setStatus(err instanceof Error?err.message:'试听失败',true)}}
 }
 function enabled(){return !busy&&options.canAct()!==false}
 function markBusy(){const ok=enabled();add.disabled=!ok;cleanup.disabled=!ok;($('materialClose') as HTMLButtonElement).disabled=busy;list.setAttribute('aria-busy',String(busy));for(const b of list.querySelectorAll<HTMLButtonElement>('button'))b.disabled=!ok}
 function render(){
  if(!dialog.open)return;clearPreviewQueue();const token=generation,workspace=options.getWorkspace();
  let matched:Material[]=[];try{matched=workspace?listMaterials(workspace,{query:search.value,kind,pinnedOnly:pinned.checked}):[]}catch(err){setStatus(err instanceof Error?err.message:'无法读取素材库',true)}
  count.textContent=matched.length+' 项素材';
  filters.forEach(b=>{const on=b.dataset.materialKind===kind;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on))});
  const fragment=document.createDocumentFragment(),jobs:PreviewJob[]=[];
  if(!matched.length){
   const empty=node('div','material-empty');empty.append(glyph('folder'),node('strong','',search.value.trim()||pinned.checked?'没有符合条件的素材':'素材库为空'));fragment.append(empty)
  }
  for(const item of matched){
   const key=keyOf(item),card=node('article','material-card'+(item.pinned?' pinned':''));card.dataset.materialKey=key;card.dataset.kind=item.kind;
   const thumb=node('div','material-preview');thumb.append(glyph(item.kind==='image'?'image':'volume'));
   if(item.kind==='image'){if(cache.has(key))fillPreview(thumb,cache.get(key)||null);else jobs.push({generation:token,item,target:thumb})}
   const info=node('div','material-info'),title=node('div','material-title');title.append(node('strong','',item.name||'未命名素材'));if(item.pinned)title.append(node('span','material-pinned-tag','已收藏'));
   const meta=node('div','material-meta');meta.append(node('span','',item.kind==='image'?dimension(item.width,item.height):seconds(item.duration)),node('span','material-refs',item.refCount?item.refCount+' 处引用':'未引用'));
   info.append(title,meta);
   const projects=(item.projectNames||[]).filter(Boolean);if(projects.length){
    const names=projects.slice(0,2).join(' · ')+(projects.length>2?' 等 '+projects.length+' 个项目':''),p=node('div','material-card-projects',names);p.title=projects.join('、');info.append(p)
   }
   const actions=node('div','material-actions');
   if(item.kind==='image'){
    actions.append(button('替换照片','image','replace',()=>void run('正在替换照片…',()=>options.use(item,'replace'),'已替换照片')),button('新建场景','add','scene',()=>void run('正在新建场景…',()=>options.use(item,'scene'),'已添加场景')))
   }else{
    const audition=button('试听','play','preview',()=>void play(item));audition.setAttribute('aria-label','试听音频');audition.setAttribute('aria-pressed','false');
    actions.append(audition,button('加入音效轨','add','audio',()=>void run('正在加入音效轨…',()=>options.use(item,'audio'),'已加入音效轨')))
   }
   const pinBtn=button(item.pinned?'取消收藏':'收藏',item.pinned?'check':null,'pin',()=>void run(item.pinned?'正在取消收藏…':'正在收藏…',()=>item.pinned?options.unpin(item):options.pin(item),item.pinned?'已取消收藏':'已收藏'),'soft material-pin');pinBtn.setAttribute('aria-pressed',String(item.pinned));actions.append(pinBtn);
   card.append(thumb,info,actions);fragment.append(card);
  }
  list.replaceChildren(fragment);markBusy();refreshAudioButtons();
  if('IntersectionObserver'in window&&jobs.length){
   const targets=new Map(jobs.map(j=>[j.target,j]));observer=new IntersectionObserver(changes=>{
    for(const entry of changes)if(entry.isIntersecting){const job=targets.get(entry.target as HTMLElement);observer?.unobserve(entry.target);targets.delete(entry.target as HTMLElement);if(job)previewQueue.push(job)}pump()
   },{rootMargin:'120px'});
   jobs.forEach(j=>observer!.observe(j.target))
  }else{previewQueue=jobs.slice(0,24);pump()}
 }
 async function run(message:string,action:()=>unknown|Promise<unknown>,success='已完成'){
  if(!enabled())return;stopPreview();busy=true;markBusy();setStatus(message);
  try{const result=await action();if(result===false)setStatus();else setStatus(typeof result==='string'&&result.trim()?result:success)}
  catch(err){setStatus(err instanceof Error?err.message:'素材操作失败',true)}
  finally{busy=false;if(dialog.open)render()}
 }
 function changeFilter(next:Kind){if(!['all','image','audio'].includes(next))return;stopPreview();kind=next;if(!busy)setStatus();render()}
 function open(next?:Kind){
  if(options.canAct()===false)return;
  if(next&&['all','image','audio'].includes(next))kind=next;
  if(dialog.open){stopPreview();render();return}
  opener=document.activeElement as HTMLElement;setStatus();dialog.showModal();render()
 }
 function close(){stopPreview();clearPreviewQueue();if(searchTimer)clearTimeout(searchTimer);searchTimer=0;if(dialog.open)dialog.close()}
 search.addEventListener('input',()=>{stopPreview();if(searchTimer)clearTimeout(searchTimer);const clearStatus=!busy;searchTimer=window.setTimeout(()=>{searchTimer=0;if(clearStatus&&!busy)setStatus();render()},100)});
 pinned.addEventListener('change',()=>{stopPreview();if(!busy)setStatus();render()});
 for(const b of filters){b.addEventListener('click',()=>changeFilter(b.dataset.materialKind as Kind));b.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const i=e.key==='Home'?0:e.key==='End'?filters.length-1:(filters.indexOf(b)+(e.key==='ArrowLeft'?-1:1)+filters.length)%filters.length;filters[i].click();filters[i].focus()}})}
 add.addEventListener('click',()=>{if(enabled())files.click()});
 files.addEventListener('change',()=>{const chosen=Array.from(files.files||[]);files.value='';if(chosen.length)void run('正在导入素材…',()=>options.importFiles(chosen),'导入完成')});
 cleanup.addEventListener('click',()=>void run('正在检查素材…',options.cleanup,'清理完成'));
 $('materialClose').addEventListener('click',e=>{e.preventDefault();if(!busy)close()});
 dialog.addEventListener('cancel',e=>{e.preventDefault();if(!busy)close()});dialog.addEventListener('close',()=>{stopPreview();clearPreviewQueue();if(opener?.isConnected)opener.focus({preventScroll:true});opener=null});
 return {open,close,refresh(){if(dialog.open)render()}};
}
