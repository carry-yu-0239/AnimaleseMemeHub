import test from 'node:test';
import assert from 'node:assert/strict';
import {createDraftWriter} from '../src/draft-writer.mjs';
const tick = () => new Promise(resolve => setImmediate(resolve));
test('coalesces edits during slow writes; latest acknowledged snapshot wins', async () => {
  let state='a', calls=[], pending=[], statuses=[];
  const writer=createDraftWriter({snapshot:()=>state,write:v=>{calls.push(v);return new Promise(r=>pending.push(r))},status:s=>statuses.push(s),interval:10000});
  writer.mark();const completion=writer.flush();await tick();
  assert.deepEqual(calls,['a']);
  state='b';writer.mark();state='c';writer.mark();
  assert.strictEqual(writer.flush(),completion);
  pending.shift()();await tick();assert.deepEqual(calls,['a','c']);
  pending.shift()();assert.equal(await completion,true);
  assert.equal(writer.dirty,false);assert.equal(statuses.at(-1),'saved');
});
test('a failed write stays dirty and can be retried on close',async()=>{
  let fail=true, calls=[];
  const writer=createDraftWriter({snapshot:()=> 'last edit',write:async v=>{calls.push(v);if(fail)throw Error('disk')},status:()=>{},interval:10000});
  writer.mark();assert.equal(await writer.flush(),false);assert.equal(writer.dirty,true);
  fail=false;assert.equal(await writer.flush(),true);assert.equal(writer.dirty,false);assert.deepEqual(calls,['last edit','last edit']);
});
test('flush with nothing pending never overwrites restored data',async()=>{
 const writer=createDraftWriter({snapshot:()=> 'demo',write:()=>{throw Error('unexpected')},status:()=>{}});
 assert.equal(await writer.flush(),true);
});
