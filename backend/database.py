"""SQLite setup and seed loading for ClaimDesk."""

import json
import sqlite3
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
    message TEXT
);

CREATE INDEX IF NOT EXISTS idx_claims_policy_no ON claims (policy_no);
CREATE INDEX IF NOT EXISTS idx_claims_status ON claims (status);
CREATE INDEX IF NOT EXISTS idx_audit_log_claim_id ON audit_log (claim_id);
CREATE INDEX IF NOT EXISTS idx_outbox_claim_id ON outbox (claim_id);
"""


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> dict[str, int]:
    """Create tables, seeding them only when there are no claims."""
    conn = connect()
    try:
        with conn:
            conn.executescript(SCHEMA)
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
