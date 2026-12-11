window.AgentSnapshot = {
    create() {
        return IxDOM.filterInteractive(document.body).outerHTML;
    }
};