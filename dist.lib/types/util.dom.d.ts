export type Box = [number, number, number, number];
/**
 * State shared by all instances of the library within a realm, and readable across same-origin realms.
 */
export interface Registry {
    closedShadowRoots: WeakMap<Element, ShadowRoot>;
    isExposingClosedShadowRoots: boolean;
    scroll?: unknown;
}
/**
 * Layout metrics of what scrolls (a scroll container or the viewport). They hold while the DOM does not change,
 * whatever the scroll positions.
 */
export interface Scroller {
    element: Element;
    clientWidth: number;
    clientHeight: number;
    scrollWidth: number;
    scrollHeight: number;
    isReversible?: boolean;
}
/**
 * Ancestor that clips or scrolls what it contains.
 */
export interface OverflowContainer extends Scroller {
    style: CSSStyleDeclaration;
    isClipX: boolean;
    isClipY: boolean;
    clipsX: boolean;
    clipsY: boolean;
    scrollsX: boolean;
    scrollsY: boolean;
    isScrollableX: boolean;
    isScrollableY: boolean;
    offsetWidth: number | undefined;
    offsetHeight: number | undefined;
    clientLeft: number;
    clientTop: number;
}
export interface OverflowChain {
    containers: OverflowContainer[];
    isViewportFixed: boolean;
}
export declare const registry: Registry;
export declare const MODAL_DIALOG_SELECTOR: string;
export declare const TOP_LAYER_SELECTOR: string;
/**
 * Read a property as defined by the DOM, even where a form control or named item shadows it.
 */
export declare function readProperty<T>(node: Node, property: string): T | undefined;
/**
 * Call a method as defined by the DOM, even where a form control or named item shadows it.
 */
export declare function callMethod<T>(node: Node, method: string, ...args: unknown[]): T;
export declare function matches(element: Element, selector: string): boolean;
export declare function getAttribute(element: Element, name: string): string | null;
export declare function getTagName(element: Element): string;
export declare function getRect(element: Element): DOMRect;
export declare function getOwnerDocument(node: Node): Document;
/**
 * Parent in the flat tree: slotted elements render within their slot, shadow trees within their host.
 */
export declare function getParentElement(element: Element | null): Element | null;
/**
 * Whether an element is, or is a flat tree descendant of, an ancestor.
 */
export declare function composedContains(ancestor: Element, element: Element | null): boolean;
export declare function closestComposed(element: Element | null, predicate: (element: Element) => boolean): Element | null;
/**
 * Reuse derived facts about the DOM for all checks within the callback (DOM must not change meanwhile).
 */
export declare function withSession<T>(callback: () => T): T;
export declare function getSessionCache(name: string): Map<unknown, unknown> | null;
export declare function memoize<K, V>(name: string, key: K, compute: () => V): V;
/**
 * Record closed shadow roots attached from now on, so they can be traversed.
 */
export declare function exposeClosedShadowRoots(): void;
export declare function getShadowRoot(element: Element): ShadowRoot | null;
export declare function isModalDialog(element: Element): boolean;
export declare function isInTopLayer(element: Element): boolean;
export declare function isFocusable(element: Element): boolean;
/**
 * Whether clicking an element (or its contents) presumably activates it: a control, link, label or the like.
 * Used to tell contents of a control from contents that merely sit above arbitrary ancestors.
 */
export declare function isActivatable(element: Element): boolean;
/**
 * Nearest element, itself included, that a click activates (in the flat tree): the control an element belongs to.
 */
export declare function getEnclosingControl(element: Element | null): Element | null;
export declare function isFixedContainingBlock(style: CSSStyleDeclaration): boolean;
/**
 * Whether a style establishes the containing block of a descendant with the given (absolute or fixed) position.
 */
export declare function isContainingBlock(style: CSSStyleDeclaration, position: string): boolean;
export declare function isFixedToViewport(element: Element, style: CSSStyleDeclaration): boolean;
export declare function propagatesOverflowToViewport(element: Element): boolean;
export declare function getScrollingElement(targetDocument: Document): Element;
export declare function getViewportSize(targetDocument: Document): [number, number];
export declare function getViewportScroller(targetDocument: Document): Scroller;
export declare function isReversible(scroller: Scroller): boolean;
/**
 * Ancestors that clip or scroll an element, which is not itself fixed to the viewport or in the top layer.
 */
export declare function getOverflowChain(element: Element, style: CSSStyleDeclaration): OverflowChain;
/**
 * Factors by which the box of a container is drawn larger than laid out (scaling transforms, zoom).
 * Flips and rotations do not show in them.
 */
export declare function getAxisScale(container: OverflowContainer, rect: DOMRect): [number, number];
/**
 * Padding box of a container as drawn. Where the container is drawn other than laid out (e.g., scaled),
 * its bounding rect instead: a superset, so that nothing is taken for outside by mistake.
 */
export declare function getPaddingBox(container: OverflowContainer, rect: DOMRect): Box;
/**
 * Whether an element or an ancestor is drawn other than laid out (scaled, flipped, rotated, zoomed, ...),
 * such that positions on screen do not translate to scroll positions.
 */
export declare function hasDistortedGeometry(element: Element): boolean;
export declare function getMapImage(area: Element): Element | null;
/**
 * Bounding rect of what an element contains (also across its shadow tree), null if nothing of it is rendered.
 */
export declare function getContentRect(element: Element): DOMRect | null;
/**
 * Bounding rect, also of elements without a box of their own (image map areas, display: contents).
 */
export declare function getBoundingRect(element: Element, style?: CSSStyleDeclaration): DOMRect;
/**
 * Rect in which an element can be hit: its bounding rect, or that of its contents if they overflow
 * a box without area (e.g., a link around floated or positioned contents).
 */
export declare function getSurfaceRect(element: Element, style?: CSSStyleDeclaration, rect?: DOMRect): DOMRect;
/**
 * Element that has a box to scroll to natively: the element, the image of its map, or its first rendered descendant.
 */
export declare function getBoxTarget(element: Element): Element | null;
