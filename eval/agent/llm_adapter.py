import http.client
import json
import os
import shutil
import time
import urllib.parse
from pathlib import Path
from typing import Optional


class Logger:
    _LOGS_DIR = Path(__file__).resolve().parent.parent / "logs"

    def __init__(self, directory: str, clean_dir: bool = True):
        self._path = self._LOGS_DIR / directory

        if clean_dir and self._path.exists():
            shutil.rmtree(self._path, ignore_errors=True)

        self._path.mkdir(parents=True, exist_ok=True)

    def write(self, filename: str, data: str) -> None:
        (self._path / filename).write_text(data)


# Transient failures are retried with exponential backoff: 2, 4, 8, 16, 32s
_RETRY_ATTEMPTS = 6
_RETRY_BASE_DELAY_S = 2
_RETRY_STATUS_CODES = { 408, 409, 425, 429, 500, 502, 503, 504, 529 }
_OVERFLOW_PHRASES = (
    "context length", "context_length", "context window", "maximum context", "too many tokens",
    "prompt is too long", "input is too long"
)


class ContextOverflow(Exception):
    """Raised when a request exceeds the model's context window, e.g., due to a large snapshot."""


class RequestTooLarge(Exception):
    """Raised when a gateway in front of the model rejects a request body for its size: a limit of the setup, not
    of the model, so no subject should be scored for it."""


class TransientError(Exception):
    """Raised for failures that may pass on a retry (network errors, rate limits, server errors)."""


class LLMAdapter:
    _logger = None
    _request_count = 0

    @classmethod
    def _get_logger(cls):
        if cls._logger is None:
            cls._logger = Logger("llm")

        return cls._logger

    def create_request(self, instructions: str, input_text: str, schema: Optional[dict]):
        raise NotImplementedError("create_request() not implemented")

    def create_response(self, req):
        raise NotImplementedError("create_response() not implemented")

    def request(self, instructions: str, input_text: str, schema: Optional[dict] = None):
        req = self.create_request(instructions, input_text, schema)
        res = self.create_response(req)

        LLMAdapter._get_logger().write(
            f"{os.getpid()}.{LLMAdapter._request_count}.txt",
            "\n".join([
                "REQUEST:",
                json.dumps(req, indent=2, default=str),
                "-" * 10,
                "RESPONSE:",
                json.dumps(res, indent=2, default=str),
            ]),
        )
        LLMAdapter._request_count += 1

        return res


class OpenAIAdapter(LLMAdapter):
    def __init__(self, model: str, api_key: str, temperature: Optional[float] = 0.0,
                 base_url: Optional[str] = None):
        super().__init__()

        self._model = model
        self._key = api_key
        self._temperature = temperature
        self._base_url = (base_url or "https://api.openai.com/v1").rstrip("/")
        self._send_no_cache = True

    def create_request(self, instructions, input_text, schema):
        req = {
            "model": self._model,
            "messages": [
                {"role": "system", "content": instructions},
                {"role": "user", "content": input_text},
            ],
        }
        if self._temperature is not None:
            req["temperature"] = self._temperature
        if schema:
            req["response_format"] = {
                "type": "json_schema",
                "json_schema": {
                    "name": "output",
                    "schema": schema,
                    "strict": True
                }
            }
        if self._send_no_cache:
            req["cache"] = {
                "no-cache": True,
                "no-store": True
            }

        return req

    def _post(self, payload: bytes) -> tuple:
        """POST a request body: (status, response body). A server may reject a body before reading it all (e.g., a
        gateway's size limit) and close the connection mid-upload; its response is read regardless."""
        url = urllib.parse.urlsplit(f"{self._base_url}/chat/completions")
        connection_class = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
        connection = connection_class(url.netloc, timeout=300)

        try:
            connection.putrequest("POST", url.path + (f"?{url.query}" if url.query else ""))
            connection.putheader("Authorization", f"Bearer {self._key}")
            connection.putheader("Content-Type", "application/json")
            connection.putheader("Content-Length", str(len(payload)))
            connection.endheaders()

            send_error = None
            try:
                connection.send(payload)
            except (BrokenPipeError, ConnectionResetError) as err:
                send_error = err

            try:
                http_res = connection.getresponse()

                return http_res.status, http_res.read().decode(errors="replace")
            except (OSError, http.client.HTTPException) as err:
                raise TransientError(f"connection failed: {send_error or err!r} ({len(payload)} bytes)")
        except (OSError, http.client.HTTPException) as err:
            raise TransientError(f"connection failed: {err!r}")
        finally:
            connection.close()

    def _send(self, req) -> dict:
        payload = json.dumps(req, ensure_ascii=False).encode()  # non-ASCII as is, not 6-byte escapes
        status, body = self._post(payload)

        if status == 200:
            return json.loads(body)

        if status == 400 and "cache" in req and "cache" in body:
            self._send_no_cache = False
            req.pop("cache")

            return self._send(req)

        if status == 413:
            raise RequestTooLarge(f"API gateway rejects request bodies of {len(payload)} bytes (413); "
                                  "raise its limit or use an endpoint without one")
        if status == 400 and any(phrase in body.lower() for phrase in _OVERFLOW_PHRASES):
            raise ContextOverflow(f"API {status}: {body[:300]}")
        if status in _RETRY_STATUS_CODES:
            raise TransientError(f"API {status}: {body[:300]}")

        raise RuntimeError(f"API {status}: {body[:500]}")

    def create_response(self, req):
        for attempt in range(1, _RETRY_ATTEMPTS + 1):
            try:
                res = self._send(req)

                break
            except TransientError as err:
                if attempt == _RETRY_ATTEMPTS:
                    raise RuntimeError(f"{err} (after {attempt} attempts)")

                delay = _RETRY_BASE_DELAY_S * 2 ** (attempt - 1)

                print(f"[llm] {err}; retry in {delay}s ({attempt}/{_RETRY_ATTEMPTS - 1})", flush=True)

                time.sleep(delay)

        print(f"[llm] usage {json.dumps(res.get('usage'))}", flush=True)

        text = res["choices"][0]["message"].get("content")

        if "response_format" not in req:
            return text

        try:
            return json.loads(text)
        except (TypeError, json.JSONDecodeError):
            raise RuntimeError(f"OpenAI output is not valid JSON (refusal/length): {(text or json.dumps(res['choices'][0]))[:500]}")
