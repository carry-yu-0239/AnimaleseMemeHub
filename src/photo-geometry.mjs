// SPDX-License-Identifier: LicenseRef-MITNC-1.1
export function canvasDimensions(ratio, imageWidth=1200, imageHeight=900) {
  const pair=ratio==='source'?[imageWidth,imageHeight]:String(ratio).split(':').map(Number);
  let [w,h]=pair;if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0){w=4;h=3}
  const s=1200/Math.max(w,h);
  return [Math.max(1,Math.round(w*s)),Math.max(1,Math.round(h*s))];
}
export function photoRect(w,h,iw,ih,{fit='contain',zoom=100,x=50,y=50}={}) {
  const scale=(fit==='cover'?Math.max(w/iw,h/ih):Math.min(w/iw,h/ih))*zoom/100;
  const width=iw*scale,height=ih*scale;
  return {x:(w-width)*x/100,y:(h-height)*y/100,width,height};
}
export function exportDimensions(w,h,shortEdge,maxLongEdge=4096) {
  const factor=Math.min(shortEdge/Math.min(w,h),maxLongEdge/Math.max(w,h));
  return [Math.max(2,Math.round(w*factor/2)*2),Math.max(2,Math.round(h*factor/2)*2)];
}
