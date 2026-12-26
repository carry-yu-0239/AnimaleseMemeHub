import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_SOUND_FILE_BYTES, createSoundEngine, mixSoundtrack, readSoundFile,
} from '../src/sound-engine.mjs';

function bufferFrom(channels, sampleRate = 4) {
    const pcm = channels.map(channel => Float32Array.from(channel));
    return {
        numberOfChannels: pcm.length, length: pcm[0].length, sampleRate,
        duration: pcm[0].length / sampleRate,
        getChannelData(index) { return pcm[index]; },
    };
}

function data(byte = 1) {
    return `data:audio/wav;base64,${btoa(String.fromCharCode(byte))}`;
}

function mockContext(buffer = bufferFrom([[1, 1, 1, 1, 1, 1, 1, 1]])) {
    const sources = [], gains = [];
    let decodes = 0;
    return {
        currentTime: 0, sources, gains,
        get decodes() { return decodes; },
        async decodeAudioData(bytes) {
            decodes++;
            assert.ok(bytes instanceof ArrayBuffer);
            return buffer;
        },
        createBufferSource() {
            const source = {
                buffer: null, onended: null, connection: null, started: null, stopped: false,
                connect(node) { this.connection = node; },
                disconnect() { this.connection = null; },
                start(...args) { this.started = args; },
                stop() { this.stopped = true; this.onended?.(); },
            };
            sources.push(source);
            return source;
        },
        createGain() {
            const events = [];
            const node = {
                gain: {
                    setValueAtTime: (value, time) => events.push(['set', value, time]),
                    linearRampToValueAtTime: (value, time) => events.push(['ramp', value, time]),
                },
                events, connection: null,
                connect(node) { this.connection = node; },
                disconnect() { this.connection = null; },
            };
            gains.push(node);
            return node;
        },
    };
}

const asset = {id: 'audio', data: data(), name: 'impulse.wav', duration: 123};
const projectWith = (soundClips, soundAssets = {audio: asset}) => ({soundClips, soundAssets});
const clip = (values = {}) => ({
    id: 'clip', assetId: 'audio', start: 0, offset: 0, duration: 2, gain: 1,
    fadeIn: 0, fadeOut: 0, ...values,
});

function near(actual, expected, epsilon = 1e-6) {
    assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} differs from ${expected}`);
}

test('prepare decodes only audible in-range clips and clips to true source/video durations', async () => {
    const engine = createSoundEngine(), ac = mockContext();
    const raw = clip({start: 0.5, offset: 0.5, duration: 3});
    const project = projectWith([
        raw, clip({id: 'over-video', start: 8, assetId: 'missing'}),
        clip({id: 'silent', gain: 0, assetId: 'missing'}),
        clip({id: 'empty', duration: 0, assetId: 'missing'}),
    ]);
    const prepared = await engine.prepare(ac, project, 1.75);
    assert.equal(ac.decodes, 1);
    assert.equal(prepared.length, 1);
    assert.equal(prepared[0].start, 0.5);
    assert.equal(prepared[0].end, 1.75);
    assert.equal(prepared[0].offset, 0.5);
    assert.equal(prepared[0].duration, 3);
    assert.deepEqual(prepared[0].clip, raw);
    assert.notEqual(prepared[0].clip, raw);
    assert.equal(raw.duration, 3);
    assert.equal((await engine.prepare(ac, projectWith([raw]), 10))[0].end, 2);
    assert.equal(ac.decodes, 1, 'same asset was decoded once');
    await assert.rejects(engine.prepare(ac, projectWith([clip({assetId:'missing'})]), 1), /不存在/);
});

test('schedule seeks into original fade-in and uses clipped source offsets and end times', async () => {
    const ac = mockContext(bufferFrom([[1,1,1,1,1,1,1,1,1,1,1,1]], 4));
    const engine = createSoundEngine();
    const prepared = await engine.prepare(ac, projectWith([
        clip({start: 1, duration: 2, offset: .25, fadeIn: .5, fadeOut: .5, gain: .8}),
    ]), 4);
    const dest = {};
    const sources = engine.schedule(ac, prepared, dest, 10, 1.25, 2.75);
    assert.equal(sources.length, 1);
    assert.equal(sources[0], ac.sources[0]);
    assert.deepEqual(sources[0].started, [10, .5, 1.5]);
    assert.deepEqual(ac.gains[0].events, [
        ['set', .4, 10],
        ['ramp', .8, 10.25],
        ['ramp', .8, 11.25],
        ['ramp', .4, 11.5],
    ]);
    assert.equal(ac.gains[0].connection, dest);
    sources[0].stop();
    assert.equal(sources[0].connection, null);
    assert.equal(ac.gains[0].connection, null);
});

test('overlapping fades include the original envelope intersection', async () => {
    const ac = mockContext(), engine = createSoundEngine();
    const prepared = await engine.prepare(ac, projectWith([
        clip({duration: 1, fadeIn: .9, fadeOut: .6}),
    ]), 1);
    engine.schedule(ac, prepared, {}, 0, 0, 1);
    const point = ac.gains[0].events.find(([type, , time]) => type === 'ramp' && Math.abs(time - .6) < 1e-6);
    assert.ok(point, 'envelope intersection scheduled');
    near(point[1], 2 / 3);
});

test('mix preserves existing speech, interpolation, trim, fade and stereo averaging', async () => {
    const ac = mockContext(bufferFrom([[0, 2, 4, 6], [0, 0, 0, 0]], 4));
    const engine = createSoundEngine();
    const prepared = await engine.prepare(ac, projectWith([
        clip({start: .25, offset: .125, duration: .75, gain: .5, fadeIn: .25, fadeOut: .25}),
    ]), 1);
    const samples = new Float32Array(8).fill(.1);
    assert.strictEqual(mixSoundtrack(samples, 8, prepared), samples);
    const expected = [.1, .1, .1, .35, .85, 1.1, 1.35, .85];
    for (let i = 0; i < samples.length; i++) near(samples[i], expected[i]);
    // Mix deliberately doesn't clamp sums: the final PCM writer owns limiting.
    assert.ok(samples.some(sample => sample > 1));
});

test('decode cache shares a flight, evicts LRU and can be cleared', async () => {
    const ac = mockContext();
    const engine = createSoundEngine({cacheEntries: 1, cacheBytes: 1024 * 1024});
    const first = {data: data(1)}, second = {data: data(2)};
    const [one, two] = await Promise.all([engine.decode(ac, first), engine.decode(ac, first)]);
    assert.equal(one, two);
    assert.equal(ac.decodes, 1);
    await engine.decode(ac, second);
    await engine.decode(ac, first);
    assert.equal(ac.decodes, 3);
    engine.clear();
    await engine.decode(ac, first);
    assert.equal(ac.decodes, 4);
    await assert.rejects(engine.decode(ac, {data:'https://example.com/audio.wav'}), /数据格式/);
    assert.equal(ac.decodes, 4, 'no remote audio was fetched');
});

test('failed decode does not poison retry', async () => {
    const engine = createSoundEngine();
    const invalidContext = {async decodeAudioData() { throw new Error('bad bytes'); }};
    await assert.rejects(engine.decode(invalidContext, asset), /无法解码/);
    const ac = mockContext();
    assert.equal((await engine.decode(ac, asset)).duration, 2);
    assert.equal(ac.decodes, 1);
});

test('readSoundFile checks real byte count/decoded duration, and caches decoded import', async () => {
    const engine = createSoundEngine(), ac = mockContext();
    const file = new File([Uint8Array.of(7, 8, 9)], 'test.wav', {type: 'application/octet-stream'});
    const imported = await readSoundFile(file, ac, engine);
    assert.equal(imported.name, 'test.wav');
    assert.equal(imported.duration, 2);
    assert.equal(imported.data, 'data:audio/wav;base64,BwgJ');
    await engine.decode(ac, imported);
    assert.equal(ac.decodes, 1);
    await assert.rejects(readSoundFile({
        name: 'large.wav', size: MAX_SOUND_FILE_BYTES + 1,
        async arrayBuffer() { throw new Error('must not read'); },
    }, ac), /8 MiB/);
    await assert.rejects(readSoundFile(new File([], 'empty.wav'), ac), /为空/);
    const longContext = mockContext({...bufferFrom([[1]]), duration: 181});
    await assert.rejects(readSoundFile(file, longContext), /3 分钟/);
});

test('prepare reuses large or evicted PCM within the operation and bounds live decoded memory', async () => {
    const ac = mockContext(), engine = createSoundEngine({cacheBytes: 0});
    const assets = {audio: asset, other: {...asset, data: data(2)}};
    const project = projectWith([
        clip(), clip({id:'other', assetId:'other'}), clip({id:'again'}),
    ], assets);
    const all = await engine.prepare(ac, project, 2);
    assert.equal(all.length, 3);
    assert.equal(ac.decodes, 2, 'no redundant PCM copies despite cache disabled');
    assert.equal(all[0].buffer, all[2].buffer);
    await assert.rejects(
        createSoundEngine({prepareBytes: 1}).prepare(ac, project, 2),
        /解码内存/,
    );
});
