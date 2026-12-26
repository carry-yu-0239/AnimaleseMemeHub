// SPDX-License-Identifier: LicenseRef-MITNC-1.1
/** Find the nearest alignment line in CSS display pixels, regardless of canvas resolution. */
export function snapPosition({x,y,width,height,others=[],threshold=8,disabled=false}){
  if(disabled||width<=0||height<=0)return{x,y,guides:{}};
  const axis=(value,candidates,extent)=>{
    let best=null,dist=threshold;
    for(const line of candidates){const d=Math.abs(line-value)*extent;if(d<=dist){dist=d;best=line}}
    return best===null?{value,guide:null}:{value:best,guide:best};
  };
  const sx=axis(x,[.5,...others.map(b=>b.x)],width),sy=axis(y,[.5,...others.map(b=>b.y)],height);
  return{x:sx.value,y:sy.value,guides:{x:sx.guide,y:sy.guide}};
}
