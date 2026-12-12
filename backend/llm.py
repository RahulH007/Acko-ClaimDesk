"""Small client for the ACKO OpenAI-compatible gateway.

The rest of the agent code only needs two things:

    reply = chat(messages, tools)
    reply["content"]       # assistant text, or None when it only calls tools
    reply["tool_calls"]    # list of tool calls, or []

Environment:
    ACKO_API_KEY   required; never commit it
    AGENT_MODEL    optional; defaults to vultr/glm-5.3-flash

The client uses the Python standard library so installing the backend does not
pull in another HTTP/SDK dependency.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


def _load_local_env() -> None:
    """Fill missing environment values from backend/.env.

    Real environment variables always win, and the file is gitignored. This
    keeps the normal ``uvicorn main:app`` run working without an extra
    ``--env-file`` flag.
    """
    path = Path(__file__).resolve().parent / ".env"
    if not path.is_file():
        return

    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


_load_local_env()

BASE_URL = "https://lpu-hack.ackodev.com/openai"
DEFAULT_MODEL = "vultr/glm-5.3-flash"
TIMEOUT_SECONDS = 60

# The gateway rejects any other model name, so fail early with a clear message.
ALLOWED_MODELS = {
    "vultr/glm-5.3-flash",
    "vultr/glm-5.3",
    "vultr/deepseek-v4.1-flash-1017",
    "vultr/qwen3.8-27b",
    "vultr/qwen3.8-flash-next",
}


class LLMError(RuntimeError):
    """Raised when the gateway is misconfigured, unreachable, or returns an error."""


def chat(
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Send one chat-completion request and return the assistant reply.

    ``messages`` and ``tools`` use the OpenAI Chat Completions format. The
    returned dict always has ``role``, ``content``, ``tool_calls``,
    ``finish_reason`` and ``usage`` keys.
    """
    if not isinstance(messages, list) or not messages:
        raise ValueError("messages must be a non-empty list.")

    api_key = os.environ.get("ACKO_API_KEY", "").strip()
    if not api_key:
        raise LLMError(
            "ACKO_API_KEY is not set. Add it to the environment before using the agent."
        )

    model = (os.environ.get("AGENT_MODEL") or DEFAULT_MODEL).strip()
    if model not in ALLOWED_MODELS:
        allowed = ", ".join(sorted(ALLOWED_MODELS))
        raise LLMError(f"Unknown AGENT_MODEL '{model}'. Use one of: {allowed}.")

    payload: dict[str, Any] = {"model": model, "messages": messages}
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"

    request = urllib.request.Request(
        f"{BASE_URL.rstrip('/')}/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            raw = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        detail = _http_error_detail(exc)
        raise LLMError(f"ACKO gateway returned HTTP {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise LLMError(f"Could not reach the ACKO gateway: {exc.reason}") from exc
    except TimeoutError as exc:
        raise LLMError(
            f"The ACKO gateway did not respond within {TIMEOUT_SECONDS} seconds."
        ) from exc

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise LLMError("The ACKO gateway returned a non-JSON response.") from exc

    if not isinstance(data, dict):
        raise LLMError("The ACKO gateway returned an unexpected response.")

    if data.get("error"):
        raise LLMError(f"ACKO gateway error: {_error_message(data['error'])}")

    choices = data.get("choices")
    if not isinstance(choices, list) or not choices:
        raise LLMError("The ACKO gateway response contained no choices.")

    choice = choices[0] if isinstance(choices[0], dict) else {}
    message = choice.get("message")
    if not isinstance(message, dict):
        raise LLMError("The ACKO gateway response contained no assistant message.")

    tool_calls = message.get("tool_calls")
    if not isinstance(tool_calls, list):
        tool_calls = []

    return {
        "role": message.get("role") or "assistant",
        "content": message.get("content"),
        "tool_calls": tool_calls,
        "finish_reason": choice.get("finish_reason"),
        "usage": data.get("usage") or {},
    }


def _http_error_detail(exc: urllib.error.HTTPError) -> str:
    """Read a useful, bounded error message without leaking the API key."""
    try:
        body = exc.read().decode("utf-8", "replace")
    except Exception:
        return str(exc.reason or exc)

    try:
        parsed = json.loads(body)
    except json.JSONDecodeError:
        return body[:300]

    if isinstance(parsed, dict):
        if parsed.get("error"):
            return _error_message(parsed["error"])
        if parsed.get("detail"):
            return str(parsed["detail"])
        return json.dumps(parsed)[:300]

    return str(parsed)[:300]


def _error_message(error: Any) -> str:
    if isinstance(error, dict):
        return str(error.get("message") or error)
    return str(error)
