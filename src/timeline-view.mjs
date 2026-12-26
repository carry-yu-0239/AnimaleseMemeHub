// SPDX-License-Identifier: LicenseRef-MITNC-1.1
export function formatTime(seconds,decimal=false){
 const t=Math.max(0,Number(seconds)||0),units=Math.floor(t*(decimal?10:1));
 const whole=decimal?Math.floor(units/10):units;
 const base=String(Math.floor(whole/60)).padStart(2,'0')+':'+String(whole%60).padStart(2,'0');
 return decimal?base+'.'+units%10:base;
}
/** Timeline visualizes scheduled speech events, not fabricated amplitude. */
export function speechMarks(clip){
 const d=Math.max(.001,clip.duration);
 const events=clip.plan?.schedule?.events||[];
 const times=events.filter(e=>e.type==='mark'&&Number.isFinite(e.time)).map(e=>Math.max(0,Math.min(100,(clip.lead+e.time)/d*100)));
 if(times.length<=96)return times;
 const stride=Math.ceil(times.length/96);
 return times.filter((_,index)=>index%stride===0||index===times.length-1);
}
export function clipMetrics(clip,zoom=100){
 const factor=Math.max(.6,Math.min(2.2,zoom/100));
 return{width:Math.round(Math.min(560,Math.max(140,clip.duration*100*factor))),height:Math.round(Math.min(170,Math.max(66,clip.duration*34*factor))),speechPercent:Math.max(0,Math.min(100,(clip.lead+clip.speech)/Math.max(.001,clip.duration)*100))};
}
