import { useState } from "react";
import { API_BASE } from "../api";

const DEMO = { policy_no: "MP-1001", reg_no: "KA-01-AB-1234" };

export default function FindPolicy({ onFound }) {
  const [policyNo, setPolicyNo] = useState("");
  const [regNo, setRegNo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    const policy = policyNo.trim();
    const registration = regNo.trim();
    if (!policy || !registration) {
      setError("Enter both your policy number and registration number.");
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(`${API_BASE}/api/policies/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ policy_no: policy, reg_no: registration }),
      });

      let body = {};
      try {
        body = await response.json();
      } catch {
        body = {};
      }

      if (!response.ok) {
        setError(
          response.status === 404
            ? body.detail ||
                "We couldn't find a policy with that policy number and registration. Check both against your policy document."
            : body.detail ||
                "Something went wrong while looking up your policy. Please try again."
        );
        return;
      }

      onFound({ policy: body.policy, claims: body.claims || [] });
    } catch {
      setError(
        "We couldn't reach the claims service. Make sure the backend is running on port 8000."
      );
    } finally {
      setBusy(false);
    }
  }

  function useDemo() {
    setPolicyNo(DEMO.policy_no);
    setRegNo(DEMO.reg_no);
    setError("");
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
          <span className="badge">Customer</span>
        </div>
      </header>

      <section className="lookup-card">
        <p className="eyebrow">Customer portal</p>
        <h1>Find your policy</h1>
        <p className="lede">
          Enter the policy number and vehicle registration from your policy
          document.
        </p>

        <form className="lookup-form" onSubmit={handleSubmit} noValidate>
          <label className="field">
            <span>Policy number</span>
            <input
              type="text"
              value={policyNo}
              onChange={(event) => setPolicyNo(event.target.value)}
              placeholder="MP-1001"
              autoComplete="off"
              disabled={busy}
            />
          </label>

          <label className="field">
            <span>Vehicle registration</span>
            <input
              type="text"
              value={regNo}
              onChange={(event) => setRegNo(event.target.value)}
              placeholder="KA-01-AB-1234"
              autoComplete="off"
              disabled={busy}
            />
          </label>

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="primary wide" disabled={busy}>
            {busy ? "Finding your policy…" : "Find my policy"}
          </button>
        </form>

        <p className="demo-hint">
          Trying the demo?{" "}
          <button type="button" className="link-button" onClick={useDemo}>
            Use MP-1001 and KA-01-AB-1234
          </button>
        </p>
      </section>
    </>
  );
}
