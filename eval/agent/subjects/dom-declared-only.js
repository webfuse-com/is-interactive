window.AgentSnapshot = {
    create() {
        // Perceivability checks only: elements visible in the GUI remain, even if not operable (e.g., disabled)
        return IsInteractive.filterInteractive(document.body, {
            ariaHidden: true,
            ariaDisabled: true,
            hidden: true,
            disabled: true,
            inert: true,
            clipped: false,
            occluded: false,
            collapsed: false,
            modalBlocked: false,
            unclickable: false,
            transparent: false,
            unrendered: false,
            invisible: false
        }).outerHTML;
    }
};
