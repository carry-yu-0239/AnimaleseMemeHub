// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Non-destructive, local-only playback, mixing and export of user-imported audio.

export const MAX_SOUND_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_SOUND_SECONDS = 180;
const CACHE_LIMIT_BYTES = 96 * 1024 * 1024;
const CACHE_MAX_ENTRIES = 8;
const PREPARE_LIMIT_BYTES = 192 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil(MAX_SOUND_FILE_BYTES / 3) * 4;
const AUDIO_MIME_BY_EXTENSION = {
    mp3: 'audio/mpeg', wav: 'audio/wav', wave: 'audio/wav',
    m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
    ogg: 'audio/ogg', opus: 'audio/ogg', oga: 'audio/ogg',
    flac: 'audio/flac', webm: 'audio/webm', aif: 'audio/aiff', aiff: 'audio/aiff',
};
const finite = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
const limit = (v, min, max) => Math.min(max, Math.max(min, v));

function checkDecoded(buffer) {
    if (!buffer || !Number.isFinite(buffer.duration) || buffer.duration <= 0 ||
        !Number.isFinite(buffer.sampleRate) || buffer.sampleRate <= 0 ||
        !(buffer.length > 0) || !(buffer.numberOfChannels > 0)) {
        throw new Error('无法解码音频文件');
    }
    if (buffer.duration > MAX_SOUND_SECONDS + 1e-6) {
        throw new Error('单个音频最长 3 分钟');
    }
    return buffer;
}

async function decodeRaw(ac, bytes) {
    if (!ac || typeof ac.decodeAudioData !== 'function') throw new Error('设备不支持音频解码');
    try {
        return checkDecoded(await ac.decodeAudioData(bytes));
    } catch (error) {
        if (error instanceof Error && /3 分钟/.test(error.message)) throw error;
        throw new Error('无法解码该音频，请尝试 MP3、WAV 或 M4A', {cause: error});
    }
}

function dataBytes(data) {
    if (typeof data !== 'string') throw new Error('缺少原始音频数据');
    const comma = data.indexOf(',');
    if (comma < 0 || !/^data:audio\/[a-z0-9.+_-]+;base64$/i.test(data.slice(0, comma))) {
        throw new Error('不支持的音频数据格式');
    }
    const payload = data.slice(comma + 1);
    if (payload.length > MAX_BASE64_CHARS) throw new Error('单个音频文件不能超过 8 MiB');
    try {
        const binary = atob(payload);
        if (binary.length > MAX_SOUND_FILE_BYTES) throw new Error('单个音频文件不能超过 8 MiB');
        if (binary.length === 0) throw new Error('音频文件为空');
        return Uint8Array.from(binary, char => char.charCodeAt(0)).buffer;
    } catch (error) {
        if (error instanceof Error && /8 MiB|文件为空/.test(error.message)) throw error;
        throw new Error('音频文件数据损坏', {cause: error});
    }
}

function toBase64(bytes) {
    const chunks = [];
    const stride = 32 * 1024;
    for (let i = 0; i < bytes.length; i += stride) {
        chunks.push(String.fromCharCode(...bytes.subarray(i, i + stride)));
    }
    return btoa(chunks.join(''));
}

/**
 * Reads only the presented File; validates by actual Web Audio decoding rather
 * than trusting its declared MIME type or metadata. An optional engine reuses
 * the import-time decode later for preview/export.
 */
export async function readSoundFile(file, ac, engine) {
    if (!file || typeof file.arrayBuffer !== 'function') throw new Error('请选择本地音频文件');
    if (!(file.size > 0)) throw new Error('音频文件为空');
    if (file.size > MAX_SOUND_FILE_BYTES) throw new Error('单个音频文件不能超过 8 MiB');
    const bytes = await file.arrayBuffer();
    if (!bytes.byteLength) throw new Error('音频文件为空');
    if (bytes.byteLength > MAX_SOUND_FILE_BYTES) throw new Error('单个音频文件不能超过 8 MiB');

    // Browsers and mobile pickers may supply blank/Generic MIME types. Actual
    // decode is the authority. Data URLs remain local and strictly audio typed.
    const name = String(file.name || '音频').slice(0, 160);
    const ext = name.split('.').pop()?.toLowerCase();
    const mime = /^audio\/[a-z0-9.+_-]+$/i.test(file.type || '')
        ? file.type.toLowerCase()
        : (AUDIO_MIME_BY_EXTENSION[ext] || 'audio/octet-stream');
    const data = `data:${mime};base64,${toBase64(new Uint8Array(bytes))}`;
    const buffer = engine
        ? await engine.decode(ac, {data, name})
        : await decodeRaw(ac, bytes);
    return {data, name, duration: buffer.duration};
}

function envelopeAt(item, elapsed) {
    // Use the original clip's local elapsed time, even when the scheduled or
    // exported interval begins in the middle of a fade. For overlapping fades,
    // the lesser of the two linear ramps produces a continuous envelope.
    if (elapsed < 0 || elapsed > item.duration) return 0;
    let level = 1;
    if (item.fadeIn > 0) level = Math.min(level, elapsed / item.fadeIn);
    if (item.fadeOut > 0) level = Math.min(level, (item.duration - elapsed) / item.fadeOut);
    return limit(level, 0, 1) * item.gain;
}

function envelopeBreakpoints(item) {
    const {duration, fadeIn, fadeOut} = item;
    let times = [0, duration];
    if (fadeIn > 0) times.push(fadeIn);
    if (fadeOut > 0) times.push(duration - fadeOut);
    // Intersection of the rise and fall when fade-in/out overlap.
    if (fadeIn > 0 && fadeOut > 0 && fadeIn + fadeOut > duration) {
        times.push(fadeIn * duration / (fadeIn + fadeOut));
    }
    return [...new Set(times)].sort((a, b) => a - b);
}

function assetFor(assets, id) {
    return Array.isArray(assets)
        ? assets.find(asset => asset?.id === id)
        : (assets && Object.hasOwn(assets, id) ? assets[id] : null);
}

function describeClip(raw, videoDuration) {
    if (!raw || typeof raw !== 'object') return null;
    const start = finite(raw.start, NaN);
    const offset = finite(raw.offset, NaN);
    const duration = finite(raw.duration, NaN);
    const gain = Math.max(0, finite(raw.gain, 1));
    if (!Number.isFinite(start) || !Number.isFinite(offset) || offset < 0 ||
        !Number.isFinite(duration) || duration <= 0 || gain <= 0 ||
        start >= videoDuration || start + duration <= 0) return null;
    return {
        clip: {...raw},
        clipStart: start,
        start: Math.max(0, start),
        end: Math.min(videoDuration, start + duration),
        offset,
        duration,
        gain,
        fadeIn: limit(finite(raw.fadeIn), 0, duration),
        fadeOut: limit(finite(raw.fadeOut), 0, duration),
    };
}

/**
 * Decoding is asynchronous, one-flight per local asset data. The cache evicts
 * by estimated bytes (decoded PCM plus data URL), never modifies the source
 * data URL, and keeps prepared buffers alive only for the caller's operation.
 */
export function createSoundEngine({cacheBytes = CACHE_LIMIT_BYTES, cacheEntries = CACHE_MAX_ENTRIES, prepareBytes = PREPARE_LIMIT_BYTES} = {}) {
    const cache = new Map();
    const pending = new Map();
    let bytes = 0;
    let generation = 0;

    function clear() {
        generation++;
        cache.clear();
        pending.clear();
        bytes = 0;
    }

    async function decode(ac, asset) {
        const data = asset?.data;
        if (typeof data !== 'string') throw new Error('缺少原始音频数据');
        const prior = cache.get(data);
        if (prior) {
            cache.delete(data);
            cache.set(data, prior); // LRU
            return prior.buffer;
        }
        if (pending.has(data)) return pending.get(data);
        const myGeneration = generation;
        const operation = (async () => {
            const buffer = await decodeRaw(ac, dataBytes(data));
            const size = buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT + data.length * 2;
            if (myGeneration === generation && size <= cacheBytes && cacheEntries > 0) {
                while (cache.size > 0 && (cache.size >= cacheEntries || bytes + size > cacheBytes)) {
                    const [key, entry] = cache.entries().next().value;
                    cache.delete(key);
                    bytes -= entry.size;
                }
                cache.set(data, {buffer, size});
                bytes += size;
            }
            return buffer;
        })();
        pending.set(data, operation);
        try {
            return await operation;
        } finally {
            // A new generation after clear() may already have queued a retry.
            if (pending.get(data) === operation) pending.delete(data);
        }
    }

    async function prepare(ac, project, videoDuration) {
        const stop = videoDuration === Infinity ? Infinity : Math.max(0, finite(videoDuration));
        const result = [];
        // Decode only audible clips touching the actual video range. Serial
        // iteration bounds the number of simultaneous decompressions.
        const assets = project?.soundAssets;
        // Keep a per-operation lookup even if a large source is not cacheable
        // or is evicted while other assets decode. Otherwise alternating clips
        // can hold many redundant copies of the very same PCM in result.
        const decoded = new Map();
        let decodedBytes = 0;
        for (const raw of Array.isArray(project?.soundClips) ? project.soundClips : []) {
            const clip = describeClip(raw, stop);
            if (!clip) continue;
            const asset = assetFor(assets, raw.assetId);
            if (!asset) throw new Error('音轨引用的音频素材不存在');
            let buffer = decoded.get(asset.data);
            if (!buffer) {
                buffer = await decode(ac, asset);
                decodedBytes += buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
                if (decodedBytes > prepareBytes) {
                    throw new Error('音轨解码内存超出上限，请减少或裁短源音频文件');
                }
                decoded.set(asset.data, buffer);
            }
            const end = Math.min(clip.end, clip.clipStart + buffer.duration - clip.offset);
            // Source is exhausted before the visible range: no sample to play.
            if (!(end > clip.start)) continue;
            result.push({...clip, end, buffer});
        }
        return result;
    }

    /**
     * Schedules the visible part of each prepared clip relative to seek start.
     * Returns only AudioBufferSourceNodes so the existing stop/loop lifecycle
     * can stop them alongside speech sources; nodes clean up on ended.
     */
    function schedule(ac, prepared, dest, at, start = 0, end = Infinity) {
        if (!Array.isArray(prepared)) return [];
        const from = Math.max(0, finite(start));
        const until = end === Infinity ? Infinity : finite(end, from);
        if (!(until > from)) return [];
        const anchor = finite(at, ac.currentTime);
        const started = [];
        try {
            for (const item of prepared) {
                const begin = Math.max(from, item.start);
                const finish = Math.min(until, item.end);
                if (!(finish > begin)) continue;
                const localBegin = begin - item.clipStart;
                const localFinish = finish - item.clipStart;
                const when = anchor + begin - from;
                const source = ac.createBufferSource();
                const gainNode = ac.createGain();
                source.buffer = item.buffer;
                source.connect(gainNode);
                gainNode.connect(dest);
                source.onended = () => {
                    try { source.disconnect(); } catch {}
                    try { gainNode.disconnect(); } catch {}
                };
                try {
                    gainNode.gain.setValueAtTime(envelopeAt(item, localBegin), when);
                    for (const point of envelopeBreakpoints(item)) {
                        if (point > localBegin && point < localFinish) {
                            gainNode.gain.linearRampToValueAtTime(
                                envelopeAt(item, point), when + point - localBegin,
                            );
                        }
                    }
                    gainNode.gain.linearRampToValueAtTime(
                        envelopeAt(item, localFinish), when + finish - begin,
                    );
                    source.start(when, item.offset + localBegin, finish - begin);
                    started.push(source);
                } catch (error) {
                    source.onended();
                    throw error;
                }
            }
        } catch (error) {
            // Do not leave partially scheduled audio playing when another clip
            // failed to schedule.
            for (const source of started) {
                try { source.stop(); } catch {}
            }
            throw error;
        }
        return started;
    }

    return {decode, prepare, schedule, clear};
}

/**
 * Sum the same trim and linear fade envelope into an existing mono Float32Array.
 * Multiple channels are averaged, matching the mono WAV output. No final
 * limiting is applied here; the application's PCM encoder owns final clipping.
 */
export function mixSoundtrack(samples, sampleRate, prepared) {
    if (!(samples instanceof Float32Array) || !(sampleRate > 0) || !Array.isArray(prepared)) {
        throw new TypeError('Invalid soundtrack mix destination');
    }
    const count = samples.length;
    for (const item of prepared) {
        const buffer = item.buffer;
        const channels = Array.from({length: buffer.numberOfChannels}, (_, channel) => buffer.getChannelData(channel));
        const minIndex = Math.max(0, Math.ceil(item.start * sampleRate - 1e-7));
        const maxIndex = Math.min(count, Math.ceil(item.end * sampleRate - 1e-7));
        for (let i = minIndex; i < maxIndex; i++) {
            const elapsed = i / sampleRate - item.clipStart;
            const sourcePos = (item.offset + elapsed) * buffer.sampleRate;
            if (!(sourcePos >= 0 && sourcePos < buffer.length)) continue;
            const left = Math.floor(sourcePos);
            const part = sourcePos - left;
            let value = 0;
            for (const channel of channels) {
                value += channel[left] * (1 - part) + (channel[left + 1] ?? 0) * part;
            }
            samples[i] += value / channels.length * envelopeAt(item, elapsed);
        }
    }
    return samples;
}
