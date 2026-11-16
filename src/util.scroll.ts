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
    type OverflowChain,
    readProperty,
    registry
} from "./util.dom.js";


const nativeScrollTo: (this: Element, options: ScrollToOptions) => void = Element.prototype.scrollTo;
const nativeScrollIntoView: (this: Element, options: ScrollIntoViewOptions) => void = Element.prototype.scrollIntoView;

const SCROLL_EVENT_TYPES: string[] = [ "scroll", "scrollend" ];
// Frames for which a temporarily scrolled target is remembered: its events are dispatched on the next frame
const TEMPORARY_SCROLL_FRAMES: number = 2;
// Scroll distance below which a different scroll position cannot change what is hit
const NEGLIGIBLE_SCROLL_DISTANCE: number = 2;
// Time after a scroll event within which a scroll that has not ended yet is taken for ongoing
const ONGOING_SCROLL_TIMEOUT: number = 250;
const SUPPORTS_SCROLLEND: boolean = "onscrollend" in globalThis;

interface ScrollState {
    // Scroll positions as last made known to the page through a scroll event (document for the window)
    announcedPositions: WeakMap<EventTarget, [ number, number ]>;
    // Temporarily scrolled targets with the frames left to remember them
    temporaryTargets: Map<EventTarget, number>;
    // Targets whose scroll event passed, and whose scrollend event must hence pass too
    owedScrollEnds: WeakSet<EventTarget>;
    // Times at which a scroll event last passed
    scrollTimes: WeakMap<EventTarget, number>;
    // Windows and shadow roots made sure to be listened on within the current frame
    observedRoots: WeakSet<EventTarget>;
    // Listener of the instance that came first: registering it again has no effect
    handleScrollEvent: (event: Event) => void;
    isCleanupScheduled: boolean;
}

const state: ScrollState = (registry.scroll ??= {
    announcedPositions: new WeakMap(),
    temporaryTargets: new Map(),
    owedScrollEnds: new WeakSet(),
    scrollTimes: new WeakMap(),
    observedRoots: new WeakSet(),
    handleScrollEvent,
    isCleanupScheduled: false
}) as ScrollState;

// Scroll targets with the callback restoring their position before the first deferred scroll
let deferredScrollRestoreCbs: Map<EventTarget, () => void> | null = null;


export interface ScrollIntoViewPolicy {
    containers: boolean;
    viewport: boolean;
}

export interface ScrollIntoViewOutcome {
    // Not scrolled as far as needed, to not disturb a genuine scroll that is ongoing
    isIncomplete: boolean;
}


function isDocument(target: EventTarget): target is Document {
    return readProperty<number>(target as Node, "nodeType") === Node.DOCUMENT_NODE;
}

function readScrollPosition(target: EventTarget): [ number, number ] {
    if(isDocument(target)) {
        const view: Window | null | undefined = readProperty<Window | null>(target, "defaultView");

        return view ? [ view.scrollX, view.scrollY ] : [ 0, 0 ];
    }

    return [
        readProperty<number>(target as Element, "scrollLeft") as number,
        readProperty<number>(target as Element, "scrollTop") as number
    ];
}

function getScrollEventTarget(element: Element): EventTarget {
    const ownerDocument: Document = getOwnerDocument(element);

    return (element === readProperty<Element | null>(ownerDocument, "scrollingElement"))
        ? ownerDocument
        : element;
}

/**
 * Stop scroll events that tell the page nothing new: those of temporarily scrolled targets which are back at
 * the position the page last learned of. Events of genuine scrolling pass, also if it preceded the temporary
 * scrolling within the same frame (the browser dispatches a single event for both on the next frame).
 */
function handleScrollEvent(event: Event): void {
    const target: EventTarget | null = event.target;

    if(!event.isTrusted || !target) return;

    if(event.type === "scrollend") {
        if(state.owedScrollEnds.has(target)) {
            state.owedScrollEnds.delete(target);
        } else if(state.temporaryTargets.has(target)) {
            event.stopImmediatePropagation();
        }

        return;
    }

    const position: [ number, number ] = readScrollPosition(target);
    // Never announced: presumably never scrolled
    const announcedPosition: [ number, number ] = state.announcedPositions.get(target) ?? [ 0, 0 ];

    state.announcedPositions.set(target, position);

    if(
        state.temporaryTargets.has(target)
        && (position[0] === announcedPosition[0])
        && (position[1] === announcedPosition[1])
    ) {
        event.stopImmediatePropagation();

        return;
    }

    state.owedScrollEnds.add(target);
    state.scrollTimes.set(target, performance.now());
}

/**
 * Whether a target is being scrolled genuinely (smoothly, or by the user): scroll events passed lately, and
 * the scroll has not ended. Scrolling it temporarily would abort that scroll for good.
 */
function isScrolling(target: EventTarget): boolean {
    return SUPPORTS_SCROLLEND
        && state.owedScrollEnds.has(target)
        && ((performance.now() - (state.scrollTimes.get(target) ?? -Infinity)) < ONGOING_SCROLL_TIMEOUT);
}

function scheduleCleanup(): void {
    if(state.isCleanupScheduled) return;

    state.isCleanupScheduled = true;

    requestAnimationFrame(() => {
        state.isCleanupScheduled = false;
        state.observedRoots = new WeakSet();

        for(const [ target, frames ] of [ ...state.temporaryTargets ]) {
            if(frames > 1) {
                state.temporaryTargets.set(target, frames - 1);
            } else {
                state.temporaryTargets.delete(target);
            }
        }

        if(state.temporaryTargets.size) {
            scheduleCleanup();
        }
    });
}

/**
 * Remember a target that is about to be scrolled temporarily, to keep the resulting events from the page.
 */
function trackTemporaryScroll(target: EventTarget): void {
    if(state.temporaryTargets.get(target) === TEMPORARY_SCROLL_FRAMES) return;

    let root: EventTarget | null | undefined;

    if(isDocument(target)) {
        root = readProperty<Window | null>(target, "defaultView");
    } else {
        // Scroll events do not leave shadow trees
        const rootNode: Node = callMethod<Node>(target as Element, "getRootNode");

        root = (rootNode.nodeType === Node.DOCUMENT_FRAGMENT_NODE)
            ? rootNode
            : readProperty<Window | null>(getOwnerDocument(target as Element), "defaultView");
    }

    // Once per frame: pages may have dropped the listener meanwhile (e.g., by document.open())
    if(root && !state.observedRoots.has(root)) {
        state.observedRoots.add(root);

        observeScrollEvents(root);
    }

    state.temporaryTargets.set(target, TEMPORARY_SCROLL_FRAMES);

    scheduleCleanup();
}

function createScrollRestoreCb(target: Element | Document, left: number, top: number): () => void {
    const restoreCb: () => void = isDocument(target)
        ? () => scrollWindowTo(left, top, target)
        : () => nativeScrollTo.call(target, { left, top, behavior: "instant" });

    if(!deferredScrollRestoreCbs) return restoreCb;

    if(!deferredScrollRestoreCbs.has(target)) {
        deferredScrollRestoreCbs.set(target, restoreCb);
    }

    return () => {};
}

/**
 * Scroll containers and documents that natively scrolling an element into view may scroll, across same-origin
 * frames. Null if frames out of reach would be scrolled (and could not be restored).
 */
function collectScrollTargets(element: Element): (Element | Document)[] | null {
    // The same for whatever shares the parent
    return memoize("scrollTargets", getParentElement(element) ?? getOwnerDocument(element), () => resolveScrollTargets(element));
}

function resolveScrollTargets(element: Element): (Element | Document)[] | null {
    const targets: (Element | Document)[] = [];

    for(let current: Element | null = element; current;) {
        const ownerDocument: Document = getOwnerDocument(current);
        const scrollingElement: Element = getScrollingElement(ownerDocument);

        for(let ancestor: Element | null = getParentElement(current); ancestor; ancestor = getParentElement(ancestor)) {
            if(ancestor === scrollingElement) continue;

            if(
                ((readProperty<number>(ancestor, "scrollWidth") as number) > (readProperty<number>(ancestor, "clientWidth") as number))
                || ((readProperty<number>(ancestor, "scrollHeight") as number) > (readProperty<number>(ancestor, "clientHeight") as number))
            ) {
                targets.push(ancestor);
            }
        }

        targets.push(ownerDocument);

        const view: Window | null | undefined = readProperty<Window | null>(ownerDocument, "defaultView");

        if(!view) break;

        let frameElement: Element | null = null;

        try {
            frameElement = view.frameElement;
        } catch { /* cross-origin */ }

        if(!frameElement && (view.parent !== view)) return null;

        current = frameElement;
    }

    return targets;
}


export function computeScrollDelta(near: number, far: number, viewport: number, isCentered: boolean = false): number {
    if(!isCentered && near >= 0 && far <= viewport) return 0;

    // Centered: scrollport edges are commonly covered by sticky or fixed overlays
    const delta: number = (near + far - viewport) / 2;

    return (Math.abs(delta) < 1) ? 0 : delta;
}

/**
 * Listen for scroll events on a window (or shadow root), to learn the scroll positions the page knows of.
 * Done on demand, yet doing it early (before page scripts run) has the listener precede those of the page.
 */
export function observeScrollEvents(root: EventTarget = window): void {
    // No effect if listening already
    for(const type of SCROLL_EVENT_TYPES) {
        root.addEventListener(type, state.handleScrollEvent, { capture: true, passive: true });
    }
}

/**
 * Minimum scroll position of a scroll container, negative on reversed axes (e.g., RTL or column-reverse).
 * Null if it cannot be told without disturbing a genuine scroll that is ongoing.
 */
export function getMinScrollPosition(element: Element): [ number, number ] | null {
    return memoize("minScrollPosition", element, () => {
        const read = (property: string): number => readProperty<number>(element, property) as number;

        const previousLeft: number = read("scrollLeft");
        const previousTop: number = read("scrollTop");
        const rangeX: number = read("scrollWidth") - read("clientWidth");
        const rangeY: number = read("scrollHeight") - read("clientHeight");

        let isReversedX: boolean = (previousLeft < 0);
        let isReversedY: boolean = (previousTop < 0);

        // Scroll position 0 is ambiguous: probe for negative positions
        if(((previousLeft === 0) && (rangeX > 0)) || ((previousTop === 0) && (rangeY > 0))) {
            const target: EventTarget = getScrollEventTarget(element);

            if(isScrolling(target)) return null;

            trackTemporaryScroll(target);

            nativeScrollTo.call(element, { left: -rangeX, top: -rangeY, behavior: "instant" });

            isReversedX = isReversedX || (read("scrollLeft") < 0);
            isReversedY = isReversedY || (read("scrollTop") < 0);

            nativeScrollTo.call(element, { left: previousLeft, top: previousTop, behavior: "instant" });
        }

        return [ isReversedX ? -rangeX : 0, isReversedY ? -rangeY : 0 ] as [ number, number ];
    });
}

/**
 * Restore temporary scroll positions only once the callback returns, so that subsequent elements reuse them.
 */
export function withDeferredScrollRestore<T>(callback: () => T): T {
    if(deferredScrollRestoreCbs) return callback();

    const restoreCbs: Map<EventTarget, () => void> = new Map();

    deferredScrollRestoreCbs = restoreCbs;

    try {
        return callback();
    } finally {
        deferredScrollRestoreCbs = null;

        for(const restoreCb of [ ...restoreCbs.values() ].reverse()) {
            restoreCb();
        }
    }
}

/**
 * Scroll the window without smooth scrolling. Resulting scroll events are kept from the page if the window is
 * scrolled back before the next frame.
 */
export function scrollWindowTo(left: number, top: number, targetDocument: Document = document): void {
    trackTemporaryScroll(targetDocument);

    nativeScrollTo.call(getScrollingElement(targetDocument), {
        top,
        left,
        behavior: "instant"
    });
}

/**
 * Scroll an element into view by its geometry. Returns the callbacks restoring the positions actually changed.
 */
export function scrollIntoViewSynchronously(
    element: Element,
    policy: ScrollIntoViewPolicy = { containers: true, viewport: true },
    isCentered: boolean = false,
    outcome?: ScrollIntoViewOutcome
): (() => void)[] {
    const restoreCbs: (() => void)[] = [];
    const elementStyle: CSSStyleDeclaration = getComputedStyle(element);

    // Scrolls with neither containers nor the viewport
    if(isFixedToViewport(element, elementStyle)) return restoreCbs;

    // Only scroll containers along the containing block chain move the element
    const chain: OverflowChain | null = (policy.containers && !isInTopLayer(element))
        ? getOverflowChain(element, elementStyle)
        : null;

    for(const container of (chain?.containers ?? [])) {
        if(!container.isScrollableX && !container.isScrollableY) continue;

        const currentElement: Element = container.element;
        const previousLeft: number = readProperty<number>(currentElement, "scrollLeft") as number;
        const previousTop: number = readProperty<number>(currentElement, "scrollTop") as number;
        const ancestorRect: DOMRect = getRect(currentElement);
        const elementRect: DOMRect = getSurfaceRect(element, elementStyle);
        // Scroll positions are in layout units, rects as drawn (scaled or zoomed)
        const [ scaleX, scaleY ]: [ number, number ] = getAxisScale(container, ancestorRect);
        const left: number = ancestorRect.left + container.clientLeft * scaleX;
        const top: number = ancestorRect.top + container.clientTop * scaleY;

        const deltaX: number = container.isScrollableX
            ? computeScrollDelta(elementRect.left - left, elementRect.right - left, container.clientWidth * scaleX, isCentered) / scaleX
            : 0;
        const deltaY: number = container.isScrollableY
            ? computeScrollDelta(elementRect.top - top, elementRect.bottom - top, container.clientHeight * scaleY, isCentered) / scaleY
            : 0;

        if((deltaX === 0) && (deltaY === 0)) continue;

        if(isScrolling(currentElement)) {
            if(outcome) {
                outcome.isIncomplete = true;
            }

            continue;
        }

        trackTemporaryScroll(currentElement);

        nativeScrollTo.call(currentElement, {
            left: previousLeft + deltaX,
            top: previousTop + deltaY,
            behavior: "instant"
        });

        if(
            (readProperty<number>(currentElement, "scrollLeft") !== previousLeft)
            || (readProperty<number>(currentElement, "scrollTop") !== previousTop)
        ) {
            restoreCbs.push(createScrollRestoreCb(currentElement, previousLeft, previousTop));
        }
    }

    if(!policy.viewport || chain?.isViewportFixed) return restoreCbs;

    const ownerDocument: Document = getOwnerDocument(element);
    const view: Window | null | undefined = readProperty<Window | null>(ownerDocument, "defaultView");
    const viewportSize: [ number, number ] = getViewportSize(ownerDocument);
    const elementRect: DOMRect = getSurfaceRect(element, elementStyle);

    const deltaX: number = computeScrollDelta(elementRect.left, elementRect.right, viewportSize[0], isCentered);
    const deltaY: number = computeScrollDelta(elementRect.top, elementRect.bottom, viewportSize[1], isCentered);

    if(view && ((deltaX !== 0) || (deltaY !== 0)) && isScrolling(ownerDocument)) {
        if(outcome) {
            outcome.isIncomplete = true;
        }
    } else if(view && ((deltaX !== 0) || (deltaY !== 0))) {
        const previousX: number = view.scrollX;
        const previousY: number = view.scrollY;

        scrollWindowTo(previousX + deltaX, previousY + deltaY, ownerDocument);

        if((view.scrollX !== previousX) || (view.scrollY !== previousY)) {
            restoreCbs.push(createScrollRestoreCb(ownerDocument, previousX, previousY));
        }
    }

    return restoreCbs;
}

/**
 * Have the browser scroll an element into view (centered), which holds wherever geometry does not translate to
 * scroll positions (flipped or rotated scroll containers, scroll snapping and padding, ...).
 * Returns the callbacks restoring the positions changed, or null if the browser arrives at (virtually) the
 * positions already present.
 */
export function scrollIntoViewNatively(element: Element, policy: ScrollIntoViewPolicy): (() => void)[] | null {
    if(!policy.containers) return null;

    const boxTarget: Element | null = getBoxTarget(element);
    const targets: (Element | Document)[] | null = boxTarget ? collectScrollTargets(boxTarget) : null;

    if(!boxTarget || !targets || targets.some(isScrolling)) return null;

    const positions: [ number, number ][] = targets.map(readScrollPosition);

    for(const target of targets) {
        trackTemporaryScroll(target);
    }

    nativeScrollIntoView.call(boxTarget, { block: "center", inline: "center", behavior: "instant" });

    const restoreCbs: (() => void)[] = [];

    let isMoved: boolean = false;

    targets.forEach((target: Element | Document, index: number) => {
        const [ left, top ]: [ number, number ] = positions[index] as [ number, number ];
        const position: [ number, number ] = readScrollPosition(target);

        if((position[0] === left) && (position[1] === top)) return;

        if(isDocument(target) && !policy.viewport) {
            scrollWindowTo(left, top, target);

            return;
        }

        isMoved = isMoved
            || (Math.abs(position[0] - left) > NEGLIGIBLE_SCROLL_DISTANCE)
            || (Math.abs(position[1] - top) > NEGLIGIBLE_SCROLL_DISTANCE);

        restoreCbs.push(createScrollRestoreCb(target, left, top));
    });

    if(isMoved) return restoreCbs;

    for(let index: number = restoreCbs.length - 1; index >= 0; index--) {
        (restoreCbs[index] as () => void)();
    }

    return null;
}
