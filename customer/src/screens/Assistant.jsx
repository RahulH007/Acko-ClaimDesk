import { useEffect, useRef, useState } from "react";
import { API_BASE } from "../api";
import {
  documentCopy,
  formatDate,
  formatInr,
  statusCopy,
} from "../claimCopy";
import AgentDraftCard from "./AgentDraftCard.jsx";

const TOOL_LABELS = {
  lookup_policy: "Checked your policy",
  list_garages: "Looked up repair garages",
  required_documents: "Checked the documents needed",
  preview_claim: "Estimated the payout",
  file_claim: "Filed the claim",
};

let messageSeed = 0;

function newMessage(role, content, toolCalls = []) {
  messageSeed += 1;
  return { id: `${role}-${messageSeed}`, role, content, toolCalls };
}

function pretty(value) {
  try {
    return JSON.stringify(value ?? null, null, 2);
  } catch {
    return String(value);
  }
}

function ToolCall({ call }) {
  const output = call.output;
  const failed = Boolean(output && (output.error || output.status === "error"));
  const skipped = Boolean(output && output.status === "skipped");

  return (
    <details className={`tool-call${failed ? " failed" : ""}`}>
      <summary>
        <span className="tool-call-mark" aria-hidden="true">
          {failed ? "!" : skipped ? "–" : "✓"}
        </span>
        <code>{call.name}</code>
        <span className="tool-call-label">
          {TOOL_LABELS[call.name] || "Tool call"}
        </span>
        {failed && <span className="tool-call-state">error</span>}
        {skipped && <span className="tool-call-state">skipped</span>}
      </summary>
      <div className="tool-call-body">
        <div>
          <span className="tool-call-key">Input</span>
          <pre>{pretty(call.input)}</pre>
        </div>
        <div>
          <span className="tool-call-key">Result</span>
          <pre>{pretty(call.output)}</pre>
        </div>
      </div>
    </details>
  );
}

function ChatTurn({ message }) {
  const fromUser = message.role === "user";

  return (
    <div
      className={`chat-turn ${fromUser ? "from-user" : "from-agent"}`}
      data-message-id={message.id}
    >
      <div className="chat-bubble">
        <span className="chat-who">
          {fromUser ? "You" : "ClaimDesk assistant"}
        </span>
        <p>{message.content}</p>
      </div>

      {!fromUser && message.toolCalls.length > 0 && (
        <div className="chat-tools">
          {message.toolCalls.map((call, index) => (
            <ToolCall
              key={`${message.id}-tool-${index}-${call.name || "unknown"}`}
              call={call}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function Assistant({
  policy,
  onBack,
  onUseForm,
  onClaimFiled,
  onTrackClaim,
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState(null);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [filed, setFiled] = useState(null);
  const inputRef = useRef(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, busy, needsConfirmation, filed]);

  async function runTurn({ text, confirmed = false }) {
    if (busy || filed) return;

    const trimmed = String(text || "").trim();
    if (!confirmed && !trimmed) return;

    const history = messages
      .filter((message) => message.role === "user" || message.role === "assistant")
      .map(({ role, content }) => ({ role, content }));

    const userText = confirmed
      ? "I confirm these details. Please file the claim."
      : trimmed;
    const userMessage = newMessage("user", userText);

    setMessages((current) => [...current, userMessage]);
    setInput("");
    setError("");
    setNotice("");
    setBusy(true);

    try {
      const response = await fetch(`${API_BASE}/api/agent/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...history, { role: "user", content: userText }],
          draft: draft || {},
          confirmed,
        }),
      });

      let body = {};
      try {
        body = await response.json();
      } catch {
        body = {};
      }

      if (!response.ok) {
        setError(
          typeof body.detail === "string"
            ? body.detail
            : "The assistant couldn't answer that. Please try again."
        );
        return;
      }

      setMessages((current) => [
        ...current,
        newMessage(
          "assistant",
          body.reply || "I've noted that.",
          Array.isArray(body.tool_calls) ? body.tool_calls : []
        ),
      ]);

      const nextDraft =
        body.draft && typeof body.draft === "object" ? body.draft : null;
      setDraft(nextDraft);
      setNeedsConfirmation(Boolean(body.needs_confirmation));

      if (body.filed_claim) {
        setFiled(body.filed_claim);
        setNeedsConfirmation(false);
        onClaimFiled?.({
          claim_id: body.filed_claim.claim_id,
          claim_type: nextDraft?.claim_type || draft?.claim_type || "",
          incident_date:
            nextDraft?.incident_date || draft?.incident_date || "",
          status: body.filed_claim.status,
        });
      } else if (confirmed) {
        setNotice(
          "The claim wasn't filed yet. If the assistant asked for something, reply with it and confirm again."
        );
      }
    } catch {
      setError(
        "We couldn't reach ClaimDesk. Check your connection and try again."
      );
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    runTurn({ text: input });
  }

  function handleKeyDown(event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      runTurn({ text: input });
    }
  }

  function useExample(text) {
    setInput(text);
    inputRef.current?.focus();
  }

  const status = filed ? statusCopy(filed.status) : null;
  const missingDocuments = filed?.missing_documents || [];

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
        <nav className="topnav" aria-label="Assistant">
          <button type="button" className="nav-link" onClick={onUseForm}>
            Use the form
          </button>
          <button type="button" className="nav-link" onClick={onBack}>
            Back to home
          </button>
        </nav>
      </header>

      <section className="assistant-shell">
        <div className="assistant-head">
          <p className="eyebrow">New claim · {policy.policy_no}</p>
          <h1>Describe what happened</h1>
          <p className="lede">
            Tell us in your own words. The assistant checks your policy, asks
            for anything missing, and shows the payout before anything is
            filed. Nothing is filed until you press Confirm.
          </p>
        </div>

        <div className="chat-panel">
          <div className="chat-log" aria-live="polite">
            {messages.length === 0 && !filed && (
              <div className="chat-intro">
                <p>
                  Hi {policy.holder_first_name || "there"} — what happened to
                  your {policy.vehicle?.make_model || "car"}?
                </p>
                <div className="chat-starters">
                  <span>Try:</span>
                  <button
                    type="button"
                    onClick={() =>
                      useExample(
                        `Last night someone hit my car's rear bumper in the parking lot, policy ${policy.policy_no}.`
                      )
                    }
                  >
                    Rear bumper hit in a parking lot
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      useExample(
                        `Someone broke my car window while it was parked. My policy is ${policy.policy_no}.`
                      )
                    }
                  >
                    Window broken while parked
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      useExample(
                        `My car was damaged in heavy rain and flooding. My policy is ${policy.policy_no}.`
                      )
                    }
                  >
                    Damage from flooding
                  </button>
                </div>
              </div>
            )}

            {messages.map((message) => (
              <ChatTurn key={message.id} message={message} />
            ))}

            {busy && (
              <div className="chat-turn from-agent">
                <div className="chat-bubble chat-typing">
                  <span className="typing-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  Checking the details…
                </div>
              </div>
            )}

            <div ref={endRef} />
          </div>

          {needsConfirmation && draft && !filed && (
            <AgentDraftCard
              policy={policy}
              draft={draft}
              busy={busy}
              onConfirm={() => runTurn({ confirmed: true })}
            />
          )}

          {filed && status && (
            <section className="filed-card assistant-filed" aria-live="polite">
              <div className="filed-mark" aria-hidden="true">
                ✓
              </div>
              <p className="eyebrow">Claim filed</p>
              <h2>We've received claim {filed.claim_id}</h2>
              <p className="lede">{status.summary}</p>

              <dl className="filed-facts">
                <div>
                  <dt>Status</dt>
                  <dd>{status.label}</dd>
                </div>
                <div>
                  <dt>Estimated payout</dt>
                  <dd>{formatInr(filed.estimated_payable_inr)}</dd>
                </div>
                {draft?.incident_date && (
                  <div>
                    <dt>Incident date</dt>
                    <dd>{formatDate(draft.incident_date)}</dd>
                  </div>
                )}
              </dl>

              {missingDocuments.length > 0 && (
                <div className="missing-box">
                  <strong>Documents still needed</strong>
                  <p>
                    {missingDocuments
                      .map((code) => documentCopy(code).label)
                      .join(", ")}
                    .
                  </p>
                </div>
              )}

              <div className="filed-next">
                <h3>What happens next</h3>
                <ul>
                  {status.next.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              </div>

              <div className="hero-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={() => onTrackClaim(filed.claim_id)}
                >
                  Track claim {filed.claim_id}
                </button>
                <button type="button" className="secondary" onClick={onBack}>
                  Back to home
                </button>
              </div>
            </section>
          )}

          {notice && (
            <p className="chat-notice" role="status">
              {notice}
            </p>
          )}

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          {!filed && (
            <form className="chat-composer" onSubmit={handleSubmit}>
              <label className="sr-only" htmlFor="assistant-input">
                Describe what happened
              </label>
              <textarea
                id="assistant-input"
                ref={inputRef}
                rows={2}
                value={input}
                onChange={(event) => {
                  setInput(event.target.value);
                  if (error) setError("");
                }}
                onKeyDown={handleKeyDown}
                disabled={busy}
                placeholder="For example: Last night someone hit my rear bumper in the parking lot. My policy is MP-1001."
              />
              <button
                type="submit"
                className="primary"
                disabled={busy || !input.trim()}
              >
                {busy ? "Checking…" : "Send"}
              </button>
            </form>
          )}
        </div>

        <p className="assistant-fallback">
          Prefer to fill in a form?{" "}
          <button type="button" className="link-button" onClick={onUseForm}>
            File a claim with the normal form
          </button>
          .
        </p>
      </section>
    </>
  );
}
