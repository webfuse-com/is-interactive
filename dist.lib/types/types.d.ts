export interface InteractivityChecks {
    disconnected: boolean;
    modalBlocked: boolean;
    hidden: boolean;
    inert: boolean;
    disabled: boolean;
    ariaHidden: boolean;
    ariaDisabled: boolean;
    transparent: boolean;
    invisible: boolean;
    unclickable: boolean;
    unrendered: boolean;
    collapsed: boolean;
    clipped: boolean;
    offScrolled: boolean;
    offViewport: boolean;
    occluded: boolean;
}
export interface InteractivityOptions {
    skipParentChecks: boolean;
}
export interface InteractivityResult {
    isInteractive: boolean;
    reason?: "notElement" | keyof InteractivityChecks;
    isContent?: boolean;
}
