"""SQLite setup and seed loading for ClaimDesk."""

import json
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
DATA_DIR = BACKEND_DIR.parent / "data"
DB_PATH = BACKEND_DIR / "claimdesk.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS policies (
    policy_no TEXT PRIMARY KEY,
    holder_first_name TEXT NOT NULL,
    city TEXT,
    vehicle TEXT NOT NULL,
    idv_inr INTEGER,
    start_date TEXT,
    end_date TEXT,
    zero_dep_addon INTEGER NOT NULL DEFAULT 0,
    ncb_percent INTEGER,
    base_od_premium_inr INTEGER
);

CREATE TABLE IF NOT EXISTS garages (
    garage_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT,
    network INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS claims (
    claim_id TEXT PRIMARY KEY,
    policy_no TEXT,
    claim_type TEXT,
    incident_date TEXT,
    reported_at TEXT,
    garage_id TEXT,
    description TEXT,
    declarations TEXT NOT NULL DEFAULT '{}',
    documents_submitted TEXT NOT NULL DEFAULT '[]',
    estimate TEXT NOT NULL DEFAULT '[]',
    status TEXT,
    status_updated_at TEXT,
    reminders_sent INTEGER NOT NULL DEFAULT 0,
    last_reminder_at TEXT,
    approved_amount_inr INTEGER,
    flags TEXT NOT NULL DEFAULT '[]',
    estimated_payable_inr INTEGER,
    missing_documents TEXT NOT NULL DEFAULT '[]',
    decision_reason TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    claim_id TEXT NOT NULL,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    old_status TEXT,
    new_status TEXT,
    note TEXT
);

CREATE TABLE IF NOT EXISTS outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    claim_id TEXT NOT NULL,
    at TEXT NOT NULL,
    recipient TEXT NOT NULL,
    template TEXT NOT NULL,
    message TEXT,
    read_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_claims_policy_no ON claims (policy_no);
CREATE INDEX IF NOT EXISTS idx_claims_status ON claims (status);
CREATE INDEX IF NOT EXISTS idx_audit_log_claim_id ON audit_log (claim_id);
CREATE INDEX IF NOT EXISTS idx_outbox_claim_id ON outbox (claim_id);
CREATE INDEX IF NOT EXISTS idx_outbox_claim_recipient ON outbox (claim_id, recipient);
"""


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _ensure_outbox_read_at(conn: sqlite3.Connection) -> None:
    """Add the read flag to an outbox table created before notifications."""
    columns = {row[1] for row in conn.execute("PRAGMA table_info(outbox)")}
    if "read_at" not in columns:
        conn.execute("ALTER TABLE outbox ADD COLUMN read_at TEXT")


def init_db() -> dict[str, int]:
    """Create tables, seeding them only when there are no claims."""
    conn = connect()
    try:
        with conn:
            conn.executescript(SCHEMA)
            _ensure_outbox_read_at(conn)
            if _is_empty(conn, "claims"):
                _seed_all(conn)

        return _counts(conn)
    finally:
        conn.close()


def reset_db() -> dict[str, int]:
    """Drop every table, recreate the schema and reload all seed data."""
    conn = connect()
    try:
        with conn:
            _drop_all_tables(conn)
            conn.executescript(SCHEMA)
            _seed_all(conn)

        return _counts(conn)
    finally:
        conn.close()


def fetch_policy(policy_no: str) -> dict | None:
    return _fetch_one("SELECT * FROM policies WHERE policy_no = ?", (policy_no,))


def fetch_garage(garage_id: str) -> dict | None:
    return _fetch_one("SELECT * FROM garages WHERE garage_id = ?", (garage_id,))


def fetch_claims_for_policy(policy_no: str) -> list[dict]:
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT * FROM claims WHERE policy_no = ? ORDER BY claim_id",
            (policy_no,),
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


def claim_exists(claim_id: str) -> bool:
    conn = connect()
    try:
        return (
            conn.execute(
                "SELECT 1 FROM claims WHERE claim_id = ?", (claim_id,)
            ).fetchone()
            is not None
        )
    finally:
        conn.close()


def next_claim_id() -> str:
    """Return the next CL-#### id after the highest existing one."""
    conn = connect()
    try:
        ids = [row[0] for row in conn.execute("SELECT claim_id FROM claims")]
    finally:
        conn.close()

    highest = 0
    for claim_id in ids:
        text = str(claim_id)
        if text.startswith("CL-") and text[3:].isdigit():
            highest = max(highest, int(text[3:]))
    return f"CL-{highest + 1:04d}"


def save_evaluated_claim(
    claim: dict,
    result: dict,
    reasons: list[str],
    outbox_messages: list[dict],
    at: str,
) -> None:
    """Persist the claim, its notifications and the engine audit entry."""
    status = result["status"]
    approved_amount = (
        result["estimated_payable_inr"]
        if status in {"FAST_TRACK_APPROVED", "APPROVED", "SETTLED"}
        else None
    )

    conn = connect()
    try:
        with conn:
            conn.execute(
                """
                INSERT INTO claims (
                    claim_id, policy_no, claim_type, incident_date, reported_at,
                    garage_id, description, declarations, documents_submitted,
                    estimate, status, status_updated_at, reminders_sent,
                    last_reminder_at, approved_amount_inr, flags,
                    estimated_payable_inr, missing_documents, decision_reason
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    claim["claim_id"],
                    claim.get("policy_no"),
                    claim.get("claim_type"),
                    claim.get("incident_date"),
                    claim.get("reported_at"),
                    claim.get("garage_id"),
                    claim.get("description"),
                    json.dumps(claim.get("declarations") or {}),
                    json.dumps(claim.get("documents_submitted") or []),
                    json.dumps(claim.get("estimate") or []),
                    status,
                    at,
                    0,
                    None,
                    approved_amount,
                    json.dumps(result["flags"]),
                    result["estimated_payable_inr"],
                    json.dumps(result["missing_documents"]),
                    "\n".join(reasons) or None,
                ),
            )

            if outbox_messages:
                conn.executemany(
                    """
                    INSERT INTO outbox (claim_id, at, recipient, template, message)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    [
                        (
                            claim["claim_id"],
                            at,
                            message["recipient"],
                            message["template"],
                            message["message"],
                        )
                        for message in outbox_messages
                    ],
                )

            conn.execute(
                """
                INSERT INTO audit_log (
                    claim_id, at, actor, old_status, new_status, note
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    claim["claim_id"],
                    at,
                    "engine",
                    None,
                    status,
                    reasons[-1] if reasons else f"Engine set status {status}",
                ),
            )
    finally:
        conn.close()


def _fetch_one(query: str, params: tuple) -> dict | None:
    conn = connect()
    try:
        row = conn.execute(query, params).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def _is_empty(conn: sqlite3.Connection, table: str) -> bool:
    return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0


def _counts(conn: sqlite3.Connection) -> dict[str, int]:
    return {
        table: conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        for table in ("policies", "garages", "claims")
    }


def _drop_all_tables(conn: sqlite3.Connection) -> None:
    tables = [
        row[0]
        for row in conn.execute(
            "SELECT name FROM sqlite_master "
            "WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        )
    ]
    for table in tables:
        safe_name = table.replace('"', '""')
        conn.execute(f'DROP TABLE IF EXISTS "{safe_name}"')

    # Start AUTOINCREMENT ids from 1 again after a reset.
    if conn.execute(
        "SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'"
    ).fetchone():
        conn.execute("DELETE FROM sqlite_sequence")


def _load_json(filename: str) -> dict:
    with open(DATA_DIR / filename, encoding="utf-8") as f:
        return json.load(f)


def _seed_all(conn: sqlite3.Connection) -> None:
    _seed_policies(conn)
    _seed_garages(conn)
    _seed_claims(conn)
    _seed_outbox(conn)


def _seed_policies(conn: sqlite3.Connection) -> None:
    policies = _load_json("policies.json")["policies"]
    conn.executemany(
        """
        INSERT OR IGNORE INTO policies (
            policy_no, holder_first_name, city, vehicle, idv_inr,
            start_date, end_date, zero_dep_addon, ncb_percent,
            base_od_premium_inr
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                p["policy_no"],
                p["holder_first_name"],
                p.get("city"),
                json.dumps(p["vehicle"]),
                p.get("idv_inr"),
                p.get("start_date"),
                p.get("end_date"),
                int(bool(p.get("zero_dep_addon"))),
                p.get("ncb_percent"),
                p.get("base_od_premium_inr"),
            )
            for p in policies
        ],
    )


def _seed_garages(conn: sqlite3.Connection) -> None:
    garages = _load_json("garages.json")["garages"]
    conn.executemany(
        """
        INSERT OR IGNORE INTO garages (garage_id, name, city, network)
        VALUES (?, ?, ?, ?)
        """,
        [
            (g["garage_id"], g["name"], g.get("city"), int(bool(g.get("network"))))
            for g in garages
        ],
    )


def _seed_claims(conn: sqlite3.Connection) -> None:
    claims = _load_json("seed_claims.json")["claims"]
    conn.executemany(
        """
        INSERT OR IGNORE INTO claims (
            claim_id, policy_no, claim_type, incident_date, reported_at,
            garage_id, description, declarations, documents_submitted, estimate,
            status, status_updated_at, reminders_sent, last_reminder_at,
            approved_amount_inr, flags, estimated_payable_inr, missing_documents,
            decision_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                c["claim_id"],
                c.get("policy_no"),
                c.get("claim_type"),
                c.get("incident_date"),
                c.get("reported_at"),
                c.get("garage_id"),
                c.get("description"),
                json.dumps(c.get("declarations", {})),
                json.dumps(c.get("documents_submitted", [])),
                json.dumps(c.get("estimate", [])),
                c.get("status"),
                c.get("status_updated_at"),
                c.get("reminders_sent", 0),
                c.get("last_reminder_at"),
                c.get("approved_amount_inr"),
                json.dumps(c.get("flags", [])),
                c.get("estimated_payable_inr"),
                json.dumps(c.get("missing_documents", [])),
                c.get("decision_reason"),
            )
            for c in claims
        ],
    )


# The seed data mirrors engine.REQUIRED_DOCUMENTS. Keep this map local so the
# database layer does not depend on the engine.
SEED_REQUIRED_DOCUMENTS = {
    "accident": ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
    "theft": ["RC", "DRIVING_LICENCE", "FIR", "BOTH_KEYS"],
    "flood": ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
    "glass": ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
}

SEED_DOCUMENT_LABELS = {
    "RC": "registration certificate",
    "DRIVING_LICENCE": "driving licence",
    "REPAIR_ESTIMATE": "repair estimate",
    "PHOTOS": "photos of the damage",
    "FIR": "FIR copy",
    "BOTH_KEYS": "both car keys",
}


def _shift_iso(value: str | None, **delta) -> str | None:
    if not value:
        return value
    try:
        return (
            datetime.fromisoformat(value) + timedelta(**delta)
        ).isoformat(timespec="seconds")
    except ValueError:
        return value


def _seed_outbox(conn: sqlite3.Connection) -> None:
    """Give seeded claims the messages a customer would have received.

    Seed claims predate the outbox, so without this the inbox stays empty
    until a new claim is filed. These messages are derived from the stored
    status only: no approval, rejection or amount is invented.
    """
    claims = _load_json("seed_claims.json")["claims"]
    policies = {
        p["policy_no"]: p for p in _load_json("policies.json")["policies"]
    }
    rows: list[tuple] = []

    for c in claims:
        claim_id = c["claim_id"]
        status = str(c.get("status") or "").upper()
        reported_at = c.get("reported_at") or c.get("incident_date")
        status_at = c.get("status_updated_at") or reported_at
        missing = list(c.get("missing_documents") or [])
        if not missing:
            submitted = {
                str(doc).upper() for doc in c.get("documents_submitted", [])
            }
            missing = [
                doc
                for doc in SEED_REQUIRED_DOCUMENTS.get(
                    str(c.get("claim_type") or "").lower(), []
                )
                if doc not in submitted
            ]
        labels = ", ".join(
            SEED_DOCUMENT_LABELS.get(doc, doc) for doc in missing
        )

        def add(template: str, message: str, at: str | None, read: bool = False):
            rows.append(
                (
                    claim_id,
                    at or status_at or reported_at,
                    "customer",
                    template,
                    message,
                    (at or status_at or reported_at) if read else None,
                )
            )

        add(
            "ACK",
            f"We received claim {claim_id}. We'll keep you updated.",
            reported_at,
            read=True,
        )

        if status == "DOCS_PENDING":
            if missing:
                add(
                    "DOCS_MISSING",
                    f"Claim {claim_id} needs more documents: {labels}.",
                    status_at,
                )
            else:
                add(
                    "DOCS_MISSING",
                    f"Claim {claim_id} needs more documents.",
                    status_at,
                )
            if c.get("reminders_sent"):
                add(
                    "REMINDER",
                    f"Reminder: claim {claim_id} still needs these documents: "
                    f"{labels or 'the documents we asked for'}.",
                    c.get("last_reminder_at") or _shift_iso(status_at, days=1),
                )
        elif status == "FAST_TRACK_APPROVED":
            amount = c.get("approved_amount_inr") or c.get("estimated_payable_inr") or 0
            add(
                "APPROVED",
                f"Claim {claim_id} was approved for ₹{amount:,}.",
                status_at,
            )
        elif status == "SETTLED":
            amount = c.get("approved_amount_inr") or c.get("estimated_payable_inr") or 0
            add(
                "APPROVED",
                f"Claim {claim_id} was approved for ₹{amount:,}.",
                _shift_iso(status_at, days=-1),
            )
            add(
                "SETTLED",
                f"Claim {claim_id} is settled: ₹{amount:,} has been paid.",
                status_at,
            )
        elif status == "REJECTED":
            add(
                "REJECTED",
                f"Claim {claim_id} was not approved. Our claims team has "
                "recorded the reason on your claim page.",
                status_at,
            )
        elif status == "CUSTOMER_CONFIRMATION_PENDING":
            policy = policies.get(c.get("policy_no")) or {}
            payout = c.get("estimated_payable_inr") or 0
            stake = int(
                round(
                    (policy.get("ncb_percent") or 0)
                    * (policy.get("base_od_premium_inr") or 0)
                    / 100
                )
            )
            add(
                "NCB_ADVISORY",
                f"Claim {claim_id} has an estimated payout of ₹{payout:,}, "
                f"which is less than the no-claim bonus at stake (₹{stake:,}). "
                "Tell us whether you want to proceed.",
                status_at,
            )
        elif status == "AUTO_CLOSED":
            add(
                "AUTO_CLOSED",
                f"Claim {claim_id} is closed because we didn't receive the "
                "documents we asked for. You can file a new claim if something "
                "else happens.",
                status_at,
            )
        elif status == "WITHDRAWN":
            add(
                "WITHDRAWN",
                f"Claim {claim_id} is withdrawn. Your no-claim bonus is safe.",
                status_at,
            )

    conn.executemany(
        """
        INSERT INTO outbox (claim_id, at, recipient, template, message, read_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        rows,
    )


# --- Read/update helpers for the customer and ops apps -----------------------

CLAIM_JSON_FIELDS = ("declarations", "documents_submitted", "estimate", "flags", "missing_documents")


def _decode_claim(row: dict) -> dict:
    claim = dict(row)
    for field in CLAIM_JSON_FIELDS:
        value = claim.get(field)
        if isinstance(value, str):
            try:
                claim[field] = json.loads(value)
            except ValueError:
                claim[field] = [] if field != "declarations" else {}
        elif value is None:
            claim[field] = {} if field == "declarations" else []
    reason = claim.get("decision_reason")
    claim["reasons"] = reason.split("\n") if reason else []
    return claim


def decode_policy(policy: dict | None) -> dict | None:
    if policy is None:
        return None
    policy = dict(policy)
    if isinstance(policy.get("vehicle"), str):
        policy["vehicle"] = json.loads(policy["vehicle"])
    policy["zero_dep_addon"] = bool(policy.get("zero_dep_addon"))
    return policy


def decode_garage(garage: dict | None) -> dict | None:
    if garage is None:
        return None
    garage = dict(garage)
    garage["network"] = bool(garage.get("network"))
    return garage


def fetch_all_garages() -> list[dict]:
    conn = connect()
    try:
        rows = conn.execute("SELECT * FROM garages ORDER BY city, name").fetchall()
        return [decode_garage(dict(r)) for r in rows]
    finally:
        conn.close()


def fetch_claim(claim_id: str) -> dict | None:
    row = _fetch_one("SELECT * FROM claims WHERE claim_id = ?", (claim_id,))
    return _decode_claim(row) if row else None


def list_claims() -> list[dict]:
    """Every claim joined with the policy holder, vehicle and garage."""
    conn = connect()
    try:
        rows = conn.execute(
            """
            SELECT c.*, p.holder_first_name, p.city AS policy_city, p.vehicle,
                   g.name AS garage_name, g.network AS garage_network
            FROM claims c
            LEFT JOIN policies p ON p.policy_no = c.policy_no
            LEFT JOIN garages g ON g.garage_id = c.garage_id
            """
        ).fetchall()
    finally:
        conn.close()
    claims = []
    for row in rows:
        claim = _decode_claim(dict(row))
        claim["vehicle"] = json.loads(claim["vehicle"]) if claim.get("vehicle") else {}
        claim["garage_network"] = bool(claim.get("garage_network"))
        claims.append(claim)
    return claims


def fetch_audit(claim_id: str) -> list[dict]:
    return _fetch_all(
        "SELECT * FROM audit_log WHERE claim_id = ? ORDER BY at, id", (claim_id,)
    )


def fetch_outbox(claim_id: str) -> list[dict]:
    return _fetch_all(
        "SELECT * FROM outbox WHERE claim_id = ? ORDER BY at, id", (claim_id,)
    )


def fetch_customer_notifications(policy_no: str) -> list[dict]:
    """Every customer-facing message on a policy, newest first."""
    return _fetch_all(
        """
        SELECT o.id, o.claim_id, o.at, o.template, o.message, o.read_at,
               c.claim_type, c.status AS claim_status
        FROM outbox o
        JOIN claims c ON c.claim_id = o.claim_id
        WHERE c.policy_no = ? AND o.recipient = 'customer'
        ORDER BY o.at DESC, o.id DESC
        """,
        (policy_no,),
    )


def count_unread_notifications(policy_no: str) -> int:
    conn = connect()
    try:
        return int(
            conn.execute(
                """
                SELECT COUNT(*)
                FROM outbox o
                JOIN claims c ON c.claim_id = o.claim_id
                WHERE c.policy_no = ? AND o.recipient = 'customer'
                  AND o.read_at IS NULL
                """,
                (policy_no,),
            ).fetchone()[0]
        )
    finally:
        conn.close()


def mark_notification_read(notification_id: int, policy_no: str, at: str) -> bool:
    conn = connect()
    try:
        with conn:
            cursor = conn.execute(
                """
                UPDATE outbox
                SET read_at = ?
                WHERE id = ?
                  AND recipient = 'customer'
                  AND claim_id IN (
                      SELECT claim_id FROM claims WHERE policy_no = ?
                  )
                """,
                (at, notification_id, policy_no),
            )
        return cursor.rowcount > 0
    finally:
        conn.close()


def mark_all_notifications_read(policy_no: str, at: str) -> int:
    conn = connect()
    try:
        with conn:
            cursor = conn.execute(
                """
                UPDATE outbox
                SET read_at = ?
                WHERE read_at IS NULL
                  AND recipient = 'customer'
                  AND claim_id IN (
                      SELECT claim_id FROM claims WHERE policy_no = ?
                  )
                """,
                (at, policy_no),
            )
        return cursor.rowcount
    finally:
        conn.close()


def apply_claim_update(
    claim_id: str,
    *,
    at: str,
    actor: str,
    fields: dict,
    old_status: str | None,
    new_status: str | None,
    note: str | None,
    outbox_messages: list[dict] = (),
) -> None:
    """Update claim columns, and write the audit row and outbox rows atomically."""
    encoded = {
        key: json.dumps(value) if key in CLAIM_JSON_FIELDS else value
        for key, value in fields.items()
    }
    conn = connect()
    try:
        with conn:
            if encoded:
                assignments = ", ".join(f"{key} = ?" for key in encoded)
                conn.execute(
                    f"UPDATE claims SET {assignments} WHERE claim_id = ?",
                    (*encoded.values(), claim_id),
                )
            conn.execute(
                "INSERT INTO audit_log (claim_id, at, actor, old_status, new_status, note) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (claim_id, at, actor, old_status, new_status, note),
            )
            conn.executemany(
                "INSERT INTO outbox (claim_id, at, recipient, template, message) "
                "VALUES (?, ?, ?, ?, ?)",
                [
                    (claim_id, at, m["recipient"], m["template"], m["message"])
                    for m in outbox_messages
                ],
            )
    finally:
        conn.close()


def _fetch_all(query: str, params: tuple) -> list[dict]:
    conn = connect()
    try:
        return [dict(r) for r in conn.execute(query, params).fetchall()]
    finally:
        conn.close()
