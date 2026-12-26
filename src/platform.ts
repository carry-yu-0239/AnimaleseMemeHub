// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { save, ask } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { openUrl } from '@tauri-apps/plugin-opener';

export const native = isTauri();
const mobileNative = native && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
export async function nativeReadDraft() {
  const result = await invoke<string | null>('load_draft');
  return result === null ? null : JSON.parse(result);
}
export async function nativeWriteDraft(data: string) {
  await invoke('save_draft', {snapshot: data});
}
export async function nativeWorkspaceLoad() {
  return await invoke<string | null>('workspace_load');
}
export async function nativeWorkspaceSave(manifest: string) {
  await invoke('workspace_save', {manifest});
}
export async function nativeWorkspaceGetBlob(key: string) {
  return await invoke<string | null>('workspace_get_blob', {key});
}
export async function nativeWorkspacePutBlob(key: string, data: string) {
  await invoke('workspace_put_blob', {key, data});
}
export async function nativeWorkspaceGc(expectedManifest: string) {
  return await invoke<{count:number,bytes:number}>('workspace_gc', {expectedManifest});
}
export async function nativeExport(blob: Blob, filename: string, extension: string) {
  const chosen = await save({title: '保存作品', defaultPath: filename, filters: [{name: extension.toUpperCase(), extensions: [extension]}]});
  if (!chosen) return false;
  // The dialog plugin grants only the selected destination to the filesystem plugin.
  // Avoid large video buffers on desktop/mobile by streaming long outputs.
  await writeFile(chosen, blob.size > 16 * 1024 * 1024 ? blob.stream() : new Uint8Array(await blob.arrayBuffer()));
  return true;
}
export async function bindNativeLifecycle(flush: () => Promise<boolean>, onError: (s: string) => void) {
  if (!native) return;
  document.addEventListener('click', e => {
    const link = (e.target as Element)?.closest?.('a[href^="https://"]') as HTMLAnchorElement|null;
    if (!link) return;
    e.preventDefault();
    void openUrl(link.href).catch(error => onError(String(error)));
  });
  if (!mobileNative) {
    try {
      let closing = false;
      await getCurrentWindow().onCloseRequested(async event => {
        if (closing) { event.preventDefault(); return; }
        closing = true;
        if (!(await flush())) {
          event.preventDefault();
          const discard = await ask('草稿未能保存。确定退出并放弃尚未保存的修改吗？', {title: '草稿保存失败', kind: 'warning'});
          if (discard) await getCurrentWindow().destroy();
          closing = false;
        }
      });
    } catch (error) {
      onError('关闭时保存不可用：' + String(error));
    }
  }
}
