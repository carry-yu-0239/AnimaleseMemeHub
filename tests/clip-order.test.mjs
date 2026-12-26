import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeClipOrder, orderedPages, moveClip, insertPage,
  removePage, duplicateBubbleClips, removeBubbleClips
} from '../src/clip-order.mjs';

const generator = () => { let n = 0; return () => 'p' + ++n; };
const oldProject = () => ({
  version: 1,
  title: 'story',
  bubbles: [
    { id: 'a', pages: ['a1', 'a2'], color: 'red' },
    { id: 'b', pages: ['b1', 'b2'], color: 'blue' }
  ]
});
const texts = project => orderedPages(project).map(p => p.text);
const fixture = () => normalizeClipOrder(oldProject(), generator());

test('legacy snapshots preserve grouped playback and unrelated fields; migration is idempotent', () => {
  const project = fixture();
  assert.deepEqual(project.clipOrder, ['p1', 'p2', 'p3', 'p4']);
  assert.deepEqual(texts(project), ['a1', 'a2', 'b1', 'b2']);
  assert.equal(project.bubbles[0].color, 'red');
  assert.deepEqual(orderedPages(project)[1], { id: 'p2', bubble: project.bubbles[0], index: 1, text: 'a2' });
  const snapshot = structuredClone(project);
  assert.equal(normalizeClipOrder(project, () => assert.fail('ID regeneration')), project);
  assert.deepEqual(project, snapshot);
});

test('valid custom interleaving survives snapshot reload and text edits', () => {
  const project = fixture();
  assert.equal(moveClip(project, 'p3', 'p1', true), true);
  assert.deepEqual(texts(project), ['a1', 'b1', 'a2', 'b2']);
  project.bubbles[1].pages[0] = 'edited';
  normalizeClipOrder(project, generator());
  assert.deepEqual(texts(project), ['a1', 'edited', 'a2', 'b2']);
  assert.deepEqual(project.bubbles[0].pageIds, ['p1', 'p2']);
});

test('reordering both directions and around existing neighbors is exact and no-op safe', () => {
  const project = fixture();
  assert.equal(moveClip(project, 'p2', 'p1', true), false);
  assert.equal(moveClip(project, 'p1', 'p2', false), false);
  assert.equal(moveClip(project, 'p1', 'p1'), false);
  assert.equal(moveClip(project, 'unknown', 'p2'), false);
  assert.equal(moveClip(project, 'p4', 'p1', false), true);
  assert.equal(moveClip(project, 'p1', 'p3', true), true);
  assert.deepEqual(project.clipOrder, ['p4', 'p2', 'p3', 'p1']);
  assert.deepEqual(project.bubbles[0].pages, ['a1', 'a2']);
});

test('repair invalid duplicate and missing identifiers without stealing later legitimate IDs', () => {
  const project = oldProject();
  project.bubbles[0].pageIds = ['p2', 'p2'];
  project.bubbles[1].pageIds = ['p1', 'bad id'];
  project.clipOrder = ['p1', 'unknown', 'p2', 'p2'];
  normalizeClipOrder(project, generator());
  assert.deepEqual(project.bubbles[0].pageIds, ['p2', 'p3']);
  assert.deepEqual(project.bubbles[1].pageIds, ['p1', 'p4']);
  assert.deepEqual(project.clipOrder, ['p1', 'p2', 'p3', 'p4']);
  assert.deepEqual(texts(project), ['b1', 'a1', 'a2', 'b2']);
});

test('insert page adjacent to an arbitrary clip, then remove without changing siblings', () => {
  const project = fixture();
  const id = insertPage(project, 'a', 1, 'new', generator(), 'p3');
  assert.equal(id, 'p5');
  assert.deepEqual(texts(project), ['a1', 'a2', 'b1', 'new', 'b2']);
  assert.deepEqual(project.bubbles[0].pages, ['a1', 'new', 'a2']);
  assert.equal(removePage(project, 'a', 1), true);
  assert.deepEqual(texts(project), ['a1', 'a2', 'b1', 'b2']);
  assert.equal(removePage(project, 'a', 0), true);
  assert.equal(removePage(project, 'a', 0), false);
});

test('unanchored insert selects a nearby sibling, including at index zero', () => {
  const project = fixture();
  const id = insertPage(project, 'b', 0, 'start', generator());
  assert.equal(id, 'p5');
  assert.deepEqual(texts(project), ['a1', 'a2', 'start', 'b1', 'b2']);
  assert.equal(insertPage(project, 'missing', 0, 'x', generator()), null);
  assert.equal(insertPage(project, 'b', -1, 'x', generator()), null);
});

test('duplicate preserves the source timeline order without sharing IDs; remove cleans only the target', () => {
  const project = fixture();
  moveClip(project, 'p2', 'p1');
  moveClip(project, 'p3', 'p2', true);
  const clone = { ...structuredClone(project.bubbles[0]), id: 'c' };
  project.bubbles.push(clone);
  assert.equal(duplicateBubbleClips(project, 'a', clone, generator()), true);
  assert.deepEqual(project.clipOrder, ['p2', 'p3', 'p1', 'p6', 'p5', 'p4']);
  assert.deepEqual(texts(project), ['a2', 'b1', 'a1', 'a2', 'a1', 'b2']);
  assert.equal(new Set(project.clipOrder).size, 6);
  assert.equal(removeBubbleClips(project, 'a'), true);
  assert.deepEqual(project.clipOrder, ['p3', 'p6', 'p5', 'p4']);
  assert.equal(removeBubbleClips(project, 'missing'), false);
  assert.equal(removeBubbleClips(project, 'b'), true);
  assert.equal(removeBubbleClips(project, 'c'), false);
});

test('faulty ID generator cannot prevent migration or repeat IDs', () => {
  const project = oldProject();
  normalizeClipOrder(project, () => 'same');
  assert.equal(new Set(project.clipOrder).size, 4);
  assert.equal(project.clipOrder[0], 'same');
  insertPage(project, 'a', 1, 'new', () => 'same');
  assert.equal(new Set(project.clipOrder).size, 5);
});
