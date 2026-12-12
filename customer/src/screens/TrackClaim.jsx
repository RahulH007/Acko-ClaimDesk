import { useCallback, useEffect, useState } from "react";
import { API_BASE } from "../api";
import {
  claimTypeLabel,
  documentCopy,
  formatDate,
  formatInr,
  statusCopy,
} from "../claimCopy";

function formatTimestamp(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function buildTimeline(claim, status) {
  const events = [];

  if (claim.reported_at) {
    events.push({
      at: claim.reported_at,
      label: "Claim filed",
      detail: "We received your claim and started the assessment.",
    });
  }

  const changes = claim.timeline || [];
  for (const entry of changes) {
    const copy = statusCopy(entry.status);
    events.push({ at: entry.at, label: copy.label, detail: copy.summary });
  }

  // Seed and imported claims have no recorded status changes, so show the
  // current status as the latest known event instead.
  const currentAlreadyShown = changes.some(
    (entry) => entry.status === claim.status
  );
  if (!currentAlreadyShown && claim.status_updated_at) {
    events.push({
      at: claim.status_updated_at,
      label: status.label,
      detail: status.summary,
    });
  }

  return events.sort(
    (left, right) => new Date(left.at).getTime() - new Date(right.at).getTime()
  );
}

export default function TrackClaim({ claimId, policy, onBack }) {
  const [state, setState] = useState({
    state: "loading",
    data: null,
    error: "",
  });
  const [attempt, setAttempt] = useState(0);
  const [selectedDocs, setSelectedDocs] = useState([]);
  const [action, setAction] = useState({ kind: "", busy: false, error: "" });

  const load = useCallback(
    async (signal, quiet = false) => {
      if (!quiet) {
        setState({ state: "loading", data: null, error: "" });
      }
      try {
        const query = new URLSearchParams({ policy_no: policy.policy_no });
        const response = await fetch(
          `${API_BASE}/api/track/${encodeURIComponent(claimId)}?${query}`,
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
            data: null,
            error:
              typeof body.detail === "string"
                ? body.detail
                : "We couldn't load this claim.",
          });
          return;
        }

        setState({ state: "ready", data: body, error: "" });
      } catch (error) {
        if (error.name === "AbortError") return;
        setState({
          state: "error",
          data: null,
          error:
            "We couldn't reach the claims service. Make sure the backend is running on port 8000.",
        });
      }
    },
    [claimId, policy.policy_no]
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, attempt]);

  async function postCustomerAction(path, body, kind) {
    setAction({ kind, busy: true, error: "" });
    try {
      const response = await fetch(
        `${API_BASE}/api/claims/${encodeURIComponent(claimId)}/${path}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );

      let result = {};
      try {
        result = await response.json();
      } catch {
        result = {};
      }

      if (!response.ok) {
        throw new Error(
          typeof result.detail === "string"
            ? result.detail
            : "We couldn't save that. Please try again."
        );
      }

      setSelectedDocs([]);
      await load(undefined, true);
      setAction({ kind: "", busy: false, error: "" });
    } catch (error) {
      setAction({
        kind,
        busy: false,
        error: error.message || "We couldn't save that. Please try again.",
      });
    }
  }

  function toggleDoc(code) {
    setAction((current) => ({ ...current, error: "" }));
    setSelectedDocs((current) =>
      current.includes(code)
        ? current.filter((value) => value !== code)
        : [...current, code]
    );
  }

  function submitDocuments(event) {
    event.preventDefault();
    if (selectedDocs.length === 0) {
      setAction({
        kind: "docs",
        busy: false,
        error: "Tick the documents you've sent first.",
      });
      return;
    }
    postCustomerAction(
      "documents",
      { policy_no: policy.policy_no, documents: selectedDocs },
      "docs"
    );
  }

  function submitNcb(proceed) {
    postCustomerAction(
      "ncb-decision",
      { policy_no: policy.policy_no, proceed },
      proceed ? "ncb-yes" : "ncb-no"
    );
  }

  if (state.state === "loading") {
    return (
      <>
        <header className="topbar">
          <div>
            <span className="brand">
              <span className="brand-logo">
                <img src="/acko-logo.svg" alt="ACKO" />
              </span>
              <span>ClaimDesk</span>
            </span>
            <span className="badge">Customer</span>
          </div>
          <button type="button" className="link-button" onClick={onBack}>
            Back to my claims
          </button>
        </header>
        <section className="track-shell">
          <p className="muted">Loading your claim…</p>
        </section>
      </>
    );
  }

  if (state.state === "error") {
    return (
      <>
        <header className="topbar">
          <div>
            <span className="brand">
              <span className="brand-logo">
                <img src="/acko-logo.svg" alt="ACKO" />
              </span>
              <span>ClaimDesk</span>
            </span>
            <span className="badge">Customer</span>
          </div>
          <button type="button" className="link-button" onClick={onBack}>
            Back to my claims
          </button>
        </header>
        <section className="track-shell">
          <div className="track-card">
            <h2>We couldn't load this claim</h2>
            <p className="error" role="alert">
              {state.error}
            </p>
            <div className="step-actions">
              <button type="button" className="secondary" onClick={onBack}>
                Back to my claims
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => setAttempt((current) => current + 1)}
              >
                Try again
              </button>
            </div>
          </div>
        </section>
      </>
    );
  }

  const claim = state.data;
  const status = statusCopy(claim.status);
  const missing = claim.missing_documents || [];
  const documents = claim.documents || [];
  const messages = claim.messages || [];
  const events = buildTimeline(claim, status);

  return (
    <>
      <header className="topbar">
        <div>
          <span className="brand">
            <span className="brand-logo">
              <img src="/acko-logo.svg" alt="ACKO" />
            </span>
            <span>ClaimDesk</span>
          </span>
          <span className="badge">Customer</span>
        </div>
        <button type="button" className="link-button" onClick={onBack}>
          Back to my claims
        </button>
      </header>

      <section className="track-shell">
        <div className="track-head">
          <div>
            <p className="eyebrow">
              Claim {claim.claim_id} · {claim.policy_no}
            </p>
            <h1>{claimTypeLabel(claim.claim_type)} claim</h1>
            <p className="lede">
              Incident on {formatDate(claim.incident_date)}
            </p>
          </div>
          <span className={`status large ${status.tone}`}>{status.label}</span>
        </div>

        {missing.length > 0 && (
          <section className="need-box" role="status">
            <p className="need-eyebrow">Action needed</p>
            <h2>What we need from you</h2>
            <p>
              Your claim is on hold until these are in. Send them to our claims
              team and we'll pick up where we left off.
            </p>
            {claim.status === "DOCS_PENDING" ? (
              <form className="doc-send-form" onSubmit={submitDocuments}>
                <ul className="need-list">
                  {missing.map((code) => {
                    const doc = documentCopy(code);
                    return (
                      <li key={code}>
                        <label className="doc-check">
                          <input
                            type="checkbox"
                            checked={selectedDocs.includes(code)}
                            onChange={() => toggleDoc(code)}
                            disabled={action.busy}
                          />
                          <span>
                            <strong>{doc.label}</strong>
                            {doc.hint && <small>{doc.hint}</small>}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <div className="doc-send-actions">
                  <button
                    type="submit"
                    className="primary"
                    disabled={action.busy}
                  >
                    {action.kind === "docs" && action.busy
                      ? "Sending…"
                      : "I've sent these"}
                  </button>
                  <span className="doc-send-hint">
                    {selectedDocs.length > 0
                      ? `${selectedDocs.length} selected`
                      : "Tick the ones you've sent"}
                  </span>
                </div>
                {action.kind === "docs" && action.error && (
                  <p className="error" role="alert">
                    {action.error}
                  </p>
                )}
              </form>
            ) : (
              <ul className="need-list">
                {missing.map((code) => {
                  const doc = documentCopy(code);
                  return (
                    <li key={code}>
                      <strong>{doc.label}</strong>
                      {doc.hint && <span>{doc.hint}</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {claim.status === "CUSTOMER_CONFIRMATION_PENDING" && (
          <section className="ncb-box track-section">
            <p className="need-eyebrow">It's your call</p>
            <h2>Claim or keep your no-claim bonus?</h2>
            <p className="ncb-lede">
              The payout on offer is smaller than the no-claim bonus you'd give
              up, so claiming may cost you more than it pays.
            </p>
            <div className="ncb-compare">
              <div className="ncb-option">
                <span className="ncb-option-label">If you claim</span>
                <strong className="ncb-payout">
                  {formatInr(claim.estimated_payable_inr)}
                </strong>
                <span className="ncb-option-note">
                  The estimated payout for this repair.
                </span>
              </div>
              <div className="ncb-option keep">
                <span className="ncb-option-label">If you withdraw</span>
                <strong className="ncb-keep">
                  {formatInr(claim.ncb_at_stake_inr)}
                </strong>
                <span className="ncb-option-note">
                  Your no-claim bonus stays with you.
                </span>
              </div>
            </div>
            <div className="ncb-actions">
              <button
                type="button"
                className="primary"
                disabled={action.busy}
                onClick={() => submitNcb(true)}
              >
                {action.kind === "ncb-yes" && action.busy
                  ? "Submitting…"
                  : "Claim anyway"}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={action.busy}
                onClick={() => submitNcb(false)}
              >
                {action.kind === "ncb-no" && action.busy
                  ? "Withdrawing…"
                  : "Withdraw and keep my bonus"}
              </button>
            </div>
            {(action.kind === "ncb-yes" || action.kind === "ncb-no") &&
              action.error && (
                <p className="error" role="alert">
                  {action.error}
                </p>
              )}
          </section>
        )}

        <div className="track-grid">
          <section className="track-card">
            <p className="card-label">Where it stands</p>
            <span className={`status large ${status.tone}`}>
              {status.label}
            </span>
            <p className="track-summary">{status.summary}</p>
            <p className="muted">
              Last updated {formatTimestamp(claim.status_updated_at)}
            </p>
          </section>

          <section className="track-card">
            <p className="card-label">
              {status.payoutLabel || "Payout estimate"}
            </p>
            <p className="track-payout">
              {formatInr(claim.estimated_payable_inr)}
            </p>
            <p className="muted">
              {status.payoutNote ||
                "This is an estimate. We'll confirm the final amount as your claim progresses."}
            </p>
          </section>
        </div>

        <section className="track-card track-section">
          <h2>What happens next</h2>
          <ol className="next-steps">
            {status.next.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>

        <div className="track-grid track-section">
          <section className="track-card">
            <h2>What happened so far</h2>
            <ol className="timeline">
              {events.map((event, index) => (
                <li key={`${event.at}-${index}`}>
                  <strong>{event.label}</strong>
                  <span>{formatTimestamp(event.at)}</span>
                  {event.detail && (
                    <p className="timeline-detail">{event.detail}</p>
                  )}
                </li>
              ))}
            </ol>
          </section>

          <section className="track-card">
            <h2>Documents you've sent</h2>
            {documents.length > 0 ? (
              <ul className="doc-bullets">
                {documents.map((code) => (
                  <li key={code}>{documentCopy(code).label}</li>
                ))}
              </ul>
            ) : (
              <p className="track-empty">No documents submitted yet.</p>
            )}
          </section>
        </div>

        <section className="track-card track-section">
          <h2>Messages we've sent you</h2>
          {messages.length > 0 ? (
            <ul className="message-list">
              {messages.map((message, index) => (
                <li key={`${message.at}-${index}`}>
                  <p>{message.message}</p>
                  <span>{formatTimestamp(message.at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="track-empty">
              No messages yet. Updates about your claim will appear here.
            </p>
          )}
        </section>
      </section>
    </>
  );
}
