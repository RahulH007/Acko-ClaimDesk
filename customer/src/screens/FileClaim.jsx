import { useEffect, useState } from "react";
import { API_BASE } from "../api";
import {
  CLAIM_TYPES,
  PART_TYPES,
  REQUIRED_DOCUMENTS,
  claimTypeLabel,
  documentCopy,
  formatInr,
  todayISO,
} from "../claimCopy";
import EstimatePreview from "./EstimatePreview.jsx";
import PdfAttach, { formatFileSize } from "../components/PdfAttach.jsx";

const STEP_TITLES = ["What happened", "Choose a garage", "Documents & estimate"];

const CAUSE_OPTIONS = [
  { value: "collision", label: "Collision" },
  { value: "fire", label: "Fire" },
  { value: "flood", label: "Flood" },
  { value: "theft", label: "Theft" },
  { value: "mechanical_breakdown", label: "Mechanical breakdown" },
  { value: "wear_and_tear", label: "Wear and tear" },
];

function YesNo({ name, question, value, onChange }) {
  return (
    <fieldset className="yn-field">
      <legend>{question}</legend>
      <div className="yn-options">
        {["yes", "no"].map((option) => (
          <label
            key={option}
            className={value === option ? "selected" : ""}
          >
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
            />
            {option === "yes" ? "Yes" : "No"}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function emptyLine() {
  return {
    key: Math.random().toString(36).slice(2),
    item: "",
    part_type: "metal",
    amount_inr: "",
  };
}

export default function FileClaim({ policy, onCancel, onFiled }) {
  const [step, setStep] = useState(1);
  const [claimType, setClaimType] = useState("");
  const [incidentDate, setIncidentDate] = useState("");
  const [description, setDescription] = useState("");
  const [licenceValid, setLicenceValid] = useState("yes");
  const [alcoholInvolved, setAlcoholInvolved] = useState("no");
  const [commercialUse, setCommercialUse] = useState("no");
  const [cause, setCause] = useState("");
  const [garageId, setGarageId] = useState("");
  const [garages, setGarages] = useState({ state: "loading", items: [] });
  const [selectedDocs, setSelectedDocs] = useState([]);
  // Placeholder uploads: { [code]: { name, size } }. Contents never leave the browser.
  const [uploads, setUploads] = useState({});
  const [estimate, setEstimate] = useState([emptyLine()]);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [preview, setPreview] = useState({
    state: "idle",
    data: null,
    error: "",
  });

  const maxDate = todayISO();
  const requiredDocs = REQUIRED_DOCUMENTS[claimType] || [];
  const selectedGarage = garages.items.find(
    (garage) => garage.garage_id === garageId
  );
  const estimateTotal = estimate.reduce(
    (sum, line) => sum + (Number(line.amount_inr) || 0),
    0
  );
  const declarations = {
    driver_had_valid_licence: licenceValid === "yes",
    alcohol_involved: alcoholInvolved === "yes",
    commercial_use: commercialUse === "yes",
    cause,
  };

  useEffect(() => {
    loadGarages();
  }, []);

  useEffect(() => {
    if (step !== 3 || !claimType || !incidentDate) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setPreview((current) => ({ ...current, state: "loading", error: "" }));

      const cleanedEstimate = estimate
        .map((line) => ({
          item: line.item.trim(),
          part_type: line.part_type,
          amount_inr: Number(line.amount_inr),
        }))
        .filter((line) => line.item && line.amount_inr > 0);

      const documents = (REQUIRED_DOCUMENTS[claimType] || []).filter((code) =>
        selectedDocs.includes(code)
      );

      try {
        const response = await fetch(`${API_BASE}/api/claims/preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            policy_no: policy.policy_no,
            claim_type: claimType,
            incident_date: incidentDate,
            garage_id: garageId,
            declarations,
            documents_submitted: documents,
            estimate: cleanedEstimate,
          }),
        });

        let body = {};
        try {
          body = await response.json();
        } catch {
          body = {};
        }

        if (!response.ok) {
          setPreview((current) => ({
            ...current,
            state: "error",
            error:
              typeof body.detail === "string"
                ? body.detail
                : "We couldn't update your estimate.",
          }));
          return;
        }

        setPreview({ state: "ready", data: body, error: "" });
      } catch (error) {
        if (error.name === "AbortError") return;
        setPreview((current) => ({
          ...current,
          state: "error",
          error:
            "We couldn't update the estimate. Please try again in a moment.",
        }));
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [step, claimType, incidentDate, garageId, estimate, selectedDocs, licenceValid, alcoholInvolved, commercialUse, cause]);

  async function loadGarages() {
    setGarages({ state: "loading", items: [] });
    try {
      const response = await fetch(`${API_BASE}/api/garages`);
      if (!response.ok) throw new Error("garages");
      const body = await response.json();
      setGarages({ state: "ready", items: body.garages || [] });
    } catch {
      setGarages({ state: "error", items: [] });
    }
  }

  function goToGarages() {
    setError("");
    if (!claimType) {
      setError("Choose the kind of incident first.");
      return;
    }
    if (!incidentDate) {
      setError("Enter the date the incident happened.");
      return;
    }
    if (incidentDate > maxDate) {
      setError("The incident date can't be in the future.");
      return;
    }
    if (!description.trim()) {
      setError("Tell us briefly what happened.");
      return;
    }
    if (!cause) {
      setError("Choose what caused the damage.");
      return;
    }
    setStep(2);
  }

  function goToDocuments() {
    setError("");
    if (!garageId) {
      setError("Choose where the car is being repaired.");
      return;
    }
    setStep(3);
  }

  function toggleDoc(code) {
    setError("");
    if (selectedDocs.includes(code)) removeUpload(code);
    setSelectedDocs((selected) =>
      selected.includes(code)
        ? selected.filter((item) => item !== code)
        : [...selected, code]
    );
  }

  function addUpload(code, file) {
    setError("");
    setUploads((current) => ({ ...current, [code]: file }));
    setSelectedDocs((selected) =>
      selected.includes(code) ? selected : [...selected, code]
    );
  }

  function removeUpload(code) {
    setUploads((current) => {
      const next = { ...current };
      delete next[code];
      return next;
    });
  }

  function clearUpload(code) {
    removeUpload(code);
    setSelectedDocs((selected) => selected.filter((item) => item !== code));
  }

  function updateLine(key, changes) {
    setError("");
    setEstimate((lines) =>
      lines.map((line) => (line.key === key ? { ...line, ...changes } : line))
    );
  }

  function addLine() {
    setEstimate((lines) => [...lines, emptyLine()]);
  }

  function removeLine(key) {
    setEstimate((lines) => lines.filter((line) => line.key !== key));
  }

  async function submitClaim() {
    setError("");

    const filled = estimate.filter(
      (line) => line.item.trim() || String(line.amount_inr).trim()
    );
    const cleanedEstimate = [];
    for (const line of filled) {
      const amount = Number(line.amount_inr);
      if (!line.item.trim() || !line.amount_inr) {
        setError("Each estimate line needs an item and an amount.");
        return;
      }
      if (Number.isNaN(amount) || amount <= 0) {
        setError("Each estimate amount must be more than ₹0.");
        return;
      }
      cleanedEstimate.push({
        item: line.item.trim(),
        part_type: line.part_type,
        amount_inr: Math.round(amount),
      });
    }

    if (claimType !== "theft" && cleanedEstimate.length === 0) {
      setError("Add at least one repair estimate line.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(`${API_BASE}/api/claims`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          policy_no: policy.policy_no,
          claim_type: claimType,
          incident_date: incidentDate,
          garage_id: garageId,
          description: description.trim(),
          declarations,
          documents_submitted: requiredDocs.filter((code) =>
            selectedDocs.includes(code)
          ),
          estimate: cleanedEstimate,
        }),
      });

      let body = {};
      try {
        body = await response.json();
      } catch {
        body = {};
      }

      if (!response.ok) {
        const detail =
          typeof body.detail === "string"
            ? body.detail
            : "We couldn't file your claim. Check the details and try again.";
        setError(detail);
        return;
      }

      onFiled({
        claim_id: body.claim_id,
        claim_type: claimType,
        incident_date: incidentDate,
        status: body.status,
      });
    } catch {
      setError(
        "We couldn't reach ClaimDesk. Please try again in a moment."
      );
    } finally {
      setSubmitting(false);
    }
  }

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
        </div>
        <button type="button" className="link-button" onClick={onCancel}>
          Cancel
        </button>
      </header>

      <section className="file-shell">
        <p className="eyebrow">File a claim · {policy.policy_no}</p>
        <h1>{STEP_TITLES[step - 1]}</h1>

        <ol className="stepper">
          {STEP_TITLES.map((title, index) => (
            <li
              key={title}
              className={
                step === index + 1 ? "active" : step > index + 1 ? "done" : ""
              }
            >
              <span className="step-number">
                {step > index + 1 ? "✓" : index + 1}
              </span>
              <span>{title}</span>
            </li>
          ))}
        </ol>

        <div className="step-card">
          {step === 1 && (
            <>
              <p className="step-note">
                Start with the basics. You can review everything before filing.
              </p>

              <div className="type-grid">
                {CLAIM_TYPES.map((type) => (
                  <button
                    key={type.value}
                    type="button"
                    className={`type-button ${
                      claimType === type.value ? "selected" : ""
                    }`}
                    aria-pressed={claimType === type.value}
                    onClick={() => {
                      setClaimType(type.value);
                      setError("");
                    }}
                  >
                    <span className="type-name">{type.label}</span>
                    <span className="type-desc">{type.description}</span>
                  </button>
                ))}
              </div>

              <div className="form-grid">
                <label className="field">
                  <span>Incident date</span>
                  <input
                    type="date"
                    value={incidentDate}
                    max={maxDate}
                    onChange={(event) => {
                      setIncidentDate(event.target.value);
                      setError("");
                    }}
                  />
                  <small>Today or earlier.</small>
                </label>

                <label className="field">
                  <span>What happened?</span>
                  <textarea
                    rows={4}
                    value={description}
                    onChange={(event) => {
                      setDescription(event.target.value);
                      setError("");
                    }}
                    placeholder="Tell us in your own words — where the car was, what was damaged and how it happened."
                  />
                </label>
              </div>

              <section className="quick-questions">
                <h2>A few quick questions</h2>
                <p className="step-note">
                  These help us check the claim against your policy.
                </p>

                <div className="question-grid">
                  <YesNo
                    name="licence-valid"
                    question="Was the driver's licence valid at the time?"
                    value={licenceValid}
                    onChange={(value) => {
                      setLicenceValid(value);
                      setError("");
                    }}
                  />
                  <YesNo
                    name="alcohol-involved"
                    question="Were alcohol or drugs involved?"
                    value={alcoholInvolved}
                    onChange={(value) => {
                      setAlcoholInvolved(value);
                      setError("");
                    }}
                  />
                  <YesNo
                    name="commercial-use"
                    question="Was the car being used commercially?"
                    value={commercialUse}
                    onChange={(value) => {
                      setCommercialUse(value);
                      setError("");
                    }}
                  />
                  <label className="field cause-field">
                    <span>What caused the damage?</span>
                    <select
                      value={cause}
                      onChange={(event) => {
                        setCause(event.target.value);
                        setError("");
                      }}
                    >
                      <option value="">Select a cause</option>
                      {CAUSE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </section>
            </>
          )}

          {step === 2 && (
            <>
              <p className="step-note">
                Network garages are cashless, the repair is settled directly
                with us. At other garages you pay first and claim a
                reimbursement.
              </p>

              {garages.state === "loading" && (
                <p className="muted">Loading garages…</p>
              )}

              {garages.state === "error" && (
                <div className="error">
                  We couldn't load the garage list.{" "}
                  <button type="button" className="link-button" onClick={loadGarages}>
                    Try again
                  </button>
                </div>
              )}

              {garages.state === "ready" && (
                <div className="garage-list">
                  {garages.items.map((garage) => (
                    <label
                      key={garage.garage_id}
                      className={`garage-option ${
                        garageId === garage.garage_id ? "selected" : ""
                      }`}
                    >
                      <input
                        type="radio"
                        name="garage"
                        value={garage.garage_id}
                        checked={garageId === garage.garage_id}
                        onChange={() => {
                          setGarageId(garage.garage_id);
                          setError("");
                        }}
                      />
                      <span className="garage-copy">
                        <strong>{garage.name}</strong>
                        <span>{garage.city}</span>
                      </span>
                      {garage.network ? (
                        <span className="cashless">Cashless</span>
                      ) : (
                        <span className="reimbursement">Reimbursement</span>
                      )}
                    </label>
                  ))}
                </div>
              )}
            </>
          )}

          {step === 3 && (
            <div className="step-3-grid">
              <div className="step-3-main">
              <div className="step-block">
                <h2>Documents you have</h2>
                <p className="step-note">
                  Only the documents needed for a{" "}
                  {claimTypeLabel(claimType).toLowerCase()} claim are listed.
                  Don't worry if something is missing — we'll tell you what to
                  send.
                </p>

                <div className="doc-list">
                  {requiredDocs.map((code) => {
                    const doc = documentCopy(code);
                    const upload = uploads[code];
                    return (
                      <div key={code} className="doc-item">
                        <label className="doc-row">
                          <input
                            type="checkbox"
                            checked={selectedDocs.includes(code)}
                            onChange={() => toggleDoc(code)}
                          />
                          <span>
                            <strong>{doc.label}</strong>
                            {doc.hint && <span>{doc.hint}</span>}
                          </span>
                        </label>
                        <div className="doc-upload">
                          {upload ? (
                            <span className="file-chip">
                              <span aria-hidden="true">📄</span>
                              <span className="file-chip-name">{upload.name}</span>
                              <span className="file-chip-size">
                                {formatFileSize(upload.size)}
                              </span>
                              <button
                                type="button"
                                className="file-chip-remove"
                                aria-label={`Remove ${upload.name}`}
                                onClick={() => clearUpload(code)}
                              >
                                ✕
                              </button>
                            </span>
                          ) : (
                            <PdfAttach
                              label="Upload PDF"
                              onFile={(file) => addUpload(code, file)}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="prototype-note">
                  Prototype: files aren't uploaded yet. Choosing a PDF only
                  marks the document as provided.
                </p>
              </div>

              <div className="step-block">
                <h2>Repair estimate</h2>
                <p className="step-note">
                  Add the garage's estimate line by line. We'll apply
                  depreciation and the deductible before showing the payout.
                </p>
                {claimType === "theft" && (
                  <p className="muted">
                    Theft claims are settled at the car's insured value, so
                    estimate lines are optional here.
                  </p>
                )}
                {claimType !== "theft" && selectedGarage?.network && (
                  <div className="cashless-note" role="note">
                    <strong>Cashless garage: a rough estimate is fine</strong>
                    <p>
                      {selectedGarage.name} sends the final repair estimate to
                      ACKO directly, so you don't need to upload one. If you'd
                      like to see roughly how much you can claim, add
                      approximate repair costs below. We'll use them only to
                      show an estimated payout. The final amount is based on
                      your garage's estimate.
                    </p>
                  </div>
                )}

                <div className="estimate-lines">
                  {estimate.map((line, index) => (
                    <div className="estimate-row" key={line.key}>
                      <label className="field">
                        <span>Item</span>
                        <input
                          type="text"
                          value={line.item}
                          onChange={(event) =>
                            updateLine(line.key, { item: event.target.value })
                          }
                          placeholder={index === 0 ? "e.g. Rear bumper" : "Item"}
                        />
                      </label>

                      <label className="field">
                        <span>Part type</span>
                        <select
                          value={line.part_type}
                          onChange={(event) =>
                            updateLine(line.key, {
                              part_type: event.target.value,
                            })
                          }
                        >
                          {PART_TYPES.map((part) => (
                            <option key={part.value} value={part.value}>
                              {part.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="field">
                        <span>Amount (₹)</span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={line.amount_inr}
                          onChange={(event) =>
                            updateLine(line.key, {
                              amount_inr: event.target.value,
                            })
                          }
                          placeholder="5000"
                        />
                      </label>

                      <button
                        type="button"
                        className="remove-line"
                        onClick={() => removeLine(line.key)}
                        aria-label={`Remove estimate line ${index + 1}`}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>

                <div className="estimate-foot">
                  <button type="button" className="secondary" onClick={addLine}>
                    + Add another line
                  </button>
                  <p>
                    Estimate total <strong>{formatInr(estimateTotal)}</strong>
                  </p>
                </div>
              </div>
              </div>
              <EstimatePreview preview={preview} />
            </div>
          )}

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          <div className="step-actions">
            {step > 1 && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setError("");
                  setStep((current) => current - 1);
                }}
                disabled={submitting}
              >
                Back
              </button>
            )}

            {step === 1 && (
              <button type="button" className="primary" onClick={goToGarages}>
                Continue
              </button>
            )}
            {step === 2 && (
              <button type="button" className="primary" onClick={goToDocuments}>
                Continue
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                className="primary"
                onClick={submitClaim}
                disabled={submitting}
              >
                {submitting ? "Filing your claim…" : "File claim"}
              </button>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
