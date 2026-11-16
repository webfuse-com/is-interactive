import itertools
import json
import os
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import uuid
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from util import parse_flag, parse_option, echo

from playwright.sync_api import sync_playwright

import sites


_HERE = Path(__file__).resolve().parent
_ROOT = _HERE.parent.parent
_WEBARENA_DIR = _HERE.parent / "webarena"
_ENV_FILE = _ROOT / ".env"
_DEFAULT_INCUS = "webarena"
_RESULTS_DIR = _HERE / "results"
_DEFAULT_AGENT = "eval/agent/agent.js"
_DEFAULT_TIMEOUT = 600
_VIEWPORT = {
    "width": 1280,
    "height": 720
}
_TASK_COUNT = 812
# Time for an input target to become actionable (visible, stable, enabled, not covered)
_INPUT_TIMEOUT_MS = 5000
_TYPE_DELAY_MS = 20
_AGENT_STARTER = (_HERE / "agent.starter.js").read_text()

create_stop_action = get_site_comb_from_filepath = evaluator_router = None


class JudgeRequired(Exception):
    """Raised instead of calling WebArena's LLM judge (unless using --llm-judge)."""


def _no_judge(*args, **kwargs):
    raise JudgeRequired("task requires the LLM judge (--llm-judge)")

def _load_env() -> None:
    if _ENV_FILE.exists():
        for line in _ENV_FILE.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip("\"'"))

    instance = parse_option("--incus") or _DEFAULT_INCUS
    try:
        host = parse_option("--sites-host") or sites.incus_ip(instance)
    except FileNotFoundError:  # no incus binary
        host = ""
    if not host:
        raise RuntimeError(f"No IP address for Incus instance '{instance}': "
                           "start the sites (npm run eval:webarena:sites:start) or pass --sites-host")
    for key, url in sites.urls(host).items():  # the ports are defined in sites.py only
        os.environ.setdefault(key, url)
    echo(f"Sites at {host}", always=True)

def _task_config(task_id: int) -> dict:
    return json.loads((_WEBARENA_DIR / "config_files" / f"{task_id}.json").read_text())

def _is_read_only(config: dict) -> bool:
    return set(config["eval"]["eval_types"]) <= { "string_match", "url_match" }

def _needs_llm_judge(config: dict) -> bool:
    return "fuzzy_match" in (config["eval"].get("reference_answers") or {})

def _parse_ids(spec: str) -> list:
    ids = []
    for part in spec.split(","):
        lo, _, hi = part.partition("-")
        ids += range(int(lo), int(hi or lo) + 1)

    return ids

def _select_tasks() -> list:
    ids = _parse_ids(parse_option("--tasks")) if parse_option("--tasks") else range(_TASK_COUNT)
    selected = []
    for task_id in ids:
        config = _task_config(task_id)
        if _needs_llm_judge(config) and not parse_flag("--llm-judge"):
            continue
        if "map" in config["sites"] and not parse_flag("--with-map"):
            continue
        if "wikipedia" in config["sites"] and parse_flag("--without-wikipedia"):
            continue
        selected.append(task_id)

    if parse_flag("--one-per-url"):  # first task per distinct start URL, ignoring query string
        start_urls = set()
        selected = [
            t for t in selected
            if not (
                urlunsplit(urlsplit(_task_config(t)["start_url"])._replace(query="", fragment=""))
                in start_urls
                or start_urls.add(
                    urlunsplit(urlsplit(_task_config(t)["start_url"])._replace(query="", fragment=""))
                )
            )
        ]

    split = (parse_option("--split") or "0").split(",")
    size = int(split[0]) if split[0] and int(split[0]) > 0 else len(selected)
    offset = int(split[1]) if len(split) > 1 and split[1] else 0

    return selected[offset:offset + size]

def _fresh_config(task_id: int) -> tuple:
    """Same as run.py: renew login cookies into a temp dir and point the config at them."""
    config = _task_config(task_id)
    tmp = tempfile.mkdtemp()
    if config["storage_state"]:
        name = os.path.basename(config["storage_state"])
        subprocess.run(
            [ sys.executable, "browser_env/auto_login.py", "--auth_folder", tmp,
              "--site_list", *get_site_comb_from_filepath(name) ],
            check=True,
        )
        config["storage_state"] = f"{tmp}/{name}"
        assert os.path.exists(config["storage_state"])
    path = f"{tmp}/{task_id}.json"
    Path(path).write_text(json.dumps(config))

    return config, path

# Error kinds that the subject (i.e., its snapshot) causes rather than the harness: they count as failures
_SUBJECT_ERROR_KINDS = { "contextOverflow" }


def _perform_input(frame, request: dict) -> None:
    """Trusted input as requested by the agent (see __eval_input in agent.js)."""
    op = request["op"]

    if op == "press" and not request.get("selector"):
        frame.page.keyboard.press(request["key"])

        return

    target = frame.locator(request["selector"]).first

    if op == "click":
        target.click(timeout=_INPUT_TIMEOUT_MS)
    elif op == "check":
        target.set_checked(bool(request["checked"]), timeout=_INPUT_TIMEOUT_MS)
    elif op == "select":
        target.select_option(index=int(request["index"]), timeout=_INPUT_TIMEOUT_MS)
    elif op == "fill":
        target.fill(request["text"], timeout=_INPUT_TIMEOUT_MS)
    elif op == "type":  # key by key: autocompletes and pickers often react to key events while typing
        target.fill("", timeout=_INPUT_TIMEOUT_MS)
        target.type(request["text"], delay=_TYPE_DELAY_MS, timeout=_INPUT_TIMEOUT_MS)
    elif op == "press":
        target.press(request["key"], timeout=_INPUT_TIMEOUT_MS)
    else:
        raise ValueError(f"Unknown input operation '{op}'")

def _input_error(err: Exception) -> str:
    """First line of a Playwright error, e.g., 'Timeout 5000ms exceeded.' plus why (covered, hidden, ...)."""
    lines = [ line.strip() for line in str(err).strip().splitlines() if line.strip() ]
    reasons = [ line for line in lines if any(word in line for word in
                ("intercepts pointer events", "not visible", "not enabled", "not editable", "not stable", "outside")) ]

    return "; ".join([ lines[0] if lines else repr(err), *reasons[-1:] ])

def _normalize(result) -> tuple:
    """Reported result -> (answer, agent error message or None, agent error kind or None)."""
    if isinstance(result, dict):
        if result.get("error"):  # like run.py's error stop action
            return f"ERROR: {result['error']}", str(result["error"]), result.get("errorKind") or "agent"
        return str(result.get("answer") or ""), None, None
    if result is None:
        return "", None, None

    return str(result), None, None

def _run_task(pw, task_id: int, agent_src: str, trace_dir) -> dict:
    config, config_path = _fresh_config(task_id)
    start_urls = config["start_url"].split(" |AND| ") if config["start_url"] else []
    echo(f"({task_id}) [{', '.join(config['sites'])}] {config['intent']}", always=True)

    browser = pw.chromium.launch(headless=not parse_flag("--no-headless"))
    try:
        context = browser.new_context(
            viewport=_VIEWPORT,
            storage_state=config["storage_state"],
            geolocation=config["geolocation"],
            device_scale_factor=1,
            bypass_csp=True,  # lets the injected agent reach its backend; CSP does not affect site behavior
        )
        if parse_flag("--verbose"):
            context.on("page", lambda page: page.on("console", lambda m: echo(f"  ({task_id}) [console] {m.text}")))
        if trace_dir:
            context.tracing.start(screenshots=True, snapshots=True)

        reported: dict = {}

        def on_report(source, result_json):
            if "result" not in reported:
                reported["result"] = json.loads(result_json)
                reported["page"] = source["page"]

        # Several tabs (start URLs, or tabs the agent opens): the agent works in the active tab only, sees all
        # tabs, and switches with __eval_focus; all tabs share one agent session.
        tabs: dict = { "active": None }
        session_id = uuid.uuid4().hex

        def on_focus(source, index):
            if not 0 <= int(index) < len(context.pages):
                return False
            tabs["active"] = context.pages[int(index)]
            tabs["front"] = True

            return True

        context.expose_binding("__webarena_report", on_report)
        context.expose_binding("__eval_session", lambda source: session_id)
        context.expose_binding("__eval_active", lambda source: source["page"] is tabs["active"])
        context.expose_binding("__eval_tabs", lambda source: [
            { "index": i, "url": p.url, "active": p is tabs["active"] } for i, p in enumerate(context.pages)
        ])
        context.expose_binding("__eval_focus", on_focus)

        # Trusted input: requests are queued by the binding and performed by the loop below, since Playwright cannot
        # be driven from within a binding callback.
        input_ids = itertools.count(1)
        input_queue: list = []
        input_results: dict = {}

        def on_input(source, request_json):
            input_id = next(input_ids)
            input_queue.append((input_id, source["frame"], json.loads(request_json)))

            return input_id

        context.expose_binding("__eval_input", on_input)
        context.expose_binding("__eval_input_result", lambda source, input_id: input_results.pop(input_id, None))
        context.add_init_script(_AGENT_STARTER.replace("__INTENT__", json.dumps(config["intent"])))

        # The agent bundle, unchanged, as a classic script at global scope in every page and frame.
        # (Playwright's init scripts run inside a function, so top-level declarations would not be global.)
        # The CDP sessions must stay referenced: a detached session drops its scripts.
        sessions: dict = {}

        def attach_agent(page):
            if page in sessions:
                return
            sessions[page] = context.new_cdp_session(page)
            sessions[page].send("Page.enable")
            sessions[page].send("Page.addScriptToEvaluateOnNewDocument", { "source": agent_src })

        context.on("page", attach_agent)  # tabs the agent opens

        t0 = time.time()
        for url in start_urls:  # same as ScriptBrowserEnv.setup
            page = context.new_page()
            attach_agent(page)
            page.goto(url)
        if not context.pages:
            attach_agent(context.new_page())
        context.pages[0].bring_to_front()
        tabs["active"] = context.pages[0]
        context.on("page", lambda page: tabs.update(active=page))  # tabs the agent opens get the focus

        timeout = float(parse_option("--timeout") or _DEFAULT_TIMEOUT)
        while "result" not in reported and time.time() - t0 < timeout and context.pages:
            try:
                context.pages[0].wait_for_timeout(50)  # pumps Playwright events (binding calls)
                if tabs.pop("front", None):
                    tabs["active"].bring_to_front()
            except Exception:
                pass
            while input_queue:
                input_id, frame, request = input_queue.pop(0)
                try:
                    _perform_input(frame, request)
                    input_results[input_id] = "{}"
                except Exception as err:
                    input_results[input_id] = json.dumps({ "error": _input_error(err) })
        latency = (time.time() - t0) * 1000

        # Freeze the agent: it must not run on pages the evaluator (re)loads.
        context.add_init_script("window.__WEBARENA_EVAL__ = true;")
        timed_out = "result" not in reported
        response = reported.get("result")
        answer, agent_error, agent_error_kind = ("Early stop: timeout", None, None) if timed_out else _normalize(response)
        page = reported.get("page") or (context.pages[-1] if context.pages else context.new_page())
        final_url = page.url  # before evaluation: program_html checks may navigate the page

        score = evaluator_router(config_path)(
            trajectory=[ create_stop_action(answer) ],  # evaluators only read the final action
            config_file=config_path,
            page=page,
            client=context.new_cdp_session(page),
        )

        if trace_dir:
            context.tracing.stop(path=str(trace_dir / f"{task_id}.zip"))
        context.close()
    finally:
        browser.close()

    error_kind = "timeout" if timed_out else agent_error_kind

    return {
        "id": task_id,
        "sites": config["sites"],
        "response": response,
        "answer": answer,
        "finalUrl": final_url,
        "success": score == 1,
        "error": error_kind is not None and error_kind not in _SUBJECT_ERROR_KINDS,
        "errorKind": error_kind,
        "latency": latency,
    }

def run_evaluation() -> None:
    global create_stop_action, get_site_comb_from_filepath, evaluator_router

    agent_paths = [ Path(p).resolve() for p in parse_option("--agent").split(",") ] if parse_option("--agent") \
        else [ _ROOT / _DEFAULT_AGENT ]
    missing = [ str(p) for p in agent_paths if not p.exists() ]
    if missing:
        raise FileNotFoundError(f"Missing agent script(s): {', '.join(missing)} (not built yet?)")
    agent_path = agent_paths[-1]
    agent_src = "\n;\n".join(p.read_text() for p in agent_paths)

    resume = parse_option("--resume")
    date_id = resume or "-".join(re.split(r"[^\d]+", datetime.now().isoformat())[:-3])
    results_dir = _RESULTS_DIR / date_id
    results_file = results_dir / f"{parse_option('--name') or agent_path.stem}.json"
    snapshot_file = results_file.with_suffix(".snapshot.json")
    trace_dir = results_dir / "traces" if parse_flag("--trace") else None
    results_dir.mkdir(parents=True, exist_ok=True)
    if trace_dir:
        trace_dir.mkdir(exist_ok=True)

    _load_env()
    os.chdir(_WEBARENA_DIR)  # WebArena uses paths relative to its root
    subprocess.run([ sys.executable, "scripts/generate_test_data.py" ], check=True, stdout=subprocess.DEVNULL)

    from browser_env.actions import create_stop_action
    from browser_env.auto_login import get_site_comb_from_filepath
    from evaluation_harness import evaluator_router
    import evaluation_harness.evaluators as wa_evaluators

    if not parse_flag("--llm-judge"):  # guard: never call OpenAI in this mode
        wa_evaluators.llm_fuzzy_match = wa_evaluators.llm_ua_match = _no_judge

    results = json.loads(results_file.read_text())["results"] if resume and results_file.exists() else []
    snapshots = json.loads(snapshot_file.read_text())["results"] if resume and snapshot_file.exists() else []
    done = { r["id"] for r in results }
    tasks = [ t for t in _select_tasks() if t not in done ]
    commit = subprocess.run([ "git", "rev-parse", "HEAD" ], capture_output=True, text=True).stdout.strip()

    echo(f"Evaluating '{agent_path.name}' on {len(tasks)} WebArena tasks -> {results_dir}", always=True)
    t0 = time.time()

    lock = threading.Lock()

    def save(result: dict) -> None:
        steps = result["response"].pop("steps", []) if isinstance(result["response"], dict) else []

        for i, step in enumerate(steps):
            if "html" in step:
                path = results_dir / "snapshots" / results_file.stem / str(result["id"]) / f"{i}.html"
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(step.pop("html"))
                step["snapshot"] = str(path.relative_to(results_dir))

        with lock:
            results.append(result)
            snapshots.append({ "id": result["id"], "steps": steps })
            snapshot_file.write_text(json.dumps({ "results": snapshots }, indent=2))
            results_file.write_text(json.dumps({  # rewritten after every task
                "agent": [ str(p) for p in agent_paths ],
                "webarena": commit,
                "date": datetime.now().isoformat(),
                "options": sys.argv[1:],
                "results": results,
            }, indent=2))

    def work(task_queue: queue.Queue) -> None:
        with sync_playwright() as pw:
            while True:
                try:
                    task_id = task_queue.get_nowait()
                except queue.Empty:
                    return
                try:
                    result = _run_task(pw, task_id, agent_src, trace_dir)
                except Exception as err:
                    print(f"[fatal] {task_id}: {err!r}")
                    echo(traceback.format_exc())
                    result = {
                        "id": task_id, "sites": _task_config(task_id)["sites"], "response": None,
                        "answer": None, "finalUrl": None, "success": False, "error": True,
                        "errorKind": "fatal", "errorMessage": repr(err), "latency": None,
                    }
                echo(f"  ({task_id}) -> {'success' if result['success'] else result['errorKind'] or 'failure'}", always=True)
                if result["errorKind"] == "requestTooLarge":
                    print(f"[harness] {task_id}: the API gateway rejected a request for its size; the result is invalid")
                save(result)

    def run_queue(task_ids: list, workers: int) -> None:
        task_queue = queue.Queue()
        for task_id in task_ids:
            task_queue.put(task_id)
        threads = [ threading.Thread(target=work, args=(task_queue,)) for _ in range(min(workers, len(task_ids))) ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

    workers = int(parse_option("--workers") or 1)
    parallel = [ t for t in tasks if workers > 1 and _is_read_only(_task_config(t)) ]
    sequential = [ t for t in tasks if t not in parallel ]
    if parallel:
        echo(f"{len(parallel)} read-only tasks with {workers} workers, then {len(sequential)} sequentially", always=True)
        run_queue(parallel, workers)
    run_queue(sequential, 1)

    successes = sum(r["success"] for r in results)
    echo(f"...done ({round(time.time() - t0)}s): {successes}/{len(results)} successful "
         f"({successes / len(results):.1%})" if results else "...no tasks", always=True)


if __name__ == "__main__":
    run_evaluation()
