"""Tools the claim-filing assistant can call.

Each function reuses the existing backend endpoint logic rather than writing
SQL. Every call appends ``{name, input, output}`` to ``TOOL_LOG`` so the agent
loop can show exactly what it checked or changed.

The JSON schemas are in ``TOOL_SCHEMAS`` and use the OpenAI tool-calling shape.
"""

from __future__ import annotations

import logging
from typing import Any, Callable

from fastapi import HTTPException

try:
    from .engine import REQUIRED_DOCUMENTS
except ImportError:  # allows importing from inside backend/
    from engine import REQUIRED_DOCUMENTS

logger = logging.getLogger(__name__)

TOOL_LOG: list[dict[str, Any]] = []

CLAIM_TYPES = ["accident", "theft", "flood", "glass"]
DOCUMENT_CODES = [
    "RC",
    "DRIVING_LICENCE",
    "REPAIR_ESTIMATE",
    "PHOTOS",
    "FIR",
    "BOTH_KEYS",
]
PART_TYPES = [
    "metal",
    "plastic",
    "rubber",
    "fibreglass",
    "glass",
    "paint",
    "labour",
]


def _backend():
    """Import the FastAPI module lazily to avoid an import cycle."""
    try:
        from . import main
    except ImportError:
        import main
    return main


def _run_tool(
    name: str,
    tool_input: dict[str, Any],
    call: Callable[[], dict[str, Any]],
) -> dict[str, Any]:
    """Run one tool, normalise failures into a result dict, and log it."""
    try:
        output = call()
    except HTTPException as exc:
        output = {"error": exc.detail, "status_code": exc.status_code}
    except ValueError as exc:  # expected bad model input, not a code fault
        output = {"error": str(exc) or exc.__class__.__name__}
    except Exception as exc:  # keep the agent loop alive on unexpected failures
        logger.exception("Agent tool %s failed", name)
        output = {"error": str(exc) or exc.__class__.__name__}

    record_tool_call(name, tool_input, output)
    return output


def record_tool_call(
    name: str, tool_input: dict[str, Any], output: dict[str, Any]
) -> None:
    """Log a tool call the agent loop handled itself, such as a block."""
    TOOL_LOG.append({"name": name, "input": tool_input, "output": output})


def reset_tool_log() -> None:
    """Clear the log before a new agent run."""
    TOOL_LOG.clear()


def get_tool_log() -> list[dict[str, Any]]:
    """Return a snapshot of the tool log."""
    return list(TOOL_LOG)


def lookup_policy(policy_no: str, reg_no: str) -> dict[str, Any]:
    """Find a policy and its claims, exactly like POST /api/policies/lookup."""
    tool_input = {"policy_no": policy_no, "reg_no": reg_no}
    return _run_tool(
        "lookup_policy",
        tool_input,
        lambda: _backend().lookup_policy(tool_input),
    )


def list_garages(city: str | None = None) -> dict[str, Any]:
    """List garages, optionally filtered to a city."""
    tool_input: dict[str, Any] = {}
    if city is not None:
        tool_input["city"] = city

    def call() -> dict[str, Any]:
        garages = _backend().get_garages().get("garages", [])
        if city is not None:
            wanted = str(city).strip().casefold()
            garages = [
                garage
                for garage in garages
                if str(garage.get("city") or "").strip().casefold() == wanted
            ]
        return {"garages": garages}

    return _run_tool("list_garages", tool_input, call)


def required_documents(claim_type: str) -> dict[str, Any]:
    """Return the B1 document list for a claim type."""
    claim_type = str(claim_type or "").strip().lower()
    tool_input = {"claim_type": claim_type}

    def call() -> dict[str, Any]:
        if claim_type not in REQUIRED_DOCUMENTS:
            supported = ", ".join(CLAIM_TYPES)
            raise ValueError(
                f"Unknown claim type '{claim_type}'. Use one of: {supported}."
            )
        documents = list(REQUIRED_DOCUMENTS[claim_type])
        labels = {
            code: _backend().DOCUMENT_LABELS.get(
                code, code.replace("_", " ").title()
            )
            for code in documents
        }
        return {
            "claim_type": claim_type,
            "documents": documents,
            "labels": labels,
        }

    return _run_tool("required_documents", tool_input, call)


def preview_claim(draft: dict[str, Any]) -> dict[str, Any]:
    """Run triage and payout on a draft without saving anything."""
    return _run_tool(
        "preview_claim",
        {"draft": draft},
        lambda: _backend().preview_claim(draft),
    )


def file_claim(draft: dict[str, Any]) -> dict[str, Any]:
    """File a claim through the existing endpoint and return its triage result.

    The agent should call this only after the customer has confirmed the draft.
    """
    return _run_tool(
        "file_claim",
        {"draft": draft},
        lambda: _backend().file_claim(draft),
    )


def _draft_properties() -> dict[str, Any]:
    return {
        "policy_no": {
            "type": "string",
            "description": "Policy number, for example MP-1001.",
        },
        "claim_type": {
            "type": "string",
            "enum": CLAIM_TYPES,
            "description": "Type of motor claim.",
        },
        "incident_date": {
            "type": "string",
            "description": "Incident date in YYYY-MM-DD format.",
        },
        "reported_at": {
            "type": "string",
            "description": (
                "Optional report timestamp in YYYY-MM-DDTHH:MM:SS format. "
                "Defaults to the current demo time."
            ),
        },
        "garage_id": {
            "type": "string",
            "description": "Garage id from list_garages, for example G-01.",
        },
        "description": {
            "type": "string",
            "description": "The customer's own description of what happened.",
        },
        "declarations": {
            "type": "object",
            "properties": {
                "driver_had_valid_licence": {"type": "boolean"},
                "alcohol_involved": {"type": "boolean"},
                "commercial_use": {"type": "boolean"},
                "cause": {
                    "type": "string",
                    "description": (
                        "Cause, for example collision, theft, flood, "
                        "mechanical breakdown, or wear and tear."
                    ),
                },
            },
            "additionalProperties": False,
            "description": "The customer's declarations for triage and exclusions.",
        },
        "documents_submitted": {
            "type": "array",
            "items": {"type": "string", "enum": DOCUMENT_CODES},
            "description": "Document codes the customer has already sent.",
        },
        "estimate": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "item": {
                        "type": "string",
                        "description": "Part or work item, for example Rear bumper.",
                    },
                    "part_type": {"type": "string", "enum": PART_TYPES},
                    "amount_inr": {
                        "type": "number",
                        "minimum": 0,
                        "description": "Gross amount for this line in rupees.",
                    },
                },
                "required": ["item", "part_type", "amount_inr"],
                "additionalProperties": False,
            },
            "description": "Repair estimate lines supplied by the garage or customer.",
        },
    }


def _draft_schema(
    require_garage: bool,
    allow_claim_id: bool,
    require_complete: bool = False,
) -> dict[str, Any]:
    required = ["policy_no", "claim_type", "incident_date"]
    if require_garage:
        required.append("garage_id")
    if require_complete:
        required.extend(["declarations", "documents_submitted", "estimate"])

    properties = _draft_properties()
    if allow_claim_id:
        properties["claim_id"] = {
            "type": "string",
            "description": "Optional; omit to let the backend assign the next id.",
        }

    return {
        "type": "object",
        "properties": properties,
        "required": required,
        "additionalProperties": False,
    }


TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "lookup_policy",
            "description": (
                "Find a policy and its existing claims using the policy number "
                "and vehicle registration. Use this before quoting cover or "
                "filing a claim."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "policy_no": {
                        "type": "string",
                        "description": "Policy number, for example MP-1001.",
                    },
                    "reg_no": {
                        "type": "string",
                        "description": (
                            "Vehicle registration, for example KA-01-AB-1234."
                        ),
                    },
                },
                "required": ["policy_no", "reg_no"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_garages",
            "description": (
                "List repair garages and whether each is in the cashless "
                "network. Optionally filter by city."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "city": {
                        "type": "string",
                        "description": "Optional city, for example Bengaluru.",
                    }
                },
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "required_documents",
            "description": (
                "Return the documents required for a claim type, using the "
                "B1 claims ops table."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "claim_type": {
                        "type": "string",
                        "enum": CLAIM_TYPES,
                        "description": "Type of motor claim.",
                    }
                },
                "required": ["claim_type"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "preview_claim",
            "description": (
                "Run triage and payout on a draft without saving anything. "
                "Use it to check missing documents, flags, the recommended "
                "status and the estimated payout before filing."
            ),
            "parameters": _draft_schema(require_garage=False, allow_claim_id=False),
        },
    },
    {
        "type": "function",
        "function": {
            "name": "file_claim",
            "description": (
                "File a claim through the existing API and return its claim id "
                "and triage result. Call this only after the customer has "
                "confirmed the draft details."
            ),
            "parameters": _draft_schema(
                require_garage=True,
                allow_claim_id=True,
                require_complete=True,
            ),
        },
    },
]


TOOL_FUNCTIONS: dict[str, Callable[..., dict[str, Any]]] = {
    "lookup_policy": lookup_policy,
    "list_garages": list_garages,
    "required_documents": required_documents,
    "preview_claim": preview_claim,
    "file_claim": file_claim,
}
