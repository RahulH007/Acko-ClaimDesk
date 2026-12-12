"""ClaimDesk FastAPI backend."""

import logging
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

try:
    from .database import (
        claim_exists,
        connect,
        fetch_claims_for_policy,
        fetch_garage,
        fetch_policy,
        init_db,
        next_claim_id,
        reset_db,
        save_evaluated_claim,
    )
    from .engine import evaluate_claim
except ImportError:  # allows `uvicorn main:app` from inside backend/
    from database import (
        claim_exists,
        connect,
        fetch_claims_for_policy,
        fetch_garage,
        fetch_policy,
        init_db,
        next_claim_id,
        reset_db,
        save_evaluated_claim,
    )
    from engine import evaluate_claim

logger = logging.getLogger("uvicorn.error")
IST = timezone(timedelta(hours=5, minutes=30))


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


def _now_ist() -> str:
    return (
        datetime.now(IST)
        .replace(tzinfo=None)
        .isoformat(timespec="seconds")
    )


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
            missing = ", ".join(result["missing_documents"])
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
