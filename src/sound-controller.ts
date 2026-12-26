// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import {soundAsset} from './sound-project.mjs';

type SoundClip={id:string;assetId:string;start:number;offset:number;duration:number;gain:number;fadeIn:number;fadeOut:number};
type SoundPatch=Partial<Omit<SoundClip,'id'|'assetId'>>;
type SoundControllerOptions={
 getProject:()=>any;getTime:()=>number;getDuration:()=>number;
 importFiles:(files:File[])=>unknown|Promise<unknown>;
 patch:(id:string,patch:SoundPatch)=>unknown|Promise<unknown>;
 duplicate:(id:string)=>unknown|Promise<unknown>;
 remove:(id:string)=>unknown|Promise<unknown>;
 audition:(id:string)=>void|Promise<void>;
 stopAudition?:()=>void;beforeOpen?:()=>void;canOpen?:()=>boolean;
};
const $=(id:string)=>document.getElementById(id)!;
function node<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text=''){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e}
function button(text:string,label:string,action:()=>void,cls='icon-btn'){
 const b=node('button',cls,text);b.type='button';b.title=label;b.setAttribute('aria-label',label);b.addEventListener('click',action);return b;
}
const round=(n:number)=>Math.round(n*1000)/1000;

/** Sound edits are committed on input change, independently from dialogue. */
export function installSoundController(options:SoundControllerOptions){
 const dialog=$('soundDialog') as HTMLDialogElement, rows=$('soundRows'), summary=$('soundSummary'),files=$('soundFiles') as HTMLInputElement,add=$('addSoundFiles') as HTMLButtonElement;
 let opener:HTMLElement|null=null,selected='',busy=false,auditionToken=0,playingButton:HTMLButtonElement|null=null;
 const clips=():SoundClip[]=>options.getProject().soundClips||[];
 function status(error=''){
  const count=clips().length,duration=options.getDuration(),outside=clips().filter(c=>c.start>=duration||c.start+c.duration>duration+1e-6).length;
  summary.textContent=error||`${count} 个音频片段${outside?' · '+outside+' 个超出视频时长':''}`;
  summary.classList.toggle('sound-error',!!error);summary.setAttribute('role',error?'alert':'status');
 }
 function stop(){auditionToken++;options.stopAudition?.();if(playingButton){playingButton.textContent='▶';playingButton.setAttribute('aria-pressed','false');playingButton=null}}
 function choose(id:string){selected=id;for(const el of rows.querySelectorAll<HTMLElement>('.sound-row'))el.classList.toggle('selected',el.dataset.soundId===id)}
 async function operation(action:()=>unknown|Promise<unknown>,restoreId?:string){
  if(busy)return;stop();busy=true;rows.setAttribute('aria-busy','true');try{
   const result=await action();if(result===false)throw Error('未能保存音频更改');render();
   if(restoreId){const row=Array.from(rows.querySelectorAll<HTMLElement>('.sound-row')).find(e=>e.dataset.soundId===restoreId);row?.focus({preventScroll:true})}
  }catch(err){render();status(err instanceof Error?err.message:'无法完成音频操作')}
  finally{busy=false;rows.removeAttribute('aria-busy')}
 }
 function field(clip:SoundClip,key:keyof SoundPatch,caption:string,unit:string,value:number,min:number,max:number,step:number,convert:(n:number)=>number=n=>n){
  const label=node('label','sound-field');label.append(node('span','sound-field-label',caption+(unit?'（'+unit+'）':'')));
  const input=node('input','input sound-number');input.type='number';input.inputMode='decimal';input.step=String(step);input.min=String(min);input.max=String(max);input.value=String(round(value));input.dataset.soundField=key;input.setAttribute('aria-label',caption+(unit?'（'+unit+'）':''));
  input.addEventListener('change',()=>{
   if(busy){input.value=String(round(value));return}
   const n=input.valueAsNumber;if(!Number.isFinite(n)||n<min-1e-8||n>max+1e-8){input.value=String(round(value));status(caption+'应介于 '+round(min)+'–'+round(max)+(unit?' '+unit:''));return}
   const next=convert(n);if(Math.abs(next-clip[key])<1e-8)return;
   const patch:SoundPatch={[key]:next};
   // Offsetting a source near its end cannot retain samples beyond the asset.
   if(key==='offset'){const asset=soundAsset(options.getProject(),clip.assetId),remaining=(asset?.duration||0)-next;if(clip.duration>remaining)patch.duration=Math.min(180,remaining)}
   void operation(()=>options.patch(clip.id,patch),clip.id);
  });
  label.append(input);return label;
 }
 async function play(id:string,b:HTMLButtonElement){
  if(playingButton===b){stop();status();return}
  stop();const token=auditionToken;playingButton=b;b.textContent='■';b.setAttribute('aria-pressed','true');
  try{await options.audition(id)}catch(err){if(token===auditionToken)status(err instanceof Error?err.message:'试听失败')}
  finally{if(token===auditionToken){playingButton=null;b.textContent='▶';b.setAttribute('aria-pressed','false')}}
 }
 function render(){
  const list=clips(),group=document.createDocumentFragment(),project=options.getProject();
  if(!list.some(c=>c.id===selected))selected=list[0]?.id||'';
  if(!list.length)group.append(node('div','sound-empty','添加音频，即可为整段故事配置配乐或音效。'));
  for(const clip of list){
   const asset=soundAsset(project,clip.assetId);if(!asset)continue;
   const row=node('section','sound-row'+(clip.id===selected?' selected':''));row.dataset.soundId=clip.id;row.tabIndex=-1;row.addEventListener('focusin',()=>choose(clip.id));row.addEventListener('pointerdown',()=>choose(clip.id));
   const head=node('div','sound-row-head'),name=node('div','sound-row-name');name.append(node('strong','sound-name',asset.name||'音频'),node('small','sound-meta',`${round(asset.duration)} 秒 · ${round(clip.start)}–${round(clip.start+clip.duration)} 秒`));
   const actions=node('div','sound-actions'),audition=button('▶','试听音频',()=>void play(clip.id,audition));audition.setAttribute('aria-pressed','false');
   const copy=button('⧉','复制音频片段',()=>void operation(()=>options.duplicate(clip.id)));
   const del=button('×','删除音频片段',()=>void operation(()=>options.remove(clip.id)));
   actions.append(audition,copy,del);head.append(name,actions);row.append(head);
   const fields=node('div','sound-fields'),offsetMax=Math.max(0,asset.duration-.001),durationMax=Math.max(.001,Math.min(180,asset.duration-clip.offset)),fadeMax=clip.duration/2;
   fields.append(
    field(clip,'start','开始','秒',clip.start,0,180,.01),
    field(clip,'offset','源文件起点','秒',clip.offset,0,offsetMax,.01),
    field(clip,'duration','时长','秒',clip.duration,.001,durationMax,.01),
    field(clip,'gain','音量','%',clip.gain*100,0,150,1,n=>n/100),
    field(clip,'fadeIn','淡入','秒',clip.fadeIn,0,fadeMax,.01),
    field(clip,'fadeOut','淡出','秒',clip.fadeOut,0,fadeMax,.01)
   );row.append(fields);group.append(row);
  }
  rows.replaceChildren(group);status();
 }
 function focusSelected(){const row=Array.from(rows.querySelectorAll<HTMLElement>('.sound-row')).find(el=>el.dataset.soundId===selected);row?.scrollIntoView({block:'nearest',behavior:'auto'});row?.focus({preventScroll:true})}
 function open(id?:string){if(options.canOpen?.()===false)return;if(id)selected=id;
  if(dialog.open){choose(selected);focusSelected();return}
  options.beforeOpen?.();opener=document.activeElement as HTMLElement;render();dialog.showModal();if(id)focusSelected();
 }
 function close(){stop();if(dialog.open)dialog.close()}
 $('soundOpen').addEventListener('click',()=>open());$('closeSoundDialog').addEventListener('click',close);
 dialog.addEventListener('cancel',e=>{e.preventDefault();close()});
 dialog.addEventListener('close',()=>{stop();if(opener?.isConnected)opener.focus({preventScroll:true});opener=null});
 add.addEventListener('click',()=>files.click());
 files.addEventListener('change',async()=>{const chosen=Array.from(files.files||[]);files.value='';if(!chosen.length||busy)return;add.disabled=true;
  try{await operation(()=>options.importFiles(chosen))}finally{add.disabled=false}
 });
 return {open,close,refresh(){if(dialog.open)render()},isOpen:()=>dialog.open};
}
