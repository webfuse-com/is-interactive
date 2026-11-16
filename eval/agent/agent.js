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
 */

(() => {
    "use strict";


    const PROXY_URL = "http://localhost:8087/step";
    const POST_ACT_WAIT_MS = 500;
    const CONSULT_ATTEMPTS = 3;
    const REVEAL_WAIT_MS = 100;
    const DROPDOWN_WAIT_MS = 300;
    const DATE_FORMATS = {
        date: "YYYY-MM-DD",
        time: "HH:MM",
        "datetime-local": "YYYY-MM-DDTHH:MM",
        month: "YYYY-MM",
        week: "YYYY-Www"
    };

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
                const res = await fetch(PROXY_URL, {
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
                if(attempt >= CONSULT_ATTEMPTS) throw new Error(`Agent backend: ${data.error}`);
            } catch(err) {
                if(attempt >= CONSULT_ATTEMPTS) throw err;

                console.log(`[agent] consult failed: ${err.message}`);
            }

            await new Promise(resolve => setTimeout(resolve, 2000 * attempt));
        }
    }

    async function perceive() {
        let i = 0;

        [ ...document.body.querySelectorAll("*") ]
            .forEach(element => element.setAttribute("data-id", String(++i)));

        const html = window.AgentSnapshot.create();
        const template = document.createElement("template");

        template.innerHTML = html;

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

    function normalize(text) {
        return (text || "").trim().replace(/\s+/g, " ").toLowerCase();
    }

    async function act(interaction) {
        let targetElement = interaction.targetID ? document.querySelector(`[data-id="${interaction.targetID}"]`) : null;

        const data = interaction.data ?? "";

        console.log(`[agent] ${interaction.action} ${interaction.targetID} ${data}${targetElement || !interaction.targetID ? "" : " (not found)"}`);

        if(!targetElement && interaction.action !== "keyPress" && interaction.action !== "switchTab") {
            throw new Error(`No element with data-id="${interaction.targetID}"`);
        }

        switch(interaction.action) {
            case "click":
                press(targetElement);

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

                    option.selected = true;
                    targetElement.dispatchEvent(new Event("input", { bubbles: true }));
                    targetElement.dispatchEvent(new Event("change", { bubbles: true }));

                    break;
                }

                if(targetElement instanceof HTMLInputElement && [ "checkbox", "radio" ].includes(targetElement.type)) {
                    const check = !/^(false|off|no|uncheck|unchecked)$/.test(wanted);

                    if(targetElement.checked !== check) press(targetElement);

                    break;
                }

                // Custom dropdown: open the control, then press the visible option with the requested text
                press(targetElement);

                await new Promise(resolve => setTimeout(resolve, DROPDOWN_WAIT_MS));

                const owned = targetElement.getAttribute("aria-controls") || targetElement.getAttribute("aria-owns");
                const scope = (owned && document.getElementById(owned)) || document;
                const candidates = [ ...scope.querySelectorAll("[role='option'], [role='menuitem'], [role='menuitemradio'], li") ]
                    .filter(el => el.offsetParent !== null);
                const option = candidates.find(el => exact(el.textContent)) ?? candidates.find(el => loose(el.textContent));

                if(!option) throw new Error(`No visible option "${data}" after opening the control: click the option directly`);

                option.scrollIntoView({ block: "center", inline: "nearest" });
                press(option);

                break;
            }

            case "type": {
                if(targetElement.readOnly) {
                    throw new Error("Read-only input (likely a picker): click it and choose the value instead");
                }

                targetElement.focus();

                if(targetElement.isContentEditable) {
                    targetElement.textContent = data;
                    targetElement.dispatchEvent(new Event("input", { bubbles: true }));

                    break;
                }

                if(DATE_FORMATS[targetElement.type] || [ "color", "range" ].includes(targetElement.type)) {
                    setValue(targetElement, data);  // no partial values: set at once
                } else {
                    // Character by character: autocompletes and pickers often react to key events while typing
                    setValue(targetElement, "", false);

                    for(const char of data) {
                        targetElement.dispatchEvent(new KeyboardEvent("keydown", { key: char, bubbles: true, cancelable: true }));
                        setValue(targetElement, targetElement.value + char, false);
                        targetElement.dispatchEvent(new KeyboardEvent("keyup", { key: char, bubbles: true, cancelable: true }));
                    }

                    targetElement.dispatchEvent(new Event("change", { bubbles: true }));
                }

                if(data && targetElement.value === "") {
                    const format = DATE_FORMATS[targetElement.type];

                    throw new Error(`Value not accepted${format ? `; ${targetElement.type} inputs need ${format}` : ""}`);
                }

                break;
            }

            case "keyPress": {
                const target = targetElement ?? document.activeElement ?? document.body;

                for(const type of [ "keydown", "keyup" ]) {
                    target.dispatchEvent(new KeyboardEvent(type, { key: data, bubbles: true, cancelable: true }));
                }

                // Synthetic key events have no default action
                if(data === "Enter" && target.form) target.form.requestSubmit();

                break;
            }

            case "switchTab":
                if(!window.__eval_focus || !(await window.__eval_focus(Number(data)))) {
                    throw new Error(`No tab ${data}`);
                }

                break;
        }

        await new Promise(resolve => setTimeout(resolve, POST_ACT_WAIT_MS));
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

            if(answer !== null) {
                for(let index = 0; index < actions.length; index++) {
                    if(actions[index].action !== "highlight") continue;

                    await reveal(actions[index]);

                    const step = await record(actions[index], snapshot);

                    try {
                        await act(actions[index]);

                        if(step !== null) window.__eval_step_status(step, "SUCCESS");
                    } catch(err) {
                        if(step !== null) window.__eval_step_status(step, "FAILED");
                    }
                }

                return { answer, steps };
            }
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

    window.Agent = { run };
})();