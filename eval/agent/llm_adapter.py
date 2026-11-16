import json
import os
import shutil
from pathlib import Path
from typing import Optional

import urllib.error
import urllib.request


class Logger:
    _LOGS_DIR = Path(__file__).resolve().parent.parent / "logs"

    def __init__(self, directory: str, clean_dir: bool = True):
        self._path = self._LOGS_DIR / directory

        if clean_dir and self._path.exists():
            shutil.rmtree(self._path, ignore_errors=True)

        self._path.mkdir(parents=True, exist_ok=True)

    def write(self, filename: str, data: str) -> None:
        (self._path / filename).write_text(data)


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

    def create_response(self, req):
        http_req = urllib.request.Request(
            f"{self._base_url}/chat/completions",
            data=json.dumps(req).encode(),
            headers={"Authorization": f"Bearer {self._key}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(http_req, timeout=300) as http_res:
                res = json.loads(http_res.read())
        except urllib.error.HTTPError as err:
            body = err.read().decode(errors="replace")

            if err.code == 400 and "cache" in req and "cache" in body:
                self._send_no_cache = False
                req.pop("cache")

                return self.create_response(req)

            raise RuntimeError(f"OpenAI API {err.code}: {body[:500]}")

        print(f"[llm] usage {json.dumps(res.get('usage'))}", flush=True)

        text = res["choices"][0]["message"].get("content")

        if "response_format" not in req:
            return text

        try:
            return json.loads(text)
        except (TypeError, json.JSONDecodeError):
            raise RuntimeError(f"OpenAI output is not valid JSON (refusal/length): {(text or json.dumps(res['choices'][0]))[:500]}")
