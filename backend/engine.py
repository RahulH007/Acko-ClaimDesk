"""Claim triage and payout engine.

Pure functions only: no database, HTTP or filesystem access.

Call ``evaluate_claim(claim, policy, garage, other_claims)`` where:

- ``claim`` is a claim dict (same shape as data/practice_claims.json).
- ``policy`` is a policy dict. Its ``vehicle`` field may be a dict or JSON text.
- ``garage`` is a garage dict (or None).
- ``other_claims`` are the other claims on the same policy.

Returns ``status``, ``flags``, ``estimated_payable_inr``,
``missing_documents``, ``notifications`` and the human-readable ``reasons``.
"""

from __future__ import annotations

import json
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Iterable

DEDUCTIBLE_INR = Decimal("1000")
HIGH_VALUE_THRESHOLD_INR = Decimal("100000")
FAST_TRACK_LIMIT_INR = Decimal("25000")
TOTAL_LOSS_RATIO = Decimal("0.75")

REQUIRED_DOCUMENTS = {
    "accident": ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
    "theft": ["RC", "DRIVING_LICENCE", "FIR", "BOTH_KEYS"],
    "flood": ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
    "glass": ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
}

APPROVED_STATUSES = {"FAST_TRACK_APPROVED", "APPROVED", "SETTLED"}
IGNORED_DUPLICATE_STATUSES = {"REJECTED", "AUTO_CLOSED"}

PART_DEPRECIATION = {
    "plastic": 50,
    "rubber": 50,
    "fibreglass": 30,
    "glass": 0,
    "paint": 25,
    "labour": 0,
    "total": 0,
}

EXCLUSION_CAUSES = {
    "mechanical",
    "mechanical_breakdown",
    "electrical",
    "electrical_breakdown",
    "wear_and_tear",
    "wear_tear",
}


def evaluate_claim(
    claim: Any,
    policy: Any,
    garage: Any,
    other_claims: Iterable[Any] | None = None,
) -> dict:
    """Evaluate one claim and return the engine decision plus reasons."""
    claim = _mapping(claim)
    policy = _mapping(policy)
    garage = _mapping(garage)

    claim_id = claim.get("claim_id")
    policy_no = claim.get("policy_no")
    claim_type = str(claim.get("claim_type") or "").strip().lower()
    incident_date = _parse_date(claim.get("incident_date"))
    reported_date = _parse_date(claim.get("reported_at"))

    declarations = _json_object(claim.get("declarations"), {})
    estimate = _json_list(claim.get("estimate"))
    documents = _json_list(claim.get("documents_submitted"))

    vehicle = _json_object(policy.get("vehicle"), {})
    first_registration = _parse_date(
        vehicle.get("first_registration_date")
        or policy.get("vehicle_first_registration_date")
    )

    others = _other_claims(other_claims, claim_id, policy_no)
    reasons: list[str] = []
    flags: list[str] = []

    # 1. Car age.
    age_months = car_age_months(first_registration, incident_date)
    metal_rate = _metal_depreciation(age_months)
    if age_months is None:
        reasons.append(
            "Car age: unavailable (missing first registration or incident date); "
            "using 0% metal depreciation."
        )
    else:
        reasons.append(
            f"Car age: {age_months} full months from {first_registration} to "
            f"{incident_date}; metal depreciation {metal_rate}%."
        )

    # Zero-dep is limited to the first 2 approved claims in the policy year.
    approved_this_year = _approved_claims_this_year(others, policy)
    zero_dep_on_policy = _truthy(policy.get("zero_dep_addon"))
    zero_dep_applies = zero_dep_on_policy and approved_this_year < 2
    zero_dep_exhausted = zero_dep_on_policy and approved_this_year >= 2

    # 2. Depreciation.
    gross = Decimal("0")
    net_total = Decimal("0")
    lines: list[dict] = []

    if claim_type == "theft":
        reasons.append(
            "Depreciation: theft claim, so the payout comes from IDV and part "
            "depreciation does not apply."
        )
    else:
        if zero_dep_applies:
            reasons.append(
                f"Depreciation: zero-dep add-on applies "
                f"({approved_this_year}/2 approved claims used this policy year); "
                "no depreciation on any line."
            )
        elif zero_dep_exhausted:
            reasons.append(
                f"Depreciation: zero-dep add-on exhausted "
                f"({approved_this_year}/2 approved claims already this policy year); "
                "normal depreciation applies."
            )
        else:
            reasons.append(
                "Depreciation: no zero-dep add-on on this policy; normal "
                "depreciation applies."
            )

        for line in estimate:
            item = str(line.get("item") or "Estimate line")
            part_type = str(line.get("part_type") or "").strip().lower()
            amount = _decimal(line.get("amount_inr"))
            gross += amount

            rate = 0 if zero_dep_applies else _depreciation_rate(part_type, age_months)
            net = amount * Decimal(100 - rate) / Decimal(100)
            net_total += net
            lines.append({
                "item": item,
                "part_type": part_type or "unknown",
                "amount_inr": _round_inr(amount),
                "depreciation_percent": rate,
                "net_inr": _round_inr(net),
            })

            reasons.append(
                f"Depreciation: {item} ({part_type or 'unknown'}) {_inr(amount)} "
                f"- {rate}% = {_inr(net)}."
            )

        reasons.append(
            f"Depreciation total: gross {_inr(gross)}, depreciation "
            f"{_inr(gross - net_total)}, net {_inr(net_total)}."
        )

    # 3. Payout.
    idv = _decimal(policy.get("idv_inr"))
    if claim_type == "theft":
        raw_payout = idv - DEDUCTIBLE_INR
        reasons.append(
            f"Payout: theft, IDV {_inr(idv)} - {_inr(DEDUCTIBLE_INR)} deductible "
            f"= {_inr(raw_payout)}."
        )
    else:
        raw_payout = net_total - DEDUCTIBLE_INR
        reasons.append(
            f"Payout: net estimate {_inr(net_total)} - "
            f"{_inr(DEDUCTIBLE_INR)} deductible = {_inr(raw_payout)}."
        )

    capped_payout = max(Decimal("0"), min(raw_payout, idv))
    if capped_payout != raw_payout:
        if raw_payout < 0:
            reasons.append("Payout: floored at ₹0.")
        else:
            reasons.append(f"Payout: capped at IDV {_inr(idv)}.")
    payout = _round_inr(capped_payout)
    reasons.append(f"Payout: estimated payable {_inr(payout)}.")

    # 4. Flags, in the order listed in the ops playbook.
    policy_start = _parse_date(policy.get("start_date"))
    policy_end = _parse_date(policy.get("end_date"))

    if incident_date and policy_start:
        days_after_start = (incident_date - policy_start).days
        if days_after_start < 15:
            flags.append("EARLY_CLAIM")
            reasons.append(
                f"Flag EARLY_CLAIM: incident {incident_date} is "
                f"{days_after_start} days after policy start {policy_start} "
                "(less than 15)."
            )

    if incident_date and reported_date:
        days_to_report = (reported_date - incident_date).days
        if days_to_report > 7:
            flags.append("LATE_INTIMATION")
            reasons.append(
                f"Flag LATE_INTIMATION: reported {reported_date} is "
                f"{days_to_report} days after incident {incident_date} "
                "(more than 7)."
            )

    if incident_date:
        duplicates = []
        for other in others:
            status = str(other.get("status") or "").upper()
            if status in IGNORED_DUPLICATE_STATUSES:
                continue
            other_date = _parse_date(other.get("incident_date"))
            if other_date and abs((other_date - incident_date).days) <= 3:
                duplicates.append((other.get("claim_id"), other_date))
        if duplicates:
            flags.append("DUPLICATE_SUSPECTED")
            matches = ", ".join(
                f"{cid} on {cdate}" if cid else str(cdate)
                for cid, cdate in duplicates
            )
            reasons.append(
                f"Flag DUPLICATE_SUSPECTED: another live claim is within 3 days "
                f"({matches})."
            )

    if claim_type != "theft" and idv > 0 and gross > idv * TOTAL_LOSS_RATIO:
        flags.append("TOTAL_LOSS_CANDIDATE")
        reasons.append(
            f"Flag TOTAL_LOSS_CANDIDATE: gross estimate {_inr(gross)} is more "
            f"than 75% of IDV {_inr(idv)}."
        )

    if payout > HIGH_VALUE_THRESHOLD_INR:
        flags.append("HIGH_VALUE")
        reasons.append(
            f"Flag HIGH_VALUE: estimated payout {_inr(payout)} is more than "
            f"{_inr(HIGH_VALUE_THRESHOLD_INR)}."
        )

    if zero_dep_exhausted:
        flags.append("ZERO_DEP_EXHAUSTED")
        reasons.append(
            f"Flag ZERO_DEP_EXHAUSTED: {approved_this_year} approved claims "
            "already this policy year (limit 2)."
        )

    # 5. Triage: first matching rule wins.
    required = REQUIRED_DOCUMENTS.get(claim_type, [])
    submitted = {str(doc).strip().upper() for doc in documents}
    missing_documents = [doc for doc in required if doc not in submitted]

    ncb_percent = _decimal(policy.get("ncb_percent"))
    base_premium = _decimal(policy.get("base_od_premium_inr"))
    ncb_at_stake = _round_inr(ncb_percent * base_premium / Decimal(100))

    notifications = ["ACK"]
    rule = "R8"

    if not _policy_active(policy_start, policy_end, incident_date):
        status = "REJECT_RECOMMENDED"
        rule = "R1"
        flags.append("POLICY_INACTIVE")
        payout = 0
        reasons.append(
            f"R1: policy is not active on incident date {incident_date} "
            f"(cover {policy_start} to {policy_end}); REJECT_RECOMMENDED, "
            "flag POLICY_INACTIVE, payout ₹0."
        )
    else:
        exclusion_reasons = _exclusions(declarations)
        if exclusion_reasons:
            status = "REJECT_RECOMMENDED"
            rule = "R2"
            flags.append("EXCLUSION")
            payout = 0
            reasons.append(
                f"R2: exclusion applies ({'; '.join(exclusion_reasons)}); "
                "REJECT_RECOMMENDED, flag EXCLUSION, payout ₹0."
            )
        elif missing_documents:
            status = "DOCS_PENDING"
            rule = "R3"
            notifications.append("DOCS_MISSING")
            reasons.append(
                f"R3: missing required documents: "
                f"{', '.join(missing_documents)}; DOCS_PENDING."
            )
        else:
            senior_triggers = []
            if claim_type == "theft":
                senior_triggers.append("theft")
            if "TOTAL_LOSS_CANDIDATE" in flags:
                senior_triggers.append("TOTAL_LOSS_CANDIDATE")
            if "HIGH_VALUE" in flags:
                senior_triggers.append("HIGH_VALUE")

            review_triggers = [
                flag
                for flag in ("EARLY_CLAIM", "LATE_INTIMATION", "DUPLICATE_SUSPECTED")
                if flag in flags
            ]

            if senior_triggers:
                status = "SENIOR_REVIEW"
                rule = "R4"
                reasons.append(
                    f"R4: {', '.join(senior_triggers)}; SENIOR_REVIEW."
                )
            elif review_triggers:
                status = "MANUAL_REVIEW"
                rule = "R5"
                reasons.append(
                    f"R5: {', '.join(review_triggers)}; MANUAL_REVIEW."
                )
            elif ncb_at_stake > 0 and payout < ncb_at_stake:
                status = "CUSTOMER_CONFIRMATION_PENDING"
                rule = "R6"
                flags.append("NCB_ADVISORY")
                notifications.append("NCB_ADVISORY")
                reasons.append(
                    f"R6: payout {_inr(payout)} is less than the NCB at stake "
                    f"{_inr(ncb_at_stake)} ({_int(ncb_percent)}% of "
                    f"{_inr(base_premium)}); CUSTOMER_CONFIRMATION_PENDING, "
                    "flag NCB_ADVISORY."
                )
            elif payout <= FAST_TRACK_LIMIT_INR and _truthy(garage.get("network")):
                status = "FAST_TRACK_APPROVED"
                rule = "R7"
                notifications.append("APPROVED")
                garage_label = garage.get("name") or claim.get("garage_id") or "garage"
                reasons.append(
                    f"R7: payout {_inr(payout)} is at most "
                    f"{_inr(FAST_TRACK_LIMIT_INR)} and {garage_label} is "
                    "in-network; FAST_TRACK_APPROVED."
                )
            else:
                status = "MANUAL_REVIEW"
                network_note = (
                    "in-network garage" if _truthy(garage.get("network"))
                    else "not an in-network garage"
                )
                reasons.append(
                    f"R8: no earlier rule matched (payout {_inr(payout)}, "
                    f"{network_note}); MANUAL_REVIEW."
                )

    return {
        "status": status,
        "flags": flags,
        "estimated_payable_inr": payout,
        "missing_documents": missing_documents,
        "notifications": notifications,
        "reasons": reasons,
        "rule": rule,
        "breakdown": {
            "claim_type": claim_type,
            "car_age_months": age_months,
            "metal_depreciation_percent": metal_rate,
            "zero_dep_addon": zero_dep_on_policy,
            "zero_dep_applied": zero_dep_applies and claim_type != "theft",
            "approved_claims_this_year": approved_this_year,
            "lines": lines,
            "gross_inr": _round_inr(gross),
            "depreciation_inr": _round_inr(gross - net_total),
            "net_inr": _round_inr(net_total),
            "deductible_inr": int(DEDUCTIBLE_INR),
            "idv_inr": _round_inr(idv),
            "payout_inr": payout,
            "ncb_percent": _round_inr(ncb_percent),
            "ncb_at_stake_inr": ncb_at_stake,
            "garage_network": _truthy(garage.get("network")),
        },
    }


def car_age_months(first_registration_date: Any, incident_date: Any) -> int | None:
    """Full months between registration and incident, by calendar date."""
    registered = _parse_date(first_registration_date)
    incident = _parse_date(incident_date)
    if registered is None or incident is None:
        return None

    months = (incident.year - registered.year) * 12 + (
        incident.month - registered.month
    )
    if incident.day < registered.day:
        months -= 1
    return max(0, months)


def _metal_depreciation(age_months: int | None) -> int:
    if age_months is None or age_months <= 6:
        return 0
    if age_months <= 12:
        return 5
    if age_months <= 24:
        return 10
    if age_months <= 36:
        return 15
    if age_months <= 48:
        return 25
    if age_months <= 60:
        return 35
    return 40


def _depreciation_rate(part_type: str, age_months: int | None) -> int:
    if part_type == "metal":
        return _metal_depreciation(age_months)
    return PART_DEPRECIATION.get(part_type, 0)


def _approved_claims_this_year(others: list[dict], policy: dict) -> int:
    start = _parse_date(policy.get("start_date"))
    end = _parse_date(policy.get("end_date"))
    count = 0
    for other in others:
        if str(other.get("status") or "").upper() not in APPROVED_STATUSES:
            continue
        other_date = _parse_date(other.get("incident_date"))
        if other_date is None:
            continue
        if start and other_date < start:
            continue
        if end and other_date > end:
            continue
        count += 1
    return count


def _other_claims(
    other_claims: Iterable[Any] | None, claim_id: Any, policy_no: Any
) -> list[dict]:
    result = []
    for raw in other_claims or ():
        other = _mapping(raw)
        if claim_id and other.get("claim_id") == claim_id:
            continue
        if policy_no and other.get("policy_no") and other.get("policy_no") != policy_no:
            continue
        result.append(other)
    return result


def _policy_active(
    policy_start: date | None, policy_end: date | None, incident_date: date | None
) -> bool:
    if incident_date is None:
        return True
    if policy_start and incident_date < policy_start:
        return False
    if policy_end and incident_date > policy_end:
        return False
    return True


def _exclusions(declarations: dict) -> list[str]:
    reasons = []
    if "driver_had_valid_licence" in declarations and not _truthy(
        declarations.get("driver_had_valid_licence")
    ):
        reasons.append("driver did not have a valid licence")
    if _truthy(declarations.get("alcohol_involved")):
        reasons.append("alcohol or drugs involved")
    if _truthy(declarations.get("commercial_use")):
        reasons.append("private car used commercially")

    cause = str(declarations.get("cause") or "").strip().lower()
    cause = cause.replace("-", "_").replace(" ", "_")
    if cause in EXCLUSION_CAUSES:
        reasons.append(f"cause was {cause}")
    return reasons


def _mapping(value: Any) -> dict:
    if isinstance(value, dict):
        return value
    if value is None:
        return {}
    if hasattr(value, "keys"):
        try:
            return {key: value[key] for key in value.keys()}
        except (TypeError, KeyError):
            return {}
    return {}


def _json_object(value: Any, default: dict) -> dict:
    parsed = _json_value(value, default)
    return parsed if isinstance(parsed, dict) else default


def _json_list(value: Any) -> list:
    parsed = _json_value(value, [])
    return parsed if isinstance(parsed, list) else []


def _json_value(value: Any, default: Any) -> Any:
    if value is None:
        return default
    if isinstance(value, str):
        try:
            return json.loads(value)
        except (TypeError, ValueError):
            return default
    return value


def _parse_date(value: Any) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def _truthy(value: Any) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "y"}
    return bool(value)


def _decimal(value: Any) -> Decimal:
    if isinstance(value, Decimal):
        return value
    if value is None or value == "":
        return Decimal("0")
    try:
        return Decimal(str(value))
    except (ArithmeticError, ValueError):
        return Decimal("0")


def _round_inr(value: Decimal) -> int:
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _int(value: Decimal) -> str:
    return f"{int(value)}"


def _inr(value: Decimal | int | float) -> str:
    amount = value if isinstance(value, Decimal) else Decimal(str(value))
    if amount == amount.to_integral_value():
        return f"₹{amount:,.0f}"
    return f"₹{amount:,.2f}"
