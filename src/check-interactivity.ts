import { type InteractivityChecks, type InteractivityOptions, type InteractivityResult } from "./types.js";
import {
    type Box,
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
    type OverflowChain,
    readProperty,
    type Scroller
} from "./util.dom.js";
import { isElementOccluded, type Occlusion } from "./util.occlusion.js";
import { getMinScrollPosition, type ScrollIntoViewPolicy } from "./util.scroll.js";


const VISIBILITY_STYLE_OFF_VALUES: string[] = [ "hidden", "collapse" ];
// Not in the flat tree (e.g., fallback contents): no computed style at all
const UNRENDERED_STYLE_DISPLAY_VALUES: string[] = [ "none", "" ];
const PSEUDO_CONTENT_STYLE_OFF_VALUES: string[] = [ "none", "normal" ];
const PSEUDO_ELEMENTS: string[] = [ "::before", "::after" ];
const OPTION_TAG_NAMES: string[] = [ "OPTION", "OPTGROUP" ];
// SVG elements that only hold what is referenced from elsewhere: never rendered where they are (case-sensitive names)
const SVG_RESOURCE_TAG_NAMES: ReadonlySet<string> = new Set([
    "defs", "symbol", "clipPath", "mask", "pattern", "marker", "linearGradient", "radialGradient"
]);
const CLIP_MARGIN_PATTERN: RegExp = /(-?\d*\.?\d+)px/;
const MIN_OCCLUSION_SAMPLES = 16;
const MAX_OCCLUSION_SAMPLES: number = 42;
// Tolerance towards rounded scroll metrics, so that nothing at the very edge of a scroll area is taken for beyond it
const SCROLL_AREA_SLACK: number = 1;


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
    ariaDisabled: false, // semantic only: still operable
    transparent: false, // still hit and operable
};
const DEFAULT_INTERACTIVITY_OPTIONS: InteractivityOptions = {
    skipParentChecks: false
};

interface ModalState {
    // Any open modal dialog
    dialog: Element | null;
    // Outermost modal dialog around what is hit where modal dialogs are: all that is not blocked lies within.
    // Null if not known.
    top: Element | null;
}

// Modal states for checks in immediate succession (reset once the current script yields)
let transientModalStates: Map<Document, ModalState> | null = null;


/**
 * Whether a parent does not render an element although the element itself is rendered:
 * unassigned children of a shadow host, and contents of a closed <details> but its summary.
 */
function isUnrenderedByParent(element: Element, parent: Element | null): boolean {
    if(!parent || (readProperty<Element | null>(element, "parentElement") !== parent)) return false;

    if(getShadowRoot(parent) && !readProperty<HTMLSlotElement | null>(element, "assignedSlot")) {
        return true;
    }

    return (getTagName(parent) === "DETAILS")
        && !(parent as HTMLDetailsElement).open
        && (element !== parent.querySelector(":scope > summary"));
}

function hasPseudoContent(element: Element): boolean {
    return PSEUDO_ELEMENTS
        .some((pseudoElement: string) => !PSEUDO_CONTENT_STYLE_OFF_VALUES.includes(getComputedStyle(element, pseudoElement).content));
}

/**
 * Whether an element renders nothing of its own: only whitespace, comments or unrendered descendants.
 */
function isEmpty(element: Element): boolean {
    if(hasPseudoContent(element)) return false;

    const isBlank: boolean = !getShadowRoot(element)
        && [ ...readProperty<NodeListOf<ChildNode>>(element, "childNodes") as NodeListOf<ChildNode> ]
            .every((node: ChildNode) => (node.nodeType === Node.TEXT_NODE) && !(node as Text).data.trim().length);

    return isBlank || !getContentRect(element);
}

/**
 * Whether a span lies outside a range. A span without extent only does beyond the range, not on its limits.
 */
function isOutside(near: number, far: number, min: number, max: number): boolean {
    return (far > near)
        ? ((far <= min) || (near >= max))
        : ((far < min) || (near > max));
}

/**
 * Whether a rect (relative to the padding box of a scroll container, or to the viewport) lies in overflow that
 * cannot be scrolled to.
 */
function isUnreachable(
    scroller: Scroller,
    rect: Box,
    scrollsX: boolean,
    scrollsY: boolean,
    isViewport: boolean = false
): boolean {
    const scrollLeft: number = readProperty<number>(scroller.element, "scrollLeft") as number;
    const scrollTop: number = readProperty<number>(scroller.element, "scrollTop") as number;

    // Beyond the scrollable area, given the minimum scroll position
    const isBeyond = (minLeft: number, minTop: number): boolean => {
        const offsetLeft: number = scrollLeft - minLeft;
        const offsetTop: number = scrollTop - minTop;

        return (scrollsY && isOutside(rect[1] + offsetTop, rect[3] + offsetTop, -SCROLL_AREA_SLACK, scroller.scrollHeight + SCROLL_AREA_SLACK))
            || (scrollsX && isOutside(rect[0] + offsetLeft, rect[2] + offsetLeft, -SCROLL_AREA_SLACK, scroller.scrollWidth + SCROLL_AREA_SLACK));
    };

    if(!isBeyond(0, 0)) {
        // The area presumed includes overflow on the start side, which cannot be scrolled to on a reversed axis
        if(!isReversible(scroller)) return false;

        const isPastOrigin: boolean = (scrollsX && ((rect[0] + scrollLeft) >= scroller.clientWidth))
            || (scrollsY && ((rect[1] + scrollTop) >= scroller.clientHeight));

        if(!isPastOrigin) return false;
    }

    // Positions on screen do not translate to scroll positions of a container drawn other than laid out
    // (the viewport scrolls in positions on screen)
    if(!isViewport && hasDistortedGeometry(scroller.element)) return false;

    const minScrollPosition: [ number, number ] | null = getMinScrollPosition(scroller.element);

    return !!minScrollPosition && isBeyond(minScrollPosition[0], minScrollPosition[1]);
}

/**
 * Box beyond which a container with overflow: clip does not render.
 */
function getOverflowClipBox(style: CSSStyleDeclaration, rect: DOMRect, paddingBox: Box): Box {
    const value: string = (style as any).overflowClipMargin ?? "";
    const margin: number = Math.max(0, parseFloat(value.match(CLIP_MARGIN_PATTERN)?.[1] ?? "0"));

    // Margin from whichever reference box: within the border box extended alike
    return (margin || value.includes("border-box"))
        ? [ rect.left - margin, rect.top - margin, rect.right + margin, rect.bottom + margin ]
        : paddingBox;
}

function findModalDialog(root: Document | ShadowRoot): Element | null {
    const dialog: Element | null = callMethod<Element | null>(root, "querySelector", MODAL_DIALOG_SELECTOR);

    if(dialog) return dialog;

    for(const element of callMethod<NodeListOf<Element>>(root, "querySelectorAll", "*")) {
        const shadowRoot: ShadowRoot | null = getShadowRoot(element);
        const shadowDialog: Element | null = shadowRoot && findModalDialog(shadowRoot);

        if(shadowDialog) return shadowDialog;
    }

    return null;
}

/**
 * A modal dialog blocks all but itself, and so does a modal dialog opened above it. Only the topmost and its
 * contents can thus be hit: where any modal dialog is, the hit reveals it.
 */
function resolveTopModalDialog(targetDocument: Document, dialog: Element): Element | null {
    const rect: DOMRect = getRect(dialog);
    const viewportSize: [ number, number ] = getViewportSize(targetDocument);
    const left: number = Math.max(0, rect.left);
    const top: number = Math.max(0, rect.top);
    const right: number = Math.min(viewportSize[0], rect.right);
    const bottom: number = Math.min(viewportSize[1], rect.bottom);

    if(((right - left) < 1) || ((bottom - top) < 1)) return null;

    const x: number = (left + right) / 2;
    const y: number = (top + bottom) / 2;

    let hitElement: Element | null = callMethod<Element | null>(targetDocument, "elementFromPoint", x, y);

    // Into shadow trees, to which the hit is retargeted
    for(let shadowRoot: ShadowRoot | null = hitElement && getShadowRoot(hitElement); shadowRoot;) {
        const shadowHitElement: Element | null = shadowRoot.elementFromPoint(x, y);

        if(!shadowHitElement || (shadowHitElement === hitElement)) break;

        hitElement = shadowHitElement;
        shadowRoot = getShadowRoot(hitElement);
    }

    let topDialog: Element | null = null;

    for(let current: Element | null = hitElement; current; current = getParentElement(current)) {
        if(isModalDialog(current)) {
            topDialog = current;
        }
    }

    return topDialog;
}

function isModalStateCurrent(state: ModalState): boolean {
    return [ state.dialog, state.top ]
        .every((dialog: Element | null) => !dialog || ((readProperty<boolean>(dialog, "isConnected") === true) && isModalDialog(dialog)));
}

function getModalState(targetDocument: Document): ModalState {
    return memoize("modalState", targetDocument, () => {
        let state: ModalState | undefined = transientModalStates?.get(targetDocument);

        if(state && isModalStateCurrent(state)) return state;

        let dialog: Element | null = null;

        try {
            dialog = MODAL_DIALOG_SELECTOR ? findModalDialog(targetDocument) : null;
        } catch { /* not supported */ }

        state = {
            dialog,
            top: dialog && resolveTopModalDialog(targetDocument, dialog)
        };

        if(!transientModalStates) {
            transientModalStates = new Map();

            queueMicrotask(() => {
                transientModalStates = null;
            });
        }

        transientModalStates.set(targetDocument, state);

        return state;
    });
}

function isBlockedByModal(element: Element): boolean {
    const state: ModalState = getModalState(getOwnerDocument(element));

    if(!state.dialog) return false;

    if(!state.top) return !closestComposed(element, isModalDialog);

    // Within the top dialog or not: alike for whatever is passed on the way up
    const cache: Map<unknown, unknown> | null = getSessionCache("withinTopModal");
    const visited: Element[] = [];

    let isWithin: boolean = false;

    for(let current: Element | null = element; current; current = getParentElement(current)) {
        const known: boolean | undefined = cache?.get(current) as boolean | undefined;

        if(known !== undefined) {
            isWithin = known;

            break;
        }

        if(current === state.top) {
            isWithin = true;

            break;
        }

        visited.push(current);
    }

    if(cache) {
        for(const current of visited) {
            cache.set(current, isWithin);
        }
    }

    return !isWithin;
}


export function getGeometryTarget(element: Element): Element {
    if(!OPTION_TAG_NAMES.includes(getTagName(element))) return element;

    const select: HTMLSelectElement | null = element.closest("select");

    if(!select) return element;

    if(select.multiple || select.size > 1) return element;

    return select;
}

/**
 * Whether an element is occluded (on its geometry target), scrolled into view as permitted.
 */
export function isOccluded(element: Element, scrollPolicy: ScrollIntoViewPolicy, passThroughControl: Element | null = null): Occlusion {
    const geometryTarget: Element = getGeometryTarget(element);
    const rect: DOMRect = getSurfaceRect(geometryTarget);
    const occlusionSamples: number = Math.max(
        MIN_OCCLUSION_SAMPLES,
        Math.min(MAX_OCCLUSION_SAMPLES, Math.round((rect.width * rect.height) / 4000))
    );

    return isElementOccluded(geometryTarget, occlusionSamples, scrollPolicy, passThroughControl);
}

export function hasModalDialog(targetDocument: Document = document): boolean {
    return !!getModalState(targetDocument).dialog;
}

/**
 * Whether an element is a disabled control, which disables its contents along with it. A disabled fieldset is no
 * control itself: the controls it disables match on their own, its legend and whatever is not a control in it
 * (e.g., links) remain operable.
 */
function isDisabled(element: Element): boolean {
    return (getTagName(element).toUpperCase() !== "FIELDSET") && matches(element, ":disabled");
}


export function checkInteractivity(
    element: Element,
    checks: Partial<InteractivityChecks> = {},
    options: Partial<InteractivityOptions> = {}
): InteractivityResult {
    if(!element || (typeof element !== "object") || (readProperty<number>(element, "nodeType") !== 1)) {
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

    // Image map areas render through their image
    const renderTarget: Element = (getTagName(element) === "AREA") ? (getMapImage(element) ?? element) : element;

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
        let checksInert: boolean = !!checks.inert;

        while(currentElement && (checks.hidden || checksInert)) {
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

            if(checksInert && (readProperty<boolean>(currentElement, "inert") === true)) {
                return {
                    isInteractive: false,
                    reason: "inert"
                };
            }

            if(options.skipParentChecks) break;

            // A modal dialog escapes the inertness of its ancestors
            checksInert = checksInert && !isModalDialog(currentElement);
            currentElement = getParentElement(currentElement);
        }
    }

    if(checks.disabled) {
        const disabledElement: Element | null = options.skipParentChecks
            ? (isDisabled(element) ? element : null)
            : closestComposed(element, isDisabled);

        if(disabledElement) {
            return {
                isInteractive: false,
                reason: "disabled"
            };
        }
    }

    if(checks.ariaDisabled) {
        const isElementFocusable: boolean = isFocusable(element);

        // Applies to the element, to focusable descendants, and to whatever a disabled widget (focusable itself) contains
        const disabledElement: Element | null = closestComposed(element, (current: Element) => {
            return (getAttribute(current, "aria-disabled") === "true")
                && ((current === element) || isElementFocusable || isFocusable(current));
        });

        if(disabledElement) {
            return {
                isInteractive: false,
                reason: "ariaDisabled"
            };
        }
    }

    if(checks.ariaHidden) {
        const hiddenElement: Element | null = options.skipParentChecks
            ? ((getAttribute(element, "aria-hidden") === "true") ? element : null)
            : closestComposed(element, (current: Element) => getAttribute(current, "aria-hidden") === "true");

        if(hiddenElement) {
            return {
                isInteractive: false,
                reason: "ariaHidden"
            };
        }
    }

    const style: CSSStyleDeclaration = getComputedStyle(element);

    // Control that an element is part of, which is no pointer target itself: to be hit tested
    let passThroughControl: Element | null = null;

    if(checks.invisible || checks.unclickable || checks.unrendered || checks.transparent) {
        if(checks.unclickable) {
            if(style.pointerEvents === "none") {
                // Pointer events pass through to what lies beneath. As part of an ancestor that a click activates
                // (e.g., the label within a button), the element is as operable as that ancestor.
                const receiver: Element | null = closestComposed(getParentElement(element), (ancestor: Element) => {
                    return getComputedStyle(ancestor).pointerEvents !== "none";
                });

                passThroughControl = getEnclosingControl(receiver);

                if(!passThroughControl) {
                    return {
                        isInteractive: false,
                        reason: "unclickable",
                        // A control that cannot be operated is no content
                        isContent: !VISIBILITY_STYLE_OFF_VALUES.includes(style.visibility) && !isActivatable(element)
                    };
                }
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

        if(checks.unrendered || checks.transparent) {
            const skipParents: boolean = !!options.skipParentChecks && (renderTarget === element);

            let currentElement: Element | null = renderTarget;
            let currentStyle: CSSStyleDeclaration = (renderTarget === element) ? style : getComputedStyle(renderTarget);
            let checksOpacity: boolean = !!checks.transparent;

            while(currentElement && (checks.unrendered || checksOpacity)) {
                const parentElement: Element | null = getParentElement(currentElement);
                const parentStyle: CSSStyleDeclaration | null = (parentElement && (checks.unrendered || !skipParents))
                    ? getComputedStyle(parentElement)
                    : null;

                if(
                    checks.unrendered
                    && (
                        UNRENDERED_STYLE_DISPLAY_VALUES.includes(currentStyle.display)
                        || SVG_RESOURCE_TAG_NAMES.has(getTagName(currentElement))
                        || (parentStyle?.contentVisibility === "hidden")
                        || isUnrenderedByParent(currentElement, parentElement) // depends on parent: checked despite skipParentChecks
                    )
                ) {
                    return {
                        isInteractive: false,
                        reason: "unrendered"
                    };
                }

                if(checksOpacity) {
                    if(parseFloat(currentStyle.opacity) === 0) {
                        return {
                            isInteractive: false,
                            reason: "transparent"
                        };
                    }

                    // Top layer renders outside of ancestor opacity
                    checksOpacity = !isInTopLayer(currentElement);
                }

                currentElement = skipParents ? null : parentElement;
                currentStyle = parentStyle as CSSStyleDeclaration;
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
        const ownerDocument: Document = getOwnerDocument(element);
        const geometryTarget: Element = getGeometryTarget(element);
        const geometryStyle: CSSStyleDeclaration = (geometryTarget === element)
            ? style
            : getComputedStyle(geometryTarget);
        const rect: DOMRect = getBoundingRect(geometryTarget, geometryStyle);
        const hasArea: boolean = (rect.width > 0) && (rect.height > 0);

        // Contents skipped by content-visibility are not rendered, though measured once asked for
        const skipsContents: boolean = (geometryStyle.contentVisibility === "hidden");

        if(
            checks.collapsed
            && !hasArea
            && ((geometryStyle.overflow !== "visible") || skipsContents || isEmpty(geometryTarget))
        ) {
            return {
                isInteractive: false,
                reason: "collapsed"
            };
        }

        // Without an area of its own, an element is hit where its contents overflow it
        const surfaceRect: DOMRect = (hasArea || skipsContents) ? rect : getSurfaceRect(geometryTarget, geometryStyle, rect);

        if(checks.clipped || checks.offScrolled) {
            const flowTarget: Element = (renderTarget === element) ? geometryTarget : renderTarget;
            const flowStyle: CSSStyleDeclaration = (flowTarget === geometryTarget) ? geometryStyle : getComputedStyle(flowTarget);
            // Contents that overflow may escape what clips the element itself: left to the hit test
            const checksClipped: boolean = !!checks.clipped && hasArea;

            // Positioned against the viewport: not moved by scrolling the document
            let isViewportFixed: boolean = isFixedToViewport(flowTarget, flowStyle);
            let isScrolledOut: boolean = false;

            let effectiveBox: Box = [ surfaceRect.left, surfaceRect.top, surfaceRect.right, surfaceRect.bottom ];

            const escapesAncestorClip: boolean = isViewportFixed || isInTopLayer(flowTarget);

            if(!escapesAncestorClip) {
                const chain: OverflowChain = getOverflowChain(flowTarget, flowStyle);

                for(const container of chain.containers) {
                    const ancestorRect: DOMRect = getRect(container.element);
                    const box: Box = getPaddingBox(container, ancestorRect);

                    if(checksClipped && (container.clipsX || container.clipsY)) {
                        const clipBox: Box = (container.isClipX || container.isClipY)
                            ? getOverflowClipBox(container.style, ancestorRect, box)
                            : box;

                        if(
                            (container.clipsX && isOutside(effectiveBox[0], effectiveBox[2], clipBox[0], clipBox[2]))
                            || (container.clipsY && isOutside(effectiveBox[1], effectiveBox[3], clipBox[1], clipBox[3]))
                        ) {
                            return {
                                isInteractive: false,
                                reason: "clipped"
                            };
                        }
                    }

                    if(!container.scrollsX && !container.scrollsY) continue;

                    if(
                        checksClipped
                        && isUnreachable(
                            container,
                            [ effectiveBox[0] - box[0], effectiveBox[1] - box[1], effectiveBox[2] - box[0], effectiveBox[3] - box[1] ],
                            container.scrollsX,
                            container.scrollsY
                        )
                    ) {
                        return {
                            isInteractive: false,
                            reason: "clipped"
                        };
                    }

                    if(
                        (container.scrollsX && isOutside(effectiveBox[0], effectiveBox[2], box[0], box[2]))
                        || (container.scrollsY && isOutside(effectiveBox[1], effectiveBox[3], box[1], box[3]))
                    ) {
                        isScrolledOut = true;

                        effectiveBox = box;
                    }
                }

                isViewportFixed = chain.isViewportFixed;
            }

            if(checksClipped) {
                if(isViewportFixed) {
                    const [ viewportWidth, viewportHeight ]: [ number, number ] = getViewportSize(ownerDocument);

                    if(
                        isOutside(effectiveBox[1], effectiveBox[3], 0, viewportHeight)
                        || isOutside(effectiveBox[0], effectiveBox[2], 0, viewportWidth)
                    ) {
                        return {
                            isInteractive: false,
                            reason: "clipped"
                        };
                    }
                } else if(isUnreachable(getViewportScroller(ownerDocument), effectiveBox, true, true, true)) {
                    return {
                        isInteractive: false,
                        reason: "clipped"
                    };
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
            const [ viewportWidth, viewportHeight ]: [ number, number ] = getViewportSize(ownerDocument);

            if(
                isOutside(surfaceRect.top, surfaceRect.bottom, 0, viewportHeight)
                || isOutside(surfaceRect.left, surfaceRect.right, 0, viewportWidth)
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

            const occlusion: Occlusion = isOccluded(element, scrollPolicy, passThroughControl);

            if(occlusion) {
                const isContent: boolean = ((occlusion === "content") || !!passThroughControl) && !isActivatable(element);

                return {
                    isInteractive: false,
                    reason: passThroughControl ? "unclickable" : "occluded",
                    ...(isContent ? { isContent: true } : {})
                };
            }
        }
    }

    return {
        isInteractive: true
    };
}
