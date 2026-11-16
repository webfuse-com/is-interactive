/**
 * Minimal generalist web agent.
 * Activated via window.Agent.run(intent) on every new page per task.
 * Resolves with the final answer to end a task:
 * 
 * - "<answer>": Information-retrieval tasks
 * - ""          Action-only task
 * - "N/A"       Unsolvable tasks
 * 
 * The snapshot method must be defined as window.AgentSnapshot.create().
 * The agent loop lives in the backend (eval/agent/agent.proxy.py).
 * Evals may define window.__eval_step to record each action (and wait for it) before it is performed, and
 * window.__eval_tabs/__eval_active/__eval_focus/__eval_session for tasks with several tabs: the agent then works
 * in the active tab only, sees all tabs, and can switch with the switchTab action (all tabs share one session).
 * Evals may define window.__eval_input/__eval_input_result to perform input as trusted browser input (e.g., through
 * Playwright) instead of synthetic events: __eval_input(request) returns an ID to poll __eval_input_result(ID) with
 * until it resolves to "{}" or "{ error }". Requests: { op: "click" | "check" | "select" | "fill" | "type" | "press",
 * selector, checked?, index?, text?, key? } (no selector for "press": the focused element).
 */

(() => {
    "use strict";


    const PROXY_URL = "http://localhost:8087/step";
    const POST_ACT_WAIT_MS = 100;
    const CONSULT_ATTEMPTS = 3;
    const REVEAL_WAIT_MS = 100;
    const DROPDOWN_WAIT_MS = 300;
    // A page is settled once it has loaded, no requests or scripts are pending, and its DOM has not changed for a while
    const SETTLE_QUIET_MS = 500;
    const SETTLE_POLL_MS = 100;
    const SETTLE_LOAD_TIMEOUT_MS = 15000;
    const SETTLE_TIMEOUT_MS = 10000;
    // Requests pending for longer are taken for long-lived (e.g., streaming or long polling)
    const SETTLE_REQUEST_MAX_MS = 5000;
    // Time after beforeunload within which the page is taken for being left (no navigation follows, e.g., downloads)
    const SETTLE_UNLOAD_MAX_MS = 3000;
    const DATE_FORMATS = {
        date: "YYYY-MM-DD",
        time: "HH:MM",
        "datetime-local": "YYYY-MM-DDTHH:MM",
        month: "YYYY-MM",
        week: "YYYY-Www"
    };

    const nativeFetch = window.fetch.bind(window);

    // Pending requests and scripts, tracked from document start: client-rendered pages (e.g., forms, charts) are
    // still loading when their DOM is quiet in between.
    const pending = new Map();

    function track(token, promise) {
        pending.set(token, performance.now());

        const done = () => pending.delete(token);

        promise.then(done, done);
    }

    window.fetch = function(...args) {
        const promise = nativeFetch(...args);

        track(promise, promise);

        return promise;
    };

    const nativeSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.send = function(...args) {
        track(this, new Promise(resolve => this.addEventListener("loadend", resolve, { once: true })));

        return nativeSend.apply(this, args);
    };

    function trackScript(node) {
        if(!(node instanceof HTMLScriptElement) || !node.src || pending.has(node)) return;
        // Already loaded before observed
        if(performance.getEntriesByName(node.src, "resource").length) return;

        track(node, new Promise(resolve => {
            node.addEventListener("load", resolve, { once: true });
            node.addEventListener("error", resolve, { once: true });
        }));
    }

    let lastMutation = performance.now();
    // Set once the page is being left (e.g., after a link click): its DOM is about to be replaced
    let unloadTime = -Infinity;

    window.addEventListener("beforeunload", () => { unloadTime = performance.now(); });

    function countPending() {
        const now = performance.now();

        return [ ...pending.values() ].filter(t => now - t < SETTLE_REQUEST_MAX_MS).length;
    }

    new MutationObserver(records => {
        lastMutation = performance.now();

        for(const record of records) {
            for(const node of record.addedNodes) trackScript(node);
        }
    }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });

    // Visible loading indicators, e.g., a spinner over a form that is still rendered
    function isBusy() {
        return [ ...document.querySelectorAll("[aria-busy='true'], [role='progressbar'], [class*='spinner'], [class*='loading-mask']") ]
            .some(element => {
                const rect = element.getBoundingClientRect();

                return rect.width > 0 && rect.height > 0
                    && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
            });
    }

    async function settle() {
        const t0 = performance.now();

        if(document.readyState !== "complete") {
            await new Promise(resolve => {
                window.addEventListener("load", resolve, { once: true });
                setTimeout(resolve, SETTLE_LOAD_TIMEOUT_MS);
            });
        }

        const t1 = performance.now();

        while(performance.now() - t1 < SETTLE_TIMEOUT_MS) {
            const now = performance.now();

            if(
                now - unloadTime >= SETTLE_UNLOAD_MAX_MS
                && !countPending()
                && !isBusy()
                && now - lastMutation >= SETTLE_QUIET_MS
            ) break;

            await new Promise(resolve => setTimeout(resolve, SETTLE_POLL_MS));
        }

        console.log(`[agent] settle ${Math.round(performance.now() - t0)}ms${countPending() ? ` (${countPending()} pending)` : ""}`);
    }

    async function session(intent) {
        if(window.__eval_session) return await window.__eval_session();

        const key = `agent:session:${intent}`;
        const id = sessionStorage.getItem(key)
            || [ ...crypto.getRandomValues(new Uint8Array(16)) ].map(b => b.toString(16).padStart(2, "0")).join("");
        sessionStorage.setItem(key, id);

        return id;
    }

    async function consult(session, intent, snapshot, error = null) {
        for(let attempt = 1; ; attempt++) {
            const t0 = performance.now();

            console.log(`[agent] consult ...${attempt > 1 ? ` (attempt ${attempt})` : ""}`);

            try {
                const res = await nativeFetch(PROXY_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        session,
                        intent,
                        snapshot,
                        error
                    })
                });
                const data = await res.json();

                console.log(`[agent] consult -> ${res.ok ? JSON.stringify(data) : data.error} (${((performance.now() - t0) / 1000).toFixed(1)}s)`);

                if(res.ok) return data;

                const err = new Error(`Agent backend: ${data.error}`);

                err.kind = data.kind ?? null;

                // The backend retries transient failures itself; an oversized snapshot fails on any retry
                if(err.kind || attempt >= CONSULT_ATTEMPTS) throw err;
            } catch(err) {
                if(err.kind || attempt >= CONSULT_ATTEMPTS) throw err;

                console.log(`[agent] consult failed: ${err.message}`);
            }

            await new Promise(resolve => setTimeout(resolve, 2000 * attempt));
        }
    }

    async function perceive() {
        await settle();

        let i = 0;

        [ ...document.body.querySelectorAll("*") ]
            .forEach(element => element.setAttribute("data-id", String(++i)));

        const template = document.createElement("template");

        template.innerHTML = window.AgentSnapshot.create();

        // No comments and no redundant whitespace (except for preformatted text)
        const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_TEXT);
        const nodes = [];

        while(walker.nextNode()) nodes.push(walker.currentNode);

        for(const node of nodes) {
            if(node.nodeType === Node.COMMENT_NODE) {
                node.remove();
            } else if(!node.parentElement?.closest("pre, textarea")) {
                node.data = node.data.replace(/\s+/g, " ");

                // A space between siblings may separate words
                if(node.data === " " && (!node.previousSibling || !node.nextSibling)) node.remove();
            }
        }

        const html = template.innerHTML;
        const tagged = template.content.querySelectorAll("[data-id]");

        for(let j = 0; j < tagged.length; j++) {
            tagged[j].removeAttribute("data-id");
        }

        const snapshot = {
            url: location.href,
            html,
            raw: template.innerHTML,
            tabs: window.__eval_tabs ? await window.__eval_tabs() : null,
        };

        console.log(`[agent] perceive ${snapshot.url} (~${Math.round(snapshot.html.length / 4)} tokens)`);

        return snapshot;
    }

    function setValue(el, value, change = true) {
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement
            : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;

        Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, value);

        el.dispatchEvent(new Event("input", { bubbles: true }));
        if(change) el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function press(el) {
        const options = { bubbles: true, cancelable: true, view: window };

        // Full pointer sequence: menus and dropdowns often open on pointerdown/mousedown
        el.dispatchEvent(new PointerEvent("pointerdown", options));
        el.dispatchEvent(new MouseEvent("mousedown", options));
        el.dispatchEvent(new PointerEvent("pointerup", options));
        el.dispatchEvent(new MouseEvent("mouseup", options));
        el.click();
    }

    let targetCount = 0;

    // Trusted input through the eval on a temporarily marked element
    async function input(op, element, params = {}) {
        const marker = String(++targetCount);

        element?.setAttribute("data-agent-target", marker);

        try {
            const id = await window.__eval_input(JSON.stringify({
                op,
                selector: element ? `[data-agent-target="${marker}"]` : null,
                ...params
            }));

            while(true) {
                const result = await window.__eval_input_result(id);

                if(result !== null) {
                    const { error } = JSON.parse(result);

                    if(error) throw new Error(error);

                    return;
                }

                await new Promise(resolve => setTimeout(resolve, 30));
            }
        } finally {
            element?.removeAttribute("data-agent-target");
        }
    }

    function isTrusted() {
        return !!window.__eval_input;
    }

    async function click(element) {
        isTrusted() ? await input("click", element) : press(element);
    }

    function normalize(text) {
        return (text || "").trim().replace(/\s+/g, " ").toLowerCase();
    }

    async function act(interaction) {
        let targetElement = interaction.targetID && interaction.action !== "switchTab" ? document.querySelector(`[data-id="${interaction.targetID}"]`) : null;

        const data = interaction.data ?? "";

        console.log(`[agent] ${interaction.action} ${interaction.targetID} ${data}${targetElement || !interaction.targetID || interaction.action === "switchTab" ? "" : " (not found)"}`);

        if(!targetElement && interaction.action !== "keyPress" && interaction.action !== "switchTab") {
            throw new Error(`No element with data-id="${interaction.targetID}"`);
        }

        switch(interaction.action) {
            case "click":
                await click(targetElement);

                break;

            case "select": {
                const wanted = normalize(data);
                const exact = text => normalize(text) === wanted;
                const loose = text => normalize(text).includes(wanted);

                if(targetElement instanceof HTMLSelectElement) {
                    const options = [ ...targetElement.options ].filter(o => !o.disabled);
                    const option = options.find(o => o.value === data || exact(o.text)) ?? options.find(o => loose(o.text));

                    if(!option) {
                        throw new Error(`No option "${data}"; options: ${options.slice(0, 20).map(o => o.text.trim()).join(" | ")}`);
                    }

                    if(isTrusted()) {
                        await input("select", targetElement, { index: option.index });

                        break;
                    }

                    option.selected = true;
                    targetElement.dispatchEvent(new Event("input", { bubbles: true }));
                    targetElement.dispatchEvent(new Event("change", { bubbles: true }));

                    break;
                }

                if(targetElement instanceof HTMLInputElement && [ "checkbox", "radio" ].includes(targetElement.type)) {
                    const check = !/^(false|off|no|uncheck|unchecked)$/.test(wanted);

                    if(isTrusted()) {
                        await input("check", targetElement, { checked: check });
                    } else if(targetElement.checked !== check) {
                        press(targetElement);
                    }

                    break;
                }

                // Custom dropdown: open the control, then press the visible option with the requested text
                await click(targetElement);

                await new Promise(resolve => setTimeout(resolve, DROPDOWN_WAIT_MS));

                const owned = targetElement.getAttribute("aria-controls") || targetElement.getAttribute("aria-owns");
                const scope = (owned && document.getElementById(owned)) || document;
                const candidates = [ ...scope.querySelectorAll("[role='option'], [role='menuitem'], [role='menuitemradio'], li") ]
                    .filter(el => el.offsetParent !== null);
                const option = candidates.find(el => exact(el.textContent)) ?? candidates.find(el => loose(el.textContent));

                if(!option) throw new Error(`No visible option "${data}" after opening the control: click the option directly`);

                option.scrollIntoView({ block: "center", inline: "nearest" });
                await click(option);

                break;
            }

            case "type": {
                if(targetElement.readOnly) {
                    throw new Error("Read-only input (likely a picker): click it and choose the value instead");
                }

                if(isTrusted()) {
                    // Character by character, as for the synthetic input below; no partial values for formatted inputs
                    const isFormatted = DATE_FORMATS[targetElement.type] || [ "color", "range" ].includes(targetElement.type);

                    await input(isFormatted ? "fill" : "type", targetElement, { text: data });
                } else {
                    typeSynthetic(targetElement, data);
                }

                if(data && !targetElement.isContentEditable && targetElement.value === "") {
                    const format = DATE_FORMATS[targetElement.type];

                    throw new Error(`Value not accepted${format ? `; ${targetElement.type} inputs need ${format}` : ""}`);
                }

                break;
            }

            case "keyPress": {
                if(isTrusted()) {
                    await input("press", targetElement, { key: data });

                    break;
                }

                const target = targetElement ?? document.activeElement ?? document.body;

                for(const type of [ "keydown", "keyup" ]) {
                    target.dispatchEvent(new KeyboardEvent(type, { key: data, bubbles: true, cancelable: true }));
                }

                // Synthetic key events have no default action
                if(data === "Enter" && target.form) target.form.requestSubmit();

                break;
            }

            case "switchTab": {
                const index = Number(interaction.targetID ?? data);

                if(!window.__eval_focus || !Number.isInteger(index) || !(await window.__eval_focus(index))) {
                    throw new Error(`No tab ${interaction.targetID ?? data}`);
                }

                break;
            }
        }

        // Lets an action's effects (e.g., a navigation) begin before waiting for the page to settle
        await new Promise(resolve => setTimeout(resolve, POST_ACT_WAIT_MS));
        await settle();
    }

    function typeSynthetic(targetElement, data) {
        targetElement.focus();

        if(targetElement.isContentEditable) {
            targetElement.textContent = data;
            targetElement.dispatchEvent(new Event("input", { bubbles: true }));

            return;
        }

        if(DATE_FORMATS[targetElement.type] || [ "color", "range" ].includes(targetElement.type)) {
            setValue(targetElement, data);  // no partial values: set at once

            return;
        }

        // Character by character: autocompletes and pickers often react to key events while typing
        setValue(targetElement, "", false);

        for(const char of data) {
            targetElement.dispatchEvent(new KeyboardEvent("keydown", { key: char, bubbles: true, cancelable: true }));
            setValue(targetElement, targetElement.value + char, false);
            targetElement.dispatchEvent(new KeyboardEvent("keyup", { key: char, bubbles: true, cancelable: true }));
        }

        targetElement.dispatchEvent(new Event("change", { bubbles: true }));
    }

    async function reveal(action) {
        const target = action.targetID ? document.querySelector(`[data-id="${action.targetID}"]`) : null;

        if(!target) return;

        target.scrollIntoView({ block: "center", inline: "nearest" });

        await new Promise(resolve => setTimeout(resolve, REVEAL_WAIT_MS));
    }

    async function record(action, snapshot) {
        if(!window.__eval_step) return null;

        const step = await window.__eval_step(JSON.stringify({ action, snapshot }));

        while(!(await window.__eval_captured(step))) await new Promise(resolve => setTimeout(resolve, 50));

        return step;
    }

    async function run(intent) {
        const id = await session(intent);
        let error = null;

        while(true) {
            if(window.__eval_active && !(await window.__eval_active())) return { switched: true };

            const snapshot = await perceive();
            const { actions, answer, steps } = await consult(id, intent, snapshot, error);

            // An answer given along with actions comes back once these have been performed (see the backend)
            if(answer !== null) return { answer, steps };
            if(!actions.length) return { answer: "", steps };

            error = null;

            for(let index = 0; index < actions.length; index++) {
                const action = actions[index];

                await reveal(action);

                const step = await record(action, snapshot);

                try {
                    await act(action);

                    if(step !== null) window.__eval_step_status(step, "SUCCESS");
                    if(action.action === "switchTab") break;  // the agent continues in the other tab
                } catch(err) {
                    if(step !== null) window.__eval_step_status(step, "FAILED");

                    error = `${action.action} ${action.targetID}: ${err.message}`;

                    console.log(`[agent] act failed: ${error}`);

                    break;
                }
            }
        }
    }

    window.Agent = { run, settle };
})();