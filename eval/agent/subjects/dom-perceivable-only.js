window.AgentSnapshot = {
    create() {
        // Perceivability checks only: elements visible in the GUI remain, even if not operable (e.g., disabled)
        return IxDOM.filterInteractive(document.body, {
            disabled: false,
            inert: false,
            modalBlocked: false,
            unclickable: false,
            transparent: true
        }).outerHTML;
    }
};
