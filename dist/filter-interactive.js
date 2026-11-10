import { checkInteractivity, DEFAULT_INTERACTIVITY_CHECKS, hasModalDialog, withModalDialogPresence } from "./check-interactivity.js";
const CASCADING_NON_INTERACTIVITY_CHECKS = /* @__PURE__ */ new Set([
  "disconnected",
  "hidden",
  "inert",
  "ariaHidden",
  "unrendered"
]);
const CASCADING_OFF_INTERACTIVITY_CHECKS = Object.fromEntries(
  [...CASCADING_NON_INTERACTIVITY_CHECKS].map((check) => [check, false])
);
const NON_CASCADING_OFF_INTERACTIVITY_CHECKS = Object.fromEntries(
  Object.keys(DEFAULT_INTERACTIVITY_CHECKS).filter((check) => !CASCADING_NON_INTERACTIVITY_CHECKS.has(check)).map((check) => [check, false])
);
const DEFAULT_FILTER_OVERRIDE_INTERACTIVITY_CHECKS = new Map(
  Object.entries({
    // Do not filter 'styled' inputs (commonly deliberately hidden or occluded by click-through custom UI)
    "input": {
      clipped: false,
      collapsed: false,
      invisible: false,
      occluded: false,
      unrendered: false
    },
    "select": {
      clipped: false,
      collapsed: false,
      invisible: false,
      occluded: false,
      unrendered: false
    }
  })
);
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
function collectRescueSelectors(elementOverrideChecks) {
  const tagNamesByReason = /* @__PURE__ */ new Map();
  for (const [tagName, overrides] of elementOverrideChecks) {
    for (const [check, isEnabled] of Object.entries(pickCascading(overrides))) {
      if (isEnabled !== false) continue;
      const tagNames = tagNamesByReason.get(check) ?? [];
      tagNames.push(tagName);
      tagNamesByReason.set(check, tagNames);
    }
  }
  return new Map(
    [...tagNamesByReason].map((entry) => [entry[0], entry[1].join(",")])
  );
}
function containsDeep(root, selector) {
  if (root.querySelector(selector)) return true;
  const shadow = root instanceof Element ? root.shadowRoot : null;
  if (shadow && containsDeep(shadow, selector)) return true;
  for (const descendant of root.querySelectorAll("*")) {
    if (descendant.shadowRoot && containsDeep(descendant.shadowRoot, selector)) return true;
  }
  return false;
}
function cloneWithShadow(node, targetDocument) {
  const clone = targetDocument.importNode(node, false);
  const shadow = node.shadowRoot;
  if (shadow) {
    const clonedShadow = clone.attachShadow({
      mode: shadow.mode,
      serializable: true
    });
    for (let child = shadow.firstElementChild; child; child = child.nextElementSibling) {
      clonedShadow.appendChild(cloneWithShadow(child, targetDocument));
    }
  }
  for (const child of node.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      clone.appendChild(cloneWithShadow(child, targetDocument));
    } else {
      clone.appendChild(targetDocument.importNode(child, true));
    }
  }
  return clone;
}
function removeVirtual(virtual) {
  const parent = virtual.parentElement ?? virtual.parentNode;
  parent?.removeChild(virtual);
}
function checkNonCascading(liveElement, applicableChecks, onNonInteractive) {
  const result = checkInteractivity(liveElement, {
    ...applicableChecks,
    ...CASCADING_OFF_INTERACTIVITY_CHECKS
  });
  if (onNonInteractive && !result.isInteractive) {
    onNonInteractive(liveElement, result.reason);
  }
  return result.isInteractive;
}
function filterDOM(liveElement, virtualElement, isRoot, checks, inheritedChecks, elementOverrideChecks, rescueSelectors, parentVerifiedChecks, onNonInteractive) {
  const overrides = elementOverrideChecks.get(liveElement.tagName.toLowerCase()) ?? {};
  const applicableChecks = {
    ...checks,
    ...inheritedChecks,
    ...overrides
  };
  const descendantChecks = Object.keys(overrides).length ? { ...inheritedChecks, ...pickCascading(overrides) } : inheritedChecks;
  const enabledCascadingChecks = pickEnabledCascading(applicableChecks);
  const skipParentChecks = !liveElement.assignedSlot && enabledCascadingChecks.every((check) => parentVerifiedChecks.has(check));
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
      if (!isRoot) {
        removeVirtual(virtualElement);
      }
      return false;
    }
  }
  if (liveElement instanceof HTMLSelectElement && !liveElement.multiple && liveElement.size <= 1) {
    const isInteractive2 = cascadingResult.isInteractive && checkNonCascading(liveElement, applicableChecks, onNonInteractive);
    if (isRoot) return isInteractive2;
    if (!isInteractive2) {
      removeVirtual(virtualElement);
    }
    return isInteractive2;
  }
  const pairs = [];
  const liveShadow = liveElement.shadowRoot;
  const virtualShadow = virtualElement.shadowRoot;
  if (liveShadow && virtualShadow) {
    let liveChild2 = liveShadow.firstElementChild;
    let virtualChild2 = virtualShadow.firstElementChild;
    while (liveChild2 && virtualChild2) {
      pairs.push([liveChild2, virtualChild2]);
      liveChild2 = liveChild2.nextElementSibling;
      virtualChild2 = virtualChild2.nextElementSibling;
    }
  }
  let liveChild = liveElement.firstElementChild;
  let virtualChild = virtualElement.firstElementChild;
  while (liveChild && virtualChild) {
    pairs.push([liveChild, virtualChild]);
    liveChild = liveChild.nextElementSibling;
    virtualChild = virtualChild.nextElementSibling;
  }
  let hasInteractiveDescendant = false;
  for (const [liveElement2, virtualElement2] of pairs) {
    if (filterDOM(liveElement2, virtualElement2, false, checks, descendantChecks, elementOverrideChecks, rescueSelectors, verifiedChecks, onNonInteractive)) {
      hasInteractiveDescendant = true;
    }
  }
  const isInteractive = cascadingResult.isInteractive && !hasInteractiveDescendant && checkNonCascading(liveElement, applicableChecks, onNonInteractive);
  const keep = isInteractive || hasInteractiveDescendant;
  if (isRoot) return keep;
  if (!keep) removeVirtual(virtualElement);
  return keep;
}
function filterInteractive(dom, checks = {}, elementOverrideChecks = DEFAULT_FILTER_OVERRIDE_INTERACTIVITY_CHECKS, virtualDOM, onNonInteractive) {
  elementOverrideChecks = new Map(
    Object.entries(elementOverrideChecks).map((entry) => [entry[0].toLowerCase(), entry[1]])
  );
  const hasModal = hasModalDialog();
  if (!hasModal) {
    checks = {
      ...checks,
      modalBlocked: false
    };
    elementOverrideChecks = new Map(
      [...elementOverrideChecks].map((entry) => [entry[0], { ...entry[1], modalBlocked: false }])
    );
  }
  const rescueSelectors = collectRescueSelectors(elementOverrideChecks);
  const liveRoot = dom instanceof Document ? dom.documentElement : dom;
  const virtualRoot = virtualDOM ? virtualDOM instanceof Document ? virtualDOM.documentElement : virtualDOM : cloneWithShadow(liveRoot, document.implementation.createHTMLDocument(""));
  withModalDialogPresence(hasModal, () => {
    filterDOM(liveRoot, virtualRoot, true, checks, {}, elementOverrideChecks, rescueSelectors, /* @__PURE__ */ new Set(), onNonInteractive);
  });
  return virtualRoot;
}
export {
  filterInteractive
};
