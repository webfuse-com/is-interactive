window.AgentSnapshot = {
    create() {
        return IsInteractive.filterInteractive(document.body).outerHTML;
    }
};