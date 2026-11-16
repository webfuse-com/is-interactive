(() => {
    if (window !== window.top || !/^https?:$/.test(location.protocol)) return;

    const report = (result) => {
        window.__webarena_report(JSON.stringify(result === undefined ? null : result));
    }

    const start = async () => {
        if (window.__WEBARENA_EVAL__) return;

        while (true) {
            // With several tabs, the agent works in the active tab only (it may switch tabs)
            while (window.__eval_active && !(await window.__eval_active())) {
                await new Promise(resolve => setTimeout(resolve, 200));
            }

            try {
                const result = await window.Agent.run(__INTENT__);

                if (result && result.switched) continue;

                report(result);
            } catch (err) {
                console.error(err);

                report({ error: String((err && err.message) || err), errorKind: (err && err.kind) || null });
            }

            return;
        }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start, { once: true });
    } else {
        start();
    }
})();