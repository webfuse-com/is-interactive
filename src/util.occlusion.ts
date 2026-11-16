import {
    type Box,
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
    scrollIntoViewSynchronously,
    type ScrollIntoViewOutcome,
    type ScrollIntoViewPolicy
} from "./util.scroll.js";


/**
 * What keeps an element from being hit: nothing (false), or something above it. That is "content" if the
 * element still is part of what a user sees and operates there: only its own ancestors are drawn above it,
 * or controls whose hit area extends across it (e.g., a link stretched across a card).
 */
export type Occlusion = false | "content" | "other";

type Hit = 0 | 1 | 2;

const Hit: { ELEMENT: Hit; SURFACE: Hit; OTHER: Hit; } = {
    ELEMENT: 0,
    // Covered by an ancestor, or by a control
    SURFACE: 1,
    OTHER: 2
};

const MIN_BOX_SIZE: number = 1;
// Hit tests for elements that are no pointer target themselves: where they lie is settled at once
const MAX_PASS_THROUGH_SAMPLES: number = 4;
// Relative positions within covered boxes, spot-checked breadth-first
const PROBE_POINTS: [ number, number ][] = [
    [ 0, 0 ], [ 1, 0 ], [ 0, 1 ], [ 1, 1 ],
    [ 0.5, 0 ], [ 0, 0.5 ], [ 1, 0.5 ], [ 0.5, 1 ],
    [ 0.25, 0.25 ], [ 0.75, 0.25 ], [ 0.25, 0.75 ], [ 0.75, 0.75 ]
];


function createBox(left: number, top: number, right: number, bottom: number): Box | null {
    return ((right - left) >= MIN_BOX_SIZE && (bottom - top) >= MIN_BOX_SIZE)
        ? [ left, top, right, bottom ]
        : null;
}

function intersectBoxes(a: Box, b: Box): Box | null {
    return createBox(Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3]));
}

function getBoxArea(box: Box): number {
    return (box[2] - box[0]) * (box[3] - box[1]);
}

/**
 * Remainder of a box after removing a contained cut box.
 */
function subtractBox(box: Box, cut: Box): Box[] {
    return [
        createBox(box[0], box[1], box[2], cut[1]),
        createBox(box[0], cut[3], box[2], box[3]),
        createBox(box[0], cut[1], cut[0], cut[3]),
        createBox(cut[2], cut[1], box[2], cut[3])
    ]
        .filter((box: Box | null): box is Box => !!box);
}

/**
 * Box presumably covered by an occluder hit at a point within a box.
 * Falls back to the quarter of the box around the point if the occluder geometry does not contain the point
 * (e.g., a ::backdrop hit reported as its dialog) or is not meaningful (an ancestor spanning the element).
 */
function getCoveredBox(occluder: Element | null, x: number, y: number, box: Box): Box {
    for(const rect of (occluder ? callMethod<DOMRectList>(occluder, "getClientRects") : [])) {
        if(x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) continue;

        const coveredBox: Box | null = intersectBoxes([ rect.left, rect.top, rect.right, rect.bottom ], box);

        if(coveredBox) return coveredBox;
    }

    const width: number = (box[2] - box[0]) / 4;
    const height: number = (box[3] - box[1]) / 4;

    return intersectBoxes([ x - width, y - height, x + width, y + height ], box)
        ?? box;
}

/**
 * Area of the viewport that the element's scroll containers show (respecting containing blocks).
 */
function getScrollContainerClipBox(element: Element, viewportBox: Box): Box | null {
    const style: CSSStyleDeclaration = getComputedStyle(element);

    let clipBox: Box | null = viewportBox;

    if(isFixedToViewport(element, style) || isInTopLayer(element)) return clipBox;

    for(const container of getOverflowChain(element, style).containers) {
        if(!clipBox) break;

        if(!container.scrollsX && !container.scrollsY) continue;

        const box: Box = getPaddingBox(container, getRect(container.element));

        clipBox = intersectBoxes(clipBox, [
            container.scrollsX ? box[0] : -Infinity,
            container.scrollsY ? box[1] : -Infinity,
            container.scrollsX ? box[2] : Infinity,
            container.scrollsY ? box[3] : Infinity
        ]);
    }

    return clipBox;
}

/**
 * Whether a point within a framed document shows through its frames, as far as it lies in view of their documents.
 * A frame content hit says nothing about overlays of the embedding documents.
 */
function isExposedThroughFrames(targetDocument: Document, x: number, y: number): boolean {
    let view: Window | null | undefined = readProperty<Window | null>(targetDocument, "defaultView");

    while(view) {
        let frame: Element | null = null;

        try {
            frame = view.frameElement;
        } catch { /* cross-origin */ }

        // Positions do not translate across a frame drawn other than laid out
        if(!frame || hasDistortedGeometry(frame)) break;

        const frameDocument: Document = getOwnerDocument(frame);
        const frameRect: DOMRect = getRect(frame);
        const frameStyle: CSSStyleDeclaration = getComputedStyle(frame);
        const viewportSize: [ number, number ] = getViewportSize(frameDocument);

        x += frameRect.left + (readProperty<number>(frame, "clientLeft") as number) + (parseFloat(frameStyle.paddingLeft) || 0);
        y += frameRect.top + (readProperty<number>(frame, "clientTop") as number) + (parseFloat(frameStyle.paddingTop) || 0);

        if((x < 0) || (y < 0) || (x >= viewportSize[0]) || (y >= viewportSize[1])) break;

        const frameRoot: Node = callMethod<Node>(frame, "getRootNode");
        const root: Document | ShadowRoot = ("elementFromPoint" in frameRoot)
            ? frameRoot as Document | ShadowRoot
            : frameDocument;

        if(callMethod<Element | null>(root, "elementFromPoint", x, y) !== frame) return false;

        view = readProperty<Window | null>(frameDocument, "defaultView");
    }

    return true;
}

/**
 * Whether a label and its control are concerned: either is operated through the other.
 */
function isLabelPair(element: Element, hitElement: Element): boolean {
    const control: Element | null | undefined = (getTagName(element).toUpperCase() === "LABEL")
        ? readProperty<Element | null>(element, "control")
        : null;

    if(control && composedContains(control, hitElement)) return true;

    const hitLabel: Element | null = closestComposed(hitElement, (current: Element) => getTagName(current).toUpperCase() === "LABEL");

    return !!hitLabel && (readProperty<Element | null>(hitLabel, "control") === element);
}

/**
 * Search the element's visible area for a hit, largest unresolved part first.
 * Occluder boxes are removed from the search area. Before concluding occlusion, they are spot-checked,
 * where non-rectangular, transformed, or clipped occluders would let the element through.
 *
 * Other than the element itself, a hit is what operates it: anything within the control (the nearest ancestor
 * that a click activates) which the element is mere content of, e.g., the icon above a visually hidden label
 * of the same button. Passing through (an element that is no pointer target at all), that is the only hit.
 */
function probeElement(
    element: Element,
    rect: DOMRect,
    samples: number,
    clipBox: Box,
    passThroughControl: Element | null
): Occlusion {
    const ownerDocument: Document = getOwnerDocument(element);
    const elementRoot: Node = callMethod<Node>(element, "getRootNode");
    // Hits retargeted to the element's tree, not to the outermost shadow host
    const root: Document | ShadowRoot = ("elementFromPoint" in elementRoot)
        ? elementRoot as Document | ShadowRoot
        : ownerDocument;
    const isPassThrough: boolean = !!passThroughControl;

    const hits: Map<string, Hit> = new Map();
    const hitElements: Map<string, Element | null> = new Map();

    let remainingHitTests: number = Math.max(1, Math.floor(isPassThrough ? Math.min(samples, MAX_PASS_THROUGH_SAMPLES) : samples));
    let isOccludedByOther: boolean = false;
    // Resolved once needed
    let control: Element | null | undefined = passThroughControl ?? undefined;

    // What it means to hit an element, wherever. Null for an ancestor, which depends on the point.
    const relations: Map<Element, Hit | null> = new Map();

    const relate = (hitElement: Element): Hit | null => {
        if(isPassThrough) {
            if(composedContains(control as Element, hitElement)) return Hit.ELEMENT;

            return composedContains(hitElement, element) ? null : Hit.OTHER;
        }

        if(composedContains(element, hitElement)) return Hit.ELEMENT;

        if(control === undefined) {
            control = isActivatable(element) ? null : getEnclosingControl(getParentElement(element));
        }

        if(control && composedContains(control, hitElement)) return Hit.ELEMENT;

        if(composedContains(hitElement, element)) return null;

        if(isLabelPair(element, hitElement)) return Hit.ELEMENT;

        // Something else. A control there operates in place of the element, which remains content beneath it.
        return getEnclosingControl(hitElement) ? Hit.SURFACE : Hit.OTHER;
    };

    const classify = (hitElement: Element | null, x: number, y: number): Hit => {
        if(!hitElement) return Hit.OTHER;

        let relation: Hit | null | undefined = relations.get(hitElement);

        if(relation === undefined) {
            relation = relate(hitElement);

            relations.set(hitElement, relation);
        }

        if(relation !== null) return relation;

        // Beyond the control
        if(isPassThrough) return Hit.OTHER;

        // An ancestor is hit: either the element has no geometry at this very point (e.g., between the lines
        // of wrapped text, or beside a sparse SVG shape), or the ancestor draws above the element
        const isBeneath: boolean = !!(root as any).elementsFromPoint
            && callMethod<Element[]>(root, "elementsFromPoint", x, y)
                .some((stackedElement: Element) => (stackedElement !== hitElement) && composedContains(element, stackedElement));

        if(!isBeneath) return Hit.ELEMENT;

        // Above the element: operated instead of it. Mere content still belongs to what a click there activates.
        return (!isActivatable(element) && getEnclosingControl(hitElement)) ? Hit.ELEMENT : Hit.SURFACE;
    };

    const hitTest = (x: number, y: number): Hit => {
        const key: string = `${Math.round(x)},${Math.round(y)}`;

        let hit: Hit | undefined = hits.get(key);

        if(hit === undefined) {
            remainingHitTests--;

            const hitElement: Element | null = callMethod<Element | null>(root, "elementFromPoint", x, y);

            hit = classify(hitElement, x, y);

            // Occluders with a geometry of their own to remove from the search area (ancestors span the element)
            hitElements.set(key, (hitElement && (hit !== Hit.ELEMENT) && (relations.get(hitElement) !== null)) ? hitElement : null);

            if((hit === Hit.ELEMENT) && !isExposedThroughFrames(ownerDocument, x, y)) {
                hit = Hit.OTHER;
            }

            hits.set(key, hit);
        }

        isOccludedByOther = isOccludedByOther || (hit === Hit.OTHER);

        return hit;
    };

    const centerX: number = rect.left + rect.width / 2;
    const centerY: number = rect.top + rect.height / 2;

    if((rect.width < MIN_BOX_SIZE) || (rect.height < MIN_BOX_SIZE)) {
        if((centerX < clipBox[0]) || (centerY < clipBox[1]) || (centerX >= clipBox[2]) || (centerY >= clipBox[3])) return "other";

        const hit: Hit = hitTest(centerX, centerY);

        return (hit === Hit.ELEMENT) ? false : ((hit === Hit.SURFACE) ? "content" : "other");
    }

    const visibleBox: Box | null = intersectBoxes([ rect.left, rect.top, rect.right, rect.bottom ], clipBox);

    if(!visibleBox) return "other";

    const boxes: Box[] = [ visibleBox ];
    const coveredBoxes: Box[] = [];

    while(boxes.length && (remainingHitTests > 0)) {
        boxes.sort((a: Box, b: Box) => getBoxArea(b) - getBoxArea(a));

        const box: Box = boxes.shift() as Box;
        const x: number = (box[0] + box[2]) / 2;
        const y: number = (box[1] + box[3]) / 2;

        if(hitTest(x, y) === Hit.ELEMENT) return false;

        const coveredBox: Box = getCoveredBox(hitElements.get(`${Math.round(x)},${Math.round(y)}`) ?? null, x, y, box);

        coveredBoxes.push(coveredBox);
        boxes.push(...subtractBox(box, coveredBox));
    }

    probing: for(const point of (isPassThrough ? [] : PROBE_POINTS)) {
        for(const coveredBox of coveredBoxes) {
            const width: number = coveredBox[2] - coveredBox[0] - 2;
            const height: number = coveredBox[3] - coveredBox[1] - 2;

            if((width < 0) || (height < 0)) continue;

            if(remainingHitTests <= 0) break probing;

            if(hitTest(coveredBox[0] + 1 + point[0] * width, coveredBox[1] + 1 + point[1] * height) === Hit.ELEMENT) return false;
        }
    }

    return isOccludedByOther ? "other" : "content";
}


export function isElementOccluded(
    element: Element,
    samples: number,
    scrollPolicy: ScrollIntoViewPolicy = { containers: true, viewport: true },
    passThroughControl: Element | null = null
): Occlusion {
    const viewportSize: [ number, number ] = getViewportSize(getOwnerDocument(element));
    const viewportBox: Box = [ 0, 0, viewportSize[0], viewportSize[1] ];

    const scrollRestoreCbs: (() => void)[] = [];
    const scrollOutcome: ScrollIntoViewOutcome = { isIncomplete: false };

    let occlusion: Occlusion = "other";

    try {
        // Retry centered within every scrollport: overlays may cover the element where it is.
        // Eventually, retry as the browser itself scrolls to the element, if that differs.
        for(const attempt of [ "geometric", "centered", "native" ]) {
            if(attempt === "native") {
                const restoreCbs: (() => void)[] | null = scrollIntoViewNatively(element, scrollPolicy);

                if(!restoreCbs) break;

                scrollRestoreCbs.push(...restoreCbs);
            } else {
                const scrollCount: number = scrollRestoreCbs.length;

                scrollRestoreCbs.push(...scrollIntoViewSynchronously(element, scrollPolicy, attempt === "centered", scrollOutcome));

                if((attempt === "centered") && (scrollRestoreCbs.length === scrollCount)) continue;
            }

            const rect: DOMRect = getSurfaceRect(element);
            // Not scrolled into view within its containers: only the part they show can be hit
            const clipBox: Box | null = scrollPolicy.containers
                ? viewportBox
                : getScrollContainerClipBox(element, viewportBox);

            occlusion = clipBox ? probeElement(element, rect, samples, clipBox, passThroughControl) : "other";

            if(!occlusion) break;
        }
    } finally {
        for(let index: number = scrollRestoreCbs.length - 1; index >= 0; index--) {
            (scrollRestoreCbs[index] as () => void)();
        }
    }

    // Could not be scrolled to where it would show: not known to be occluded
    return scrollOutcome.isIncomplete ? false : occlusion;
}
