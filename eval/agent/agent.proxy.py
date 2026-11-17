import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from dotenv import load_dotenv

from llm_adapter import ContextOverflow, OpenAIAdapter, RequestTooLarge


_ROOT = Path(__file__).resolve().parent.parent.parent

load_dotenv(_ROOT / ".env")

_DEFAULT_MODEL = "gpt-4o"
_PORT = int(os.environ.get("AGENT_PROXY_PORT", "8087"))
_HERE = Path(__file__).resolve().parent
_INSTRUCTIONS = (_HERE / "instructions.md").read_text()
_MAX_STEPS = 30
_RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "actions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "description": { "type": "string" },
                    "action": { "type": "string", "enum": [ "click", "select", "type", "keyPress", "switchTab" ] },
                    "targetID": { "type": [ "integer", "null" ] },
                    "data": { "type": [ "string", "null" ] },
                },
                "required": [ "description", "targetID", "action", "data" ],
                "additionalProperties": False,
            },
        },
        "answer": { "type": [ "string", "null" ] },
    },
    "required": [ "actions", "answer" ],
    "additionalProperties": False,
}


def _make_adapter() -> OpenAIAdapter:
    temperature = os.environ.get("MODEL_TEMPERATURE", "0")

    return OpenAIAdapter(
        os.environ.get("MODEL_NAME") or _DEFAULT_MODEL,
        os.environ["MODEL_PROVIDER_API_KEY"],
        float(temperature) if temperature else None,
        os.environ["MODEL_PROVIDER_BASE_URL"],
    )

ADAPTER = _make_adapter()

_sessions: dict = {}
_pending_answers: dict = {}
_lock = threading.Lock()


def _render_input(intent: str, snapshot: dict, history: list, error: str = None) -> str:
    previous = "\n".join(f"{h['url']}: {json.dumps(h['actions'])}" for h in history) or "none"

    return "\n\n".join([
        f"TASK: {intent}",
        f"URL: {snapshot['url']}",
        *([ "TABS:\n" + "\n".join(f"{t['index']}: {t['url']}{' (current)' if t['active'] else ''}" for t in snapshot["tabs"]) ]
          if len(snapshot.get("tabs") or []) > 1 else []),
        f"PREVIOUS ACTIONS:\n{previous}",
        *([ f"LAST ACTION FAILED: {error}" ] if error else []),
        f"``` html\n{snapshot['html']}\n```",
    ])

def step(session: str, intent: str, snapshot: dict, error: str = None) -> dict:
    print(f"[{session[:8]}] {snapshot['url']} (~{len(snapshot['html']) // 4} tokens) ...", flush=True)

    with _lock:
        history = _sessions.setdefault(session, [])
        pending_answer = _pending_answers.pop(session, None)

        # An answer given along with actions is final once these have been performed (the agent reports back from
        # the resulting page, which may be a new one): no further model call
        if pending_answer is not None and not error:
            print(f"[{session[:8]}] {snapshot['url']} -> answer after actions: {json.dumps(pending_answer)}", flush=True)

            return { "actions": [], "answer": pending_answer, "steps": list(history) }

        if len(history) >= _MAX_STEPS:
            return { "actions": [], "answer": "", "steps": list(history) }

    output = ADAPTER.request(
        _INSTRUCTIONS,
        _render_input(intent, snapshot, history, error),
        _RESPONSE_SCHEMA
    )

    print(f"[{session[:8]}] {snapshot['url']} -> {json.dumps(output)}", flush=True)

    with _lock:
        history.append({
            "url": snapshot["url"],
            "bytes": len(snapshot["html"]),
            "html": snapshot["raw"],
            "actions": output["actions"]
        })

        # Actions first, then the answer: the agent performs the actions and reports back
        if output["answer"] is not None and output["actions"]:
            _pending_answers[session] = output["answer"]
            output = { **output, "answer": None }

        if output["answer"] is not None or not output["actions"]:
            output["steps"] = list(history)

    return output


class _Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, body: dict = None) -> None:
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

        if body is not None:
            self.send_header("Content-Type", "application/json")
        self.end_headers()
        if body is not None:
            self.wfile.write(json.dumps(body).encode())

    def do_OPTIONS(self) -> None:
        self._send(204)

    def do_POST(self) -> None:
        if self.path != "/step":
            return self._send(404, { "error": "not found" })

        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))

            output = step(data["session"], data["intent"], data["snapshot"], data.get("error"))

            self._send(200, output)
        except ContextOverflow as err:
            print(f"[proxy] context overflow: {err}", flush=True)

            self._send(413, { "error": str(err), "kind": "contextOverflow" })
        except RequestTooLarge as err:
            print(f"[proxy] request too large: {err}", flush=True)

            self._send(500, { "error": str(err), "kind": "requestTooLarge" })
        except (BrokenPipeError, ConnectionResetError):
            print(f"[proxy] client disconnected before the response", flush=True)
        except Exception as err:
            print(f"[proxy error] {err!r}")

            self._send(500, { "error": str(err) })

    def log_message(self, format, *args) -> None:
        pass


if __name__ == "__main__":
    print(f"Agent LLM proxy on http://localhost:{_PORT}/step ({ADAPTER._model})", flush=True)

    ThreadingHTTPServer(("127.0.0.1", _PORT), _Handler).serve_forever()