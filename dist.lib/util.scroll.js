import {
  callMethod,
  getAxisScale,
  getBoxTarget,
  getOverflowChain,
  getOwnerDocument,
  getParentElement,
  getRect,
  getScrollingElement,
  getSurfaceRect,
  getViewportSize,
  isFixedToViewport,
  isInTopLayer,
  memoize,
  readProperty,
  registry
} from "./util.dom.js";
const nativeScrollTo = Element.prototype.scrollTo;
const nativeScrollIntoView = Element.prototype.scrollIntoView;
const SCROLL_EVENT_TYPES = ["scroll", "scrollend"];
const TEMPORARY_SCROLL_FRAMES = 2;
const NEGLIGIBLE_SCROLL_DISTANCE = 2;
const ONGOING_SCROLL_TIMEOUT = 250;
const SUPPORTS_SCROLLEND = "onscrollend" in globalThis;
const state = registry.scroll ??= {
  announcedPositions: /* @__PURE__ */ new WeakMap(),
  temporaryTargets: /* @__PURE__ */ new Map(),
  owedScrollEnds: /* @__PURE__ */ new WeakSet(),
  scrollTimes: /* @__PURE__ */ new WeakMap(),
  observedRoots: /* @__PURE__ */ new WeakSet(),
  handleScrollEvent,
  isCleanupScheduled: false
};
let deferredScrollRestoreCbs = null;
function isDocument(target) {
  return readProperty(target, "nodeType") === Node.DOCUMENT_NODE;
}
function readScrollPosition(target) {
  if (isDocument(target)) {
    const view = readProperty(target, "defaultView");
    return view ? [view.scrollX, view.scrollY] : [0, 0];
  }
  return [
    readProperty(target, "scrollLeft"),
    readProperty(target, "scrollTop")
  ];
}
function getScrollEventTarget(element) {
  const ownerDocument = getOwnerDocument(element);
  return element === readProperty(ownerDocument, "scrollingElement") ? ownerDocument : element;
}
function handleScrollEvent(event) {
  const target = event.target;
  if (!event.isTrusted || !target) return;
  if (event.type === "scrollend") {
    if (state.owedScrollEnds.has(target)) {
      state.owedScrollEnds.delete(target);
    } else if (state.temporaryTargets.has(target)) {
      event.stopImmediatePropagation();
    }
    return;
  }
  const position = readScrollPosition(target);
  const announcedPosition = state.announcedPositions.get(target) ?? [0, 0];
  state.announcedPositions.set(target, position);
  if (state.temporaryTargets.has(target) && position[0] === announcedPosition[0] && position[1] === announcedPosition[1]) {
    event.stopImmediatePropagation();
    return;
  }
  state.owedScrollEnds.add(target);
  state.scrollTimes.set(target, performance.now());
}
function isScrolling(target) {
  return SUPPORTS_SCROLLEND && state.owedScrollEnds.has(target) && performance.now() - (state.scrollTimes.get(target) ?? -Infinity) < ONGOING_SCROLL_TIMEOUT;
}
function scheduleCleanup() {
  if (state.isCleanupScheduled) return;
  state.isCleanupScheduled = true;
  requestAnimationFrame(() => {
    state.isCleanupScheduled = false;
    state.observedRoots = /* @__PURE__ */ new WeakSet();
    for (const [target, frames] of [...state.temporaryTargets]) {
      if (frames > 1) {
        state.temporaryTargets.set(target, frames - 1);
      } else {
        state.temporaryTargets.delete(target);
      }
    }
    if (state.temporaryTargets.size) {
      scheduleCleanup();
    }
  });
}
function trackTemporaryScroll(target) {
  if (state.temporaryTargets.get(target) === TEMPORARY_SCROLL_FRAMES) return;
  let root;
  if (isDocument(target)) {
    root = readProperty(target, "defaultView");
  } else {
    const rootNode = callMethod(target, "getRootNode");
    root = rootNode.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? rootNode : readProperty(getOwnerDocument(target), "defaultView");
  }
  if (root && !state.observedRoots.has(root)) {
    state.observedRoots.add(root);
    observeScrollEvents(root);
  }
  state.temporaryTargets.set(target, TEMPORARY_SCROLL_FRAMES);
  scheduleCleanup();
}
function createScrollRestoreCb(target, left, top) {
  const restoreCb = isDocument(target) ? () => scrollWindowTo(left, top, target) : () => nativeScrollTo.call(target, { left, top, behavior: "instant" });
  if (!deferredScrollRestoreCbs) return restoreCb;
  if (!deferredScrollRestoreCbs.has(target)) {
    deferredScrollRestoreCbs.set(target, restoreCb);
  }
  return () => {
  };
}
function collectScrollTargets(element) {
  return memoize("scrollTargets", getParentElement(element) ?? getOwnerDocument(element), () => resolveScrollTargets(element));
}
function resolveScrollTargets(element) {
  const targets = [];
  for (let current = element; current; ) {
    const ownerDocument = getOwnerDocument(current);
    const scrollingElement = getScrollingElement(ownerDocument);
    for (let ancestor = getParentElement(current); ancestor; ancestor = getParentElement(ancestor)) {
      if (ancestor === scrollingElement) continue;
      if (readProperty(ancestor, "scrollWidth") > readProperty(ancestor, "clientWidth") || readProperty(ancestor, "scrollHeight") > readProperty(ancestor, "clientHeight")) {
        targets.push(ancestor);
      }
    }
    targets.push(ownerDocument);
    const view = readProperty(ownerDocument, "defaultView");
    if (!view) break;
    let frameElement = null;
    try {
      frameElement = view.frameElement;
    } catch {
    }
    if (!frameElement && view.parent !== view) return null;
    current = frameElement;
  }
  return targets;
}
function computeScrollDelta(near, far, viewport, isCentered = false) {
  if (!isCentered && near >= 0 && far <= viewport) return 0;
  const delta = (near + far - viewport) / 2;
  return Math.abs(delta) < 1 ? 0 : delta;
}
function observeScrollEvents(root = window) {
  for (const type of SCROLL_EVENT_TYPES) {
    root.addEventListener(type, state.handleScrollEvent, { capture: true, passive: true });
  }
}
function getMinScrollPosition(element) {
  return memoize("minScrollPosition", element, () => {
    const read = (property) => readProperty(element, property);
    const previousLeft = read("scrollLeft");
    const previousTop = read("scrollTop");
    const rangeX = read("scrollWidth") - read("clientWidth");
    const rangeY = read("scrollHeight") - read("clientHeight");
    let isReversedX = previousLeft < 0;
    let isReversedY = previousTop < 0;
    if (previousLeft === 0 && rangeX > 0 || previousTop === 0 && rangeY > 0) {
      const target = getScrollEventTarget(element);
      if (isScrolling(target)) return null;
      trackTemporaryScroll(target);
      nativeScrollTo.call(element, { left: -rangeX, top: -rangeY, behavior: "instant" });
      isReversedX = isReversedX || read("scrollLeft") < 0;
      isReversedY = isReversedY || read("scrollTop") < 0;
      nativeScrollTo.call(element, { left: previousLeft, top: previousTop, behavior: "instant" });
    }
    return [isReversedX ? -rangeX : 0, isReversedY ? -rangeY : 0];
  });
}
function withDeferredScrollRestore(callback) {
  if (deferredScrollRestoreCbs) return callback();
  const restoreCbs = /* @__PURE__ */ new Map();
  deferredScrollRestoreCbs = restoreCbs;
  try {
    return callback();
  } finally {
    deferredScrollRestoreCbs = null;
    for (const restoreCb of [...restoreCbs.values()].reverse()) {
      restoreCb();
    }
  }
}
function scrollWindowTo(left, top, targetDocument = document) {
  trackTemporaryScroll(targetDocument);
  nativeScrollTo.call(getScrollingElement(targetDocument), {
    top,
    left,
    behavior: "instant"
  });
}
function scrollIntoViewSynchronously(element, policy = { containers: true, viewport: true }, isCentered = false, outcome) {
  const restoreCbs = [];
  const elementStyle = getComputedStyle(element);
  if (isFixedToViewport(element, elementStyle)) return restoreCbs;
  const chain = policy.containers && !isInTopLayer(element) ? getOverflowChain(element, elementStyle) : null;
  for (const container of chain?.containers ?? []) {
    if (!container.isScrollableX && !container.isScrollableY) continue;
    const currentElement = container.element;
    const previousLeft = readProperty(currentElement, "scrollLeft");
    const previousTop = readProperty(currentElement, "scrollTop");
    const ancestorRect = getRect(currentElement);
    const elementRect2 = getSurfaceRect(element, elementStyle);
    const [scaleX, scaleY] = getAxisScale(container, ancestorRect);
    const left = ancestorRect.left + container.clientLeft * scaleX;
    const top = ancestorRect.top + container.clientTop * scaleY;
    const deltaX2 = container.isScrollableX ? computeScrollDelta(elementRect2.left - left, elementRect2.right - left, container.clientWidth * scaleX, isCentered) / scaleX : 0;
    const deltaY2 = container.isScrollableY ? computeScrollDelta(elementRect2.top - top, elementRect2.bottom - top, container.clientHeight * scaleY, isCentered) / scaleY : 0;
    if (deltaX2 === 0 && deltaY2 === 0) continue;
    if (isScrolling(currentElement)) {
      if (outcome) {
        outcome.isIncomplete = true;
      }
      continue;
    }
    trackTemporaryScroll(currentElement);
    nativeScrollTo.call(currentElement, {
      left: previousLeft + deltaX2,
      top: previousTop + deltaY2,
      behavior: "instant"
    });
    if (readProperty(currentElement, "scrollLeft") !== previousLeft || readProperty(currentElement, "scrollTop") !== previousTop) {
      restoreCbs.push(createScrollRestoreCb(currentElement, previousLeft, previousTop));
    }
  }
  if (!policy.viewport || chain?.isViewportFixed) return restoreCbs;
  const ownerDocument = getOwnerDocument(element);
  const view = readProperty(ownerDocument, "defaultView");
  const viewportSize = getViewportSize(ownerDocument);
  const elementRect = getSurfaceRect(element, elementStyle);
  const deltaX = computeScrollDelta(elementRect.left, elementRect.right, viewportSize[0], isCentered);
  const deltaY = computeScrollDelta(elementRect.top, elementRect.bottom, viewportSize[1], isCentered);
  if (view && (deltaX !== 0 || deltaY !== 0) && isScrolling(ownerDocument)) {
    if (outcome) {
      outcome.isIncomplete = true;
    }
  } else if (view && (deltaX !== 0 || deltaY !== 0)) {
    const previousX = view.scrollX;
    const previousY = view.scrollY;
    scrollWindowTo(previousX + deltaX, previousY + deltaY, ownerDocument);
    if (view.scrollX !== previousX || view.scrollY !== previousY) {
      restoreCbs.push(createScrollRestoreCb(ownerDocument, previousX, previousY));
    }
  }
  return restoreCbs;
}
function scrollIntoViewNatively(element, policy) {
  if (!policy.containers) return null;
  const boxTarget = getBoxTarget(element);
  const targets = boxTarget ? collectScrollTargets(boxTarget) : null;
  if (!boxTarget || !targets || targets.some(isScrolling)) return null;
  const positions = targets.map(readScrollPosition);
  for (const target of targets) {
    trackTemporaryScroll(target);
  }
  nativeScrollIntoView.call(boxTarget, { block: "center", inline: "center", behavior: "instant" });
  const restoreCbs = [];
  let isMoved = false;
  targets.forEach((target, index) => {
    const [left, top] = positions[index];
    const position = readScrollPosition(target);
    if (position[0] === left && position[1] === top) return;
    if (isDocument(target) && !policy.viewport) {
      scrollWindowTo(left, top, target);
      return;
    }
    isMoved = isMoved || Math.abs(position[0] - left) > NEGLIGIBLE_SCROLL_DISTANCE || Math.abs(position[1] - top) > NEGLIGIBLE_SCROLL_DISTANCE;
    restoreCbs.push(createScrollRestoreCb(target, left, top));
  });
  if (isMoved) return restoreCbs;
  for (let index = restoreCbs.length - 1; index >= 0; index--) {
    restoreCbs[index]();
  }
  return null;
}
export {
  computeScrollDelta,
  getMinScrollPosition,
  observeScrollEvents,
  scrollIntoViewNatively,
  scrollIntoViewSynchronously,
  scrollWindowTo,
  withDeferredScrollRestore
};
