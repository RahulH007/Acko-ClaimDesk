import {
  PART_TYPES,
  documentCopy,
  formatInr,
} from "../claimCopy";

const PART_LABELS = Object.fromEntries(
  PART_TYPES.map((part) => [part.value, part.label.toLowerCase()])
);

function partLabel(type) {
  return PART_LABELS[type] || String(type || "part").replaceAll("_", " ");
}

export default function EstimatePreview({ preview }) {
  const data = preview.data;
  const breakdown = data?.breakdown;
  const missing = data?.missing_documents || [];
  const payout = data?.estimated_payable_inr;
  const ncbAtStake = breakdown?.ncb_at_stake_inr || 0;
  const ncbWarning = Boolean(
    data && ncbAtStake > 0 && ncbAtStake > payout
  );

  return (
    <aside className="preview-panel" aria-live="polite">
      <div className="preview-head">
        <p className="card-label">Live estimate</p>
        <h2>
          You'll get about 
          <span>{data ? formatInr(payout) : "—"}</span>
        </h2>
        {preview.state === "loading" && (
          <span className="preview-updating">Updating…</span>
        )}
      </div>

      {preview.state === "error" && (
        <p className="error">{preview.error}</p>
      )}

      {!data && preview.state !== "error" && (
        <p className="muted">
          Add repair lines and documents to see the payout estimate.
        </p>
      )}

      {data && breakdown && (
        <>
          <ul className="breakdown-list">
            {breakdown.claim_type === "theft" ? (
              <li className="breakdown-line">
                <div className="breakdown-copy">
                  <strong>Theft payout</strong>
                  <span>Insured value minus the compulsory deductible</span>
                </div>
                <span className="breakdown-net">
                  {formatInr(breakdown.idv_inr)} −{" "}
                  {formatInr(breakdown.deductible_inr)}
                </span>
              </li>
            ) : breakdown.lines.length === 0 ? (
              <li className="breakdown-empty">
                Add an estimate line to see the breakdown.
              </li>
            ) : (
              breakdown.lines.map((line, index) => (
                <li className="breakdown-line" key={`${line.item}-${index}`}>
                  <div className="breakdown-copy">
                    <strong>{line.item}</strong>
                    <span>
                      {partLabel(line.part_type)} ·{" "}
                      {line.depreciation_percent > 0
                        ? `${line.depreciation_percent}% depreciation`
                        : "no depreciation"}
                    </span>
                  </div>
                  <span className="breakdown-net">
                    {line.depreciation_percent > 0
                      ? `${formatInr(line.amount_inr)} − ${line.depreciation_percent}% = ${formatInr(line.net_inr)}`
                      : `${formatInr(line.amount_inr)} − no depreciation`}
                  </span>
                </li>
              ))
            )}
          </ul>

          <div className="preview-totals">
            {breakdown.claim_type === "theft" ? (
              <div>
                <span>Insured value</span>
                <strong>{formatInr(breakdown.idv_inr)}</strong>
              </div>
            ) : (
              <>
                <div>
                  <span>Repair estimate</span>
                  <strong>{formatInr(breakdown.gross_inr)}</strong>
                </div>
                <div>
                  <span>Depreciation</span>
                  <strong>− {formatInr(breakdown.depreciation_inr)}</strong>
                </div>
              </>
            )}
            <div>
              <span>Compulsory deductible</span>
              <strong>− {formatInr(breakdown.deductible_inr)}</strong>
            </div>
          </div>

          {breakdown.zero_dep_applied && (
            <p className="preview-note">
              Zero-depreciation add-on applied — no depreciation on parts.
            </p>
          )}

          <div className="preview-section">
            <h3>
              {missing.length > 0
                ? "Still needed from you"
                : "Documents"}
            </h3>
            {missing.length > 0 ? (
              <ul className="preview-missing">
                {missing.map((code) => (
                  <li key={code}>{documentCopy(code).label}</li>
                ))}
              </ul>
            ) : (
              <p className="preview-ok">All required documents are in.</p>
            )}
          </div>

          {ncbWarning && (
            <div className="ncb-warning" role="status">
              <strong>Your no-claim bonus is worth more</strong>
              <p>
                This claim pays about {formatInr(payout)}, but your no-claim
                bonus at stake is {formatInr(ncbAtStake)}. Filing could cost
                you more at renewal.
              </p>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
