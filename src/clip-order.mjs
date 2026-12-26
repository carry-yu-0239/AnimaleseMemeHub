// Page IDs are stable across editing and snapshots. Bubble pages retain their
// original storage order; clipOrder alone determines the playback order.
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);

function freshId(used, makeId) {
  for (let i = 0; i < 16; i++) {
    const id = makeId?.();
    if (validId(id) && !used.has(id)) {
      used.add(id);
      return id;
    }
  }
  // Even a repeating ID generator must not hang or corrupt an imported draft.
  let n = 1;
  while (used.has('clip-' + n)) n++;
  const id = 'clip-' + n;
  used.add(id);
  return id;
}

function allPageIds(project) {
  return new Set(project.bubbles.flatMap(bubble => bubble.pageIds || []).filter(validId));
}

function groupPages(project) {
  return project.bubbles.flatMap(bubble => bubble.pages.map((text, index) => ({
    id: bubble.pageIds?.[index], bubble, index, text
  })));
}

export function normalizeClipOrder(project, makeId) {
  // Reserve existing IDs before assigning missing ones, so a generated ID
  // cannot displace the legitimate ID of a page later in the project.
  const reserved = allPageIds(project);
  const seen = new Set();
  for (const bubble of project.bubbles) {
    const old = Array.isArray(bubble.pageIds) ? bubble.pageIds : [];
    bubble.pageIds = bubble.pages.map((_, index) => {
      const candidate = old[index];
      const id = validId(candidate) && !seen.has(candidate)
        ? candidate
        : freshId(reserved, makeId);
      seen.add(id);
      return id;
    });
  }
  const order = [];
  const added = new Set();
  for (const id of Array.isArray(project.clipOrder) ? project.clipOrder : []) {
    if (seen.has(id) && !added.has(id)) {
      order.push(id);
      added.add(id);
    }
  }
  for (const id of seen) {
    if (!added.has(id)) order.push(id);
  }
  project.clipOrder = order;
  return project;
}

export function orderedPages(project) {
  const pages = groupPages(project);
  const byId = new Map(pages.map(p => [p.id, p]));
  const ordered = [];
  const used = new Set();
  for (const id of project.clipOrder || []) {
    if (byId.has(id) && !used.has(id)) {
      ordered.push(byId.get(id));
      used.add(id);
    }
  }
  for (const p of pages) {
    if (!validId(p.id) || !used.has(p.id)) ordered.push(p);
  }
  return ordered;
}

export function moveClip(project, sourceId, targetId, after = false) {
  if (sourceId === targetId) return false;
  const from = project.clipOrder.indexOf(sourceId);
  const target = project.clipOrder.indexOf(targetId);
  if (from < 0 || target < 0) return false;
  const destination = target + (after ? 1 : 0) - (from < target ? 1 : 0);
  if (destination === from) return false;
  project.clipOrder.splice(from, 1);
  project.clipOrder.splice(destination, 0, sourceId);
  return true;
}

export function insertPage(project, bubbleId, index, text, makeId, afterClipId) {
  const bubble = project.bubbles.find(b => b.id === bubbleId);
  if (!bubble || !Number.isInteger(index) || index < 0 || index > bubble.pages.length) return null;
  const id = freshId(allPageIds(project), makeId);
  const order = project.clipOrder;
  const anchor = order.indexOf(afterClipId);
  const previous = order.indexOf(bubble.pageIds[index - 1]);
  const next = order.indexOf(bubble.pageIds[index]);
  const destination = anchor >= 0 ? anchor + 1
    : previous >= 0 ? previous + 1
      : next >= 0 ? next : order.length;
  bubble.pages.splice(index, 0, text);
  bubble.pageIds.splice(index, 0, id);
  order.splice(destination, 0, id);
  return id;
}

export function removePage(project, bubbleId, index) {
  const bubble = project.bubbles.find(b => b.id === bubbleId);
  if (!bubble || bubble.pages.length <= 1 || !Number.isInteger(index) || index < 0 || index >= bubble.pages.length) return false;
  const id = bubble.pageIds[index];
  bubble.pages.splice(index, 1);
  bubble.pageIds.splice(index, 1);
  project.clipOrder = project.clipOrder.filter(clip => clip !== id);
  return true;
}

export function duplicateBubbleClips(project, sourceBubbleId, newBubble, makeId) {
  const source = project.bubbles.find(b => b.id === sourceBubbleId && b !== newBubble);
  if (!source || !project.bubbles.includes(newBubble)) return false;
  const used = allPageIds(project);
  const sourceIds = source.pageIds;
  const mapping = new Map();
  newBubble.pageIds = newBubble.pages.map((_, index) => {
    const newId = freshId(used, makeId);
    if (index < sourceIds.length) mapping.set(sourceIds[index], newId);
    return newId;
  });
  let lastSource = -1;
  const copies = [];
  for (const [index, oldId] of project.clipOrder.entries()) {
    if (mapping.has(oldId)) {
      lastSource = index;
      copies.push(mapping.get(oldId));
    }
  }
  for (const id of newBubble.pageIds) if (!copies.includes(id)) copies.push(id);
  project.clipOrder.splice(lastSource < 0 ? project.clipOrder.length : lastSource + 1, 0, ...copies);
  return true;
}

export function removeBubbleClips(project, bubbleId) {
  const index = project.bubbles.findIndex(b => b.id === bubbleId);
  if (index < 0 || project.bubbles.length <= 1) return false;
  const ids = new Set(project.bubbles[index].pageIds);
  project.bubbles.splice(index, 1);
  project.clipOrder = project.clipOrder.filter(id => !ids.has(id));
  return true;
}
