import { checkInteractivity } from "./check-interactivity.js";
import { filterInteractive } from "./filter-interactive.js";
import { exposeClosedShadowRoots } from "./util.dom.js";
import { observeScrollEvents } from "./util.scroll.js";


declare global {
    interface Window {
        IsInteractive: {
            checkInteractivity: typeof checkInteractivity;
            filterInteractive: typeof filterInteractive;
        };
    }
}


exposeClosedShadowRoots();
// Ahead of the page's own listeners if loaded before its scripts
observeScrollEvents();

window.IsInteractive = {
    checkInteractivity,
    filterInteractive
};
