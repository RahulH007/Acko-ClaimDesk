import { useEffect, useState } from "react";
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

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setState({ state: "loading", data: null, error: "" });
      try {
        const query = new URLSearchParams({ policy_no: policy.policy_no });
        const response = await fetch(
          `${API_BASE}/api/track/${encodeURIComponent(claimId)}?${query}`,
          { signal: controller.signal }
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
    }

    load();
    return () => controller.abort();
  }, [claimId, policy.policy_no, attempt]);

  if (state.state === "loading") {
    return (
      <>
        <header className="topbar">
          <div>
            <span className="brand">ClaimDesk</span>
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
            <span className="brand">ClaimDesk</span>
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
          <span className="brand">ClaimDesk</span>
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
