import { type InteractivityChecks, type InteractivityOptions, type InteractivityResult } from "./types.js";
import { type Occlusion } from "./util.occlusion.js";
import { type ScrollIntoViewPolicy } from "./util.scroll.js";
export declare const DEFAULT_INTERACTIVITY_CHECKS: InteractivityChecks;
export declare function getGeometryTarget(element: Element): Element;
/**
 * Whether an element is occluded (on its geometry target), scrolled into view as permitted.
 */
export declare function isOccluded(element: Element, scrollPolicy: ScrollIntoViewPolicy, passThroughControl?: Element | null): Occlusion;
export declare function hasModalDialog(targetDocument?: Document): boolean;
export declare function checkInteractivity(element: Element, checks?: Partial<InteractivityChecks>, options?: Partial<InteractivityOptions>): InteractivityResult;
