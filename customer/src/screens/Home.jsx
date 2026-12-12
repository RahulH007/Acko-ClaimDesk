import {
  claimTypeLabel,
  formatDate,
  formatInr,
  statusCopy,
} from "../claimCopy";

export default function Home({
  policy,
  claims,
  onFindAnother,
  onFileClaim,
  onTrackClaim,
}) {
  const vehicle = policy.vehicle || {};

  return (
    <>
      <header className="topbar">
        <div>
          <span className="brand">ClaimDesk</span>
          <span className="badge">Customer</span>
        </div>
        <button type="button" className="link-button" onClick={onFindAnother}>
          Change policy
        </button>
      </header>

      <section className="welcome">
        <p className="eyebrow">Your policy</p>
        <h1>Hi {policy.holder_first_name}</h1>
        <p className="lede">Here's where your car and claims stand today.</p>
      </section>

      <div className="home-grid">
        <section className="car-card">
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

        <section className="claims-panel">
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
      </div>
    </>
  );
}
