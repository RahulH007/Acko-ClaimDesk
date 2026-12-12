"""ClaimDesk FastAPI backend."""

import json
import logging
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

try:
    from .database import (
        apply_claim_update,
        claim_exists,
        connect,
        count_unread_notifications,
        decode_garage,
        decode_policy,
        fetch_all_garages,
        fetch_audit,
        fetch_claim,
        fetch_customer_notifications,
        fetch_outbox,
        list_claims,
        fetch_claims_for_policy,
        fetch_garage,
        fetch_policy,
        init_db,
        mark_all_notifications_read,
        mark_notification_read,
        next_claim_id,
        reset_db,
        save_evaluated_claim,
    )
    from .agent import run_agent
    from .engine import evaluate_claim
except ImportError:  # allows `uvicorn main:app` from inside backend/
    from database import (
        apply_claim_update,
        claim_exists,
        connect,
        count_unread_notifications,
        decode_garage,
        decode_policy,
        fetch_all_garages,
        fetch_audit,
        fetch_claim,
        fetch_customer_notifications,
        fetch_outbox,
        list_claims,
        fetch_claims_for_policy,
        fetch_garage,
        fetch_policy,
        init_db,
        mark_all_notifications_read,
        mark_notification_read,
        next_claim_id,
        reset_db,
        save_evaluated_claim,
    )
    from agent import run_agent
    from engine import evaluate_claim

logger = logging.getLogger("uvicorn.error")
IST = timezone(timedelta(hours=5, minutes=30))

# The synthetic buildathon scenario is set at 18:00 IST on 12 Dec 2026,
# which is the reference point behind the product note's "57h" example.
# Use that as the earliest clock so seeded ages don't drift earlier.
DEMO_NOW = datetime(2026, 12, 12, 18, 0, 0)


@asynccontextmanager
async def lifespan(app: FastAPI):
    counts = init_db()
    logger.info(
        "Database ready: %d policies, %d garages, %d claims",
        counts["policies"],
        counts["garages"],
        counts["claims"],
    )
    yield


app = FastAPI(title="ClaimDesk API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:3001"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health():
    conn = connect()
    try:
        conn.execute("SELECT 1")
    finally:
        conn.close()
    return {"status": "ok"}


@app.post("/api/admin/reset")
def reset():
    reset_db()
    return {"ok": True}


SLA_REVIEW_STATUSES = {"MANUAL_REVIEW", "SENIOR_REVIEW"}

SLA_STATUS_LABELS = {
    "MANUAL_REVIEW": "manual review",
    "SENIOR_REVIEW": "senior review",
}


def _parse_sla_now(body: dict) -> tuple[datetime, str]:
    raw = str(body.get("now") or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail='Pass the run time as {"now": "YYYY-MM-DDTHH:MM:SS"}.')
    try:
        now = datetime.fromisoformat(raw)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail='now must be an IST timestamp like "2026-12-12T18:00:00".',
        ) from None
    if now.tzinfo is not None:
        now = now.replace(tzinfo=None)
    return now, now.isoformat(timespec="seconds")


def _sla_reference(claim: dict) -> tuple[datetime | None, str]:
    """Last reminder if one was sent, otherwise when the status last changed."""
    if claim.get("last_reminder_at"):
        return _parse_sla_timestamp(claim["last_reminder_at"]), "last reminder"
    return _parse_sla_timestamp(claim.get("status_updated_at")), "status change"


def _parse_sla_timestamp(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return parsed.replace(tzinfo=None) if parsed.tzinfo is not None else parsed


def _sla_elapsed_hours(claim: dict, now: datetime) -> tuple[float | None, str]:
    since, label = _sla_reference(claim)
    if since is None:
        return None, label
    return (now - since).total_seconds() / 3600, label


@app.post("/api/admin/run-sla")
@app.post("/admin/run-sla", include_in_schema=False)
def run_sla(body: dict):
    """Apply the B5 SLA rules S1–S3 as of the given now, not the wall clock."""
    now, now_iso = _parse_sla_now(body)
    actions: list[dict] = []

    for claim in list_claims():
        claim_id = claim["claim_id"]
        status = claim["status"]
        reminders = int(claim.get("reminders_sent") or 0)
        elapsed, reference = _sla_elapsed_hours(claim, now)
        status_since = _parse_sla_timestamp(claim.get("status_updated_at"))
        status_hours = (
            (now - status_since).total_seconds() / 3600
            if status_since is not None
            else None
        )

        if status == "DOCS_PENDING" and reminders < 3:
            # S1: 72 hours since the last reminder (or since the status change).
            if elapsed is not None and elapsed >= 72:
                missing = claim.get("missing_documents") or []
                if not missing:
                    missing = _assessment(claim)["missing_documents"]
                if missing:
                    labels = ", ".join(
                        DOCUMENT_LABELS.get(code, code) for code in missing
                    )
                    text = (
                        f"Reminder: claim {claim_id} still needs these documents: "
                        f"{labels}."
                    )
                else:
                    text = f"Reminder: claim {claim_id} is still waiting for documents."
                apply_claim_update(
                    claim_id,
                    at=now_iso,
                    actor="sla",
                    fields={
                        "reminders_sent": reminders + 1,
                        "last_reminder_at": now_iso,
                    },
                    old_status=status,
                    new_status=status,
                    note=(
                        f"S1: {elapsed:.0f}h since the {reference}; "
                        f"reminder {reminders + 1} of 3 sent."
                    ),
                    outbox_messages=[
                        {"recipient": "customer", "template": "REMINDER", "message": text}
                    ],
                )
                actions.append({"claim_id": claim_id, "action": "REMINDER_SENT"})
            continue

        if status == "DOCS_PENDING" and reminders >= 3:
            # S2: all three reminders sent and 15 days since the status change.
            if status_hours is not None and status_hours >= 15 * 24:
                apply_claim_update(
                    claim_id,
                    at=now_iso,
                    actor="sla",
                    fields={"status": "AUTO_CLOSED", "status_updated_at": now_iso},
                    old_status=status,
                    new_status="AUTO_CLOSED",
                    note=(
                        f"S2: 3 reminders sent and {status_hours / 24:.0f} days since "
                        "the status change; claim auto-closed."
                    ),
                    outbox_messages=[
                        {
                            "recipient": "customer",
                            "template": "AUTO_CLOSED",
                            "message": (
                                f"Claim {claim_id} is closed because we didn't receive "
                                "the documents we asked for. You can file a new claim "
                                "if something else happens."
                            ),
                        }
                    ],
                )
                actions.append({"claim_id": claim_id, "action": "AUTO_CLOSED"})
            continue

        if status in SLA_REVIEW_STATUSES and elapsed is not None and elapsed > 48:
            # S3: alert the ops lead; the claim stays where it is.
            label = SLA_STATUS_LABELS.get(status, status.lower())
            apply_claim_update(
                claim_id,
                at=now_iso,
                actor="sla",
                fields={},
                old_status=status,
                new_status=status,
                note=f"S3: {elapsed:.0f}h in {label}; SLA breach raised.",
                outbox_messages=[
                    {
                        "recipient": "ops_lead",
                        "template": "SLA_BREACH",
                        "message": (
                            f"Claim {claim_id} has been in {label} for "
                            f"{elapsed:.0f} hours — past the 48-hour SLA."
                        ),
                    }
                ],
            )
            actions.append({"claim_id": claim_id, "action": "SLA_BREACH"})

    return {"actions": actions}


@app.post("/api/claims")
def file_claim(claim: dict):
    policy_no = str(claim.get("policy_no") or "").strip()
    policy = fetch_policy(policy_no) if policy_no else None
    if policy is None:
        raise HTTPException(status_code=400, detail=f"Unknown policy: {policy_no}")

    garage_id = str(claim.get("garage_id") or "").strip()
    garage = fetch_garage(garage_id) if garage_id else None
    if garage is None:
        raise HTTPException(status_code=400, detail=f"Unknown garage: {garage_id}")

    claim_type = str(claim.get("claim_type") or "").strip().lower()
    if not claim_type:
        raise HTTPException(status_code=400, detail="claim_type is required")
    if not claim.get("incident_date"):
        raise HTTPException(status_code=400, detail="incident_date is required")

    _validate_estimate_parts({**claim, "claim_type": claim_type})

    claim_id = str(claim.get("claim_id") or "").strip()
    if claim_id and claim_exists(claim_id):
        raise HTTPException(
            status_code=400, detail=f"Claim already exists: {claim_id}"
        )
    if not claim_id:
        claim_id = next_claim_id()

    now = _now_ist()
    normalized = {
        **claim,
        "claim_id": claim_id,
        "policy_no": policy_no,
        "claim_type": claim_type,
        "garage_id": garage_id,
        "reported_at": claim.get("reported_at") or now,
    }

    result = evaluate_claim(
        normalized,
        policy,
        garage,
        fetch_claims_for_policy(policy_no),
    )
    reasons = result["reasons"]
    messages = _outbox_messages(result, normalized, policy, now)

    try:
        save_evaluated_claim(normalized, result, reasons, messages, now)
    except sqlite3.IntegrityError as exc:
        raise HTTPException(
            status_code=400, detail=f"Claim already exists: {claim_id}"
        ) from exc

    return {
        "claim_id": claim_id,
        "status": result["status"],
        "flags": result["flags"],
        "estimated_payable_inr": result["estimated_payable_inr"],
        "missing_documents": result["missing_documents"],
        "notifications": result["notifications"],
    }


def _now_naive() -> datetime:
    return max(datetime.now(IST).replace(tzinfo=None), DEMO_NOW)


def _now_ist() -> str:
    return _now_naive().isoformat(timespec="seconds")


DOCUMENT_LABELS = {
    "RC": "registration certificate",
    "DRIVING_LICENCE": "driving licence",
    "REPAIR_ESTIMATE": "repair estimate",
    "PHOTOS": "photos of the damage",
    "FIR": "FIR copy",
    "BOTH_KEYS": "both car keys",
}


def _outbox_messages(
    result: dict, claim: dict, policy: dict, at: str
) -> list[dict]:
    claim_id = claim["claim_id"]
    payout = result["estimated_payable_inr"]
    messages = []

    for template in result["notifications"]:
        if template == "ACK":
            text = f"We received claim {claim_id}. We'll keep you updated."
        elif template == "DOCS_MISSING":
            missing = ", ".join(
                DOCUMENT_LABELS.get(code, code)
                for code in result["missing_documents"]
            )
            text = f"Claim {claim_id} needs more documents: {missing}."
        elif template == "APPROVED":
            text = f"Claim {claim_id} was approved for ₹{payout:,}."
        elif template == "NCB_ADVISORY":
            stake = _ncb_at_stake(policy)
            text = (
                f"Claim {claim_id} has an estimated payout of ₹{payout:,}, "
                f"which is less than the no-claim bonus at stake (₹{stake:,}). "
                "Tell us whether you want to proceed."
            )
        else:
            text = template

        messages.append(
            {
                "recipient": "customer",
                "template": template,
                "message": text,
            }
        )

    return messages


def _ncb_at_stake(policy: dict) -> int:
    percent = Decimal(str(policy.get("ncb_percent") or 0))
    premium = Decimal(str(policy.get("base_od_premium_inr") or 0))
    return int(
        (percent * premium / Decimal(100)).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )


# --- Endpoints for the customer app (:3000) and ops app (:3001) --------------

APPROVED_STATUSES = {"FAST_TRACK_APPROVED", "APPROVED", "SETTLED"}
CLOSED_STATUSES = {"SETTLED", "REJECTED", "AUTO_CLOSED", "WITHDRAWN"}
REVIEW_STATUSES = {"MANUAL_REVIEW", "SENIOR_REVIEW"}

# Ops may only make these moves. Everything else is rejected with a 400.
OPS_TRANSITIONS = {
    "REJECT_RECOMMENDED": ["REJECTED", "MANUAL_REVIEW"],
    "MANUAL_REVIEW": ["APPROVED", "REJECTED", "DOCS_PENDING"],
    "SENIOR_REVIEW": ["APPROVED", "REJECTED", "DOCS_PENDING"],
    "DOCS_PENDING": ["MANUAL_REVIEW", "REJECTED"],
    "APPROVED": ["SETTLED"],
    "FAST_TRACK_APPROVED": ["SETTLED"],
}

VALID_PART_TYPES = {
    "metal",
    "plastic",
    "rubber",
    "fibreglass",
    "glass",
    "paint",
    "labour",
}


def _validate_estimate_parts(claim: dict) -> None:
    """Reject unknown estimate part types (theft claims have no repair parts)."""
    claim_type = str(claim.get("claim_type") or "").strip().lower()
    if claim_type == "theft":
        return

    estimate = claim.get("estimate")
    if estimate is None:
        return
    if not isinstance(estimate, list):
        raise HTTPException(
            status_code=400, detail="estimate must be a list of estimate lines."
        )

    allowed = ", ".join(sorted(VALID_PART_TYPES))
    for index, line in enumerate(estimate, start=1):
        if not isinstance(line, dict):
            raise HTTPException(
                status_code=400,
                detail=f"Estimate line {index} must be an object with a part_type.",
            )
        part_type = str(line.get("part_type") or "").strip().lower()
        if part_type not in VALID_PART_TYPES:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Estimate line {index} has an unknown part_type "
                    f"'{part_type or 'missing'}'. Use one of: {allowed}."
                ),
            )


def _normalise_reg(value: str) -> str:
    return "".join(ch for ch in str(value or "").upper() if ch.isalnum())


def _hours_since(timestamp: str | None, now: datetime) -> float | None:
    if not timestamp:
        return None
    try:
        then = datetime.fromisoformat(str(timestamp))
    except ValueError:
        return None
    return round((now - then).total_seconds() / 3600, 1)


def _assessment(claim: dict) -> dict:
    """Re-run the engine on a stored claim to get its payout breakdown."""
    policy = fetch_policy(claim["policy_no"])
    garage = fetch_garage(claim.get("garage_id") or "")
    others = [
        c for c in fetch_claims_for_policy(claim["policy_no"])
        if c["claim_id"] != claim["claim_id"]
    ]
    return evaluate_claim(claim, policy, garage, others)


def _claim_view(claim: dict) -> dict:
    """Claim plus policy, garage, engine reasons and payout breakdown."""
    assessment = _assessment(claim)
    stored = bool(claim["reasons"])
    return {
        **claim,
        "policy": decode_policy(fetch_policy(claim["policy_no"])),
        "garage": decode_garage(fetch_garage(claim.get("garage_id") or "")),
        "rule": assessment["rule"],
        "breakdown": assessment["breakdown"],
        # Seed claims were triaged before ClaimDesk existed, so for them we show
        # what the engine would say today and label it that way.
        "reasons": claim["reasons"] if stored else assessment["reasons"],
        "reasons_source": "engine_at_filing" if stored else "recomputed",
        "allowed_transitions": OPS_TRANSITIONS.get(claim["status"], []),
        "hours_in_status": _hours_since(
            claim.get("status_updated_at"),
            _now_naive(),
        ),
    }


@app.get("/api/garages")
def get_garages():
    return {"garages": fetch_all_garages()}


@app.post("/api/policies/lookup")
def lookup_policy(body: dict):
    policy_no = str(body.get("policy_no") or "").strip().upper()
    policy = decode_policy(fetch_policy(policy_no)) if policy_no else None
    if policy is None or _normalise_reg(policy["vehicle"].get("reg_no")) != _normalise_reg(
        body.get("reg_no")
    ):
        raise HTTPException(
            status_code=404,
            detail="We couldn't find a policy with that policy number and registration. "
            "Check both against your policy document.",
        )
    claims = [
        {
            "claim_id": c["claim_id"],
            "claim_type": c["claim_type"],
            "incident_date": c["incident_date"],
            "status": c["status"],
        }
        for c in fetch_claims_for_policy(policy_no)
    ]
    claims.sort(key=lambda c: c["incident_date"] or "", reverse=True)
    return {"policy": policy, "claims": claims}


@app.post("/api/claims/preview")
def preview_claim(claim: dict):
    """Run the engine without saving anything: powers the live estimate."""
    policy_no = str(claim.get("policy_no") or "").strip()
    policy = fetch_policy(policy_no) if policy_no else None
    if policy is None:
        raise HTTPException(status_code=400, detail=f"Unknown policy: {policy_no}")
    _validate_estimate_parts(claim)
    garage = fetch_garage(str(claim.get("garage_id") or ""))
    result = evaluate_claim(
        {**claim, "claim_id": "__preview__", "reported_at": claim.get("reported_at") or _now_ist()},
        policy,
        garage,
        fetch_claims_for_policy(policy_no),
    )
    return result


@app.post("/api/agent/chat")
def agent_chat(body: dict):
    """Run one claim-filing assistant turn for the customer app.

    ``confirmed`` must be the literal JSON boolean true, set only when the
    customer pressed Confirm. The agent files only through file_claim, only
    after lookup_policy has succeeded, and the hard rules live in agent.py.
    """
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages:
        raise HTTPException(
            status_code=400, detail="messages must be a non-empty list."
        )

    draft = body.get("draft")
    if draft is not None and not isinstance(draft, dict):
        raise HTTPException(status_code=400, detail="draft must be an object.")

    confirmed = body.get("confirmed") is True
    if confirmed and not draft:
        raise HTTPException(
            status_code=400,
            detail="draft is required when confirmed is true.",
        )

    session = body.get("session")
    if (
        not isinstance(session, dict)
        or not str(session.get("policy_no") or "").strip()
        or not str(session.get("reg_no") or "").strip()
    ):
        raise HTTPException(
            status_code=400,
            detail="session with policy_no and reg_no is required.",
        )
    session_policy_no = str(session["policy_no"]).strip().upper()
    if draft:
        draft = {**draft, "policy_no": session_policy_no}

    try:
        result = run_agent(
            messages, confirmed=confirmed, draft=draft, session=session
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Claim-filing assistant failed")
        raise HTTPException(
            status_code=500,
            detail="The assistant could not run that request. Please try again.",
        )

    tool_calls = result.get("tool_log") or []
    for call in tool_calls:
        logger.info(
            "agent tool call name=%s input=%s output=%s",
            call.get("name"),
            json.dumps(call.get("input"), ensure_ascii=False, default=str),
            json.dumps(call.get("output"), ensure_ascii=False, default=str),
        )

    # The assistant returns a draft when it is waiting for confirmation.
    # Otherwise keep the draft the customer app sent in.
    pending_draft = result.get("draft")
    if not isinstance(pending_draft, dict):
        pending_draft = draft
    if isinstance(pending_draft, dict):
        pending_draft = {**pending_draft, "policy_no": session_policy_no}

    return {
        "reply": result["reply"],
        "draft": pending_draft,
        "tool_calls": tool_calls,
        "needs_confirmation": result["status"] == "needs_confirmation",
        "filed_claim": result.get("claim"),
    }


@app.get("/api/claims")
def get_claims():
    now = _now_naive()
    claims = []
    for c in list_claims():
        status = c["status"]
        payout = (
            c.get("approved_amount_inr")
            if status in {"APPROVED", "FAST_TRACK_APPROVED", "SETTLED"}
            else None
        )
        if payout is None:
            payout = c.get("estimated_payable_inr")

        flags = c["flags"]
        # Seed claims were triaged before ClaimDesk existed and carry neither
        # flags nor an estimate, so fill both from today's engine.
        if payout is None or not flags:
            assessment = _assessment(c)
            if payout is None:
                payout = assessment["estimated_payable_inr"]
            if not flags:
                flags = assessment["flags"]

        claims.append(
            {
                "claim_id": c["claim_id"],
                "policy_no": c["policy_no"],
                "holder_first_name": c.get("holder_first_name"),
                "city": c.get("policy_city"),
                "vehicle": c.get("vehicle"),
                "claim_type": c["claim_type"],
                "incident_date": c["incident_date"],
                "reported_at": c["reported_at"],
                "status": status,
                "status_updated_at": c["status_updated_at"],
                "hours_in_status": _hours_since(c.get("status_updated_at"), now),
                "flags": flags,
                "missing_documents": c["missing_documents"],
                "estimated_payable_inr": payout,
                "payout_inr": payout,
                "approved_amount_inr": c.get("approved_amount_inr"),
                "garage_name": c.get("garage_name"),
                "garage_network": c.get("garage_network"),
                "reminders_sent": c.get("reminders_sent"),
            }
        )
    return {"claims": claims}


@app.get("/api/claims/{claim_id}")
def get_claim(claim_id: str):
    claim = fetch_claim(claim_id)
    if claim is None:
        raise HTTPException(status_code=404, detail=f"No claim {claim_id}")
    return {
        **_claim_view(claim),
        "audit": fetch_audit(claim_id),
        "outbox": fetch_outbox(claim_id),
    }


@app.get("/api/track/{claim_id}")
def track_claim(claim_id: str, policy_no: str = ""):
    """Customer-safe view: no internal notes, flags or rule codes."""
    claim = fetch_claim(claim_id)
    if claim is None or _normalise_reg(claim.get("policy_no")) != _normalise_reg(
        policy_no
    ):
        raise HTTPException(
            status_code=404,
            detail="We couldn't find that claim on your policy. Check the claim number and policy number against your policy document.",
        )

    # Seed claims predate the engine, so fall back to the engine when their
    # stored payout or document list is empty. Filed claims use saved values.
    estimate = claim.get("estimated_payable_inr")
    missing = claim["missing_documents"]
    if estimate is None or not missing:
        assessment = _assessment(claim)
        if estimate is None:
            estimate = assessment["estimated_payable_inr"]
        if not missing:
            missing = assessment["missing_documents"]

    return {
        "claim_id": claim["claim_id"],
        "policy_no": claim["policy_no"],
        "claim_type": claim["claim_type"],
        "incident_date": claim["incident_date"],
        "reported_at": claim.get("reported_at"),
        "status": claim["status"],
        "status_updated_at": claim["status_updated_at"],
        "documents": claim["documents_submitted"],
        "missing_documents": missing,
        "estimated_payable_inr": estimate,
        # Needed for the customer's NCB decision: the bonus they'd give up by
        # claiming, next to the payout on offer.
        "ncb_at_stake_inr": _ncb_at_stake(fetch_policy(claim["policy_no"])),
        # Status changes only; notes (where old and new status match) are
        # internal and stay out of the customer view.
        "timeline": [
            {"at": entry["at"], "status": entry["new_status"]}
            for entry in fetch_audit(claim_id)
            if entry.get("new_status") and entry.get("new_status") != entry.get("old_status")
        ],
        "messages": [
            {"at": message["at"], "template": message["template"], "message": message["message"]}
            for message in fetch_outbox(claim_id)
            if message.get("recipient") == "customer"
        ],
    }


ACTION_NOTIFICATION_TEMPLATES = {"DOCS_MISSING", "REMINDER", "NCB_ADVISORY"}


def _require_policy(policy_no: str) -> str:
    normalized = str(policy_no or "").strip().upper()
    if not normalized or fetch_policy(normalized) is None:
        raise HTTPException(status_code=404, detail="We couldn't find that policy.")
    return normalized


def _notification_view(row: dict) -> dict:
    return {
        "id": row["id"],
        "claim_id": row["claim_id"],
        "claim_type": row["claim_type"],
        "claim_status": row["claim_status"],
        "at": row["at"],
        "template": row["template"],
        "message": row["message"],
        "read": row.get("read_at") is not None,
        "read_at": row.get("read_at"),
    }


@app.get("/api/customer/notifications")
def customer_notifications(
    policy_no: str = "",
    filter: str = "all",
    claim_id: str = "",
):
    """Every customer message on a policy, with a read flag."""
    policy_no = _require_policy(policy_no)
    rows = fetch_customer_notifications(policy_no)
    unread_count = sum(1 for row in rows if row.get("read_at") is None)

    selected = rows
    if claim_id:
        selected = [row for row in selected if row["claim_id"] == claim_id]
    wanted = str(filter or "all").strip().lower()
    if wanted == "unread":
        selected = [row for row in selected if row.get("read_at") is None]
    elif wanted == "action":
        selected = [
            row
            for row in selected
            if row.get("template") in ACTION_NOTIFICATION_TEMPLATES
        ]

    return {
        "notifications": [_notification_view(row) for row in selected],
        "unread_count": unread_count,
    }


@app.get("/api/customer/notifications/unread-count")
def customer_notifications_unread_count(policy_no: str = ""):
    policy_no = _require_policy(policy_no)
    return {"unread_count": count_unread_notifications(policy_no)}


@app.post("/api/customer/notifications/{notification_id}/read")
def read_notification(notification_id: int, body: dict):
    policy_no = _require_policy(str(body.get("policy_no") or ""))
    at = _now_ist()
    if not mark_notification_read(notification_id, policy_no, at):
        raise HTTPException(status_code=404, detail="We couldn't find that message.")
    return {
        "id": notification_id,
        "read": True,
        "read_at": at,
        "unread_count": count_unread_notifications(policy_no),
    }


@app.post("/api/customer/notifications/read-all")
def read_all_notifications(body: dict):
    policy_no = _require_policy(str(body.get("policy_no") or ""))
    updated = mark_all_notifications_read(policy_no, _now_ist())
    return {"updated": updated, "unread_count": 0}


@app.post("/api/claims/{claim_id}/status")
def change_status(claim_id: str, body: dict):
    claim = fetch_claim(claim_id)
    if claim is None:
        raise HTTPException(status_code=404, detail=f"No claim {claim_id}")

    old = claim["status"]
    new = str(body.get("status") or "").strip().upper()
    allowed = OPS_TRANSITIONS.get(old, [])
    if new not in allowed:
        raise HTTPException(
            status_code=400,
            detail=f"Can't move a claim from {old} to {new}. Allowed: {', '.join(allowed) or 'none'}.",
        )

    note = str(body.get("note") or "").strip()
    actor = str(body.get("actor") or "ops").strip() or "ops"
    if new == "REJECTED" and not note:
        raise HTTPException(
            status_code=400,
            detail="Write the reason for the rejection; the customer will see it.",
        )

    now = _now_ist()
    fields: dict = {"status": new, "status_updated_at": now}
    messages: list[dict] = []

    if new == "APPROVED":
        amount = _approved_amount(claim, body)
        fields["approved_amount_inr"] = amount
        messages.append(
            _msg("APPROVED", f"Claim {claim_id} was approved for ₹{amount:,}.")
        )
    elif new == "REJECTED":
        messages.append(
            _msg("REJECTED", f"Claim {claim_id} was not approved. Reason: {note}")
        )
    elif new == "DOCS_PENDING":
        docs = _documents_to_request(claim, body)
        fields.update(
            missing_documents=docs,
            reminders_sent=0,
            last_reminder_at=None,
        )
        if docs:
            labels = ", ".join(DOCUMENT_LABELS.get(code, code) for code in docs)
            text = f"Claim {claim_id} needs more documents: {labels}."
        else:
            text = f"Claim {claim_id} needs more documents."
        if note:
            text += f" {note}"
        messages.append(_msg("DOCS_MISSING", text))
    elif new == "SETTLED":
        amount = claim.get("approved_amount_inr")
        if amount is None:
            amount = _payout_for_claim(claim)
            fields["approved_amount_inr"] = amount
        messages.append(
            _msg("SETTLED", f"Claim {claim_id} is settled: ₹{amount:,} has been paid.")
        )

    apply_claim_update(
        claim_id,
        at=now,
        actor=actor,
        fields=fields,
        old_status=old,
        new_status=new,
        note=note or None,
        outbox_messages=messages,
    )
    return get_claim(claim_id)


def _payout_for_claim(claim: dict) -> int:
    amount = claim.get("estimated_payable_inr")
    if amount is None:
        amount = _assessment(claim)["estimated_payable_inr"]
    return int(amount or 0)


def _approved_amount(claim: dict, body: dict) -> int:
    raw = body.get("approved_amount_inr")
    if raw in (None, ""):
        amount = _payout_for_claim(claim)
    else:
        try:
            amount = int(raw)
        except (TypeError, ValueError) as exc:
            raise HTTPException(
                status_code=400, detail="approved_amount_inr must be a number."
            ) from exc
    if amount < 0:
        raise HTTPException(
            status_code=400, detail="Approved amount can't be negative."
        )
    return amount


def _documents_to_request(claim: dict, body: dict) -> list[str]:
    docs = body.get("missing_documents") or claim.get("missing_documents") or []
    if not docs:
        docs = _assessment(claim)["missing_documents"]
    return [str(doc).strip().upper() for doc in docs if str(doc).strip()]


@app.post("/api/claims/{claim_id}/notes")
def add_note(claim_id: str, body: dict):
    claim = fetch_claim(claim_id)
    if claim is None:
        raise HTTPException(status_code=404, detail=f"No claim {claim_id}")
    note = str(body.get("note") or "").strip()
    if not note:
        raise HTTPException(status_code=400, detail="The note is empty.")
    actor = str(body.get("actor") or "ops").strip() or "ops"
    apply_claim_update(
        claim_id,
        at=_now_ist(),
        actor=actor,
        fields={},
        old_status=claim["status"],
        new_status=claim["status"],
        note=note,
    )
    return get_claim(claim_id)


@app.post("/api/claims/{claim_id}/documents")
def submit_documents(claim_id: str, body: dict):
    """Customer adds documents; a DOCS_PENDING claim is triaged again."""
    claim = fetch_claim(claim_id)
    if claim is None or claim["policy_no"] != str(body.get("policy_no") or "").strip().upper():
        raise HTTPException(status_code=404, detail="We couldn't find that claim on your policy.")
    if claim["status"] != "DOCS_PENDING":
        raise HTTPException(status_code=400, detail="This claim isn't waiting for documents.")
    added = [str(d).upper() for d in body.get("documents") or []]
    docs = list(dict.fromkeys([*claim["documents_submitted"], *added]))
    _retriage(claim, {**claim, "documents_submitted": docs},
              actor="customer", note=f"Customer added: {', '.join(added) or 'nothing'}")
    return track_claim(claim_id, claim["policy_no"])


@app.post("/api/claims/{claim_id}/ncb-decision")
def ncb_decision(claim_id: str, body: dict):
    """Customer decides on an NCB advisory: go ahead, or withdraw and keep the NCB."""
    claim = fetch_claim(claim_id)
    if claim is None or claim["policy_no"] != str(body.get("policy_no") or "").strip().upper():
        raise HTTPException(status_code=404, detail="We couldn't find that claim on your policy.")
    if claim["status"] != "CUSTOMER_CONFIRMATION_PENDING":
        raise HTTPException(status_code=400, detail="This claim isn't waiting for your decision.")
    now = _now_ist()
    if body.get("proceed"):
        # R6 was the customer's call; now that they've made it, carry on with
        # the rest of triage (R7, otherwise R8).
        breakdown = _assessment(claim)["breakdown"]
        payout = claim.get("estimated_payable_inr") or 0
        if payout <= 25000 and breakdown["garage_network"]:
            new, messages = "FAST_TRACK_APPROVED", [_msg("APPROVED", f"Claim {claim_id} was approved for ₹{payout:,}.")]
            fields = {"approved_amount_inr": payout}
            note = f"Customer chose to claim despite NCB. R7: payout ₹{payout:,} ≤ ₹25,000, network garage → fast track."
        else:
            new, messages, fields = "MANUAL_REVIEW", [], {}
            note = "Customer chose to claim despite NCB. R8: not eligible for fast track → manual review."
    else:
        new, fields = "WITHDRAWN", {}
        messages = [_msg("WITHDRAWN", f"Claim {claim_id} is withdrawn. Your no-claim bonus is safe.")]
        note = "Customer withdrew the claim to keep their no-claim bonus."
    apply_claim_update(
        claim_id, at=now, actor="customer",
        fields={**fields, "status": new, "status_updated_at": now},
        old_status=claim["status"], new_status=new, note=note, outbox_messages=messages,
    )
    return track_claim(claim_id, claim["policy_no"])


def _retriage(old_claim: dict, updated: dict, *, actor: str, note: str) -> None:
    policy = fetch_policy(updated["policy_no"])
    garage = fetch_garage(updated.get("garage_id") or "")
    others = [c for c in fetch_claims_for_policy(updated["policy_no"]) if c["claim_id"] != updated["claim_id"]]
    result = evaluate_claim(updated, policy, garage, others)
    now = _now_ist()
    new = result["status"]
    messages = [
        m for m in _outbox_messages(result, updated, policy, now) if m["template"] != "ACK"
    ]
    fields = {
        "documents_submitted": updated["documents_submitted"],
        "flags": result["flags"],
        "missing_documents": result["missing_documents"],
        "estimated_payable_inr": result["estimated_payable_inr"],
        "decision_reason": "\n".join(result["reasons"]),
    }
    if new != old_claim["status"]:
        fields.update(status=new, status_updated_at=now)
    if new in APPROVED_STATUSES:
        fields["approved_amount_inr"] = result["estimated_payable_inr"]
    apply_claim_update(
        updated["claim_id"], at=now, actor=actor, fields=fields,
        old_status=old_claim["status"], new_status=new,
        note=f"{note}. Engine: {result['reasons'][-1]}", outbox_messages=messages,
    )


def _msg(template: str, text: str) -> dict:
    return {"recipient": "customer", "template": template, "message": text}
