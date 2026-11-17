export interface ScrollIntoViewPolicy {
    containers: boolean;
    viewport: boolean;
}
export interface ScrollIntoViewOutcome {
    isIncomplete: boolean;
}
export declare function computeScrollDelta(near: number, far: number, viewport: number, isCentered?: boolean): number;
/**
 * Listen for scroll events on a window (or shadow root), to learn the scroll positions the page knows of.
 * Done on demand, yet doing it early (before page scripts run) has the listener precede those of the page.
 */
export declare function observeScrollEvents(root?: EventTarget): void;
/**
 * Minimum scroll position of a scroll container, negative on reversed axes (e.g., RTL or column-reverse).
 * Null if it cannot be told without disturbing a genuine scroll that is ongoing.
 */
export declare function getMinScrollPosition(element: Element): [number, number] | null;
/**
 * Restore temporary scroll positions only once the callback returns, so that subsequent elements reuse them.
 */
export declare function withDeferredScrollRestore<T>(callback: () => T): T;
/**
 * Scroll the window without smooth scrolling. Resulting scroll events are kept from the page if the window is
 * scrolled back before the next frame.
 */
export declare function scrollWindowTo(left: number, top: number, targetDocument?: Document): void;
/**
 * Scroll an element into view by its geometry. Returns the callbacks restoring the positions actually changed.
 */
export declare function scrollIntoViewSynchronously(element: Element, policy?: ScrollIntoViewPolicy, isCentered?: boolean, outcome?: ScrollIntoViewOutcome): (() => void)[];
/**
 * Have the browser scroll an element into view (centered), which holds wherever geometry does not translate to
 * scroll positions (flipped or rotated scroll containers, scroll snapping and padding, ...).
 * Returns the callbacks restoring the positions changed, or null if the browser arrives at (virtually) the
 * positions already present.
 */
export declare function scrollIntoViewNatively(element: Element, policy: ScrollIntoViewPolicy): (() => void)[] | null;
