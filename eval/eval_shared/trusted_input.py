import itertools
import json


# Time for an input target to become actionable (visible, stable, enabled, not covered)
_INPUT_TIMEOUT_MS = 5000
_TYPE_DELAY_MS = 20


class TrustedInput:
    """
    Trusted browser input (isTrusted: true) for the agent through Playwright, as requested via the
    __eval_input/__eval_input_result bindings (see agent.js). Requests are queued by the binding and performed by
    perform(), which the eval must call from its event loop: Playwright cannot be driven from within a binding callback.
    """

    def __init__(self, context):
        self._ids = itertools.count(1)
        self._queue: list = []
        self._results: dict = {}

        context.expose_binding("__eval_input", self._on_input)
        context.expose_binding("__eval_input_result", lambda source, input_id: self._results.pop(input_id, None))

    def _on_input(self, source, request_json):
        input_id = next(self._ids)
        self._queue.append((input_id, source["frame"], json.loads(request_json)))

        return input_id

    def perform(self) -> None:
        """Performs the queued input requests."""
        while self._queue:
            input_id, frame, request = self._queue.pop(0)
            try:
                _perform_input(frame, request)
                self._results[input_id] = "{}"
            except Exception as err:
                self._results[input_id] = json.dumps({ "error": _input_error(err) })


def _perform_input(frame, request: dict) -> None:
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
