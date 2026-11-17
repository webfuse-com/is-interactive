import { type ScrollIntoViewPolicy } from "./util.scroll.js";
/**
 * What keeps an element from being hit: nothing (false), or something above it. That is "content" if the
 * element still is part of what a user sees and operates there: only its own ancestors are drawn above it,
 * or controls whose hit area extends across it (e.g., a link stretched across a card).
 */
export type Occlusion = false | "content" | "other";
export declare function isElementOccluded(element: Element, samples: number, scrollPolicy?: ScrollIntoViewPolicy, passThroughControl?: Element | null): Occlusion;
