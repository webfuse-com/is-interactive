import { checkInteractivity, DEFAULT_INTERACTIVITY_CHECKS, hasModalDialog, withModalDialogPresence } from "./check-interactivity.js";
import { type InteractivityChecks, type InteractivityResult } from "./types.js";


const CASCADING_NON_INTERACTIVITY_CHECKS: ReadonlySet<keyof InteractivityChecks | "notElement"> = new Set([
    "disconnected",
    "hidden",
    "inert",
    "ariaHidden",
    "unrendered"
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
const DEFAULT_FILTER_OVERRIDE_INTERACTIVITY_CHECKS: Map<string, Partial<InteractivityChecks>> = new Map(
    Object.entries({
        // Do not filter 'styled' inputs (commonly deliberately hidden or occluded by click-through custom UI)
        "input": {
            clipped: false,
            collapsed: false,
            invisible: false,
            occluded: false,
            unrendered: false,
        },
        "select": {
            clipped: false,
            collapsed: false,
            invisible: false,
            occluded: false,
            unrendered: false,
        }
    })
);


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

function collectRescueSelectors(
    elementOverrideChecks: Map<string, Partial<InteractivityChecks>>
): Map<string, string> {
    const tagNamesByReason: Map<string, string[]> = new Map();

    for(const [ tagName, overrides ] of elementOverrideChecks) {
        for(const [ check, isEnabled ] of Object.entries(pickCascading(overrides))) {
            if(isEnabled !== false) continue;

            const tagNames: string[] = tagNamesByReason.get(check) ?? [];

            tagNames.push(tagName);
            tagNamesByReason.set(check, tagNames);
        }
    }

    return new Map(
        [ ...tagNamesByReason ]
            .map((entry: [ string, string[] ]) => [ entry[0], entry[1].join(",") ] as [ string, string ])
    );
}

function containsDeep(root: Element | ShadowRoot, selector: string): boolean {
    if(root.querySelector(selector)) return true;

    const shadow: ShadowRoot | null = (root instanceof Element) ? root.shadowRoot : null;

    if(shadow && containsDeep(shadow, selector)) return true;

    for(const descendant of root.querySelectorAll("*")) {
        if(descendant.shadowRoot && containsDeep(descendant.shadowRoot, selector)) return true;
    }

    return false;
}

function cloneWithShadow(node: Element, targetDocument: Document): Element {
    const clone: Element = targetDocument.importNode(node, false) as Element;
    const shadow: ShadowRoot | null = node.shadowRoot;

    if(shadow) {
        const clonedShadow: ShadowRoot = clone.attachShadow({
            mode: shadow.mode,
            serializable: true
        });

        for(let child: Element | null = shadow.firstElementChild; child; child = child.nextElementSibling) {
            clonedShadow.appendChild(cloneWithShadow(child, targetDocument));
        }
    }

    for(const child of node.childNodes) {
        if(child.nodeType === Node.ELEMENT_NODE) {
            clone.appendChild(cloneWithShadow(child as Element, targetDocument));
        } else {
            clone.appendChild(targetDocument.importNode(child, true));
        }
    }

    return clone;
}

function removeVirtual(virtual: Element): void {
    const parent: Element | ShadowRoot | null =
        virtual.parentElement ?? (virtual.parentNode as ShadowRoot | null);

    parent?.removeChild(virtual);
}

function checkNonCascading(
    liveElement: Element,
    applicableChecks: Partial<InteractivityChecks>,
    onNonInteractive?: (liveElement: Element, reason: InteractivityResult["reason"]) => void
): boolean {
    const result: InteractivityResult = checkInteractivity(liveElement, {
        ...applicableChecks,
        ...CASCADING_OFF_INTERACTIVITY_CHECKS
    });

    if(onNonInteractive && !result.isInteractive) {
        onNonInteractive(liveElement, result.reason);
    }

    return result.isInteractive;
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
    onNonInteractive?: (liveElement: Element, reason: InteractivityResult["reason"]) => void
): boolean {
    const overrides: Partial<InteractivityChecks> = elementOverrideChecks.get(liveElement.tagName.toLowerCase()) ?? {};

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
    const skipParentChecks: boolean = !(liveElement as any).assignedSlot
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
            if(!isRoot) {
                removeVirtual(virtualElement);
            }

            return false;
        }
    }

    if((liveElement instanceof HTMLSelectElement) && !liveElement.multiple && (liveElement.size <= 1)) {
        const isInteractive: boolean = cascadingResult.isInteractive
            && checkNonCascading(liveElement, applicableChecks, onNonInteractive);

        if(isRoot) return isInteractive;

        if(!isInteractive) {
            removeVirtual(virtualElement);
        }

        return isInteractive;
    }

    const pairs: [ Element, Element ][] = [];

    const liveShadow: ShadowRoot | null = liveElement.shadowRoot;
    const virtualShadow: ShadowRoot | null = virtualElement.shadowRoot;

    if(liveShadow && virtualShadow) {
        let liveChild: Element | null = liveShadow.firstElementChild;
        let virtualChild: Element | null = virtualShadow.firstElementChild;

        while(liveChild && virtualChild) {
            pairs.push([ liveChild, virtualChild ]);

            liveChild = liveChild.nextElementSibling;
            virtualChild = virtualChild.nextElementSibling;
        }
    }

    let liveChild: Element | null = liveElement.firstElementChild;
    let virtualChild: Element | null = virtualElement.firstElementChild;

    while(liveChild && virtualChild) {
        pairs.push([ liveChild,  virtualChild]);

        liveChild = liveChild.nextElementSibling;
        virtualChild = virtualChild.nextElementSibling;
    }

    let hasInteractiveDescendant: boolean = false;

    for(const [ liveElement, virtualElement ] of pairs) {
        if(filterDOM(liveElement, virtualElement, false, checks, descendantChecks, elementOverrideChecks, rescueSelectors, verifiedChecks, onNonInteractive)) {
            hasInteractiveDescendant = true;
        }
    }

    // Kept regardless with an interactive descendant: skip its remaining checks
    const isInteractive: boolean = cascadingResult.isInteractive
        && !hasInteractiveDescendant
        && checkNonCascading(liveElement, applicableChecks, onNonInteractive);

    const keep: boolean = isInteractive || hasInteractiveDescendant;

    if(isRoot) return keep;

    if(!keep) removeVirtual(virtualElement);

    return keep;
}


export function filterInteractive(
    dom: Document | Element,
    checks: Partial<InteractivityChecks> = {},
    elementOverrideChecks: { [ key: string ]: Partial<InteractivityChecks>; } | Map<string, Partial<InteractivityChecks>> = DEFAULT_FILTER_OVERRIDE_INTERACTIVITY_CHECKS,
    virtualDOM?: Document | Element,
    onNonInteractive?: (liveElement: Element, reason: InteractivityResult["reason"]) => void
): Element {
    elementOverrideChecks = new Map(
        Object.entries(elementOverrideChecks)
            .map((entry: [ string, Partial<InteractivityChecks> ]) => [ entry[0].toLowerCase(), entry[1] ])
    ); // coerce to Map

    const hasModal: boolean = hasModalDialog();

    // Without a modal, no element is modal-blocked: avoid the document query per element
    if(!hasModal) {
        checks = {
            ...checks,
            modalBlocked: false
        };
        elementOverrideChecks = new Map(
            [ ...elementOverrideChecks ]
                .map((entry: [ string, Partial<InteractivityChecks> ]) => [ entry[0], { ...entry[1], modalBlocked: false } ])
        );
    }

    const rescueSelectors: Map<string, string> = collectRescueSelectors(elementOverrideChecks);

    const liveRoot: Element = (dom instanceof Document)
        ? dom.documentElement
        : dom;

    const virtualRoot: Element = virtualDOM
        ? ((virtualDOM instanceof Document) ? virtualDOM.documentElement : virtualDOM)
        : cloneWithShadow(liveRoot, document.implementation.createHTMLDocument(""));

    withModalDialogPresence(hasModal, () => {
        filterDOM(liveRoot, virtualRoot, true, checks, {}, elementOverrideChecks, rescueSelectors, new Set(), onNonInteractive);
    });

    return virtualRoot;
}