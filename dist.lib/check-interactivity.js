import {
  callMethod,
  closestComposed,
  getAttribute,
  getBoundingRect,
  getContentRect,
  getEnclosingControl,
  getMapImage,
  getOverflowChain,
  getOwnerDocument,
  getPaddingBox,
  getParentElement,
  getRect,
  getSessionCache,
  getShadowRoot,
  getSurfaceRect,
  getTagName,
  getViewportScroller,
  getViewportSize,
  hasDistortedGeometry,
  isActivatable,
  isFixedToViewport,
  isFocusable,
  isInTopLayer,
  isModalDialog,
  isReversible,
  matches,
  memoize,
  MODAL_DIALOG_SELECTOR,
  readProperty
} from "./util.dom.js";
import { isElementOccluded } from "./util.occlusion.js";
import { getMinScrollPosition } from "./util.scroll.js";
const VISIBILITY_STYLE_OFF_VALUES = ["hidden", "collapse"];
const UNRENDERED_STYLE_DISPLAY_VALUES = ["none", ""];
const PSEUDO_CONTENT_STYLE_OFF_VALUES = ["none", "normal"];
const PSEUDO_ELEMENTS = ["::before", "::after"];
const OPTION_TAG_NAMES = ["OPTION", "OPTGROUP"];
const SVG_RESOURCE_TAG_NAMES = /* @__PURE__ */ new Set([
  "defs",
  "symbol",
  "clipPath",
  "mask",
  "pattern",
  "marker",
  "linearGradient",
  "radialGradient"
]);
const CLIP_MARGIN_PATTERN = /(-?\d*\.?\d+)px/;
const MIN_OCCLUSION_SAMPLES = 16;
const MAX_OCCLUSION_SAMPLES = 42;
const SCROLL_AREA_SLACK = 1;
const DEFAULT_INTERACTIVITY_CHECKS = {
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
const DEFAULT_INTERACTIVITY_OPTIONS = {
  skipParentChecks: false
};
let transientModalStates = null;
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
function isModalStateCurrent(state) {
  return [state.dialog, state.top].every((dialog) => !dialog || readProperty(dialog, "isConnected") === true && isModalDialog(dialog));
}
function getModalState(targetDocument) {
  return memoize("modalState", targetDocument, () => {
    let state = transientModalStates?.get(targetDocument);
    if (state && isModalStateCurrent(state)) return state;
    let dialog = null;
    try {
      dialog = MODAL_DIALOG_SELECTOR ? findModalDialog(targetDocument) : null;
    } catch {
    }
    state = {
      dialog,
      top: dialog && resolveTopModalDialog(targetDocument, dialog)
    };
    if (!transientModalStates) {
      transientModalStates = /* @__PURE__ */ new Map();
      queueMicrotask(() => {
        transientModalStates = null;
      });
    }
    transientModalStates.set(targetDocument, state);
    return state;
  });
}
function isBlockedByModal(element) {
  const state = getModalState(getOwnerDocument(element));
  if (!state.dialog) return false;
  if (!state.top) return !closestComposed(element, isModalDialog);
  const cache = getSessionCache("withinTopModal");
  const visited = [];
  let isWithin = false;
  for (let current = element; current; current = getParentElement(current)) {
    const known = cache?.get(current);
    if (known !== void 0) {
      isWithin = known;
      break;
    }
    if (current === state.top) {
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
export {
  DEFAULT_INTERACTIVITY_CHECKS,
  checkInteractivity,
  getGeometryTarget,
  hasModalDialog,
  isOccluded
};
