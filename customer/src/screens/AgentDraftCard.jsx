import { useEffect, useState } from "react";
import { API_BASE } from "../api";
import {
  PART_TYPES,
  claimTypeLabel,
  documentCopy,
  formatDate,
  formatInr,
} from "../claimCopy";

const PART_LABELS = Object.fromEntries(
  PART_TYPES.map((part) => [part.value, part.label.toLowerCase()])
);

function partLabel(type) {
  return PART_LABELS[type] || String(type || "part").replaceAll("_", " ");
}

function yesNo(value) {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return "Not captured";
}

function causeLabel(value) {
  if (!value) return "Not captured";
  return String(value)
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());
}

// The model sends the draft in slightly different shapes. Fill in what the
// screen already knows and keep the preview request to the endpoint's shape.
function normaliseDraft(draft, policy) {
  return {
    policy_no: draft.policy_no || policy.policy_no,
    claim_type: draft.claim_type || "",
    incident_date: draft.incident_date || "",
    garage_id: draft.garage_id || "",
    description: draft.description || "",
    declarations:
      draft.declarations && typeof draft.declarations === "object"
        ? draft.declarations
        : {},
    documents_submitted: Array.isArray(draft.documents_submitted)
      ? draft.documents_submitted
      : [],
    estimate: Array.isArray(draft.estimate) ? draft.estimate : [],
    ...(draft.reported_at ? { reported_at: draft.reported_at } : {}),
  };
}

export default function AgentDraftCard({ policy, draft, busy, onConfirm }) {
  const normalised = normaliseDraft(draft, policy);
  const draftKey = JSON.stringify(normalised);
  const [preview, setPreview] = useState({
    state: "loading",
    data: null,
    error: "",
  });
  const [garages, setGarages] = useState([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`${API_BASE}/api/garages`);
        if (!response.ok) return;
        const body = await response.json();
        if (!cancelled) setGarages(body.garages || []);
      } catch {
        // The garage name is a nicety; the id still shows if this fails.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setPreview({ state: "loading", data: null, error: "" });
      try {
        const response = await fetch(`${API_BASE}/api/claims/preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: draftKey,
        });

        let body = {};
        try {
          body = await response.json();
        } catch {
          body = {};
        }

        if (!response.ok) {
          setPreview({
            state: "error",
            data: null,
            error:
              typeof body.detail === "string"
                ? body.detail
                : "We couldn't update the payout estimate.",
          });
          return;
        }

        setPreview({ state: "ready", data: body, error: "" });
      } catch (error) {
        if (error.name === "AbortError") return;
        setPreview({
          state: "error",
          data: null,
          error: "We couldn't update the payout estimate.",
        });
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draftKey]);

  const garage = garages.find(
    (item) => item.garage_id === normalised.garage_id
  );
  const garageLabel = normalised.garage_id
    ? garage?.name || normalised.garage_id
    : "Not chosen yet";

  const estimateTotal = normalised.estimate.reduce(
    (sum, line) => sum + (Number(line.amount_inr) || 0),
    0
  );
  const payout = preview.data?.estimated_payable_inr;
  const missing = preview.data?.missing_documents || [];
  const ncbAtStake = preview.data?.breakdown?.ncb_at_stake_inr || 0;
  const ncbWarning = Boolean(
    preview.data && ncbAtStake > 0 && ncbAtStake > payout
  );

  const hasBasics = Boolean(
    normalised.claim_type && normalised.incident_date
  );
  const hasGarage = Boolean(normalised.garage_id);
  const canConfirm = hasBasics && hasGarage;

  const stillMissing = [];
  if (!hasBasics) stillMissing.push("the incident date and claim type");
  if (!hasGarage) stillMissing.push("a repair garage");

  return (
    <section className="draft-card" aria-labelledby="draft-card-title">
      <div className="draft-head">
        <div>
          <p className="card-label">Draft claim</p>
          <h2 id="draft-card-title">Check this before filing</h2>
        </div>
        <span className="count-pill">
          {normalised.claim_type
            ? claimTypeLabel(normalised.claim_type)
            : "Claim"}
        </span>
      </div>

      <dl className="draft-facts">
        <div>
          <dt>Incident date</dt>
          <dd>
            {normalised.incident_date
              ? formatDate(normalised.incident_date)
              : "Not set yet"}
          </dd>
        </div>
        <div>
          <dt>Car</dt>
          <dd>
            {policy.vehicle?.make_model || "Vehicle"} ·{" "}
            {policy.vehicle?.reg_no || policy.policy_no}
          </dd>
        </div>
        <div>
          <dt>Garage</dt>
          <dd>{garageLabel}</dd>
        </div>
      </dl>

      {normalised.description && (
        <p className="draft-description">“{normalised.description}”</p>
      )}

      <div className="draft-block">
        <h3>Repair estimate</h3>
        {normalised.estimate.length > 0 ? (
          <ul className="draft-lines">
            {normalised.estimate.map((line, index) => (
              <li key={`${line.item || "line"}-${index}`}>
                <div>
                  <strong>{line.item || "Estimate line"}</strong>
                  <span>{partLabel(line.part_type)}</span>
                </div>
                <span className="draft-line-amount">
                  {formatInr(line.amount_inr)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No repair lines were added.</p>
        )}
        <div className="draft-total">
          <span>Estimate total</span>
          <strong>{formatInr(estimateTotal)}</strong>
        </div>
      </div>

      <div className="draft-block">
        <h3>Your declarations</h3>
        <dl className="draft-declarations">
          <div>
            <dt>Driver had a valid licence</dt>
            <dd
              className={
                normalised.declarations.driver_had_valid_licence === false
                  ? "bad"
                  : ""
              }
            >
              {yesNo(normalised.declarations.driver_had_valid_licence)}
            </dd>
          </div>
          <div>
            <dt>Alcohol or drugs involved</dt>
            <dd
              className={
                normalised.declarations.alcohol_involved === true ? "bad" : ""
              }
            >
              {yesNo(normalised.declarations.alcohol_involved)}
            </dd>
          </div>
          <div>
            <dt>Commercial use</dt>
            <dd
              className={
                normalised.declarations.commercial_use === true ? "bad" : ""
              }
            >
              {yesNo(normalised.declarations.commercial_use)}
            </dd>
          </div>
          <div>
            <dt>Cause</dt>
            <dd>{causeLabel(normalised.declarations.cause)}</dd>
          </div>
        </dl>
      </div>

      <div className="draft-payout" aria-live="polite">
        <div>
          <span>Estimated payout</span>
          <strong>
            {payout !== null && payout !== undefined
              ? formatInr(payout)
              : preview.state === "loading"
              ? "Updating…"
              : "—"}
          </strong>
        </div>
        {preview.state === "loading" && (
          <span className="draft-payout-note">Checking the estimate…</span>
        )}
        {preview.state === "ready" && (
          <span className="draft-payout-note">
            After depreciation and the compulsory deductible.
          </span>
        )}
        {preview.state === "error" && (
          <p className="error">{preview.error}</p>
        )}
        {garage?.network && normalised.claim_type !== "theft" && (
          <p className="draft-cashless-note">
            Cashless garage: add rough repair costs to see an approximate
            payout. The final amount depends on the estimate your garage sends
            to ACKO.
          </p>
        )}
      </div>

      {preview.state === "ready" && payout === 0 && (
        <div className="draft-warning" role="status">
          <strong>This draft estimates no payout</strong>
          <p>
            Check the declarations and details above. If something is wrong,
            correct it in the chat before filing.
          </p>
        </div>
      )}

      <div className="draft-block">
        <h3>Documents</h3>
        {normalised.documents_submitted.length > 0 && (
          <p className="draft-doc-line">
            <strong>Ready:</strong>{" "}
            {normalised.documents_submitted
              .map((code) => documentCopy(code).label)
              .join(", ")}
          </p>
        )}
        {preview.state === "loading" && (
          <p className="muted">Checking which documents are still needed…</p>
        )}
        {preview.state === "error" && (
          <p className="muted">
            We'll check the documents when the claim is filed.
          </p>
        )}
        {preview.state === "ready" &&
          (missing.length > 0 ? (
            <p className="draft-doc-line still-needed">
              <strong>Still needed:</strong>{" "}
              {missing.map((code) => documentCopy(code).label).join(", ")}
            </p>
          ) : (
            <p className="preview-ok">All required documents are in.</p>
          ))}
      </div>

      {ncbWarning && (
        <div className="ncb-warning" role="status">
          <strong>Your no-claim bonus is worth more</strong>
          <p>
            This claim pays about {formatInr(payout)}, but your no-claim bonus
            at stake is {formatInr(ncbAtStake)}. Filing could cost you more at
            renewal.
          </p>
        </div>
      )}

      {!canConfirm && (
        <p className="draft-missing">
          The assistant still needs {stillMissing.join(" and ")}. Add it in
          the chat, then confirm.
        </p>
      )}

      <div className="draft-actions">
        <button
          type="button"
          className="primary wide"
          onClick={onConfirm}
          disabled={!canConfirm || busy}
        >
          {busy ? "Filing your claim…" : "Confirm and file"}
        </button>
        <p>
          Only press this when the details above are right. It files a real
          claim.
        </p>
      </div>
    </section>
  );
}
