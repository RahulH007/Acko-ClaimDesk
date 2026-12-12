"""Bounded tool-calling loop for the ClaimDesk claim-filing assistant.

The loop gives the model one reply at a time, runs the tools it asks for, feeds
the results back, and stops after ``MAX_TURNS`` model replies. Three safety
rules are enforced here in code, not only in the prompt:

* ``file_claim`` runs only when the caller passes ``confirmed=True``. That flag
  must come from the customer's Confirm button, never from the model or from
  tool arguments. Without it the run stops with ``needs_confirmation`` and the
  draft, so the UI can ask the customer.
* On a confirmed turn, ``file_claim`` files the exact ``draft`` the caller
  passed (the one the customer reviewed), not arguments retyped by the model.
* ``preview_claim`` and ``file_claim`` stay blocked until ``lookup_policy`` has
  succeeded for that policy number in the same run.

The Level 2 engine is untouched: every tool reuses the same backend code as the
customer-facing endpoints.
"""

from __future__ import annotations

import json
import logging
from typing import Any

try:
    from . import agent_tools, llm
except ImportError:  # allows importing from inside backend/
    import agent_tools
    import llm

logger = logging.getLogger(__name__)

TODAY = "2026-12-12"
TODAY_LABEL = "Saturday, 12 December 2026"

MAX_TURNS = 6
MAX_TOOL_CALLS = 12

# Tools that read or write one policy's data. They remain blocked until
# lookup_policy has succeeded for that policy in this run.
POLICY_BOUND_TOOLS = {"preview_claim", "file_claim"}

CONFIRM_NOTE = (
    "The customer has pressed Confirm on the draft they reviewed. "
    "Call file_claim with exactly that confirmed draft and do not change any "
    "field. lookup_policy must still succeed in this turn before file_claim "
    "is allowed."
)

SYSTEM_PROMPT = f"""You are ClaimDesk's claim-filing assistant for ACKO motor insurance.

Today is {TODAY} ({TODAY_LABEL}). Use this as the current date.

Rules:
1. Never guess or invent the policy number, vehicle registration, incident date, garage, repair amount or declarations. If something is missing or unclear, ask the customer for it.
2. Ask one question at a time. End every reply with exactly one question.
3. Whenever the customer gives an incident date, confirm it back before you use it, for example: "so this was on 11 Dec?".
4. The customer is logged in. The backend verifies their policy before the chat starts and tells you its details in a system note. Never ask for the policy number or vehicle registration, and use only that policy in every claim draft.
5. Use list_garages to offer real garages and let the customer choose one. Never invent a garage id.
6. Use required_documents to say which documents the claim type needs. Never invent a document requirement.
7. Use preview_claim to check a complete draft. It saves nothing.
8. Once the draft is complete, call file_claim to hand it to the customer's Confirm step. The backend blocks the file until the customer presses Confirm, which is how the confirmation card appears. Never say a claim was filed until the API returns a claim id.
9. After file_claim returns, explain only the status and missing_documents from that API response, in plain English.
10. Never say a claim is approved, rejected, settled or paid unless the API response says so.
11. If a tool returns an error, tell the customer what is missing and ask for it. Do not retry the same call unchanged.
12. Keep replies short and in plain English.
13. If a tool fails, say in plain English what you still need from the customer. Never mention technical errors, stack traces or internal messages.
14. If the car was parked and unoccupied, there was no driver. Leave driver_had_valid_licence out or set it to true; set it to false only when an unlicensed person was driving.
15. When preview_claim returns an estimated payout, quote that number. Never calculate your own payout.
16. Documents listed in a customer's "Attached: …" line count as submitted. Include their codes in documents_submitted and never ask for them again.
17. If the chosen garage is cashless (network: true in list_garages), don't ask for a repair estimate document; the garage sends it to ACKO. You may ask for rough repair costs to show an approximate payout from preview_claim. Say the payout is approximate and that the final amount depends on the garage's estimate. Never add REPAIR_ESTIMATE to documents_submitted for this.
"""

CONFIRM_REPLY = (
    "Please check the claim details and press Confirm to file it. "
    "Nothing has been filed yet."
)
DONE_REPLY = "I've finished checking the details."
UNAVAILABLE_REPLY = (
    "I couldn't reach the claims service just now. Please try again in a moment."
)
SESSION_REPLY = (
    "We couldn't confirm your policy just now. Please log in again and retry."
)
INCOMPLETE_REPLY = (
    "I couldn't finish that in one go. Please check the details and try again."
)


def run_agent(
    messages: list[dict[str, Any]],
    confirmed: bool = False,
    draft: dict[str, Any] | None = None,
    session: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run one assisted turn and return the reply plus the full tool trace.

    ``messages`` is the customer conversation so far, in OpenAI chat format.
    Pass ``confirmed=True`` only when the customer pressed Confirm; anything
    other than the literal boolean ``True`` is treated as unconfirmed. When the
    customer confirms, ``draft`` is the exact draft they reviewed: it is added
    to the conversation so the model files those values, not a retyped guess.

    The returned dict contains:
        status   "ok" | "needs_confirmation" | "incomplete" | "error"
        reply    short customer-facing text
        messages the resumable conversation, including the system prompt
        tool_log every tool call with its input and output
        usage    summed token counts
        draft    present when status is "needs_confirmation"
        claim    the API result after a successful file_claim
    """
    conversation = _prepare_messages(messages)
    confirmed_draft: dict[str, Any] | None = None
    if confirmed is True:
        note = CONFIRM_NOTE
        if isinstance(draft, dict) and draft:
            confirmed_draft = draft
            note += (
                "\n\nThe customer confirmed this exact draft. File it unchanged:\n"
                + json.dumps(draft, ensure_ascii=False, default=str)
            )
        conversation.append({"role": "system", "content": note})

    agent_tools.reset_tool_log()
    verified: dict[str, str] = {}
    usage = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    filed: dict[str, Any] | None = None
    tool_calls_made = 0

    # The customer is logged in: verify their policy server-side every turn,
    # so the model never has to ask for it and cannot skip the check.
    session_policy: str | None = None
    if session:
        lookup = _execute_tool(
            "lookup_policy",
            {
                "policy_no": str(session.get("policy_no") or "").strip(),
                "reg_no": str(session.get("reg_no") or "").strip(),
            },
            verified,
            confirmed,
        )
        policy = (lookup["output"] or {}).get("policy")
        if lookup["output"].get("error") or not isinstance(policy, dict):
            return _result("error", SESSION_REPLY, conversation, usage, filed)
        session_policy = policy["policy_no"]
        vehicle = policy.get("vehicle") or {}
        conversation.insert(
            1,
            {
                "role": "system",
                "content": (
                    "The customer is logged in and their policy is already "
                    f"verified: policy {policy['policy_no']}, registration "
                    f"{vehicle.get('reg_no')}, car {vehicle.get('make_model')}, "
                    f"holder {policy.get('holder_first_name')}, city "
                    f"{policy.get('city')}. Use policy_no {policy['policy_no']} "
                    "in every draft. Do not call lookup_policy and never ask "
                    "for the policy number or registration."
                ),
            },
        )

    for _ in range(MAX_TURNS):
        try:
            reply = llm.chat(conversation, agent_tools.TOOL_SCHEMAS)
        except llm.LLMError as exc:
            logger.warning("Claim-filing agent stopped: %s", exc)
            return _result("error", UNAVAILABLE_REPLY, conversation, usage, filed)
        except Exception:  # never break the customer screen on an agent fault
            logger.exception("Claim-filing agent failed unexpectedly")
            return _result("error", UNAVAILABLE_REPLY, conversation, usage, filed)

        _add_usage(usage, reply.get("usage"))
        calls = _tool_calls(reply)
        content = str(reply.get("content") or "").strip()

        if not calls:
            return _result("ok", content or DONE_REPLY, conversation, usage, filed)

        conversation.append(_assistant_message(reply, calls))

        for index, call in enumerate(calls):
            tool_calls_made += 1
            if tool_calls_made > MAX_TOOL_CALLS:
                _skip_calls(conversation, calls, index)
                return _result(
                    "incomplete", INCOMPLETE_REPLY, conversation, usage, filed
                )

            name, args, args_error = _read_call(call, index)
            if args_error:
                output = {"error": args_error}
                agent_tools.record_tool_call(name or "unknown", {}, output)
                conversation.append(_tool_message(call, index, output))
                continue

            if session_policy and name in POLICY_BOUND_TOOLS:
                # Lock the chat to the logged-in policy.
                call_draft = _draft_from_args(args)
                if call_draft is not None:
                    args = {"draft": {**call_draft, "policy_no": session_policy}}
            outcome = _execute_tool(name, args, verified, confirmed, confirmed_draft)
            conversation.append(_tool_message(call, index, outcome["output"]))

            if outcome.get("needs_confirmation"):
                # Keep the transcript valid: every tool call in the batch needs
                # a matching tool message, even the ones we did not run.
                _skip_calls(conversation, calls, index + 1)
                return _result(
                    "needs_confirmation",
                    CONFIRM_REPLY,
                    conversation,
                    usage,
                    filed,
                    draft=outcome.get("draft"),
                )
            if outcome.get("filed"):
                filed = outcome["filed"]

    return _result("incomplete", INCOMPLETE_REPLY, conversation, usage, filed)


def _prepare_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Copy the caller's conversation and make sure our system prompt is first."""
    if not isinstance(messages, list) or not messages:
        raise ValueError("messages must be a non-empty list.")

    conversation: list[dict[str, Any]] = []
    for message in messages:
        if not isinstance(message, dict) or not message.get("role"):
            raise ValueError("Each message must be an object with a role.")
        conversation.append(dict(message))

    if (
        conversation[0].get("role") == "system"
        and conversation[0].get("content") == SYSTEM_PROMPT
    ):
        return conversation

    return [{"role": "system", "content": SYSTEM_PROMPT}, *conversation]


def _tool_calls(reply: dict[str, Any]) -> list[dict[str, Any]]:
    calls = reply.get("tool_calls")
    if not isinstance(calls, list):
        return []
    return [call for call in calls if isinstance(call, dict)]


def _read_call(
    call: dict[str, Any], index: int
) -> tuple[str, dict[str, Any], str | None]:
    """Read a tool call into a name and parsed arguments, or an error string."""
    function = call.get("function")
    if not isinstance(function, dict):
        function = {}

    name = str(function.get("name") or "").strip()
    if not name:
        return name, {}, "Tool name is missing."

    raw = function.get("arguments")
    if isinstance(raw, dict):
        args = raw
    elif raw in (None, ""):
        args = {}
    else:
        try:
            args = json.loads(raw)
        except (TypeError, json.JSONDecodeError):
            return name, {}, "Arguments must be valid JSON."
        if not isinstance(args, dict):
            return name, {}, "Arguments must be a JSON object."

    return name, args, None


def _assistant_message(
    reply: dict[str, Any], calls: list[dict[str, Any]]
) -> dict[str, Any]:
    content = reply.get("content")
    return {
        "role": "assistant",
        "content": content if isinstance(content, str) else "",
        "tool_calls": calls,
    }


def _tool_message(
    call: dict[str, Any],
    index: int,
    output: dict[str, Any],
) -> dict[str, Any]:
    call_id = str(call.get("id") or f"call_{index}")
    return {
        "role": "tool",
        "tool_call_id": call_id,
        "content": json.dumps(output, ensure_ascii=False, default=str),
    }


def _skip_calls(
    conversation: list[dict[str, Any]],
    calls: list[dict[str, Any]],
    start: int,
) -> None:
    """Answer the calls we did not run so the chat transcript stays valid."""
    for offset in range(start, len(calls)):
        call = calls[offset]
        name, args, _ = _read_call(call, offset)
        output = {
            "status": "skipped",
            "message": "Not run because this turn stopped early.",
        }
        agent_tools.record_tool_call(name or "unknown", args, output)
        conversation.append(_tool_message(call, offset, output))


def _draft_from_args(args: dict[str, Any]) -> dict[str, Any] | None:
    """Accept ``{"draft": {...}}``, top-level draft fields, or a JSON string.

    Some models flatten a nested object in their tool arguments, or send it as
    a JSON string. Normalising every shape is what makes the tool call work.
    """
    draft = args.get("draft")
    if isinstance(draft, str):
        try:
            draft = json.loads(draft)
        except (TypeError, json.JSONDecodeError):
            return None

    if isinstance(draft, dict):
        return dict(draft)

    if any(key in args for key in ("policy_no", "claim_type", "incident_date")):
        return {key: value for key, value in args.items() if key != "confirmed"}

    return None


def _execute_tool(
    name: str,
    args: dict[str, Any],
    verified: dict[str, str],
    confirmed: bool,
    confirmed_draft: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run one tool, applying the hard rules before any backend code is called."""
    if name not in agent_tools.TOOL_FUNCTIONS:
        output = {"error": f"Unknown tool '{name}'."}
        agent_tools.record_tool_call(name, args, output)
        return {"output": output}

    # Hard rule 1: money-moving tool, customer confirmation only.
    if name == "file_claim" and confirmed is not True:
        draft = _draft_from_args(args)
        output = {
            "status": "needs_confirmation",
            "draft": draft,
            "message": (
                "The customer must press Confirm before this claim can be filed."
            ),
        }
        agent_tools.record_tool_call(name, args, output)
        return {"output": output, "needs_confirmation": True, "draft": draft}

    # Hard rule 2: on a confirmed turn, file the exact draft the customer
    # reviewed, never a re-typed version. The model's args are ignored here.
    if name == "file_claim" and confirmed_draft:
        call_args = {"draft": {**confirmed_draft}}
    else:
        call_args = dict(args)

    # Hard rule 3: no policy data before a successful lookup for that policy.
    if name in POLICY_BOUND_TOOLS:
        draft = _draft_from_args(call_args)
        if draft is None:
            output = {
                "error": (
                    "Send the claim draft as a JSON object with policy_no, "
                    "claim_type and incident_date."
                )
            }
            agent_tools.record_tool_call(name, call_args, output)
            return {"output": output}

        policy_no = str(draft.get("policy_no") or "").strip()
        canonical = verified.get(policy_no.upper())
        if canonical is None:
            output = {
                "error": (
                    "Call lookup_policy with this policy number and the "
                    "vehicle registration before using its data."
                )
            }
            agent_tools.record_tool_call(name, call_args, output)
            return {"output": output}

        draft = {**draft, "policy_no": canonical}
        if name == "file_claim":
            # The model cannot smuggle its own confirmation flag into the call.
            draft.pop("confirmed", None)
        call_args = {"draft": draft}

    try:
        output = agent_tools.TOOL_FUNCTIONS[name](**call_args)
    except TypeError as exc:
        output = {"error": f"Invalid arguments for {name}: {exc}"}
        agent_tools.record_tool_call(name, call_args, output)
        return {"output": output}
    except Exception:
        logger.exception("Claim-filing tool %s failed", name)
        output = {"error": "That tool could not complete the request."}
        agent_tools.record_tool_call(name, call_args, output)
        return {"output": output}

    if not isinstance(output, dict):
        output = {"result": output}

    if name == "lookup_policy" and not output.get("error"):
        policy = output.get("policy")
        policy = policy if isinstance(policy, dict) else {}
        returned = str(policy.get("policy_no") or "").strip()
        requested = str(call_args.get("policy_no") or "").strip()
        if returned and returned.upper() == requested.upper():
            verified[returned.upper()] = returned

    filed = output if name == "file_claim" and not output.get("error") else None
    return {"output": output, "filed": filed}


def _add_usage(total: dict[str, int], usage: Any) -> None:
    if not isinstance(usage, dict):
        return
    for key in total:
        try:
            total[key] += int(usage.get(key) or 0)
        except (TypeError, ValueError):
            continue


def _result(
    status: str,
    reply: str,
    conversation: list[dict[str, Any]],
    usage: dict[str, int],
    filed: dict[str, Any] | None,
    draft: dict[str, Any] | None = None,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "status": status,
        "reply": reply,
        "messages": conversation,
        "tool_log": agent_tools.get_tool_log(),
        "usage": usage,
    }
    if draft is not None:
        result["draft"] = draft
    if filed is not None:
        result["claim"] = filed
    return result
