// SPDX-License-Identifier: LicenseRef-MITNC-1.1
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import {createWorkspaceStore, hashData} from '../src/workspace-store.mjs';
import {createWorkspace, workspaceBlobKeys} from '../src/workspace-model.mjs';

const image = 'data:image/png;base64,AQIDBA==';
const otherImage = 'data:image/png;base64,BQYHCA==';
const digest = value => createHash('sha256').update(value, 'utf8').digest('hex');
const key = digest(image), otherKey = digest(otherImage);
const makeProject = (id, blobKey = key) => ({
    id, title: id, createdAt: 1, updatedAt: 2, cover: null, deletedAt: null,
    project: {
        version: 2, title: id, activeSceneId: 'scene',
        scenes: [{id:'scene',assetId:'photo'}],
        assets: {photo: {blobKey,width:32,height:24}},
        soundAssets: {}, soundClips: [],
    },
});
const makeManifest = (...projects) => ({
    version: 1, activeId: projects[0]?.id ?? null, projects, library: [],
});

test('hashData matches SHA-256 UTF-8 in Web Crypto and pure fallback', async () => {
    const values = ['', 'abc', image, '中文🙂', 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(10000)];
    for (const value of values) assert.equal(await hashData(value), digest(value));
    const old = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', {configurable:true,value:undefined});
    try {
        for (const value of values) assert.equal(await hashData(value), digest(value));
    } finally {
        if (old) Object.defineProperty(globalThis, 'crypto', old);
        else delete globalThis.crypto;
    }
});

test('native adapter loads parsed manifest, writes blobs before commit and skips known payloads', async () => {
    const first = makeManifest(makeProject('a'));
    const second = makeManifest(makeProject('a'), makeProject('b',otherKey));
    let current = JSON.stringify(first);
    const data = new Map([[key,image]]);
    const calls = [];
    const store = createWorkspaceStore({
        native:true,
        nativeLoad:async()=>current,
        nativeSave:async raw=>{
            calls.push('commit');
            const manifest=JSON.parse(raw);
            for (const k of workspaceBlobKeys(manifest)) assert.ok(data.has(k),'reference durable before commit');
            current=raw;
        },
        nativeGetBlob:async k=>data.get(k)??null,
        nativePutBlob:async(k,v)=>{calls.push(k);data.set(k,v)},
    });
    assert.deepEqual(await store.load(), first);
    await store.save(second,new Map([[key,image],[otherKey,otherImage]]));
    assert.deepEqual(calls,[otherKey,'commit']);
    await store.save(second,{[key]:image,[otherKey]:otherImage});
    assert.deepEqual(calls,[otherKey,'commit','commit']);
    assert.equal(await store.getBlob(otherKey), otherImage);
    assert.equal(await store.getBlob('0'.repeat(64)), null);
    assert.deepEqual(await store.load(), second);
});

test('native failures do not commit; error clears known existence hints for retry', async () => {
    const first = makeManifest(makeProject('a'));
    const second = makeManifest(makeProject('b',otherKey));
    let current = JSON.stringify(first), fail = true;
    const data = new Map([[key,image]]), calls=[];
    const store = createWorkspaceStore({
        native:true, nativeLoad:async()=>current,
        nativeSave:async raw=>{calls.push('commit');if(fail)throw Error('disk unavailable');current=raw},
        nativeGetBlob:async k=>data.get(k)??null,
        nativePutBlob:async(k,v)=>{calls.push(k);data.set(k,v)},
    });
    assert.deepEqual(await store.load(),first);
    await assert.rejects(store.save(second,{[otherKey]:otherImage}),/disk unavailable/);
    assert.equal(current,JSON.stringify(first));
    fail=false;
    await store.save(second,{[otherKey]:otherImage});
    assert.deepEqual(calls,[otherKey,'commit',otherKey,'commit']);
    assert.equal(current,JSON.stringify(second));
    await assert.rejects(store.save(second,{[otherKey]:image}),/完整性/);
    assert.equal(calls.length,4);
    await assert.rejects(store.getBlob('UPPERCASE'),/校验码/);
});

test('native absence is null; malformed or corrupt loaded data is not treated as missing', async () => {
    let raw=null;
    const store=createWorkspaceStore({native:true,nativeLoad:async()=>raw,nativeGetBlob:async()=>otherImage});
    assert.equal(await store.load(),null);
    raw='broken json';
    await assert.rejects(store.load());
    raw=JSON.stringify(createWorkspace());
    assert.deepEqual(await store.load(),createWorkspace());
    await assert.rejects(store.getBlob(key),/完整性/);
});

let chromium;
try{const harness=await import(process.env.TIMELINE_PLAYWRIGHT_PATH||'playwright');chromium=harness.chromium||harness.default?.chromium}catch{}
const skip=!chromium?'Provide optional Playwright harness':false;

test('actual Chromium IndexedDB v1 migration, deduplication, atomic rollback and previous fallback',{skip},async t=>{
    // Serve just the store + model at an isolated local origin; no full editor
    // build or external network is needed.
    const sources=Object.fromEntries(['workspace-store.mjs','workspace-model.mjs'].map(name=>
        ['/'+name,fs.readFileSync(new URL('../src/'+name,import.meta.url))]));
    const server=http.createServer((req,res)=>{
        if(Object.hasOwn(sources,req.url)){res.setHeader('Content-Type','text/javascript');res.end(sources[req.url])}
        else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Local store test</title>')}
        else {res.writeHead(404);res.end()}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    await page.goto('http://127.0.0.1:'+server.address().port+'/');
    const result=await page.evaluate(async ({image,otherImage,key,otherKey,first,second})=>{
        const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
        const done=tx=>new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=()=>no(tx.error);tx.onerror=()=>no(tx.error)});
        const open=async version=>req(indexedDB.open('chostudio-v1',version));
        const oldOpen=indexedDB.open('chostudio-v1',1);
        oldOpen.onupgradeneeded=()=>oldOpen.result.createObjectStore('projects');
        const old=await req(oldOpen);
        const oldTx=old.transaction('projects','readwrite'),oldDone=done(oldTx);
        oldTx.objectStore('projects').put({legacy:true,title:'旧草稿'},'current');
        await oldDone;old.close();

        const {createWorkspaceStore,hashData}=await import('/workspace-store.mjs');
        const store=createWorkspaceStore();
        const empty=await store.load();
        async function withDb(names,mode,op){
            const db=await open(2),tx=db.transaction(names,mode),completion=done(tx);
            try{const value=await op(tx);await completion;return value}finally{db.close()}
        }
        const legacy=await withDb(['projects'],'readonly',tx=>req(tx.objectStore('projects').get('current')));
        let writes=0;
        const originalAdd=IDBObjectStore.prototype.add,originalPut=IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.add=function(...args){if(this.name==='media')writes++;return originalAdd.apply(this,args)};
        IDBObjectStore.prototype.put=function(...args){if(this.name==='media')writes++;return originalPut.apply(this,args)};
        try {
            await store.save(first,{[key]:image});
            await store.save(second,new Map([[key,image],[otherKey,otherImage]]));
            await store.save(second,{[key]:image,[otherKey]:otherImage});
            const mediaCount=await withDb(['media'],'readonly',tx=>req(tx.objectStore('media').count()));
            const fetched=await store.getBlob(key);
            const other=createWorkspaceStore();await other.load();await store.save(first,{});let staleRejected=false;try{await other.save(second,{})}catch(error){staleRejected=String(error).includes('另一个窗口')};await store.save(second,{});
            // Missing required reference with otherwise valid extra new blob:
            // reject the whole transaction without committing the supplied one.
            const extra='data:image/png;base64,AQID';
            const extraKey=await hashData(extra);
            const bad=structuredClone(second);
            bad.projects[1].project.assets.photo.blobKey='0'.repeat(64);
            let atomicRejected=false;
            try{await store.save(bad,{[extraKey]:extra})}catch{atomicRejected=true}
            const extraMissing=(await store.getBlob(extraKey))===null;
            const afterFailure=await store.load();
            // Restore from previous if current references a missing blob.
            await withDb(['media'],'readwrite',tx=>req(tx.objectStore('media').delete(otherKey)));
            const recovered=await store.load();
            // A successful new save after fallback retains the valid previous
            // instead of replacing it with the invalid current.
            await store.save(first,{[key]:image});
            await withDb(['workspaces'],'readwrite',tx=>req(tx.objectStore('workspaces').put('broken','current')));
            const secondRecovery=await store.load();
            await withDb(['workspaces'],'readwrite',tx=>req(tx.objectStore('workspaces').put('also broken','previous')));
            let corruptLoadRejected=false, corruptSaveRejected=false;
            try{await store.load()}catch{corruptLoadRejected=true}
            try{await store.save(first,{[key]:image})}catch{corruptSaveRejected=true}
            const slots=await withDb(['workspaces'],'readonly',async tx=>({
                current:await req(tx.objectStore('workspaces').get('current')),
                previous:await req(tx.objectStore('workspaces').get('previous')),
            }));
            return {empty,legacy,writes,mediaCount,fetched,staleRejected,atomicRejected,extraMissing,
                afterFailure,recovered,secondRecovery,corruptLoadRejected,corruptSaveRejected,slots};
        } finally {
            IDBObjectStore.prototype.add=originalAdd;
            IDBObjectStore.prototype.put=originalPut;
        }
    },{image,otherImage,key,otherKey,first:makeManifest(makeProject('a')),second:makeManifest(makeProject('a'),makeProject('b',otherKey))});
    assert.equal(result.empty,null);
    assert.deepEqual(result.legacy,{legacy:true,title:'旧草稿'});
    assert.equal(result.writes,2);
    assert.equal(result.mediaCount,2);
    assert.equal(result.fetched,image);assert.equal(result.staleRejected,true);
    assert.equal(result.atomicRejected,true);
    assert.equal(result.extraMissing,true);
    assert.deepEqual(result.afterFailure,makeManifest(makeProject('a'),makeProject('b',otherKey)));
    assert.deepEqual(result.recovered,makeManifest(makeProject('a')));
    assert.deepEqual(result.secondRecovery,makeManifest(makeProject('a')));
    assert.equal(result.corruptLoadRejected,true);
    assert.equal(result.corruptSaveRejected,true);
    assert.deepEqual(result.slots,{current:'broken',previous:'also broken'});
});

test('native explicit GC sends expected manifest, rejects stale state and forgets deleted keys', async () => {
    const first=makeManifest(makeProject('a'));
    const second=makeManifest(makeProject('b',otherKey));
    let current=JSON.stringify(first);
    const data=new Map([[key,image]]);
    const calls=[];
    const store=createWorkspaceStore({
        native:true,nativeLoad:async()=>current,
        nativeGetBlob:async k=>data.get(k)??null,
        nativePutBlob:async(k,v)=>{calls.push('put:'+k);data.set(k,v)},
        nativeSave:async text=>{calls.push('save');const parsed=JSON.parse(text);for(const k of workspaceBlobKeys(parsed))assert.ok(data.has(k));current=text},
        nativeGc:async text=>{
            calls.push('gc');
            if(text!==current)throw Error('stale manifest');
            const keep=workspaceBlobKeys(JSON.parse(text));
            let count=0,bytes=0;
            for(const [k,v] of data){if(!keep.has(k)){data.delete(k);count++;bytes+=v.length}}
            return {count,bytes};
        },
    });
    await store.load();
    await store.putBlob(otherKey,otherImage);
    await assert.rejects(store.collectUnused(second),/stale/);
    assert.equal(await store.getBlob(otherKey),otherImage);
    // Read seeds native presence hints; GC must forget any deleted key.
    assert.deepEqual(await store.collectUnused(first),{count:1,bytes:otherImage.length});
    assert.equal(data.has(otherKey),false);
    await store.save(second,{[otherKey]:otherImage});
    assert.equal(data.get(otherKey),otherImage);
    assert.deepEqual(calls,['put:'+otherKey,'gc','gc','put:'+otherKey,'save']);
});

test('actual IndexedDB explicit GC retains trash/library/current/previous, rejects stale or corrupt and leaves old drafts',{skip},async t=>{
    const sources=Object.fromEntries(['workspace-store.mjs','workspace-model.mjs'].map(name=>
        ['/'+name,fs.readFileSync(new URL('../src/'+name,import.meta.url))]));
    const server=http.createServer((req,res)=>{
        if(Object.hasOwn(sources,req.url)){res.setHeader('Content-Type','text/javascript');res.end(sources[req.url])}
        else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Local conservative GC test</title>')}
        else {res.writeHead(404);res.end()}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const browser=await chromium.launch({headless:true,executablePath:process.env.TIMELINE_CHROMIUM||undefined,args:['--no-sandbox']});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    await page.goto('http://127.0.0.1:'+server.address().port+'/');
    const media=[1,2,3,4,5,6,7,8].map(n=>'data:image/png;base64,'+Buffer.from([n]).toString('base64'));
    const keys=media.map(digest);
    const [a,lib1,b,trash,lib2,orphan1,orphan2,badKey]=keys;
    const first={...makeManifest(makeProject('old',a)),library:[{id:'oldlib',kind:'image',name:'旧素材',blobKey:lib1}]};
    const second={...makeManifest(makeProject('new',b),{...makeProject('trashed',trash),deletedAt:3}),library:[{id:'newlib',kind:'image',name:'新素材',blobKey:lib2}]};
    const result=await page.evaluate(async ({media,keys,first,second})=>{
        const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
        const done=tx=>new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=()=>no(tx.error);tx.onerror=()=>no(tx.error)});
        const {createWorkspaceStore}=await import('/workspace-store.mjs');
        const store=createWorkspaceStore();
        const [a,lib1,b,trash,lib2,orphan1,orphan2,badKey]=keys;
        await store.load();
        const blobs=Object.fromEntries(keys.map((k,i)=>[k,media[i]]));
        await store.save(first,{[a]:blobs[a],[lib1]:blobs[lib1]});
        await store.save(second,{[b]:blobs[b],[trash]:blobs[trash],[lib2]:blobs[lib2]});
        await store.putBlob(orphan1,blobs[orphan1]);
        await store.putBlob(orphan2,blobs[orphan2]);
        async function withDb(stores,mode,op){
            const db=await req(indexedDB.open('chostudio-v1',2));
            const tx=db.transaction(stores,mode),completion=done(tx);
            try{const result=await op(tx);await completion;return result}finally{db.close()}
        }
        const put=(name,key,value)=>withDb([name],'readwrite',tx=>req(tx.objectStore(name).put(value,key)));
        const del=(name,key)=>withDb([name],'readwrite',tx=>req(tx.objectStore(name).delete(key)));
        const get=(name,key)=>withDb([name],'readonly',tx=>req(tx.objectStore(name).get(key)));
        const present=async()=>!!(await store.getBlob(orphan1))&&!!(await store.getBlob(orphan2));
        const rejects=async action=>{try{await action();return false}catch{return true}};
        const oldDraft={legacy:true,photo:'old embedded data'};
        await put('projects','current',oldDraft);
        await put('media','unknown-legacy-key','legacy');
        let stale=await rejects(()=>store.collectUnused(first));
        let afterStale=await present();

        // Properly named but corrupted orphan, must leave all candidates.
        await put('media',badKey,blobs[a]);
        let orphanCorrupt=await rejects(()=>store.collectUnused(second));
        let afterOrphanCorrupt=await present();
        await del('media',badKey);

        // Missing current ref and corrupted previous ref both block deletion.
        await del('media',b);
        let currentMissing=await rejects(()=>store.collectUnused(second));
        let afterMissing=await present();
        await store.putBlob(b,blobs[b]);
        await put('media',a,blobs[b]);
        let previousCorrupt=await rejects(()=>store.collectUnused(second));
        let afterCorrupt=await present();
        await put('media',a,blobs[a]);

        // Malformed previous manifest, no cleanup.
        const savedPrevious=await get('workspaces','previous');
        await put('workspaces','previous','broken');
        let previousMalformed=await rejects(()=>store.collectUnused(second));
        let afterMalformed=await present();
        await put('workspaces','previous',savedPrevious);
        // Semantic key order, not byte order, determines stale-index check.
        const reordered={library:second.library,projects:second.projects,activeId:second.activeId,version:second.version};
        const cleaned=await store.collectUnused(reordered);
        const leftKeys=await withDb(['media'],'readonly',tx=>req(tx.objectStore('media').getAllKeys()));
        const legacy=await get('projects','current');
        const savedCurrent=await store.load();
        const secondGc=await store.collectUnused(second);
        return {stale,afterStale,orphanCorrupt,afterOrphanCorrupt,currentMissing,afterMissing,
            previousCorrupt,afterCorrupt,previousMalformed,afterMalformed,cleaned,leftKeys,legacy,savedCurrent,secondGc};
    },{media,keys,first,second});
    for(const field of ['stale','afterStale','orphanCorrupt','afterOrphanCorrupt','currentMissing','afterMissing','previousCorrupt','afterCorrupt','previousMalformed','afterMalformed'])assert.equal(result[field],true,field);
    assert.deepEqual(result.cleaned,{count:2,bytes:media[5].length+media[6].length});
    assert.deepEqual(new Set(result.leftKeys),new Set([a,lib1,b,trash,lib2,'unknown-legacy-key']));
    assert.deepEqual(result.legacy,{legacy:true,photo:'old embedded data'});
    assert.deepEqual(result.savedCurrent,second);
    assert.deepEqual(result.secondGc,{count:0,bytes:0});
});
