// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// The full unobstructed viewport height, not the keyboard-reduced visual
// viewport, chooses layout. A mobile keyboard must not turn portrait into landscape.
export function chooseLayout(width,height){
  const compact=width<=980||(width<=1250&&height<=520);
  return compact?(width>height?'landscape':'portrait'):'desktop';
}
