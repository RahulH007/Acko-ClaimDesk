# ClaimDesk

ClaimDesk is a car-insurance claims product built for the ACKO AI-led Buildathon. It has a customer app for filing a claim in a guided chat or a form, tracking it, and reading every claim update in one inbox; a separate ops app for working the claims queue; and one FastAPI + SQLite backend shared by both.

## Run it (3 commands or fewer)

Run these from the repository root, in PowerShell. The first command installs everything once; the second starts all three processes in separate windows.

```powershell
# 1. Install the backend and both apps
cd backend; python -m pip install -r requirements.txt; cd ..; cd customer; npm install; cd ..; cd ops; npm install; cd ..

# 2. Start backend :8000, customer :3000 and ops :3001 together
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

On macOS/Linux run `./start.sh` for step 2 (and use `python3` in step 1). You can still run each service in its own terminal:

```powershell
cd backend; python -m uvicorn main:app --port 8000 --reload   # :8000
cd customer; npm run dev                                       # :3000
cd ops; npm run dev                                            # :3001
```

The database is created and seeded automatically on first start. To reset it to the 13 seed claims at any time:

```powershell
Invoke-RestMethod -Method Post http://localhost:8000/api/admin/reset -ContentType application/json -Body '{}'
```

Demo login: policy `MP-1001`, registration `KA-01-AB-1234`.

The claim-filing assistant needs a model key. Copy `backend/.env.example` to `backend/.env` and set `ACKO_API_KEY` (the file is gitignored; real environment variables win). Without a key, the assistant screen explains it cannot check the details and the normal claim form still works.

## Architecture diagram

```mermaid
flowchart LR
  subgraph Clients
    C["Customer app<br/>React + Vite<br/>localhost:3000"]
    O["Ops app<br/>React + Vite<br/>localhost:3001"]
  end

  API["FastAPI backend<br/>backend/main.py<br/>localhost:8000"]
  ENG["Rules and payout engine<br/>backend/engine.py"]
  AGENT["Claim-filing assistant loop<br/>backend/agent.py"]
  LLM["ACKO model gateway<br/>backend/llm.py"]
  TOOLS["Agent tools<br/>lookup_policy · list_garages<br/>required_documents · preview_claim<br/>file_claim"]
  DB[("SQLite database<br/>backend/claimdesk.db")]

  C -->|"HTTP JSON /api/*<br/>incl. POST /api/agent/chat"| API
  O -->|"HTTP JSON /api/*"| API
  API -->|"evaluate_claim()"| ENG
  ENG -->|"status, flags, payout,<br/>reasons, notifications"| API
  API <-->|"claims, policies, garages,<br/>audit log, outbox"| DB
  API -->|"run_agent()"| AGENT
  AGENT -->|"one turn at a time"| LLM
  LLM -->|"reply or tool calls"| AGENT
  AGENT -->|"call tool"| TOOLS
  TOOLS -->|"result + tool log"| AGENT
  TOOLS -->|"existing preview /<br/>file logic"| API
```

| Part | Port |
| --- | --- |
| Customer app | `3000` |
| Ops app | `3001` |
| Backend API | `8000` |
| Database | SQLite file at `backend/claimdesk.db` (no port) |
| Agent model | ACKO gateway, reached by `backend/llm.py` (no port) |

The two React apps are independent Vite projects. Both talk only to the backend and share the same SQLite database, so a claim filed in the customer app appears immediately in the ops queue. The assistant runs inside the backend: the agent loop calls the model, the model may call the five tools, and the tools reuse the same preview and file logic as the REST endpoints — the model never touches the database directly.

## API documentation

Base URL: `http://localhost:8000`

All timestamps are IST with no timezone suffix. There is no authentication in this build. Errors return a JSON body such as `{"detail": "..."}` with status `400`, `404` or `422`.

### `GET /api/health`

- **What it does:** Checks that the API process and database connection are alive.
- **Request body:** none.
- **Response:** `{"status": "ok"}`
- **Example:**

```json
{"status": "ok"}
```

### `POST /api/admin/reset`

- **What it does:** Drops and re-seeds the database from `data/seed_claims.json`, `data/policies.json` and `data/garages.json`.
- **Request body:** `{}`
- **Response:** `{"ok": true}`
- **Example:**

```http
POST /api/admin/reset
Content-Type: application/json

{}
```

```json
{"ok": true}
```

### `POST /api/admin/run-sla`

- **What it does:** Applies the B5 SLA rules as of the supplied `now`, not the system clock, and writes audit/outbox rows.
  - **S1:** `DOCS_PENDING`, fewer than 3 reminders sent, at least 72 hours since the last reminder (or status change) → send `REMINDER`, increment `reminders_sent`, set `last_reminder_at`.
  - **S2:** `DOCS_PENDING`, 3 reminders sent, at least 15 days since `status_updated_at` → set `AUTO_CLOSED` and send an `AUTO_CLOSED` customer message.
  - **S3:** `MANUAL_REVIEW` or `SENIOR_REVIEW`, more than 48 hours since `status_updated_at` → send `SLA_BREACH` to the ops lead.
- **Request body:** `{"now": "YYYY-MM-DDTHH:MM:SS"}`
- **Response:** `{"actions": [{"claim_id": "...", "action": "REMINDER_SENT" | "AUTO_CLOSED" | "SLA_BREACH"}]}`
- **Example:**

```http
POST /api/admin/run-sla
Content-Type: application/json

{"now": "2026-12-12T18:00:00"}
```

```json
{
  "actions": [
    {"claim_id": "CL-0111", "action": "REMINDER_SENT"},
    {"claim_id": "CL-0113", "action": "AUTO_CLOSED"},
    {"claim_id": "CL-0115", "action": "SLA_BREACH"}
  ]
}
```

`POST /admin/run-sla` is an alias of the same operation.

### `POST /api/claims`

- **What it does:** Files a claim, runs triage (documents, depreciation, flags, rules R1–R8), saves the claim and writes the initial outbox messages.
- **Request body:** one claim object in the same shape as `data/practice_claims.json`: `policy_no`, `claim_type`, `incident_date`, `garage_id`, `description`, `declarations`, `documents_submitted`, `estimate`, optional `claim_id` and `reported_at` (defaults to the current IST time). Estimate `part_type` must be one of `metal`, `plastic`, `rubber`, `fibreglass`, `glass`, `paint`, `labour` (theft claims are exempt from this check). A duplicate `claim_id` returns 400.
- **Response:** `claim_id`, `status`, `flags`, `estimated_payable_inr`, `missing_documents`, `notifications`.
- **Example:**

```http
POST /api/claims
Content-Type: application/json

{
  "policy_no": "MP-1006",
  "claim_type": "accident",
  "incident_date": "2026-12-01",
  "reported_at": "2026-12-01T20:00:00",
  "garage_id": "G-01",
  "description": "Reversed into a pole; rear bumper cracked.",
  "declarations": {
    "driver_had_valid_licence": true,
    "alcohol_involved": false,
    "commercial_use": false,
    "cause": "collision"
  },
  "documents_submitted": ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
  "estimate": [
    {"item": "Rear bumper", "part_type": "plastic", "amount_inr": 7000},
    {"item": "Paint", "part_type": "paint", "amount_inr": 3000},
    {"item": "Labour", "part_type": "labour", "amount_inr": 2000}
  ]
}
```

```json
{
  "claim_id": "PC-1",
  "status": "FAST_TRACK_APPROVED",
  "flags": [],
  "estimated_payable_inr": 6750,
  "missing_documents": [],
  "notifications": ["ACK", "APPROVED"]
}
```

### `POST /api/claims/preview`

- **What it does:** Runs the same engine without saving anything. Used by the customer app for the live payout preview.
- **Request body:** the claim fields relevant to assessment (`policy_no` required; `claim_type`, `incident_date`, `garage_id`, `declarations`, `documents_submitted`, `estimate`, `reported_at` optional).
- **Response:** the full engine result: `status`, `flags`, `estimated_payable_inr`, `missing_documents`, `notifications`, `reasons`, `rule`, and `breakdown` (lines, gross, depreciation, deductible, payout, IDV, NCB, garage network).
- **Example:**

```http
POST /api/claims/preview
Content-Type: application/json

{
  "policy_no": "MP-1001",
  "claim_type": "accident",
  "incident_date": "2026-12-01",
  "garage_id": "G-01",
  "documents_submitted": ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
  "estimate": [{"item": "Bumper", "part_type": "metal", "amount_inr": 5000}]
}
```

```json
{
  "status": "FAST_TRACK_APPROVED",
  "flags": [],
  "estimated_payable_inr": 4000,
  "missing_documents": [],
  "notifications": ["ACK", "APPROVED"],
  "rule": "R7",
  "reasons": [
    "Depreciation: zero-dep add-on applies (0/2 approved claims used this policy year); no depreciation on any line.",
    "Payout: estimated payable ₹4,000.",
    "R7: payout ₹4,000 is at most ₹25,000 and Silk Board Motors is in-network; FAST_TRACK_APPROVED."
  ],
  "breakdown": {
    "lines": [{"item": "Bumper", "part_type": "metal", "amount_inr": 5000, "depreciation_percent": 0, "net_inr": 5000}],
    "gross_inr": 5000,
    "depreciation_inr": 0,
    "deductible_inr": 1000,
    "payout_inr": 4000,
    "idv_inr": 650000,
    "ncb_at_stake_inr": 2800,
    "garage_network": true
  }
}
```

### `GET /api/claims`

- **What it does:** Returns the ops queue: every claim joined with the policy holder, vehicle and garage. Seeded claims without stored flags or payout are filled from the engine.
- **Request body:** none.
- **Response:** `{"claims": [...]}` with `claim_id`, `policy_no`, `holder_first_name`, `city`, `vehicle`, `claim_type`, `incident_date`, `reported_at`, `status`, `status_updated_at`, `hours_in_status`, `flags`, `missing_documents`, `estimated_payable_inr`, `payout_inr`, `approved_amount_inr`, `garage_name`, `garage_network`, `reminders_sent`.
- **Example:**

```http
GET /api/claims
```

```json
{
  "claims": [
    {
      "claim_id": "CL-0115",
      "policy_no": "MP-1002",
      "holder_first_name": "Sneha",
      "city": "Pune",
      "vehicle": {"make_model": "Maruti Swift", "reg_no": "MH-12-CD-5678"},
      "claim_type": "accident",
      "incident_date": "2026-11-18",
      "status": "MANUAL_REVIEW",
      "hours_in_status": 57.0,
      "flags": [],
      "estimated_payable_inr": 21600,
      "payout_inr": 21600,
      "garage_name": "Baner Auto Works",
      "garage_network": true,
      "reminders_sent": 0
    }
  ]
}
```

### `GET /api/claims/{claim_id}`

- **What it does:** Returns one claim with everything the ops detail page needs: policy, vehicle, garage, engine rule and reasons, payout breakdown, legal status transitions, audit trail and outbox.
- **Request body:** none.
- **Response:** the claim view plus `policy`, `garage`, `rule`, `breakdown`, `reasons`, `reasons_source` (`engine_at_filing` or `recomputed`), `allowed_transitions`, `hours_in_status`, `audit`, `outbox`.
- **Example:**

```http
GET /api/claims/CL-0115
```

```json
{
  "claim_id": "CL-0115",
  "policy_no": "MP-1002",
  "status": "MANUAL_REVIEW",
  "allowed_transitions": ["APPROVED", "REJECTED", "DOCS_PENDING"],
  "rule": "R7",
  "reasons": ["R7: payout ₹21,600 is at most ₹25,000 and Baner Auto Works is in-network; FAST_TRACK_APPROVED."],
  "reasons_source": "recomputed",
  "hours_in_status": 57.0,
  "policy": {"policy_no": "MP-1002", "holder_first_name": "Sneha", "vehicle": {"make_model": "Maruti Swift", "reg_no": "MH-12-CD-5678"}},
  "garage": {"garage_id": "G-03", "name": "Baner Auto Works", "network": true},
  "breakdown": {"payout_inr": 21600},
  "audit": [],
  "outbox": [
    {"recipient": "customer", "template": "ACK", "message": "We received claim CL-0115. We'll keep you updated."}
  ]
}
```

### `POST /api/claims/{claim_id}/status`

- **What it does:** Moves a claim to an allowed ops status, records the change in the audit log and writes the matching customer message. Rejections require a reason. Allowed moves:
  - `REJECT_RECOMMENDED` → `REJECTED`, `MANUAL_REVIEW`
  - `MANUAL_REVIEW` / `SENIOR_REVIEW` → `APPROVED`, `REJECTED`, `DOCS_PENDING`
  - `DOCS_PENDING` → `MANUAL_REVIEW`, `REJECTED`
  - `APPROVED` / `FAST_TRACK_APPROVED` → `SETTLED`
- **Request body:** `{"status": "...", "note": "...", "actor": "ops", "approved_amount_inr": 21600, "missing_documents": ["PHOTOS"]}`. `note` is required when rejecting; `approved_amount_inr` and `missing_documents` are optional.
- **Response:** the updated claim in the same shape as `GET /api/claims/{claim_id}`.
- **Example:**

```http
POST /api/claims/CL-0115/status
Content-Type: application/json

{"status": "REJECTED", "note": "Policy does not cover this damage.", "actor": "ops"}
```

```json
{
  "claim_id": "CL-0115",
  "status": "REJECTED",
  "audit": [
    {"actor": "ops", "old_status": "MANUAL_REVIEW", "new_status": "REJECTED", "note": "Policy does not cover this damage."}
  ],
  "outbox": [
    {"recipient": "customer", "template": "REJECTED", "message": "Claim CL-0115 was not approved. Reason: Policy does not cover this damage."}
  ]
}
```

### `POST /api/claims/{claim_id}/notes`

- **What it does:** Adds an internal ops note to the audit trail. Notes are not shown to the customer.
- **Request body:** `{"note": "...", "actor": "ops"}`
- **Response:** the updated claim in the same shape as `GET /api/claims/{claim_id}`.
- **Example:**

```http
POST /api/claims/CL-0115/notes
Content-Type: application/json

{"note": "Called the garage; estimate confirmed.", "actor": "ops"}
```

```json
{
  "claim_id": "CL-0115",
  "audit": [
    {"actor": "ops", "old_status": "MANUAL_REVIEW", "new_status": "MANUAL_REVIEW", "note": "Called the garage; estimate confirmed."}
  ]
}
```

### `POST /api/claims/{claim_id}/documents`

- **What it does:** Adds customer-submitted documents to a `DOCS_PENDING` claim and re-runs triage. If everything required is now present, the claim moves on automatically.
- **Request body:** `{"policy_no": "MP-1001", "documents": ["PHOTOS", "REPAIR_ESTIMATE"]}`
- **Response:** the customer-safe tracking view, same shape as `GET /api/track/{claim_id}`.
- **Example:**

```http
POST /api/claims/CL-0112/documents
Content-Type: application/json

{"policy_no": "MP-1001", "documents": ["PHOTOS", "REPAIR_ESTIMATE"]}
```

```json
{
  "claim_id": "CL-0112",
  "status": "MANUAL_REVIEW",
  "documents": ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
  "missing_documents": [],
  "estimated_payable_inr": 11500
}
```

### `POST /api/claims/{claim_id}/ncb-decision`

- **What it does:** Records the customer's decision on a `CUSTOMER_CONFIRMATION_PENDING` claim. `proceed: true` carries on with triage (fast track or manual review); `proceed: false` withdraws the claim and keeps the no-claim bonus.
- **Request body:** `{"policy_no": "MP-1001", "proceed": true}`
- **Response:** the customer-safe tracking view, same shape as `GET /api/track/{claim_id}`.
- **Example:**

```http
POST /api/claims/CL-0117/ncb-decision
Content-Type: application/json

{"policy_no": "MP-1001", "proceed": false}
```

```json
{
  "claim_id": "CL-0117",
  "status": "WITHDRAWN",
  "estimated_payable_inr": 1000,
  "ncb_at_stake_inr": 2800,
  "messages": [
    {"template": "WITHDRAWN", "message": "Claim CL-0117 is withdrawn. Your no-claim bonus is safe."}
  ]
}
```

### `GET /api/track/{claim_id}`

- **What it does:** Customer-safe claim view: no internal notes, flags, rule codes or actors. Used by the tracking page.
- **Request body:** none; `policy_no` is passed as a query parameter.
- **Response:** `claim_id`, `policy_no`, `claim_type`, `incident_date`, `reported_at`, `status`, `status_updated_at`, `documents`, `missing_documents`, `estimated_payable_inr`, `ncb_at_stake_inr`, `timeline` (status changes only), `messages` (customer messages only).
- **Example:**

```http
GET /api/track/CL-0112?policy_no=MP-1001
```

```json
{
  "claim_id": "CL-0112",
  "policy_no": "MP-1001",
  "claim_type": "glass",
  "incident_date": "2026-11-15",
  "status": "DOCS_PENDING",
  "documents": ["RC"],
  "missing_documents": ["PHOTOS", "REPAIR_ESTIMATE"],
  "estimated_payable_inr": 11500,
  "ncb_at_stake_inr": 2800,
  "timeline": [],
  "messages": [
    {"at": "2026-12-10T09:00:00", "template": "ACK", "message": "We received claim CL-0112. We'll keep you updated."},
    {"at": "2026-12-10T09:00:00", "template": "DOCS_MISSING", "message": "Claim CL-0112 needs more documents: photos of the damage, repair estimate."},
    {"at": "2026-12-11T09:00:00", "template": "REMINDER", "message": "Reminder: claim CL-0112 still needs these documents: photos of the damage, repair estimate."}
  ]
}
```

### `GET /api/customer/notifications`

- **What it does:** Returns every customer-facing outbox message across all claims on a policy, newest first, with read state. Powers the customer inbox. `recipient = 'ops_lead'` messages (SLA breaches) are never returned.
- **Request body:** none. `policy_no` is required as a query parameter; optional `filter=all|unread|action` and `claim_id`.
- **Response:** `notifications` (`id`, `claim_id`, `claim_type`, `claim_status`, `at`, `template`, `message`, `read`, `read_at`) and `unread_count` across the whole policy.
- **Example:**

```http
GET /api/customer/notifications?policy_no=MP-1001
```

```json
{
  "notifications": [
    {
      "id": 24,
      "claim_id": "CL-0112",
      "claim_type": "glass",
      "claim_status": "DOCS_PENDING",
      "at": "2026-12-11T09:00:00",
      "template": "REMINDER",
      "message": "Reminder: claim CL-0112 still needs these documents: photos of the damage, repair estimate.",
      "read": false,
      "read_at": null
    },
    {
      "id": 23,
      "claim_id": "CL-0112",
      "claim_type": "glass",
      "claim_status": "DOCS_PENDING",
      "at": "2026-12-10T09:00:00",
      "template": "DOCS_MISSING",
      "message": "Claim CL-0112 needs more documents: photos of the damage, repair estimate.",
      "read": false,
      "read_at": null
    },
    {
      "id": 22,
      "claim_id": "CL-0112",
      "claim_type": "glass",
      "claim_status": "DOCS_PENDING",
      "at": "2026-12-10T09:00:00",
      "template": "ACK",
      "message": "We received claim CL-0112. We'll keep you updated.",
      "read": true,
      "read_at": "2026-12-10T09:00:00"
    }
  ],
  "unread_count": 2
}
```

### `GET /api/customer/notifications/unread-count`

- **What it does:** Lightweight count for the header badge. Same customer-only, policy-scoped rules as the inbox endpoint.
- **Request body:** none; `policy_no` is required as a query parameter.
- **Response:** `{"unread_count": 2}`
- **Example:** `GET /api/customer/notifications/unread-count?policy_no=MP-1001` → `{"unread_count": 2}`

### `POST /api/customer/notifications/{notification_id}/read`

- **What it does:** Marks one customer message read. A message on another policy returns `404`.
- **Request body:** `{"policy_no": "MP-1001"}`
- **Response:** `{"id", "read", "read_at", "unread_count"}`
- **Example:**

```http
POST /api/customer/notifications/24/read
Content-Type: application/json

{"policy_no": "MP-1001"}
```

```json
{"id": 24, "read": true, "read_at": "2026-12-12T18:00:00", "unread_count": 1}
```

### `POST /api/customer/notifications/read-all`

- **What it does:** Marks every unread customer message on a policy read.
- **Request body:** `{"policy_no": "MP-1001"}`
- **Response:** `{"updated": 2, "unread_count": 0}`
- **Example:**

```http
POST /api/customer/notifications/read-all
Content-Type: application/json

{"policy_no": "MP-1001"}
```

```json
{"updated": 2, "unread_count": 0}
```

### `GET /api/garages`

- **What it does:** Lists garages and whether each is in the cashless network.
- **Request body:** none.
- **Response:** `{"garages": [{"garage_id", "name", "city", "network"}]}`
- **Example:**

```http
GET /api/garages
```

```json
{
  "garages": [
    {"garage_id": "G-01", "name": "Silk Board Motors", "city": "Bengaluru", "network": true},
    {"garage_id": "G-02", "name": "Hebbal Car Clinic", "city": "Bengaluru", "network": false}
  ]
}
```

### `POST /api/policies/lookup`

- **What it does:** Finds a policy by policy number plus vehicle registration and returns the policy with its claims. Used by the customer login screen.
- **Request body:** `{"policy_no": "MP-1001", "reg_no": "KA-01-AB-1234"}`
- **Response:** `{"policy": {...}, "claims": [{"claim_id", "claim_type", "incident_date", "status"}]}`
- **Example:**

```http
POST /api/policies/lookup
Content-Type: application/json

{"policy_no": "MP-1001", "reg_no": "KA-01-AB-1234"}
```

```json
{
  "policy": {
    "policy_no": "MP-1001",
    "holder_first_name": "Arjun",
    "city": "Bengaluru",
    "vehicle": {"make_model": "Hyundai i20", "reg_no": "KA-01-AB-1234"},
    "idv_inr": 650000,
    "start_date": "2026-08-10",
    "end_date": "2027-08-09",
    "zero_dep_addon": true,
    "ncb_percent": 20,
    "base_od_premium_inr": 14000
  },
  "claims": [
    {"claim_id": "CL-0112", "claim_type": "glass", "incident_date": "2026-11-15", "status": "DOCS_PENDING"}
  ]
}
```

### `POST /api/agent/chat`

- **What it does:** Runs one turn of the claim-filing assistant. The customer app sends the chat history; the assistant may call `lookup_policy`, `list_garages`, `required_documents`, `preview_claim` and `file_claim`. Every call is logged and returned so the customer can inspect it.
- **Request body:** `{"messages": [{"role": "user", "content": "..."}], "draft": {...}, "confirmed": false}`. `messages` must be a non-empty list. `draft` is the reviewed draft the customer app is showing, if any. `confirmed` must be the literal JSON boolean `true` and is set only when the customer presses Confirm.
- **Response:** `{"reply", "draft", "tool_calls", "needs_confirmation", "filed_claim"}`. `tool_calls` is a list of `{"name", "input", "output"}` including blocked or skipped calls. `needs_confirmation` is true when the assistant is waiting for the customer; `filed_claim` is the filed claim summary or `null`.
- **Safety rules (enforced in code):** `file_claim` is refused unless `confirmed` is the literal boolean `true` and `lookup_policy` has already succeeded in the same conversation. On a confirmed turn the backend files the exact `draft` the customer app sent and ignores a retyped draft from the model. A confirmation written by the model is stripped. The assistant never approves or rejects a claim itself; it uses the same Level 2 engine through `preview_claim` and `file_claim`. The loop is capped at 6 model turns and 12 tool calls.
- **Errors:** `400` when `messages` is empty, `draft` is not an object, or `confirmed` is true without a draft; `500` with a plain-English message when the model gateway fails.
- **Example:**

```http
POST /api/agent/chat
Content-Type: application/json

{
  "messages": [
    {"role": "user", "content": "Last night someone hit my rear bumper in the parking lot, policy MP-1001."}
  ],
  "draft": {},
  "confirmed": false
}
```

```json
{
  "reply": "Sorry to hear that. Could you share your vehicle registration number?",
  "draft": null,
  "tool_calls": [],
  "needs_confirmation": false,
  "filed_claim": null
}
```

To file, the customer app resends the same conversation with `"confirmed": true` and the reviewed `draft`. The backend uses that exact draft — not a retyped one from the model — so the claim filed is the one the customer saw.

The customer screen lives at `/assistant` in the customer app, linked from the home hero ("Describe what happened"). The normal claim wizard stays available as the fallback.

## Status reference

`DOCS_PENDING`, `CUSTOMER_CONFIRMATION_PENDING`, `REJECT_RECOMMENDED`, `MANUAL_REVIEW`, `SENIOR_REVIEW`, `FAST_TRACK_APPROVED`, `APPROVED`, `SETTLED`, `REJECTED`, `AUTO_CLOSED`, `WITHDRAWN`.

## Who decides what

| Situation | Decided by | Result |
|---|---|---|
| Payout ≤ ₹25,000, network garage, all documents, no flags (R7) | Engine, automatically | `FAST_TRACK_APPROVED` + APPROVED message |
| Policy inactive or exclusion (R1/R2) | Engine recommends, **ops confirms** | `REJECT_RECOMMENDED`, no customer message until ops rejects with a written reason |
| Missing documents (R3) | Customer | `DOCS_PENDING`; triage re-runs when they add documents |
| Theft, total loss, payout > ₹1,00,000 (R4) | Senior ops | `SENIOR_REVIEW` |
| Early, late, possible duplicate, anything else (R5/R8) | Ops | `MANUAL_REVIEW` |
| Payout smaller than the no-claim bonus at stake (R6) | Customer | Claim anyway (continues to R7/R8) or withdraw |
| Payment | Ops | `APPROVED` / `FAST_TRACK_APPROVED` → `SETTLED` |

Every automatic decision is written to the audit log with `actor: engine` and the reasons, shown at the top of the ops claim detail.

## Level 3 option chosen: 3A claim-filing assistant

The customer app has a second way to file: a chat screen at `/assistant`, linked from the home hero and top nav.

- The customer describes what happened in their own words. The assistant asks for the registration, looks up the policy, checks the required documents, looks up garages, runs the Level 2 preview and shows a draft card with the live payout, deductions, declarations, documents and warnings.
- Tool calls appear under each assistant reply as small expandable lines showing the tool name, input and result. Blocked or skipped calls are shown too.
- Nothing is filed until the customer presses **Confirm and file** on the draft card. That resends the turn with the literal boolean `confirmed: true` and the reviewed draft.
- After filing, the screen shows the filed claim, the status, the estimated payout and a **Track claim** button that opens the normal tracking page.
- **Use the form** in the header (and the link under the chat) switches to the normal claim wizard, which is unchanged.

Hard rules live in `backend/agent.py`, not only in the prompt:

- `file_claim` is blocked unless the request contains literal `confirmed: true` and `lookup_policy` has succeeded earlier in the same conversation.
- Any confirmation the model writes in its own text is stripped before the turn is accepted.
- The assistant has no database access of its own; it acts only through the five exposed tools. The Level 2 engine stays pure and makes no LLM calls.
- If the assistant is unsure or a tool fails, it asks the customer for the missing detail instead of guessing; it never approves money or rejects a claim.

## What's done, what isn't

- [x] **Level 1** — Separate customer (`:3000`) and ops (`:3001`) React apps sharing one FastAPI/SQLite backend. Policy lookup, claim filing wizard, live payout preview, customer tracking, customer notification inbox with read state, ops queue with filters/sorting/overdue highlighting, claim detail, status transitions, notes, audit trail, outbox, persistence and reset.
- [x] **Level 2** — Document checks, depreciation, zero-dep limit, deductible and IDV cap, all B2 flags, triage R1–R8 including NCB advisory, outbox notifications (including seeded messages for the 13 demo claims), and the S1–S3 SLA job via `POST /api/admin/run-sla`. The provided checker scores **7/7** on the practice claims.
- [x] **Level 3A** — Claim-filing assistant: chat screen at `/assistant`, visible tool calls, reviewed draft with live payout, explicit Confirm before `file_claim`, and tracking after filing. 3B (ops copilot) was not built.


