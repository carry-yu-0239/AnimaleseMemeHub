// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Single flight, coalesced latest snapshot. A failed write is never acknowledged.
export function createDraftWriter({snapshot, write, status, interval = 120}) {
  let revision = 0, persisted = 0, timer = null, active = null;
  function schedule() {
    if (timer === null && active === null && revision !== persisted)
      timer = setTimeout(() => { timer = null; void flush(); }, interval);
  }
  function mark() { revision++; status('saving'); schedule(); }
  function flush() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (active) return active;
    if (persisted === revision) return Promise.resolve(true);
    active = Promise.resolve().then(async () => {
      while (persisted !== revision) {
        const current = revision;
        await write(snapshot());
        persisted = current;
      }
      status('saved');
      return true;
    }).catch(error => { status('error', error); return false; }).then(ok => {
      active = null;
      if (ok) schedule();
      return ok;
    });
    return active;
  }
  return {mark, flush, get dirty() { return revision !== persisted; }};
}
