import { useEffect, useState } from "react";
import { API_BASE } from "../api";
import {
  claimTypeLabel,
  formatDate,
  formatInr,
  statusCopy,
} from "../claimCopy";

function BellIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  );
}

export default function Home({
  policy,
  claims,
  onFindAnother,
  onFileClaim,
  onTrackClaim,
  onOpenInbox,
  onOpenAssistant,
}) {
  const vehicle = policy.vehicle || {};
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const query = new URLSearchParams({ policy_no: policy.policy_no });
        const response = await fetch(
          `${API_BASE}/api/customer/notifications/unread-count?${query}`
        );
        if (!response.ok) return;
        const body = await response.json();
        if (!cancelled) setUnread(body.unread_count || 0);
      } catch {
        // The inbox is still reachable if this light count call fails.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [policy.policy_no]);

  return (
    <>
      <header className="topbar home-topbar">
        <div className="home-brand">
          <span className="brand">
            <span className="brand-logo">
              <img src="/acko-logo.svg" alt="ACKO" />
            </span>
            <span>ClaimDesk</span>
          </span>
        </div>
        <nav className="topnav" aria-label="Primary">
          <span className="nav-link current" aria-current="page">
            Overview
          </span>
          <button
            type="button"
            className="nav-link"
            onClick={() =>
              document.getElementById("claims")?.scrollIntoView({ block: "start" })
            }
          >
            Claims
          </button>
          <button
            type="button"
            className="nav-link inbox-link"
            onClick={onOpenInbox}
            aria-label={unread > 0 ? `Inbox, ${unread} unread` : "Inbox"}
          >
            <BellIcon />
            <span className="inbox-link-label">Inbox</span>
            {unread > 0 && (
              <span className="inbox-badge" aria-hidden="true">
                {unread > 9 ? "9+" : unread}
              </span>
            )}
          </button>
          <button type="button" className="nav-link" onClick={onFileClaim}>
            New claim
          </button>
          <button
            type="button"
            className="nav-link"
            onClick={onOpenAssistant}
          >
            Assistant
          </button>
        </nav>
        <button
          type="button"
          className="primary compact home-logout"
          onClick={onFindAnother}
        >
          Log out
        </button>
      </header>

      <div className="home-hero">
        <section className="welcome">
          <p className="eyebrow">Your policy · {policy.policy_no}</p>
          <h1>Manage your motor claims</h1>
          <p className="lede">
            Hi {policy.holder_first_name}, here's where your{" "}
            {vehicle.make_model || "car"} and claims stand today. Start a new claim
            or track one already in progress.
          </p>
          <div className="hero-actions">
            <button type="button" className="primary" onClick={onOpenAssistant}>
              Describe what happened
            </button>
            <button type="button" className="secondary" onClick={onFileClaim}>
              Start a claim
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() =>
                document
                  .getElementById("claims")
                  ?.scrollIntoView({ block: "start" })
              }
            >
              View my claims
            </button>
          </div>
        </section>

        <section className="car-card featured">
          <div className="car-mark" aria-hidden="true">
            {String(vehicle.make_model || "Car").charAt(0)}
          </div>
          <p className="card-label">Your car</p>
          <h2>{vehicle.make_model || "Vehicle"}</h2>
          <p className="reg-plate">{vehicle.reg_no || "Registration unavailable"}</p>

          <dl className="car-facts">
            <div>
              <dt>Policy</dt>
              <dd>{policy.policy_no}</dd>
            </div>
            <div>
              <dt>Covered until</dt>
              <dd>{formatDate(policy.end_date)}</dd>
            </div>
            <div>
              <dt>Insured value</dt>
              <dd>{formatInr(policy.idv_inr)}</dd>
            </div>
          </dl>
        </section>
      </div>

      <section className="claims-panel" id="claims">
          <div className="section-head">
            <div>
              <p className="card-label">Claims</p>
              <h2>Your claims</h2>
            </div>
            <span className="count-pill">
              {claims.length} {claims.length === 1 ? "claim" : "claims"}
            </span>
          </div>

          {claims.length === 0 ? (
            <div className="empty">
              <strong>No claims yet</strong>
              <p>If something happens to your car, you can start a claim here.</p>
            </div>
          ) : (
            <ul className="claims-list">
              {claims.map((claim) => {
                const status = statusCopy(claim.status);
                return (
                  <li key={claim.claim_id} className="claim-row">
                    <div>
                      <strong>
                        {claimTypeLabel(claim.claim_type)} · {claim.claim_id}
                      </strong>
                      <span>Incident on {formatDate(claim.incident_date)}</span>
                    </div>
                    <div className="claim-side">
                      <span className={`status ${status.tone}`}>
                        {status.label}
                      </span>
                      <button
                        type="button"
                        className="claim-link"
                        onClick={() => onTrackClaim(claim.claim_id)}
                      >
                        Track claim
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <button
            type="button"
            className="primary wide file-button"
            onClick={onFileClaim}
          >
            File a new claim
          </button>
        </section>
    </>
  );
}
