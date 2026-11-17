"use strict";
(() => {
  // src/util.dom.ts
  var CONTAINER_POSITION_VALUES = ["relative", "absolute", "fixed", "sticky"];
  var FIXED_CONTAINING_BLOCK_STYLES = [
    ["transform", "none"],
    ["translate", "none"],
    ["rotate", "none"],
    ["scale", "none"],
    ["perspective", "none"],
    ["filter", "none"],
    ["backdrop-filter", "none"],
    ["transform-style", "flat"],
    ["content-visibility", "visible"]
  ];
  var FIXED_CONTAINING_BLOCK_CONTAIN_PATTERN = /layout|paint|strict|content/;
  var FIXED_CONTAINING_BLOCK_CONTAINER_TYPE_PATTERN = /size/;
  var FIXED_CONTAINING_BLOCK_WILL_CHANGE_PATTERN = /transform|perspective|filter|translate|rotate|scale|contain|content-visibility/;
  var CIRCLE_SHAPE_VALUES = ["circle", "circ"];
  var POLYGON_SHAPE_VALUES = ["poly", "polygon"];
  var ACTIVATABLE_ROLES = [
    "button",
    "link",
    "checkbox",
    "radio",
    "switch",
    "tab",
    "option",
    "treeitem",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio"
  ];
  var MATRIX_PATTERN = /^matrix(3d)?\(([^)]+)\)$/;
  var CONTAINED_POSITION_VALUES = ["absolute", "fixed"];
  var CLIP_OVERFLOW_VALUES = ["clip"];
  var SCROLL_OVERFLOW_VALUES = ["hidden", "auto", "scroll"];
  var NON_OVERFLOW_DISPLAY_VALUES = ["inline", "contents"];
  var MAX_BOX_TARGET_CANDIDATES = 64;
  var REGISTRY_KEY = /* @__PURE__ */ Symbol.for("is-interactive.registry");
  var ELEMENT_PROTOTYPES = [HTMLElement.prototype, Element.prototype, Node.prototype, EventTarget.prototype];
  var DOCUMENT_PROTOTYPES = [Document.prototype, Node.prototype, EventTarget.prototype];
  var FOREIGN_FORM_TAG = "[object HTMLFormElement]";
  var FOREIGN_DOCUMENT_TAGS = ["[object HTMLDocument]", "[object Document]", "[object XMLDocument]"];
  var hasOwnProperty = Object.prototype.hasOwnProperty;
  var nativeDescriptors = /* @__PURE__ */ new Map([
    [ELEMENT_PROTOTYPES, /* @__PURE__ */ new Map()],
    [DOCUMENT_PROTOTYPES, /* @__PURE__ */ new Map()]
  ]);
  var foreignPrototypes = /* @__PURE__ */ new WeakMap();
  var registry = globalThis[REGISTRY_KEY] ??= {
    closedShadowRoots: /* @__PURE__ */ new WeakMap(),
    isExposingClosedShadowRoots: false
  };
  var supportsSelector = (selector) => {
    try {
      document.createElement("div").matches(selector);
      return true;
    } catch {
      return false;
    }
  };
  var MODAL_DIALOG_SELECTOR = supportsSelector("dialog:modal") ? "dialog:modal" : "";
  var TOP_LAYER_SELECTOR = [":modal", ":popover-open", ":fullscreen"].filter(supportsSelector).join(",");
  var openOrClosedShadowRoot = globalThis.chrome?.dom?.openOrClosedShadowRoot;
  var sessionCaches = null;
  function getShadowedPrototypes(node) {
    if (node instanceof HTMLFormElement) return ELEMENT_PROTOTYPES;
    if (node instanceof Element) return null;
    if (node instanceof Document) return DOCUMENT_PROTOTYPES;
    if (node instanceof Node) return null;
    let prototypes = foreignPrototypes.get(node);
    if (prototypes === void 0) {
      const tag = Object.prototype.toString.call(node);
      prototypes = tag === FOREIGN_FORM_TAG ? ELEMENT_PROTOTYPES : FOREIGN_DOCUMENT_TAGS.includes(tag) ? DOCUMENT_PROTOTYPES : null;
      foreignPrototypes.set(node, prototypes);
    }
    return prototypes;
  }
  function getNativeDescriptor(prototypes, property) {
    const descriptors = nativeDescriptors.get(prototypes);
    let descriptor = descriptors.get(property);
    if (descriptor === void 0) {
      descriptor = null;
      for (const prototype of prototypes) {
        descriptor = Object.getOwnPropertyDescriptor(prototype, property) ?? null;
        if (descriptor) break;
      }
      descriptors.set(property, descriptor);
    }
    return descriptor;
  }
  function isTranslation(transform) {
    const match = transform.match(MATRIX_PATTERN);
    if (!match) return false;
    const values = match[2].split(",").map((value) => parseFloat(value));
    return match[1] ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0].every((value, index) => values[index] === value) && values[15] === 1 : values[0] === 1 && values[1] === 0 && values[2] === 0 && values[3] === 1;
  }
  function isDistorting(style) {
    const transform = style.transform;
    if (transform && transform !== "none" && !isTranslation(transform)) return true;
    const rotate = style.rotate;
    if (rotate && rotate !== "none" && parseFloat(rotate) !== 0) return true;
    const scale = style.scale;
    if (scale && scale !== "none" && scale.split(" ").some((value) => parseFloat(value) !== 1)) return true;
    const zoom = style.zoom;
    return !!zoom && zoom !== "normal" && parseFloat(zoom) !== 1;
  }
  function getAreaRect(area) {
    const image = getMapImage(area);
    if (!image) return area.getBoundingClientRect();
    const imageRect = image.getBoundingClientRect();
    const imageStyle = getComputedStyle(image);
    const paddingLeft = parseFloat(imageStyle.paddingLeft);
    const paddingTop = parseFloat(imageStyle.paddingTop);
    const width = image.clientWidth - paddingLeft - parseFloat(imageStyle.paddingRight);
    const height = image.clientHeight - paddingTop - parseFloat(imageStyle.paddingBottom);
    const coords = area.coords.split(/[\s,]+/).filter((coord) => !!coord).map((coord) => parseFloat(coord) || 0);
    const shape = area.shape.toLowerCase();
    let box = [0, 0, width, height];
    if (CIRCLE_SHAPE_VALUES.includes(shape)) {
      const [x = 0, y = 0, radius = 0] = coords;
      box = [x - radius, y - radius, x + radius, y + radius];
    } else if (POLYGON_SHAPE_VALUES.includes(shape)) {
      const xs = coords.filter((_, index) => !(index % 2));
      const ys = coords.filter((_, index) => !!(index % 2));
      box = ys.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : [0, 0, 0, 0];
    } else if (shape !== "default") {
      const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = coords;
      box = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
    }
    const left = Math.min(width, Math.max(0, box[0]));
    const top = Math.min(height, Math.max(0, box[1]));
    return new DOMRect(
      imageRect.left + image.clientLeft + paddingLeft + left,
      imageRect.top + image.clientTop + paddingTop + top,
      Math.max(0, Math.min(width, box[2]) - left),
      Math.max(0, Math.min(height, box[3]) - top)
    );
  }
  function readProperty(node, property) {
    if (!hasOwnProperty.call(node, property)) return node[property];
    const prototypes = getShadowedPrototypes(node);
    const descriptor = prototypes && getNativeDescriptor(prototypes, property);
    if (!descriptor) return node[property];
    return descriptor.get ? descriptor.get.call(node) : descriptor.value;
  }
  function callMethod(node, method, ...args) {
    if (!hasOwnProperty.call(node, method)) return node[method](...args);
    const prototypes = getShadowedPrototypes(node);
    const descriptor = prototypes && getNativeDescriptor(prototypes, method);
    return (descriptor?.value ?? node[method]).apply(node, args);
  }
  function matches(element, selector) {
    return callMethod(element, "matches", selector);
  }
  function getAttribute(element, name) {
    return callMethod(element, "getAttribute", name);
  }
  function getTagName(element) {
    return readProperty(element, "tagName");
  }
  function getRect(element) {
    return callMethod(element, "getBoundingClientRect");
  }
  function getOwnerDocument(node) {
    return readProperty(node, "ownerDocument");
  }
  function getParentElement(element) {
    if (!element) return null;
    const slot = readProperty(element, "assignedSlot");
    if (slot) return slot;
    const parent = readProperty(element, "parentElement");
    if (parent) return parent;
    const root = callMethod(element, "getRootNode");
    return root?.nodeType === Node.DOCUMENT_FRAGMENT_NODE && root.host ? root.host : null;
  }
  function composedContains(ancestor, element) {
    for (let current = element; current; current = getParentElement(current)) {
      if (current === ancestor) return true;
    }
    return false;
  }
  function closestComposed(element, predicate) {
    for (let current = element; current; current = getParentElement(current)) {
      if (predicate(current)) return current;
    }
    return null;
  }
  function withSession(callback) {
    if (sessionCaches) return callback();
    sessionCaches = /* @__PURE__ */ new Map();
    try {
      return callback();
    } finally {
      sessionCaches = null;
    }
  }
  function getSessionCache(name) {
    if (!sessionCaches) return null;
    let cache = sessionCaches.get(name);
    if (!cache) {
      cache = /* @__PURE__ */ new Map();
      sessionCaches.set(name, cache);
    }
    return cache;
  }
  function memoize(name, key, compute) {
    const cache = getSessionCache(name);
    if (!cache) return compute();
    if (!cache.has(key)) {
      cache.set(key, compute());
    }
    return cache.get(key);
  }
  function exposeClosedShadowRoots() {
    if (registry.isExposingClosedShadowRoots) return;
    registry.isExposingClosedShadowRoots = true;
    Element.prototype.attachShadow = new Proxy(Element.prototype.attachShadow, {
      apply(target, thisArg, args) {
        const shadowRoot = Reflect.apply(target, thisArg, args);
        if (shadowRoot.mode === "closed") {
          registry.closedShadowRoots.set(thisArg, shadowRoot);
        }
        return shadowRoot;
      }
    });
  }
  function getShadowRoot(element) {
    const shadowRoot = readProperty(element, "shadowRoot") ?? registry.closedShadowRoots.get(element) ?? element.openOrClosedShadowRoot ?? openOrClosedShadowRoot?.(element) ?? null;
    if (shadowRoot || element instanceof Element) return shadowRoot;
    try {
      const view = getOwnerDocument(element)?.defaultView;
      return view?.[REGISTRY_KEY]?.closedShadowRoots.get(element) ?? null;
    } catch {
      return null;
    }
  }
  function isModalDialog(element) {
    return !!MODAL_DIALOG_SELECTOR && getTagName(element).toUpperCase() === "DIALOG" && matches(element, ":modal");
  }
  function isInTopLayer(element) {
    return !!TOP_LAYER_SELECTOR && matches(element, TOP_LAYER_SELECTOR);
  }
  function isFocusable(element) {
    return (readProperty(element, "tabIndex") ?? -1) >= 0 || callMethod(element, "hasAttribute", "tabindex") || readProperty(element, "isContentEditable") === true;
  }
  function isActivatable(element) {
    if ((readProperty(element, "tabIndex") ?? -1) >= 0) return true;
    if (getTagName(element).toUpperCase() === "LABEL") return true;
    const role = getAttribute(element, "role");
    return !!role && ACTIVATABLE_ROLES.includes(role.trim().toLowerCase()) || callMethod(element, "hasAttribute", "onclick");
  }
  function getEnclosingControl(element) {
    const cache = getSessionCache("enclosingControl");
    const visited = [];
    let control = null;
    for (let current = element; current; current = getParentElement(current)) {
      const known = cache?.get(current);
      if (known !== void 0) {
        control = known;
        break;
      }
      visited.push(current);
      if (isActivatable(current)) {
        control = current;
        break;
      }
    }
    if (cache) {
      for (const current of visited) {
        cache.set(current, control);
      }
    }
    return control;
  }
  function isFixedContainingBlock(style) {
    return FIXED_CONTAINING_BLOCK_STYLES.some((entry) => {
      const value = style.getPropertyValue(entry[0]);
      return !!value && value !== entry[1];
    }) || FIXED_CONTAINING_BLOCK_CONTAINER_TYPE_PATTERN.test(style.getPropertyValue("container-type")) || FIXED_CONTAINING_BLOCK_CONTAIN_PATTERN.test(style.contain) || FIXED_CONTAINING_BLOCK_WILL_CHANGE_PATTERN.test(style.willChange);
  }
  function isContainingBlock(style, position) {
    return position !== "fixed" && CONTAINER_POSITION_VALUES.includes(style.position) || isFixedContainingBlock(style);
  }
  function isFixedToViewport(element, style) {
    if (style.position !== "fixed") return false;
    if (isInTopLayer(element)) return true;
    for (let ancestor = getParentElement(element); ancestor; ancestor = getParentElement(ancestor)) {
      if (isFixedContainingBlock(getComputedStyle(ancestor))) return false;
      if (isInTopLayer(ancestor)) break;
    }
    return true;
  }
  function propagatesOverflowToViewport(element) {
    const ownerDocument = getOwnerDocument(element);
    const documentElement = readProperty(ownerDocument, "documentElement");
    if (element === documentElement) return true;
    return !!documentElement && element === readProperty(ownerDocument, "body") && getComputedStyle(documentElement).overflow === "visible";
  }
  function getScrollingElement(targetDocument) {
    return readProperty(targetDocument, "scrollingElement") ?? readProperty(targetDocument, "documentElement");
  }
  function getViewportSize(targetDocument) {
    const scroller = getViewportScroller(targetDocument);
    return [scroller.clientWidth, scroller.clientHeight];
  }
  function createScroller(element) {
    return {
      element,
      clientWidth: readProperty(element, "clientWidth"),
      clientHeight: readProperty(element, "clientHeight"),
      scrollWidth: readProperty(element, "scrollWidth"),
      scrollHeight: readProperty(element, "scrollHeight")
    };
  }
  function getViewportScroller(targetDocument) {
    return memoize("viewportScroller", targetDocument, () => createScroller(getScrollingElement(targetDocument)));
  }
  function isReversible(scroller) {
    if (scroller.isReversible === void 0) {
      const style = scroller.style ?? getComputedStyle(scroller.element);
      scroller.isReversible = style.direction === "rtl" || style.flexDirection.includes("reverse") || !!style.writingMode && style.writingMode !== "horizontal-tb";
    }
    return scroller.isReversible;
  }
  function createOverflowContainer(element, style) {
    if (NON_OVERFLOW_DISPLAY_VALUES.includes(style.display)) return null;
    const overflowX = style.overflowX;
    const overflowY = style.overflowY;
    const isClipX = CLIP_OVERFLOW_VALUES.includes(overflowX);
    const isClipY = CLIP_OVERFLOW_VALUES.includes(overflowY);
    const scrollsX = SCROLL_OVERFLOW_VALUES.includes(overflowX);
    const scrollsY = SCROLL_OVERFLOW_VALUES.includes(overflowY);
    if (!(isClipX || isClipY || scrollsX || scrollsY) || propagatesOverflowToViewport(element)) return null;
    const scroller = createScroller(element);
    return {
      ...scroller,
      style,
      isClipX,
      isClipY,
      clipsX: isClipX || overflowX === "hidden" && !scroller.clientWidth,
      clipsY: isClipY || overflowY === "hidden" && !scroller.clientHeight,
      scrollsX,
      scrollsY,
      isScrollableX: scrollsX && scroller.scrollWidth > scroller.clientWidth,
      isScrollableY: scrollsY && scroller.scrollHeight > scroller.clientHeight,
      offsetWidth: readProperty(element, "offsetWidth"),
      offsetHeight: readProperty(element, "offsetHeight"),
      clientLeft: readProperty(element, "clientLeft"),
      clientTop: readProperty(element, "clientTop")
    };
  }
  function getContainingAncestor(element, style) {
    let ancestor = getParentElement(element);
    if (!CONTAINED_POSITION_VALUES.includes(style.position)) return ancestor;
    for (; ancestor; ancestor = getParentElement(ancestor)) {
      if (isContainingBlock(getComputedStyle(ancestor), style.position)) return ancestor;
    }
    return null;
  }
  function getOverflowChain(element, style) {
    const cache = getSessionCache("overflowChain");
    const containers = [];
    const starts = [];
    let isViewportFixed = false;
    for (let current = getContainingAncestor(element, style); current; ) {
      const knownChain = cache?.get(current);
      if (knownChain) {
        containers.push(...knownChain.containers);
        isViewportFixed = knownChain.isViewportFixed;
        break;
      }
      starts.push([current, containers.length]);
      const currentStyle = getComputedStyle(current);
      const container = createOverflowContainer(current, currentStyle);
      if (container) {
        containers.push(container);
      }
      if (isFixedToViewport(current, currentStyle)) {
        isViewportFixed = true;
        break;
      }
      if (isInTopLayer(current)) break;
      current = getContainingAncestor(current, currentStyle);
    }
    if (cache) {
      for (const [start, index] of starts) {
        cache.set(start, {
          containers: index ? containers.slice(index) : containers,
          isViewportFixed
        });
      }
    }
    return {
      containers,
      isViewportFixed
    };
  }
  function getAxisScale(container, rect) {
    const { offsetWidth, offsetHeight } = container;
    return [
      offsetWidth && Math.abs(rect.width - offsetWidth) > 1 ? rect.width / offsetWidth : 1,
      offsetHeight && Math.abs(rect.height - offsetHeight) > 1 ? rect.height / offsetHeight : 1
    ];
  }
  function getPaddingBox(container, rect) {
    const { offsetWidth, offsetHeight } = container;
    if (offsetWidth === void 0 || offsetHeight === void 0 || Math.abs(rect.width - offsetWidth) > 1 || Math.abs(rect.height - offsetHeight) > 1) return [rect.left, rect.top, rect.right, rect.bottom];
    const left = rect.left + container.clientLeft;
    const top = rect.top + container.clientTop;
    return [left, top, left + container.clientWidth, top + container.clientHeight];
  }
  function hasDistortedGeometry(element) {
    const cache = getSessionCache("distortion");
    const visited = [];
    let isDistorted = false;
    for (let current = element; current; current = getParentElement(current)) {
      const known = cache?.get(current);
      if (known !== void 0) {
        isDistorted = known;
        break;
      }
      visited.push(current);
      if (isDistorting(getComputedStyle(current))) {
        isDistorted = true;
        break;
      }
    }
    if (cache) {
      for (const current of visited) {
        cache.set(current, isDistorted);
      }
    }
    return isDistorted;
  }
  function getMapImage(area) {
    const map = area.closest("map");
    const name = map?.name || map?.id || "";
    return name ? area.getRootNode().querySelector(`img[usemap="#${CSS.escape(name)}"]`) : null;
  }
  function getContentRect(element) {
    const range = callMethod(getOwnerDocument(element), "createRange");
    let rect = null;
    for (const root of [element, getShadowRoot(element)]) {
      if (!root) continue;
      range.selectNodeContents(root);
      const contentRect = range.getBoundingClientRect();
      if (!contentRect.width && !contentRect.height) continue;
      if (!rect) {
        rect = contentRect;
        continue;
      }
      const left = Math.min(rect.left, contentRect.left);
      const top = Math.min(rect.top, contentRect.top);
      rect = new DOMRect(
        left,
        top,
        Math.max(rect.right, contentRect.right) - left,
        Math.max(rect.bottom, contentRect.bottom) - top
      );
    }
    return rect;
  }
  function getBoundingRect(element, style) {
    if (getTagName(element) === "AREA") return getAreaRect(element);
    if ((style ?? getComputedStyle(element)).display !== "contents") return getRect(element);
    return getContentRect(element) ?? getRect(element);
  }
  function getSurfaceRect(element, style, rect) {
    rect ??= getBoundingRect(element, style);
    if (rect.width >= 1 && rect.height >= 1) return rect;
    const contentRect = getContentRect(element);
    return contentRect && contentRect.width >= 1 && contentRect.height >= 1 ? contentRect : rect;
  }
  function getBoxTarget(element) {
    if (getTagName(element) === "AREA") return getMapImage(element);
    const candidates = [element];
    for (let index = 0; index < candidates.length && index < MAX_BOX_TARGET_CANDIDATES; index++) {
      const candidate = candidates[index];
      if (callMethod(candidate, "getClientRects").length) return candidate;
      for (const root of [getShadowRoot(candidate), candidate]) {
        if (!root) continue;
        for (let child = readProperty(root, "firstElementChild"); child; child = readProperty(child, "nextElementSibling")) {
          candidates.push(child);
        }
      }
    }
    return null;
  }

  // src/util.scroll.ts
  var nativeScrollTo = Element.prototype.scrollTo;
  var nativeScrollIntoView = Element.prototype.scrollIntoView;
  var SCROLL_EVENT_TYPES = ["scroll", "scrollend"];
  var TEMPORARY_SCROLL_FRAMES = 2;
  var NEGLIGIBLE_SCROLL_DISTANCE = 2;
  var ONGOING_SCROLL_TIMEOUT = 250;
  var SUPPORTS_SCROLLEND = "onscrollend" in globalThis;
  var state = registry.scroll ??= {
    announcedPositions: /* @__PURE__ */ new WeakMap(),
    temporaryTargets: /* @__PURE__ */ new Map(),
    owedScrollEnds: /* @__PURE__ */ new WeakSet(),
    scrollTimes: /* @__PURE__ */ new WeakMap(),
    observedRoots: /* @__PURE__ */ new WeakSet(),
    handleScrollEvent,
    isCleanupScheduled: false
  };
  var deferredScrollRestoreCbs = null;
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

  // src/util.occlusion.ts
  var Hit = {
    ELEMENT: 0,
    // Covered by an ancestor, or by a control
    SURFACE: 1,
    OTHER: 2
  };
  var MIN_BOX_SIZE = 1;
  var MAX_PASS_THROUGH_SAMPLES = 4;
  var PROBE_POINTS = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
    [0.5, 0],
    [0, 0.5],
    [1, 0.5],
    [0.5, 1],
    [0.25, 0.25],
    [0.75, 0.25],
    [0.25, 0.75],
    [0.75, 0.75]
  ];
  function createBox(left, top, right, bottom) {
    return right - left >= MIN_BOX_SIZE && bottom - top >= MIN_BOX_SIZE ? [left, top, right, bottom] : null;
  }
  function intersectBoxes(a, b) {
    return createBox(Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3]));
  }
  function getBoxArea(box) {
    return (box[2] - box[0]) * (box[3] - box[1]);
  }
  function subtractBox(box, cut) {
    return [
      createBox(box[0], box[1], box[2], cut[1]),
      createBox(box[0], cut[3], box[2], box[3]),
      createBox(box[0], cut[1], cut[0], cut[3]),
      createBox(cut[2], cut[1], box[2], cut[3])
    ].filter((box2) => !!box2);
  }
  function getCoveredBox(occluder, x, y, box) {
    for (const rect of occluder ? callMethod(occluder, "getClientRects") : []) {
      if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) continue;
      const coveredBox = intersectBoxes([rect.left, rect.top, rect.right, rect.bottom], box);
      if (coveredBox) return coveredBox;
    }
    const width = (box[2] - box[0]) / 4;
    const height = (box[3] - box[1]) / 4;
    return intersectBoxes([x - width, y - height, x + width, y + height], box) ?? box;
  }
  function getScrollContainerClipBox(element, viewportBox) {
    const style = getComputedStyle(element);
    let clipBox = viewportBox;
    if (isFixedToViewport(element, style) || isInTopLayer(element)) return clipBox;
    for (const container of getOverflowChain(element, style).containers) {
      if (!clipBox) break;
      if (!container.scrollsX && !container.scrollsY) continue;
      const box = getPaddingBox(container, getRect(container.element));
      clipBox = intersectBoxes(clipBox, [
        container.scrollsX ? box[0] : -Infinity,
        container.scrollsY ? box[1] : -Infinity,
        container.scrollsX ? box[2] : Infinity,
        container.scrollsY ? box[3] : Infinity
      ]);
    }
    return clipBox;
  }
  function isExposedThroughFrames(targetDocument, x, y) {
    let view = readProperty(targetDocument, "defaultView");
    while (view) {
      let frame = null;
      try {
        frame = view.frameElement;
      } catch {
      }
      if (!frame || hasDistortedGeometry(frame)) break;
      const frameDocument = getOwnerDocument(frame);
      const frameRect = getRect(frame);
      const frameStyle = getComputedStyle(frame);
      const viewportSize = getViewportSize(frameDocument);
      x += frameRect.left + readProperty(frame, "clientLeft") + (parseFloat(frameStyle.paddingLeft) || 0);
      y += frameRect.top + readProperty(frame, "clientTop") + (parseFloat(frameStyle.paddingTop) || 0);
      if (x < 0 || y < 0 || x >= viewportSize[0] || y >= viewportSize[1]) break;
      const frameRoot = callMethod(frame, "getRootNode");
      const root = "elementFromPoint" in frameRoot ? frameRoot : frameDocument;
      if (callMethod(root, "elementFromPoint", x, y) !== frame) return false;
      view = readProperty(frameDocument, "defaultView");
    }
    return true;
  }
  function isLabelPair(element, hitElement) {
    const control = getTagName(element).toUpperCase() === "LABEL" ? readProperty(element, "control") : null;
    if (control && composedContains(control, hitElement)) return true;
    const hitLabel = closestComposed(hitElement, (current) => getTagName(current).toUpperCase() === "LABEL");
    return !!hitLabel && readProperty(hitLabel, "control") === element;
  }
  function probeElement(element, rect, samples, clipBox, passThroughControl) {
    const ownerDocument = getOwnerDocument(element);
    const elementRoot = callMethod(element, "getRootNode");
    const root = "elementFromPoint" in elementRoot ? elementRoot : ownerDocument;
    const isPassThrough = !!passThroughControl;
    const hits = /* @__PURE__ */ new Map();
    const hitElements = /* @__PURE__ */ new Map();
    let remainingHitTests = Math.max(1, Math.floor(isPassThrough ? Math.min(samples, MAX_PASS_THROUGH_SAMPLES) : samples));
    let isOccludedByOther = false;
    let control = passThroughControl ?? void 0;
    const relations = /* @__PURE__ */ new Map();
    const relate = (hitElement) => {
      if (isPassThrough) {
        if (composedContains(control, hitElement)) return Hit.ELEMENT;
        return composedContains(hitElement, element) ? null : Hit.OTHER;
      }
      if (composedContains(element, hitElement)) return Hit.ELEMENT;
      if (control === void 0) {
        control = isActivatable(element) ? null : getEnclosingControl(getParentElement(element));
      }
      if (control && composedContains(control, hitElement)) return Hit.ELEMENT;
      if (composedContains(hitElement, element)) return null;
      if (isLabelPair(element, hitElement)) return Hit.ELEMENT;
      return getEnclosingControl(hitElement) ? Hit.SURFACE : Hit.OTHER;
    };
    const classify = (hitElement, x, y) => {
      if (!hitElement) return Hit.OTHER;
      let relation = relations.get(hitElement);
      if (relation === void 0) {
        relation = relate(hitElement);
        relations.set(hitElement, relation);
      }
      if (relation !== null) return relation;
      if (isPassThrough) return Hit.OTHER;
      const isBeneath = !!root.elementsFromPoint && callMethod(root, "elementsFromPoint", x, y).some((stackedElement) => stackedElement !== hitElement && composedContains(element, stackedElement));
      if (!isBeneath) return Hit.ELEMENT;
      return !isActivatable(element) && getEnclosingControl(hitElement) ? Hit.ELEMENT : Hit.SURFACE;
    };
    const hitTest = (x, y) => {
      const key = `${Math.round(x)},${Math.round(y)}`;
      let hit = hits.get(key);
      if (hit === void 0) {
        remainingHitTests--;
        const hitElement = callMethod(root, "elementFromPoint", x, y);
        hit = classify(hitElement, x, y);
        hitElements.set(key, hitElement && hit !== Hit.ELEMENT && relations.get(hitElement) !== null ? hitElement : null);
        if (hit === Hit.ELEMENT && !isExposedThroughFrames(ownerDocument, x, y)) {
          hit = Hit.OTHER;
        }
        hits.set(key, hit);
      }
      isOccludedByOther = isOccludedByOther || hit === Hit.OTHER;
      return hit;
    };
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    if (rect.width < MIN_BOX_SIZE || rect.height < MIN_BOX_SIZE) {
      if (centerX < clipBox[0] || centerY < clipBox[1] || centerX >= clipBox[2] || centerY >= clipBox[3]) return "other";
      const hit = hitTest(centerX, centerY);
      return hit === Hit.ELEMENT ? false : hit === Hit.SURFACE ? "content" : "other";
    }
    const visibleBox = intersectBoxes([rect.left, rect.top, rect.right, rect.bottom], clipBox);
    if (!visibleBox) return "other";
    const boxes = [visibleBox];
    const coveredBoxes = [];
    while (boxes.length && remainingHitTests > 0) {
      boxes.sort((a, b) => getBoxArea(b) - getBoxArea(a));
      const box = boxes.shift();
      const x = (box[0] + box[2]) / 2;
      const y = (box[1] + box[3]) / 2;
      if (hitTest(x, y) === Hit.ELEMENT) return false;
      const coveredBox = getCoveredBox(hitElements.get(`${Math.round(x)},${Math.round(y)}`) ?? null, x, y, box);
      coveredBoxes.push(coveredBox);
      boxes.push(...subtractBox(box, coveredBox));
    }
    probing: for (const point of isPassThrough ? [] : PROBE_POINTS) {
      for (const coveredBox of coveredBoxes) {
        const width = coveredBox[2] - coveredBox[0] - 2;
        const height = coveredBox[3] - coveredBox[1] - 2;
        if (width < 0 || height < 0) continue;
        if (remainingHitTests <= 0) break probing;
        if (hitTest(coveredBox[0] + 1 + point[0] * width, coveredBox[1] + 1 + point[1] * height) === Hit.ELEMENT) return false;
      }
    }
    return isOccludedByOther ? "other" : "content";
  }
  function isElementOccluded(element, samples, scrollPolicy = { containers: true, viewport: true }, passThroughControl = null) {
    const viewportSize = getViewportSize(getOwnerDocument(element));
    const viewportBox = [0, 0, viewportSize[0], viewportSize[1]];
    const scrollRestoreCbs = [];
    const scrollOutcome = { isIncomplete: false };
    let occlusion = "other";
    try {
      for (const attempt of ["geometric", "centered", "native"]) {
        if (attempt === "native") {
          const restoreCbs = scrollIntoViewNatively(element, scrollPolicy);
          if (!restoreCbs) break;
          scrollRestoreCbs.push(...restoreCbs);
        } else {
          const scrollCount = scrollRestoreCbs.length;
          scrollRestoreCbs.push(...scrollIntoViewSynchronously(element, scrollPolicy, attempt === "centered", scrollOutcome));
          if (attempt === "centered" && scrollRestoreCbs.length === scrollCount) continue;
        }
        const rect = getSurfaceRect(element);
        const clipBox = scrollPolicy.containers ? viewportBox : getScrollContainerClipBox(element, viewportBox);
        occlusion = clipBox ? probeElement(element, rect, samples, clipBox, passThroughControl) : "other";
        if (!occlusion) break;
      }
    } finally {
      for (let index = scrollRestoreCbs.length - 1; index >= 0; index--) {
        scrollRestoreCbs[index]();
      }
    }
    return scrollOutcome.isIncomplete ? false : occlusion;
  }

  // src/check-interactivity.ts
  var VISIBILITY_STYLE_OFF_VALUES = ["hidden", "collapse"];
  var UNRENDERED_STYLE_DISPLAY_VALUES = ["none", ""];
  var PSEUDO_CONTENT_STYLE_OFF_VALUES = ["none", "normal"];
  var PSEUDO_ELEMENTS = ["::before", "::after"];
  var OPTION_TAG_NAMES = ["OPTION", "OPTGROUP"];
  var SVG_RESOURCE_TAG_NAMES = /* @__PURE__ */ new Set([
    "defs",
    "symbol",
    "clipPath",
    "mask",
    "pattern",
    "marker",
    "linearGradient",
    "radialGradient"
  ]);
  var CLIP_MARGIN_PATTERN = /(-?\d*\.?\d+)px/;
  var MIN_OCCLUSION_SAMPLES = 16;
  var MAX_OCCLUSION_SAMPLES = 42;
  var SCROLL_AREA_SLACK = 1;
  var DEFAULT_INTERACTIVITY_CHECKS = {
    disconnected: true,
    modalBlocked: true,
    hidden: true,
    inert: true,
    disabled: true,
    invisible: true,
    unclickable: true,
    unrendered: true,
    collapsed: true,
    clipped: true,
    occluded: true,
    // false
    offScrolled: false,
    // consider full document
    offViewport: false,
    // consider full document
    ariaHidden: false,
    // might be exclusive to non-GUI navigation
    ariaDisabled: false,
    // semantic only: still operable
    transparent: false
    // still hit and operable
  };
  var DEFAULT_INTERACTIVITY_OPTIONS = {
    skipParentChecks: false
  };
  var transientModalStates = null;
  function isUnrenderedByParent(element, parent) {
    if (!parent || readProperty(element, "parentElement") !== parent) return false;
    if (getShadowRoot(parent) && !readProperty(element, "assignedSlot")) {
      return true;
    }
    return getTagName(parent) === "DETAILS" && !parent.open && element !== parent.querySelector(":scope > summary");
  }
  function hasPseudoContent(element) {
    return PSEUDO_ELEMENTS.some((pseudoElement) => !PSEUDO_CONTENT_STYLE_OFF_VALUES.includes(getComputedStyle(element, pseudoElement).content));
  }
  function isEmpty(element) {
    if (hasPseudoContent(element)) return false;
    const isBlank = !getShadowRoot(element) && [...readProperty(element, "childNodes")].every((node) => node.nodeType === Node.TEXT_NODE && !node.data.trim().length);
    return isBlank || !getContentRect(element);
  }
  function isOutside(near, far, min, max) {
    return far > near ? far <= min || near >= max : far < min || near > max;
  }
  function isUnreachable(scroller, rect, scrollsX, scrollsY, isViewport = false) {
    const scrollLeft = readProperty(scroller.element, "scrollLeft");
    const scrollTop = readProperty(scroller.element, "scrollTop");
    const isBeyond = (minLeft, minTop) => {
      const offsetLeft = scrollLeft - minLeft;
      const offsetTop = scrollTop - minTop;
      return scrollsY && isOutside(rect[1] + offsetTop, rect[3] + offsetTop, -SCROLL_AREA_SLACK, scroller.scrollHeight + SCROLL_AREA_SLACK) || scrollsX && isOutside(rect[0] + offsetLeft, rect[2] + offsetLeft, -SCROLL_AREA_SLACK, scroller.scrollWidth + SCROLL_AREA_SLACK);
    };
    if (!isBeyond(0, 0)) {
      if (!isReversible(scroller)) return false;
      const isPastOrigin = scrollsX && rect[0] + scrollLeft >= scroller.clientWidth || scrollsY && rect[1] + scrollTop >= scroller.clientHeight;
      if (!isPastOrigin) return false;
    }
    if (!isViewport && hasDistortedGeometry(scroller.element)) return false;
    const minScrollPosition = getMinScrollPosition(scroller.element);
    return !!minScrollPosition && isBeyond(minScrollPosition[0], minScrollPosition[1]);
  }
  function getOverflowClipBox(style, rect, paddingBox) {
    const value = style.overflowClipMargin ?? "";
    const margin = Math.max(0, parseFloat(value.match(CLIP_MARGIN_PATTERN)?.[1] ?? "0"));
    return margin || value.includes("border-box") ? [rect.left - margin, rect.top - margin, rect.right + margin, rect.bottom + margin] : paddingBox;
  }
  function findModalDialog(root) {
    const dialog = callMethod(root, "querySelector", MODAL_DIALOG_SELECTOR);
    if (dialog) return dialog;
    for (const element of callMethod(root, "querySelectorAll", "*")) {
      const shadowRoot = getShadowRoot(element);
      const shadowDialog = shadowRoot && findModalDialog(shadowRoot);
      if (shadowDialog) return shadowDialog;
    }
    return null;
  }
  function resolveTopModalDialog(targetDocument, dialog) {
    const rect = getRect(dialog);
    const viewportSize = getViewportSize(targetDocument);
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(viewportSize[0], rect.right);
    const bottom = Math.min(viewportSize[1], rect.bottom);
    if (right - left < 1 || bottom - top < 1) return null;
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    let hitElement = callMethod(targetDocument, "elementFromPoint", x, y);
    for (let shadowRoot = hitElement && getShadowRoot(hitElement); shadowRoot; ) {
      const shadowHitElement = shadowRoot.elementFromPoint(x, y);
      if (!shadowHitElement || shadowHitElement === hitElement) break;
      hitElement = shadowHitElement;
      shadowRoot = getShadowRoot(hitElement);
    }
    let topDialog = null;
    for (let current = hitElement; current; current = getParentElement(current)) {
      if (isModalDialog(current)) {
        topDialog = current;
      }
    }
    return topDialog;
  }
  function isModalStateCurrent(state2) {
    return [state2.dialog, state2.top].every((dialog) => !dialog || readProperty(dialog, "isConnected") === true && isModalDialog(dialog));
  }
  function getModalState(targetDocument) {
    return memoize("modalState", targetDocument, () => {
      let state2 = transientModalStates?.get(targetDocument);
      if (state2 && isModalStateCurrent(state2)) return state2;
      let dialog = null;
      try {
        dialog = MODAL_DIALOG_SELECTOR ? findModalDialog(targetDocument) : null;
      } catch {
      }
      state2 = {
        dialog,
        top: dialog && resolveTopModalDialog(targetDocument, dialog)
      };
      if (!transientModalStates) {
        transientModalStates = /* @__PURE__ */ new Map();
        queueMicrotask(() => {
          transientModalStates = null;
        });
      }
      transientModalStates.set(targetDocument, state2);
      return state2;
    });
  }
  function isBlockedByModal(element) {
    const state2 = getModalState(getOwnerDocument(element));
    if (!state2.dialog) return false;
    if (!state2.top) return !closestComposed(element, isModalDialog);
    const cache = getSessionCache("withinTopModal");
    const visited = [];
    let isWithin = false;
    for (let current = element; current; current = getParentElement(current)) {
      const known = cache?.get(current);
      if (known !== void 0) {
        isWithin = known;
        break;
      }
      if (current === state2.top) {
        isWithin = true;
        break;
      }
      visited.push(current);
    }
    if (cache) {
      for (const current of visited) {
        cache.set(current, isWithin);
      }
    }
    return !isWithin;
  }
  function getGeometryTarget(element) {
    if (!OPTION_TAG_NAMES.includes(getTagName(element))) return element;
    const select = element.closest("select");
    if (!select) return element;
    if (select.multiple || select.size > 1) return element;
    return select;
  }
  function isOccluded(element, scrollPolicy, passThroughControl = null) {
    const geometryTarget = getGeometryTarget(element);
    const rect = getSurfaceRect(geometryTarget);
    const occlusionSamples = Math.max(
      MIN_OCCLUSION_SAMPLES,
      Math.min(MAX_OCCLUSION_SAMPLES, Math.round(rect.width * rect.height / 4e3))
    );
    return isElementOccluded(geometryTarget, occlusionSamples, scrollPolicy, passThroughControl);
  }
  function hasModalDialog(targetDocument = document) {
    return !!getModalState(targetDocument).dialog;
  }
  function isDisabled(element) {
    return getTagName(element).toUpperCase() !== "FIELDSET" && matches(element, ":disabled");
  }
  function checkInteractivity(element, checks = {}, options = {}) {
    if (!element || typeof element !== "object" || readProperty(element, "nodeType") !== 1) {
      return {
        isInteractive: false,
        reason: "notElement"
      };
    }
    checks = {
      ...DEFAULT_INTERACTIVITY_CHECKS,
      ...checks ?? {}
    };
    options = {
      ...DEFAULT_INTERACTIVITY_OPTIONS,
      ...options ?? {}
    };
    const renderTarget = getTagName(element) === "AREA" ? getMapImage(element) ?? element : element;
    if (checks.disconnected) {
      if (readProperty(element, "isConnected") !== true) {
        return {
          isInteractive: false,
          reason: "disconnected"
        };
      }
    }
    if (checks.modalBlocked) {
      if (isBlockedByModal(element)) {
        return {
          isInteractive: false,
          reason: "modalBlocked"
        };
      }
    }
    if (checks.inert || checks.hidden) {
      let currentElement = element;
      let checksInert = !!checks.inert;
      while (currentElement && (checks.hidden || checksInert)) {
        if (checks.hidden && readProperty(currentElement, "hidden") === true) {
          const style2 = getComputedStyle(currentElement);
          if (style2.display === "none") {
            return {
              isInteractive: false,
              reason: "hidden"
            };
          }
          ;
        }
        if (checksInert && readProperty(currentElement, "inert") === true) {
          return {
            isInteractive: false,
            reason: "inert"
          };
        }
        if (options.skipParentChecks) break;
        checksInert = checksInert && !isModalDialog(currentElement);
        currentElement = getParentElement(currentElement);
      }
    }
    if (checks.disabled) {
      const disabledElement = options.skipParentChecks ? isDisabled(element) ? element : null : closestComposed(element, isDisabled);
      if (disabledElement) {
        return {
          isInteractive: false,
          reason: "disabled"
        };
      }
    }
    if (checks.ariaDisabled) {
      const isElementFocusable = isFocusable(element);
      const disabledElement = closestComposed(element, (current) => {
        return getAttribute(current, "aria-disabled") === "true" && (current === element || isElementFocusable || isFocusable(current));
      });
      if (disabledElement) {
        return {
          isInteractive: false,
          reason: "ariaDisabled"
        };
      }
    }
    if (checks.ariaHidden) {
      const hiddenElement = options.skipParentChecks ? getAttribute(element, "aria-hidden") === "true" ? element : null : closestComposed(element, (current) => getAttribute(current, "aria-hidden") === "true");
      if (hiddenElement) {
        return {
          isInteractive: false,
          reason: "ariaHidden"
        };
      }
    }
    const style = getComputedStyle(element);
    let passThroughControl = null;
    if (checks.invisible || checks.unclickable || checks.unrendered || checks.transparent) {
      if (checks.unclickable) {
        if (style.pointerEvents === "none") {
          const receiver = closestComposed(getParentElement(element), (ancestor) => {
            return getComputedStyle(ancestor).pointerEvents !== "none";
          });
          passThroughControl = getEnclosingControl(receiver);
          if (!passThroughControl) {
            return {
              isInteractive: false,
              reason: "unclickable",
              // A control that cannot be operated is no content
              isContent: !VISIBILITY_STYLE_OFF_VALUES.includes(style.visibility) && !isActivatable(element)
            };
          }
        }
      }
      if (checks.invisible) {
        if (VISIBILITY_STYLE_OFF_VALUES.includes(style.visibility)) {
          return {
            isInteractive: false,
            reason: "invisible"
          };
        }
      }
      if (checks.unrendered || checks.transparent) {
        const skipParents = !!options.skipParentChecks && renderTarget === element;
        let currentElement = renderTarget;
        let currentStyle = renderTarget === element ? style : getComputedStyle(renderTarget);
        let checksOpacity = !!checks.transparent;
        while (currentElement && (checks.unrendered || checksOpacity)) {
          const parentElement = getParentElement(currentElement);
          const parentStyle = parentElement && (checks.unrendered || !skipParents) ? getComputedStyle(parentElement) : null;
          if (checks.unrendered && (UNRENDERED_STYLE_DISPLAY_VALUES.includes(currentStyle.display) || SVG_RESOURCE_TAG_NAMES.has(getTagName(currentElement)) || parentStyle?.contentVisibility === "hidden" || isUnrenderedByParent(currentElement, parentElement))) {
            return {
              isInteractive: false,
              reason: "unrendered"
            };
          }
          if (checksOpacity) {
            if (parseFloat(currentStyle.opacity) === 0) {
              return {
                isInteractive: false,
                reason: "transparent"
              };
            }
            checksOpacity = !isInTopLayer(currentElement);
          }
          currentElement = skipParents ? null : parentElement;
          currentStyle = parentStyle;
        }
      }
    }
    if (checks.collapsed || checks.clipped || checks.offScrolled || checks.offViewport || checks.occluded) {
      const ownerDocument = getOwnerDocument(element);
      const geometryTarget = getGeometryTarget(element);
      const geometryStyle = geometryTarget === element ? style : getComputedStyle(geometryTarget);
      const rect = getBoundingRect(geometryTarget, geometryStyle);
      const hasArea = rect.width > 0 && rect.height > 0;
      const skipsContents = geometryStyle.contentVisibility === "hidden";
      if (checks.collapsed && !hasArea && (geometryStyle.overflow !== "visible" || skipsContents || isEmpty(geometryTarget))) {
        return {
          isInteractive: false,
          reason: "collapsed"
        };
      }
      const surfaceRect = hasArea || skipsContents ? rect : getSurfaceRect(geometryTarget, geometryStyle, rect);
      if (checks.clipped || checks.offScrolled) {
        const flowTarget = renderTarget === element ? geometryTarget : renderTarget;
        const flowStyle = flowTarget === geometryTarget ? geometryStyle : getComputedStyle(flowTarget);
        const checksClipped = !!checks.clipped && hasArea;
        let isViewportFixed = isFixedToViewport(flowTarget, flowStyle);
        let isScrolledOut = false;
        let effectiveBox = [surfaceRect.left, surfaceRect.top, surfaceRect.right, surfaceRect.bottom];
        const escapesAncestorClip = isViewportFixed || isInTopLayer(flowTarget);
        if (!escapesAncestorClip) {
          const chain = getOverflowChain(flowTarget, flowStyle);
          for (const container of chain.containers) {
            const ancestorRect = getRect(container.element);
            const box = getPaddingBox(container, ancestorRect);
            if (checksClipped && (container.clipsX || container.clipsY)) {
              const clipBox = container.isClipX || container.isClipY ? getOverflowClipBox(container.style, ancestorRect, box) : box;
              if (container.clipsX && isOutside(effectiveBox[0], effectiveBox[2], clipBox[0], clipBox[2]) || container.clipsY && isOutside(effectiveBox[1], effectiveBox[3], clipBox[1], clipBox[3])) {
                return {
                  isInteractive: false,
                  reason: "clipped"
                };
              }
            }
            if (!container.scrollsX && !container.scrollsY) continue;
            if (checksClipped && isUnreachable(
              container,
              [effectiveBox[0] - box[0], effectiveBox[1] - box[1], effectiveBox[2] - box[0], effectiveBox[3] - box[1]],
              container.scrollsX,
              container.scrollsY
            )) {
              return {
                isInteractive: false,
                reason: "clipped"
              };
            }
            if (container.scrollsX && isOutside(effectiveBox[0], effectiveBox[2], box[0], box[2]) || container.scrollsY && isOutside(effectiveBox[1], effectiveBox[3], box[1], box[3])) {
              isScrolledOut = true;
              effectiveBox = box;
            }
          }
          isViewportFixed = chain.isViewportFixed;
        }
        if (checksClipped) {
          if (isViewportFixed) {
            const [viewportWidth, viewportHeight] = getViewportSize(ownerDocument);
            if (isOutside(effectiveBox[1], effectiveBox[3], 0, viewportHeight) || isOutside(effectiveBox[0], effectiveBox[2], 0, viewportWidth)) {
              return {
                isInteractive: false,
                reason: "clipped"
              };
            }
          } else if (isUnreachable(getViewportScroller(ownerDocument), effectiveBox, true, true, true)) {
            return {
              isInteractive: false,
              reason: "clipped"
            };
          }
        }
        if (checks.offScrolled && isScrolledOut) {
          return {
            isInteractive: false,
            reason: "offScrolled"
          };
        }
      }
      if (checks.offViewport) {
        const [viewportWidth, viewportHeight] = getViewportSize(ownerDocument);
        if (isOutside(surfaceRect.top, surfaceRect.bottom, 0, viewportHeight) || isOutside(surfaceRect.left, surfaceRect.right, 0, viewportWidth)) {
          return {
            isInteractive: false,
            reason: "offViewport"
          };
        }
      }
      if (checks.occluded) {
        const scrollPolicy = {
          containers: !checks.offScrolled,
          viewport: !checks.offViewport
        };
        const occlusion = isOccluded(element, scrollPolicy, passThroughControl);
        if (occlusion) {
          const isContent = (occlusion === "content" || !!passThroughControl) && !isActivatable(element);
          return {
            isInteractive: false,
            reason: passThroughControl ? "unclickable" : "occluded",
            ...isContent ? { isContent: true } : {}
          };
        }
      }
    }
    return {
      isInteractive: true
    };
  }

  // src/filter-interactive.ts
  var CASCADING_NON_INTERACTIVITY_CHECKS = /* @__PURE__ */ new Set([
    "disconnected",
    "hidden",
    "inert",
    "disabled",
    "ariaHidden",
    "unrendered",
    "transparent"
  ]);
  var CASCADING_OFF_INTERACTIVITY_CHECKS = Object.fromEntries(
    [...CASCADING_NON_INTERACTIVITY_CHECKS].map((check) => [check, false])
  );
  var NON_CASCADING_OFF_INTERACTIVITY_CHECKS = Object.fromEntries(
    Object.keys(DEFAULT_INTERACTIVITY_CHECKS).filter((check) => !CASCADING_NON_INTERACTIVITY_CHECKS.has(check)).map((check) => [check, false])
  );
  var STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS = {
    clipped: false,
    collapsed: false,
    hidden: false,
    invisible: false,
    occluded: false,
    transparent: false,
    unclickable: false,
    unrendered: false
  };
  var DEFAULT_FILTER_OVERRIDE_INTERACTIVITY_CHECKS = new Map(
    Object.entries({
      // Do not filter 'styled' inputs (commonly deliberately hidden or occluded by click-through custom UI)
      "input": STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS,
      "select": STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS,
      "textarea": STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS
    })
  );
  var OPERABLE_INPUT_SELECTOR = 'input:not([type="hidden" i])';
  var FRAME_TAG_NAMES = ["iframe", "frame"];
  var METADATA_TAG_NAMES = ["HEAD"];
  var STRUCTURAL_PARENT_TAG_NAMES = ["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "COLGROUP", "SELECT", "OPTGROUP"];
  var INLINE_DISPLAY_PATTERN = /^(inline$|contents$)/;
  var clonedShadowRoots = /* @__PURE__ */ new WeakMap();
  function pickCascading(overrides) {
    return Object.fromEntries(
      Object.entries(overrides).filter((entry) => CASCADING_NON_INTERACTIVITY_CHECKS.has(entry[0]))
    );
  }
  function pickEnabledCascading(checks) {
    const effectiveChecks = {
      ...DEFAULT_INTERACTIVITY_CHECKS,
      ...checks
    };
    return [...CASCADING_NON_INTERACTIVITY_CHECKS].filter((check) => effectiveChecks[check]);
  }
  function isHiddenInput(element, tagName) {
    return tagName === "input" && (getAttribute(element, "type") ?? "").toLowerCase() === "hidden";
  }
  function collectRescueSelectors(elementOverrideChecks) {
    const selectorsByReason = /* @__PURE__ */ new Map();
    for (const [tagName, overrides] of elementOverrideChecks) {
      for (const [check, isEnabled] of Object.entries(pickCascading(overrides))) {
        if (isEnabled !== false) continue;
        const selectors = selectorsByReason.get(check) ?? [];
        selectors.push(tagName === "input" ? OPERABLE_INPUT_SELECTOR : tagName);
        selectorsByReason.set(check, selectors);
      }
    }
    return new Map(
      [...selectorsByReason].map((entry) => [entry[0], entry[1].join(",")])
    );
  }
  function getVirtualShadowRoot(virtualElement) {
    return getShadowRoot(virtualElement) ?? clonedShadowRoots.get(virtualElement) ?? null;
  }
  function containsDeep(root, selector) {
    if (callMethod(root, "querySelector", selector)) return true;
    const shadow = root.nodeType === Node.ELEMENT_NODE ? getShadowRoot(root) : null;
    if (shadow && containsDeep(shadow, selector)) return true;
    for (const descendant of callMethod(root, "querySelectorAll", "*")) {
      const descendantShadow = getShadowRoot(descendant);
      if (descendantShadow && containsDeep(descendantShadow, selector)) return true;
    }
    return false;
  }
  function cloneHost(node, targetDocument) {
    try {
      const clone = targetDocument.createElementNS(node.namespaceURI, node.localName);
      for (const attribute of node.attributes) {
        clone.setAttributeNode(targetDocument.importNode(attribute, true));
      }
      return clone;
    } catch {
      return targetDocument.importNode(node, false);
    }
  }
  function cloneWithShadow(node, targetDocument) {
    const shadow = getShadowRoot(node);
    const clone = shadow ? cloneHost(node, targetDocument) : targetDocument.importNode(node, false);
    if (shadow) {
      let clonedShadow = null;
      try {
        clonedShadow = clone.attachShadow({
          mode: shadow.mode,
          serializable: true
        });
      } catch {
        clonedShadow = getShadowRoot(clone);
        clonedShadow?.replaceChildren();
      }
      if (clonedShadow) {
        clonedShadowRoots.set(clone, clonedShadow);
        for (const child of shadow.childNodes) {
          clonedShadow.appendChild(
            child.nodeType === Node.ELEMENT_NODE ? cloneWithShadow(child, targetDocument) : targetDocument.importNode(child, true)
          );
        }
      }
    }
    for (const child of readProperty(node, "childNodes")) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        clone.appendChild(cloneWithShadow(child, targetDocument));
      } else {
        clone.appendChild(targetDocument.importNode(child, true));
      }
    }
    return clone;
  }
  function removeVirtual(virtual) {
    callMethod(virtual, "remove");
  }
  function unwrapVirtual(virtual, liveElement) {
    const parent = readProperty(virtual, "parentNode");
    if (parent?.nodeType === Node.ELEMENT_NODE && STRUCTURAL_PARENT_TAG_NAMES.includes(getTagName(parent).toUpperCase())) {
      removeVirtual(virtual);
      return;
    }
    const contents = [...readProperty(virtual, "childNodes")];
    if (!contents.length) {
      const label = (getAttribute(virtual, "alt") || getAttribute(virtual, "aria-label") || "").trim();
      if (label) {
        contents.push(label);
      }
    }
    if (contents.length && !INLINE_DISPLAY_PATTERN.test(getComputedStyle(liveElement).display)) {
      contents.unshift(" ");
      contents.push(" ");
    }
    callMethod(virtual, "replaceWith", ...contents);
  }
  function pruneVirtual(virtual, isRoot) {
    if (!isRoot) {
      removeVirtual(virtual);
      return;
    }
    callMethod(virtual, "replaceChildren");
    getVirtualShadowRoot(virtual)?.replaceChildren();
  }
  function checkNonCascading(liveElement, applicableChecks, onNonInteractive) {
    const result = checkInteractivity(liveElement, {
      ...applicableChecks,
      ...CASCADING_OFF_INTERACTIVITY_CHECKS
    }, { skipParentChecks: true });
    if (onNonInteractive && !result.isInteractive) {
      onNonInteractive(liveElement, result.reason);
    }
    return result;
  }
  function filterDOM(liveElement, virtualElement, isRoot, checks, inheritedChecks, elementOverrideChecks, rescueSelectors, parentVerifiedChecks, isInPlace, mutations, onNonInteractive) {
    const tagName = getTagName(liveElement).toLowerCase();
    const overrides = isHiddenInput(liveElement, tagName) ? {} : elementOverrideChecks.get(tagName) ?? {};
    const applicableChecks = {
      ...checks,
      ...inheritedChecks,
      ...overrides
    };
    const descendantChecks = Object.keys(overrides).length ? { ...inheritedChecks, ...pickCascading(overrides) } : inheritedChecks;
    const enabledCascadingChecks = pickEnabledCascading(applicableChecks);
    const isSlotted = !!readProperty(liveElement, "assignedSlot");
    const skipParentChecks = !isSlotted && enabledCascadingChecks.every((check) => parentVerifiedChecks.has(check));
    const cascadingResult = checkInteractivity(liveElement, {
      ...applicableChecks,
      ...NON_CASCADING_OFF_INTERACTIVITY_CHECKS
    }, { skipParentChecks });
    const verifiedChecks = cascadingResult.isInteractive ? new Set(enabledCascadingChecks) : /* @__PURE__ */ new Set();
    if (onNonInteractive && !cascadingResult.isInteractive) {
      onNonInteractive(liveElement, cascadingResult.reason);
    }
    if (!cascadingResult.isInteractive && cascadingResult.reason && CASCADING_NON_INTERACTIVITY_CHECKS.has(cascadingResult.reason)) {
      const rescueSelector = rescueSelectors.get(cascadingResult.reason);
      if (!rescueSelector || !containsDeep(liveElement, rescueSelector)) {
        mutations.push(() => pruneVirtual(virtualElement, isRoot));
        return false;
      }
    }
    if (tagName === "select" && !liveElement.multiple && liveElement.size <= 1) {
      const isInteractive = cascadingResult.isInteractive && checkNonCascading(liveElement, applicableChecks, onNonInteractive).isInteractive;
      if (isRoot) return isInteractive;
      if (!isInteractive) {
        mutations.push(() => removeVirtual(virtualElement));
      }
      return isInteractive;
    }
    const frameDocument = FRAME_TAG_NAMES.includes(tagName) ? liveElement.contentDocument : null;
    if (frameDocument && readProperty(frameDocument, "documentElement")) {
      const isInteractive = cascadingResult.isInteractive && checkNonCascading(liveElement, applicableChecks, onNonInteractive).isInteractive;
      if (isInteractive) {
        if (isInPlace) {
          filterInteractive(frameDocument, checks, elementOverrideChecks, frameDocument, onNonInteractive);
        } else {
          const filteredFrameRoot = filterInteractive(frameDocument, checks, elementOverrideChecks, void 0, onNonInteractive);
          mutations.push(() => virtualElement.appendChild(filteredFrameRoot));
        }
      }
      if (isRoot) return isInteractive;
      if (!isInteractive) {
        mutations.push(() => removeVirtual(virtualElement));
      }
      return isInteractive;
    }
    const pairs = [];
    const pairChildren = (liveParent, virtualParent) => {
      if (!liveParent || !virtualParent) return;
      let liveChild = readProperty(liveParent, "firstElementChild");
      let virtualChild = readProperty(virtualParent, "firstElementChild");
      while (liveChild && virtualChild && getTagName(liveChild) === getTagName(virtualChild)) {
        if (!METADATA_TAG_NAMES.includes(getTagName(liveChild).toUpperCase())) {
          pairs.push([liveChild, virtualChild]);
        }
        liveChild = readProperty(liveChild, "nextElementSibling");
        virtualChild = readProperty(virtualChild, "nextElementSibling");
      }
    };
    pairChildren(getShadowRoot(liveElement), getVirtualShadowRoot(virtualElement));
    pairChildren(liveElement, virtualElement);
    let hasInteractiveDescendant = false;
    for (const [liveElement2, virtualElement2] of pairs) {
      if (filterDOM(
        liveElement2,
        virtualElement2,
        false,
        checks,
        descendantChecks,
        elementOverrideChecks,
        rescueSelectors,
        verifiedChecks,
        isInPlace,
        mutations,
        onNonInteractive
      )) {
        hasInteractiveDescendant = true;
      }
    }
    const ownResult = cascadingResult.isInteractive && !hasInteractiveDescendant ? checkNonCascading(liveElement, applicableChecks, onNonInteractive) : null;
    const keep = hasInteractiveDescendant || !!ownResult?.isInteractive;
    if (isRoot) return keep;
    if (!keep) {
      mutations.push(ownResult?.isContent ? () => unwrapVirtual(virtualElement, liveElement) : () => removeVirtual(virtualElement));
    }
    return keep;
  }
  function filterInteractive(dom, checks = {}, elementOverrideChecks = DEFAULT_FILTER_OVERRIDE_INTERACTIVITY_CHECKS, virtualDOM, onNonInteractive) {
    const overrideChecks = new Map(
      (elementOverrideChecks instanceof Map ? [...elementOverrideChecks] : Object.entries(elementOverrideChecks)).map((entry) => [entry[0].toLowerCase(), entry[1]])
    );
    const rescueSelectors = collectRescueSelectors(overrideChecks);
    const rescue = (check, selector) => {
      if (!selector) return;
      rescueSelectors.set(
        check,
        [rescueSelectors.get(check), selector].filter((selector2) => !!selector2).join(",")
      );
    };
    rescue("transparent", TOP_LAYER_SELECTOR);
    rescue("inert", MODAL_DIALOG_SELECTOR);
    const getRoot = (node) => {
      return readProperty(node, "nodeType") === Node.DOCUMENT_NODE ? readProperty(node, "documentElement") : node;
    };
    const liveRoot = getRoot(dom);
    const virtualRoot = virtualDOM ? getRoot(virtualDOM) : cloneWithShadow(
      liveRoot,
      readProperty(document, "implementation").createHTMLDocument("")
    );
    const isInPlace = virtualRoot === liveRoot;
    const mutations = [];
    const isScrollPositionChecked = [{}, ...overrideChecks.values()].some((overrides) => {
      const effectiveChecks = {
        ...DEFAULT_INTERACTIVITY_CHECKS,
        ...checks,
        ...overrides
      };
      return effectiveChecks.offScrolled || effectiveChecks.offViewport;
    });
    const filter = () => {
      return filterDOM(
        liveRoot,
        virtualRoot,
        true,
        checks,
        {},
        overrideChecks,
        rescueSelectors,
        /* @__PURE__ */ new Set(),
        isInPlace,
        mutations,
        onNonInteractive
      );
    };
    withSession(() => {
      hasModalDialog(getOwnerDocument(liveRoot));
      if (isScrollPositionChecked) {
        filter();
      } else {
        withDeferredScrollRestore(filter);
      }
    });
    for (const mutate of mutations) {
      mutate();
    }
    return virtualRoot;
  }

  // src/api.browser.ts
  exposeClosedShadowRoots();
  observeScrollEvents();
  window.IsInteractive = {
    checkInteractivity,
    filterInteractive
  };
})();
