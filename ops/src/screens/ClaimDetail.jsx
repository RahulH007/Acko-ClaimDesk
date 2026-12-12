import { useCallback, useEffect, useState } from "react";
import { API_BASE } from "../api";
import {
  NEEDS_ACTION_STATUSES,
  claimTypeLabel,
  documentLabel,
  flagLabel,
  formatDate,
  formatHours,
  formatInr,
  formatTimestamp,
  payoutOf,
  statusCopy,
} from "../opsCopy";

const PART_LABELS = {
  metal: "Metal",
  plastic: "Plastic",
  rubber: "Rubber",
  fibreglass: "Fibreglass",
  glass: "Glass",
  paint: "Paint",
  labour: "Labour",
  total: "Total / other",
};

function partLabel(type) {
  return PART_LABELS[type] || String(type || "—");
}

function isOverdue(claim) {
  return (
    NEEDS_ACTION_STATUSES.includes(claim.status) &&
    typeof claim.hours_in_status === "number" &&
    claim.hours_in_status > 48
  );
}

const FALLBACK_TRANSITIONS = {
  REJECT_RECOMMENDED: ["REJECTED", "MANUAL_REVIEW"],
  MANUAL_REVIEW: ["APPROVED", "REJECTED", "DOCS_PENDING"],
  SENIOR_REVIEW: ["APPROVED", "REJECTED", "DOCS_PENDING"],
  APPROVED: ["SETTLED"],
  FAST_TRACK_APPROVED: ["SETTLED"],
};

function actionLabel(nextStatus, claim) {
  const payout = formatInr(payoutOf(claim));
  switch (nextStatus) {
    case "APPROVED":
      return `Approve ${payout}`;
    case "SETTLED":
      return `Mark settled ${formatInr(
        claim.approved_amount_inr ?? payoutOf(claim)
      )}`;
    case "REJECTED":
      return "Reject";
    case "DOCS_PENDING":
      return "Request documents";
    case "MANUAL_REVIEW":
      return "Send to manual review";
    case "SENIOR_REVIEW":
      return "Send to senior review";
    default:
      return statusCopy(nextStatus).label;
  }
}

function buildHistory(claim) {
  const audit = (claim.audit || []).map((entry) => {
    const isNote = entry.old_status === entry.new_status;
    return {
      key: `audit-${entry.id}`,
      at: entry.at,
      kind: isNote ? "note" : "status",
      kindLabel: isNote ? "Note" : "Status change",
      title: isNote
        ? `Note by ${entry.actor}`
        : `${statusCopy(entry.old_status || entry.new_status).label} → ${
            statusCopy(entry.new_status).label
          }`,
      body: entry.note,
      actor: isNote ? "" : `by ${entry.actor}`,
    };
  });

  const messages = (claim.outbox || []).map((message) => ({
    key: `message-${message.id}`,
    at: message.at,
    kind: "message",
    kindLabel: "Customer message",
    title: `Sent to ${message.recipient}`,
    body: message.message,
    actor: message.template,
  }));

  return [...audit, ...messages].sort(
    (left, right) => new Date(right.at).getTime() - new Date(left.at).getTime()
  );
}

function buildDocumentRows(claim) {
  const submitted = new Set(claim.documents_submitted || []);
  const missing = new Set(claim.missing_documents || []);
  const codes = [...new Set([...submitted, ...missing])];

  return codes.map((code) => ({
    code,
    label: documentLabel(code),
    submitted: submitted.has(code),
  }));
}

export default function ClaimDetail({ claimId, onBack }) {
  const [state, setState] = useState({
    state: "loading",
    claim: null,
    error: "",
  });
  const [attempt, setAttempt] = useState(0);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [note, setNote] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [noteSaved, setNoteSaved] = useState(false);

  const load = useCallback(
    async (signal, quiet = false) => {
      if (!quiet) {
        setState({ state: "loading", claim: null, error: "" });
      }
      try {
        const response = await fetch(
          `${API_BASE}/api/claims/${encodeURIComponent(claimId)}`,
          { signal }
        );

        let body = {};
        try {
          body = await response.json();
        } catch {
          body = {};
        }

        if (!response.ok) {
          setState({
            state: "error",
            claim: null,
            error:
              typeof body.detail === "string"
                ? body.detail
                : "We couldn't load this claim.",
          });
          return;
        }

        setState({ state: "ready", claim: body, error: "" });
      } catch (error) {
        if (error.name === "AbortError") return;
        setState({
          state: "error",
          claim: null,
          error:
            "Couldn't reach the claim service. Please try again in a moment.",
        });
      }
    },
    [claimId]
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, attempt]);

  async function runAction(nextStatus, noteText) {
    setActionBusy(true);
    setActionError("");
    try {
      const response = await fetch(
        `${API_BASE}/api/claims/${encodeURIComponent(claimId)}/status`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: nextStatus,
            note: noteText,
            actor: "ops",
          }),
        }
      );

      let body = {};
      try {
        body = await response.json();
      } catch {
        body = {};
      }

      if (!response.ok) {
        throw new Error(
          typeof body.detail === "string"
            ? body.detail
            : "The status change was rejected."
        );
      }

      setRejecting(false);
      setReason("");
      await load(undefined, true);
    } catch (error) {
      setActionError(error.message || "The status change failed.");
    } finally {
      setActionBusy(false);
    }
  }

  function handleAction(nextStatus) {
    setActionError("");
    if (nextStatus === "REJECTED") {
      setRejecting(true);
      return;
    }
    runAction(nextStatus, "");
  }

  function submitReject(event) {
    event.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed) {
      setActionError("Write the reason for the rejection; the customer will see it.");
      return;
    }
    runAction("REJECTED", trimmed);
  }

  async function submitNote(event) {
    event.preventDefault();
    const trimmed = note.trim();
    if (!trimmed) {
      setNoteError("Write a note first.");
      return;
    }

    setNoteBusy(true);
    setNoteError("");
    setNoteSaved(false);
    try {
      const response = await fetch(
        `${API_BASE}/api/claims/${encodeURIComponent(claimId)}/notes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: trimmed, actor: "ops" }),
        }
      );

      let body = {};
      try {
        body = await response.json();
      } catch {
        body = {};
      }

      if (!response.ok) {
        throw new Error(
          typeof body.detail === "string"
            ? body.detail
            : "The note couldn't be saved."
        );
      }

      setNote("");
      await load(undefined, true);
      setNoteSaved(true);
    } catch (error) {
      setNoteError(error.message || "The note couldn't be saved.");
    } finally {
      setNoteBusy(false);
    }
  }

  if (state.state === "loading") {
    return (
      <section className="board">
        <button type="button" className="link-button" onClick={onBack}>
          ← Back to queue
        </button>
        <p className="queue-empty">Loading claim {claimId}…</p>
      </section>
    );
  }

  if (state.state === "error") {
    return (
      <section className="board">
        <button type="button" className="link-button" onClick={onBack}>
          ← Back to queue
        </button>
        <p className="queue-error" role="alert">
          {state.error}
        </p>
        <div className="detail-actions">
          <button
            type="button"
            className="refresh"
            onClick={() => setAttempt((current) => current + 1)}
          >
            Try again
          </button>
        </div>
      </section>
    );
  }

  const claim = state.claim;
  const status = statusCopy(claim.status);
  const policy = claim.policy || {};
  const vehicle = policy.vehicle || {};
  const breakdown = claim.breakdown || {};
  const overdue = isOverdue(claim);
  const payout = payoutOf(claim);
  const transitions = Array.isArray(claim.allowed_transitions)
    ? claim.allowed_transitions
    : FALLBACK_TRANSITIONS[claim.status] || [];
  const history = buildHistory(claim);
  const documents = buildDocumentRows(claim);

  return (
    <section className="board">
      <div className="detail-top">
        <button type="button" className="link-button" onClick={onBack}>
          ← Back to queue
        </button>
        <span className="detail-claim-id">{claim.claim_id}</span>
      </div>

      <div className="detail-head">
        <div>
          <p className="eyebrow">
            {claim.policy_no} · {claimTypeLabel(claim.claim_type)} claim
          </p>
          <h1>{policy.holder_first_name || "Claim"}</h1>
          <p className="lede">
            Incident on {formatDate(claim.incident_date)} · reported{" "}
            {formatTimestamp(claim.reported_at)}
          </p>
        </div>
        <div className="detail-status">
          <span className={`status-pill large tone-${status.tone}`}>
            {status.label}
          </span>
          <span className={overdue ? "hours overdue" : "hours"}>
            {formatHours(claim.hours_in_status)} in status
          </span>
          {overdue && (
            <span className="overdue-note">
              Waiting over 48 hours — needs a decision
            </span>
          )}
        </div>
      </div>

      <section className="engine-box">
        <div className="engine-top">
          <div>
            <p className="engine-eyebrow">Engine decision</p>
            <h2>
              Rule <span className="rule-code">{claim.rule || "—"}</span> fired
            </h2>
          </div>
          <div className="engine-verdict">
            <span className="engine-verdict-label">Current status</span>
            <span className={`status-pill tone-${status.tone}`}>
              {status.label}
            </span>
            <strong>{formatInr(payout)}</strong>
          </div>
        </div>
        <p className="engine-source">
          {claim.reasons_source === "engine_at_filing"
            ? "Decision recorded when the claim was filed."
            : "Seed claim: recalculated with today's engine for context."}
        </p>
        {(claim.reasons || []).length > 0 ? (
          <ul className="engine-reasons">
            {claim.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : (
          <p className="detail-empty">No engine reasons recorded.</p>
        )}
      </section>

      <section className="detail-card action-card">
        <h2>Actions</h2>
        {transitions.length > 0 ? (
          <div className="action-buttons">
            {transitions.map((nextStatus) => (
              <button
                key={nextStatus}
                type="button"
                className={`action-button${
                  nextStatus === "REJECTED" ? " danger" : ""
                }`}
                disabled={actionBusy}
                onClick={() => handleAction(nextStatus)}
              >
                {actionLabel(nextStatus, claim)}
              </button>
            ))}
          </div>
        ) : (
          <p className="detail-empty">
            No further actions are available from this status.
          </p>
        )}

        {rejecting && (
          <form className="reject-form" onSubmit={submitReject}>
            <label className="form-field">
              <span>Reason for rejection</span>
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={3}
                placeholder="The customer will see this. Explain why the claim isn't covered."
                autoFocus
              />
            </label>
            <div className="form-actions">
              <button
                type="button"
                className="refresh"
                disabled={actionBusy}
                onClick={() => {
                  setRejecting(false);
                  setReason("");
                  setActionError("");
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="action-button danger"
                disabled={actionBusy}
              >
                {actionBusy ? "Rejecting…" : "Confirm rejection"}
              </button>
            </div>
          </form>
        )}

        {actionError && (
          <p className="action-error" role="alert">
            {actionError}
          </p>
        )}

        <div className="note-box">
          <h3>Note</h3>
          <form onSubmit={submitNote}>
            <textarea
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
                setNoteSaved(false);
              }}
              rows={3}
              placeholder="Add a note for the ops team. The customer won't see this."
            />
            <div className="form-actions">
              {noteSaved && <span className="note-saved">Note saved</span>}
              <button type="submit" className="refresh" disabled={noteBusy}>
                {noteBusy ? "Saving…" : "Add note"}
              </button>
            </div>
            {noteError && (
              <p className="action-error" role="alert">
                {noteError}
              </p>
            )}
          </form>
        </div>
      </section>

      <div className="detail-grid">
        <section className="detail-card">
          <h2>Policy &amp; vehicle</h2>
          <dl className="fact-list">
            <div>
              <dt>Customer</dt>
              <dd>
                {policy.holder_first_name || "—"}
                {policy.city ? ` · ${policy.city}` : ""}
              </dd>
            </div>
            <div>
              <dt>Policy</dt>
              <dd>
                {claim.policy_no} · {formatDate(policy.start_date)} to{" "}
                {formatDate(policy.end_date)}
              </dd>
            </div>
            <div>
              <dt>Vehicle</dt>
              <dd>
                {[vehicle.make_model, vehicle.reg_no].filter(Boolean).join(" · ") ||
                  "—"}
              </dd>
            </div>
            <div>
              <dt>First registered</dt>
              <dd>{formatDate(vehicle.first_registration_date)}</dd>
            </div>
            <div>
              <dt>Insured value</dt>
              <dd>{formatInr(policy.idv_inr)}</dd>
            </div>
            <div>
              <dt>No-claim bonus</dt>
              <dd>
                {policy.ncb_percent === null || policy.ncb_percent === undefined
                  ? "—"
                  : `${policy.ncb_percent}%`}
              </dd>
            </div>
            <div>
              <dt>Zero-dep add-on</dt>
              <dd>{policy.zero_dep_addon ? "Included" : "Not included"}</dd>
            </div>
            <div>
              <dt>Garage</dt>
              <dd>
                {claim.garage?.name || "—"}
                {claim.garage?.network ? " · cashless" : ""}
              </dd>
            </div>
          </dl>
        </section>

        <section className="detail-card">
          <h2>Documents</h2>
          {documents.length > 0 ? (
            <ul className="doc-check-list">
              {documents.map((doc) => (
                <li key={doc.code} className={doc.submitted ? "have" : "missing"}>
                  <span className="doc-mark" aria-hidden="true">
                    {doc.submitted ? "✓" : "✗"}
                  </span>
                  <span>{doc.label}</span>
                  <span className="doc-state">
                    {doc.submitted ? "Received" : "Missing"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="detail-empty">No documents recorded for this claim.</p>
          )}

          {claim.description && (
            <>
              <h3>What the customer told us</h3>
              <p className="detail-text">{claim.description}</p>
            </>
          )}

          {(claim.flags || []).length > 0 && (
            <>
              <h3>Flags</h3>
              <div className="flag-list">
                {claim.flags.map((value) => (
                  <span key={value} className="flag-chip">
                    {flagLabel(value)}
                  </span>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      <section className="detail-card full">
        <h2>Estimate lines</h2>
        {(claim.estimate || []).length > 0 ? (
          <div className="table-wrap">
            <table className="breakdown-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Part</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {claim.estimate.map((line, index) => (
                  <tr key={`${line.item}-${index}`}>
                    <td>{line.item}</td>
                    <td>{partLabel(line.part_type)}</td>
                    <td className="num">{formatInr(line.amount_inr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="detail-empty">No estimate lines.</p>
        )}
      </section>

      <section className="detail-card full">
        <h2>Payout breakdown</h2>
        {(breakdown.lines || []).length > 0 && (
          <div className="table-wrap">
            <table className="breakdown-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Part</th>
                  <th className="num">Estimate</th>
                  <th className="num">Depreciation</th>
                  <th className="num">Net</th>
                </tr>
              </thead>
              <tbody>
                {breakdown.lines.map((line, index) => (
                  <tr key={`${line.item}-${index}`}>
                    <td>{line.item}</td>
                    <td>{partLabel(line.part_type)}</td>
                    <td className="num">{formatInr(line.amount_inr)}</td>
                    <td className="num">
                      {line.depreciation_percent
                        ? `${line.depreciation_percent}%`
                        : "—"}
                    </td>
                    <td className="num">{formatInr(line.net_inr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="breakdown-totals">
          {breakdown.claim_type === "theft" ? (
            <div>
              <span>IDV</span>
              <strong>{formatInr(breakdown.idv_inr)}</strong>
            </div>
          ) : (
            <>
              <div>
                <span>Gross estimate</span>
                <strong>{formatInr(breakdown.gross_inr)}</strong>
              </div>
              <div>
                <span>Depreciation</span>
                <strong>− {formatInr(breakdown.depreciation_inr)}</strong>
              </div>
            </>
          )}
          <div>
            <span>Deductible</span>
            <strong>− {formatInr(breakdown.deductible_inr)}</strong>
          </div>
          <div>
            <span>Payout</span>
            <strong>{formatInr(breakdown.payout_inr)}</strong>
          </div>
          <div>
            <span>NCB at stake</span>
            <strong>{formatInr(breakdown.ncb_at_stake_inr)}</strong>
          </div>
          {claim.approved_amount_inr !== null &&
            claim.approved_amount_inr !== undefined && (
              <div>
                <span>Approved amount</span>
                <strong>{formatInr(claim.approved_amount_inr)}</strong>
              </div>
            )}
        </div>
      </section>

      <section className="detail-card full">
        <h2>History</h2>
        {history.length > 0 ? (
          <ol className="history-list">
            {history.map((event) => (
              <li key={event.key}>
                <div className="history-head">
                  <span className={`history-kind ${event.kind}`}>
                    {event.kindLabel}
                  </span>
                  <span className="history-time">
                    {formatTimestamp(event.at)}
                  </span>
                </div>
                <strong>{event.title}</strong>
                {event.body && <p>{event.body}</p>}
                {event.actor && <span className="audit-actor">{event.actor}</span>}
              </li>
            ))}
          </ol>
        ) : (
          <p className="detail-empty">Nothing recorded yet.</p>
        )}
      </section>
    </section>
  );
}
