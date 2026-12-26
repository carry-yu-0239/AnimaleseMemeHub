// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import {validateWorkspaceManifest, workspaceBlobKeys} from './workspace-model.mjs';

const DATABASE_NAME = 'chostudio-v1';
const DATABASE_VERSION = 2;
const MANIFEST_STORE = 'workspaces';
const MEDIA_STORE = 'media';
const CURRENT = 'current';
const PREVIOUS = 'previous';
const MAX_BLOB_DATA_CHARS = 48 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const VERIFY_CACHE_CHARS = 48 * 1024 * 1024;
const validKey = key => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key);
function checkKey(key) {
    if (!validKey(key)) throw new Error('素材校验码格式不正确');
}
function checkData(data) {
    if (typeof data !== 'string' || data.length > MAX_BLOB_DATA_CHARS) {
        throw new Error('素材内容格式不正确或过大');
    }
    const comma = data.indexOf(',');
    if (comma < 0 || !/^data:(image|audio)\/[a-z0-9.+_-]+;base64$/i.test(data.slice(0, comma))) {
        throw new Error('素材内容格式不正确');
    }
    const payload = data.slice(comma + 1);
    if (!payload.length || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
        throw new Error('素材内容损坏');
    }
}

/** SHA-256 for local data URI strings, exactly the UTF-8 bytes Rust validates.
 * Web Crypto is preferred. A standards-compatible pure JS fallback handles
 * local/file WebViews that do not expose SubtleCrypto. */
export async function hashData(data) {
    if (typeof data !== 'string') throw new Error('素材内容格式不正确');
    const bytes = new TextEncoder().encode(data);
    if (globalThis.crypto?.subtle) {
        try {
            const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
            return Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('');
        } catch {
            // Local desktop/mobile WebViews may disable SubtleCrypto.
        }
    }
    return sha256Fallback(bytes);
}

const K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
]);
const rotate = (v, n) => (v >>> n) | (v << (32 - n));
function sha256Fallback(bytes) {
    const size = Math.ceil((bytes.length + 9) / 64) * 64;
    const padded = new Uint8Array(size);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    const bitLength = bytes.length * 8;
    view.setUint32(size - 8, Math.floor(bitLength / 2 ** 32));
    view.setUint32(size - 4, bitLength >>> 0);
    const state = new Uint32Array([
        0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19,
    ]);
    const words = new Uint32Array(64);
    for (let pos = 0; pos < size; pos += 64) {
        for (let i = 0; i < 16; i++) words[i] = view.getUint32(pos + i * 4);
        for (let i = 16; i < 64; i++) {
            const x = words[i - 15], y = words[i - 2];
            const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3);
            const s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10);
            words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
        }
        let [a,b,c,d,e,f,g,h] = state;
        for (let i = 0; i < 64; i++) {
            const S1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
            const choose = (e & f) ^ (~e & g);
            const t1 = (h + S1 + choose + K[i] + words[i]) >>> 0;
            const S0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
            const majority = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (S0 + majority) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }
        state[0] += a; state[1] += b; state[2] += c; state[3] += d;
        state[4] += e; state[5] += f; state[6] += g; state[7] += h;
    }
    return Array.from(state, word => word.toString(16).padStart(8, '0')).join('');
}

async function validatedBlob(key, data) {
    checkKey(key);
    checkData(data);
    if (await hashData(data) !== key) throw new Error('素材完整性校验失败：' + key);
}
function manifestCopy(value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (typeof text !== 'string' || text.length > MAX_MANIFEST_BYTES ||
        (text.length * 3 > MAX_MANIFEST_BYTES && new TextEncoder().encode(text).length > MAX_MANIFEST_BYTES)) {
        throw new Error('项目库索引过大或格式不正确');
    }
    return validateWorkspaceManifest(JSON.parse(text));
}
// Semantic equality ignores object key order, but not array order or values.
// Matches native's parsed JSON equality guard before deleting any media.
function sameJson(a, b) {
    const pending = [[a, b]];
    while (pending.length) {
        const [left, right] = pending.pop();
        if (left === right) continue;
        if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
        if (Array.isArray(left) !== Array.isArray(right)) return false;
        const keys = Object.keys(left);
        if (keys.length !== Object.keys(right).length) return false;
        for (const key of keys) {
            if (!Object.hasOwn(right, key)) return false;
            pending.push([left[key], right[key]]);
        }
    }
    return true;
}

function inputBlobs(value) {
    if (value == null) return [];
    if (value instanceof Map) return [...value.entries()];
    if (typeof value === 'object' && !Array.isArray(value)) return Object.entries(value);
    throw new Error('待保存素材格式不正确');
}

function requestResult(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('浏览器存储读写失败'));
    });
}
function transactionDone(tx) {
    const completion = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || new Error('浏览器存储事务已取消'));
        tx.onerror = () => reject(tx.error || new Error('浏览器存储事务失败'));
    });
    // A request may reject before its companion transaction promise is
    // explicitly awaited. Prevent premature unhandled-rejection reporting.
    void completion.catch(() => {});
    return completion;
}
function openDatabase(indexedDB) {
    if (!indexedDB || typeof indexedDB.open !== 'function') {
        return Promise.reject(new Error('当前环境无法使用本地项目库'));
    }
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
        let blocked = false;
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects');
            if (!db.objectStoreNames.contains(MANIFEST_STORE)) db.createObjectStore(MANIFEST_STORE);
            if (!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE);
        };
        request.onerror = () => reject(request.error || new Error('无法打开项目库'));
        request.onblocked = () => {
            blocked = true;
            reject(new Error('项目库正在被旧版页面占用，请关闭后重试'));
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            if (blocked) db.close();
            else resolve(db);
        };
    });
}
async function runTransaction(indexedDB, stores, mode, operation) {
    const db = await openDatabase(indexedDB);
    try {
        const tx = db.transaction(stores, mode);
        const done = transactionDone(tx);
        try {
            const result = await operation(tx);
            await done;
            return result;
        } catch (error) {
            try { tx.abort(); } catch {}
            try { await done; } catch {}
            throw error;
        }
    } finally {
        db.close();
    }
}
async function refsExist(media, manifest, pending = new Set()) {
    // Query keys only. Do not deserialize the image/audio values of unopened
    // projects just to display the project list.
    for (const key of workspaceBlobKeys(manifest)) {
        if (!pending.has(key) && await requestResult(media.getKey(key)) === undefined) return false;
    }
    return true;
}
async function recoverValid(media, raw) {
    if (raw === undefined) return null;
    let manifest;
    try { manifest = manifestCopy(raw); } catch { return null; }
    // Storage request errors are not corruption; propagate them unchanged.
    return (await refsExist(media, manifest)) ? manifest : null;
}
async function readSlots(workspaces, media) {
    const currentRaw = await requestResult(workspaces.get(CURRENT));
    const current = await recoverValid(media, currentRaw);
    if (current) return {manifest: current, currentValid: true};
    const previousRaw = await requestResult(workspaces.get(PREVIOUS));
    const previous = await recoverValid(media, previousRaw);
    if (previous) return {manifest: previous, currentValid: false};
    if (currentRaw === undefined && previousRaw === undefined) return {manifest: null, currentValid: false};
    throw new Error('项目库及恢复副本均损坏，未覆盖原始记录');
}

/** Browser and native share the same append-only content-addressed store.
 * load returns parsed metadata only; hydrate a selected project separately.
 * save atomically commits browser blobs and manifest, or invokes native
 * manifest commit only after all supplied blobs have been made durable. */
export function createWorkspaceStore({
    native = false,
    nativeLoad,
    nativeSave,
    nativeGetBlob,
    nativePutBlob,
    nativeGc,
    indexedDB = globalThis.indexedDB,
} = {}) {
    let saveQueue = Promise.resolve();
    let browserExpected, browserLoaded=false;
    const knownKeys = new Set();
    // Repeated autosaves generally contain the same immutable data URI strings.
    // Cache only successfully verified key+data pairs; memory bounded by total
    // character count. The manifest always contains hashes, never these values.
    const verified = new Map();
    let verifiedChars = 0;
    function cachedVerified(key, data) {
        const prior = verified.get(key);
        if (prior === undefined || prior !== data) return false;
        verified.delete(key);
        verified.set(key, prior);
        return true;
    }
    function rememberVerified(key, data) {
        if (data.length > VERIFY_CACHE_CHARS) return;
        const prior = verified.get(key);
        if (prior !== undefined) {
            verified.delete(key);
            verifiedChars -= prior.length;
        }
        while (verified.size > 0 && (verified.size >= 24 || verifiedChars + data.length > VERIFY_CACHE_CHARS)) {
            const [oldKey, oldData] = verified.entries().next().value;
            verified.delete(oldKey);
            verifiedChars -= oldData.length;
        }
        verified.set(key, data);
        verifiedChars += data.length;
    }
    function clearVerified() {
        verified.clear();
        verifiedChars = 0;
    }
    async function verifyBlob(key, data) {
        if (cachedVerified(key, data)) return;
        await validatedBlob(key, data);
        rememberVerified(key, data);
    }
    // GC verification must happen inside the readwrite transaction. Awaiting
    // SubtleCrypto would let IDB auto-commit/inactivate between requests.
    // The same UTF-8 digest and URI checks are used synchronously (or an exact
    // previously verified immutable string can be reused).
    function verifyBlobInTransaction(key, data) {
        if (cachedVerified(key, data)) return;
        checkKey(key);
        checkData(data);
        if (sha256Fallback(new TextEncoder().encode(data)) !== key) {
            throw new Error('素材完整性校验失败：' + key);
        }
        // Do not retain GC-scanned orphan payloads in the verification cache.
    }

    // Serialize commits on this instance even if the caller gives it several
    // asynchronous snapshots. A failed write never poisons a later retry.
    function enqueue(operation) {
        const result = saveQueue.then(operation);
        saveQueue = result.catch(() => {});
        return result;
    }

    async function load() {
        await saveQueue;
        if (native) {
            const raw = await nativeLoad();
            // Only true absence can initiate migration. A malformed native JSON
            // result throws instead of silently opening an empty project list.
            knownKeys.clear();
            if (raw === null) return null;
            const manifest = manifestCopy(raw);
            for (const key of workspaceBlobKeys(manifest)) knownKeys.add(key);
            return manifest;
        }
        const manifest = await runTransaction(indexedDB, [MANIFEST_STORE, MEDIA_STORE], 'readonly', async tx => {
            return (await readSlots(tx.objectStore(MANIFEST_STORE), tx.objectStore(MEDIA_STORE))).manifest;
        });
        browserExpected = manifest === null ? null : JSON.stringify(manifest);
        browserLoaded = true;
        return manifest;
    }

    function save(manifest, blobs) {
        // Capture a stable snapshot and the blob assignments before enqueueing.
        // Never stringify media values into the manifest as a side effect.
        let snapshot, entries;
        try {
            snapshot = manifestCopy(manifest);
            entries = inputBlobs(blobs);
        } catch (error) {
            return Promise.reject(error);
        }
        return enqueue(async () => {
            // Hash outside the IDB transaction: awaiting SubtleCrypto during a
            // transaction can allow the transaction to auto-close.
            for (const [key, data] of entries) await verifyBlob(key, data);
            if (native) {
                try {
                    for (const [key, data] of entries) {
                        if (!knownKeys.has(key)) {
                            await nativePutBlob(key, data);
                            knownKeys.add(key);
                        }
                    }
                    // Native checks every referenced key before atomic commit.
                    await nativeSave(JSON.stringify(snapshot));
                    for (const key of workspaceBlobKeys(snapshot)) knownKeys.add(key);
                    return;
                } catch (error) {
                    // A failed commit may indicate external loss/corruption of
                    // storage. Forget existence hints so an explicit retry can
                    // re-send available source bytes. No implicit overwrite.
                    knownKeys.clear();
                    throw error;
                }
            }

            await runTransaction(indexedDB, [MANIFEST_STORE, MEDIA_STORE], 'readwrite', async tx => {
                const workspaces = tx.objectStore(MANIFEST_STORE);
                const media = tx.objectStore(MEDIA_STORE);
                // Verify existing slots before any new blob write. A new save
                // must not destroy the only evidence of an unrecoverable state.
                const old = await readSlots(workspaces, media);
                const oldText = old.manifest === null ? null : JSON.stringify(old.manifest);
                if (browserLoaded && browserExpected !== oldText) throw new Error('另一个窗口更新了项目库，请先备份当前项目再刷新');
                const pending = new Set(entries.map(([key]) => key));
                if (!await refsExist(media, snapshot, pending)) {
                    throw new Error('项目库引用的素材不存在');
                }
                for (const [key, data] of entries) {
                    // Content-addressed entries are immutable. If already
                    // present, don't rewrite the 8–32 MiB value.
                    if (await requestResult(media.getKey(key)) === undefined) {
                        await requestResult(media.add(data, key));
                    }
                }
                const text = JSON.stringify(snapshot);
                if (old.currentValid && oldText === text) return;
                if (old.manifest && old.currentValid) {
                    await requestResult(workspaces.put(oldText, PREVIOUS));
                }
                await requestResult(workspaces.put(text, CURRENT));
            });
            browserExpected=JSON.stringify(snapshot);browserLoaded=true;
        });
    }

    async function getBlob(key) {
        checkKey(key);
        const data = native
            ? await nativeGetBlob(key)
            : await runTransaction(indexedDB, [MEDIA_STORE], 'readonly', tx =>
                requestResult(tx.objectStore(MEDIA_STORE).get(key)));
        if (data === undefined || data === null) {
            knownKeys.delete(key);
            return null;
        }
        await verifyBlob(key, data);
        if (native) knownKeys.add(key);
        return data;
    }

    function putBlob(key, data) {
        return enqueue(async () => {
            await verifyBlob(key, data);
            if (native) {
                // Explicit putBlob is allowed to repair a removed file, so
                // invoke the native append-only command even for known keys.
                await nativePutBlob(key, data);
                knownKeys.add(key);
                return;
            }
            return runTransaction(indexedDB, [MEDIA_STORE], 'readwrite', async tx => {
                const media = tx.objectStore(MEDIA_STORE);
                if (await requestResult(media.getKey(key)) === undefined) {
                    await requestResult(media.add(data, key));
                }
            });
        });
    }

    /**
     * Explicit, conservative garbage collection. The expected current index
     * must match the durable one. This is never a background save side effect:
     * both the saved index and recovery copy (including trash/library refs)
     * are validated, then their union protects every still-reachable blob.
     */
    function collectUnused(expectedManifest) {
        let expected;
        try { expected = manifestCopy(expectedManifest); }
        catch (error) { return Promise.reject(error); }
        return enqueue(async () => {
            if (native) {
                try {
                    if (typeof nativeGc !== 'function') throw new Error('当前客户端不支持素材清理');
                    const result = await nativeGc(JSON.stringify(expected));
                    if (!result || !Number.isSafeInteger(result.count) || result.count < 0 ||
                        !Number.isSafeInteger(result.bytes) || result.bytes < 0) {
                        throw new Error('客户端返回的清理结果无效');
                    }
                    knownKeys.clear();
                    for (const key of workspaceBlobKeys(expected)) knownKeys.add(key);
                    clearVerified();
                    return {count: result.count, bytes: result.bytes};
                } catch (error) {
                    // Native filesystem deletion may have progressed before an
                    // I/O error. Clear hints so a future save can re-put bytes.
                    knownKeys.clear();
                    clearVerified();
                    throw error;
                }
            }
            const result = await runTransaction(indexedDB, [MANIFEST_STORE, MEDIA_STORE], 'readwrite', async tx => {
                const workspaces = tx.objectStore(MANIFEST_STORE);
                const media = tx.objectStore(MEDIA_STORE);
                const currentRaw = await requestResult(workspaces.get(CURRENT));
                if (currentRaw === undefined) throw new Error('项目库尚未保存，不能清理素材');
                // No recovery fallback for deletion: corruption of either
                // index must be repaired before this destructive operation.
                let current, previous = null;
                try { current = manifestCopy(currentRaw); }
                catch (error) { throw new Error('当前项目库索引损坏，不能清理素材', {cause:error}); }
                if (!sameJson(current, expected)) throw new Error('项目库已变更，请重新保存或刷新后再清理');
                const previousRaw = await requestResult(workspaces.get(PREVIOUS));
                if (previousRaw !== undefined) {
                    try { previous = manifestCopy(previousRaw); }
                    catch (error) { throw new Error('项目库恢复副本损坏，不能清理素材', {cause:error}); }
                }
                const retained = workspaceBlobKeys(current);
                if (previous) for (const key of workspaceBlobKeys(previous)) retained.add(key);
                // Validate the *contents*, not just the presence of referenced
                // keys. Corruption/missing media in either index aborts GC.
                for (const key of retained) {
                    const data = await requestResult(media.get(key));
                    if (data === undefined || data === null) throw new Error('项目库引用的素材不存在：' + key);
                    verifyBlobInTransaction(key, data);
                }
                const keys = await requestResult(media.getAllKeys());
                const unused = [];
                let bytes = 0;
                for (const key of keys) {
                    // Unknown/legacy records are outside the content-addressed
                    // namespace and must never be touched.
                    if (!validKey(key) || retained.has(key)) continue;
                    const data = await requestResult(media.get(key));
                    verifyBlobInTransaction(key, data);
                    unused.push(key);
                    // Validated MIME/base64 data URI characters are all ASCII.
                    bytes += data.length;
                }
                // Validate all candidates before issuing any deletion. The
                // transaction ensures the deletions themselves are all-or-none.
                for (const key of unused) await requestResult(media.delete(key));
                return {count: unused.length, bytes};
            });
            clearVerified();
            return result;
        });
    }

    return {load, save, getBlob, putBlob, collectUnused};
}
