// SPDX-License-Identifier: LicenseRef-MITNC-1.1
let control: {input:HTMLInputElement, button:HTMLButtonElement, swatch:HTMLSpanElement, label:HTMLSpanElement, panel:HTMLDivElement, hex:HTMLInputElement} | null=null;
const colors=['#282a25','#ffffff','#f5eedb','#c3584a','#f29b7d','#edbd3b','#739467','#375d47','#56aec1','#607dae','#9872b6','#915363','#794d38','#bf9a6a','#686c66','#111111'];
const names=['炭黑','白色','米白','砖红','蜜桃','金黄','草绿','森林绿','湖蓝','雾蓝','淡紫','莓红','咖啡','沙棕','灰色','墨黑'];
function swatchInk(hex:string){const [r,g,b]=[1,3,5].map(i=>{const c=parseInt(hex.slice(i,i+2),16)/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b>.179?'#171717':'#ffffff'}
export function syncColor(input:HTMLInputElement) {
  if(!control||control.input!==input)return;
  control.swatch.style.backgroundColor=input.value;control.label.textContent=input.value.toUpperCase();control.hex.value=input.value;
  control.panel.querySelectorAll<HTMLButtonElement>('[data-color]').forEach(b=>{const selected=b.dataset.color===input.value;b.setAttribute('aria-pressed',String(selected));b.textContent=selected?'✓':''});
}
export function installColorPicker() {
  const input=document.querySelector<HTMLInputElement>('#color');if(!input)return;
  const shell=document.createElement('div');shell.className='color-shell';input.before(shell);shell.append(input);
  input.classList.add('select-source');input.tabIndex=-1;input.setAttribute('aria-hidden','true');
  const button=document.createElement('button');button.type='button';button.className='select-trigger color-trigger';button.setAttribute('aria-label','文字颜色');button.setAttribute('aria-expanded','false');button.setAttribute('aria-haspopup','dialog');
  const swatch=document.createElement('span');swatch.className='color-current';const label=document.createElement('span');label.className='color-hex-label';button.append(swatch,label);shell.append(button);
  const panel=document.createElement('div');panel.className='select-popup color-popup';panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-label','颜色选择');document.body.append(panel);
  const heading=document.createElement('strong');heading.textContent='文字颜色';panel.append(heading);
  const grid=document.createElement('div');grid.className='color-grid';panel.append(grid);
  const row=document.createElement('div');row.className='color-input-row';
  const hex=document.createElement('input');hex.type='text';hex.maxLength=7;hex.setAttribute('aria-label','自定义十六进制颜色');hex.placeholder='#282A25';
  const apply=document.createElement('button');apply.type='button';apply.className='primary';apply.textContent='应用';row.append(hex,apply);panel.append(row);
  control={input,button,swatch,label,panel,hex};
  function close(restore=false){if(panel.hidden)return;if(typeof panel.hidePopover==='function'&&panel.matches(':popover-open'))panel.hidePopover();panel.hidden=true;button.setAttribute('aria-expanded','false');if(restore)button.focus({preventScroll:true});}
  function position(){const b=button.getBoundingClientRect(),vv=window.visualViewport,left=vv?.offsetLeft??0,top=vv?.offsetTop??0,vw=vv?.width??innerWidth,vh=vv?.height??innerHeight,w=Math.min(230,vw-20);panel.style.width=w+'px';panel.style.maxHeight=Math.max(72,vh-20)+'px';const h=panel.offsetHeight;panel.style.left=Math.max(left+10,Math.min(left+vw-w-10,b.right-w))+'px';const pref=b.bottom+h+8<top+vh?b.bottom+5:b.top-h-5;panel.style.top=Math.max(top+10,Math.min(top+vh-h-10,pref))+'px';}
  function choose(v:string){input.value=v;syncColor(input);input.dispatchEvent(new Event('change',{bubbles:true}));close(true);}
  for(const [i,c] of colors.entries()){const b=document.createElement('button');b.type='button';b.dataset.color=c;b.setAttribute('aria-label',names[i]+' '+c.toUpperCase());b.title=names[i]+' '+c.toUpperCase();b.style.backgroundColor=c;b.style.color=swatchInk(c);b.onclick=()=>choose(c);grid.append(b);}
  grid.addEventListener('keydown',e=>{const buttons=[...grid.querySelectorAll<HTMLButtonElement>('button')];const i=buttons.indexOf(e.target as HTMLButtonElement);if(i<0)return;const step:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-4,ArrowDown:4};if(!(e.key in step)&&e.key!=='Home'&&e.key!=='End')return;e.preventDefault();e.stopPropagation();const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+step[e.key]+buttons.length)%buttons.length;buttons[next].focus({preventScroll:true});buttons[next].scrollIntoView({block:'nearest'});});
  apply.onclick=()=>{const v=hex.value.startsWith('#')?hex.value:'#'+hex.value;if(/^#[0-9a-f]{6}$/i.test(v))choose(v.toLowerCase());else{hex.setCustomValidity('请输入六位十六进制颜色');hex.reportValidity();}};
  hex.oninput=()=>hex.setCustomValidity('');hex.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();apply.click();}};
  button.onclick=()=>{if(!panel.hidden){close(true);return;}panel.hidden=false;if(typeof panel.showPopover==='function'){panel.setAttribute('popover','manual');panel.showPopover();}button.setAttribute('aria-expanded','true');syncColor(input);position();(grid.querySelector<HTMLButtonElement>('[aria-pressed=true]')||grid.querySelector<HTMLButtonElement>('button'))?.focus({preventScroll:true});};
  document.addEventListener('pointerdown',e=>{if(!panel.hidden&&!panel.contains(e.target as Node)&&!button.contains(e.target as Node))close();},true);
  document.addEventListener('keydown',e=>{if(!panel.hidden&&e.key==='Escape'){e.stopPropagation();e.preventDefault();close(true);}},true);
  window.addEventListener('resize',()=>{if(!panel.hidden)position()});window.visualViewport?.addEventListener('resize',()=>{if(!panel.hidden)position()});window.visualViewport?.addEventListener('scroll',()=>{if(!panel.hidden)position()});
  document.addEventListener('scroll',()=>{if(!panel.hidden)position()},true);
  document.querySelector('label[for="color"]')?.addEventListener('click',e=>{e.preventDefault();button.focus()});
  input.addEventListener('change',()=>syncColor(input));syncColor(input);
}
