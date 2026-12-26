// SPDX-License-Identifier: LicenseRef-MITNC-1.1
export function installTheme() {
  const root=document.documentElement, media=matchMedia('(prefers-color-scheme: dark)');
  let pref='light';
  try{const s=localStorage.getItem('animalese-theme');if(s&&['light','dark','system'].includes(s))pref=s;}catch{}
  const render=()=>{
    const dark=pref==='dark'||(pref==='system'&&media.matches);root.dataset.theme=dark?'dark':'light';
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content',dark?'#171f1b':'#f4f2e9');
    const toggle=document.querySelector<HTMLButtonElement>('#themeToggle');
    if(toggle){toggle.setAttribute('aria-label',dark?'切换浅色模式':'切换深色模式');toggle.title=dark?'浅色模式':'深色模式';toggle.innerHTML='<svg><use href="#i-'+(dark?'sun':'moon')+'"/></svg>';}
    document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach(b=>{const active=b.dataset.themeChoice===pref;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
  };
  const set=(v:string)=>{pref=v;try{localStorage.setItem('animalese-theme',pref);}catch{}render();};
  document.querySelector('#themeToggle')?.addEventListener('click',()=>set(root.dataset.theme==='dark'?'light':'dark'));
  document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach(b=>b.onclick=()=>set(b.dataset.themeChoice!));
  media.addEventListener('change',render);render();
}
