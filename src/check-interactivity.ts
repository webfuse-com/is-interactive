import { type InteractivityChecks, type InteractivityOptions, type InteractivityResult } from "./types.js";
import { isElementOccluded } from "./util.occlusion.js";
import { type ScrollIntoViewPolicy } from "./util.scroll.js";


const VISIBILITY_STYLE_OFF_VALUES: string[] = [ "hidden", "collapse" ];
const OVERFLOW_STYLE_CLIP_OFF_VALUES: string[] = [ "hidden", "clip" ];
const OVERFLOW_STYLE_SCROLL_OFF_VALUES: string[] = [ "auto", "scroll" ];
const CONTAINER_STYLE_POSITION_VALUES = [ "relative", "absolute", "fixed", "sticky" ];
const OPTION_TAG_NAMES: string[] = [ "OPTION", "OPTGROUP" ];
const MIN_OCCLUSION_SAMPLES = 16;
const MAX_OCCLUSION_SAMPLES: number = 42;

export const DEFAULT_INTERACTIVITY_CHECKS: InteractivityChecks = {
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
    offScrolled: false, // consider full document
    offViewport: false, // consider full document
    ariaHidden: false,  // might be exclusive to non-GUI navigation
};
const DEFAULT_INTERACTIVITY_OPTIONS: InteractivityOptions = {
    skipParentChecks: false
};


function readProperty<T>(element: Element, property: string): T | undefined {
    if(
        !(element instanceof HTMLFormElement)
        || !Object.prototype.hasOwnProperty.call(element, property)
    ) return (element as any)[property];

    const getter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, property)?.get
        ?? Object.getOwnPropertyDescriptor(Element.prototype, property)?.get
        ?? Object.getOwnPropertyDescriptor(Node.prototype, property)?.get;

    return getter?.call(element) as T | undefined;
}

function getParentElement(element: Element | null): Element | null {
    if(!element) return null;

    // Slotted elements render within their slot (flat tree)
    const slot = readProperty<HTMLSlotElement | null>(element, "assignedSlot");

    if(slot) return slot;

    const parent = readProperty<Element | null>(element, "parentElement");

    if(parent) return parent;
    
    const root = element.getRootNode() as any;

    if(root?.host instanceof Element) {
        return root.host;
    }

    return null;
}

/**
 * Whether a parent does not render an element although the element itself is rendered:
 * unassigned children of a shadow host, and contents of a closed <details> but its summary.
 */
function isUnrenderedByParent(element: Element, parent: Element | null): boolean {
    if(!parent || (readProperty<Element | null>(element, "parentElement") !== parent)) return false;

    if(readProperty<ShadowRoot | null>(parent, "shadowRoot") && !readProperty<HTMLSlotElement | null>(element, "assignedSlot")) {
        return true;
    }

    return (parent.tagName === "DETAILS")
        && !(parent as HTMLDetailsElement).open
        && (element !== parent.querySelector(":scope > summary"));
}

function isFocusable(element: Element): boolean {
    return ((readProperty<number>(element, "tabIndex") ?? -1) >= 0)
        || element.hasAttribute("tabindex")
        || (readProperty<boolean>(element, "isContentEditable") === true);
}

function closestComposed(element: Element, predicate: (element: Element) => boolean, skipParents: boolean = false): Element | null {
    let currentElement: Element | null = element;

    while(currentElement) {
        if(predicate(currentElement)) return currentElement;

        currentElement = skipParents ? null : getParentElement(currentElement);
    }

    return null;
}

export function getGeometryTarget(element: Element): Element {
    if(!OPTION_TAG_NAMES.includes(element.tagName)) return element;

    const select: HTMLSelectElement | null = element.closest("select");

    if(!select) return element;

    if(select.multiple || select.size > 1) return element;

    return select;
}

let cachedHasModalDialog: boolean | null = null;


/**
 * Whether an element is occluded (on its geometry target), scrolled into view as permitted.
 */
export function isOccluded(element: Element, scrollPolicy: ScrollIntoViewPolicy): boolean {
    const geometryTarget: Element = getGeometryTarget(element);
    const rect: DOMRect = geometryTarget.getBoundingClientRect();
    const occlusionSamples: number = Math.max(
        MIN_OCCLUSION_SAMPLES,
        Math.min(MAX_OCCLUSION_SAMPLES, Math.round((rect.width * rect.height) / 4000))
    );

    return isElementOccluded(geometryTarget, occlusionSamples, scrollPolicy);
}

function containsModalDialog(root: Document | ShadowRoot): boolean {
    if(root.querySelector("dialog:modal")) return true;

    for(const element of root.querySelectorAll("*")) {
        if(element.shadowRoot && containsModalDialog(element.shadowRoot)) return true;
    }

    return false;
}

export function hasModalDialog(): boolean {
    try {
        return containsModalDialog(document);
    } catch {
        return false;
    }
}

/**
 * Reuse a known modal presence for checks within the callback (DOM must not change meanwhile).
 */
export function withModalDialogPresence<T>(hasModal: boolean, callback: () => T): T {
    cachedHasModalDialog = hasModal;

    try {
        return callback();
    } finally {
        cachedHasModalDialog = null;
    }
}

function isBlockedByModal(element: Element): boolean {
    if(!(cachedHasModalDialog ?? hasModalDialog())) return false;

    const hasModalAncestor: Element | null = closestComposed(element, element => {
        return (element.tagName.toUpperCase() === "DIALOG") && element.matches(":modal");
    });

    return !hasModalAncestor;
}


export function checkInteractivity(
    element: Element,
    checks: Partial<InteractivityChecks> = {},
    options: Partial<InteractivityOptions> = {}
): InteractivityResult {
    if(element?.nodeType !== 1) {
        return {
            isInteractive: false,
            reason: "notElement"
        };
    }

    checks = {
        ...DEFAULT_INTERACTIVITY_CHECKS,
        ...(checks ?? {})
    };
    options = {
        ...DEFAULT_INTERACTIVITY_OPTIONS,
        ...(options ?? {})
    };

    // Checks are in ascending order of computational cost!

    if(checks.disconnected) {
        if(readProperty<boolean>(element, "isConnected") !== true) {
            return {
                isInteractive: false,
                reason: "disconnected"
            };
        }
    }

    if(checks.modalBlocked) {
        if(isBlockedByModal(element)) {
            return {
                isInteractive: false,
                reason: "modalBlocked"
            };
        }
    }

    if(checks.inert || checks.hidden) {
        let currentElement: Element | null = element;
 
        while(currentElement) {
            if(!(currentElement instanceof HTMLElement)) {
                currentElement = options.skipParentChecks ? null : getParentElement(currentElement);

                continue;
            }

            if(
                checks.hidden
                && readProperty<boolean>(currentElement, "hidden") === true
            ) {
                const style: CSSStyleDeclaration = getComputedStyle(currentElement);

                if(style.display === "none") {
                    return {
                        isInteractive: false,
                        reason: "hidden"
                    };
                };
            }

            if(
                checks.inert
                && readProperty<boolean>(currentElement, "inert") === true
            ) {
                return {
                    isInteractive: false,
                    reason: "inert"
                };
            }
 
            currentElement = options.skipParentChecks ? null : getParentElement(currentElement);
        }
    }

    if(checks.disabled) {
        if(element.matches(":disabled")) {
            return {
                isInteractive: false,
                reason: "disabled"
            };
        }
 
        if(closestComposed(element, el => el.getAttribute("aria-disabled") === "true", !isFocusable(element))) {
            return {
                isInteractive: false,
                reason: "disabled"
            };
        }
    }

    if(checks.ariaHidden) {
        if(closestComposed(element, el => el.getAttribute("aria-hidden") === "true", options.skipParentChecks)) {
            return {
                isInteractive: false,
                reason: "ariaHidden"
            };
        }
    }

    const style: CSSStyleDeclaration = getComputedStyle(element);

    if(checks.invisible || checks.unclickable || checks.unrendered) {
        if(checks.unclickable) {
            if(style.pointerEvents === "none") {
                return {
                    isInteractive: false,
                    reason: "unclickable"
                };
            }
        }

        if(checks.invisible) {
            if(VISIBILITY_STYLE_OFF_VALUES.includes(style.visibility)) {
                return {
                    isInteractive: false,
                    reason: "invisible"
                };
            }
        }

        if(checks.unrendered) {
            let currentElement: Element | null = element;

            while(currentElement) {
                const style: CSSStyleDeclaration = getComputedStyle(currentElement);
                const parentElement: Element | null = getParentElement(currentElement);

                if(
                    (style.display === "none")
                    || (parseFloat(style.opacity) === 0)
                    || (style.contentVisibility === "hidden")
                    || isUnrenderedByParent(currentElement, parentElement) // depends on parent: checked despite skipParentChecks
                ) {
                    return {
                        isInteractive: false,
                        reason: "unrendered"
                    };
                }

                currentElement = options.skipParentChecks ? null : parentElement;
            }
        }
    }

    if(
        checks.collapsed
        || checks.clipped
        || checks.offScrolled
        || checks.offViewport
        || checks.occluded
    ) {
        const geometryTarget: Element = getGeometryTarget(element);
        const geometryStyle: CSSStyleDeclaration = (geometryTarget === element)
            ? style
            : getComputedStyle(geometryTarget);
        const rect: DOMRect = geometryTarget.getBoundingClientRect();

        if(
            checks.collapsed
            && (rect.width <= 0 || rect.height <= 0)
            && (
                (geometryStyle.overflow !== "visible")
                || [ ...geometryTarget.childNodes ]
                    .every(node => (node.nodeType === Node.TEXT_NODE) && !(node as Text).textContent.trim().length)
            )
        ) {
            return {
                isInteractive: false,
                reason: "collapsed"
            };
        }

        if(checks.clipped || checks.offScrolled) {
            let currentElement: Element | null = getParentElement(geometryTarget);

            let needsContainingBlock: boolean = (geometryStyle.position === "absolute");
            let isScrolledOut: boolean = false;

            let effectiveTop: number = rect.top;
            let effectiveBottom: number = rect.bottom;
            let effectiveLeft: number = rect.left;
            let effectiveRight: number = rect.right;

            let escapesAncestorClip: boolean = (geometryStyle.position === "fixed");

            if(!escapesAncestorClip) {
                try {
                    escapesAncestorClip = geometryTarget.matches(":modal, :popover-open, :fullscreen");
                } catch {}
            }

            if(!escapesAncestorClip) {
                while(currentElement) {
                    const style: CSSStyleDeclaration = getComputedStyle(currentElement);
                    const position: string = style.position;
                    const isContainingBlock: boolean = CONTAINER_STYLE_POSITION_VALUES.includes(position);

                    if(needsContainingBlock && !isContainingBlock) {
                        currentElement = getParentElement(currentElement);

                        continue;
                    }

                    needsContainingBlock = false;

                    const clipsX: boolean = OVERFLOW_STYLE_CLIP_OFF_VALUES.includes(style.overflowX);
                    const clipsY: boolean = OVERFLOW_STYLE_CLIP_OFF_VALUES.includes(style.overflowY);
                    const scrollsX: boolean = OVERFLOW_STYLE_SCROLL_OFF_VALUES.includes(style.overflowX);
                    const scrollsY: boolean = OVERFLOW_STYLE_SCROLL_OFF_VALUES.includes(style.overflowY);

                    if(clipsX || clipsY || scrollsX || scrollsY) {
                        const ancestorRect: DOMRect = currentElement.getBoundingClientRect();

                        const boxTop: number = ancestorRect.top + currentElement.clientTop;
                        const boxBottom: number = boxTop + currentElement.clientHeight;
                        const boxLeft: number = ancestorRect.left + currentElement.clientLeft;
                        const boxRight: number = boxLeft + currentElement.clientWidth;

                        if(
                            checks.clipped
                            && (
                                (clipsX && (effectiveLeft >= boxRight || effectiveRight <= boxLeft))
                                || (clipsY && (effectiveTop >= boxBottom || effectiveBottom <= boxTop))
                            )
                        ) {
                            return {
                                isInteractive: false,
                                reason: "clipped"
                            };
                        }

                        if(scrollsX || scrollsY) {
                            const localTop: number = effectiveTop - boxTop + currentElement.scrollTop;
                            const localBottom: number = effectiveBottom - boxTop + currentElement.scrollTop;
                            const localLeft: number = effectiveLeft - boxLeft + currentElement.scrollLeft;
                            const localRight: number = effectiveRight - boxLeft + currentElement.scrollLeft;

                            if(checks.clipped) {
                                if(
                                    (scrollsY && (localBottom <= 0 || localTop >= currentElement.scrollHeight))
                                    || (scrollsX && (localRight <= 0 || localLeft >= currentElement.scrollWidth))
                                ) {
                                    return {
                                        isInteractive: false,
                                        reason: "clipped"
                                    };
                                }
                            }

                            if(
                                (scrollsX && (effectiveLeft >= boxRight || effectiveRight <= boxLeft))
                                || (scrollsY && (effectiveTop >= boxBottom || effectiveBottom <= boxTop))
                            ) {
                                isScrolledOut = true;

                                effectiveTop = boxTop;
                                effectiveBottom = boxBottom;
                                effectiveLeft = boxLeft;
                                effectiveRight = boxRight;
                            }
                        }
                    }

                    let isViewportClipped: boolean = (position === "fixed");

                    if(!isViewportClipped) {
                        try {
                            isViewportClipped = currentElement.matches(":modal, :popover-open, :fullscreen");
                        } catch {}
                    }

                    if(isViewportClipped) break;

                    if(position === "absolute") {
                        needsContainingBlock = true;
                    }

                    currentElement = getParentElement(currentElement);
                }
            }

            if(checks.clipped) {
                if(geometryStyle.position === "fixed") {
                    const viewportWidth: number = window.innerWidth || document.documentElement.clientWidth;
                    const viewportHeight: number = window.innerHeight || document.documentElement.clientHeight;

                    if(
                        (effectiveTop >= viewportHeight)
                        || (effectiveBottom <= 0)
                        || (effectiveLeft >= viewportWidth)
                        || (effectiveRight <= 0)
                    ) {
                        return {
                            isInteractive: false,
                            reason: "clipped"
                        };
                    }
                } else {
                    const scrollWidth: number = Math.max(document.documentElement.scrollWidth, document.documentElement.clientWidth);
                    const scrollHeight: number = Math.max(document.documentElement.scrollHeight, document.documentElement.clientHeight);

                    const top: number = effectiveTop + window.scrollY;
                    const bottom: number = effectiveBottom + window.scrollY;
                    const left: number = effectiveLeft + window.scrollX;
                    const right: number = effectiveRight + window.scrollX;

                    if(
                        (top >= scrollHeight)
                        || (bottom <= 0)
                        || (left >= scrollWidth)
                        || (right <= 0)
                    ) {
                        return {
                            isInteractive: false,
                            reason: "clipped"
                        };
                    }
                }
            }

            if(checks.offScrolled && isScrolledOut) {
                return {
                    isInteractive: false,
                    reason: "offScrolled"
                };
            }
        }

        if(checks.offViewport) {
            const viewportWidth: number = window.innerWidth || document.documentElement.clientWidth;
            const viewportHeight: number = window.innerHeight || document.documentElement.clientHeight;

            if(
                (rect.top >= viewportHeight)
                || (rect.bottom <= 0)
                || (rect.left >= viewportWidth)
                || (rect.right <= 0)
            ) {
                return {
                    isInteractive: false,
                    reason: "offViewport"
                };
            }
        }

        if(checks.occluded) {
            // Passed position checks guarantee a part in view: no scrolling needed
            const scrollPolicy: ScrollIntoViewPolicy = {
                containers: !checks.offScrolled,
                viewport: !checks.offViewport
            };

            if(isOccluded(element, scrollPolicy)) {
                return {
                    isInteractive: false,
                    reason: "occluded"
                };
            }
        }
    }

    return {
        isInteractive: true
    };
}