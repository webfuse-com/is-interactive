const CONTAINER_POSITION_VALUES = ["relative", "absolute", "fixed", "sticky"];
const FIXED_CONTAINING_BLOCK_STYLES = [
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
const FIXED_CONTAINING_BLOCK_CONTAIN_PATTERN = /layout|paint|strict|content/;
const FIXED_CONTAINING_BLOCK_CONTAINER_TYPE_PATTERN = /size/;
const FIXED_CONTAINING_BLOCK_WILL_CHANGE_PATTERN = /transform|perspective|filter|translate|rotate|scale|contain|content-visibility/;
const CIRCLE_SHAPE_VALUES = ["circle", "circ"];
const POLYGON_SHAPE_VALUES = ["poly", "polygon"];
const ACTIVATABLE_ROLES = [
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
const MATRIX_PATTERN = /^matrix(3d)?\(([^)]+)\)$/;
const CONTAINED_POSITION_VALUES = ["absolute", "fixed"];
const CLIP_OVERFLOW_VALUES = ["clip"];
const SCROLL_OVERFLOW_VALUES = ["hidden", "auto", "scroll"];
const NON_OVERFLOW_DISPLAY_VALUES = ["inline", "contents"];
const MAX_BOX_TARGET_CANDIDATES = 64;
const REGISTRY_KEY = /* @__PURE__ */ Symbol.for("is-interactive.registry");
const ELEMENT_PROTOTYPES = [HTMLElement.prototype, Element.prototype, Node.prototype, EventTarget.prototype];
const DOCUMENT_PROTOTYPES = [Document.prototype, Node.prototype, EventTarget.prototype];
const FOREIGN_FORM_TAG = "[object HTMLFormElement]";
const FOREIGN_DOCUMENT_TAGS = ["[object HTMLDocument]", "[object Document]", "[object XMLDocument]"];
const hasOwnProperty = Object.prototype.hasOwnProperty;
const nativeDescriptors = /* @__PURE__ */ new Map([
  [ELEMENT_PROTOTYPES, /* @__PURE__ */ new Map()],
  [DOCUMENT_PROTOTYPES, /* @__PURE__ */ new Map()]
]);
const foreignPrototypes = /* @__PURE__ */ new WeakMap();
const registry = globalThis[REGISTRY_KEY] ??= {
  closedShadowRoots: /* @__PURE__ */ new WeakMap(),
  isExposingClosedShadowRoots: false
};
const supportsSelector = (selector) => {
  try {
    document.createElement("div").matches(selector);
    return true;
  } catch {
    return false;
  }
};
const MODAL_DIALOG_SELECTOR = supportsSelector("dialog:modal") ? "dialog:modal" : "";
const TOP_LAYER_SELECTOR = [":modal", ":popover-open", ":fullscreen"].filter(supportsSelector).join(",");
const openOrClosedShadowRoot = globalThis.chrome?.dom?.openOrClosedShadowRoot;
let sessionCaches = null;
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
export {
  MODAL_DIALOG_SELECTOR,
  TOP_LAYER_SELECTOR,
  callMethod,
  closestComposed,
  composedContains,
  exposeClosedShadowRoots,
  getAttribute,
  getAxisScale,
  getBoundingRect,
  getBoxTarget,
  getContentRect,
  getEnclosingControl,
  getMapImage,
  getOverflowChain,
  getOwnerDocument,
  getPaddingBox,
  getParentElement,
  getRect,
  getScrollingElement,
  getSessionCache,
  getShadowRoot,
  getSurfaceRect,
  getTagName,
  getViewportScroller,
  getViewportSize,
  hasDistortedGeometry,
  isActivatable,
  isContainingBlock,
  isFixedContainingBlock,
  isFixedToViewport,
  isFocusable,
  isInTopLayer,
  isModalDialog,
  isReversible,
  matches,
  memoize,
  propagatesOverflowToViewport,
  readProperty,
  registry,
  withSession
};
