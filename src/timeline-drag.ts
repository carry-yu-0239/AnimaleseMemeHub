/**
 * Pointer-based, transactional reordering of timeline cards.
 * Apply touch-action:none on .clip-grip (not on the timeline or cards).
 */
export type TimelineDragOptions = {
  onMove: (sourceId: string, targetId: string, after: boolean) => void;
  onStart?: () => void;
  onEnd?: () => void;
  canDrag?: () => boolean;
  cardSelector?: string;
  gripSelector?: string;
  idAttribute?: string;
  ghostClass?: string;
  /** A drop may change group even when the global list order stays unchanged. */
  groupAttribute?: string;
};

type PointerDrag = {
  pointerId: number;
  sourceId: string;
  source: HTMLElement;
  startX: number;
  startY: number;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  active: boolean;
  ghost?: HTMLElement;
  target?: HTMLElement;
  after: boolean;
};

export function installTimelineDrag(container: HTMLElement, options: TimelineDragOptions) {
  let session: PointerDrag | null = null;
  let frame = 0;
  let suppressUntil = 0;
  const cardSelector=options.cardSelector||".clip[data-clip-id]";
  const gripSelector=options.gripSelector||".clip-grip";
  const idAttribute=options.idAttribute||"data-clip-id";
  const ghostClass=options.ghostClass||"timeline-drag-ghost";
  const cardId=(element?: Element)=>element?.getAttribute(idAttribute)||undefined;

  const cards = () => Array.from(container.children).filter(
    (node): node is HTMLElement => node instanceof HTMLElement &&
      node.matches(cardSelector)
  );
  const vertical = () => getComputedStyle(container).flexDirection.startsWith("column");
  const allowed = () => options.canDrag?.() !== false;

  function clearTarget(s: PointerDrag) {
    s.target?.classList.remove("drop-before", "drop-after");
    s.target = undefined;
  }

  function position(s: PointerDrag) {
    if (s.ghost) {
      s.ghost.style.transform = `translate3d(${s.x - s.offsetX}px,${s.y - s.offsetY}px,0)`;
    }
    const bounds = container.getBoundingClientRect();
    if (s.x < bounds.left - 20 || s.x > bounds.right + 20 ||
        s.y < bounds.top - 20 || s.y > bounds.bottom + 20) {
      clearTarget(s);
      return;
    }
    const list = cards();
    const current = list.findIndex(c => cardId(c) === s.sourceId);
    const rest = list.filter(c => cardId(c) !== s.sourceId);
    const isVertical = vertical();
    const point = isVertical ? s.y : s.x;
    let slot = rest.findIndex(c => {
      const r = c.getBoundingClientRect();
      return point < (isVertical ? r.top + r.height / 2 : r.left + r.width / 2);
    });
    if (slot < 0) slot = rest.length;

    if (!rest.length) {
      clearTarget(s);
      return;
    }
    let after = slot === rest.length;
    let target = rest[after ? slot - 1 : slot];
    if(options.groupAttribute){
      // Adjacent clips may be owned by different scenes. Respect the card half
      // being hovered rather than canonicalizing every slot to "before next".
      const box=(c:HTMLElement)=>{const r=c.getBoundingClientRect();return isVertical?[r.top,r.bottom]:[r.left,r.right]};
      const hovered=rest.find(c=>{const [lo,hi]=box(c);return point>=lo&&point<=hi});
      if(hovered){target=hovered;const [lo,hi]=box(target);after=point>=(lo+hi)/2;}
      else{
        const sourceBox=box(s.source);
        if(point>=sourceBox[0]&&point<=sourceBox[1]){clearTarget(s);return}
        let closest=Infinity;
        for(const card of rest){const [lo,hi]=box(card);for(const [boundary,end] of [[lo,false],[hi,true]] as const){const distance=Math.abs(point-boundary);if(distance<closest){closest=distance;target=card;after=end}}}
      }
      slot=rest.indexOf(target)+(after?1:0);
    }
    // The same global slot may transfer ownership in a multi-scene timeline.
    const transfer=!!options.groupAttribute&&s.source.getAttribute(options.groupAttribute)!==target.getAttribute(options.groupAttribute);
    if(slot===current&&!transfer){clearTarget(s);return}
    if (target !== s.target || after !== s.after) {
      clearTarget(s);
      s.target = target;
      s.after = after;
      target.classList.add(after ? "drop-after" : "drop-before");
    }
  }

  function tick() {
    frame = 0;
    const s = session;
    if (!s?.active) return;
    if (!allowed() || !container.isConnected || !s.source.isConnected) {
      finish(false);
      return;
    }
    const r = container.getBoundingClientRect();
    const isVertical = vertical();
    const axis = isVertical ? s.y : s.x;
    const low = isVertical ? r.top : r.left;
    const high = isVertical ? r.bottom : r.right;
    const cross = isVertical ? s.x : s.y;
    const crossLow = isVertical ? r.left : r.top;
    const crossHigh = isVertical ? r.right : r.bottom;
    const edge = Math.min(48, (high - low) * 0.24);
    if (edge > 0 && axis >= low - 20 && axis <= high + 20 &&
        cross >= crossLow - 20 && cross <= crossHigh + 20) {
      const strength = axis < low + edge ? -Math.min(1, (low + edge - axis) / edge)
        : axis > high - edge ? Math.min(1, (axis - high + edge) / edge) : 0;
      const distance = strength * Math.abs(strength) * 18;
      if (distance) {
        if (isVertical) container.scrollTop += distance;
        else container.scrollLeft += distance;
      }
    }
    position(s);
    frame = requestAnimationFrame(tick);
  }

  function start(s: PointerDrag) {
    if (!allowed()) {
      finish(false);
      return;
    }
    s.active = true;
    options.onStart?.();
    // An onStart callback may update the timeline DOM.
    const live = cards().find(c => cardId(c) === s.sourceId);
    if (!live || session !== s) {
      if (session === s) finish(false);
      return;
    }
    s.source = live;
    const r = live.getBoundingClientRect();
    s.offsetX = Math.max(0, Math.min(s.startX - r.left, r.width));
    s.offsetY = Math.max(0, Math.min(s.startY - r.top, r.height));
    const ghost = live.cloneNode(true) as HTMLElement;
    ghost.classList.remove("drag-source", "drop-before", "drop-after");
    ghost.classList.add(ghostClass);
    ghost.removeAttribute("id");
    ghost.removeAttribute(idAttribute);
    ghost.querySelectorAll("[id]").forEach(el => el.removeAttribute("id"));
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    Object.assign(ghost.style, {
      position: "fixed", top: "0", left: "0", margin: "0",
      width: `${r.width}px`, height: `${r.height}px`,
      boxSizing: "border-box", pointerEvents: "none", zIndex: "10000",
      transition: "none"
    });
    s.ghost = ghost;
    live.classList.add("drag-source");
    document.body.classList.add("timeline-dragging");
    document.body.append(ghost);
    try { container.setPointerCapture(s.pointerId); } catch { /* window listeners remain active */ }
    position(s);
    frame = requestAnimationFrame(tick);
  }

  function finish(commit: boolean) {
    const s = session;
    if (!s) return;
    session = null;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const targetId = cardId(s.target);
    clearTarget(s);
    s.source.classList.remove("drag-source");
    s.ghost?.remove();
    document.body.classList.remove("timeline-dragging");
    try {
      if (container.hasPointerCapture(s.pointerId)) container.releasePointerCapture(s.pointerId);
    } catch { /* already released */ }

    if (s.active) {
      // Native click follows pointerup, even after a canceled drag. Prevent it
      // from selecting/seeking a clip or activating a button at the drop point.
      suppressUntil = performance.now() + 650;
      try {
        if (commit && targetId && targetId !== s.sourceId && allowed()) {
          options.onMove(s.sourceId, targetId, s.after);
        }
      } finally {
        options.onEnd?.();
      }
    }
  }

  container.addEventListener("pointerdown", e => {
    if (session || !e.isPrimary || e.button !== 0 || !allowed()) return;
    if (!(e.target instanceof Element)) return;
    const card = e.target.closest<HTMLElement>(cardSelector);
    if (!card || card.parentElement !== container || !cardId(card)) return;
    const grip = e.target.closest(gripSelector);
    if (e.pointerType !== "mouse" && !grip) return;
    if (!grip && e.target.closest("button,input,select,textarea,a,[contenteditable=true],[data-clip-control]")) return;
    session = {
      pointerId: e.pointerId, sourceId: cardId(card)!, source: card,
      startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
      offsetX: 0, offsetY: 0, active: false, after: false
    };
  });

  window.addEventListener("pointermove", e => {
    const s = session;
    if (!s || e.pointerId !== s.pointerId) return;
    s.x = e.clientX;
    s.y = e.clientY;
    if (!s.active && Math.hypot(s.x - s.startX, s.y - s.startY) >= 6) start(s);
    if (session === s && s.active) {
      e.preventDefault();
      position(s);
    }
  }, { capture: true, passive: false });

  window.addEventListener("pointerup", e => {
    const s = session;
    if (!s || e.pointerId !== s.pointerId) return;
    s.x = e.clientX;
    s.y = e.clientY;
    if (s.active) {
      e.preventDefault();
      position(s);
    }
    finish(true);
  }, true);
  window.addEventListener("pointercancel", e => {
    if (session?.pointerId === e.pointerId) finish(false);
  }, true);
  container.addEventListener("lostpointercapture", e => {
    if (e.target === container && session?.pointerId === e.pointerId) finish(false);
  });
  window.addEventListener("blur", () => finish(false));
  window.addEventListener("resize", () => finish(false));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) finish(false);
  });
  window.addEventListener("click", e => {
    if (e.detail !== 0 && performance.now() < suppressUntil) {
      suppressUntil = 0;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  // A new press is intentional, not the delayed click of the previous drag.
  window.addEventListener("pointerdown", () => { suppressUntil = 0; }, true);

  window.addEventListener("keydown", e => {
    if (e.key === "Escape" && session) {
      e.preventDefault();
      finish(false);
    }
  }, true);
  container.addEventListener("keydown", e => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !allowed() || session) return;
    if (!(e.target instanceof Element)) return;
    const card = e.target.closest<HTMLElement>(cardSelector);
    if (!card || card !== document.activeElement || card.parentElement !== container) return;
    const direction = ["ArrowLeft", "ArrowUp"].includes(e.key) ? -1
      : ["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : 0;
    if (!direction) return;
    const list = cards();
    const to = list[list.indexOf(card) + direction];
    if (!to) return;
    const sourceId = cardId(card)!;
    e.preventDefault();
    options.onMove(sourceId, cardId(to)!, direction > 0);
    cards().find(c => cardId(c) === sourceId)?.focus({ preventScroll: true });
  });

  return {
    isDragging: () => session?.active === true,
    cancel: () => finish(false)
  };
}
