import {
  callMethod,
  closestComposed,
  composedContains,
  getEnclosingControl,
  getOverflowChain,
  getOwnerDocument,
  getPaddingBox,
  getParentElement,
  getRect,
  getSurfaceRect,
  getTagName,
  getViewportSize,
  hasDistortedGeometry,
  isActivatable,
  isFixedToViewport,
  isInTopLayer,
  readProperty
} from "./util.dom.js";
import {
  scrollIntoViewNatively,
  scrollIntoViewSynchronously
} from "./util.scroll.js";
const Hit = {
  ELEMENT: 0,
  // Covered by an ancestor, or by a control
  SURFACE: 1,
  OTHER: 2
};
const MIN_BOX_SIZE = 1;
const MAX_PASS_THROUGH_SAMPLES = 4;
const PROBE_POINTS = [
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
export {
  isElementOccluded
};
