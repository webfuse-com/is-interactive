import json
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent.parent / "eval_shared"))

from util import parse_flag, parse_option, echo, run_id
from trusted_input import TrustedInput


_HERE = Path(__file__).resolve().parent
_ROOT = _HERE.parent.parent
_RESULTS_DIR = _HERE / "results"
_DEFAULT_AGENT = "eval/agent/agent.js"
_DEFAULT_TIMEOUT = 600
_VIEWPORT = {
    "width": 1280,
    "height": 720
}
_AGENT_STARTER = (_HERE / "agent.starter.js").read_text()


def _normalize(result) -> tuple:
    """Reported result -> (answer, agent error message or None, agent error kind or None)."""
    if isinstance(result, dict):
        if result.get("error"):
            return None, str(result["error"]), result.get("errorKind") or "agent"
        return str(result.get("answer") or ""), None, None

    return ("" if result is None else str(result)), None, None

def _run_task(pw, url: str, intent: str, agent_src: str, out_dir: Path, name: str) -> dict:
    echo(f"{url}: {intent}", always=True)

    browser = pw.chromium.launch(headless=not parse_flag("--no-headless"))
    trace = parse_flag("--trace")

    try:
        context = browser.new_context(viewport=_VIEWPORT, device_scale_factor=1, bypass_csp=True)

        if parse_flag("--verbose"):
            context.on("page", lambda page: page.on("console", lambda m: echo(f"  [console] {m.text}")))
        if trace:
            context.tracing.start(screenshots=True, snapshots=True)

        reported: dict = {}

        def on_report(source, result_json):
            if "result" not in reported:
                reported["result"] = json.loads(result_json)
                reported["page"] = source["page"]

        # Same tab handling as the WebArena eval: the agent works in the active tab and may switch tabs
        tabs: dict = { "active": None }
        session_id = uuid.uuid4().hex

        def on_focus(source, index):
            if not 0 <= int(index) < len(context.pages):
                return False

            tabs["active"] = context.pages[int(index)]
            tabs["front"] = True

            return True

        context.expose_binding("__eval_report", on_report)
        context.expose_binding("__eval_session", lambda source: session_id)
        context.expose_binding("__eval_active", lambda source: source["page"] is tabs["active"])
        context.expose_binding("__eval_tabs", lambda source: [
            { "index": i, "url": p.url, "active": p is tabs["active"] } for i, p in enumerate(context.pages)
        ])
        context.expose_binding("__eval_focus", on_focus)
        trusted_input = TrustedInput(context)
        context.add_init_script(_AGENT_STARTER.replace("__INTENT__", json.dumps(intent)))

        # The agent bundle as a classic script at global scope in every page (see the WebArena eval)
        sessions: dict = {}

        def attach_agent(page):
            if page in sessions:
                return

            sessions[page] = context.new_cdp_session(page)
            sessions[page].send("Page.enable")
            sessions[page].send("Page.addScriptToEvaluateOnNewDocument", { "source": agent_src })

        context.on("page", attach_agent)

        t0 = time.time()

        page = context.new_page()
        attach_agent(page)
        tabs["active"] = page

        page.goto(url)

        context.on("page", lambda p: tabs.update(active=p))

        timeout = float(parse_option("--timeout") or _DEFAULT_TIMEOUT)
        while "result" not in reported and time.time() - t0 < timeout and context.pages:
            try:
                context.pages[0].wait_for_timeout(50)  # pumps Playwright events (binding calls)
                if tabs.pop("front", None):
                    tabs["active"].bring_to_front()
            except Exception:
                pass
            trusted_input.perform()
        latency = (time.time() - t0) * 1000

        # Freeze the agent on any later page load
        context.add_init_script("window.__EVAL_DONE__ = true;")

        timed_out = "result" not in reported
        response = reported.get("result")
        answer, agent_error, agent_error_kind = (None, None, "timeout") if timed_out else _normalize(response)
        final_page = reported.get("page") or tabs["active"] or (context.pages[-1] if context.pages else None)
        final_url = final_page.url if final_page else None
        screenshot = out_dir / f"{name}.png"

        if final_page:
            try:
                final_page.wait_for_load_state(timeout=5000)
            except Exception:
                pass
            final_page.screenshot(path=str(screenshot), full_page=parse_flag("--full-page"))

        if trace:
            context.tracing.stop(path=str(out_dir / f"{name}.trace.zip"))

        context.close()
    finally:
        browser.close()

    steps = response.pop("steps", []) if isinstance(response, dict) else []

    for i, step in enumerate(steps):
        if "html" in step:
            path = out_dir / "snapshots" / name / f"{i}.html"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(step.pop("html"))
            step["snapshot"] = str(path.relative_to(out_dir))

    return {
        "url": url,
        "intent": intent,
        "answer": answer,
        "finalUrl": final_url,
        "screenshot": screenshot.name if screenshot.exists() else None,
        "error": agent_error,
        "errorKind": agent_error_kind,
        "latency": latency,
        "steps": steps,
    }

def run_evaluation() -> None:
    url = parse_option("--url")
    intent = parse_option("--task")

    if not url or not intent:
        raise ValueError('Usage: --url <URL> --task "<instruction>" [--agent <scripts>] [--name <name>]')

    agent_paths = [ Path(p).resolve() for p in parse_option("--agent").split(",") ] if parse_option("--agent") \
        else [ _ROOT / _DEFAULT_AGENT ]

    missing = [ str(p) for p in agent_paths if not p.exists() ]
    if missing:
        raise FileNotFoundError(f"Missing agent script(s): {', '.join(missing)} (not built yet?)")

    agent_src = "\n;\n".join(p.read_text() for p in agent_paths)
    name = parse_option("--name") or agent_paths[-1].stem
    out_dir = _RESULTS_DIR / run_id()
    out_dir.mkdir(parents=True, exist_ok=True)

    echo(f"Running '{name}' on a live task -> {out_dir}", always=True)

    with sync_playwright() as pw:
        result = _run_task(pw, url, intent, agent_src, out_dir, name)

    (out_dir / f"{name}.json").write_text(json.dumps({
        "agent": [ str(p) for p in agent_paths ],
        "date": datetime.now().isoformat(),
        "options": sys.argv[1:],
        **result,
    }, indent=2))

    status = result["errorKind"] or "done"
    echo(f"...{status} ({round(result['latency'] / 1000)}s, {len(result['steps'])} steps)", always=True)
    echo(f"  answer:     {result['answer']!r}", always=True)
    echo(f"  final URL:  {result['finalUrl']}", always=True)
    echo(f"  screenshot: {out_dir / result['screenshot'] if result['screenshot'] else None}", always=True)


if __name__ == "__main__":
    run_evaluation()
