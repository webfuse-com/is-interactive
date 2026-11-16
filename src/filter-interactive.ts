import {
    checkInteractivity,
    DEFAULT_INTERACTIVITY_CHECKS,
    hasModalDialog
} from "./check-interactivity.js";
import { type InteractivityChecks, type InteractivityResult } from "./types.js";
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


const CASCADING_NON_INTERACTIVITY_CHECKS: ReadonlySet<keyof InteractivityChecks | "notElement"> = new Set([
    "disconnected",
    "hidden",
    "inert",
    "disabled",
    "ariaHidden",
    "unrendered",
    "transparent"
]);
const CASCADING_OFF_INTERACTIVITY_CHECKS: Partial<InteractivityChecks> = Object.fromEntries(
    [ ...CASCADING_NON_INTERACTIVITY_CHECKS ]
        .map((check: keyof InteractivityChecks | "notElement") => [ check, false ])
);
const NON_CASCADING_OFF_INTERACTIVITY_CHECKS: Partial<InteractivityChecks> = Object.fromEntries(
    (Object.keys(DEFAULT_INTERACTIVITY_CHECKS) as (keyof InteractivityChecks)[])
        .filter((check: keyof InteractivityChecks) => !CASCADING_NON_INTERACTIVITY_CHECKS.has(check))
        .map((check: keyof InteractivityChecks) => [ check, false ])
);
const STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS: Partial<InteractivityChecks> = {
    clipped: false,
    collapsed: false,
    hidden: false,
    invisible: false,
    occluded: false,
    transparent: false,
    unclickable: false,
    unrendered: false,
};
const DEFAULT_FILTER_OVERRIDE_INTERACTIVITY_CHECKS: Map<string, Partial<InteractivityChecks>> = new Map(
    Object.entries({
        // Do not filter 'styled' inputs (commonly deliberately hidden or occluded by click-through custom UI)
        "input": STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS,
        "select": STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS,
        "textarea": STYLED_CONTROL_OVERRIDE_INTERACTIVITY_CHECKS
    })
);
// Hidden inputs are no controls styled away: nobody operates them
const OPERABLE_INPUT_SELECTOR: string = "input:not([type=\"hidden\" i])";
const FRAME_TAG_NAMES: string[] = [ "iframe", "frame" ];
// Document metadata: not rendered, yet needed for the document to render (e.g., stylesheets)
const METADATA_TAG_NAMES: string[] = [ "HEAD" ];
// Parents that hold nothing but certain elements: no place for the text of an element removed
const STRUCTURAL_PARENT_TAG_NAMES: string[] = [ "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "COLGROUP", "SELECT", "OPTGROUP" ];

const INLINE_DISPLAY_PATTERN: RegExp = /^(inline$|contents$)/;

const clonedShadowRoots: WeakMap<Element, ShadowRoot> = new WeakMap();


function pickCascading(overrides: Partial<InteractivityChecks>): Partial<InteractivityChecks> {
    return Object.fromEntries(
        Object.entries(overrides)
            .filter((entry: [ string, unknown ]) => CASCADING_NON_INTERACTIVITY_CHECKS.has(entry[0] as keyof InteractivityChecks))
    );
}

function pickEnabledCascading(checks: Partial<InteractivityChecks>): (keyof InteractivityChecks)[] {
    const effectiveChecks: InteractivityChecks = {
        ...DEFAULT_INTERACTIVITY_CHECKS,
        ...checks
    };

    return ([ ...CASCADING_NON_INTERACTIVITY_CHECKS ] as (keyof InteractivityChecks)[])
        .filter((check: keyof InteractivityChecks) => effectiveChecks[check]);
}

function isHiddenInput(element: Element, tagName: string): boolean {
    return (tagName === "input") && ((getAttribute(element, "type") ?? "").toLowerCase() === "hidden");
}

function collectRescueSelectors(
    elementOverrideChecks: Map<string, Partial<InteractivityChecks>>
): Map<string, string> {
    const selectorsByReason: Map<string, string[]> = new Map();

    for(const [ tagName, overrides ] of elementOverrideChecks) {
        for(const [ check, isEnabled ] of Object.entries(pickCascading(overrides))) {
            if(isEnabled !== false) continue;

            const selectors: string[] = selectorsByReason.get(check) ?? [];

            selectors.push((tagName === "input") ? OPERABLE_INPUT_SELECTOR : tagName);
            selectorsByReason.set(check, selectors);
        }
    }

    return new Map(
        [ ...selectorsByReason ]
            .map((entry: [ string, string[] ]) => [ entry[0], entry[1].join(",") ] as [ string, string ])
    );
}

function getVirtualShadowRoot(virtualElement: Element): ShadowRoot | null {
    return getShadowRoot(virtualElement) ?? clonedShadowRoots.get(virtualElement) ?? null;
}

function containsDeep(root: Element | ShadowRoot, selector: string): boolean {
    if(callMethod<Element | null>(root, "querySelector", selector)) return true;

    const shadow: ShadowRoot | null = (root.nodeType === Node.ELEMENT_NODE) ? getShadowRoot(root as Element) : null;

    if(shadow && containsDeep(shadow, selector)) return true;

    for(const descendant of callMethod<NodeListOf<Element>>(root, "querySelectorAll", "*")) {
        const descendantShadow: ShadowRoot | null = getShadowRoot(descendant);

        if(descendantShadow && containsDeep(descendantShadow, selector)) return true;
    }

    return false;
}

/**
 * Clone a shadow host by itself. Importing it would copy a clonable shadow root along with it, which is
 * neither serializable nor to be replaced by one that is.
 */
function cloneHost(node: Element, targetDocument: Document): Element {
    try {
        const clone: Element = targetDocument.createElementNS(node.namespaceURI, node.localName);

        // As nodes: attribute names off the parser need not be valid to set by name (e.g., @click)
        for(const attribute of node.attributes) {
            clone.setAttributeNode(targetDocument.importNode(attribute, true));
        }

        return clone;
    } catch {
        return targetDocument.importNode(node, false);
    }
}

function cloneWithShadow(node: Element, targetDocument: Document): Element {
    const shadow: ShadowRoot | null = getShadowRoot(node);
    const clone: Element = shadow ? cloneHost(node, targetDocument) : targetDocument.importNode(node, false);

    if(shadow) {
        let clonedShadow: ShadowRoot | null = null;

        try {
            clonedShadow = clone.attachShadow({
                mode: shadow.mode,
                serializable: true
            });
        } catch {
            // Copied along with the host after all
            clonedShadow = getShadowRoot(clone);

            clonedShadow?.replaceChildren();
        }

        if(clonedShadow) {
            clonedShadowRoots.set(clone, clonedShadow);

            for(const child of shadow.childNodes) {
                clonedShadow.appendChild(
                    (child.nodeType === Node.ELEMENT_NODE)
                        ? cloneWithShadow(child as Element, targetDocument)
                        : targetDocument.importNode(child, true)
                );
            }
        }
    }

    for(const child of readProperty<NodeListOf<ChildNode>>(node, "childNodes") as NodeListOf<ChildNode>) {
        if(child.nodeType === Node.ELEMENT_NODE) {
            clone.appendChild(cloneWithShadow(child as Element, targetDocument));
        } else {
            clone.appendChild(targetDocument.importNode(child, true));
        }
    }

    return clone;
}

function removeVirtual(virtual: Element): void {
    callMethod<void>(virtual, "remove");
}

/**
 * Remove a virtual element, but keep what is left of its contents: text that is rendered as part of the
 * surroundings. Without any, the text it is labelled with instead (e.g., of an image).
 */
function unwrapVirtual(virtual: Element, liveElement: Element): void {
    const parent: Node | null | undefined = readProperty<Node | null>(virtual, "parentNode");

    if(
        (parent?.nodeType === Node.ELEMENT_NODE)
        && STRUCTURAL_PARENT_TAG_NAMES.includes(getTagName(parent as Element).toUpperCase())
    ) {
        removeVirtual(virtual);

        return;
    }

    const contents: (ChildNode | string)[] = [ ...readProperty<NodeListOf<ChildNode>>(virtual, "childNodes") as NodeListOf<ChildNode> ];

    if(!contents.length) {
        const label: string = (getAttribute(virtual, "alt") || getAttribute(virtual, "aria-label") || "").trim();

        if(label) {
            contents.push(label);
        }
    }

    // Text set apart by the element (other than within a line) stays apart
    if(contents.length && !INLINE_DISPLAY_PATTERN.test(getComputedStyle(liveElement).display)) {
        contents.unshift(" ");
        contents.push(" ");
    }

    callMethod<void>(virtual, "replaceWith", ...contents);
}

/**
 * Remove whatever a virtual element contains, and the element itself unless it is the root.
 */
function pruneVirtual(virtual: Element, isRoot: boolean): void {
    if(!isRoot) {
        removeVirtual(virtual);
        return;
    }

    callMethod<void>(virtual, "replaceChildren");

    getVirtualShadowRoot(virtual)?.replaceChildren();
}

function checkNonCascading(
    liveElement: Element,
    applicableChecks: Partial<InteractivityChecks>,
    onNonInteractive?: (liveElement: Element, reason: InteractivityResult["reason"]) => void
): InteractivityResult {
    // Ancestors have been filtered on the way down
    const result: InteractivityResult = checkInteractivity(liveElement, {
        ...applicableChecks,
        ...CASCADING_OFF_INTERACTIVITY_CHECKS
    }, { skipParentChecks: true });

    if(onNonInteractive && !result.isInteractive) {
        onNonInteractive(liveElement, result.reason);
    }

    return result;
}

function filterDOM(
    liveElement: Element,
    virtualElement: Element,
    isRoot: boolean,
    checks: Partial<InteractivityChecks>,
    inheritedChecks: Partial<InteractivityChecks>,
    elementOverrideChecks: Map<string, Partial<InteractivityChecks>>,
    rescueSelectors: Map<string, string>,
    parentVerifiedChecks: ReadonlySet<keyof InteractivityChecks>,
    isInPlace: boolean,
    // Applied once all elements are checked: in place, checks must not see the DOM change underneath them
    mutations: (() => void)[],
    onNonInteractive?: (liveElement: Element, reason: InteractivityResult["reason"]) => void
): boolean {
    const tagName: string = getTagName(liveElement).toLowerCase();
    const overrides: Partial<InteractivityChecks> = isHiddenInput(liveElement, tagName)
        ? {}
        : (elementOverrideChecks.get(tagName) ?? {});

    const applicableChecks: Partial<InteractivityChecks> = {
        ...checks,
        ...inheritedChecks,
        ...overrides
    };

    // Cascading overrides propagate; deeper explicit statements win
    const descendantChecks: Partial<InteractivityChecks> = Object.keys(overrides).length
        ? { ...inheritedChecks, ...pickCascading(overrides) }
        : inheritedChecks;

    const enabledCascadingChecks: (keyof InteractivityChecks)[] = pickEnabledCascading(applicableChecks);

    // Slotted elements render within their slot, not within the traversed parent
    const isSlotted: boolean = !!readProperty<Element | null>(liveElement, "assignedSlot");
    const skipParentChecks: boolean = !isSlotted
        && enabledCascadingChecks.every((check: keyof InteractivityChecks) => parentVerifiedChecks.has(check));

    const cascadingResult: InteractivityResult = checkInteractivity(liveElement, {
        ...applicableChecks,
        ...NON_CASCADING_OFF_INTERACTIVITY_CHECKS
    }, { skipParentChecks });

    // Element and its ancestors pass these checks
    const verifiedChecks: ReadonlySet<keyof InteractivityChecks> = cascadingResult.isInteractive
        ? new Set(enabledCascadingChecks)
        : new Set();

    if(onNonInteractive && !cascadingResult.isInteractive) {
        onNonInteractive(liveElement, cascadingResult.reason);
    }

    if(
        !cascadingResult.isInteractive
        && cascadingResult.reason
        && CASCADING_NON_INTERACTIVITY_CHECKS.has(cascadingResult.reason)
    ) {
        const rescueSelector: string | undefined = rescueSelectors.get(cascadingResult.reason);

        // Only cascade if no descendant tag overrides this very check
        if(!rescueSelector || !containsDeep(liveElement, rescueSelector)) {
            mutations.push(() => pruneVirtual(virtualElement, isRoot));

            return false;
        }
    }

    if((tagName === "select") && !(liveElement as HTMLSelectElement).multiple && ((liveElement as HTMLSelectElement).size <= 1)) {
        const isInteractive: boolean = cascadingResult.isInteractive
            && checkNonCascading(liveElement, applicableChecks, onNonInteractive).isInteractive;

        if(isRoot) return isInteractive;

        if(!isInteractive) {
            mutations.push(() => removeVirtual(virtualElement));
        }

        return isInteractive;
    }

    const frameDocument: Document | null = FRAME_TAG_NAMES.includes(tagName)
        ? (liveElement as HTMLIFrameElement).contentDocument
        : null;

    if(frameDocument && readProperty<Element | null>(frameDocument, "documentElement")) {
        const isInteractive: boolean = cascadingResult.isInteractive
            && checkNonCascading(liveElement, applicableChecks, onNonInteractive).isInteractive;

        if(isInteractive) {
            if(isInPlace) {
                filterInteractive(frameDocument, checks, elementOverrideChecks, frameDocument, onNonInteractive);
            } else {
                const filteredFrameRoot: Element = filterInteractive(frameDocument, checks, elementOverrideChecks, undefined, onNonInteractive);

                mutations.push(() => virtualElement.appendChild(filteredFrameRoot));
            }
        }

        if(isRoot) return isInteractive;

        if(!isInteractive) {
            mutations.push(() => removeVirtual(virtualElement));
        }

        return isInteractive;
    }

    const pairs: [ Element, Element ][] = [];

    // Pairs are positional: stop where the virtual DOM structure diverges
    const pairChildren = (liveParent: Element | ShadowRoot | null, virtualParent: Element | ShadowRoot | null): void => {
        if(!liveParent || !virtualParent) return;

        let liveChild: Element | null | undefined = readProperty<Element | null>(liveParent, "firstElementChild");
        let virtualChild: Element | null | undefined = readProperty<Element | null>(virtualParent, "firstElementChild");

        while(liveChild && virtualChild && (getTagName(liveChild) === getTagName(virtualChild))) {
            // Left as is
            if(!METADATA_TAG_NAMES.includes(getTagName(liveChild).toUpperCase())) {
                pairs.push([ liveChild, virtualChild ]);
            }

            liveChild = readProperty<Element | null>(liveChild, "nextElementSibling");
            virtualChild = readProperty<Element | null>(virtualChild, "nextElementSibling");
        }
    };

    pairChildren(getShadowRoot(liveElement), getVirtualShadowRoot(virtualElement));
    pairChildren(liveElement, virtualElement);

    let hasInteractiveDescendant: boolean = false;

    for(const [ liveElement, virtualElement ] of pairs) {
        if(
            filterDOM(
                liveElement,
                virtualElement,
                false,
                checks,
                descendantChecks,
                elementOverrideChecks,
                rescueSelectors,
                verifiedChecks,
                isInPlace,
                mutations,
                onNonInteractive
            )
        ) {
            hasInteractiveDescendant = true;
        }
    }

    // Kept regardless with an interactive descendant: skip its remaining checks
    const ownResult: InteractivityResult | null = (cascadingResult.isInteractive && !hasInteractiveDescendant)
        ? checkNonCascading(liveElement, applicableChecks, onNonInteractive)
        : null;

    const keep: boolean = hasInteractiveDescendant || !!ownResult?.isInteractive;

    if(isRoot) return keep;

    if(!keep) {
        mutations.push(ownResult?.isContent
            ? () => unwrapVirtual(virtualElement, liveElement)
            : () => removeVirtual(virtualElement));
    }

    return keep;
}


export function filterInteractive(
    dom: Document | Element,
    checks: Partial<InteractivityChecks> = {},
    elementOverrideChecks: { [ key: string ]: Partial<InteractivityChecks>; } | Map<string, Partial<InteractivityChecks>> = DEFAULT_FILTER_OVERRIDE_INTERACTIVITY_CHECKS,
    virtualDOM?: Document | Element,
    onNonInteractive?: (liveElement: Element, reason: InteractivityResult["reason"]) => void
): Element {
    const overrideChecks: Map<string, Partial<InteractivityChecks>> = new Map(
        ((elementOverrideChecks instanceof Map) ? [ ...elementOverrideChecks ] : Object.entries(elementOverrideChecks))
            .map((entry: [ string, Partial<InteractivityChecks> ]) => [ entry[0].toLowerCase(), entry[1] ])
    ); // coerce to Map

    const rescueSelectors: Map<string, string> = collectRescueSelectors(overrideChecks);

    const rescue = (check: keyof InteractivityChecks, selector: string): void => {
        if(!selector) return;

        rescueSelectors.set(
            check,
            [ rescueSelectors.get(check), selector ]
                .filter((selector: string | undefined) => !!selector)
                .join(",")
        );
    };

    // Top layer renders outside of ancestor opacity
    rescue("transparent", TOP_LAYER_SELECTOR);
    // A modal dialog escapes the inertness of its ancestors
    rescue("inert", MODAL_DIALOG_SELECTOR);

    const getRoot = (node: Document | Element): Element => {
        return (readProperty<number>(node, "nodeType") === Node.DOCUMENT_NODE)
            ? readProperty<Element>(node, "documentElement") as Element
            : node as Element;
    };

    // The root as passed: for a document, its root element
    const liveRoot: Element = getRoot(dom);
    const virtualRoot: Element = virtualDOM
        ? getRoot(virtualDOM)
        : cloneWithShadow(
            liveRoot,
            (readProperty<DOMImplementation>(document, "implementation") as DOMImplementation).createHTMLDocument("")
        );
    const isInPlace: boolean = (virtualRoot === liveRoot);
    const mutations: (() => void)[] = [];

    // Only off-scrolled and off-viewport checks depend on current scroll positions
    const isScrollPositionChecked: boolean = [ {}, ...overrideChecks.values() ]
        .some((overrides: Partial<InteractivityChecks>) => {
            const effectiveChecks: InteractivityChecks = {
                ...DEFAULT_INTERACTIVITY_CHECKS,
                ...checks,
                ...overrides
            };

            return effectiveChecks.offScrolled || effectiveChecks.offViewport;
        });

    const filter = (): boolean => {
        return filterDOM(
            liveRoot,
            virtualRoot,
            true,
            checks,
            {},
            overrideChecks,
            rescueSelectors,
            new Set(),
            isInPlace,
            mutations,
            onNonInteractive
        );
    };

    withSession(() => {
        // Before anything is scrolled: which modal dialog blocks the others is told by what is hit
        hasModalDialog(getOwnerDocument(liveRoot));

        if(isScrollPositionChecked) {
            filter();
        } else {
            withDeferredScrollRestore(filter);
        }
    });

    for(const mutate of mutations) {
        mutate();
    }

    return virtualRoot;
}
