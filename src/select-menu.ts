// SPDX-License-Identifier: LicenseRef-MITNC-1.1
const controls = new WeakMap<HTMLSelectElement, {button: HTMLButtonElement, value: HTMLSpanElement, list: HTMLDivElement}>();
let opened: HTMLSelectElement | null = null, focusIndex = 0;

function optionsOf(select: HTMLSelectElement) {
  return [...select.options].filter(o => !o.hidden && !o.disabled);
}
function closeMenu(restore = false) {
  if (!opened) return;
  const c=controls.get(opened)!;const target=opened;opened=null;
  c.button.setAttribute('aria-expanded','false');
  if (typeof c.list.hidePopover==='function' && c.list.matches(':popover-open')) c.list.hidePopover();
  c.list.hidden=true;
  if (restore) c.button.focus({preventScroll:true});
  target.dispatchEvent(new Event('select-menu-closed'));
}
function positionMenu(select:HTMLSelectElement) {
  const c=controls.get(select)!;
  const r=c.button.getBoundingClientRect(), spaceBelow=window.innerHeight-r.bottom-12, spaceAbove=r.top-12;
  const width=Math.min(window.innerWidth-20, Math.max(160,r.width));
  const height=Math.min(c.list.scrollHeight+4,260, Math.max(spaceBelow,spaceAbove));
  c.list.style.width=width+'px';c.list.style.maxHeight=Math.max(85,height)+'px';
  c.list.style.left=Math.max(10,Math.min(window.innerWidth-width-10,r.left))+'px';
  c.list.style.top=(spaceBelow<height&&spaceAbove>spaceBelow?Math.max(10,r.top-height-5):r.bottom+5)+'px';
}
function focusOption(select:HTMLSelectElement, index:number) {
  const buttons=[...controls.get(select)!.list.querySelectorAll<HTMLButtonElement>('button')];
  if(!buttons.length)return;focusIndex=(index+buttons.length)%buttons.length;
  buttons[focusIndex].focus({preventScroll:true});buttons[focusIndex].scrollIntoView({block:'nearest'});
}
function choose(select:HTMLSelectElement,value:string) {
  closeMenu(true);
  if(select.value===value)return;
  select.value=value;
  syncSelect(select);select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));
}
function openMenu(select:HTMLSelectElement,initial?:number) {
  if(opened===select){closeMenu(true);return;}
  closeMenu();const c=controls.get(select)!; const list=c.list;
  list.replaceChildren();
  optionsOf(select).forEach(o=>{
    const b=document.createElement('button');b.type='button';b.setAttribute('role','option');b.setAttribute('aria-selected',String(o.value===select.value));
    const text=document.createElement('span');text.textContent=o.textContent;const check=document.createElement('span');check.className='select-check';check.textContent=o.value===select.value?'✓':'';
    b.append(text,check);b.onclick=()=>choose(select,o.value);list.append(b);
  });
  opened=select;c.button.setAttribute('aria-expanded','true');list.hidden=false;
  if(typeof list.showPopover==='function'){list.setAttribute('popover','manual');list.showPopover();}
  positionMenu(select);
  focusOption(select,initial??Math.max(0,optionsOf(select).findIndex(o=>o.value===select.value)));
}
export function syncSelect(select:HTMLSelectElement) {
  const c=controls.get(select);if(!c)return;
  c.value.textContent=select.selectedOptions[0]?.textContent||'请选择';
  c.button.disabled=select.disabled;
}
export function enhanceSelects() {
  for(const select of document.querySelectorAll<HTMLSelectElement>('select')){
    if(controls.has(select))continue;
    const wrapper=document.createElement('div');wrapper.className='select-shell';
    select.before(wrapper);wrapper.append(select);select.classList.add('select-source');select.tabIndex=-1;select.setAttribute('aria-hidden','true');
    const button=document.createElement('button');button.type='button';button.className='select-trigger';button.setAttribute('role','combobox');button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','menu-'+select.id);
    const label=document.querySelector<HTMLLabelElement>('label[for="'+select.id+'"]');if(label)button.setAttribute('aria-label',label.textContent?.trim()||select.id);
    const value=document.createElement('span');value.className='select-value';const arrow=document.createElement('span');arrow.className='select-chevron';arrow.setAttribute('aria-hidden','true');arrow.innerHTML='<svg viewBox="0 0 20 20"><path d="m5 7 5 5 5-5"/></svg>';
    button.append(value,arrow);wrapper.append(button);
    const list=document.createElement('div');list.className='select-popup';list.id='menu-'+select.id;list.setAttribute('role','listbox');list.hidden=true;
    (select.closest('dialog')||document.body).append(list);
    controls.set(select,{button,value,list});syncSelect(select);
    button.onclick=()=>openMenu(select);
    button.onkeydown=e=>{
      if(['ArrowDown','ArrowUp','Enter',' '].includes(e.key)){e.preventDefault();e.stopPropagation();openMenu(select);}
    };
    list.onkeydown=e=>{
      if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();e.stopPropagation();closeMenu(true);return;}
      if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();e.stopPropagation();focusOption(select,e.key==='Home'?0:e.key==='End'?optionsOf(select).length-1:focusIndex+(e.key==='ArrowDown'?1:-1));}
    };
    select.addEventListener('change',()=>syncSelect(select));
    label?.addEventListener('click',e=>{e.preventDefault();button.focus();});
  }
  document.addEventListener('pointerdown',e=>{if(!opened)return;const c=controls.get(opened)!;if(!c.list.contains(e.target as Node)&&!c.button.contains(e.target as Node))closeMenu();},true);
  window.addEventListener('resize',()=>{if(opened)positionMenu(opened);});
  document.addEventListener('scroll',e=>{if(opened&&!controls.get(opened)!.list.contains(e.target as Node))positionMenu(opened);},true);
  document.addEventListener('keydown',e=>{if(opened&&e.key==='Escape'){e.stopPropagation();e.preventDefault();closeMenu(true);}},true);
}
