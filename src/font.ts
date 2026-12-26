// SPDX-License-Identifier: LicenseRef-MITNC-1.1
/** One local, lazy CJK font asset. Native bundles it at build time; web requests
 * it only on explicit selection or when restoring a project that uses it. */
export const PIXEL_FONT = 'Fusion Pixel 12px';
export const BRAND_FONT = 'Animalese Pixel Brand';

let loaded = false;
let pending: Promise<void> | undefined;

export function isPixelFontReady(): boolean {
    return loaded;
}

export function loadPixelFont(): Promise<void> {
    if (loaded) return Promise.resolve();
    if (pending) return pending;

    // The font does not appear in a CSS @font-face until requested here.
    // FontFace.load() is asynchronous: callers may continue rendering the
    // system fallback and repaint once the CJK font is ready.
    pending = Promise.resolve().then(async () => {
        if (typeof FontFace !== 'function' || !document.fonts)
            throw new Error('此浏览器不支持按需加载像素字体');
        const url = new URL('fonts/fusion-pixel.woff2', document.baseURI);
        const face = new FontFace(PIXEL_FONT, `url("${url.href}") format("woff2")`, {
            weight: '400',
            style: 'normal',
            display: 'swap',
        });
        await face.load();
        document.fonts.add(face);
        loaded = true;
    }).finally(() => {
        // A failed request does not poison future retries.
        pending = undefined;
    });

    return pending;
}
