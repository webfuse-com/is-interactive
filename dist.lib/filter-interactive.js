import {
  checkInteractivity,
  DEFAULT_INTERACTIVITY_CHECKS,
  hasModalDialog
} from "./check-interactivity.js";
import {
  callMethod,
  getAttribute,
  getOwnerDocument,
  getShadowRoot,
  getTagName,
  MODAL_DIALOG_SELECTOR,
  readProperty,
  TOP_LAYER_SELECTOR,
  withSession
} from "./util.dom.js";
import { withDeferredScrollRestore } from "./util.scroll.js";
const CASCADING_NON_INTERACTIVITY_CHECKS = /* @__PURE__ */ new Set([
  "disconnected",
  "hidden",
  "inert",
  "disabled",
  "ariaHidden",
  "unrendered",
  "transparent"
]);
const CASCADING_OFF_INTERACTIVITY_CHECKS = Object.fromEntries(
  [...CASCADING_NON_INTERACTIVITY_CHECKS].map((check) => [check, false])
);
const NON_CASCADING_OFF_INTERACTIVITY_CHECKS = Object.fromEntries(
  Object.keys(DEFAULT_INTERACTIVITY_CHECKS).filter((check) => !CASCADING_NON_INTERACTIVITY_CHECKS.has(check)).map((check) => [check, false])
);
const STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS = {
  clipped: false,
  collapsed: false,
  hidden: false,
  invisible: false,
  occluded: false,
  transparent: false,
  unclickable: false,
  unrendered: false
};
const DEFAULT_FILTER_OVERRIDE_INTERACTIVITY_CHECKS = new Map(
  Object.entries({
    // Do not filter 'styled' inputs (commonly deliberately hidden or occluded by click-through custom UI)
    "input": STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS,
    "select": STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS,
    "textarea": STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS
  })
);
const OPERABLE_INPUT_SELECTOR = 'input:not([type="hidden" i])';
const FRAME_TAG_NAMES = ["iframe", "frame"];
const METADATA_TAG_NAMES = ["HEAD"];
const STRUCTURAL_PARENT_TAG_NAMES = ["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "COLGROUP", "SELECT", "OPTGROUP"];
const INLINE_DISPLAY_PATTERN = /^(inline$|contents$)/;
const clonedShadowRoots = /* @__PURE__ */ new WeakMap();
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
export {
  filterInteractive
};
